import {describe, expect, it, vi} from 'vitest';
import {
    BLUR_FRAGMENT_SHADER_SOURCE,
    createWebGLLiquidRenderer,
    EDGE_FRAGMENT_SHADER_SOURCE,
    FRAGMENT_SHADER_SOURCE,
    HALO_FRAGMENT_SHADER_SOURCE,
    MASK_FRAGMENT_SHADER_SOURCE,
    VERTEX_SHADER_SOURCE,
} from '../src/content/liquid/index.js';

function eventTarget() {
    const listeners = new Map();
    return {
        addEventListener:vi.fn((name, handler) => {
            if(!listeners.has(name)) listeners.set(name, new Set());
            listeners.get(name).add(handler);
        }),
        removeEventListener:vi.fn((name, handler) => listeners.get(name)?.delete(handler)),
        emit(name, event = {}) {
            for(const handler of listeners.get(name) ?? []) handler(event);
        },
    };
}

function mockGl({compile = true, link = true} = {}) {
    const gl = {
        VERTEX_SHADER:0x8b31, FRAGMENT_SHADER:0x8b30, COMPILE_STATUS:0x8b81,
        LINK_STATUS:0x8b82, BLEND:0x0be2, SCISSOR_TEST:0x0c11,
        ONE:1, ONE_MINUS_SRC_ALPHA:0x0303, COLOR_BUFFER_BIT:0x4000,
        TRIANGLES:4, ARRAY_BUFFER:0x8892, FLOAT:0x1406, DYNAMIC_DRAW:0x88e8,
        TEXTURE_2D:0x0de1, TEXTURE_MIN_FILTER:0x2801, TEXTURE_MAG_FILTER:0x2800,
        TEXTURE_WRAP_S:0x2802, TEXTURE_WRAP_T:0x2803, LINEAR:0x2601,
        CLAMP_TO_EDGE:0x812f, RGBA:0x1908, UNSIGNED_BYTE:0x1401,
        FRAMEBUFFER:0x8d40, COLOR_ATTACHMENT0:0x8ce0, FRAMEBUFFER_COMPLETE:0x8cd5,
        TEXTURE0:0x84c0,
        createShader:vi.fn(type => ({type})), shaderSource:vi.fn(), compileShader:vi.fn(),
        getShaderParameter:vi.fn(() => compile), getShaderInfoLog:vi.fn(() => 'compile failed'),
        deleteShader:vi.fn(), createProgram:vi.fn(() => ({})), attachShader:vi.fn(),
        linkProgram:vi.fn(), getProgramParameter:vi.fn(() => link),
        getProgramInfoLog:vi.fn(() => 'link failed'), deleteProgram:vi.fn(),
        getUniformLocation:vi.fn((_program, name) => name), createVertexArray:vi.fn(() => ({})),
        deleteVertexArray:vi.fn(), createBuffer:vi.fn(() => ({})), deleteBuffer:vi.fn(),
        bindBuffer:vi.fn(), bufferData:vi.fn(), enableVertexAttribArray:vi.fn(),
        vertexAttribPointer:vi.fn(), useProgram:vi.fn(), bindVertexArray:vi.fn(), enable:vi.fn(),
        disable:vi.fn(), blendFunc:vi.fn(), clearColor:vi.fn(), viewport:vi.fn(),
        scissor:vi.fn(), clear:vi.fn(), uniform2f:vi.fn(), uniform1f:vi.fn(),
        uniform1i:vi.fn(), uniform3f:vi.fn(), uniform4f:vi.fn(), uniform4fv:vi.fn(),
        createTexture:vi.fn(() => ({})), deleteTexture:vi.fn(), bindTexture:vi.fn(),
        texParameteri:vi.fn(), texImage2D:vi.fn(), activeTexture:vi.fn(),
        createFramebuffer:vi.fn(() => ({})), deleteFramebuffer:vi.fn(),
        bindFramebuffer:vi.fn(), framebufferTexture2D:vi.fn(),
        checkFramebufferStatus:vi.fn(() => 0x8cd5), drawArrays:vi.fn(),
    };
    return gl;
}

