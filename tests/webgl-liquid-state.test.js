import {describe, expect, it} from 'vitest';
import {
    cappedMidShape,
    dropletStateFromSnapshot,
    interpolateMorph,
    isCarryEligible,
    liquidSnapshot,
    morphDuration,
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
