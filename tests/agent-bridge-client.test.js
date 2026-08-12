// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {AgentBridgeClient} from '../src/background/AgentBridgeClient';

class FakeWebSocket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    static instances = [];

    constructor(url) {
        this.url = url;
        this.readyState = FakeWebSocket.CONNECTING;
        this.listeners = new Map();
        this.sent = [];
        FakeWebSocket.instances.push(this);
    }

    addEventListener(type, listener) {
        const listeners = this.listeners.get(type) ?? [];
        listeners.push(listener);
        this.listeners.set(type, listeners);
    }

    emit(type, event = {}) {
        for(const listener of this.listeners.get(type) ?? []) listener(event);
    }

    open() {
        this.readyState = FakeWebSocket.OPEN;
        this.emit('open');
    }

    receive(message) {
        this.emit('message', {data:JSON.stringify(message)});
    }

    send(message) {
        this.sent.push(JSON.parse(message));
    }

    close(code = 1000, reason = '') {
        if(this.readyState === FakeWebSocket.CLOSED) return;
        this.readyState = FakeWebSocket.CLOSED;
        this.emit('close', {code, reason});
    }
}

describe('AgentBridgeClient', () => {
    let client;
    let statuses;
    let config;

    beforeEach(() => {
        vi.useFakeTimers();
        FakeWebSocket.instances = [];
        statuses = [];
        config = {enabled:true, port:32145, secret:'pairing-secret'};
        client = new AgentBridgeClient({
            WebSocketImpl:FakeWebSocket,
            loadConfig:async() => config,
            saveStatus:async status => statuses.push(status),
            dispatch:async(method, params) => ({method, params}),
            now:() => '2026-08-11T10:00:00.000Z',
        });
    });

    afterEach(() => {
        client?.stop();
        vi.useRealTimers();
    });

    it('keeps an authenticated MV3 connection alive with heartbeat traffic', async() => {
        await client.connect();
        const socket = FakeWebSocket.instances[0];
        expect(socket.url).toBe('ws://127.0.0.1:32145');
        expect(statuses.at(-1)).toMatchObject({state:'connecting'});

        socket.open();
        expect(socket.sent[0]).toEqual({type:'hello', version:1, secret:'pairing-secret'});
        socket.receive({type:'ready', version:1});
        expect(statuses.at(-1)).toMatchObject({state:'connected'});

        await vi.advanceTimersByTimeAsync(20000);
        expect(socket.sent.at(-1)).toMatchObject({type:'ping'});
    });

    it('reports authentication failures without retrying stale credentials', async() => {
        await client.connect();
        const socket = FakeWebSocket.instances[0];
        socket.open();
        socket.close(1008, 'Authentication failed');

        expect(statuses.at(-1)).toMatchObject({state:'error', reason:'Authentication failed'});
        await vi.advanceTimersByTimeAsync(3000);
        expect(FakeWebSocket.instances).toHaveLength(1);
    });

    it('retries after an ordinary disconnect', async() => {
        await client.connect();
        const socket = FakeWebSocket.instances[0];
        socket.open();
        socket.close(1006);

        expect(statuses.at(-1)).toMatchObject({state:'disconnected'});
        await vi.advanceTimersByTimeAsync(3000);
        expect(FakeWebSocket.instances).toHaveLength(2);
    });

    it('stays disabled without opening a socket', async() => {
        config = {...config, enabled:false};
        await client.connect();
        expect(FakeWebSocket.instances).toHaveLength(0);
        expect(statuses.at(-1)).toMatchObject({state:'disabled'});
    });
});
