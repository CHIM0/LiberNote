import {getViewportBounds, subscribeToViewport} from '../../domain/viewport.js';
import {
    BLUR_FRAGMENT_SHADER_SOURCE,
    EDGE_FRAGMENT_SHADER_SOURCE,
    FRAGMENT_SHADER_SOURCE,
    HALO_FRAGMENT_SHADER_SOURCE,
    MASK_FRAGMENT_SHADER_SOURCE,
    MASK_VERTEX_SHADER_SOURCE,
    VERTEX_SHADER_SOURCE,
} from './shaders.js';
import {
    colorToRgba,
    dropletStateFromSnapshot,
    isCarryEligible,
    liquidSnapshot,
    morphDuration,
    normalizeShape,
    sameShape,
    unionBounds,
    visualBounds,
} from './renderState.js';
import {
    applyCarryAdhesion,
    buildLiquidOutline,
    interpolateLiquidOutlines,
    midOutlineBetween,
    outlineBounds,
    roundedRectOutlinePoints,
} from './svgModel.js';
import {smoothstep01} from '../liquidPhysics.js';

const STATUS_READY = 'ready';
const STATUS_LOST = 'lost';
const STATUS_UNAVAILABLE = 'unavailable';
const CIRCLE_SEGMENTS = 64;
const MAX_FADE_DURATION_MS = 600;

function nowFrom(windowRef) {
    return windowRef?.performance?.now?.() ?? Date.now();
}

function frameOpacity(frame) {
    const value = Number(frame?.opacity);
    return Number.isFinite(value) ? Math.min(Math.max(value, 0), 1) : 1;
}

function fadeDuration(value) {
    const duration = Number(value);
    return Number.isFinite(duration)
        ? Math.min(Math.max(duration, 0), MAX_FADE_DURATION_MS)
        : 0;
}

function renderedOpacityAt(source, time) {
    const transition = source?.opacityTransition;
    if(!transition) return source?.renderedOpacity ?? frameOpacity(source?.frame);
    const progress = Math.min(Math.max((time - transition.startTime) / transition.duration, 0), 1);
    const eased = smoothstep01(progress);
    return transition.from + (transition.to - transition.from) * eased;
}

function compileShader(gl, type, source) {
    const shader = gl.createShader(type);
    if(!shader) throw new Error('Unable to allocate WebGL shader');
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if(!gl.getShaderParameter(shader, gl.COMPILE_STATUS)){
        const message = gl.getShaderInfoLog(shader) || 'unknown shader compile error';
        gl.deleteShader(shader);
        throw new Error(message);
    }
    return shader;
}

function createProgram(gl, vertexSource, fragmentSource, uniformNames) {
    const vertex = compileShader(gl, gl.VERTEX_SHADER, vertexSource);
    let fragment;
    try{
        fragment = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
    }catch(error){
        gl.deleteShader(vertex);
        throw error;
    }
    const program = gl.createProgram();
    if(!program){
        gl.deleteShader(vertex);
        gl.deleteShader(fragment);
        throw new Error('Unable to allocate WebGL program');
    }
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if(!gl.getProgramParameter(program, gl.LINK_STATUS)){
        const message = gl.getProgramInfoLog(program) || 'unknown WebGL link error';
        gl.deleteProgram(program);
        throw new Error(message);
    }
    return {
        program,
        uniforms:Object.fromEntries(uniformNames.map(name => [name, gl.getUniformLocation(program, name)])),
    };
}

