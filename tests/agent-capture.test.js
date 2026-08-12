// @vitest-environment jsdom
import {beforeEach, describe, expect, it} from 'vitest';
import {createAgentNote, findElementTarget, locateAgentTarget} from '../src/content/agentCapture';
import {NotesStorage} from '../src/storage/NotesStorage';

let items;
let listeners;

beforeEach(() => {
    items = {};
    listeners = new Set();
    history.replaceState({}, '', '/article');
    document.body.innerHTML = '<p id="evidence">The exact evidence changes the conclusion.</p><section data-testid="chart" aria-label="Revenue chart">Visual evidence</section>';
    globalThis.chrome = {
        runtime:{lastError:undefined},
        storage:{
            onChanged:{addListener:value => listeners.add(value), removeListener:value => listeners.delete(value)},
            local:{
                QUOTA_BYTES:10 * 1024 * 1024,
                get(key, callback){ callback(key === null ? {...items} : {[key]:items[key]}); },
                set(values, callback){
                    const changes = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, {oldValue:items[key], newValue:value}]));
                    Object.assign(items, values);
                    listeners.forEach(listener => listener(changes, 'local'));
                    callback();
                },
                remove(keys, callback){ for(const key of Array.isArray(keys) ? keys : [keys]) delete items[key]; callback(); },
                clear(callback){ items = {}; callback(); },
                getBytesInUse(_keys, callback){ callback(JSON.stringify(items).length); },
            },
        },
    };
});

describe('Agent citation capture', () => {
    it('prefers a text range and persists its conclusion impact provenance', async() => {
        const response = await createAgentNote({
            target:{type:'auto', quote:'exact evidence', contextBefore:'The', contextAfter:'changes'},
            comment:'<p><strong>对结论的影响：</strong> Supports the conclusion.</p>', tags:['agent-citation'],
            agentSource:{kind:'citation', sessionId:'s1', citationKey:'c1', claim:'Claim', impact:'Supports it.'},
        });
        expect(response.targetType).toBe('range');
        const note = await NotesStorage.getNote(response.ref);
        expect(note).toMatchObject({
            type:'range', text:'exact evidence', tags:['agent-citation'],
            agentSource:{kind:'citation', citationKey:'c1', impact:'Supports it.'},
        });
    });

    it('falls back to a uniquely verified element and rejects sensitive targets', async() => {
        const response = await createAgentNote({
            target:{
                type:'auto', quote:'missing quotation',
                elementHint:{selector:'[data-testid="chart"]', tagName:'section', text:'Visual evidence', attributes:{'aria-label':'Revenue chart'}},
            },
            comment:'<p>Limits the conclusion.</p>', tags:['agent-citation'],
        });
        expect(response.targetType).toBe('element');
        await expect(NotesStorage.getNote(response.ref)).resolves.toMatchObject({type:'element', tags:['agent-citation']});

        document.body.insertAdjacentHTML('beforeend', '<input aria-label="Private value" value="secret">');
        expect(findElementTarget(document, {selector:'input', tagName:'input', attributes:{'aria-label':'Private value'}})).toMatchObject({status:'missing'});
        expect(findElementTarget(document, {selector:'[data-testid="chart"]'})).toMatchObject({status:'missing', reason:'element-insufficient-evidence'});
        document.body.insertAdjacentHTML('beforeend', '<section hidden data-kind="secret">Hidden evidence</section>');
        expect(findElementTarget(document, {selector:'[data-kind="secret"]', text:'Hidden evidence'})).toMatchObject({status:'missing'});
    });

    it('preflights fuzzy text as a non-writable candidate', () => {
        const result = locateAgentTarget({
            target:{type:'text', quote:'The exact evidence slightly changes conclusion.'},
        });
        expect(result.status).not.toBe('mounted');
        expect(result.targetType).toBe('range');
    });
});
