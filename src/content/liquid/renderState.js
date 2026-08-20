import {clamp, computeLiquidMetrics, smoothstep01} from '../liquidPhysics.js';

const MAX_MID_SIDE = 420;
export const MIN_MORPH_DURATION = 150;
export const MAX_MORPH_DURATION = 520;

export function normalizeShape(shape, name = 'shape') {
    const normalized = {
        left:Number(shape?.left),
        top:Number(shape?.top),
        width:Number(shape?.width),
        height:Number(shape?.height),
    };
    if(!Object.values(normalized).every(Number.isFinite)
        || normalized.width <= 0 || normalized.height <= 0){
        throw new TypeError(`${name} must contain finite left/top and positive width/height`);
    }
    return normalized;
}

export function sameShape(a, b) {
    return Boolean(a && b)
        && a.left === b.left && a.top === b.top
        && a.width === b.width && a.height === b.height;
}

export function morphDuration(from, to, requestedDuration) {
    if(Number.isFinite(requestedDuration)){
        return clamp(requestedDuration, MIN_MORPH_DURATION, MAX_MORPH_DURATION);
    }
    const fromCx = from.left + from.width / 2;
    const fromCy = from.top + from.height / 2;
    const toCx = to.left + to.width / 2;
    const toCy = to.top + to.height / 2;
    const travel = Math.hypot(toCx - fromCx, toCy - fromCy)
        + (Math.abs(to.width - from.width) + Math.abs(to.height - from.height)) * 0.5;
    return clamp(150 + travel * 0.6, MIN_MORPH_DURATION, MAX_MORPH_DURATION);
}

function interpolateShape(a, b, t) {
    return {
        left:a.left + (b.left - a.left) * t,
        top:a.top + (b.top - a.top) * t,
        width:a.width + (b.width - a.width) * t,
        height:a.height + (b.height - a.height) * t,
    };
}

export function cappedMidShape(from, to) {
    const raw = interpolateShape(from, to, 0.5);
    const scale = Math.min(1, MAX_MID_SIDE / Math.max(raw.width, raw.height));
    const width = raw.width * scale;
    const height = raw.height * scale;
    return {
        left:raw.left + (raw.width - width) / 2,
        top:raw.top + (raw.height - height) / 2,
        width,
        height,
    };
}

// A cubic old -> capped pill -> new path. Splitting at the pill makes large
// transitions visibly gather before they spread into the destination.
export function interpolateMorph(from, to, progress) {
    const t = clamp(progress, 0, 1);
    const mid = cappedMidShape(from, to);
    if(t <= 0.5) return interpolateShape(from, mid, smoothstep01(t * 2));
    return interpolateShape(mid, to, smoothstep01((t - 0.5) * 2));
}

export function colorToRgba(value, fallback) {
    const color = typeof value === 'string' ? value.trim() : '';
    const hex = /^#([0-9a-f]{3,8})$/i.exec(color);
    if(hex){
        let digits = hex[1];
        if(digits.length === 3 || digits.length === 4){
            digits = [...digits].map(character => character + character).join('');
        }
        if(digits.length === 6) digits += 'ff';
        if(digits.length === 8){
            return [0, 2, 4, 6].map(index => parseInt(digits.slice(index, index + 2), 16) / 255);
        }
    }
    const rgb = /^rgba?\(\s*([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/i.exec(color);
    if(rgb){
        return [clamp(+rgb[1] / 255, 0, 1), clamp(+rgb[2] / 255, 0, 1),
            clamp(+rgb[3] / 255, 0, 1), clamp(rgb[4] === undefined ? 1 : +rgb[4], 0, 1)];
    }
    return fallback.slice();
}

export function liquidSnapshot(frame, shape, pointerSpeed = 0) {
    const point = Number.isFinite(frame.pointPosition?.x) && Number.isFinite(frame.pointPosition?.y)
        ? {x:frame.pointPosition.x, y:frame.pointPosition.y}
        : {x:shape.left + shape.width / 2, y:shape.top + shape.height / 2};
    const raw = computeLiquidMetrics(shape, point);
    const enabled = frame.enablePointerLiquid !== false;
    const metrics = enabled ? raw : {
        ...raw,
        stretch:-Math.max(raw.bulgeZone, 4), pull:0, bulge:0,
        neckRadius:0, neckOffset:0, dropletRadius:0, relaxing:false,
    };
    const fastFactor = metrics.relaxing ? 1 : 1 - smoothstep01((pointerSpeed - 1) / 1.2);
    return {point, metrics, enabled, fastFactor};
}

// Carry eligibility mirrors Rect's established semantics. Separation speed is
// captured exactly once, on the frame that first becomes detached, then kept
// stable until the droplet reconnects. Static Range surfaces always reset it.
export function dropletStateFromSnapshot(previous, snapshot, separationSpeed) {
    if(!snapshot.enabled || !snapshot.metrics.relaxing){
        return {radius:snapshot.metrics.dropletRadius, detached:false, separationSpeed:0};
    }
    return {
        radius:snapshot.metrics.dropletRadius,
        detached:true,
        separationSpeed:previous?.detached
            ? previous.separationSpeed
            : Math.max(0, Number(separationSpeed) || 0),
    };
}

export function isCarryEligible(dropletState) {
    return Boolean(dropletState?.detached)
        && Number.isFinite(dropletState.separationSpeed)
        && dropletState.separationSpeed < 0.9
        && dropletState.radius > 0;
}

export function visualBounds(shape, snapshot, glowBleed = 36, carry = null) {
    const {metrics, point, enabled} = snapshot;
    let left = shape.left;
    let top = shape.top;
    let right = shape.left + shape.width;
    let bottom = shape.top + shape.height;
    if(enabled && metrics.dropletRadius > 0){
        const reach = Math.max(metrics.dropletGlowRadius, metrics.dropletRadius * 1.3);
        left = Math.min(left, point.x - reach);
        top = Math.min(top, point.y - reach);
        right = Math.max(right, point.x + reach);
        bottom = Math.max(bottom, point.y + reach);
    }
    if(carry?.radius > 0){
        left = Math.min(left, carry.x - carry.radius);
        top = Math.min(top, carry.y - carry.radius);
        right = Math.max(right, carry.x + carry.radius);
        bottom = Math.max(bottom, carry.y + carry.radius);
    }
    return {left:left - glowBleed, top:top - glowBleed,
        right:right + glowBleed, bottom:bottom + glowBleed};
}

export function unionBounds(a, b) {
    if(!a) return b;
    if(!b) return a;
    return {left:Math.min(a.left, b.left), top:Math.min(a.top, b.top),
        right:Math.max(a.right, b.right), bottom:Math.max(a.bottom, b.bottom)};
}