export function createProgramResources(gl) {
    const programs = {
        mask:createProgram(gl, MASK_VERTEX_SHADER_SOURCE, MASK_FRAGMENT_SHADER_SOURCE, ['uViewport']),
        blur:createProgram(gl, VERTEX_SHADER_SOURCE, BLUR_FRAGMENT_SHADER_SOURCE,
            ['uTexture', 'uTexelDirection', 'uSigma']),
        edge:createProgram(gl, VERTEX_SHADER_SOURCE, EDGE_FRAGMENT_SHADER_SOURCE,
            ['uBlurredSource', 'uGoo', 'uTextureSize']),
        halo:createProgram(gl, VERTEX_SHADER_SOURCE, HALO_FRAGMENT_SHADER_SOURCE,
            ['uViewportOrigin', 'uDpr', 'uCanvasHeight', 'uHalo', 'uGlowColor']),
        composite:createProgram(gl, VERTEX_SHADER_SOURCE, FRAGMENT_SHADER_SOURCE, [
            'uBlurredSource', 'uBaseMask', 'uEdgeGlow', 'uHaloTexture',
            'uTextureSize', 'uViewportOrigin', 'uDpr', 'uCanvasHeight',
            'uSurfaceColor', 'uStyle', 'uGoo', 'uCarry',
        ]),
    };
    const fullscreenVao = gl.createVertexArray();
    const maskVao = gl.createVertexArray();
    const maskBuffer = gl.createBuffer();
    if(!fullscreenVao || !maskVao || !maskBuffer){
        for(const item of Object.values(programs)) gl.deleteProgram(item.program);
        throw new Error('Unable to allocate WebGL geometry resources');
    }
    gl.bindVertexArray(maskVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, maskBuffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 12, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 12, 8);
    gl.bindVertexArray(null);
    return {programs, fullscreenVao, maskVao, maskBuffer, targets:null};
}

function deleteTarget(gl, target) {
    if(!target) return;
    gl.deleteFramebuffer?.(target.framebuffer);
    gl.deleteTexture?.(target.texture);
}

function deleteResources(gl, resources) {
    if(!gl || !resources) return;
    for(const target of Object.values(resources.targets ?? {})) deleteTarget(gl, target);
    for(const item of Object.values(resources.programs ?? {})) gl.deleteProgram?.(item.program);
    gl.deleteBuffer?.(resources.maskBuffer);
    gl.deleteVertexArray?.(resources.maskVao);
    gl.deleteVertexArray?.(resources.fullscreenVao);
}

function createTarget(gl, width, height) {
    const texture = gl.createTexture();
    const framebuffer = gl.createFramebuffer();
    if(!texture || !framebuffer) throw new Error('Unable to allocate liquid filter target');
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    if(typeof gl.checkFramebufferStatus === 'function'
        && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE){
        deleteTarget(gl, {texture, framebuffer});
        throw new Error('Liquid filter framebuffer is incomplete');
    }
    return {texture, framebuffer, width, height};
}

function allocateTargets(gl, resources, width, height) {
    for(const target of Object.values(resources.targets ?? {})) deleteTarget(gl, target);
    // Five targets are enough because the pipeline deliberately reuses source
    // and ping storage after each dependent pass has completed.
    resources.targets = {
        base:createTarget(gl, width, height),
        source:createTarget(gl, width, height),
        ping:createTarget(gl, width, height),
        blurred:createTarget(gl, width, height),
        auxiliary:createTarget(gl, width, height),
    };
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
}

function normalizedNormal(point) {
    const length = Math.hypot(point.nx, point.ny) || 1;
    return {x:point.nx / length, y:point.ny / length};
}

function pushVertex(vertices, x, y, alpha) {
    vertices.push(x, y, alpha);
}

function appendOutlineGeometry(vertices, outline) {
    if(!outline?.length) return;
    let centerX = 0;
    let centerY = 0;
    const inner = [];
    const outer = [];
    for(const point of outline){
        centerX += point.x;
        centerY += point.y;
        const normal = normalizedNormal(point);
        inner.push({x:point.x - normal.x * 0.42, y:point.y - normal.y * 0.42});
        outer.push({x:point.x + normal.x * 0.88, y:point.y + normal.y * 0.88});
    }
    centerX /= outline.length;
    centerY /= outline.length;
    for(let index = 0; index < outline.length; index++){
        const next = (index + 1) % outline.length;
        pushVertex(vertices, centerX, centerY, 1);
        pushVertex(vertices, inner[index].x, inner[index].y, 1);
        pushVertex(vertices, inner[next].x, inner[next].y, 1);
        pushVertex(vertices, inner[index].x, inner[index].y, 1);
        pushVertex(vertices, inner[next].x, inner[next].y, 1);
        pushVertex(vertices, outer[next].x, outer[next].y, 0);
        pushVertex(vertices, inner[index].x, inner[index].y, 1);
        pushVertex(vertices, outer[next].x, outer[next].y, 0);
        pushVertex(vertices, outer[index].x, outer[index].y, 0);
    }
}

