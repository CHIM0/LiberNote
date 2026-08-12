const PROTOCOL_VERSION = 1;

class AgentBridgeClient {
    constructor({
        WebSocketImpl = globalThis.WebSocket,
        loadConfig,
        saveStatus = async() => {},
        dispatch,
        reconnectDelay = 3000,
        heartbeatInterval = 20000,
        now = () => new Date().toISOString(),
    } = {}) {
        this.WebSocketImpl = WebSocketImpl;
        this.loadConfig = loadConfig;
        this.saveStatus = saveStatus;
        this.dispatch = dispatch;
        this.reconnectDelay = reconnectDelay;
        this.heartbeatInterval = heartbeatInterval;
        this.now = now;
        this.socket = null;
        this.reconnectTimer = null;
        this.heartbeatTimer = null;
        this.generation = 0;
        this.stopped = false;
    }

    report(state, reason = null) {
        Promise.resolve(this.saveStatus({state, reason, updatedAt:this.now()})).catch(() => {});
    }

    clearTimers() {
        clearTimeout(this.reconnectTimer);
        clearInterval(this.heartbeatTimer);
        this.reconnectTimer = null;
        this.heartbeatTimer = null;
    }

    closeCurrent() {
        this.generation += 1;
        this.clearTimers();
        const current = this.socket;
        this.socket = null;
        if(current && current.readyState !== this.WebSocketImpl.CLOSED) current.close();
    }

    scheduleReconnect() {
        if(this.stopped || this.reconnectTimer) return;
        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            this.connect().catch(error => {
                this.report('error', error.message);
                this.scheduleReconnect();
            });
        }, this.reconnectDelay);
    }

    startHeartbeat(socket, generation) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = setInterval(() => {
            if(this.generation !== generation || socket.readyState !== this.WebSocketImpl.OPEN) return;
            socket.send(JSON.stringify({type:'ping', timestamp:this.now()}));
        }, this.heartbeatInterval);
    }

    async handleMessage(socket, generation, event) {
        let message;
        try { message = JSON.parse(event.data); } catch (_error) { return; }
        if(this.generation !== generation) return;
        if(message.type === 'ready'){
            if(message.version !== PROTOCOL_VERSION){
                socket.close(1008, 'Protocol version mismatch');
                return;
            }
            this.report('connected');
            this.startHeartbeat(socket, generation);
            return;
        }
        if(message.type === 'pong') return;
        if(message.type !== 'request' || !message.id) return;
        try{
            const result = await this.dispatch(message.method, message.params);
            if(this.generation === generation && socket.readyState === this.WebSocketImpl.OPEN){
                socket.send(JSON.stringify({type:'response', id:message.id, ok:true, result}));
            }
        }catch(error){
            if(this.generation === generation && socket.readyState === this.WebSocketImpl.OPEN){
                socket.send(JSON.stringify({type:'response', id:message.id, ok:false, error:error.message}));
            }
        }
    }

    async connect(config) {
        this.stopped = false;
        const resolved = config ?? await this.loadConfig();
        if(!resolved.enabled || !resolved.secret){
            this.closeCurrent();
            this.report(resolved.enabled ? 'error' : 'disabled', resolved.enabled ? '请填写配对密钥' : null);
            return;
        }
        if(this.socket?.readyState === this.WebSocketImpl.OPEN || this.socket?.readyState === this.WebSocketImpl.CONNECTING) return;

        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
        const generation = ++this.generation;
        this.report('connecting');
        let socket;
        try{
            socket = new this.WebSocketImpl(`ws://127.0.0.1:${resolved.port}`);
        }catch(error){
            this.report('error', error.message);
            this.scheduleReconnect();
            return;
        }
        this.socket = socket;
        socket.addEventListener('open', () => {
            if(this.generation !== generation) return;
            socket.send(JSON.stringify({type:'hello', version:PROTOCOL_VERSION, secret:resolved.secret}));
        });
        socket.addEventListener('message', event => this.handleMessage(socket, generation, event));
        socket.addEventListener('close', event => {
            if(this.generation !== generation) return;
            clearInterval(this.heartbeatTimer);
            this.heartbeatTimer = null;
            this.socket = null;
            const reason = event.reason || (event.code === 1008 ? '认证失败' : '本地 sidecar 未连接');
            this.report(event.code === 1008 ? 'error' : 'disconnected', reason);
            if(event.code !== 1008) this.scheduleReconnect();
        });
        socket.addEventListener('error', () => socket.close());
    }

    async restart(config) {
        this.closeCurrent();
        this.stopped = false;
        await this.connect(config);
    }

    stop() {
        this.stopped = true;
        this.closeCurrent();
    }
}

export {AgentBridgeClient, PROTOCOL_VERSION};
