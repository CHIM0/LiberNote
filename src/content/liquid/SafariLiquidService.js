import {createWebGLLiquidRenderer} from './index.js';
import {subscribeToViewport} from '../../domain/viewport.js';

export const LIQUID_STATUS_PENDING = 'pending';
export const LIQUID_STATUS_READY = 'ready';
export const LIQUID_STATUS_LOST = 'lost';
export const LIQUID_STATUS_UNAVAILABLE = 'unavailable';

function clearCanvasDrawingBuffer(canvas) {
    // A lost WebGL context cannot accept gl.clear(). Resetting the backing
    // store is the portable way to discard any composited pixels before the
    // canvas is hidden; the renderer restores its size on context recovery.
    const width = canvas?.width;
    const height = canvas?.height;
    if(!Number.isFinite(width) || !Number.isFinite(height) || (!width && !height)) return;
    try{
        canvas.width = 0;
        canvas.height = 0;
        canvas.width = width;
        canvas.height = height;
    }catch(error){
        // Some test doubles and WebKit transient states expose read-only
        // dimensions. Visibility/opacity still prevents stale pixels.
    }
}

function setCanvasVisibility(canvas, visible) {
    if(!canvas?.style) return;
    if(!visible) clearCanvasDrawingBuffer(canvas);
    canvas.style.visibility = visible ? 'visible' : 'hidden';
    // Opacity is an additional guard against stale pixels during a WebGL
    // context-loss event, when the old framebuffer may remain composited.
    canvas.style.opacity = visible ? '1' : '0';
}

/**
 * Own one renderer and one canvas for a Safari content-root lifetime.
 * Renderer failures are converted to an observable terminal status so React
 * can select the filterless fallback without creating another WebGL context.
 */
export function createSafariLiquidService({
    canvas,
    windowRef = globalThis.window,
    rendererFactory = createWebGLLiquidRenderer,
    onStatusChange,
    removeCanvasOnDestroy = false,
} = {}) {
    if(!canvas) throw new TypeError('canvas is required');

    let status = LIQUID_STATUS_PENDING;
    let terminalUnavailable = false;
    let destroyed = false;
    let manager = null;
    const listeners = new Set();
    const geometryListeners = new Set();
    const scrollListeners = new Set();
    let geometryVersion = 0;
    let geometryFrame = null;
    let geometryPending = false;
    const requestGeometryFrame = callback => (
        typeof windowRef?.requestAnimationFrame === 'function'
            ? windowRef.requestAnimationFrame(callback)
            : windowRef?.setTimeout?.(callback, 0) ?? setTimeout(callback, 0)
    );
    const cancelGeometryFrame = frame => {
        if(typeof windowRef?.cancelAnimationFrame === 'function') windowRef.cancelAnimationFrame(frame);
        else if(typeof windowRef?.clearTimeout === 'function') windowRef.clearTimeout(frame);
        else clearTimeout(frame);
    };
    const publishGeometryInvalidation = () => {
        if(destroyed || geometryPending) return;
        geometryPending = true;
        geometryFrame = requestGeometryFrame(() => {
            geometryPending = false;
            geometryFrame = null;
            if(destroyed) return;
            geometryVersion++;
            for(const listener of [...geometryListeners]){
                try{
                    listener();
                }catch(error){
                    windowRef?.console?.error?.('Safari liquid geometry listener failed', error);
                }
            }
        });
    };
    const onWindowScroll = () => {
        if(destroyed) return;
        for(const listener of [...scrollListeners]){
            try{
                listener();
            }catch(error){
                windowRef?.console?.error?.('Safari liquid scroll listener failed', error);
            }
        }
    };
    windowRef?.addEventListener?.('scroll', onWindowScroll, true);
    const unsubscribeViewport = subscribeToViewport(windowRef, publishGeometryInvalidation);
    setCanvasVisibility(canvas, false);

    const publish = nextStatus => {
        if(terminalUnavailable && nextStatus !== LIQUID_STATUS_UNAVAILABLE) return;
        if(status === nextStatus) return;
        status = nextStatus;
        if(nextStatus === LIQUID_STATUS_UNAVAILABLE) terminalUnavailable = true;
        setCanvasVisibility(canvas, nextStatus === LIQUID_STATUS_READY);
        try{
            onStatusChange?.(nextStatus);
        }catch(error){
            windowRef?.console?.error?.('Safari liquid status callback failed', error);
        }
        for(const listener of [...listeners]){
            try{
                listener();
            }catch(error){
                windowRef?.console?.error?.('Safari liquid status listener failed', error);
            }
        }
    };

    try{
        manager = rendererFactory(canvas, {
            windowRef,
            onStatusChange:publish,
        });
        const initialStatus = manager?.getStatus?.();
        if(initialStatus) publish(initialStatus);
    }catch(error){
        windowRef?.console?.error?.('Safari liquid renderer initialization failed', error);
        publish(LIQUID_STATUS_UNAVAILABLE);
    }

    return {
        windowRef,
        subscribe(listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        getStatus:() => status,
        subscribeToGeometry(listener) {
            geometryListeners.add(listener);
            return () => geometryListeners.delete(listener);
        },
        getGeometryVersion:() => geometryVersion,
        subscribeToScroll(listener) {
            scrollListeners.add(listener);
            return () => scrollListeners.delete(listener);
        },
        update(sourceId, frameState, priority) {
            if(destroyed || !manager || status === LIQUID_STATUS_UNAVAILABLE) return;
            manager.update(sourceId, frameState, priority);
        },
        fadeOut(sourceId, durationMs = 150) {
            if(destroyed || !manager || status === LIQUID_STATUS_UNAVAILABLE) return;
            if(typeof manager.fadeOut === 'function') manager.fadeOut(sourceId, durationMs);
            else manager.remove(sourceId);
        },
        remove(sourceId) {
            if(destroyed || !manager) return;
            manager.remove(sourceId);
        },
        getManager:() => manager,
        destroy() {
            if(destroyed) return;
            destroyed = true;
            manager?.destroy?.();
            manager = null;
            unsubscribeViewport();
            windowRef?.removeEventListener?.('scroll', onWindowScroll, true);
            if(geometryPending && geometryFrame !== null) cancelGeometryFrame(geometryFrame);
            geometryPending = false;
            geometryFrame = null;
            geometryListeners.clear();
            scrollListeners.clear();
            listeners.clear();
            setCanvasVisibility(canvas, false);
            if(removeCanvasOnDestroy) canvas.remove?.();
        },
    };
}