function ellipsePoint(center, axes, direction, angle, expansion = 0) {
    const tangent = {x:-direction.y, y:direction.x};
    const x = Math.cos(angle) * Math.max(0, axes.x + expansion);
    const y = Math.sin(angle) * Math.max(0, axes.y + expansion);
    return {
        x:center.x + direction.x * x + tangent.x * y,
        y:center.y + direction.y * x + tangent.y * y,
    };
}

function appendEllipseGeometry(vertices, center, axes, direction, alpha) {
    if(!(axes.x > 0.01) || !(axes.y > 0.01) || !(alpha > 0.001)) return;
    for(let index = 0; index < CIRCLE_SEGMENTS; index++){
        const a = Math.PI * 2 * index / CIRCLE_SEGMENTS;
        const b = Math.PI * 2 * (index + 1) / CIRCLE_SEGMENTS;
        const innerA = ellipsePoint(center, axes, direction, a, -0.42);
        const innerB = ellipsePoint(center, axes, direction, b, -0.42);
        const outerA = ellipsePoint(center, axes, direction, a, 0.88);
        const outerB = ellipsePoint(center, axes, direction, b, 0.88);
        pushVertex(vertices, center.x, center.y, alpha);
        pushVertex(vertices, innerA.x, innerA.y, alpha);
        pushVertex(vertices, innerB.x, innerB.y, alpha);
        pushVertex(vertices, innerA.x, innerA.y, alpha);
        pushVertex(vertices, innerB.x, innerB.y, alpha);
        pushVertex(vertices, outerB.x, outerB.y, 0);
        pushVertex(vertices, innerA.x, innerA.y, alpha);
        pushVertex(vertices, outerB.x, outerB.y, 0);
        pushVertex(vertices, outerA.x, outerA.y, 0);
    }
}

function outlineFor(shape, snapshot) {
    const metrics = snapshot.metrics;
    return buildLiquidOutline(
        roundedRectOutlinePoints(shape, metrics.radius),
        metrics.anchor,
        metrics.bulge,
        metrics.bulgeSigma,
    );
}

function boundsFor(outline, shape, snapshot, bleed, carry) {
    const path = outlineBounds(outline);
    const visual = visualBounds(shape, snapshot, bleed, carry);
    if(!path) return visual;
    return unionBounds(visual, {
        left:path.left - bleed,
        top:path.top - bleed,
        right:path.right + bleed,
        bottom:path.bottom + bleed,
    });
}

function sourceGeometry(outline, snapshot, carry) {
    const vertices = [];
    appendOutlineGeometry(vertices, outline);
    if(carry || !snapshot.enabled) return vertices;
    const metrics = snapshot.metrics;
    const opacity = smoothstep01((metrics.stretch + 3) / 6) * snapshot.fastFactor;
    const fadeIn = opacity > 0.01 ? smoothstep01(smoothstep01((metrics.stretch + 3) / 6)) : 0;
    const radius = metrics.dropletRadius * fadeIn * snapshot.fastFactor;
    const direction = {x:metrics.directionX, y:metrics.directionY};
    appendEllipseGeometry(vertices,
        {x:metrics.neckX, y:metrics.neckY},
        {x:metrics.neckRadius * snapshot.fastFactor, y:metrics.neckRadius * snapshot.fastFactor},
        {x:1, y:0}, opacity);
    appendEllipseGeometry(vertices,
        snapshot.point,
        {x:radius * (1 + 0.18 * metrics.pull), y:radius * (1 - 0.10 * metrics.pull)},
        direction, opacity);
    return vertices;
}

/**
 * Shared Safari renderer. Unlike the old analytic SDF approximation, this
 * implementation rasterizes SvgLiquidRect's exact semantic outline and then
 * executes the SVG goo/outline/glow filter graph as WebGL texture passes.
 */
