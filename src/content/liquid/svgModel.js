import {clamp} from '../liquidPhysics.js';

export const LIQUID_EDGE_POINTS = 32;
export const LIQUID_CORNER_POINTS = 12;
export const LIQUID_TOTAL_POINTS = LIQUID_EDGE_POINTS * 4 + LIQUID_CORNER_POINTS * 4;
export const MAX_MID_SIDE = 420;

export function round2(value) {
    return Math.round(value * 100) / 100;
}

// This is the canonical geometry used by both the SVG renderer and Safari's
// WebGL filter pipeline. Keeping the 176 semantic vertices shared is what
// makes element morphs and local bulges line up exactly between backends.
export function roundedRectOutlinePoints(rect, radius) {
    const r = clamp(radius, 0, Math.min(rect.width, rect.height) / 2);
    const left = rect.left;
    const top = rect.top;
    const right = left + rect.width;
    const bottom = top + rect.height;
    const x0 = left + r;
    const x1 = right - r;
    const y0 = top + r;
    const y1 = bottom - r;
    const points = [];
    const pushEdge = (ax, ay, bx, by, nx, ny) => {
        for(let i = 0; i < LIQUID_EDGE_POINTS; i++){
            const t = i / (LIQUID_EDGE_POINTS - 1);
            points.push({x:ax + (bx - ax) * t, y:ay + (by - ay) * t, nx, ny});
        }
    };
    const pushArc = (cx, cy, startAngle, endAngle) => {
        for(let i = 0; i < LIQUID_CORNER_POINTS; i++){
            const angle = startAngle + (endAngle - startAngle) * i / (LIQUID_CORNER_POINTS - 1);
            points.push({
                x:cx + r * Math.cos(angle),
                y:cy + r * Math.sin(angle),
                nx:Math.cos(angle),
                ny:Math.sin(angle),
            });
        }
    };
    pushEdge(x0, top, x1, top, 0, -1);
    pushArc(x1, y0, -Math.PI / 2, 0);
    pushEdge(right, y0, right, y1, 1, 0);
    pushArc(x1, y1, 0, Math.PI / 2);
    pushEdge(x1, bottom, x0, bottom, 0, 1);
    pushArc(x0, y1, Math.PI / 2, Math.PI);
    pushEdge(left, y1, left, y0, -1, 0);
    pushArc(x0, y0, Math.PI, Math.PI * 1.5);
    return points;
}

export function buildLiquidOutline(outlinePoints, anchor, bulge, sigma) {
    const cutoffSq = sigma * sigma * 16;
    const twoSigmaSq = 2 * sigma * sigma;
    return outlinePoints.map(point => {
        const dx = point.x - anchor.x;
        const dy = point.y - anchor.y;
        const distSq = dx * dx + dy * dy;
        const falloff = distSq > cutoffSq ? 0 : Math.exp(-distSq / twoSigmaSq);
        return {
            x:round2(point.x + point.nx * bulge * falloff),
            y:round2(point.y + point.ny * bulge * falloff),
            nx:point.nx,
            ny:point.ny,
        };
    });
}

export function outlineToPath(outline) {
    return `${outline.map((point, index) => (
        `${index === 0 ? 'M' : 'L'}${round2(point.x)} ${round2(point.y)}`
    )).join('')}Z`;
}

export function buildLiquidPath(outlinePoints, anchor, bulge, sigma) {
    return outlineToPath(buildLiquidOutline(outlinePoints, anchor, bulge, sigma));
}

export function outlineBounds(outline) {
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for(const point of outline ?? []){
        left = Math.min(left, point.x);
        top = Math.min(top, point.y);
        right = Math.max(right, point.x);
        bottom = Math.max(bottom, point.y);
    }
    if(!Number.isFinite(left)) return null;
    return {left, top, right, bottom, width:right - left, height:bottom - top};
}

export function cubicEaseInOut(value) {
    const t = clamp(value, 0, 1);
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export function interpolateLiquidOutlines(start, mid, end, progress) {
    const p = cubicEaseInOut(progress);
    const w0 = (1 - p) * (1 - p);
    const w1 = 2 * p * (1 - p);
    const w2 = p * p;
    return start.map((point, index) => ({
        x:round2(w0 * point.x + w1 * mid[index].x + w2 * end[index].x),
        y:round2(w0 * point.y + w1 * mid[index].y + w2 * end[index].y),
        nx:w0 * point.nx + w1 * mid[index].nx + w2 * end[index].nx,
        ny:w0 * point.ny + w1 * mid[index].ny + w2 * end[index].ny,
    }));
}

export function midOutlineBetween(fromBounds, toShape) {
    const rect = {
        left:(fromBounds.left + toShape.left) / 2,
        top:(fromBounds.top + toShape.top) / 2,
        width:(fromBounds.width + toShape.width) / 2,
        height:(fromBounds.height + toShape.height) / 2,
    };
    const scale = Math.min(1, MAX_MID_SIDE / Math.max(rect.width, rect.height));
    rect.width *= scale;
    rect.height *= scale;
    return buildLiquidOutline(
        roundedRectOutlinePoints(rect, Math.min(rect.width, rect.height) / 2),
        {x:rect.left + rect.width / 2, y:rect.top + rect.height / 2},
        0,
        1,
    );
}

export function applyCarryAdhesion(outline, pointer, radius) {
    const bounds = outlineBounds(outline);
    if(!bounds || !pointer || !(radius > 0)) return {outline, reached:false};
    const edgeX = clamp(pointer.x, bounds.left, bounds.right);
    const edgeY = clamp(pointer.y, bounds.top, bounds.bottom);
    const dx = pointer.x - edgeX;
    const dy = pointer.y - edgeY;
    const distance = Math.hypot(dx, dy);
    if(distance <= 1e-3) return {outline, reached:true};
    const adhereT = 1 - (value => {
        const t = clamp(value, 0, 1);
        return t * t * (3 - 2 * t);
    })(distance / (radius + 44));
    const amount = radius * 0.9 * adhereT;
    if(amount <= 0.01) return {outline, reached:false};
    const ux = dx / distance;
    const uy = dy / distance;
    const sigma = Math.max(8, radius * 1.1);
    const cutoffSq = sigma * sigma * 16;
    const twoSigmaSq = 2 * sigma * sigma;
    const adhered = outline.map(point => {
        const tx = point.x - edgeX;
        const ty = point.y - edgeY;
        if(tx * ux + ty * uy <= 0) return point;
        const distSq = tx * tx + ty * ty;
        if(distSq > cutoffSq) return point;
        const falloff = Math.exp(-distSq / twoSigmaSq);
        return {...point,
            x:round2(point.x + ux * amount * falloff),
            y:round2(point.y + uy * amount * falloff)};
    });
    return {outline:adhered, reached:distance <= amount + 2};
}
