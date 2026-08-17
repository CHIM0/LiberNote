// @vitest-environment node
import {afterEach, describe, expect, it} from 'vitest';
import {WebSocket} from 'ws';
import {isBrowserExtensionOrigin, LiberNoteBridge, PROTOCOL_VERSION} from '../agent-sidecar/bridge.mjs';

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
    it.each([
        'chrome-extension://test-id',
        'safari-web-extension://opaque-safari-id',
        'SAFARI-WEB-EXTENSION://case-insensitive-id',
    ])('accepts a valid browser extension origin: %s', origin => {
        expect(isBrowserExtensionOrigin(origin)).toBe(true);
    });

    it.each([
        'chrome-extension://',
        'safari-web-extension://',
        'safari-web-extension:///missing-authority',
        'https://example.com',
        'file:///tmp/example',
        'null',
        'safari-web-extension.evil://extension-id',
        'x-safari-web-extension://extension-id',
        'safari-web-extension://extension-id/path',
        'safari-web-extension://extension-id?',
        'safari-web-extension://extension-id#',
        'safari-web-extension://extension-id:443',
        'safari-web-extension://%',
        '',
        undefined,
    ])('rejects an invalid browser extension origin: %s', origin => {
        expect(isBrowserExtensionOrigin(origin)).toBe(false);
    });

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

    it('lets multiple MCP processes share one authenticated browser extension port', async() => {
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

    it.each([
        'safari-web-extension://opaque-safari-id?',
        'safari-web-extension://opaque-safari-id#',
    ])('rejects Safari origins with an empty query or fragment delimiter: %s', async origin => {
        bridge = new LiberNoteBridge({port:0, secret:'secret'});
        await bridge.start();
        const socket = await connect(bridge.port, origin);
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

    it('authenticates a Safari extension with the pairing secret', async() => {
        bridge = new LiberNoteBridge({port:0, secret:'secret'});
        await bridge.start();
        const socket = await connect(bridge.port, 'safari-web-extension://opaque-safari-id');
        socket.send(JSON.stringify({type:'hello', version:PROTOCOL_VERSION, secret:'secret'}));
        const ready = JSON.parse((await new Promise(resolve => socket.once('message', resolve))).toString());
        expect(ready).toMatchObject({type:'ready', version:PROTOCOL_VERSION});
        socket.close();
        await new Promise(resolve => socket.once('close', resolve));

        const invalidSocket = await connect(bridge.port, 'safari-web-extension://opaque-safari-id');
        invalidSocket.send(JSON.stringify({type:'hello', version:PROTOCOL_VERSION, secret:'wrong'}));
        const code = await new Promise(resolve => invalidSocket.once('close', resolve));
        expect(code).toBe(1008);
    });
});
