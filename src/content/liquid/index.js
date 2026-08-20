import {getViewportBounds, subscribeToViewport} from '../../domain/viewport.js';
import {FRAGMENT_SHADER_SOURCE, VERTEX_SHADER_SOURCE} from './shaders.js';
import {
    colorToRgba,
    dropletStateFromSnapshot,
    interpolateMorph,
    isCarryEligible,
    liquidSnapshot,
    morphDuration,
    normalizeShape,
    sameShape,
    unionBounds,
    visualBounds,
} from './renderState.js';

const STATUS_READY = 'ready';
const STATUS_LOST = 'lost';
const STATUS_UNAVAILABLE = 'unavailable';

function nowFrom(windowRef) {
    return windowRef?.performance?.now?.() ?? Date.now();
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

export function createProgramResources(gl) {
    const vertex = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SOURCE);
    let fragment;
    try{
        fragment = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SOURCE);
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
    const uniformNames = [
        'uViewportOrigin', 'uDpr', 'uRect', 'uCornerRadius', 'uPointer',
        'uAnchorBulge', 'uNeck', 'uDroplet', 'uCarry', 'uSurfaceColor',
        'uGlowColor', 'uOpacityFade',
    ];
    const uniforms = Object.fromEntries(uniformNames.map(name => [name, gl.getUniformLocation(program, name)]));
    const vao = gl.createVertexArray();
    if(!vao){
        gl.deleteProgram(program);
        throw new Error('Unable to allocate WebGL vertex array');
    }
    return {program, vao, uniforms};
}

function deleteResources(gl, resources) {
    if(!gl || !resources) return;
    gl.deleteVertexArray?.(resources.vao);
    gl.deleteProgram?.(resources.program);
}

