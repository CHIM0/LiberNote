// @vitest-environment jsdom
import {describe, expect, it, vi} from 'vitest';
import {getViewportBounds, subscribeToViewport} from '../src/domain/viewport';

function viewportWindow({innerWidth = 1024, innerHeight = 768, visualViewport} = {}) {
    const listeners = new Map();
    const addEventListener = vi.fn((eventName, listener) => {
        const registered = listeners.get(eventName) ?? new Set();
        registered.add(listener);
        listeners.set(eventName, registered);
    });
    const removeEventListener = vi.fn((eventName, listener) => {
        listeners.get(eventName)?.delete(listener);
    });
    const windowRef = {
        innerWidth,
        innerHeight,
        visualViewport,
        addEventListener,
        removeEventListener,
        requestAnimationFrame: vi.fn(callback => {
            windowRef.pendingFrame = callback;
            return 1;
        }),
        cancelAnimationFrame: vi.fn(() => {
            windowRef.pendingFrame = null;
        }),
        emit(eventName) {
            listeners.get(eventName)?.forEach(listener => listener());
        },
        pendingFrame:null,
    };
    return {windowRef, listeners, addEventListener, removeEventListener};
}

describe('viewport bounds', () => {
    it('falls back to layout viewport dimensions when visualViewport is unavailable', () => {
        const {windowRef} = viewportWindow({innerWidth:900, innerHeight:600});

        expect(getViewportBounds(windowRef)).toEqual({
            left:0,
            top:0,
            width:900,
            height:600,
            right:900,
            bottom:600,
        });
    });

    it('uses visual viewport offsets and dimensions for the visible bounds', () => {
        const {windowRef} = viewportWindow({
            innerWidth:1024,
            innerHeight:768,
            visualViewport:{offsetLeft:120, offsetTop:84, width:640, height:420},
        });

        expect(getViewportBounds(windowRef)).toEqual({
            left:120,
            top:84,
            width:640,
            height:420,
            right:760,
            bottom:504,
        });
    });

    it('rejects zero or invalid visual dimensions independently', () => {
        const {windowRef} = viewportWindow({
            innerWidth:1024,
            innerHeight:768,
            visualViewport:{offsetLeft:12, offsetTop:8, width:0, height:'invalid'},
        });

        expect(getViewportBounds(windowRef)).toMatchObject({
            left:12,
            top:8,
            width:1024,
            height:768,
            right:1036,
            bottom:776,
        });
    });
});

describe('viewport subscription', () => {
    it('coalesces events and performs idempotent cleanup', () => {
        const visualViewport = viewportWindow().windowRef;
        const {windowRef, addEventListener, removeEventListener} = viewportWindow({visualViewport});
        const listener = vi.fn();
        const unsubscribe = subscribeToViewport(windowRef, listener);

        expect(addEventListener.mock.calls.map(call => call[0])).toEqual(['resize']);
        expect(visualViewport.addEventListener.mock.calls.map(call => call[0])).toEqual(['resize', 'scroll']);
        visualViewport.width = 640;
        visualViewport.height = 420;
        windowRef.emit('resize');
        visualViewport.emit('resize');
        visualViewport.emit('scroll');
        expect(listener).not.toHaveBeenCalled();
        windowRef.pendingFrame();
        expect(listener).toHaveBeenCalledTimes(1);

        unsubscribe();
        unsubscribe();
        expect(removeEventListener).toHaveBeenCalledTimes(1);
        expect(visualViewport.removeEventListener).toHaveBeenCalledTimes(2);
        expect(() => windowRef.emit('resize')).not.toThrow();
    });
});
