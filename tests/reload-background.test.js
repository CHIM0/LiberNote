import {beforeEach, describe, expect, it, vi} from 'vitest';

const runtime = vi.hoisted(() => ({
    reload: vi.fn(),
}));

vi.mock('../src/chrome', () => ({
    reload: runtime.reload,
}));

let eventSource;

class FakeEventSource {
    constructor(url) {
        this.url = url;
        this.listeners = new Map();
        eventSource = this;
    }

    addEventListener(type, listener) {
        this.listeners.set(type, listener);
    }

    dispatch(type) {
        this.listeners.get(type)?.();
    }
}

beforeEach(() => {
    vi.resetModules();
    runtime.reload.mockReset();
    eventSource = undefined;

    globalThis.EventSource = FakeEventSource;
    globalThis.chrome = {
        runtime: {
            getURL: vi.fn((path) => `chrome-extension://test${path}`),
        },
        tabs: {
            create: vi.fn(),
            query: vi.fn((_query, callback) => callback([{id: 7}])),
            reload: vi.fn(),
        },
    };
});

describe('development background reload client', () => {
    it('does not navigate or refresh a page when the service worker starts', async () => {
        await import('../src/reload/Background');

        expect(chrome.tabs.create).not.toHaveBeenCalled();
        expect(chrome.tabs.reload).not.toHaveBeenCalled();
        expect(runtime.reload).not.toHaveBeenCalled();
    });

    it('reloads only the extension after a successful compilation', async () => {
        await import('../src/reload/Background');

        eventSource.dispatch('compiled successfully');

        expect(runtime.reload).toHaveBeenCalledOnce();
        expect(chrome.tabs.create).not.toHaveBeenCalled();
        expect(chrome.tabs.reload).not.toHaveBeenCalled();
    });
});
