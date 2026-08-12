// @vitest-environment node
import {afterEach, describe, expect, it} from 'vitest';
import {WebSocket} from 'ws';
import {LiberNoteBridge, PROTOCOL_VERSION} from '../agent-sidecar/bridge.mjs';

let bridge;
let extraBridges = [];
afterEach(async() => {
    await Promise.allSettled([bridge, ...extraBridges].filter(Boolean).map(item => item.close()));
    bridge = undefined;
    extraBridges = [];
});

function connect(port, origin = 'chrome-extension://test-id') {
    return new Promise((resolve, reject) => {
        const socket = new WebSocket(`ws://127.0.0.1:${port}`, {origin});
        socket.once('open', () => resolve(socket));
        socket.once('error', reject);
    });
}

describe('LiberNoteBridge', () => {
    it('authenticates the extension and correlates RPC responses', async() => {
        bridge = new LiberNoteBridge({port:0, secret:'secret', timeoutMs:1000});
        await bridge.start();
        const socket = await connect(bridge.port);
        socket.send(JSON.stringify({type:'hello', version:PROTOCOL_VERSION, secret:'secret'}));
        await new Promise(resolve => socket.once('message', resolve));
        socket.on('message', raw => {
            const message = JSON.parse(raw.toString());
            if(message.type === 'request') socket.send(JSON.stringify({type:'response', id:message.id, ok:true, result:{method:message.method}}));
        });
        await expect(bridge.call('search_notes', {query:'mcp'})).resolves.toEqual({method:'search_notes'});
        socket.close();
    });

    it('responds to authenticated heartbeat messages', async() => {
        bridge = new LiberNoteBridge({port:0, secret:'secret'});
        await bridge.start();
        const socket = await connect(bridge.port);
        socket.send(JSON.stringify({type:'hello', version:PROTOCOL_VERSION, secret:'secret'}));
        await new Promise(resolve => socket.once('message', resolve));
        socket.send(JSON.stringify({type:'ping', timestamp:'2026-08-11T10:00:00.000Z'}));
        const response = JSON.parse((await new Promise(resolve => socket.once('message', resolve))).toString());
        expect(response).toMatchObject({type:'pong', version:PROTOCOL_VERSION});
        socket.close();
    });

    it('lets multiple MCP processes share one authenticated Chrome bridge port', async() => {
        bridge = new LiberNoteBridge({port:0, secret:'secret', timeoutMs:1000});
        await bridge.start();
        const peer = new LiberNoteBridge({port:bridge.port, secret:'secret', timeoutMs:1000});
        extraBridges.push(peer);
        await expect(peer.start()).resolves.toBeUndefined();

        const socket = await connect(bridge.port);
        socket.send(JSON.stringify({type:'hello', version:PROTOCOL_VERSION, secret:'secret'}));
        await new Promise(resolve => socket.once('message', resolve));
        socket.on('message', raw => {
            const message = JSON.parse(raw.toString());
            if(message.type === 'request') socket.send(JSON.stringify({type:'response', id:message.id, ok:true, result:{method:message.method}}));
        });

        await expect(bridge.call('get_library_overview')).resolves.toEqual({method:'get_library_overview'});
        await expect(peer.call('search_notes', {query:'mcp'})).resolves.toEqual({method:'search_notes'});
        socket.close();
    });

    it('rejects a bridge peer with a different pairing secret', async() => {
        bridge = new LiberNoteBridge({port:0, secret:'secret'});
        await bridge.start();
        const peer = new LiberNoteBridge({port:bridge.port, secret:'wrong'});
        extraBridges.push(peer);
        await expect(peer.start()).rejects.toThrow('Authentication failed');
    });

    it('rejects non-extension origins', async() => {
        bridge = new LiberNoteBridge({port:0, secret:'secret'});
        await bridge.start();
        const socket = await connect(bridge.port, 'https://example.com');
        const code = await new Promise(resolve => socket.once('close', resolve));
        expect(code).toBe(1008);
    });

    it('rejects an invalid pairing secret', async() => {
        bridge = new LiberNoteBridge({port:0, secret:'secret'});
        await bridge.start();
        const socket = await connect(bridge.port);
        socket.send(JSON.stringify({type:'hello', version:PROTOCOL_VERSION, secret:'wrong'}));
        const code = await new Promise(resolve => socket.once('close', resolve));
        expect(code).toBe(1008);
    });
});
