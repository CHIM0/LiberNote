// @vitest-environment jsdom
import {describe, expect, it, vi} from 'vitest';
import {isTouchInput} from '../src/content/touch';
import {createTouchPreviewScheduler} from '../src/content/touchPreviewScheduler';

function fakeWindow({maxTouchPoints = 0, coarse = false, fine = false} = {}) {
    return {
        navigator: {maxTouchPoints},
        matchMedia: query => ({
            matches: query.includes('coarse') ? coarse : (query.includes('fine') ? fine : false),
        }),
    };
}

describe('touch input detection', () => {
    it('detects devices that report touch points', () => {
        expect(isTouchInput(fakeWindow({maxTouchPoints: 5}))).toBe(true);
    });

    it('detects coarse primary or secondary pointers', () => {
        expect(isTouchInput(fakeWindow({coarse: true}))).toBe(true);
    });

    it('keeps mouse-only devices in desktop mode', () => {
        expect(isTouchInput(fakeWindow())).toBe(false);
    });

    it('keeps touch-capable laptops with a fine primary pointer in desktop mode', () => {
        expect(isTouchInput(fakeWindow({maxTouchPoints: 5, fine: true}))).toBe(false);
    });

    it('uses touch mode when the primary pointer is coarse', () => {
        expect(isTouchInput(fakeWindow({maxTouchPoints: 5, coarse: true}))).toBe(true);
    });
});

describe('touch palette preview scheduling', () => {
    function frameWindow() {
        let nextFrameId = 1;
        const callbacks = new Map();
        const windowRef = {
            requestAnimationFrame: vi.fn(callback => {
                const id = nextFrameId++;
                callbacks.set(id, callback);
                return id;
            }),
            cancelAnimationFrame: vi.fn(id => callbacks.delete(id)),
            flushFrames() {
                const pending = [...callbacks.values()];
                callbacks.clear();
                pending.forEach(callback => callback(0));
            },
        };
        return windowRef;
    }

    it('coalesces many moves into one preview with the last coordinates', () => {
        const windowRef = frameWindow();
        const onCommit = vi.fn();
        const scheduler = createTouchPreviewScheduler(onCommit, windowRef);
        scheduler.schedule({pointerId: 1, target: 'article', x: 10, y: 11});
        scheduler.schedule({pointerId: 1, target: 'article', x: 20, y: 21});
        scheduler.schedule({pointerId: 1, target: 'article', x: 30, y: 31});

        expect(onCommit).not.toHaveBeenCalled();
        windowRef.flushFrames();
        expect(onCommit).toHaveBeenCalledTimes(1);
        expect(onCommit).toHaveBeenLastCalledWith({pointerId: 1, target: 'article', x: 30, y: 31});
    });

    it('emits once for each distinct animation frame', () => {
        const windowRef = frameWindow();
        const onCommit = vi.fn();
        const scheduler = createTouchPreviewScheduler(onCommit, windowRef);
        scheduler.schedule({pointerId: 1, target: 'article', x: 10, y: 11});
        scheduler.schedule({pointerId: 1, target: 'article', x: 20, y: 21});
        windowRef.flushFrames();
        scheduler.schedule({pointerId: 1, target: 'article', x: 30, y: 31});
        windowRef.flushFrames();

        expect(onCommit).toHaveBeenCalledTimes(2);
        expect(onCommit.mock.calls.map(([payload]) => payload)).toEqual([
            {pointerId: 1, target: 'article', x: 20, y: 21},
            {pointerId: 1, target: 'article', x: 30, y: 31},
        ]);
    });

    it('ignores moves from a different pointer', () => {
        const windowRef = frameWindow();
        const onCommit = vi.fn(payload => {
            if (payload.pointerId === 7) onCommit.validPayload = payload;
        });
        const scheduler = createTouchPreviewScheduler(onCommit, windowRef);
        scheduler.schedule({pointerId: 8, target: 'wrong', x: 20, y: 21});
        windowRef.flushFrames();
        expect(onCommit.validPayload).toBeUndefined();
    });

    it('uses the terminal target on pointerup and drops a stale preview', () => {
        const windowRef = frameWindow();
        const onCommit = vi.fn();
        const scheduler = createTouchPreviewScheduler(onCommit, windowRef);
        scheduler.schedule({pointerId: 1, target: 'stale', x: 10, y: 11});
        scheduler.cancel();
        windowRef.flushFrames();
        expect(onCommit).not.toHaveBeenCalled();
    });

    it('commits the ancestor dwell target with latest coordinates', () => {
        const windowRef = frameWindow();
        const onCommit = vi.fn();
        const scheduler = createTouchPreviewScheduler(onCommit, windowRef);
        scheduler.schedule({pointerId: 1, target: 'child', x: 50, y: 51});
        scheduler.schedule({pointerId: 1, target: 'parent', x: 70, y: 71});
        windowRef.flushFrames();
        expect(onCommit).toHaveBeenCalledTimes(1);
        expect(onCommit).toHaveBeenCalledWith({pointerId: 1, target: 'parent', x: 70, y: 71});
    });
});
