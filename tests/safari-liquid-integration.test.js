// @vitest-environment jsdom
import React from 'react';
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {renderToStaticMarkup} from 'react-dom/server';
import {afterAll, beforeAll, describe, expect, it, vi} from 'vitest';
import {detectSafariRenderingEnvironment} from '../src/content/liquid/runtime.js';
import {
    createSafariLiquidService,
    LIQUID_STATUS_LOST,
    LIQUID_STATUS_READY,
    LIQUID_STATUS_UNAVAILABLE,
} from '../src/content/liquid/SafariLiquidService.js';
import FilterlessLiquidRect from '../src/content/liquid/FilterlessLiquidRect.js';
import {createLiquidCanvasRoot} from '../src/content/liquid/layer.js';
import SafariWebGLLiquidRect from '../src/content/liquid/SafariWebGLLiquidRect.js';
import {SafariLiquidProvider} from '../src/content/liquid/context.js';

const previousActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
beforeAll(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
});

const safariMacNavigator = {
    userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
    vendor:'Apple Computer, Inc.',
};

function eventWindow() {
    const listeners = new Map();
    const frames = [];
    return {
        innerWidth:1024,
        innerHeight:768,
        devicePixelRatio:1,
        console:{error:vi.fn()},
        addEventListener:vi.fn((name, handler) => {
            if(!listeners.has(name)) listeners.set(name, new Set());
            listeners.get(name).add(handler);
        }),
        removeEventListener:vi.fn((name, handler) => listeners.get(name)?.delete(handler)),
        requestAnimationFrame:vi.fn(callback => {
            frames.push(callback);
            return frames.length;
        }),
        cancelAnimationFrame:vi.fn(),
        dispatch(name) {
            for(const handler of listeners.get(name) ?? []) handler({type:name});
        },
        flushFrames() {
            while(frames.length) frames.shift()(0);
        },
    };
}

