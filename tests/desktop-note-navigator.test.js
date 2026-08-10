// @vitest-environment jsdom
import {describe, expect, it, vi} from 'vitest';
import {
    clusterNoteMarkers,
    classifyRailProgress,
    createGlobalRailMapping,
    mapProgress,
    mapViewportRange,
    noteProgress,
    placePreviewAroundTarget,
    scrollToTarget,
    targetDocumentTop,
    unmapProgress,
    viewportDocumentRange,
    zoomGlobalRail,
} from '../src/domain/notePosition';

function targetAt(top, {width = 180, height = 40} = {}) {
    return {
        getBoundingClientRect: () => ({top, bottom:top + height, left:20, right:20 + width, width, height}),
    };
}

describe('desktop note navigation geometry', () => {
    it('maps the full document at 1× and only the followed document window after global zoom', () => {
        const identity = createGlobalRailMapping({magnification:1}, {start:.2, end:.3});
        expect([0, .23, .5, .91, 1].map(progress => mapProgress(progress, identity))).toEqual([0, .23, .5, .91, 1]);

        const mapping = createGlobalRailMapping({magnification:2}, {start:.45, end:.55});
        expect(mapping).toMatchObject({magnification:2, documentStart:.25, documentEnd:.75});
        expect(mapProgress(.25, mapping)).toBe(0);
        expect(mapProgress(.5, mapping)).toBeCloseTo(.5, 8);
        expect(mapProgress(.75, mapping)).toBe(1);
        expect(mapProgress(.1, mapping)).toBe(0);
        expect(mapProgress(.9, mapping)).toBe(1);
        expect(classifyRailProgress(.1, mapping)).toBe('before');
        expect(classifyRailProgress(.5, mapping)).toBe('visible');
        expect(classifyRailProgress(.9, mapping)).toBe('after');
        for(const progress of [.25, .36, .5, .64, .75]){
            expect(unmapProgress(mapProgress(progress, mapping), mapping)).toBeCloseTo(progress, 8);
        }
    });

    it('zooms the whole rail on a logarithmic scale and respects the viewport-sized upper bound', () => {
        const initial = {magnification:1};
        const zoomed = zoomGlobalRail(initial, -100, {start:.3, end:.4});
        expect(zoomed.magnification).toBeCloseTo(Math.SQRT2, 8);
        expect(zoomGlobalRail(zoomed, 100, {start:.3, end:.4}).magnification).toBeCloseTo(1, 8);
        expect(zoomGlobalRail({magnification:8}, -100, {start:.3, end:.4}).magnification).toBe(8);
        expect(zoomGlobalRail(initial, 100, {start:.3, end:.4}).magnification).toBe(1);
        expect(createGlobalRailMapping({magnification:8}, {start:.1, end:.35}).magnification).toBeCloseTo(4, 8);
    });

    it('holds the viewport capsule at mid-track while the global window follows scrolling', () => {
        const top = createGlobalRailMapping({magnification:2}, {start:0, end:.1});
        const firstMiddle = createGlobalRailMapping({magnification:2}, {start:.3, end:.4});
        const nextMiddle = createGlobalRailMapping({magnification:2}, {start:.4, end:.5});
        const bottom = createGlobalRailMapping({magnification:2}, {start:.9, end:1});

        expect(mapViewportRange({start:0, end:.1}, top)).toEqual({start:0, end:.2});
        expect(mapViewportRange({start:.3, end:.4}, firstMiddle).start).toBeCloseTo(.4, 8);
        expect(mapViewportRange({start:.3, end:.4}, firstMiddle).end).toBeCloseTo(.6, 8);
        expect(mapViewportRange({start:.4, end:.5}, nextMiddle).start).toBeCloseTo(.4, 8);
        expect(mapViewportRange({start:.4, end:.5}, nextMiddle).end).toBeCloseTo(.6, 8);
        expect(mapViewportRange({start:.9, end:1}, bottom)).toEqual({start:.8, end:1});
        expect(firstMiddle.documentStart).toBeCloseTo(.1, 8);
        expect(nextMiddle.documentStart).toBeCloseTo(.2, 8);
    });

    it('clusters markers by their mapped pixel distance and preserves every note', () => {
        const groups = clusterNoteMarkers([
            {noteid:'top', progress:.1, railProgress:.1},
            {noteid:'dense-a', progress:.4, railProgress:.2},
            {noteid:'dense-b', progress:.41, railProgress:.215},
            {noteid:'bottom', progress:.9, railProgress:.8},
        ], 400, 12);

        expect(groups.map(group => group.notes.map(note => note.noteid))).toEqual([
            ['top'],
            ['dense-a', 'dense-b'],
            ['bottom'],
        ]);
        expect(groups.flatMap(group => group.notes)).toHaveLength(4);
        expect(groups[1].railProgress).toBeCloseTo(.2075, 8);
        expect(groups[1].documentProgress).toBeCloseTo(.405, 8);
    });

    it('maps the current viewport through the global window and keeps a minimum visible capsule', () => {
        const mapping = createGlobalRailMapping({magnification:4}, {start:.49, end:.51});
        const mapped = mapViewportRange({start:.49, end:.51}, mapping, .08);

        expect(mapped.end - mapped.start).toBeCloseTo(.08, 8);
        expect((mapped.start + mapped.end) / 2).toBeCloseTo(.5, 8);
        expect(mapViewportRange({start:mapping.documentStart, end:mapping.documentStart + .01}, mapping)).toMatchObject({start:0});
        expect(mapViewportRange({start:mapping.documentEnd - .01, end:mapping.documentEnd}, mapping)).toMatchObject({end:1});
    });

    it('places previews fully in-bounds without covering their target whenever a side fits', () => {
        const viewport = {left:12, top:12, right:888, bottom:488};
        const preview = {width:300, height:180};
        const target = [{left:300, top:190, right:500, bottom:290, width:200, height:100}];
        const right = placePreviewAroundTarget(target, preview, viewport, {preferredSides:['right', 'left', 'below', 'above']});
        expect(right.side).toBe('right');
        expect(right.left).toBe(510);
        expect(right.left).toBeGreaterThanOrEqual(target[0].right + 10);
        expect(right.left + preview.width).toBeLessThanOrEqual(viewport.right);

        const wideTarget = [{left:12, top:120, right:888, bottom:220, width:876, height:100}];
        const below = placePreviewAroundTarget(wideTarget, preview, viewport, {preferredSides:['right', 'left', 'below', 'above']});
        expect(below.side).toBe('below');
        expect(below.top).toBe(230);
        expect(below.top + preview.height).toBeLessThanOrEqual(viewport.bottom);

        const rightEdgeTarget = [{left:700, top:160, right:880, bottom:250, width:180, height:90}];
        const left = placePreviewAroundTarget(rightEdgeTarget, preview, viewport, {preferredSides:['right', 'left', 'below', 'above']});
        expect(left.side).toBe('left');
        expect(left.left + preview.width).toBeLessThanOrEqual(rightEdgeTarget[0].left - 10);

        const bottomWideTarget = [{left:12, top:390, right:888, bottom:480, width:876, height:90}];
        const above = placePreviewAroundTarget(bottomWideTarget, preview, viewport, {preferredSides:['right', 'left', 'below', 'above']});
        expect(above.side).toBe('above');
        expect(above.top + preview.height).toBeLessThanOrEqual(bottomWideTarget[0].top - 10);
    });

    it('derives rail progress from the live target instead of a stored coordinate', () => {
        Object.defineProperty(document.documentElement, 'scrollHeight', {value:2000, configurable:true});
        Object.defineProperty(window, 'innerHeight', {value:500, configurable:true});
        Object.defineProperty(window, 'scrollY', {value:300, configurable:true});
        const target = targetAt(450);

        expect(targetDocumentTop(target)).toBe(750);
        expect(noteProgress(target)).toBeCloseTo(770 / 2000, 5);
    });

    it('reports the live document viewport', () => {
        Object.defineProperty(document.documentElement, 'scrollHeight', {value:2000, configurable:true});
        Object.defineProperty(window, 'innerHeight', {value:500, configurable:true});
        Object.defineProperty(window, 'scrollY', {value:300, configurable:true});

        expect(viewportDocumentRange()).toEqual({start:.15, end:.4});
    });

    it('scrolls the target into the reading zone and respects reduced motion', () => {
        Object.defineProperty(document.documentElement, 'scrollHeight', {value:2400, configurable:true});
        Object.defineProperty(window, 'innerHeight', {value:600, configurable:true});
        Object.defineProperty(window, 'scrollY', {value:0, configurable:true});
        window.matchMedia = vi.fn(() => ({matches:true}));
        window.scrollTo = vi.fn();

        expect(scrollToTarget(targetAt(1200))).toBe(true);
        expect(window.scrollTo).toHaveBeenCalledWith({top:996, behavior:'auto'});
    });
});
