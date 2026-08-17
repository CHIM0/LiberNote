import {WebSocket, WebSocketServer} from 'ws';
import {randomUUID} from 'node:crypto';

const PROTOCOL_VERSION = 1;
const PEER_ORIGIN = 'libernote-mcp://sidecar';
const EXTENSION_PROTOCOLS = new Set(['chrome-extension:', 'safari-web-extension:']);

function isBrowserExtensionOrigin(origin) {
    if(typeof origin !== 'string') return false;
    const schemeSeparator = origin.indexOf('://');
    if(schemeSeparator < 0 || /[?#]/.test(origin)) return false;
    let url;
    try { url = new URL(origin); } catch (_error) { return false; }
    const normalizedOrigin = origin.replace(/^[^:]+:/, scheme => scheme.toLowerCase());
    const authority = origin.slice(schemeSeparator + 3).split('/')[0];
    return EXTENSION_PROTOCOLS.has(url.protocol) && url.href === normalizedOrigin &&
        !/%(?![0-9a-f]{2})/i.test(url.hostname) && Boolean(url.hostname) &&
        !url.username && !url.password && !url.port && !authority.includes(':') &&
        !url.pathname && !url.search && !url.hash;
}

class LiberNoteBridge {
    constructor({port = 32145, secret, timeoutMs = 20000} = {}) {
        this.port = Number(port);
        this.secret = secret;
        this.timeoutMs = timeoutMs;
        this.pending = new Map();
        this.client = null;
        this.peerSocket = null;
        this.peers = new Set();
        this.mode = null;
    }

    async start() {
        if(!this.secret) throw new Error('LIBERNOTE_PAIRING_SECRET is required');
        try{
            await this.startOwner();
        }catch(error){
            if(error.code !== 'EADDRINUSE') throw error;
            this.server = null;
            await this.startPeer();
        }
    }

    async startOwner() {
        const server = new WebSocketServer({host:'127.0.0.1', port:this.port});
        this.server = server;
        server.on('connection', (socket, request) => {
            const origin = request.headers.origin ?? '';
            if(origin === PEER_ORIGIN) this.handlePeer(socket);
            else if(isBrowserExtensionOrigin(origin)) this.handleExtension(socket);
            else socket.close(1008, 'LiberNote client origin required');
        });
        await new Promise((resolve, reject) => {
            server.once('listening', resolve);
            server.once('error', reject);
        });
        this.mode = 'owner';
        this.port = server.address().port;
    }

    handleExtension(socket) {
        let authenticated = false;
        const timer = setTimeout(() => socket.close(1008, 'Authentication timeout'), 5000);
        socket.on('message', raw => {
            let message;
            try { message = JSON.parse(raw.toString()); } catch (_error) { socket.close(1003, 'Invalid JSON'); return; }
            if(!authenticated){
                if(message.type !== 'hello' || message.secret !== this.secret || message.version !== PROTOCOL_VERSION){
                    socket.close(1008, 'Authentication failed');
                    return;
                }
                clearTimeout(timer);
                authenticated = true;
                this.client?.close(1012, 'New extension connection');
                this.client = socket;
                socket.send(JSON.stringify({type:'ready', version:PROTOCOL_VERSION}));
                return;
            }
            if(message.type === 'ping'){
                socket.send(JSON.stringify({type:'pong', version:PROTOCOL_VERSION, timestamp:new Date().toISOString()}));
                return;
            }
            if(message.type === 'response' && message.id) this.resolvePending(message);
        });
        socket.on('close', () => {
            clearTimeout(timer);
            if(this.client === socket){
                this.client = null;
                this.rejectPending('LiberNote 扩展连接已断开');
            }
        });
    }

    handlePeer(socket) {
        let authenticated = false;
        const timer = setTimeout(() => socket.close(1008, 'Authentication timeout'), 5000);
        socket.on('message', raw => {
            let message;
            try { message = JSON.parse(raw.toString()); } catch (_error) { socket.close(1003, 'Invalid JSON'); return; }
            if(!authenticated){
                if(message.type !== 'peer_hello' || message.secret !== this.secret || message.version !== PROTOCOL_VERSION){
                    socket.close(1008, 'Authentication failed');
                    return;
                }
                clearTimeout(timer);
                authenticated = true;
                this.peers.add(socket);
                socket.send(JSON.stringify({type:'peer_ready', version:PROTOCOL_VERSION}));
                return;
            }
            if(message.type !== 'peer_request' || !message.id) return;
            Promise.resolve().then(() => this.call(message.method, message.params)).then(result => {
                if(socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({type:'peer_response', id:message.id, ok:true, result}));
            }).catch(error => {
                if(socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({type:'peer_response', id:message.id, ok:false, error:error.message}));
            });
        });
        socket.on('close', () => {
            clearTimeout(timer);
            this.peers.delete(socket);
        });
    }

    async startPeer() {
        const socket = new WebSocket(`ws://127.0.0.1:${this.port}`, {origin:PEER_ORIGIN});
        this.peerSocket = socket;
        await new Promise((resolve, reject) => {
            let ready = false;
            const timer = setTimeout(() => {
                socket.close();
                reject(new Error('LiberNote bridge peer authentication timeout'));
            }, 5000);
            socket.on('open', () => socket.send(JSON.stringify({type:'peer_hello', version:PROTOCOL_VERSION, secret:this.secret})));
            socket.on('message', raw => {
                let message;
                try { message = JSON.parse(raw.toString()); } catch (_error) { return; }
                if(message.type === 'peer_ready' && message.version === PROTOCOL_VERSION){
                    clearTimeout(timer);
                    ready = true;
                    this.mode = 'peer';
                    resolve();
                    return;
                }
                if(message.type === 'peer_response' && message.id) this.resolvePending(message);
            });
            socket.on('close', (_code, reason) => {
                clearTimeout(timer);
                this.peerSocket = null;
                this.rejectPending('LiberNote 共享桥接已断开');
                if(!ready) reject(new Error(reason?.toString() || '端口已被不兼容的 LiberNote sidecar 占用'));
            });
            socket.on('error', error => {
                if(!ready) reject(error);
            });
        });
    }

    resolvePending(message) {
        const pending = this.pending.get(message.id);
        if(!pending) return;
        this.pending.delete(message.id);
        clearTimeout(pending.timer);
        message.ok ? pending.resolve(message.result) : pending.reject(new Error(message.error ?? 'LiberNote request failed'));
    }

    rejectPending(reason) {
        for(const pending of this.pending.values()){
            clearTimeout(pending.timer);
            pending.reject(new Error(reason));
        }
        this.pending.clear();
    }

    call(method, params = {}) {
        const socket = this.mode === 'peer' ? this.peerSocket : this.client;
        if(!socket || socket.readyState !== WebSocket.OPEN) throw new Error('LiberNote 扩展未连接。请打开 Agent 工作台并检查端口和配对密钥。');
        const id = randomUUID();
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(new Error(`LiberNote 请求超时：${method}`));
            }, this.timeoutMs);
            this.pending.set(id, {resolve, reject, timer});
            const type = this.mode === 'peer' ? 'peer_request' : 'request';
            socket.send(JSON.stringify({type, id, method, params}));
        });
    }

    async close() {
        this.peerSocket?.close();
        this.client?.close();
        for(const peer of this.peers) peer.close();
        this.peers.clear();
        this.rejectPending('LiberNote bridge closed');
        if(this.server) await new Promise(resolve => this.server.close(resolve));
    }
}

export {LiberNoteBridge, PROTOCOL_VERSION, PEER_ORIGIN, isBrowserExtensionOrigin};
