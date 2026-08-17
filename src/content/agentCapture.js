import {nanoid} from 'nanoid';
import {captureElementAnchor} from '../domain/elementAnchor';
import {captureRangeAnchor} from '../domain/rangeAnchor';
import {findQuoteRange} from '../domain/quoteRange';
import {captureDomSnapshotWhenIdle} from '../domain/domSnapshot';
import {NotesStorage} from '../storage/NotesStorage';

const BLOCKED_ELEMENTS = new Set(['HTML', 'BODY', 'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'INPUT', 'TEXTAREA', 'SELECT', 'OPTION']);
const normalizeText = value => String(value ?? '').replace(/\s+/g, ' ').trim();

function validElement(element) {
    if(!element || BLOCKED_ELEMENTS.has(element.tagName)) return false;
    if(element.closest?.('[hidden], [aria-hidden="true"], [id^="libernote-"], [class*="libernote-"]')) return false;
    const view = element.ownerDocument?.defaultView;
    if(view?.getComputedStyle){
        for(let current = element; current && current !== element.ownerDocument.body; current = current.parentElement){
            const style = view.getComputedStyle(current);
            if(style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
        }
    }
    return true;
}

function elementMatchesHint(element, hint) {
    if(!validElement(element)) return false;
    if(hint.tagName && element.tagName.toLocaleLowerCase() !== hint.tagName.toLocaleLowerCase()) return false;
    if(hint.text && normalizeText(element.textContent) !== normalizeText(hint.text)) return false;
    return Object.entries(hint.attributes ?? {}).every(([name, value]) => element.getAttribute(name) === value);
}

function findElementTarget(documentRef, hint = {}) {
    const semanticEvidence = Number(Boolean(hint.text)) + Object.keys(hint.attributes ?? {}).length;
    const independentEvidence = semanticEvidence + Number(Boolean(hint.selector)) + Number(Boolean(hint.tagName));
    if(!semanticEvidence || independentEvidence < 2) return {status:'missing', reason:'element-insufficient-evidence'};
    if(hint.selector){
        try {
            const selected = Array.from(documentRef.querySelectorAll(hint.selector)).filter(element => elementMatchesHint(element, hint));
            if(selected.length === 1) return {status:'mounted', element:selected[0]};
        } catch (_error) {
            // Continue with semantic evidence when a browser-specific selector is invalid here.
        }
    }
    let candidates;
    try { candidates = Array.from(documentRef.querySelectorAll(hint.tagName || '*')).slice(0, 2500); }
    catch (_error) { return {status:'missing', reason:'element-invalid-tag'}; }
    const matches = candidates.filter(element => elementMatchesHint(element, hint));
    if(!matches.length) return {status:'missing', reason:'element-not-found'};
    if(matches.length !== 1) return {status:'ambiguous', reason:'element-multiple-matches'};
    return {status:'mounted', element:matches[0]};
}

function publicTextResult(result) {
    if(!result) return null;
    const {range:_range, ...publicResult} = result;
    return publicResult;
}

function locateAgentTarget(params, documentRef = document) {
    const target = params.target ?? {type:'text', quote:params.quote, contextBefore:params.contextBefore, contextAfter:params.contextAfter};
    const type = target.type ?? 'auto';
    const textResult = type === 'element' ? null : findQuoteRange(documentRef, target);
    if(textResult?.status === 'mounted'){
        return {...publicTextResult(textResult), targetType:'range'};
    }
    if(type !== 'text' && target.elementHint){
        const elementResult = findElementTarget(documentRef, target.elementHint);
        if(elementResult.status === 'mounted'){
            return {
                status:'mounted', targetType:'element', matchKind:'verified-element', confidence:1,
                actualQuote:normalizeText(elementResult.element.textContent).slice(0, 500),
            };
        }
        if(!textResult || textResult.status === 'missing') return {...elementResult, targetType:'element'};
    }
    return {...publicTextResult(textResult ?? {status:'missing', reason:'text-not-found'}), targetType:'range'};
}

async function createAgentNote(params) {
    const target = params.target ?? {type:'text', quote:params.quote, contextBefore:params.contextBefore, contextAfter:params.contextAfter};
    const type = target.type ?? 'auto';
    const textResult = type === 'element' ? null : findQuoteRange(document, target);
    const noteId = nanoid(10);
    let note;
    let targetType;
    if(textResult?.status === 'mounted'){
        const rangeAnchor = captureRangeAnchor(textResult.range);
        note = await NotesStorage.addRangeNote(textResult.range, noteId, params.style ?? 'default', params.comment ?? '', {
            rangeAnchor, mountState:'mounted', setId:params.setId, agentSource:params.agentSource,
            title:params.title, tags:params.tags,
        });
        targetType = 'range';
    }else if(type !== 'text' && target.elementHint){
        const elementResult = findElementTarget(document, target.elementHint);
        if(elementResult.status !== 'mounted') throw new Error(elementResult.reason);
        const anchor = captureElementAnchor(elementResult.element);
        note = await NotesStorage.addElementNote(elementResult.element, '', noteId, params.style ?? 'default', params.comment ?? '', {
            anchor, mountState:'mounted', setId:params.setId, agentSource:params.agentSource,
            title:params.title, tags:params.tags,
        });
        targetType = 'element';
        captureDomSnapshotWhenIdle(elementResult.element).then(domSnapshot => (
            NotesStorage.changeNote(note.ref, {domSnapshot})
        )).catch(() => {});
    }else {
        throw new Error(textResult?.reason ?? 'text-not-found');
    }
    const patch = {};
    if(params.tags?.length) patch.tags = params.tags;
    if(params.title !== undefined) patch.title = String(params.title).trim().slice(0, 200);
    if(Object.keys(patch).length) await NotesStorage.changeNote(note.ref, patch);
    if(params.setId) await NotesStorage.setActiveNoteSet(note.ref.siteKey, params.setId);
    window.dispatchEvent(new CustomEvent('libernote-agent-note-created', {detail:{setId:note.ref.setId, noteId:note.ref.noteId}}));
    return {
        ok:true, ref:note.ref, targetType,
        ...(textResult?.status === 'mounted' ? {
            actualQuote:textResult.actualQuote, matchKind:textResult.matchKind, confidence:textResult.confidence,
        } : {}),
    };
}

function installAgentCaptureListener() {
    if(!globalThis.chrome?.runtime?.onMessage) return;
    chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
        if(request?.msg === 'agent-locate'){
            sendResponse({ok:true, ...locateAgentTarget(request.params)});
            return false;
        }
        if(request?.msg !== 'agent-capture') return false;
        createAgentNote(request.params).then(sendResponse).catch(error => sendResponse({ok:false, error:error.message}));
        return true;
    });
}

export {createAgentNote, findElementTarget, installAgentCaptureListener, locateAgentTarget};