function harness(options = {}) {
    const frames = [];
    const windowEvents = eventTarget();
    const windowRef = {
        ...windowEvents,
        innerWidth:500,
        innerHeight:300,
        devicePixelRatio:options.dpr ?? 1,
        performance:{now:vi.fn(() => options.now ?? 100)},
        requestAnimationFrame:vi.fn(callback => {
            frames.push(callback);
            return frames.length;
        }),
        cancelAnimationFrame:vi.fn(),
    };
    const canvasEvents = eventTarget();
    const gl = options.gl ?? mockGl();
    const canvas = {
        ...canvasEvents,
        width:0,
        height:0,
        style:{},
        getContext:vi.fn(() => options.noContext ? null : gl),
    };
    return {
        gl, canvas, windowRef, frames,
        flush(time = 100) {
            const callback = frames.shift();
            expect(callback).toBeTypeOf('function');
            callback(time);
        },
    };
}

const frame = (left, pointPosition = {x:left + 20, y:20}) => ({
    shape:{left, top:0, width:80, height:40},
    pointPosition,
    opacity:1,
    visualFade:1,
    surfaceColor:'#6274f5',
    glowColor:'#7184ff',
    enablePointerLiquid:true,
});

describe('WebGL liquid manager', () => {
    it('compiles the SVG-equivalent multi-pass filter graph synchronously', () => {
        const h = harness();
        const manager = createWebGLLiquidRenderer(h.canvas, {windowRef:h.windowRef});

        expect(manager.getStatus()).toBe('ready');
        expect(h.canvas.getContext).toHaveBeenCalledWith('webgl2', expect.objectContaining({antialias:false}));
        expect(VERTEX_SHADER_SOURCE).toContain('#version 300 es');
        expect(MASK_FRAGMENT_SHADER_SOURCE).toMatch(/SourceGraphic|vAlpha/);
        expect(BLUR_FRAGMENT_SHADER_SOURCE).toMatch(/uSigma/);
        expect(EDGE_FRAGMENT_SHADER_SOURCE).toMatch(/erodedGoo/);
        expect(HALO_FRAGMENT_SHADER_SOURCE).toMatch(/0\.34/);
        expect(FRAGMENT_SHADER_SOURCE).toMatch(/uBlurredSource/);
        expect(FRAGMENT_SHADER_SOURCE).toMatch(/uEdgeGlow/);
        expect(h.gl.compileShader).toHaveBeenCalledTimes(10);
        expect(h.gl.createTexture).toHaveBeenCalledTimes(5);
    });

    it('caps DPR at two, configures premultiplied blending, and resizes from viewport events', () => {
        const h = harness({dpr:3});
        const manager = createWebGLLiquidRenderer(h.canvas, {windowRef:h.windowRef});

        expect(h.canvas).toMatchObject({width:1000, height:600});
        expect(h.gl.texImage2D).toHaveBeenCalledTimes(5);
        h.windowRef.innerWidth = 320;
        h.windowRef.innerHeight = 240;
        h.windowRef.emit('resize');
        h.flush(); // viewport subscriber's coalescing frame
        h.flush(); // renderer frame requested by the subscriber
        expect(h.canvas).toMatchObject({width:640, height:480});
        manager.destroy();
    });

    it('arbitrates by priority then recency and stops after a stable frame', () => {
        const h = harness();
        const manager = createWebGLLiquidRenderer(h.canvas, {windowRef:h.windowRef});
        manager.update('low', frame(10), 1);
        manager.update('high', frame(200), 4);
        h.flush(100);

        const renderedXs = h.gl.bufferData.mock.calls.at(-1)[1]
            .filter((_value, index) => index % 3 === 0);
        expect(Math.min(...renderedXs)).toBeGreaterThan(190);
        expect(Math.max(...renderedXs)).toBeGreaterThan(275);
        expect(h.gl.drawArrays.mock.calls.length).toBeGreaterThanOrEqual(10);
        expect(h.frames).toHaveLength(0);

        manager.update('peer', frame(400), 4);
        h.flush(105);
        let latestXs = h.gl.bufferData.mock.calls.at(-1)[1].filter((_value, index) => index % 3 === 0);
        expect(Math.min(...latestXs)).toBeGreaterThan(390);
        manager.remove('peer');
        h.flush(108);

        manager.update('recent-low', frame(300), 1);
        h.flush(110);
        latestXs = h.gl.bufferData.mock.calls.at(-1)[1].filter((_value, index) => index % 3 === 0);
        expect(Math.min(...latestXs)).toBeGreaterThan(190);
        manager.remove('high');
        h.flush(120);
        latestXs = h.gl.bufferData.mock.calls.at(-1)[1].filter((_value, index) => index % 3 === 0);
        expect(Math.min(...latestXs)).toBeGreaterThan(290);
    });

    it('clears the previously rendered selection when its active source is removed', () => {
        const h = harness();
        const manager = createWebGLLiquidRenderer(h.canvas, {windowRef:h.windowRef});
        manager.update('element', frame(40), 20);
        h.flush(100);
        const clearCountAfterPaint = h.gl.clear.mock.calls.length;

        manager.remove('element');
        expect(h.frames).toHaveLength(1);
        h.flush(116);

        expect(h.gl.bindFramebuffer).toHaveBeenLastCalledWith(h.gl.FRAMEBUFFER, null);
        expect(h.gl.disable).toHaveBeenLastCalledWith(h.gl.SCISSOR_TEST);
        expect(h.gl.clear.mock.calls.length).toBe(clearCountAfterPaint + 1);
        expect(h.frames).toHaveLength(0);
    });

    it('fades a source in, fades it out once, and clears it after the transition', () => {
        const h = harness({now:100});
        const manager = createWebGLLiquidRenderer(h.canvas, {windowRef:h.windowRef});
        const fadingFrame = {...frame(40), fadeDurationMs:150};
        const latestOpacity = () => h.gl.uniform4f.mock.calls
            .filter(call => call[0] === 'uStyle').at(-1)[4];

        manager.update('element', fadingFrame, 20);
        h.flush(100);
        expect(latestOpacity()).toBe(0);
        h.flush(175);
        expect(latestOpacity()).toBeGreaterThan(0);
        expect(latestOpacity()).toBeLessThan(1);
        h.flush(250);
        expect(latestOpacity()).toBe(1);
        expect(h.frames).toHaveLength(0);

        h.windowRef.performance.now.mockReturnValue(250);
        manager.fadeOut('element', 150);
        manager.fadeOut('element', 150);
        h.flush(250);
        expect(latestOpacity()).toBe(1);
        h.flush(325);
        expect(latestOpacity()).toBeGreaterThan(0);
        expect(latestOpacity()).toBeLessThan(1);
        h.flush(400);
        expect(latestOpacity()).toBe(0);
        h.flush(416);
        expect(h.gl.bindFramebuffer).toHaveBeenLastCalledWith(h.gl.FRAMEBUFFER, null);
        expect(h.frames).toHaveLength(0);

        h.windowRef.performance.now.mockReturnValue(500);
        manager.update('element', fadingFrame, 20);
        h.flush(500);
        expect(latestOpacity()).toBe(0);
        h.flush(575);
        expect(latestOpacity()).toBeGreaterThan(0);
        expect(latestOpacity()).toBeLessThan(1);
    });

    it('scissors the union of previous and current glow bounds', () => {
        const h = harness();
        const manager = createWebGLLiquidRenderer(h.canvas, {windowRef:h.windowRef});
        manager.update('source', frame(20), 1);
        h.flush(100);
        manager.update('source', {...frame(100), transition:{startTime:100, durationMs:150}}, 1);
        h.flush(175);

        const [x, y, width, height] = h.gl.scissor.mock.calls.at(-1);
        expect(x).toBeLessThan(20);
        expect(width).toBeGreaterThan(160);
        expect(width).toBeLessThan(h.canvas.width);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(height).toBeLessThan(h.canvas.height);
        expect(h.gl.bufferData).toHaveBeenCalled();
    });

    it('never carries a connected nonzero-radius droplet or a static Range state', () => {
        const h = harness();
        const manager = createWebGLLiquidRenderer(h.canvas, {windowRef:h.windowRef});
        manager.update('source', frame(0, {x:85, y:20}), 1);
        h.flush(100);
        manager.update('source', frame(120, {x:85, y:20}), 1);
        h.flush(100);
        expect(h.gl.uniform4f.mock.calls.filter(call => call[0] === 'uCarry').at(-1).slice(1)).toEqual([0, 0, 0, 0]);

        manager.update('source', {...frame(120), enablePointerLiquid:false}, 1);
        h.flush(100);
        manager.update('source', {...frame(240), enablePointerLiquid:false}, 1);
        h.flush(100);
        expect(h.gl.uniform4f.mock.calls.filter(call => call[0] === 'uCarry').at(-1).slice(1)).toEqual([0, 0, 0, 0]);
    });

    it('carries a slowly detached droplet but rejects a fast detached sweep', () => {
        const slow = harness();
        const slowManager = createWebGLLiquidRenderer(slow.canvas, {windowRef:slow.windowRef});
        slowManager.update('source', frame(0, {x:120, y:20}), 1);
        slow.flush(100);
        slow.windowRef.performance.now.mockReturnValue(110);
        slowManager.update('source', frame(160, {x:120, y:20}), 1);
        slow.flush(110);
        const slowCarry = slow.gl.uniform4f.mock.calls.filter(call => call[0] === 'uCarry').at(-1);
        expect(slowCarry[3]).toBeGreaterThan(0);
        expect(slowCarry[4]).toBe(1);

        const fast = harness();
        const fastManager = createWebGLLiquidRenderer(fast.canvas, {windowRef:fast.windowRef});
        fastManager.update('source', frame(0, {x:20, y:20}), 1);
        fast.flush(100);
        fast.windowRef.performance.now.mockReturnValue(110);
        fastManager.update('source', frame(0, {x:120, y:20}), 1);
        fast.flush(110);
        fast.windowRef.performance.now.mockReturnValue(120);
        fastManager.update('source', frame(160, {x:120, y:20}), 1);
        fast.flush(120);
        expect(fast.gl.uniform4f.mock.calls.filter(call => call[0] === 'uCarry').at(-1).slice(1)).toEqual([0, 0, 0, 0]);
    });

    it('keeps the same carried droplet timeline when a morph is interrupted', () => {
        const h = harness({now:0});
        const manager = createWebGLLiquidRenderer(h.canvas, {windowRef:h.windowRef});
        manager.update('source', frame(0, {x:120, y:20}), 1);
        h.flush(0);
        h.windowRef.performance.now.mockReturnValue(10);
        manager.update('source', frame(160, {x:120, y:20}), 1);
        h.flush(20);
        h.windowRef.performance.now.mockReturnValue(30);
        manager.update('source', frame(260, {x:120, y:20}), 1);
        h.flush(40);

        const carry = h.gl.uniform4f.mock.calls.filter(call => call[0] === 'uCarry').at(-1);
        expect(carry.slice(1, 4)).toEqual([120, 20, expect.any(Number)]);
        expect(carry[4]).toBe(1);
    });

    it('reports loss, prevents default, rebuilds on restore, and tears down idempotently', () => {
        const h = harness();
        const statuses = [];
        const manager = createWebGLLiquidRenderer(h.canvas, {windowRef:h.windowRef, onStatusChange:s => statuses.push(s)});
        const loss = {preventDefault:vi.fn()};
        h.canvas.emit('webglcontextlost', loss);
        expect(loss.preventDefault).toHaveBeenCalledOnce();
        expect(manager.getStatus()).toBe('lost');
        h.canvas.emit('webglcontextrestored');
        expect(manager.getStatus()).toBe('ready');
        expect(h.canvas.getContext).toHaveBeenCalledTimes(2);
        expect(statuses).toEqual(['ready', 'lost', 'ready']);

        manager.destroy();
        manager.destroy();
        expect(h.canvas.removeEventListener).toHaveBeenCalledTimes(2);
    });

    it('makes failed initialization terminally unavailable', () => {
        const h = harness({noContext:true});
        const statuses = [];
        const manager = createWebGLLiquidRenderer(h.canvas, {windowRef:h.windowRef, onStatusChange:s => statuses.push(s)});
        expect(manager.getStatus()).toBe('unavailable');
        expect(statuses).toEqual(['unavailable']);
        h.canvas.emit('webglcontextrestored');
        expect(h.canvas.getContext).toHaveBeenCalledTimes(1);
    });

    it('makes a failed restoration unavailable for the rest of the session', () => {
        const h = harness();
        const manager = createWebGLLiquidRenderer(h.canvas, {windowRef:h.windowRef});
        h.canvas.getContext.mockReturnValueOnce(null);
        h.canvas.emit('webglcontextlost', {preventDefault:vi.fn()});
        h.canvas.emit('webglcontextrestored');

        expect(manager.getStatus()).toBe('unavailable');
        h.canvas.emit('webglcontextrestored');
        expect(h.canvas.getContext).toHaveBeenCalledTimes(2);
    });
});
