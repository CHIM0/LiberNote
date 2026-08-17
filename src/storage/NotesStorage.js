import {nanoid} from 'nanoid';
import {
    get,
    set,
    setMany,
    remove,
    removeMany,
    getAll,
    replaceAll,
    getBytesInUse,
    subscribe,
} from '../chrome/storage';
import {validateBackup} from './backup';
import {isSupportedElementAnchor, isSupportedRangeAnchor} from '../domain/anchorSchema';
import {isSafari} from '../platform/capabilities';
import {
    SCHEMA_VERSION,
    SCHEMA_KEY,
    SITES_KEY,
    DEFAULT_SET_ID,
    DEFAULT_SET_NAME,
    normalizeSiteKey,
    setIndexKey,
    setKey,
    activeSetKey,
    noteKey,
    assetKey,
    pageIndexKey,
    noteRef,
    parseNoteKey,
    splitRepresentation,
    encodeRepresentation,
    decodeRepresentation,
} from './schema';

const nowIso = () => new Date().toISOString();
const MIGRATION_KEY = 'ln:migration-v2-sites';
const currentSite = () => normalizeSiteKey(globalThis.window?.location?.hostname);
const currentPath = () => globalThis.window?.location?.pathname ?? '/';

function createDefaultSet(siteKey, pathnames = []) {
    const timestamp = nowIso();
    return {
        setId:DEFAULT_SET_ID,
        siteKey,
        name:DEFAULT_SET_NAME,
        isDefault:true,
        pathnames:[...new Set(pathnames)],
        createdAt:timestamp,
        updatedAt:timestamp,
    };
}

function normalizedName(name) {
    const value = String(name ?? '').trim();
    if(value.length < 1 || value.length > 40) throw new Error('笔记集名称必须为 1–40 个字符');
    return value;
}

function uniqueName(name, sets, ignoredSetId = null) {
    const value = normalizedName(name);
    const duplicate = sets.some(item => item.setId !== ignoredSetId && item.name.toLocaleLowerCase() === value.toLocaleLowerCase());
    if(duplicate) throw new Error(`笔记集“${value}”已存在`);
    return value;
}

async function migrateLegacyStorage() {
    const snapshot = await getAll();
    if(snapshot[SCHEMA_KEY] === SCHEMA_VERSION) return;
    const legacyEntries = Object.entries(snapshot).filter(([key]) => !key.startsWith('ln:'));
    const discoveredSites = legacyEntries
        .map(([, value]) => normalizeSiteKey(value?.hostname))
        .filter(Boolean);
    const sites = [...new Set(Array.isArray(snapshot.hostnamelist)
        ? [...snapshot.hostnamelist.map(normalizeSiteKey).filter(Boolean), ...discoveredSites]
        : Array.isArray(snapshot[SITES_KEY]) ? [...snapshot[SITES_KEY], ...discoveredSites] : discoveredSites)];
    const migratedSites = new Set(Array.isArray(snapshot[MIGRATION_KEY]) ? snapshot[MIGRATION_KEY] : []);

    for(const siteKey of sites){
        if(migratedSites.has(siteKey)) continue;
        const siteRecord = snapshot[siteKey];
        const discoveredPaths = legacyEntries
            .filter(([, value]) => normalizeSiteKey(value?.hostname) === siteKey && typeof value?.pathname === 'string')
            .map(([, value]) => value.pathname);
        const pathnames = [...new Set([...(Array.isArray(siteRecord?.pathnamelist) ? siteRecord.pathnamelist : []), ...discoveredPaths])];
        const values = {
            [SITES_KEY]:sites,
            [setIndexKey(siteKey)]:[DEFAULT_SET_ID],
            [setKey({siteKey, setId:DEFAULT_SET_ID})]:createDefaultSet(siteKey, pathnames),
            [activeSetKey(siteKey)]:DEFAULT_SET_ID,
        };
        const legacyKeys = new Set([siteKey]);
        for(const pathname of pathnames){
            const legacyPageKey = siteKey + pathname;
            const indexedNoteIds = Array.isArray(snapshot[legacyPageKey]?.notelist) ? snapshot[legacyPageKey].notelist : [];
            const discoveredNoteIds = legacyEntries
                .filter(([, value]) => normalizeSiteKey(value?.hostname) === siteKey && value?.pathname === pathname && typeof value?.noteid === 'string')
                .map(([key]) => key);
            const noteIds = [...new Set([...indexedNoteIds, ...discoveredNoteIds])];
            const validIds = [];
            legacyKeys.add(legacyPageKey);
            for(const noteId of noteIds){
                const legacyNote = snapshot[noteId];
                legacyKeys.add(noteId);
                if(!legacyNote || typeof legacyNote !== 'object') continue;
                const ref = {siteKey, setId:DEFAULT_SET_ID, noteId};
                const {summary, representation} = splitRepresentation({
                    ...legacyNote,
                    noteid:noteId,
                    noteId,
                    siteKey,
                    hostname:siteKey,
                    setId:DEFAULT_SET_ID,
                });
                values[noteKey(ref)] = summary;
                const encodedAsset = await encodeRepresentation(representation);
                if(encodedAsset) values[assetKey(ref)] = encodedAsset;
                validIds.push(noteId);
            }
            values[pageIndexKey({siteKey, setId:DEFAULT_SET_ID}, pathname)] = {noteIds:validIds};
        }
        const checkpoint = [...migratedSites, siteKey];
        values[MIGRATION_KEY] = checkpoint;
        await setMany(values);
        await removeMany([...legacyKeys]);
        migratedSites.add(siteKey);
    }

    await setMany({[SCHEMA_KEY]:SCHEMA_VERSION, [SITES_KEY]:sites});
    await removeMany(['hostnamelist', MIGRATION_KEY]);
}

