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
});
