import React from 'react';
import {createRoot} from 'react-dom/client';
import FilterlessLiquidRect from '../../src/content/liquid/FilterlessLiquidRect.js';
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

window.__libernoteSafariLiquid = {
    createWebGLLiquidHarness,
    createTerminalUnavailableHarness,
    mountFilterlessFallback,
};
