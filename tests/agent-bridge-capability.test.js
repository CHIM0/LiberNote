import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

function eventSource() {
    return {
        listeners:new Set(),
        addListener(listener){ this.listeners.add(listener); },
        removeListener(listener){ this.listeners.delete(listener); },
    };
}

describe('Agent bridge direct capability guard', () => {
    beforeEach(() => {
        vi.resetModules();
        vi.doMock('../src/platform/capabilities', () => ({agentBridge:false}));
        const storageChanged = eventSource();
        const alarms = eventSource();
        const storageGet = vi.fn((_key, callback) => callback({enabled:true, secret:'test-secret', port:32145}));
        globalThis.chrome = {
            storage:{onChanged:storageChanged, local:{get:storageGet}},
            alarms:{onAlarm:alarms, create:vi.fn(), clear:vi.fn()},
            tabs:{onUpdated:eventSource(), query:vi.fn(), create:vi.fn(), update:vi.fn(), sendMessage:vi.fn()},
            runtime:{lastError:null},
        };
        globalThis.WebSocket = class FakeWebSocket {
            constructor(){ throw new Error('unexpected WebSocket'); }
        };
        globalThis.__agentBridgeCapabilityEvents = {storageChanged, alarms, storageGet};
    });

    afterEach(() => {
        vi.doUnmock('../src/platform/capabilities');
        delete globalThis.__agentBridgeCapabilityEvents;
        delete globalThis.chrome;
        delete globalThis.WebSocket;
    });

    it('keeps direct connect and install exports inert on iOS', async() => {
        const events = globalThis.__agentBridgeCapabilityEvents;
        const {connectAgentBridge, installAgentBridge} = await import('../src/background/agentBridge');

        await connectAgentBridge();
        const teardown = installAgentBridge();

        expect(events.storageGet).not.toHaveBeenCalled();
        expect(events.storageChanged.listeners).toHaveLength(0);
        expect(events.alarms.listeners).toHaveLength(0);
        expect(chrome.alarms.create).not.toHaveBeenCalled();
        expect(chrome.alarms.clear).not.toHaveBeenCalled();
        expect(() => teardown()).not.toThrow();
    });
});
