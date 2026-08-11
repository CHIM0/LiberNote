import {NotesStorage} from './NotesStorage';
import {validateBackup} from './backup';
import {DEFAULT_SET_ID, DEFAULT_SET_NAME, normalizeSiteKey, splitRepresentation} from './schema';

const BACKUP_FORMAT = 'libernote';
const BACKUP_VERSION = 2;
const MAX_IMPORT_BYTES = 25 * 1024 * 1024;

function appVersion() {
    return globalThis.chrome?.runtime?.getManifest?.().version ?? '0.1.0';
}

function byteLength(value) {
    return new TextEncoder().encode(value).byteLength;
}

function isGzip(bytes) {
    return bytes[0] === 0x1f && bytes[1] === 0x8b;
}

async function compressText(text) {
    if(typeof CompressionStream !== 'function' || typeof Blob.prototype.stream !== 'function') return null;
    const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function decompressBytes(bytes) {
    if(typeof DecompressionStream !== 'function' || typeof Blob.prototype.stream !== 'function') throw new Error('当前浏览器无法解压 .libernote 文件');
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    const output = new Uint8Array(await new Response(stream).arrayBuffer());
    if(output.byteLength > MAX_IMPORT_BYTES) throw new Error('解压后的备份超过 25 MB 限制');
    return new TextDecoder().decode(output);
}

function validateEnvelope(value) {
    if(!value || value.format !== BACKUP_FORMAT || value.version !== BACKUP_VERSION || !Array.isArray(value.sites)){
        throw new Error('不是受支持的 LiberNote 备份');
    }
    for(const site of value.sites){
        if(typeof site.siteKey !== 'string' || !Array.isArray(site.noteSets)) throw new Error('备份中的网站格式错误');
        for(const noteSet of site.noteSets){
            if(typeof noteSet.sourceSetId !== 'string' || typeof noteSet.name !== 'string' || !Array.isArray(noteSet.notes) || !Array.isArray(noteSet.assets)){
                throw new Error(`网站 ${site.siteKey} 的笔记集格式错误`);
            }
            for(const note of noteSet.notes){
                if(!note || typeof note.noteid !== 'string' || !['element','range'].includes(note.type)){
                    throw new Error(`笔记集 ${noteSet.name} 中存在格式错误的笔记`);
                }
            }
        }
    }
    return value;
}

function legacyEnvelope(data) {
    const validated = validateBackup(data);
    const sites = (validated.hostnamelist ?? []).map(siteKey => {
        const notes = [];
        const assets = [];
        for(const pathname of validated[siteKey]?.pathnamelist ?? []){
            for(const noteId of validated[siteKey + pathname]?.notelist ?? []){
                const note = validated[noteId];
                const {summary, representation} = splitRepresentation(note);
                notes.push({...summary, noteid:noteId, noteId});
                if(Object.keys(representation).length) assets.push({noteId, ...representation});
            }
        }
        return {
            siteKey:normalizeSiteKey(siteKey),
            noteSets:[{
                sourceSetId:DEFAULT_SET_ID,
                name:DEFAULT_SET_NAME,
                sourceWasDefault:true,
                notes,
                assets,
            }],
        };
    });
    return {
        format:BACKUP_FORMAT,
        version:BACKUP_VERSION,
        exportedAt:new Date().toISOString(),
        appVersion:'legacy',
        sites,
        warnings:['旧版备份已转换为每个网站的默认笔记集'],
    };
}

async function parseInput(input) {
    if(input && typeof input === 'object' && typeof input.arrayBuffer !== 'function'){
        return input.format === BACKUP_FORMAT ? validateEnvelope(input) : legacyEnvelope(input);
    }
    const bytes = new Uint8Array(await input.arrayBuffer());
    if(bytes.byteLength > MAX_IMPORT_BYTES) throw new Error('备份文件超过 25 MB 限制');
    const text = isGzip(bytes) ? await decompressBytes(bytes) : new TextDecoder().decode(bytes);
    let parsed;
    try{
        parsed = JSON.parse(text);
    }catch(_error){
        throw new Error('备份不是有效的 JSON 或 .libernote 文件');
    }
    return parsed.format === BACKUP_FORMAT ? validateEnvelope(parsed) : legacyEnvelope(parsed);
}

async function uniqueImportedName(siteKey, requested) {
    const sets = await NotesStorage.listNoteSets(siteKey);
    const names = new Set(sets.map(item => item.name.toLocaleLowerCase()));
    if(!names.has(requested.toLocaleLowerCase())) return requested;
    let suffix = 2;
    while(names.has(`${requested}（导入 ${suffix}）`.toLocaleLowerCase())) suffix += 1;
    return `${requested}（导入 ${suffix}）`;
}

function newerThan(incoming, existing) {
    const incomingTime = Date.parse(incoming.updatedAt ?? '');
    const existingTime = Date.parse(existing.updatedAt ?? '');
    return Number.isFinite(incomingTime) && Number.isFinite(existingTime) && incomingTime > existingTime;
}

const BackupModule = {
    async catalog({includeEstimates = false} = {}){
        const sites = [];
        for(const siteKey of await NotesStorage.getSiteList()){
            const active = await NotesStorage.getActiveNoteSet(siteKey);
            const noteSets = [];
            for(const noteSet of await NotesStorage.listNoteSets(siteKey)){
                const notes = await NotesStorage.getNotesForSet(siteKey, noteSet.setId);
                const estimatedBytes = includeEstimates ? await NotesStorage.getNoteSetUsage(siteKey, noteSet.setId) : null;
                noteSets.push({...noteSet, noteCount:notes.length, estimatedBytes, active:noteSet.setId === active?.setId});
            }
            sites.push({siteKey, noteSets, noteCount:noteSets.reduce((sum, item) => sum + item.noteCount, 0), estimatedBytes:includeEstimates ? noteSets.reduce((sum, item) => sum + item.estimatedBytes, 0) : null});
        }
        return sites;
    },
    async createEnvelope({setRefs = null} = {}){
        const catalog = await this.catalog();
        const sites = [];
        for(const site of catalog){
            const selectedSets = site.noteSets.filter(noteSet => !setRefs || setRefs.some(ref => ref.siteKey === site.siteKey && ref.setId === noteSet.setId));
            if(!selectedSets.length) continue;
            const noteSets = [];
            for(const noteSet of selectedSets){
                const fullNotes = await NotesStorage.getNotesForSet(site.siteKey, noteSet.setId, {includeRepresentation:true});
                const notes = [];
                const assets = [];
                for(const note of fullNotes){
                    const {summary, representation} = splitRepresentation(note);
                    delete summary.ref;
                    delete summary.setName;
                    notes.push(summary);
                    if(Object.keys(representation).length) assets.push({noteId:note.noteid, ...representation});
                }
                noteSets.push({
                    sourceSetId:noteSet.setId,
                    name:noteSet.name,
                    sourceWasDefault:noteSet.isDefault,
                    notes,
                    assets,
                });
            }
            sites.push({siteKey:site.siteKey, noteSets});
        }
        if(!sites.length) throw new Error('请至少选择一个笔记集');
        return {format:BACKUP_FORMAT, version:BACKUP_VERSION, exportedAt:new Date().toISOString(), appVersion:appVersion(), sites};
    },
    async createExport(selection = {}, {format = 'compressed'} = {}){
        const envelope = await this.createEnvelope(selection);
        const json = JSON.stringify(envelope);
        const stamp = new Date().toISOString().replaceAll(':', '-');
        if(format === 'compressed'){
            const compressed = await compressText(json);
            if(compressed){
                return {
                    blob:new Blob([compressed], {type:'application/x-libernote'}),
                    filename:`LiberNote_${stamp}.libernote`,
                    envelope,
                };
            }
        }
        return {
            blob:new Blob([format === 'json' ? JSON.stringify(envelope, null, 2) : json], {type:'application/json'}),
            filename:`LiberNote_${stamp}.json`,
            envelope,
        };
    },
    async inspect(input){
        const envelope = await parseInput(input);
        return {
            envelope,
            sites:envelope.sites.map(site => ({
                siteKey:site.siteKey,
                noteSets:site.noteSets.map(noteSet => ({
                    sourceSetId:noteSet.sourceSetId,
                    name:noteSet.name,
                    sourceWasDefault:Boolean(noteSet.sourceWasDefault),
                    noteCount:noteSet.notes.length,
                    estimatedBytes:byteLength(JSON.stringify(noteSet)),
                })),
            })),
            warnings:envelope.warnings ?? [],
        };
    },
    async prepareImport(input, selectedRefs = null){
        const inspection = input?.envelope ? input : await this.inspect(input);
        const mappings = [];
        for(const site of inspection.envelope.sites){
            const existing = await NotesStorage.listNoteSets(site.siteKey);
            for(const source of site.noteSets){
                if(selectedRefs && !selectedRefs.some(ref => ref.siteKey === site.siteKey && ref.sourceSetId === source.sourceSetId)) continue;
                const sameName = existing.find(item => item.name.toLocaleLowerCase() === source.name.toLocaleLowerCase());
                const target = source.sourceWasDefault
                    ? existing.find(item => item.isDefault) ?? {setId:DEFAULT_SET_ID}
                    : sameName;
                mappings.push({
                    siteKey:site.siteKey,
                    sourceSetId:source.sourceSetId,
                    mode:target ? 'merge' : 'new',
                    targetSetId:target?.setId ?? null,
                    newName:target ? null : await uniqueImportedName(site.siteKey, source.name),
                });
            }
        }
        return {
            envelope:inspection.envelope,
            mappings,
            warnings:inspection.warnings,
            additions:mappings.filter(item => item.mode === 'new').length,
            replacements:0,
            conflicts:0,
            estimatedBytes:byteLength(JSON.stringify(inspection.envelope)),
        };
    },
    async applyImport(plan){
        const usage = await NotesStorage.getStorageUsage();
        if(usage.quotaBytes && usage.usedBytes + plan.estimatedBytes > usage.quotaBytes){
            throw new Error('导入内容可能超过浏览器存储配额，请减少导入范围或先清理数据');
        }
        const before = await NotesStorage.snapshotRaw();
        const result = {added:0, updated:0, skipped:0, createdSets:[], replacedSets:0};
        try{
            for(const mapping of plan.mappings){
                const site = plan.envelope.sites.find(item => item.siteKey === mapping.siteKey);
                const source = site?.noteSets.find(item => item.sourceSetId === mapping.sourceSetId);
                if(!source) continue;
                await NotesStorage.getActiveNoteSet(mapping.siteKey);
                let targetSetId = mapping.targetSetId;
                if(mapping.mode === 'new'){
                    const name = await uniqueImportedName(mapping.siteKey, mapping.newName || source.name);
                    const created = await NotesStorage.createNoteSet(mapping.siteKey, name, {activate:false});
                    targetSetId = created.setId;
                    result.createdSets.push({siteKey:mapping.siteKey, setId:created.setId, name:created.name});
                }else if(mapping.mode === 'replace'){
                    await NotesStorage.clearNoteSet(mapping.siteKey, targetSetId);
                    result.replacedSets += 1;
                }
                const existing = new Map((await NotesStorage.getNotesForSet(mapping.siteKey, targetSetId)).map(note => [note.noteid, note]));
                const assets = new Map(source.assets.map(asset => [asset.noteId, asset]));
                for(const incoming of source.notes){
                    const current = existing.get(incoming.noteid);
                    if(current && mapping.mode === 'merge' && !newerThan(incoming, current)){
                        result.skipped += 1;
                        continue;
                    }
                    const asset = assets.get(incoming.noteid) ?? {};
                    await NotesStorage.writeImportedNote({
                        ...incoming,
                        ...asset,
                        siteKey:mapping.siteKey,
                        hostname:mapping.siteKey,
                        setId:targetSetId,
                        noteId:incoming.noteid,
                    });
                    if(current) result.updated += 1;
                    else result.added += 1;
                }
            }
            return result;
        }catch(error){
            try{
                await NotesStorage.replaceRaw(before);
            }catch(rollbackError){
                throw new Error(`${error.message}；回滚失败：${rollbackError.message}`);
            }
            throw error;
        }
    },
};

export {BACKUP_FORMAT, BACKUP_VERSION, MAX_IMPORT_BYTES, BackupModule};
