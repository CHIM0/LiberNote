import React, {useEffect, useLayoutEffect, useMemo, useRef} from 'react';
import FilterlessLiquidRect from './FilterlessLiquidRect.js';
import {
    useSafariLiquidGeometry,
    useSafariLiquidService,
    useSafariLiquidStatus,
} from './context.js';

const PRESELECTION_FADE_DURATION_MS = 150;

function finite(value, fallback = 0) {
    return Number.isFinite(Number(value)) ? Number(value) : fallback;
}

function shapeFor(element) {
    if(!element?.getBoundingClientRect) return null;
    try{
        const rect = element.getBoundingClientRect();
        const width = Math.max(0, finite(rect.width));
        const height = Math.max(0, finite(rect.height));
        return {left:finite(rect.left), top:finite(rect.top), width, height};
    }catch(error){
        return null;
    }
}

function isDark(target) {
    let current = target;
    while(current){
        const background = current.ownerDocument?.defaultView?.getComputedStyle?.(current)?.backgroundColor;
        const match = String(background ?? '').match(/rgba?\(([^)]+)\)/i);
        if(match){
            const channels = match[1].split(',').map(value => Number.parseFloat(value.trim()));
            const alpha = channels.length > 3 && Number.isFinite(channels[3]) ? channels[3] : 1;
            if(alpha > 0){
                return 0.3 * channels[0] + 0.59 * channels[1] + 0.11 * channels[2] <= 127.5;
            }
        }
        if(current.tagName !== 'IMG' && current.parentElement == null) break;
        current = current.parentElement;
    }
    return false;
}

function viewportArea(windowRef) {
    return Math.max(1, finite(windowRef?.innerWidth, 1) * finite(windowRef?.innerHeight, 1));
}

/**
 * Safari integration for the shared canvas. This component always subscribes
 * to service status; only its rendered branch changes, avoiding conditional
 * hook registration during context loss and restoration.
 */
export default function SafariWebGLLiquidRect({
    element,
    sourceId = 'element',
    priority = 20,
    className = '',
    opacity = 1,
    translate,
    pointPosition,
    showCursorGlow = true,
    enablePointerLiquid = true,
}) {
    const service = useSafariLiquidService();
    const status = useSafariLiquidStatus(service);
    // Resize/visual-viewport changes still invalidate geometry. Layout scroll
    // is handled separately below because, like the SVG selector, it ends the
    // current preselection instead of making the highlight follow the page.
    useSafariLiquidGeometry(service);
    const scrollHiddenRef = useRef(false);
    const lastInteractiveInputRef = useRef(null);
    const pointX = pointPosition?.x;
    const pointY = pointPosition?.y;
    const lastInteractiveInput = lastInteractiveInputRef.current;
    if(lastInteractiveInput?.element !== element
        || lastInteractiveInput?.pointX !== pointX
        || lastInteractiveInput?.pointY !== pointY){
        scrollHiddenRef.current = false;
        lastInteractiveInputRef.current = {element, pointX, pointY};
    }
    // Pointer updates already drive this component's render cadence. Re-read
    // the viewport rect on each render so resize/layout changes are reflected
    // in the submitted frame even when the selected node is unchanged.
    const shape = shapeFor(element);
    const dark = useMemo(
        () => isDark(element?.startContainer?.parentElement ?? element),
        [element],
    );
    const windowRef = service?.windowRef ?? globalThis.window;
    const visualFade = shape
        ? 1 - 0.62 * Math.pow(
            Math.min(Math.max((shape.width * shape.height) / viewportArea(windowRef), 0), 1),
            0.72,
        )
        : 1;
    const surfaceColor = dark ? '#c6cfff' : '#6274f5';
    const glowColor = dark ? '#dce2ff' : '#7184ff';

    // `translate` remains intentionally local to the legacy SVG path. The
    // WebGL renderer receives viewport geometry and pointer state only.
    void translate;

    useLayoutEffect(() => {
        if(!service) return undefined;
        if(!shape || shape.width <= 0 || shape.height <= 0){
            service.remove(sourceId);
            return undefined;
        }
        if(scrollHiddenRef.current) return undefined;
        service.update(sourceId, {
            shape,
            pointPosition,
            opacity,
            surfaceColor,
            glowColor,
            darkMode:dark,
            visualFade,
            enablePointerLiquid,
            showCursorGlow,
            className,
            fadeDurationMs:PRESELECTION_FADE_DURATION_MS,
        }, priority);
        return undefined;
    }, [
        service, sourceId, priority, shape, pointPosition, opacity,
        surfaceColor, glowColor, dark, visualFade, enablePointerLiquid, showCursorGlow, className,
    ]);

    useEffect(() => {
        if(!service) return undefined;
        return () => service.remove(sourceId);
    }, [service, sourceId]);

    useEffect(() => {
        if(!service?.subscribeToScroll) return undefined;
        return service.subscribeToScroll(() => {
            scrollHiddenRef.current = true;
            service.fadeOut(sourceId, PRESELECTION_FADE_DURATION_MS);
        });
    }, [service, sourceId]);

    if(status !== 'ready'){
        return React.createElement(FilterlessLiquidRect, {
            element, className, opacity, pointPosition, enablePointerLiquid,
        });
    }
    return null;
}

export {shapeFor};