async function listSets(siteKey) {
    await migrateLegacyStorage();
    const setIds = await get(setIndexKey(siteKey)) ?? [];
    const sets = await Promise.all(setIds.map(setId => get(setKey({siteKey, setId}))));
    return sets.filter(Boolean).map(noteSet => (
        noteSet.isDefault && noteSet.name === '默认笔记集'
            ? {...noteSet, name:DEFAULT_SET_NAME}
            : noteSet
    ));
}

async function ensureSite(siteKey) {
    siteKey = normalizeSiteKey(siteKey);
    await migrateLegacyStorage();
    const sites = await get(SITES_KEY) ?? [];
    let sets = await listSets(siteKey);
    if(!sets?.length){
        sets = [createDefaultSet(siteKey)];
        await setMany({
            [SITES_KEY]:sites.includes(siteKey) ? sites : [...sites, siteKey],
            [setIndexKey(siteKey)]:[DEFAULT_SET_ID],
            [setKey({siteKey, setId:DEFAULT_SET_ID})]:sets[0],
            [activeSetKey(siteKey)]:DEFAULT_SET_ID,
        });
    }
    return sets;
}

async function activeSetId(siteKey) {
    const sets = await ensureSite(siteKey);
    const stored = await get(activeSetKey(siteKey));
    if(sets.some(item => item.setId === stored)) return stored;
    await set(activeSetKey(siteKey), DEFAULT_SET_ID);
    return DEFAULT_SET_ID;
}

async function updateSet(siteKey, setId, updater) {
    const sets = await ensureSite(siteKey);
    const index = sets.findIndex(item => item.setId === setId);
    if(index === -1) throw new Error('笔记集不存在');
    const next = [...sets];
    next[index] = updater({...next[index]});
    await set(setKey({siteKey, setId}), next[index]);
    return next[index];
}

async function ensurePathname(ref, pathname) {
    await updateSet(ref.siteKey, ref.setId, item => ({
        ...item,
        pathnames:item.pathnames.includes(pathname) ? item.pathnames : [...item.pathnames, pathname],
        updatedAt:nowIso(),
    }));
}

