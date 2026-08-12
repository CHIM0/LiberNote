import {AgentService} from '../agent/AgentService';
import {AgentStore} from '../storage/AgentStore';
import {queueNoteNavigation} from '../domain/noteNavigation';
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

function syncReconnectAlarm(config) {
    if(!globalThis.chrome?.alarms) return;
    if(config.enabled && config.secret) chrome.alarms.create(RECONNECT_ALARM, {periodInMinutes:0.5});
    else chrome.alarms.clear(RECONNECT_ALARM);
}

async function connectAgentBridge() {
    const config = await AgentStore.getConfig();
    syncReconnectAlarm(config);
    await bridgeClient.connect(config);
}

chrome.storage.onChanged.addListener(changes => {
    if(changes[AgentStore.keys.config]){
        const config = changes[AgentStore.keys.config].newValue;
        syncReconnectAlarm(config);
        bridgeClient.restart(config);
    }
});

chrome.alarms?.onAlarm.addListener(alarm => {
    if(alarm.name === RECONNECT_ALARM) connectAgentBridge();
});

export {connectAgentBridge, service as agentService, bridgeClient};
