import {describe, expect, it} from 'vitest';
import {
    cappedMidShape,
    dropletStateFromSnapshot,
    interpolateMorph,
    isCarryEligible,
    liquidSnapshot,
    morphDuration,
    applyCarryAdhesion,
    buildLiquidOutline,
    interpolateLiquidOutlines,
    midOutlineBetween,
    outlineBounds,
    roundedRectOutlinePoints,
    visualBounds,
} from '../src/content/liquid/index.js';

describe('WebGL liquid render state', () => {
    it('uses the same detach and static-range semantics as liquidPhysics', () => {
        const shape = {left:0, top:0, width:200, height:80};
        const near = liquidSnapshot({pointPosition:{x:208, y:40}}, shape);
        const detached = liquidSnapshot({pointPosition:{x:240, y:40}}, shape);
        const range = liquidSnapshot({pointPosition:{x:240, y:40}, enablePointerLiquid:false}, shape);

        expect(near.metrics.neckRadius).toBeGreaterThan(0);
        expect(near.metrics.relaxing).toBe(false);
        expect(detached.metrics.relaxing).toBe(true);
        expect(detached.metrics.neckRadius).toBe(0);
        expect(range).toMatchObject({enabled:false, metrics:{relaxing:false, neckRadius:0, dropletRadius:0}});
    });

    it('suppresses a connected droplet at pointer speed but preserves a detached droplet', () => {
        const shape = {left:0, top:0, width:200, height:80};
        expect(liquidSnapshot({pointPosition:{x:205, y:40}}, shape, 2.2).fastFactor).toBe(0);
        expect(liquidSnapshot({pointPosition:{x:240, y:40}}, shape, 8).fastFactor).toBe(1);
    });

    it('records separation speed once and exposes strict carry eligibility', () => {
        const shape = {left:0, top:0, width:80, height:40};
        const detached = liquidSnapshot({pointPosition:{x:120, y:20}}, shape, 0.4);
        const first = dropletStateFromSnapshot(null, detached, 0.4);
        const retained = dropletStateFromSnapshot(first, detached, 4);

        expect(retained.separationSpeed).toBe(0.4);
        expect(isCarryEligible(retained)).toBe(true);
        expect(isCarryEligible({...retained, separationSpeed:0.9})).toBe(false);
        const connected = liquidSnapshot({pointPosition:{x:85, y:20}}, shape, 0);
        expect(isCarryEligible(dropletStateFromSnapshot(retained, connected, 0))).toBe(false);
    });

    it('morphs cubic old-to-capped-pill-to-new within the duration bounds', () => {
        const from = {left:0, top:0, width:1000, height:800};
        const to = {left:800, top:600, width:80, height:40};
        const mid = cappedMidShape(from, to);

        expect(Math.max(mid.width, mid.height)).toBe(420);
        expect(interpolateMorph(from, to, 0)).toEqual(from);
        expect(interpolateMorph(from, to, 0.5)).toEqual(mid);
        expect(interpolateMorph(from, to, 1)).toEqual(to);
        expect(morphDuration(from, to)).toBe(520);
        expect(morphDuration(from, to, 20)).toBe(150);
    });

    it('uses the SVG renderer semantic outline and quadratic morph exactly', () => {
        const fromShape = {left:10, top:20, width:200, height:80};
        const toShape = {left:300, top:180, width:120, height:48};
        const from = buildLiquidOutline(
            roundedRectOutlinePoints(fromShape, 10),
            {x:210, y:60}, 6, 14,
        );
        const mid = midOutlineBetween(outlineBounds(from), toShape);
        const to = buildLiquidOutline(
            roundedRectOutlinePoints(toShape, 10),
            {x:420, y:204}, 0, 14,
        );

        expect(from).toHaveLength(176);
        expect(mid).toHaveLength(176);
        expect(interpolateLiquidOutlines(from, mid, to, 0)).toEqual(from);
        const halfway = interpolateLiquidOutlines(from, mid, to, 0.5);
        expect(halfway[0].x).toBeCloseTo(
            (from[0].x + 2 * mid[0].x + to[0].x) / 4,
            1,
        );
        expect(interpolateLiquidOutlines(from, mid, to, 1)).toEqual(to);
    });

    it('matches the SVG carried-droplet adhesion displacement', () => {
        const shape = {left:0, top:0, width:100, height:40};
        const outline = buildLiquidOutline(
            roundedRectOutlinePoints(shape, 8),
            {x:100, y:20}, 0, 12,
        );
        const result = applyCarryAdhesion(outline, {x:118, y:20}, 10);
        expect(result.outline).toEqual(outline);
        expect(result.reached).toBe(false);
    });

    it('includes the shape, droplet, carry, and glow bleed in dirty bounds', () => {
        const shape = {left:100, top:100, width:80, height:40};
        const snapshot = liquidSnapshot({pointPosition:{x:200, y:120}}, shape);
        const bounds = visualBounds(shape, snapshot, 30, {x:50, y:70, radius:10});

        expect(bounds.left).toBeLessThanOrEqual(10);
        expect(bounds.top).toBeLessThanOrEqual(30);
        expect(bounds.right).toBeGreaterThan(210);
        expect(bounds.bottom).toBeGreaterThanOrEqual(170);
    });
});
