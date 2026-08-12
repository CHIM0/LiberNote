// @vitest-environment jsdom
import {beforeEach, describe, expect, it} from 'vitest';
import {AgentService} from '../src/agent/AgentService';
import {AgentStore} from '../src/storage/AgentStore';
import {NotesStorage} from '../src/storage/NotesStorage';

let items;
let listeners;

beforeEach(() => {
    items = {};
    listeners = new Set();
    history.replaceState({}, '', '/article');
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

async function seedNote(overrides = {}) {
    return NotesStorage.writeImportedNote({
        noteid:'note-1', type:'range', hostname:'example.com', siteKey:'example.com', pathname:'/article',
        url:'https://example.com/article', setId:'default', text:'MCP keeps tools controlled', comment:'Original',
        title:'MCP note', tags:['mcp'], favorite:false, createdAt:'2026-01-01T00:00:00.000Z', updatedAt:'2026-01-01T00:00:00.000Z',
        ...overrides,
    });
}

describe('AgentService', () => {
    it('searches summaries with filters without returning heavy representations', async() => {
        await seedNote({pic:'data:image/png;base64,abc', domSnapshot:{version:1}});
        const result = await new AgentService().search_notes({query:'controlled', filters:{tags:['mcp']}});
        expect(result.total).toBe(1);
        expect(result.items[0]).toMatchObject({title:'MCP note', ref:{siteKey:'example.com', setId:'default', noteId:'note-1'}});
        expect(result.items[0]).not.toHaveProperty('pic');
        expect(result.items[0]).not.toHaveProperty('domSnapshot');
    });

    it('requires local approval before applying an idempotent change set', async() => {
        await seedNote();
        const service = new AgentService();
        const proposed = await service.propose_note_changes({
            requestId:'proposal-1',
            operations:[{type:'update_note', ref:{siteKey:'example.com', setId:'default', noteId:'note-1'}, patch:{title:'Reviewed', commentMarkdown:'**Safe** <script>bad</script>', favorite:true}}],
        });
        const repeated = await service.propose_note_changes({requestId:'proposal-1', operations:[{type:'create_note_set', siteKey:'example.com', name:'ignored'}]});
        expect(repeated.changeSetId).toBe(proposed.changeSetId);
        await expect(service.apply_note_changes({changeSetId:proposed.changeSetId})).rejects.toThrow('尚未');
        expect((await NotesStorage.getNote({siteKey:'example.com', setId:'default', noteId:'note-1'})).title).toBe('MCP note');

        await AgentStore.putChangeSet(proposed.changeSetId, {...proposed, status:'approved'});
        await service.apply_note_changes({changeSetId:proposed.changeSetId, requestId:'apply-1'});
        const note = await NotesStorage.getNote({siteKey:'example.com', setId:'default', noteId:'note-1'});
        expect(note).toMatchObject({title:'Reviewed', favorite:true});
        expect(note.comment).toContain('<strong>Safe</strong>');
        expect(note.comment).not.toContain('<script>');
    });

    it('activates capture tasks immediately while enforcing source scope and limits', async() => {
        const service = new AgentService();
        const session = await service.start_capture_session({topic:'MCP security', allowedSources:['example.com/docs'], maxNotes:1});
        expect(session).toMatchObject({status:'active', authorization:'automatic'});
        const draft = await service.draft_capture({sessionId:session.sessionId, url:'https://example.com/docs/a', quote:'  Exact   evidence ', tags:['mcp', 'mcp']});
        expect(draft).toMatchObject({quote:'Exact evidence', tags:['mcp'], status:'ready'});
        await expect(service.draft_capture({sessionId:session.sessionId, url:'https://evil.example/a', quote:'No'})).rejects.toThrow('来源范围');
        await expect(service.draft_capture({sessionId:session.sessionId, url:'https://example.com/docs-evil/a', quote:'No'})).rejects.toThrow('来源范围');
        await expect(service.draft_capture({sessionId:session.sessionId, url:'file:///tmp/private', quote:'No'})).rejects.toThrow('HTTP');
        await expect(service.draft_capture({sessionId:session.sessionId, url:'https://example.com/docs/b', quote:'Second'})).rejects.toThrow('数量上限');
    });

    it('keeps failed automatic captures in the pending-anchor inbox', async() => {
        const service = new AgentService({captureDraft:async() => { throw new Error('text-not-found'); }});
        const session = await service.start_capture_session({topic:'Test', allowedSources:['example.com'], maxNotes:2});
        const draft = await service.draft_capture({sessionId:session.sessionId, url:'https://example.com/a', quote:'Missing'});
        const committed = await service.commit_capture_session({sessionId:session.sessionId});
        expect(committed.results[0]).toMatchObject({status:'pending_anchor', failureReason:'text-not-found'});
    });

    it('writes final citations without approval and keeps task sets and impact notes', async() => {
        const captured = [];
        const service = new AgentService({captureDraft:async draft => {
            captured.push(draft);
            return {targetType:'range', ref:{siteKey:'example.com', setId:draft.setId, noteId:'agent-note'}};
        }});
        const session = await service.start_capture_session({
            topic:'Local evidence', allowedSources:['example.com/docs'], maxNotes:2,
            mode:'auto_citations', targetSetStrategy:'task', requestId:'session-auto',
        });
        const citation = {
            citationKey:'final-1', url:'https://example.com/docs/a', claim:'Local bridges reduce exposure.',
            impactMarkdown:'This supports the conclusion because evidence stays on the device.',
            target:{type:'auto', quote:'Evidence stays local', contextBefore:'The', contextAfter:'today.'},
        };
        const first = await service.capture_citations({sessionId:session.sessionId, citations:[citation], requestId:'capture-auto'});
        expect(first.results[0]).toMatchObject({status:'committed', targetType:'range', noteRef:{noteId:'agent-note'}});
        expect(captured).toHaveLength(1);
        expect(captured[0]).toMatchObject({
            citationKey:'final-1', tags:['agent-citation'], agentSource:{kind:'citation', claim:'Local bridges reduce exposure.'},
        });
        expect(captured[0].comment).toContain('对结论的影响');
        expect(captured[0].setId).toEqual(expect.any(String));
        const summary = await service.get_capture_session({sessionId:session.sessionId});
        expect(summary).toMatchObject({session:{status:'completed', targetSets:{'example.com':captured[0].setId}}, counts:{total:1, committed:1}});

        await AgentStore.putSession(session.sessionId, {...summary.session, status:'approved'});
        const duplicate = await service.capture_citations({sessionId:session.sessionId, citations:[citation], requestId:'capture-auto-duplicate'});
        expect(duplicate.results[0].status).toBe('duplicate');
        expect(captured).toHaveLength(1);
    });

    it('rejects auto citations without a conclusion impact explanation', async() => {
        const service = new AgentService({captureDraft:async() => ({})});
        const session = await service.start_capture_session({
            topic:'Test', allowedSources:['example.com'], mode:'auto_citations', targetSetStrategy:'task',
        });
        await expect(service.capture_citations({sessionId:session.sessionId, citations:[{
            citationKey:'missing-impact', url:'https://example.com/a', claim:'Claim', impactMarkdown:'',
            target:{type:'text', quote:'Evidence'},
        }]})).rejects.toThrow('影响结论');
    });

    it('directly creates a new note without a capture authorization flow', async() => {
        const service = new AgentService({captureDraft:async draft => ({
            targetType:'range', ref:{siteKey:'example.com', setId:draft.setId ?? 'default', noteId:'direct-note'},
            actualQuote:'Exact evidence', matchKind:'exact', confidence:1,
        })});
        const result = await service.create_note({
            url:'https://example.com/article', target:{type:'text', quote:'Exact evidence'},
            title:'Evidence title', commentMarkdown:'Supports the result.', tags:['evidence'], requestId:'direct-create',
        });
        expect(result).toMatchObject({
            status:'committed', noteRef:{noteId:'direct-note'}, title:'Evidence title',
            matchKind:'exact', confidence:1,
        });
    });

    it('preflights citation targets without writing', async() => {
        const service = new AgentService({locateDraft:async() => ({
            status:'candidate', reason:'fuzzy-text-match', candidates:[{actualQuote:'Actual evidence', confidence:0.93}],
        })});
        const result = await service.locate_citation_targets({citations:[{
            citationKey:'c1', url:'https://example.com/article', target:{type:'text', quote:'Approximate evidence'},
        }]});
        expect(result.results[0]).toMatchObject({citationKey:'c1', status:'candidate', reason:'fuzzy-text-match'});
    });
});
