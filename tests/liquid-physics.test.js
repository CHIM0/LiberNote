import { describe, expect, it } from 'vitest';
import { computeLiquidMetrics } from '../src/content/liquidPhysics';

// f 是 stretch/detachAt 的原始比例（0~1），stretchRatio = smoothstep01(f)
function neckAtRawFraction(width, height, f) {
    const rect = {left: 0, top: 0, width, height};
    const base = computeLiquidMetrics(rect, {x: width + 1, y: height / 2});
    const d = f * base.detachAt;
    return computeLiquidMetrics(rect, {x: width + d, y: height / 2});
}

describe('liquid neck curve', () => {
    it('keeps the neck radius inside [2.2, neckMax] across the whole neck zone', () => {
        for (const [width, height] of [[400, 200], [100, 60], [800, 600]]) {
            for (const f of [0.02, 0.1, 0.25, 0.5, 0.75, 0.9, 0.98]) {
                const m = neckAtRawFraction(width, height, f);
                expect(m.relaxing).toBe(false);
                expect(m.neckRadius).toBeGreaterThanOrEqual(2.2);
                expect(m.neckRadius).toBeLessThanOrEqual(m.neckMax);
            }
        }
    });

    it('starts and ends the neck at zero at the exact boundaries', () => {
        for (const [width, height] of [[400, 200], [100, 60], [800, 600]]) {
            const atEdge = neckAtRawFraction(width, height, 0);
            expect(atEdge.stretch).toBe(0);
            expect(atEdge.neckRadius).toBe(0);

            const atDetach = computeLiquidMetrics(
                {left: 0, top: 0, width, height},
                {x: width + atEdge.detachAt + 0.01, y: height / 2},
            );
            expect(atDetach.relaxing).toBe(true);
            expect(atDetach.neckRadius).toBe(0);
        }
    });

    it('reaches full width earlier and stays wide longer', () => {
        const early = neckAtRawFraction(400, 200, 0.25);
        const late = neckAtRawFraction(400, 200, 0.85);
        expect(early.neckRadius).toBeGreaterThan(early.neckMax * 0.95);
        expect(early.neckRadius).toBeGreaterThan(late.neckRadius);
        expect(late.neckRadius).toBeGreaterThanOrEqual(2.2);
    });

    it('does not change the separation (relaxing) boundary', () => {
        for (const [width, height] of [[400, 200], [100, 60], [800, 600]]) {
            const base = computeLiquidMetrics({left: 0, top: 0, width, height}, {x: width + 1, y: height / 2});
            const justBefore = computeLiquidMetrics(
                {left: 0, top: 0, width, height},
                {x: width + base.detachAt - 0.01, y: height / 2},
            );
            const atDetach = computeLiquidMetrics(
                {left: 0, top: 0, width, height},
                {x: width + base.detachAt + 0.01, y: height / 2},
            );
            expect(justBefore.relaxing).toBe(false);
            expect(atDetach.relaxing).toBe(true);
        }
    });
});