async function resolveRef(value) {
    if(value && typeof value === 'object') return noteRef(value);
    const noteId = String(value);
    const siteKey = currentSite();
    if(siteKey){
        const sets = await listSets(siteKey);
        if(sets.length){
            const stored = await get(activeSetKey(siteKey));
            const setId = sets.some(item => item.setId === stored) ? stored : DEFAULT_SET_ID;
            const direct = {siteKey, setId, noteId};
            if(await get(noteKey(direct))) return direct;
        }
    }
    const snapshot = await getAll();
    const matches = Object.keys(snapshot)
        .map(parseNoteKey)
        .filter(ref => ref?.noteId === noteId);
    return matches.length === 1 ? matches[0] : null;
}

async function readNote(ref, includeRepresentation = true) {
    const summary = await get(noteKey(ref));
    if(!summary) return undefined;
    if(!includeRepresentation) return {...summary, ref};
    const representation = await decodeRepresentation(await get(assetKey(ref)));
    return {...summary, ...representation, ref};
}

async function readPageNotes(ref, pathname, includeRepresentation = true) {
    const pageKey = pageIndexKey(ref, pathname);
    const page = await get(pageKey) ?? {noteIds:[]};
    const entries = await Promise.all(page.noteIds.map(async noteId => ({
        noteId,
        note:await readNote({...ref, noteId}, includeRepresentation),
    })));
    const valid = entries.filter(entry => entry.note);
    if(valid.length !== entries.length) await set(pageKey, {noteIds:valid.map(entry => entry.noteId)});
    return valid.map(entry => entry.note);
}

async function writeNote(note, representation = undefined) {
    const ref = noteRef(note);
    const {summary, representation:embedded} = splitRepresentation({...note, ...ref, noteid:ref.noteId});
    delete summary.ref;
    const asset = representation === undefined ? embedded : representation;
    const encodedAsset = await encodeRepresentation(asset);
    const values = {[noteKey(ref)]:summary};
    if(encodedAsset) values[assetKey(ref)] = encodedAsset;
    await setMany(values);
    if(!encodedAsset) await remove(assetKey(ref));
    await ensurePathname(ref, summary.pathname);
    const indexKey = pageIndexKey(ref, summary.pathname);
    const page = await get(indexKey) ?? {noteIds:[]};
    if(!page.noteIds.includes(ref.noteId)) await set(indexKey, {noteIds:[...page.noteIds, ref.noteId]});
    return {...summary, ...asset, ref};
}

async function clearSet(siteKey, setId) {
    const sets = await listSets(siteKey);
    const target = sets.find(item => item.setId === setId);
    if(!target) return;
    const keys = [];
    for(const pathname of target.pathnames){
        const indexKey = pageIndexKey({siteKey, setId}, pathname);
        const page = await get(indexKey) ?? {noteIds:[]};
        keys.push(indexKey);
        for(const noteId of page.noteIds){
            const ref = {siteKey, setId, noteId};
            keys.push(noteKey(ref), assetKey(ref));
        }
    }
    if(keys.length) await removeMany(keys);
    await updateSet(siteKey, setId, item => ({...item, pathnames:[], updatedAt:nowIso()}));
}

