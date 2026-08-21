import React from 'react';
import {createRoot} from 'react-dom/client';
import FilterlessLiquidRect from '../../src/content/liquid/FilterlessLiquidRect.js';
import SvgLiquidRect from '../../src/content/SvgLiquidRect.js';
import SafariWebGLLiquidRect from '../../src/content/liquid/SafariWebGLLiquidRect.js';
import {SafariLiquidProvider} from '../../src/content/liquid/context.js';
import {
    createSafariLiquidService,
    LIQUID_STATUS_READY,
    LIQUID_STATUS_UNAVAILABLE,
} from '../../src/content/liquid/SafariLiquidService.js';

// This is intentionally a very small browser entry point. The shader, render
// state, and service behavior remain imported from the checked-in source.
function createWebGLLiquidHarness(canvas) {
    const gl = canvas.getContext('webgl2');
    let drawCount = null;
    if(gl && typeof gl.drawArrays === 'function'){
        try{
            const drawArrays = gl.drawArrays.bind(gl);
            let count = 0;
            const probe = (...args) => {
                count++;
                return drawArrays(...args);
            };
            gl.drawArrays = probe;
            if(gl.drawArrays === probe) drawCount = () => count;
        }catch(error){
            // Some WebKit builds expose read-only WebGL methods. Pixel checks
            // still cover rendering in that case; draw-count stabilization is
            // asserted only when this test-only probe is observable.
        }
    }
    const service = createSafariLiquidService({canvas});
    return {
        canvas,
        gl,
        service,
        getDrawCount:() => drawCount?.(),
        readPixels(){
            if(!gl || !canvas.width || !canvas.height) return null;
            const pixels = new Uint8Array(canvas.width * canvas.height * 4);
            gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
            return pixels;
        },
        status:() => service.getStatus(),
    };
}

function createTerminalUnavailableHarness(canvas) {
    let publish;
    const manager = {
        getStatus:() => LIQUID_STATUS_UNAVAILABLE,
        update(){},
        remove(){},
        destroy(){},
    };
    const service = createSafariLiquidService({
        canvas,
        rendererFactory:(_canvas, {onStatusChange}) => {
            publish = onStatusChange;
            onStatusChange(LIQUID_STATUS_UNAVAILABLE);
            return manager;
        },
    });
    return {
        service,
        status:() => service.getStatus(),
        attemptReady:() => publish?.(LIQUID_STATUS_READY),
    };
}

function mountFilterlessFallback(target, element, options = {}) {
    const root = createRoot(target);
    root.render(React.createElement(
        'svg',
        {id:'safari-liquid-fallback-svg', width:'100%', height:'100%', 'aria-hidden':'true'},
        React.createElement(FilterlessLiquidRect, {element, ...options}),
    ));
    return root;
}

function mountSvgReference(target, element, options = {}) {
    const root = createRoot(target);
    const render = (nextElement = element, nextOptions = options) => root.render(React.createElement(
        'svg',
        {
            width:'100%', height:'100%', viewBox:`0 0 ${window.innerWidth} ${window.innerHeight}`,
            style:{position:'fixed', inset:0, overflow:'visible', pointerEvents:'none'},
            'aria-hidden':'true',
        },
        React.createElement(SvgLiquidRect, {
            element:nextElement,
            opacity:1,
            translate:{x:0, y:0},
            className:'',
            showCursorGlow:true,
            enablePointerLiquid:true,
            ...nextOptions,
        }),
    ));
    render();
    return {render, unmount:() => root.unmount()};
}

function mountWebGLRect(target, service, element, options = {}) {
    const root = createRoot(target);
    const render = (nextElement = element, nextOptions = options) => root.render(React.createElement(
        SafariLiquidProvider,
        {service},
        React.createElement(SafariWebGLLiquidRect, {
            element:nextElement,
            sourceId:'scroll-regression',
            priority:20,
            opacity:1,
            pointPosition:null,
            enablePointerLiquid:true,
            ...nextOptions,
        }),
    ));
    render();
    return {render, unmount:() => root.unmount()};
}

window.__libernoteSafariLiquid = {
    createWebGLLiquidHarness,
    createTerminalUnavailableHarness,
    mountFilterlessFallback,
    mountSvgReference,
    mountWebGLRect,
};
