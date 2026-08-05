import { describe, expect, it } from 'vitest';
import { mergeAll } from '../src/content/sticker/geometry';

describe('sticker rectangle geometry', () => {
    it('keeps separated rectangles and sorts them by position', () => {
        const rectangles = [
            { x: 20, y: 20, width: 5, height: 5 },
            { x: 0, y: 0, width: 5, height: 5 },
        ];

        expect(mergeAll(rectangles)).toEqual([
            { x: 0, y: 0, width: 5, height: 5 },
            { x: 20, y: 20, width: 5, height: 5 },
        ]);
    });

    it('merges touching rectangles exactly like the annotation renderer', () => {
        const rectangles = [
            { x: 0, y: 0, width: 10, height: 10 },
            { x: 10, y: 0, width: 10, height: 10 },
        ];

        expect(mergeAll(rectangles)).toEqual([
            { x: 0, y: 0, width: 20, height: 10 },
        ]);
    });

    it('keeps wrapped text lines separate when their glyph boxes overlap vertically', () => {
        const rectangles = [
            { x: 38.8125, y: 90.984375, width: 224.03125, height: 36 },
            { x: 8, y: 124.578125, width: 120.9375, height: 36 },
            { x: 8, y: 158.171875, width: 254.296875, height: 36 },
        ];

        expect(mergeAll(rectangles)).toEqual(rectangles);
    });

    it('merges horizontally overlapping fragments from the same visual line', () => {
        const rectangles = [
            { x: 0, y: 10, width: 80, height: 36 },
            { x: 60, y: 0, width: 50, height: 14 },
        ];

        expect(mergeAll(rectangles)).toEqual([
            { x: 0, y: 0, width: 110, height: 46 },
        ]);
    });
});
