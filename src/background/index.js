chrome.storage.onChanged.addListener(function (changes, namespace) {
    for (let [key, { oldValue, newValue }] of Object.entries(changes)) {
      console.log(
        `Storage key "${key}" in namespace "${namespace}" changed.`,
        `Old value was "${oldValue}", new value is "${newValue}".`
      );
    }
  });
import { backgroundClient, createpage } from "../chrome";
import {
    consumeNoteNavigation,
    queueNoteNavigation,
} from '../domain/noteNavigation';
import {agentService, connectAgentBridge} from './agentBridge';

connectAgentBridge();
chrome.action.onClicked.addListener(() => createpage('main.html'));
backgroundClient.listen('agent-action', async(message, sendResponse) => {
    try{
        const result = await agentService.dispatch(message.params.method, message.params.params);
        sendResponse({ok:true, result});
    }catch(error){
        sendResponse({ok:false, error:error.message});
    }
});

backgroundClient.listen('open',(message) => {createpage(message.params.url)});
backgroundClient.listen('open-note', async(message, sendResponse) => {
    try{
        await queueNoteNavigation(message.params);
        chrome.tabs.create({url:message.params.url, active:true}, tab => {
            const error = chrome.runtime.lastError;
            if(error) sendResponse({ok:false, error:error.message});
            else sendResponse({ok:true, tabId:tab?.id ?? null});
        });
    }catch(error){
        sendResponse({ok:false, error:error.message});
    }
});
backgroundClient.listen('consume-note-navigation', async(message, sendResponse) => {
    try{
        const pending = await consumeNoteNavigation(message.params);
        sendResponse({ok:true, noteid:pending?.noteid ?? null, setId:pending?.setId ?? null});
    }catch(error){
        sendResponse({ok:false, noteid:null, error:error.message});
    }
});
