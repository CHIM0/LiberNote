import React from 'react';
import {computeLiquidMetrics} from '../liquidPhysics.js';

function finite(value, fallback = 0) {
    return Number.isFinite(Number(value)) ? Number(value) : fallback;
}

function darkSurface(target) {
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

function normalizeShape(shape) {
    if(!shape) return null;
    const width = Math.max(0, finite(shape.width));
    const height = Math.max(0, finite(shape.height));
    return {left:finite(shape.left), top:finite(shape.top), width, height};
}

/**
 * SVG fallback for pending/lost/unavailable WebGL. It deliberately contains
 * no defs, filter attributes, or filter region writes so Safari never hits
 * the SVG filter path that motivated the WebGL implementation.
 */
export default function FilterlessLiquidRect({
    element,
    className = '',
    opacity = 1,
    pointPosition,
    enablePointerLiquid = true,
}) {
    const shape = (() => {
        try{
            const rect = element?.getBoundingClientRect?.();
            return normalizeShape(rect);
        }catch(error){
            return null;
        }
    })();
    if(!shape || shape.width <= 0 || shape.height <= 0) return null;

    const pointer = {
        x:finite(pointPosition?.x, shape.left + shape.width / 2),
        y:finite(pointPosition?.y, shape.top + shape.height / 2),
    };
    const metrics = computeLiquidMetrics(shape, pointer);
    const enabled = enablePointerLiquid !== false;
    const dark = darkSurface(element?.startContainer?.parentElement ?? element);
    const visualFade = 1 - 0.62 * Math.pow(
        Math.min(Math.max((shape.width * shape.height) / Math.max(1, (globalThis.innerWidth ?? 1) * (globalThis.innerHeight ?? 1)), 0), 1),
        0.72,
    );
    const surfaceColor = dark ? '#c6cfff' : '#6274f5';
    const glowColor = dark ? '#dce2ff' : '#7184ff';
    const dropletVisible = enabled && metrics.dropletRadius > 0.5;
    const neckVisible = dropletVisible && metrics.neckRadius > 0;
    const dropletX = enabled ? pointer.x : shape.left + shape.width / 2;
    const dropletY = enabled ? pointer.y : shape.top + shape.height / 2;
    const fillOpacity = (dark ? 0.16 : 0.10) * visualFade;
    const strokeOpacity = 0.98 * visualFade;
    const children = [
        React.createElement('rect', {
            key:'base', x:shape.left, y:shape.top, width:shape.width, height:shape.height,
            rx:metrics.radius, fill:surfaceColor, fillOpacity, stroke:surfaceColor,
            strokeOpacity, strokeWidth:'1.5',
        }),
    ];
    if(neckVisible){
        children.push(React.createElement('line', {
            key:'neck', x1:metrics.anchor.x, y1:metrics.anchor.y, x2:dropletX, y2:dropletY,
            stroke:surfaceColor, strokeWidth:Math.max(1, metrics.neckRadius * 1.7),
            strokeLinecap:'round', opacity:strokeOpacity,
        }));
    }
    if(dropletVisible){
        children.push(React.createElement('circle', {
            key:'droplet', className:'filterless-liquid-droplet', cx:dropletX, cy:dropletY,
            r:metrics.dropletRadius, fill:surfaceColor, fillOpacity,
            stroke:surfaceColor, strokeOpacity, strokeWidth:'1.5',
        }));
        children.push(React.createElement('circle', {
            key:'glow', className:'filterless-liquid-droplet-glow', cx:dropletX, cy:dropletY,
            r:metrics.dropletGlowRadius, fill:glowColor, fillOpacity:0.08 * visualFade,
        }));
    }
    return React.createElement('g', {
        className:`selected-rect filterless-liquid-rect ${className}`,
        opacity,
        'data-liquid-surface':'true',
        'data-liquid-fallback':'true',
        'data-liquid-status':'fallback',
    }, children);
}

export {normalizeShape};
