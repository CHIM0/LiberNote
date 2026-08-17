import {AgentService} from '../agent/AgentService';
import {AgentStore} from '../storage/AgentStore';
import {queueNoteNavigation} from '../domain/noteNavigation';
import {agentBridge} from '../platform/capabilities';
import {AgentBridgeClient} from './AgentBridgeClient';

const RECONNECT_ALARM = 'libernote-agent-reconnect';

function waitForTab(tabId, timeout = 15000) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => finish(new Error('页面加载超时')), timeout);
        const listener = (changedTabId, changeInfo) => {
            if(changedTabId === tabId && changeInfo.status === 'complete') finish();
        };
        const finish = error => {
            clearTimeout(timer);
            chrome.tabs.onUpdated.removeListener(listener);
            error ? reject(error) : resolve();
        };
        chrome.tabs.onUpdated.addListener(listener);
        chrome.tabs.get(tabId, tab => {
            if(chrome.runtime.lastError) finish(new Error(chrome.runtime.lastError.message));
            else if(tab?.status === 'complete') finish();
        });
    });
}

function sendToTab(tabId, message) {
    return new Promise((resolve, reject) => chrome.tabs.sendMessage(tabId, message, response => {
        const error = chrome.runtime.lastError;
        if(error) reject(new Error(error.message));
        else if(!response?.ok) reject(new Error(response?.error ?? '页面未能创建笔记'));
        else resolve(response);
    }));
}

async function tabForUrl(url) {
    const target = new URL(url);
    const tabs = await chrome.tabs.query({});
    const existing = tabs.find(tab => {
        try {
            const value = new URL(tab.url);
            return value.origin === target.origin && value.pathname === target.pathname;
        } catch (_error) { return false; }
    });
    if(existing){
        if(existing.url === target.href && existing.status === 'complete') return existing.id;
        await chrome.tabs.update(existing.id, {url:target.href, active:false});
        await waitForTab(existing.id);
        return existing.id;
    }
    const created = await chrome.tabs.create({url:target.href, active:false});
    await waitForTab(created.id);
    return created.id;
}

const service = new AgentService({
    async openNote(note){
        await queueNoteNavigation({url:note.url, noteid:note.noteid, setId:note.setId, hostname:note.hostname, pathname:note.pathname});
        await chrome.tabs.create({url:note.url, active:true});
    },
    async captureDraft(draft){
        const tabId = await tabForUrl(draft.url);
        return sendToTab(tabId, {msg:'agent-capture', params:draft});
    },
    async locateDraft(draft){
        const tabId = await tabForUrl(draft.url);
        return sendToTab(tabId, {msg:'agent-locate', params:draft});
    },
    async openReview(sessionId){
        await chrome.tabs.create({url:chrome.runtime.getURL(`main.html#/agent?session=${encodeURIComponent(sessionId)}`), active:true});
    },
});

const bridgeClient = new AgentBridgeClient({
    loadConfig:AgentStore.getConfig,
    saveStatus:AgentStore.setStatus,
    dispatch:(method, params) => service.dispatch(method, params),
});

let installed = false;
let installGeneration = 0;
let removeStorageListener;
let removeAlarmListener;

function syncReconnectAlarm(config = {}) {
    if(!globalThis.chrome?.alarms) return;
    if(config.enabled && config.secret) chrome.alarms.create?.(RECONNECT_ALARM, {periodInMinutes:0.5});
    else chrome.alarms.clear?.(RECONNECT_ALARM);
}

async function connectAgentBridge(generation = null) {
    if(!agentBridge) return;
    const config = await AgentStore.getConfig();
    if(generation !== null && (!installed || generation !== installGeneration)) return;
    syncReconnectAlarm(config);
    await bridgeClient.connect(config);
}

function onStorageChanged(changes) {
    if(!installed) return;
    if(changes[AgentStore.keys.config]){
        const config = changes[AgentStore.keys.config].newValue;
        syncReconnectAlarm(config);
        bridgeClient.restart(config).catch(() => {});
    }
}

function onAlarm(alarm) {
    if(installed && alarm.name === RECONNECT_ALARM) connectAgentBridge(installGeneration).catch(() => {});
}

/**
 * Install the Agent bridge's browser listeners and initiate its first
 * connection. This is deliberately separate from module evaluation so a
 * platform without the Agent bridge can import the background entrypoint
 * without installing Agent-specific listeners or touching storage.
 */
function installAgentBridge() {
    if(!agentBridge) return teardownAgentBridge;
    if(installed) return teardownAgentBridge;
    installed = true;
    const generation = ++installGeneration;

    const storageEvent = globalThis.chrome?.storage?.onChanged;
    if(storageEvent?.addListener){
        storageEvent.addListener(onStorageChanged);
        removeStorageListener = () => storageEvent.removeListener?.(onStorageChanged);
    }

    const alarmEvent = globalThis.chrome?.alarms?.onAlarm;
    if(alarmEvent?.addListener){
        alarmEvent.addListener(onAlarm);
        removeAlarmListener = () => alarmEvent.removeListener?.(onAlarm);
    }

    connectAgentBridge(generation).catch(() => {});
    return teardownAgentBridge;
}

function teardownAgentBridge() {
    if(!installed) return;
    installed = false;
    removeStorageListener?.();
    removeAlarmListener?.();
    removeStorageListener = undefined;
    removeAlarmListener = undefined;
    if(globalThis.chrome?.alarms) chrome.alarms.clear?.(RECONNECT_ALARM);
    bridgeClient.stop();
}

export {
    connectAgentBridge,
    installAgentBridge,
    teardownAgentBridge,
    service as agentService,
    bridgeClient,
};