export function createWebGLLiquidRenderer(canvas, {windowRef = globalThis.window, onStatusChange} = {}) {
    if(!canvas) throw new TypeError('canvas is required');
    let gl = null;
    let resources = null;
    let status = null;
    let terminal = false;
    let destroyed = false;
    let sequence = 0;
    let activeId = null;
    let animationFrame = null;
    let previousBounds = null;
    let viewport = getViewportBounds(windowRef);
    let dpr = 1;
    const sources = new Map();

    const setStatus = next => {
        if(status === next) return;
        status = next;
        try{
            onStatusChange?.(next);
        }catch(error){
            windowRef?.console?.error?.('WebGL liquid status callback failed', error);
        }
    };
    const requestFrame = callback => windowRef?.requestAnimationFrame?.(callback)
        ?? windowRef?.setTimeout?.(() => callback(nowFrom(windowRef)), 16)
        ?? setTimeout(() => callback(nowFrom(windowRef)), 16);
    const cancelFrame = id => windowRef?.cancelAnimationFrame?.(id)
        ?? windowRef?.clearTimeout?.(id) ?? clearTimeout(id);

    function initialize() {
        if(terminal || destroyed) return false;
        try{
            gl = canvas.getContext?.('webgl2', {
                alpha:true,
                antialias:false,
                premultipliedAlpha:true,
                preserveDrawingBuffer:false,
                powerPreference:'low-power',
            }) ?? null;
            if(!gl) throw new Error('WebGL2 is unavailable');
            resources = createProgramResources(gl);
            gl.clearColor(0, 0, 0, 0);
            resizeBackingStore();
            setStatus(STATUS_READY);
            return true;
        }catch(error){
            deleteResources(gl, resources);
            resources = null;
            gl = null;
            terminal = true;
            setStatus(STATUS_UNAVAILABLE);
            return false;
        }
    }

    function resizeBackingStore() {
        if(!gl || !resources) return;
        viewport = getViewportBounds(windowRef);
        dpr = Math.min(Math.max(Number(windowRef?.devicePixelRatio) || 1, 1), 2);
        const width = Math.max(1, Math.ceil(viewport.width * dpr));
        const height = Math.max(1, Math.ceil(viewport.height * dpr));
        if(canvas.width !== width) canvas.width = width;
        if(canvas.height !== height) canvas.height = height;
        if(canvas.style){
            canvas.style.width = `${viewport.width}px`;
            canvas.style.height = `${viewport.height}px`;
            canvas.style.left = `${viewport.left}px`;
            canvas.style.top = `${viewport.top}px`;
        }
        allocateTargets(gl, resources, width, height);
        gl.viewport(0, 0, width, height);
        previousBounds = null;
    }

    function pickActive() {
        let winner = null;
        for(const source of sources.values()){
            if(!winner || source.priority > winner.priority
                || (source.priority === winner.priority && source.sequence > winner.sequence)) winner = source;
        }
        activeId = winner?.id ?? null;
        return winner;
    }

    function schedule() {
        if(animationFrame !== null || status !== STATUS_READY || destroyed) return;
        animationFrame = requestFrame(render);
    }

    function updatePointerSpeed(source, point, time) {
        if(source.lastPointer && point){
            const dt = time - source.lastPointer.time;
            const distance = Math.hypot(point.x - source.lastPointer.x, point.y - source.lastPointer.y);
            let instant = dt > 0 && dt <= 120 ? distance / dt : 0;
            if(distance > 36) instant = Math.max(instant, 4);
            source.pointerSpeed = source.pointerSpeed * 0.7 + instant * 0.3;
        }
        if(point) source.lastPointer = {x:point.x, y:point.y, time};
    }

    function update(sourceId, frameState, priority = 0) {
        if(destroyed) return;
        if(sourceId === undefined || sourceId === null) throw new TypeError('sourceId is required');
        const time = nowFrom(windowRef);
        const shape = normalizeShape(frameState?.shape);
        const old = sources.get(sourceId);
        const targetOpacity = frameOpacity(frameState);
        const opacityDuration = fadeDuration(frameState?.fadeDurationMs);
        const previousOpacityTarget = old?.opacityTransition?.to ?? frameOpacity(old?.frame);
        const currentOpacity = old ? renderedOpacityAt(old, time) : targetOpacity;
        const point = Number.isFinite(frameState?.pointPosition?.x) && Number.isFinite(frameState?.pointPosition?.y)
            ? {x:frameState.pointPosition.x, y:frameState.pointPosition.y} : null;
        const source = {
            ...old,
            id:sourceId,
            frame:{...frameState, shape},
            targetShape:shape,
            priority:Number.isFinite(Number(priority)) ? Number(priority) : 0,
            sequence:++sequence,
            pointerSpeed:old?.pointerSpeed ?? 0,
            lastPointer:old?.lastPointer ?? null,
            lastRenderTime:old?.lastRenderTime ?? time,
            transition:old?.transition ?? null,
            carry:old?.carry ?? null,
            renderedOpacity:currentOpacity,
            opacityTransition:old?.opacityTransition ?? null,
        };
        if(!old && opacityDuration > 0 && targetOpacity > 0){
            source.opacityTransition = {
                from:0,
                to:targetOpacity,
                startTime:time,
                duration:opacityDuration,
                removeOnComplete:false,
            };
            source.renderedOpacity = 0;
        }else if(old && opacityDuration > 0 && Math.abs(previousOpacityTarget - targetOpacity) > 0.001){
            source.opacityTransition = {
                from:currentOpacity,
                to:targetOpacity,
                startTime:time,
                duration:opacityDuration,
                removeOnComplete:false,
            };
        }else if(opacityDuration <= 0){
            source.opacityTransition = null;
            source.renderedOpacity = targetOpacity;
        }
        updatePointerSpeed(source, point, time);
        const snapshot = liquidSnapshot(source.frame, shape, source.pointerSpeed);
        const targetOutline = outlineFor(shape, snapshot);
        const transitionRequest = frameState?.transition ?? {};
        const explicitFrom = transitionRequest.fromShape ?? frameState?.previousShape;
        const changed = old && !sameShape(old.targetShape, shape);
        if(changed || (explicitFrom && !old)){
            let fromOutline = old?.renderedOutline ?? old?.targetOutline;
            if(!fromOutline){
                const fromShape = normalizeShape(explicitFrom ?? shape, 'transition.fromShape');
                fromOutline = outlineFor(fromShape, liquidSnapshot(source.frame, fromShape, source.pointerSpeed));
            }
            const fromBounds = outlineBounds(fromOutline);
            source.transition = {
                fromOutline,
                midOutline:midOutlineBetween(fromBounds, shape),
                startTime:Number.isFinite(transitionRequest.startTime) ? transitionRequest.startTime : time,
                duration:morphDuration(fromBounds, shape, transitionRequest.durationMs),
            };
            if(!source.carry && isCarryEligible(old?.dropletState)){
                source.carry = {radius:old.dropletState.radius, fadeStart:null};
            }
        }
        source.targetOutline = targetOutline;
        source.lastSnapshot = snapshot;
        sources.set(sourceId, source);
        pickActive();
        schedule();
    }

    function scissorBounds(bounds) {
        const left = Math.max(0, Math.floor((bounds.left - viewport.left) * dpr));
        const right = Math.min(canvas.width, Math.ceil((bounds.right - viewport.left) * dpr));
        const top = Math.max(0, Math.floor((bounds.top - viewport.top) * dpr));
        const bottom = Math.min(canvas.height, Math.ceil((bounds.bottom - viewport.top) * dpr));
        return {x:left, y:Math.max(0, canvas.height - bottom),
            width:Math.max(0, right - left), height:Math.max(0, bottom - top)};
    }

    function bindTarget(target, scissor, clear = true) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, target?.framebuffer ?? null);
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(scissor.x, scissor.y, scissor.width, scissor.height);
        if(clear) gl.clear(gl.COLOR_BUFFER_BIT);
    }

    function drawMask(target, vertices, scissor) {
        bindTarget(target, scissor);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        const program = resources.programs.mask;
        gl.useProgram(program.program);
        gl.bindVertexArray(resources.maskVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, resources.maskBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.DYNAMIC_DRAW);
        gl.uniform4f(program.uniforms.uViewport,
            viewport.left, viewport.top, viewport.width, viewport.height);
        gl.drawArrays(gl.TRIANGLES, 0, vertices.length / 3);
        gl.disable(gl.BLEND);
    }

    function bindTexture(unit, texture, uniform) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.uniform1i(uniform, unit);
    }

    function drawFullscreen(program, target, scissor, setup) {
        bindTarget(target, scissor);
        gl.disable(gl.BLEND);
        gl.useProgram(program.program);
        gl.bindVertexArray(resources.fullscreenVao);
        setup(program.uniforms);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    function blur(input, output, scissor, sigma, horizontal) {
        drawFullscreen(resources.programs.blur, output, scissor, uniforms => {
            bindTexture(0, input.texture, uniforms.uTexture);
            gl.uniform2f(uniforms.uTexelDirection,
                horizontal ? 1 / canvas.width : 0,
                horizontal ? 0 : 1 / canvas.height);
            gl.uniform1f(uniforms.uSigma, sigma * dpr);
        });
    }

    function render(timestamp) {
        animationFrame = null;
        if(status !== STATUS_READY || !gl || !resources || destroyed) return;
        const source = pickActive();
        const time = Number.isFinite(timestamp) ? timestamp : nowFrom(windowRef);
        if(!source){
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.disable(gl.SCISSOR_TEST);
            gl.clear(gl.COLOR_BUFFER_BIT);
            previousBounds = null;
            return;
        }
        const elapsed = Math.max(0, time - source.lastRenderTime);
        source.lastRenderTime = time;
        if(!source.lastPointer || time - source.lastPointer.time > 50){
            source.pointerSpeed *= 0.68 ** Math.max(1, elapsed / 16);
        }
        const snapshot = liquidSnapshot(source.frame, source.targetShape, source.pointerSpeed);
        const targetOutline = outlineFor(source.targetShape, snapshot);
        source.targetOutline = targetOutline;
        let outline = targetOutline;
        let animating = false;
        let removeAfterFrame = false;
        const opacity = renderedOpacityAt(source, time);
        source.renderedOpacity = opacity;
        if(source.opacityTransition){
            const opacityProgress = Math.min(Math.max(
                (time - source.opacityTransition.startTime) / source.opacityTransition.duration,
                0,
            ), 1);
            if(opacityProgress < 1){
                animating = true;
            }else{
                removeAfterFrame = source.opacityTransition.removeOnComplete
                    && source.opacityTransition.to <= 0.001;
                source.opacityTransition = null;
            }
        }
        const wasMorphing = Boolean(source.transition);
        if(source.transition){
            const progress = Math.max(0, Math.min(1,
                (time - source.transition.startTime) / source.transition.duration));
            outline = interpolateLiquidOutlines(
                source.transition.fromOutline,
                source.transition.midOutline,
                targetOutline,
                progress,
            );
            if(source.carry && !source.carry.fadeStart){
                const adhesion = applyCarryAdhesion(outline, snapshot.point, source.carry.radius);
                outline = adhesion.outline;
                if(adhesion.reached) source.carry.fadeStart = time;
            }
            if(progress < 1){
                animating = true;
            }else{
                source.transition = null;
                outline = targetOutline;
                if(source.carry && !source.carry.fadeStart){
                    const dropletOpacity = smoothstep01((snapshot.metrics.stretch + 3) / 6);
                    if(dropletOpacity >= 0.95) source.carry = null;
                    else source.carry.fadeStart = time;
                }
            }
        }
        let carry = null;
        if(source.carry){
            let alpha = 1;
            if(source.carry.fadeStart !== null){
                alpha = 1 - Math.min(1, (time - source.carry.fadeStart) / 140);
                if(alpha > 0) animating = true;
                else source.carry = null;
            }
            if(source.carry){
                carry = {x:snapshot.point.x, y:snapshot.point.y,
                    radius:source.carry.radius, alpha};
            }
        }
        source.renderedOutline = outline;
        source.lastSnapshot = snapshot;
        if(!source.transition){
            source.dropletState = dropletStateFromSnapshot(
                source.dropletState,
                snapshot,
                source.pointerSpeed,
            );
        }
        if(source.pointerSpeed > 0.05) animating = true;

        const metrics = snapshot.metrics;
        const sizeResponse = 1 - Math.exp(-metrics.shortSide / 180);
        const gooBlur = 2.5 + 6 * sizeResponse;
        const gooGain = gooBlur * 6;
        const gooShift = gooGain / -2;
        const edgeGlowBlur = Math.min(Math.max(metrics.shortSide / 16, 3.5), 7.5);
        const filterBleed = Math.max(edgeGlowBlur * 4 + 4, gooBlur * 4 + 4);
        const carryBounds = carry ? {...carry} : null;
        const currentBounds = boundsFor(
            outline, source.targetShape, snapshot, filterBleed + metrics.dropletGlowRadius, carryBounds,
        );
        const dirty = unionBounds(previousBounds, currentBounds);
        const scissor = scissorBounds(dirty);
        if(scissor.width > 0 && scissor.height > 0){
            const baseVertices = [];
            appendOutlineGeometry(baseVertices, outline);
            drawMask(resources.targets.base, baseVertices, scissor);
            drawMask(resources.targets.source, sourceGeometry(outline, snapshot, carry), scissor);

            blur(resources.targets.source, resources.targets.ping, scissor, gooBlur, true);
            blur(resources.targets.ping, resources.targets.blurred, scissor, gooBlur, false);

            drawFullscreen(resources.programs.edge, resources.targets.source, scissor, uniforms => {
                bindTexture(0, resources.targets.blurred.texture, uniforms.uBlurredSource);
                gl.uniform3f(uniforms.uGoo, gooGain, gooShift, 2 * dpr);
                gl.uniform2f(uniforms.uTextureSize, canvas.width, canvas.height);
            });
            blur(resources.targets.source, resources.targets.ping, scissor, edgeGlowBlur, true);
            blur(resources.targets.ping, resources.targets.source, scissor, edgeGlowBlur, false);

            const haloFade = metrics.stretch >= 0
                ? 1
                : smoothstep01((-metrics.stretch) / (metrics.dropletGlowRadius * 0.9));
            const visualFade = Number.isFinite(source.frame.visualFade) ? Math.max(0, source.frame.visualFade) : 1;
            const haloOpacity = source.frame.showCursorGlow === false
                ? 0
                : opacity * visualFade * haloFade;
            const glow = colorToRgba(source.frame.glowColor, [0.443, 0.518, 1, 1]);
            drawFullscreen(resources.programs.halo, resources.targets.ping, scissor, uniforms => {
                gl.uniform2f(uniforms.uViewportOrigin, viewport.left, viewport.top);
                gl.uniform1f(uniforms.uDpr, dpr);
                gl.uniform1f(uniforms.uCanvasHeight, canvas.height);
                gl.uniform4f(uniforms.uHalo,
                    snapshot.point.x, snapshot.point.y, metrics.dropletGlowRadius, haloOpacity);
                gl.uniform3f(uniforms.uGlowColor, glow[0], glow[1], glow[2]);
            });
            const haloBlur = Math.max(4, metrics.dropletGlowRadius * 0.12);
            blur(resources.targets.ping, resources.targets.auxiliary, scissor, haloBlur, true);
            blur(resources.targets.auxiliary, resources.targets.ping, scissor, haloBlur, false);

            const surface = colorToRgba(source.frame.surfaceColor, [0.384, 0.455, 0.961, 1]);
            const darkMode = source.frame.darkMode === true;
            drawFullscreen(resources.programs.composite, null, scissor, uniforms => {
                bindTexture(0, resources.targets.blurred.texture, uniforms.uBlurredSource);
                bindTexture(1, resources.targets.base.texture, uniforms.uBaseMask);
                bindTexture(2, resources.targets.source.texture, uniforms.uEdgeGlow);
                bindTexture(3, resources.targets.ping.texture, uniforms.uHaloTexture);
                gl.uniform2f(uniforms.uTextureSize, canvas.width, canvas.height);
                gl.uniform2f(uniforms.uViewportOrigin, viewport.left, viewport.top);
                gl.uniform1f(uniforms.uDpr, dpr);
                gl.uniform1f(uniforms.uCanvasHeight, canvas.height);
                gl.uniform3f(uniforms.uSurfaceColor, surface[0], surface[1], surface[2]);
                gl.uniform4f(uniforms.uStyle,
                    (darkMode ? 0.16 : 0.10) * visualFade * opacity,
                    0.98 * visualFade * opacity,
                    (darkMode ? 0.42 : 0.32) * visualFade * opacity,
                    opacity);
                gl.uniform3f(uniforms.uGoo, gooGain, gooShift, 1.5 * dpr);
                gl.uniform4f(uniforms.uCarry,
                    carry?.x ?? 0, carry?.y ?? 0, carry?.radius ?? 0, carry?.alpha ?? 0);
            });
        }
        previousBounds = currentBounds;
        if(removeAfterFrame){
            sources.delete(source.id);
            pickActive();
            schedule();
            return;
        }
        if(animating || (wasMorphing && !source.transition)) schedule();
    }

    function fadeOut(sourceId, durationMs = 150) {
        if(destroyed) return;
        const source = sources.get(sourceId);
        if(!source) return;
        if(sourceId !== activeId){
            sources.delete(sourceId);
            pickActive();
            return;
        }
        if(source.opacityTransition?.to === 0 && source.opacityTransition.removeOnComplete) return;
        const duration = fadeDuration(durationMs);
        if(duration <= 0){
            remove(sourceId);
            return;
        }
        const time = nowFrom(windowRef);
        const opacity = renderedOpacityAt(source, time);
        source.frame = {...source.frame, opacity:0};
        source.renderedOpacity = opacity;
        source.opacityTransition = {
            from:opacity,
            to:0,
            startTime:time,
            duration,
            removeOnComplete:true,
        };
        schedule();
    }

    function remove(sourceId) {
        if(destroyed) return;
        const wasActive = sourceId === activeId;
        sources.delete(sourceId);
        pickActive();
        if(wasActive) schedule();
    }

    function onContextLost(event) {
        event.preventDefault?.();
        if(destroyed || terminal) return;
        if(animationFrame !== null) cancelFrame(animationFrame);
        animationFrame = null;
        resources = null;
        gl = null;
        setStatus(STATUS_LOST);
    }

    function onContextRestored() {
        if(destroyed || terminal || status !== STATUS_LOST) return;
        if(initialize()) schedule();
    }

    canvas.addEventListener?.('webglcontextlost', onContextLost);
    canvas.addEventListener?.('webglcontextrestored', onContextRestored);
    const unsubscribeViewport = subscribeToViewport(windowRef, () => {
        if(status !== STATUS_READY) return;
        resizeBackingStore();
        schedule();
    });
    initialize();

    return {
        update,
        fadeOut,
        remove,
        getStatus:() => status,
        destroy(){
            if(destroyed) return;
            destroyed = true;
            if(animationFrame !== null) cancelFrame(animationFrame);
            animationFrame = null;
            unsubscribeViewport();
            canvas.removeEventListener?.('webglcontextlost', onContextLost);
            canvas.removeEventListener?.('webglcontextrestored', onContextRestored);
            deleteResources(gl, resources);
            resources = null;
            gl = null;
            sources.clear();
            activeId = null;
        },
    };
}

export {
    BLUR_FRAGMENT_SHADER_SOURCE,
    EDGE_FRAGMENT_SHADER_SOURCE,
    FRAGMENT_SHADER_SOURCE,
    HALO_FRAGMENT_SHADER_SOURCE,
    MASK_FRAGMENT_SHADER_SOURCE,
    MASK_VERTEX_SHADER_SOURCE,
    VERTEX_SHADER_SOURCE,
} from './shaders.js';
export {
    cappedMidShape,
    dropletStateFromSnapshot,
    interpolateMorph,
    isCarryEligible,
    liquidSnapshot,
    morphDuration,
    visualBounds,
} from './renderState.js';
export {
    applyCarryAdhesion,
    buildLiquidOutline,
    interpolateLiquidOutlines,
    midOutlineBetween,
    outlineBounds,
    roundedRectOutlinePoints,
} from './svgModel.js';
