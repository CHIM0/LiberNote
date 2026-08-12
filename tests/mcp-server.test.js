// @vitest-environment node
import {afterEach, describe, expect, it} from 'vitest';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {resolve} from 'node:path';

let client;
afterEach(async() => client?.close());

describe('LiberNote MCP server', () => {
    it('publishes the complete tool contract over stdio', async() => {
        const transport = new StdioClientTransport({
            command:process.execPath,
            args:['scripts/start-mcp.mjs'],
            cwd:resolve(process.cwd(), 'plugins/libernote-agent'),
            env:{LIBERNOTE_PAIRING_SECRET:'test-secret', LIBERNOTE_BRIDGE_PORT:'0'},
            stderr:'pipe',
        });
        client = new Client({name:'libernote-test', version:'1.0.0'});
        await client.connect(transport);
        const tools = await client.listTools();
        expect(tools.tools.map(tool => tool.name)).toEqual(expect.arrayContaining([
            'get_library_overview', 'search_notes', 'get_note', 'get_page_context', 'open_note',
            'propose_note_changes', 'preview_note_changes', 'apply_note_changes',
            'start_capture_session', 'draft_capture', 'review_capture_session', 'commit_capture_session',
            'get_capture_session', 'create_note', 'locate_citation_targets', 'capture_citations',
            'list_capture_inbox', 'retry_capture', 'discard_capture',
        ]));
        expect(tools.tools).toHaveLength(19);
        const capture = tools.tools.find(tool => tool.name === 'capture_citations');
        expect(capture.inputSchema.properties.citations.items.required).toEqual(expect.arrayContaining([
            'citationKey', 'url', 'claim', 'impactMarkdown', 'target',
        ]));
        expect(tools.tools.find(tool => tool.name === 'get_note').annotations.readOnlyHint).toBe(true);
        expect(tools.tools.find(tool => tool.name === 'create_note').annotations.destructiveHint).toBe(false);
    });
});
