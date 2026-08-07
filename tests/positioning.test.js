// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import {
    findContainingBlock,
    isAxisAlignedContext,
    rectToLocal,
    resolveLocalBounds,
    resolveRangeLocalRects,
    unionLocalRects,
    viewportToLocal,
} from '../src/content/sticker/positioning';

function installLayout(element, {left = 0, top = 0, width = 200, height = 60} = {}) {
    const rect = {left, top, right: left + width, bottom: top + height, width, height};
    element.getClientRects = () => [rect];
    element.getBoundingClientRect = () => rect;
    Object.defineProperty(element, 'offsetWidth', {configurable: true, value: width});
    Object.defineProperty(element, 'offsetHeight', {configurable: true, value: height});
    return rect;
}

describe('positioning coordinate helpers', () => {
    it('converts viewport points through an axis-aligned local frame', () => {
        const frame = {originX: 10, originY: 20, scaleX: 2, scaleY: 3};
        expect(viewportToLocal(frame, 30, 50)).toEqual({x: 10, y: 10});
    });

    it('converts a viewport rect into a local rect', () => {
        const frame = {originX: 0, originY: 0, scaleX: 2, scaleY: 2};
        expect(rectToLocal(frame, {left: 0, top: 0, right: 20, bottom: 40})).toEqual({
            left: 0,
            top: 0,
            width: 10,
            height: 20,
        });
    });

    it('unions overlapping local rectangles', () => {
        expect(unionLocalRects([
            {left: 0, top: 0, width: 10, height: 10},
            {left: 5, top: 5, width: 20, height: 20},
            {left: 100, top: 100, width: 0, height: 0},
        ])).toEqual({
            left: 0,
            top: 0,
            width: 25,
            height: 25,
        });
    });
});

describe('positioning containing block detection', () => {
    it('finds the nearest positioned ancestor as the containing block', () => {
        document.body.innerHTML = `
            <div id="outer" style="position:relative">
                <div id="target">text</div>
            </div>
        `;
        const target = document.querySelector('#target');
        expect(findContainingBlock(target).id).toBe('outer');
    });

    it('uses the element itself when it is positioned', () => {
        document.body.innerHTML = '<div id="target" style="position:absolute">text</div>';
        const target = document.querySelector('#target');
        expect(findContainingBlock(target).id).toBe('target');
    });

    it('treats a rotated matrix as a non-axis-aligned context', () => {
        document.body.innerHTML = '<div id="target">text</div>';
        const target = document.querySelector('#target');
        const original = window.getComputedStyle.bind(window);
        vi.spyOn(window, 'getComputedStyle').mockImplementation(element => {
            if (element === target) {
                return {
                    display: 'block',
                    transform: 'matrix(0.96, 0.25, -0.25, 0.96, 0, 0)',
                    perspective: 'none',
                    position: 'static',
                };
            }
            return original(element);
        });
        expect(isAxisAlignedContext(target)).toBe(false);
        vi.restoreAllMocks();
    });
});

describe('positioning local bounds', () => {
    it('resolves an element border box into local coordinates', () => {
        document.body.innerHTML = '<div id="target" style="position:relative">text</div>';
        const target = document.querySelector('#target');
        installLayout(target);
        expect(resolveLocalBounds(target)).toEqual({
            left: 0,
            top: 0,
            width: 200,
            height: 60,
        });
    });

    it('accounts for the border when the element is its own containing block', () => {
        document.body.innerHTML = '<div id="target" style="position:relative;border:5px solid black">text</div>';
        const target = document.querySelector('#target');
        installLayout(target);
        target.getClientRects = () => [{
            left: 0,
            top: 0,
            right: 200,
            bottom: 60,
            width: 200,
            height: 60,
        }];
        const bounds = resolveLocalBounds(target);
        expect(bounds.left).toBe(-5);
        expect(bounds.top).toBe(-5);
        expect(bounds.width).toBe(200);
        expect(bounds.height).toBe(60);
    });

    it('resolves a text range into local rects against the mounted element', () => {
        document.body.innerHTML = '<p id="mount" style="position:relative">hello world</p>';
        const mount = document.querySelector('#mount');
        installLayout(mount, {left: 20, top: 10, width: 300, height: 40});
        const range = document.createRange();
        range.selectNodeContents(mount.firstChild);
        range.getClientRects = () => [{
            left: 24,
            top: 12,
            right: 120,
            bottom: 34,
            width: 96,
            height: 22,
        }];
        const result = resolveRangeLocalRects(range, mount);
        expect(result.bounds).toEqual({
            left: 4,
            top: 2,
            width: 96,
            height: 22,
        });
        expect(result.rects).toHaveLength(1);
    });
});