const NotesStorage = {
    async ensureMigrated(){
        await migrateLegacyStorage();
    },
    async getSiteList(){
        await migrateLegacyStorage();
        return await get(SITES_KEY) ?? [];
    },
    listNoteSets(siteKey){
        return listSets(normalizeSiteKey(siteKey));
    },
    async getActiveNoteSet(siteKey = currentSite()){
        siteKey = normalizeSiteKey(siteKey);
        const setId = await activeSetId(siteKey);
        return (await listSets(siteKey)).find(item => item.setId === setId);
    },
    async setActiveNoteSet(siteKey, setId){
        siteKey = normalizeSiteKey(siteKey);
        const sets = await ensureSite(siteKey);
        if(!sets.some(item => item.setId === setId)) throw new Error('笔记集不存在');
        await set(activeSetKey(siteKey), setId);
        return sets.find(item => item.setId === setId);
    },
    subscribeActiveNoteSet(siteKey, listener){
        const key = activeSetKey(siteKey);
        return subscribe(changes => {
            if(changes[key]?.newValue) listener(changes[key].newValue);
        });
    },
    async createNoteSet(siteKey, name, {activate = true, setId = nanoid(10)} = {}){
        siteKey = normalizeSiteKey(siteKey);
        const sets = await ensureSite(siteKey);
        if(sets.some(item => item.setId === setId)) throw new Error('笔记集 ID 已存在');
        const timestamp = nowIso();
        const created = {
            setId,
            siteKey,
            name:uniqueName(name, sets),
            isDefault:setId === DEFAULT_SET_ID,
            pathnames:[],
            createdAt:timestamp,
            updatedAt:timestamp,
        };
        await setMany({
            [setIndexKey(siteKey)]:[...sets.map(item => item.setId), setId],
            [setKey({siteKey, setId})]:created,
        });
        if(activate) await set(activeSetKey(siteKey), setId);
        return created;
    },
    async updateNoteSetName(siteKey, setId, name){
        siteKey = normalizeSiteKey(siteKey);
        const sets = await ensureSite(siteKey);
        const value = uniqueName(name, sets, setId);
        return updateSet(siteKey, setId, item => ({...item, name:value, updatedAt:nowIso()}));
    },
    async deleteNoteSet(siteKey, setId, {moveToSetId = null, permanent = false} = {}){
        siteKey = normalizeSiteKey(siteKey);
        if(setId === DEFAULT_SET_ID) throw new Error('默认笔记集不能删除');
        const sets = await ensureSite(siteKey);
        const target = sets.find(item => item.setId === setId);
        if(!target) return false;
        const notes = await this.getNotesForSet(siteKey, setId, {includeRepresentation:true});
        if(notes.length && moveToSetId){
            if(moveToSetId === setId || !sets.some(item => item.setId === moveToSetId)) throw new Error('移动目标笔记集无效');
            const targetIds = new Set((await this.getNotesForSet(siteKey, moveToSetId)).map(note => note.noteid));
            for(const note of notes){
                const nextNoteId = targetIds.has(note.noteid) ? nanoid(10) : note.noteid;
                targetIds.add(nextNoteId);
                await writeNote({...note, setId:moveToSetId, noteid:nextNoteId, noteId:nextNoteId});
            }
        }else if(notes.length && !permanent){
            throw new Error('非空笔记集需要选择移动目标或确认永久删除');
        }
        await clearSet(siteKey, setId);
        await set(setIndexKey(siteKey), sets.filter(item => item.setId !== setId).map(item => item.setId));
        await remove(setKey({siteKey, setId}));
        if(await activeSetId(siteKey) === setId) await set(activeSetKey(siteKey), DEFAULT_SET_ID);
        return true;
    },
    clearNoteSet(siteKey, setId){
        return clearSet(normalizeSiteKey(siteKey), setId);
    },
    async getPageList(hostname = currentSite(), setId = null){
        hostname = normalizeSiteKey(hostname);
        setId = setId ?? await activeSetId(hostname);
        return (await listSets(hostname)).find(item => item.setId === setId)?.pathnames ?? [];
    },
    async getNoteList(hostname = currentSite(), pathname = currentPath(), setId = null){
        hostname = normalizeSiteKey(hostname);
        setId = setId ?? await activeSetId(hostname);
        return (await get(pageIndexKey({siteKey:hostname, setId}, pathname)) ?? {noteIds:[]}).noteIds;
    },
    async getNote(value, {includeRepresentation = true} = {}){
        await migrateLegacyStorage();
        const ref = await resolveRef(value);
        return ref ? readNote(ref, includeRepresentation) : undefined;
    },
    async changeNote(value, patch){
        if(patch.anchor !== undefined && !isSupportedElementAnchor(patch.anchor)) throw new Error('元素锚点格式不受支持');
        const ref = await resolveRef(value);
        if(!ref) return undefined;
        const current = await readNote(ref, true);
        if(!current) return undefined;
        const next = {...current};
        for(const field of ['style','comment','anchor','domSnapshot','pic','title','tags','favorite']){
            if(patch[field] !== undefined) next[field] = field === 'favorite' ? Boolean(patch[field]) : patch[field];
        }
        if(['style','comment','title','tags','favorite'].some(field => patch[field] !== undefined)) next.updatedAt = nowIso();
        return writeNote(next);
    },
    async setMountState(value, mountState, mountReason){
        const ref = await resolveRef(value);
        if(!ref) return undefined;
        const current = await readNote(ref, true);
        if(!current) return undefined;
        const next = {...current, mountState, mountCheckedAt:nowIso()};
        if(mountReason !== undefined) next.mountReason = mountReason;
        else delete next.mountReason;
        return writeNote(next);
    },
    async addElementNote(_element, pic, noteId, style, comment, metadata = {}){
        if(!isSupportedElementAnchor(metadata.anchor)) throw new Error('创建元素笔记需要受支持的元素锚点');
        const page = metadata.page ?? globalThis.window.location;
        const siteKey = normalizeSiteKey(page.hostname);
        const setId = metadata.setId ?? await activeSetId(siteKey);
        const timestamp = nowIso();
        const note = {
            type:'element', noteid:noteId, noteId, siteKey, setId,
            style:style || 'default', comment:comment || '', pic, anchor:metadata.anchor,
            pathname:page.pathname, hostname:siteKey, url:page.href,
            title:metadata.title ?? '', tags:metadata.tags ?? [], favorite:false, mountState:metadata.mountState ?? 'unknown',
            createdAt:timestamp, updatedAt:timestamp,
        };
        if(metadata.domSnapshot) note.domSnapshot = metadata.domSnapshot;
        if(metadata.agentSource) note.agentSource = metadata.agentSource;
        return writeNote(note);
    },
    async addRangeNote(range, noteId, style, comment, metadata = {}){
        if(!isSupportedRangeAnchor(metadata.rangeAnchor)) throw new Error('创建文本笔记需要受支持的文本锚点');
        const siteKey = currentSite();
        const setId = metadata.setId ?? await activeSetId(siteKey);
        const timestamp = nowIso();
        const note = {
            type:'range', noteid:noteId, noteId, siteKey, setId,
            style:style || 'default', comment:comment || '', rangeAnchor:metadata.rangeAnchor,
            pathname:currentPath(), hostname:siteKey, url:globalThis.window.location.href,
            text:range.toString(), title:metadata.title ?? '', tags:metadata.tags ?? [], favorite:false,
            mountState:metadata.mountState ?? 'unknown', createdAt:timestamp, updatedAt:timestamp,
        };
        if(metadata.agentSource) note.agentSource = metadata.agentSource;
        return writeNote(note);
    },
    async deleteNote(value){
        const ref = await resolveRef(value);
        if(!ref) return undefined;
        const note = await readNote(ref, false);
        if(!note) return undefined;
        const indexKey = pageIndexKey(ref, note.pathname);
        const page = await get(indexKey) ?? {noteIds:[]};
        const noteIds = page.noteIds.filter(item => item !== ref.noteId);
        if(noteIds.length) await set(indexKey, {noteIds});
        else {
            await remove(indexKey);
            await updateSet(ref.siteKey, ref.setId, item => ({
                ...item,
                pathnames:item.pathnames.filter(pathname => pathname !== note.pathname),
                updatedAt:nowIso(),
            }));
        }
        await removeMany([noteKey(ref), assetKey(ref)]);
        return note;
    },
    async moveNote(value, targetSetId){
        const ref = await resolveRef(value);
        if(!ref) throw new Error('笔记不存在');
        if(ref.setId === targetSetId) return readNote(ref, true);
        const sets = await listSets(ref.siteKey);
        if(!sets.some(item => item.setId === targetSetId)) throw new Error('目标笔记集不存在');
        const note = await readNote(ref, true);
        if(!note) throw new Error('笔记不存在');
        const targetNotes = await this.getNotesForSet(ref.siteKey, targetSetId);
        const targetIds = new Set(targetNotes.map(item => item.noteid));
        const nextNoteId = targetIds.has(ref.noteId) ? nanoid(10) : ref.noteId;
        const moved = await writeNote({...note, setId:targetSetId, noteid:nextNoteId, noteId:nextNoteId});
        await this.deleteNote(ref);
        return moved;
    },
    async getNotesForSet(siteKey, setId, {includeRepresentation = false} = {}){
        const paths = await this.getPageList(siteKey, setId);
        const pages = await Promise.all(paths.map(pathname => readPageNotes({siteKey, setId}, pathname, includeRepresentation)));
        return pages.flat();
    },
    async getPageNotes(siteKey, pathname, setId, {includeRepresentation = true} = {}){
        siteKey = normalizeSiteKey(siteKey);
        await ensureSite(siteKey);
        return readPageNotes({siteKey, setId}, pathname, includeRepresentation);
    },
    async getAllNotes({scope = 'active', sites = null, setRefs = null, includeRepresentation = false} = {}){
        const siteKeys = sites ?? await this.getSiteList();
        const notes = [];
        for(const siteKey of siteKeys){
            const sets = await listSets(siteKey);
            const currentSetId = scope === 'active' && !setRefs ? await activeSetId(siteKey) : null;
            const selected = setRefs
                ? sets.filter(item => setRefs.some(ref => ref.siteKey === siteKey && ref.setId === item.setId))
                : scope === 'all' ? sets : [sets.find(item => item.setId === currentSetId)].filter(Boolean);
            for(const noteSet of selected){
                const setNotes = await this.getNotesForSet(siteKey, noteSet.setId, {includeRepresentation});
                notes.push(...setNotes.map(note => ({...note, setName:noteSet.name})));
            }
        }
        return notes;
    },
    async getCurPageNotes({includeRepresentation = true} = {}){
        const siteKey = currentSite();
        const setId = await activeSetId(siteKey);
        return readPageNotes({siteKey, setId}, currentPath(), includeRepresentation);
    },
    async getCurSiteNotes({includeRepresentation = false} = {}){
        const siteKey = currentSite();
        const setId = await activeSetId(siteKey);
        return this.getNotesForSet(siteKey, setId, {includeRepresentation});
    },
    async setDirty(value){
        const ref = await resolveRef(value);
        if(!ref) return undefined;
        const note = await readNote(ref, true);
        return note ? writeNote({...note, dirty:true}) : undefined;
    },
    async getStorageUsage(){
        const usedBytes = await getBytesInUse(null);
        const unlimited = isSafari;
        const quotaBytes = unlimited ? null : globalThis.chrome?.storage?.local?.QUOTA_BYTES ?? 10 * 1024 * 1024;
        return {usedBytes, quotaBytes, unlimited, ratio:unlimited ? null : quotaBytes ? usedBytes / quotaBytes : 0};
    },
    async getNoteSetUsage(siteKey, setId){
        const pathnames = await this.getPageList(siteKey, setId);
        const keys = [];
        for(const pathname of pathnames){
            const ref = {siteKey, setId};
            const index = await get(pageIndexKey(ref, pathname)) ?? {noteIds:[]};
            keys.push(pageIndexKey(ref, pathname));
            index.noteIds.forEach(noteId => keys.push(noteKey({...ref, noteId}), assetKey({...ref, noteId})));
        }
        return getBytesInUse(keys);
    },
    async exportData(){
        await migrateLegacyStorage();
        return getAll();
    },
    importData(data){
        const validated = validateBackup(data);
        return replaceAll(validated);
    },
    snapshotRaw(){
        return getAll();
    },
    replaceRaw(data){
        return replaceAll(data);
    },
    writeImportedNote(note){
        return writeNote(note);
    },
};

// Kept as an alias while callers migrate to the canonical name.
NotesStorage.renameNoteSet = NotesStorage.updateNoteSetName.bind(NotesStorage);

export {NotesStorage};