/**
 * Create the shared Safari liquid renderer.
 *
 * `update(sourceId, frameState, priority)` accepts:
 * - `shape`: required `{left, top, width, height}` viewport-coordinate rect.
 * - `previousShape`: optional old rect used as the morph origin.
 * - `pointPosition`: optional `{x,y}` viewport-coordinate pointer.
 * - `opacity`, `visualFade`: optional 0..1 multipliers (default 1).
 * - `surfaceColor`, `glowColor`: CSS hex or rgb/rgba strings.
 * - `enablePointerLiquid`: false produces the static Range-selection surface.
 * - `className`: accepted integration metadata; it has no shader-side effect.
 * - `transition`: optional `{fromShape, startTime, durationMs}`. Duration is
 *   clamped to 150..520ms; omitted values auto-start an old->pill->new morph.
 * Carry is automatic only when the prior rendered snapshot was detached and
 * its recorded separation speed was below 0.9 px/ms. Integrators must not
 * infer or submit carry eligibility; connected and static Range states cannot
 * carry, and an existing carry survives an interrupted morph.
 *
 * Larger numeric priority wins. Equal priorities select the latest update.
 * The returned manager exposes update/remove/destroy/getStatus. Status is one
 * of `ready`, `lost`, or session-terminal `unavailable`.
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
                // The fragment shader performs derivative-based analytic AA.
                // Avoiding MSAA materially reduces WebKit tile memory/bandwidth.
                antialias:false,
                premultipliedAlpha:true,
                preserveDrawingBuffer:false,
                powerPreference:'low-power',
            }) ?? null;
            if(!gl) throw new Error('WebGL2 is unavailable');
            resources = createProgramResources(gl);
            gl.useProgram(resources.program);
            gl.bindVertexArray(resources.vao);
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
            gl.enable(gl.SCISSOR_TEST);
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
        if(!gl) return;
        viewport = getViewportBounds(windowRef);
        const dpr = Math.min(Math.max(Number(windowRef?.devicePixelRatio) || 1, 1), 2);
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
        const transitionRequest = frameState?.transition ?? {};
        const explicitFrom = transitionRequest.fromShape ?? frameState?.previousShape;
        const changed = old && !sameShape(old.targetShape, shape);
        let transition = old?.transition ?? null;
        if(changed || (explicitFrom && !old)){
            const from = normalizeShape(explicitFrom ?? old.renderedShape ?? old.targetShape, 'transition.fromShape');
            transition = {
                from,
                to:shape,
                startTime:Number.isFinite(transitionRequest.startTime) ? transitionRequest.startTime : time,
                duration:morphDuration(from, shape, transitionRequest.durationMs),
            };
        }
        const point = Number.isFinite(frameState?.pointPosition?.x) && Number.isFinite(frameState?.pointPosition?.y)
            ? {x:frameState.pointPosition.x, y:frameState.pointPosition.y} : null;
        const source = {
            ...old,
            id:sourceId,
            frame:{...frameState, shape},
            targetShape:shape,
            renderedShape:old?.renderedShape ?? shape,
            transition,
            priority:Number.isFinite(Number(priority)) ? Number(priority) : 0,
            sequence:++sequence,
            pointerSpeed:old?.pointerSpeed ?? 0,
            lastPointer:old?.lastPointer ?? null,
            lastRenderTime:old?.lastRenderTime ?? time,
            carry:old?.carry ?? null,
        };
        if(changed && !source.carry && isCarryEligible(old?.dropletState)){
            source.carry = {
                x:old.lastSnapshot.point.x,
                y:old.lastSnapshot.point.y,
                radius:old.dropletState.radius,
                startTime:time,
            };
        }
        updatePointerSpeed(source, point, time);
        sources.set(sourceId, source);
        pickActive();
        schedule();
    }

    function applyUniforms(source, shape, snapshot, carry, dpr, pillFactor) {
        const u = resources.uniforms;
        const m = snapshot.metrics;
        const surface = colorToRgba(source.frame.surfaceColor, [0.384, 0.455, 0.961, 1]);
        const glow = colorToRgba(source.frame.glowColor, [0.443, 0.518, 1, 1]);
        const factor = snapshot.fastFactor;
        gl.uniform2f(u.uViewportOrigin, viewport.left, viewport.top);
        gl.uniform1f(u.uDpr, dpr);
        gl.uniform4f(u.uRect, shape.left, shape.top, shape.width, shape.height);
        const pillRadius = Math.min(shape.width, shape.height) / 2;
        gl.uniform1f(u.uCornerRadius, m.radius + (pillRadius - m.radius) * pillFactor);
        gl.uniform4f(u.uPointer, snapshot.point.x, snapshot.point.y, snapshot.enabled ? 1 : 0, canvas.height);
        gl.uniform4f(u.uAnchorBulge, m.anchor.x, m.anchor.y, m.bulge * factor, Math.max(1, m.dropletRadius * 0.45));
        gl.uniform4f(u.uNeck, m.neckX, m.neckY, m.neckRadius * factor, m.pull);
        gl.uniform4f(u.uDroplet, snapshot.point.x, snapshot.point.y, m.dropletRadius * factor, factor);
        gl.uniform4f(u.uCarry, carry?.x ?? 0, carry?.y ?? 0, carry?.radius ?? 0, carry?.alpha ?? 0);
        gl.uniform4fv(u.uSurfaceColor, surface);
        gl.uniform4fv(u.uGlowColor, glow);
        gl.uniform2f(u.uOpacityFade,
            Number.isFinite(source.frame.opacity) ? Math.max(0, source.frame.opacity) : 1,
            Number.isFinite(source.frame.visualFade) ? Math.max(0, source.frame.visualFade) : 1);
    }

    function scissorBounds(bounds, dpr) {
        const left = Math.max(0, Math.floor((bounds.left - viewport.left) * dpr));
        const right = Math.min(canvas.width, Math.ceil((bounds.right - viewport.left) * dpr));
        const top = Math.max(0, Math.floor((bounds.top - viewport.top) * dpr));
        const bottom = Math.min(canvas.height, Math.ceil((bounds.bottom - viewport.top) * dpr));
        return {x:left, y:Math.max(0, canvas.height - bottom), width:Math.max(0, right - left), height:Math.max(0, bottom - top)};
    }

    function render(timestamp) {
        animationFrame = null;
        if(status !== STATUS_READY || !gl || !resources || destroyed) return;
        const source = pickActive();
        const time = Number.isFinite(timestamp) ? timestamp : nowFrom(windowRef);
        const dpr = Math.min(Math.max(Number(windowRef?.devicePixelRatio) || 1, 1), 2);
        if(!source){
            gl.scissor(0, 0, canvas.width, canvas.height);
            gl.clear(gl.COLOR_BUFFER_BIT);
            previousBounds = null;
            return;
        }
        const elapsed = Math.max(0, time - source.lastRenderTime);
        source.lastRenderTime = time;
        // Match the SVG path: preserve the sampled speed for the first 50ms,
        // then decay once per animation frame while the pointer is idle.
        if(!source.lastPointer || time - source.lastPointer.time > 50){
            source.pointerSpeed *= 0.68 ** Math.max(1, elapsed / 16);
        }
        let shape = source.targetShape;
        let animating = false;
        let pillFactor = 0;
        if(source.transition){
            const progress = Math.max(0, Math.min(1, (time - source.transition.startTime) / source.transition.duration));
            shape = interpolateMorph(source.transition.from, source.transition.to, progress);
            pillFactor = 1 - Math.abs(progress * 2 - 1);
            animating = progress < 1;
            if(!animating) source.transition = null;
        }
        source.renderedShape = shape;
        const snapshot = liquidSnapshot(source.frame, shape, source.pointerSpeed);
        source.lastSnapshot = snapshot;
        source.dropletState = dropletStateFromSnapshot(
            source.dropletState,
            snapshot,
            source.pointerSpeed,
        );
        let carry = null;
        if(source.carry){
            const progress = Math.min(1, (time - source.carry.startTime) / 140);
            carry = {...source.carry, alpha:1 - progress};
            if(progress < 1) animating = true;
            else source.carry = null;
        }
        if(source.pointerSpeed > 0.03 && !snapshot.metrics.relaxing) animating = true;
        const currentBounds = visualBounds(shape, snapshot, 48, carry);
        const dirty = unionBounds(previousBounds, currentBounds);
        const scissor = scissorBounds(dirty, dpr);
        if(scissor.width > 0 && scissor.height > 0){
            gl.scissor(scissor.x, scissor.y, scissor.width, scissor.height);
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.useProgram(resources.program);
            gl.bindVertexArray(resources.vao);
            applyUniforms(source, shape, snapshot, carry, dpr, pillFactor);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
        }
        previousBounds = currentBounds;
        if(animating) schedule();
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

export {FRAGMENT_SHADER_SOURCE, VERTEX_SHADER_SOURCE} from './shaders.js';
export {
    cappedMidShape,
    dropletStateFromSnapshot,
    interpolateMorph,
    isCarryEligible,
    liquidSnapshot,
    morphDuration,
    visualBounds,
} from './renderState.js';