describe('Safari liquid runtime integration', () => {
    it('uses compile-time Safari capability while excluding Chromium-family UAs', () => {
        expect(detectSafariRenderingEnvironment({
            compileTimeSafari:true,
            navigatorRef:{userAgent:'Chrome/130.0', vendor:'Google Inc.'},
        })).toBe(true);
        expect(detectSafariRenderingEnvironment({navigatorRef:safariMacNavigator})).toBe(true);
        expect(detectSafariRenderingEnvironment({
            navigatorRef:{
                userAgent:'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0 Mobile/15E148 Safari/604.1',
                vendor:'Apple Computer, Inc.',
            },
        })).toBe(false);
        expect(detectSafariRenderingEnvironment({
            navigatorRef:{
                userAgent:'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
                vendor:'Google Inc.',
            },
        })).toBe(false);
        expect(detectSafariRenderingEnvironment({
            navigatorRef:{
                userAgent:'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Mobile Safari/537.36',
                vendor:'Google Inc.',
            },
        })).toBe(false);
    });

    it('hides the canvas on loss, exposes status, and destroys one manager', () => {
        const canvas = {style:{}, remove:vi.fn()};
        let publish;
        const manager = {
            getStatus:vi.fn(() => LIQUID_STATUS_READY),
            update:vi.fn(),
            remove:vi.fn(),
            destroy:vi.fn(),
        };
        const service = createSafariLiquidService({
            canvas,
            windowRef:{console:{error:vi.fn()}},
            rendererFactory:vi.fn((_canvas, options) => {
                publish = options.onStatusChange;
                return manager;
            }),
            removeCanvasOnDestroy:true,
        });
        const listener = vi.fn();
        const unsubscribe = service.subscribe(listener);

        expect(service.getStatus()).toBe(LIQUID_STATUS_READY);
        expect(canvas.style.visibility).toBe('visible');
        publish(LIQUID_STATUS_LOST);
        expect(service.getStatus()).toBe(LIQUID_STATUS_LOST);
        expect(canvas.style.visibility).toBe('hidden');
        expect(canvas.style.opacity).toBe('0');
        expect(listener).toHaveBeenCalledOnce();

        publish(LIQUID_STATUS_UNAVAILABLE);
        publish(LIQUID_STATUS_READY);
        expect(service.getStatus()).toBe(LIQUID_STATUS_UNAVAILABLE);
        service.update('element', {shape:{left:0, top:0, width:20, height:20}}, 20);
        expect(manager.update).not.toHaveBeenCalled();
        unsubscribe();
        service.destroy();
        expect(manager.destroy).toHaveBeenCalledOnce();
        expect(canvas.remove).toHaveBeenCalledOnce();
    });

    it('renders a filterless SVG fallback with the shared liquid metrics', () => {
        const element = {
            getBoundingClientRect:() => ({left:10, top:20, width:100, height:40}),
            ownerDocument:{defaultView:{getComputedStyle:() => ({backgroundColor:'rgb(255, 255, 255)'})}},
        };
        const html = renderToStaticMarkup(React.createElement(FilterlessLiquidRect, {
            element,
            pointPosition:{x:120, y:40},
            opacity:1,
        }));
        expect(html).toContain('data-liquid-fallback="true"');
        expect(html).toContain('<rect');
        expect(html).not.toContain('<defs');
        expect(html).not.toContain('filter=');
    });

    it('inserts exactly one non-interactive canvas below the paint layer', () => {
        const paintLayer = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        paintLayer.id = 'libernote-paint-layer';
        document.body.append(paintLayer);
        const first = createLiquidCanvasRoot(document, paintLayer);
        const second = createLiquidCanvasRoot(document, paintLayer);

        expect(first).toBe(second);
        expect(first.nextSibling).toBe(paintLayer);
        expect(first.style.pointerEvents).toBe('none');
        expect(first.style.zIndex).toBe('9998');
        expect(document.querySelectorAll('#libernote-liquid-layer')).toHaveLength(1);
    });

    it('resubmits after resize, then keeps the selection removed after captured scroll', () => {
        const viewportWindow = eventWindow();
        const canvas = {style:{}};
        const manager = {
            getStatus:() => LIQUID_STATUS_READY,
            update:vi.fn(),
            fadeOut:vi.fn(),
            remove:vi.fn(),
            destroy:vi.fn(),
        };
        const service = createSafariLiquidService({
            canvas,
            windowRef:viewportWindow,
            rendererFactory:vi.fn(() => manager),
        });
        const element = document.createElement('article');
        let rect = {left:40, top:80, width:180, height:72};
        vi.spyOn(element, 'getBoundingClientRect').mockImplementation(() => rect);
        document.body.append(element);
        const host = document.createElement('div');
        document.body.append(host);
        const root = createRoot(host);

        act(() => {
            root.render(React.createElement(
                SafariLiquidProvider,
                {service},
                React.createElement(SafariWebGLLiquidRect, {element, sourceId:'element', priority:20}),
            ));
        });
        expect(manager.update).toHaveBeenCalledTimes(1);

        rect = {...rect, left:55};
        viewportWindow.innerWidth = 900;
        viewportWindow.dispatch('resize');
        act(() => viewportWindow.flushFrames());
        expect(manager.update).toHaveBeenCalledTimes(2);
        expect(manager.update.mock.calls.at(-1)[1].shape).toMatchObject({left:55});

        rect = {...rect, top:22};
        viewportWindow.dispatch('scroll');
        expect(manager.fadeOut).toHaveBeenCalledWith('element', 150);
        act(() => viewportWindow.flushFrames());
        expect(manager.update).toHaveBeenCalledTimes(2);

        rect = {...rect, left:70};
        viewportWindow.innerWidth = 880;
        viewportWindow.dispatch('resize');
        act(() => viewportWindow.flushFrames());
        expect(manager.update).toHaveBeenCalledTimes(2);

        act(() => {
            root.render(React.createElement(
                SafariLiquidProvider,
                {service},
                React.createElement(SafariWebGLLiquidRect, {
                    element,
                    sourceId:'element',
                    priority:20,
                    pointPosition:{x:96, y:84},
                }),
            ));
        });
        expect(manager.update).toHaveBeenCalledTimes(3);
        expect(manager.update.mock.calls.at(-1)[1]).toMatchObject({
            shape:{left:70, top:22},
            pointPosition:{x:96, y:84},
        });

        act(() => root.unmount());
        service.destroy();
        expect(manager.remove).toHaveBeenCalledWith('element');
        expect(viewportWindow.removeEventListener).toHaveBeenCalledWith(
            'scroll', expect.any(Function), true,
        );
        expect(viewportWindow.removeEventListener).toHaveBeenCalledWith(
            'resize', expect.any(Function),
        );
    });
});
