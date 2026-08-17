import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

function eventSource() {
    return {
        listeners:new Set(),
        addListener(listener){ this.listeners.add(listener); },
        removeListener(listener){ this.listeners.delete(listener); },
    };
}

function installChrome() {
    const storageChanged = eventSource();
    const alarms = eventSource();
    const runtimeMessages = eventSource();
    const action = eventSource();
    const storageGet = vi.fn((_key, callback) => callback({}));
    globalThis.chrome = {
        storage:{
            onChanged:storageChanged,
            local:{get:storageGet, set:vi.fn((_value, callback) => callback?.()), remove:vi.fn((_key, callback) => callback?.()), clear:vi.fn(callback => callback?.())},
        },
        alarms:{onAlarm:alarms, create:vi.fn(), clear:vi.fn()},
        runtime:{onMessage:runtimeMessages, lastError:null},
        action:{onClicked:action},
        tabs:{onUpdated:eventSource(), query:vi.fn(), create:vi.fn(), update:vi.fn(), sendMessage:vi.fn()},
    };
    return {storageChanged, alarms, action, storageGet};
}

describe('Agent bridge capability gate', () => {
    beforeEach(() => {
        vi.resetModules();
        globalThis.WebSocket = class FakeWebSocket {};
    });

    afterEach(() => {
        delete globalThis.chrome;
        delete globalThis.WebSocket;
    });

    it('does not install browser listeners while the bridge module is imported', async() => {
        const events = installChrome();
        const {installAgentBridge, teardownAgentBridge} = await import('../src/background/agentBridge');

        expect(events.storageChanged.listeners).toHaveLength(0);
        expect(events.alarms.listeners).toHaveLength(0);
        expect(events.storageGet).not.toHaveBeenCalled();

        const teardown = installAgentBridge();
        installAgentBridge();
        expect(events.storageChanged.listeners).toHaveLength(1);
        expect(events.alarms.listeners).toHaveLength(1);
        expect(events.storageGet).toHaveBeenCalledOnce();

        teardown();
        teardownAgentBridge();
        expect(events.storageChanged.listeners).toHaveLength(0);
        expect(events.alarms.listeners).toHaveLength(0);
    });

    it('keeps core background handlers when Agent capability is disabled', async() => {
        const events = installChrome();
        const listen = vi.fn();
        const installAgentBridge = vi.fn();
        vi.doMock('../src/platform/capabilities', () => ({agentBridge:false}));
        vi.doMock('../src/chrome', () => ({
            backgroundClient:{listen},
            createpage:vi.fn(),
        }));
        vi.doMock('../src/background/agentBridge', () => ({
            agentService:{dispatch:vi.fn()},
            installAgentBridge,
        }));
        vi.doMock('../src/domain/noteNavigation', () => ({
            consumeNoteNavigation:vi.fn(),
            queueNoteNavigation:vi.fn(),
        }));

        await import('../src/background/index');

        expect(installAgentBridge).not.toHaveBeenCalled();
        expect(listen.mock.calls.map(([message]) => message)).toEqual([
            'open', 'open-note', 'consume-note-navigation',
        ]);
        expect(events.action.listeners).toHaveLength(1);
    });
});
