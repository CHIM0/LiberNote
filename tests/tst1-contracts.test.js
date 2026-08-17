// @vitest-environment node
import {describe, expect, it, vi} from 'vitest';
import {isBrowserExtensionOrigin} from '../agent-sidecar/bridge.mjs';
import {getViewportBounds, subscribeToViewport} from '../src/domain/viewport.js';

function eventTarget() {
    const listeners = new Map();
    const target = {
        addEventListener: vi.fn((event, listener) => {
            const entries = listeners.get(event) ?? new Set();
            entries.add(listener);
            listeners.set(event, entries);
        }),
        removeEventListener: vi.fn((event, listener) => listeners.get(event)?.delete(listener)),
        emit(event) {
            listeners.get(event)?.forEach(listener => listener());
        },
    };
    return target;
}

describe('TST-1 edge contracts', () => {
    it.each([
        '',
        'null',
        'https://example.com',
        'chrome-extension://',
        'safari-web-extension://',
        'safari-web-extension.evil://extension-id',
        'x-safari-web-extension://extension-id',
        'safari-web-extension://extension-id/path',
        'safari-web-extension://extension-id?query',
        'safari-web-extension://extension-id?',
        'safari-web-extension://extension-id#fragment',
        'safari-web-extension://extension-id#',
        'safari-web-extension://user@extension-id',
    ])('rejects non-origin browser-extension lookalike %s', origin => {
        expect(isBrowserExtensionOrigin(origin)).toBe(false);
    });

    it('uses layout dimensions for invalid visual viewport dimensions and cleans aliased listeners once', () => {
        const windowRef = eventTarget();
        Object.assign(windowRef, {
            innerWidth: 900,
            innerHeight: 600,
            visualViewport: {
                offsetLeft: -10,
                offsetTop: Number.NaN,
                width: 0,
                height: 'not-a-number',
            },
            requestAnimationFrame(callback) {
                this.pending = callback;
                return 1;
            },
            cancelAnimationFrame() {
                this.pending = null;
            },
            pending: null,
        });

        expect(getViewportBounds(windowRef)).toEqual({
            left: 0,
            top: 0,
            width: 900,
            height: 600,
            right: 900,
            bottom: 600,
        });

        windowRef.visualViewport = windowRef;
        const listener = vi.fn();
        const unsubscribe = subscribeToViewport(windowRef, listener);
        expect(windowRef.addEventListener.mock.calls.map(([event]) => event)).toEqual(['resize', 'scroll']);
        windowRef.innerWidth = 700;
        windowRef.emit('resize');
        windowRef.pending();
        expect(listener).toHaveBeenCalledTimes(1);
        unsubscribe();
        unsubscribe();
        expect(windowRef.removeEventListener).toHaveBeenCalledTimes(2);
        expect(windowRef.emit('scroll')).toBeUndefined();
        expect(listener).toHaveBeenCalledTimes(1);
    });
});
