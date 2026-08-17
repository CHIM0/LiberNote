#!/usr/bin/env node
import {randomBytes} from 'node:crypto';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {z} from 'zod';
import {LiberNoteBridge} from './bridge.mjs';

const secret = process.env.LIBERNOTE_PAIRING_SECRET || randomBytes(24).toString('base64url');
const port = Number(process.env.LIBERNOTE_BRIDGE_PORT || 32145);
if(!process.env.LIBERNOTE_PAIRING_SECRET) console.error(`[LiberNote] Generated pairing secret: ${secret}`);

const bridge = new LiberNoteBridge({port, secret});
await bridge.start();
console.error(`[LiberNote] Waiting for browser extension on ws://127.0.0.1:${port}`);

const server = new McpServer({name:'libernote', version:'0.2.0'});
const ref = z.object({siteKey:z.string(), setId:z.string(), noteId:z.string()});
const filters = z.object({
    siteKey:z.string().optional(), setId:z.string().optional(), type:z.enum(['element','range']).optional(),
    style:z.enum(['default','blue','yellow','green']).optional(), favorite:z.boolean().optional(),
    mountState:z.string().optional(), tags:z.array(z.string()).optional(), updatedAfter:z.string().optional(),
}).optional();

function result(value) {
    return {content:[{type:'text', text:JSON.stringify(value, null, 2)}], structuredContent:value};
}

function register(name, description, inputSchema, annotations = {}) {
    server.registerTool(name, {description, inputSchema, annotations:{openWorldHint:false, ...annotations}}, async params => result(await bridge.call(name, params)));
}

register('get_library_overview', 'List LiberNote sites, note sets, tags, counts, and local storage usage.', {}, {readOnlyHint:true});
register('search_notes', 'Search local LiberNote annotations. Cite each result with its URL and composite ref.', {
    query:z.string().optional(), filters, cursor:z.number().int().nonnegative().optional(), limit:z.number().int().min(1).max(100).optional(),
}, {readOnlyHint:true});
register('get_note', 'Read one LiberNote annotation. Heavy snapshots are excluded unless explicitly requested.', {ref, includeRepresentation:z.boolean().optional()}, {readOnlyHint:true});
register('get_page_context', 'Read annotations associated with a page URL.', {url:z.string().url(), setId:z.string().optional()}, {readOnlyHint:true});
register('open_note', 'Open the original page and navigate to a LiberNote annotation.', {ref});
register('propose_note_changes', 'Create a reviewable change set. This does not modify formal notes.', {
    operations:z.array(z.union([
        z.object({type:z.literal('update_note'), ref, patch:z.object({title:z.string().optional(), commentMarkdown:z.string().optional(), tags:z.array(z.string()).optional(), style:z.enum(['default','blue','yellow','green']).optional(), favorite:z.boolean().optional()})}),
        z.object({type:z.literal('create_note_set'), siteKey:z.string(), name:z.string()}),
        z.object({type:z.literal('move_note'), ref, targetSetId:z.string()}),
    ])).min(1), requestId:z.string().optional(),
});
register('preview_note_changes', 'Read the before/after preview and approval state of a change set.', {changeSetId:z.string()}, {readOnlyHint:true});
register('apply_note_changes', 'Apply an already approved LiberNote change set. Fails until approved in the extension.', {changeSetId:z.string(), requestId:z.string().optional()}, {destructiveHint:false});
register('start_capture_session', 'Create an immediately active local capture task for grouping, source limits, note limits, and idempotency. No user approval is required.', {
    topic:z.string(), allowedSources:z.array(z.string()).min(1), maxNotes:z.number().int().min(1).max(100).optional(),
    mode:z.enum(['review','auto_citations']).optional(), targetSetStrategy:z.enum(['active','task']).optional(),
    style:z.enum(['default','blue','yellow','green']).optional(), requestId:z.string().optional(),
});
register('draft_capture', 'Add a ready-to-commit text annotation to an active capture task. No user approval is required.', {
    sessionId:z.string(), url:z.string().url(), quote:z.string(), contextBefore:z.string().optional(), contextAfter:z.string().optional(), commentMarkdown:z.string().optional(), tags:z.array(z.string()).optional(), requestId:z.string().optional(),
});
register('review_capture_session', 'Open and read a capture task for optional inspection. This is never required before writing new notes.', {sessionId:z.string()}, {readOnlyHint:true});
register('commit_capture_session', 'Anchor and commit all ready drafts in an active capture task without user approval.', {sessionId:z.string(), requestId:z.string().optional()}, {destructiveHint:false});
register('get_capture_session', 'Read one capture task, its state, counts, and citation results without opening UI.', {sessionId:z.string()}, {readOnlyHint:true});
const elementHint = z.object({
    selector:z.string().optional(), tagName:z.string().optional(), text:z.string().optional(), attributes:z.record(z.string()).optional(),
}).optional();
const citationTarget = z.object({
    type:z.enum(['auto','text','element']).optional(), quote:z.string().optional(), contextBefore:z.string().optional(),
    contextAfter:z.string().optional(), elementHint,
});
register('create_note', 'Directly create one new local LiberNote annotation. This never modifies or deletes an existing note and requires no user approval.', {
    url:z.string().url(), target:citationTarget, title:z.string().optional(), commentMarkdown:z.string().optional(),
    tags:z.array(z.string()).optional(), style:z.enum(['default','blue','yellow','green']).optional(),
    setId:z.string().optional(), requestId:z.string().optional(),
}, {destructiveHint:false});
register('locate_citation_targets', 'Preflight citation targets without writing. Exact and safe-normalized matches can be committed; fuzzy matches are diagnostic candidates only.', {
    citations:z.array(z.object({citationKey:z.string(), url:z.string().url(), target:citationTarget})).min(1),
}, {readOnlyHint:true});
register('capture_citations', 'Anchor and write final citations from an active auto-citation task without user approval. Every citation requires a concise explanation of how it affects the conclusion.', {
    sessionId:z.string(), requestId:z.string().optional(), citations:z.array(z.object({
        citationKey:z.string(), url:z.string().url(), claim:z.string(), impactMarkdown:z.string(), target:citationTarget,
        tags:z.array(z.string()).optional(),
    })).min(1),
}, {destructiveHint:false});
register('list_capture_inbox', 'List capture sessions and drafts that still need review or anchoring.', {}, {readOnlyHint:true});
register('retry_capture', 'Retry anchoring one ready or pending capture draft without user approval.', {draftId:z.string()}, {destructiveHint:false});
register('discard_capture', 'Discard one capture draft without deleting any formal note.', {draftId:z.string()});

const transport = new StdioServerTransport();
await server.connect(transport);

const shutdown = async() => { await bridge.close(); process.exit(0); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
