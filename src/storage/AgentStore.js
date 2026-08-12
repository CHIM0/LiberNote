import {get, set} from '../chrome/storage';

const KEYS = {
    config:'ln:agent:bridge-config',
    status:'ln:agent:bridge-status',
    sessions:'ln:agent:capture-sessions',
    drafts:'ln:agent:capture-drafts',
    changeSets:'ln:agent:change-sets',
    requests:'ln:agent:request-results',
};

const readMap = async key => await get(key) ?? {};
const writeMap = (key, value) => set(key, value);

async function put(key, id, record) {
    const records = await readMap(key);
    records[id] = record;
    await writeMap(key, records);
    return record;
}

async function removeRecord(key, id) {
    const records = await readMap(key);
    const current = records[id];
    delete records[id];
    await writeMap(key, records);
    return current;
}

const AgentStore = {
    keys:KEYS,
    getConfig:async() => ({enabled:false, port:32145, secret:'', ...(await get(KEYS.config) ?? {})}),
    setConfig:config => set(KEYS.config, config),
    getStatus:async() => ({state:'disabled', reason:null, updatedAt:null, ...(await get(KEYS.status) ?? {})}),
    setStatus:status => set(KEYS.status, status),
    listSessions:async() => Object.values(await readMap(KEYS.sessions)),
    getSession:async id => (await readMap(KEYS.sessions))[id],
    putSession:(id, value) => put(KEYS.sessions, id, value),
    listDrafts:async() => Object.values(await readMap(KEYS.drafts)),
    getDraft:async id => (await readMap(KEYS.drafts))[id],
    putDraft:(id, value) => put(KEYS.drafts, id, value),
    removeDraft:id => removeRecord(KEYS.drafts, id),
    listChangeSets:async() => Object.values(await readMap(KEYS.changeSets)),
    getChangeSet:async id => (await readMap(KEYS.changeSets))[id],
    putChangeSet:(id, value) => put(KEYS.changeSets, id, value),
    async once(requestId, operation){
        if(!requestId) return operation();
        const results = await readMap(KEYS.requests);
        if(results[requestId]) return results[requestId].result;
        const result = await operation();
        results[requestId] = {result, createdAt:new Date().toISOString()};
        const entries = Object.entries(results).sort((left, right) => right[1].createdAt.localeCompare(left[1].createdAt)).slice(0, 200);
        await writeMap(KEYS.requests, Object.fromEntries(entries));
        return result;
    },
};

export {AgentStore};
