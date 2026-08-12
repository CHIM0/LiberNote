import {nanoid} from 'nanoid';
import {AgentStore} from '../storage/AgentStore';
import {BackupModule} from '../storage/BackupModule';
import {NotesStorage} from '../storage/NotesStorage';
import {markdownToSafeHtml} from '../domain/agentMarkdown';
import {commentToPlainText} from '../domain/richText';
import {normalizeSiteKey, noteRef} from '../storage/schema';

const ALLOWED_STYLES = new Set(['default', 'blue', 'yellow', 'green']);
const CAPTURE_MODES = new Set(['review', 'auto_citations']);
const TARGET_SET_STRATEGIES = new Set(['active', 'task']);
const MUTABLE_FIELDS = new Set(['title', 'commentMarkdown', 'tags', 'style', 'favorite']);
const RPC_METHODS = new Set([
    'get_library_overview', 'search_notes', 'get_note', 'get_page_context', 'open_note',
    'propose_note_changes', 'preview_note_changes', 'apply_note_changes',
    'start_capture_session', 'draft_capture', 'review_capture_session', 'commit_capture_session',
    'get_capture_session', 'create_note', 'locate_citation_targets', 'capture_citations',
    'list_capture_inbox', 'retry_capture', 'discard_capture',
]);
const nowIso = () => new Date().toISOString();

function cleanTags(tags) {
    if(tags === undefined) return undefined;
    if(!Array.isArray(tags)) throw new Error('tags 必须是数组');
    return [...new Set(tags.map(value => String(value).trim().slice(0, 64)).filter(Boolean))].slice(0, 8);
}

function webUrl(value) {
    const url = new URL(value);
    if(!['http:', 'https:'].includes(url.protocol)) throw new Error('仅支持 HTTP(S) 网页');
    return url;
}

function cleanPatch(patch = {}) {
    const unknown = Object.keys(patch).filter(key => !MUTABLE_FIELDS.has(key));
    if(unknown.length) throw new Error(`不允许修改字段：${unknown.join(', ')}`);
    const result = {};
    if(patch.title !== undefined) result.title = String(patch.title).trim().slice(0, 200);
    if(patch.commentMarkdown !== undefined) result.comment = markdownToSafeHtml(patch.commentMarkdown);
    if(patch.tags !== undefined) result.tags = cleanTags(patch.tags);
    if(patch.style !== undefined){
        if(!ALLOWED_STYLES.has(patch.style)) throw new Error('未知笔记颜色');
        result.style = patch.style;
    }
    if(patch.favorite !== undefined) result.favorite = Boolean(patch.favorite);
    return result;
}

function sourceAllowed(url, allowedSources) {
    const target = webUrl(url);
    return allowedSources.some(source => {
        try {
            const allowed = new URL(source.includes('://') ? source : `https://${source}`);
            const allowedPath = allowed.pathname.replace(/\/$/, '');
            return target.hostname === allowed.hostname && (!allowedPath || target.pathname === allowedPath || target.pathname.startsWith(`${allowedPath}/`));
        } catch (_error) {
            return target.hostname === String(source).toLocaleLowerCase();
        }
    });
}

function noteSearchText(note) {
    return [note.title, commentToPlainText(note.comment), note.text, note.anchor?.text, note.hostname, note.pathname, note.setName, ...(note.tags ?? [])]
        .filter(Boolean).join(' ').toLocaleLowerCase();
}

function publicNote(note, includeRepresentation = false) {
    const result = {...note, ref:note.ref ?? noteRef(note)};
    if(!includeRepresentation){
        delete result.pic;
        delete result.domSnapshot;
    }
    return result;
}

function compactNote(note) {
    const result = publicNote(note);
    result.sourceText = note.text ?? note.anchor?.text ?? '';
    result.commentText = commentToPlainText(note.comment);
    delete result.anchor;
    delete result.rangeAnchor;
    return result;
}

function cleanCitationTarget(target = {}) {
    const type = ['auto', 'text', 'element'].includes(target.type) ? target.type : 'auto';
    const quote = String(target.quote ?? '').replace(/\s+/g, ' ').trim().slice(0, 20000);
    const contextBefore = String(target.contextBefore ?? '').slice(-200);
    const contextAfter = String(target.contextAfter ?? '').slice(0, 200);
    const rawHint = target.elementHint;
    let elementHint;
    if(rawHint && typeof rawHint === 'object' && !Array.isArray(rawHint)){
        const attributes = Object.fromEntries(Object.entries(rawHint.attributes ?? {})
            .slice(0, 8).map(([key, value]) => [String(key).slice(0, 64), String(value).slice(0, 300)]));
        elementHint = {
            selector:String(rawHint.selector ?? '').trim().slice(0, 1000),
            tagName:String(rawHint.tagName ?? '').trim().toLocaleLowerCase().slice(0, 32),
            text:String(rawHint.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 500),
            attributes,
        };
        if(!elementHint.selector && !elementHint.tagName && !elementHint.text && !Object.keys(attributes).length) elementHint = undefined;
    }
    if(type !== 'element' && !quote) throw new Error('文本引用必须包含精确原文');
    if(type === 'element' && !elementHint) throw new Error('元素引用必须包含定位线索');
    return {type, quote, contextBefore, contextAfter, ...(elementHint ? {elementHint} : {})};
}

function captureSummary(session, drafts) {
    return {
        session,
        counts:{
            total:drafts.length,
            committed:drafts.filter(item => item.status === 'committed').length,
            pendingAnchor:drafts.filter(item => item.status === 'pending_anchor').length,
            pending:drafts.filter(item => !['committed', 'pending_anchor', 'discarded'].includes(item.status)).length,
        },
        drafts,
    };
}

class AgentService {
    constructor({openNote, captureDraft, locateDraft, openReview} = {}) {
        this.handlers = {openNote, captureDraft, locateDraft, openReview};
    }

    async get_library_overview() {
        const [sites, usage] = await Promise.all([BackupModule.catalog(), NotesStorage.getStorageUsage()]);
        const notes = await NotesStorage.getAllNotes({scope:'all'});
        return {sites, tags:[...new Set(notes.flatMap(note => note.tags ?? []))].sort(), usage};
    }

    async search_notes({query = '', filters = {}, cursor = 0, limit = 50} = {}) {
        limit = Math.max(1, Math.min(Number(limit) || 50, 100));
        cursor = Math.max(0, Number(cursor) || 0);
        const needle = String(query).trim().toLocaleLowerCase();
        const notes = (await NotesStorage.getAllNotes({scope:'all'})).filter(note => {
            if(needle && !noteSearchText(note).includes(needle)) return false;
            if(filters.siteKey && note.siteKey !== normalizeSiteKey(filters.siteKey)) return false;
            if(filters.setId && note.setId !== filters.setId) return false;
            if(filters.type && note.type !== filters.type) return false;
            if(filters.style && note.style !== filters.style) return false;
            if(filters.favorite !== undefined && Boolean(note.favorite) !== Boolean(filters.favorite)) return false;
            if(filters.mountState && note.mountState !== filters.mountState) return false;
            if(filters.tags?.length && !filters.tags.every(tag => (note.tags ?? []).includes(tag))) return false;
            if(filters.updatedAfter && Date.parse(note.updatedAt ?? note.createdAt ?? '') < Date.parse(filters.updatedAfter)) return false;
            return true;
        }).sort((left, right) => Date.parse(right.updatedAt ?? right.createdAt ?? 0) - Date.parse(left.updatedAt ?? left.createdAt ?? 0));
        return {items:notes.slice(cursor, cursor + limit).map(compactNote), nextCursor:cursor + limit < notes.length ? cursor + limit : null, total:notes.length};
    }

    async get_note({ref, includeRepresentation = false}) {
        const note = await NotesStorage.getNote(ref, {includeRepresentation:Boolean(includeRepresentation)});
        if(!note) throw new Error('笔记不存在');
        return publicNote(note, includeRepresentation);
    }

    async get_page_context({url, setId} = {}) {
        const target = webUrl(url);
        const sets = await NotesStorage.listNoteSets(target.hostname);
        const selected = setId ? sets.filter(item => item.setId === setId) : sets;
        const pages = await Promise.all(selected.map(item => NotesStorage.getPageNotes(target.hostname, target.pathname, item.setId, {includeRepresentation:false})));
        return {url:target.href, items:pages.flat().map(compactNote)};
    }

    async open_note({ref}) {
        const note = await NotesStorage.getNote(ref, {includeRepresentation:false});
        if(!note) throw new Error('笔记不存在');
        const targetUrl = webUrl(note.url ?? `https://${note.hostname}${note.pathname}`).href;
        if(!this.handlers.openNote) throw new Error('当前上下文无法打开浏览器标签页');
        await this.handlers.openNote({...note, url:targetUrl});
        return {ok:true, ref:noteRef(note)};
    }

    async propose_note_changes({operations, requestId} = {}) {
        return AgentStore.once(requestId, async() => {
            if(!Array.isArray(operations) || !operations.length) throw new Error('至少需要一项变更');
            const previews = [];
            for(const operation of operations){
                if(operation.type === 'update_note'){
                    const before = await NotesStorage.getNote(operation.ref, {includeRepresentation:false});
                    if(!before) throw new Error('变更引用的笔记不存在');
                    const patch = cleanPatch(operation.patch);
                    previews.push({type:operation.type, ref:noteRef(before), before:publicNote(before), after:{...publicNote(before), ...patch}, patch});
                }else if(operation.type === 'create_note_set'){
                    const siteKey = normalizeSiteKey(operation.siteKey);
                    const name = String(operation.name ?? '').trim();
                    if(!siteKey || !name) throw new Error('创建笔记集需要 siteKey 和 name');
                    previews.push({type:operation.type, siteKey, name});
                }else if(operation.type === 'move_note'){
                    const before = await NotesStorage.getNote(operation.ref, {includeRepresentation:false});
                    const sets = before ? await NotesStorage.listNoteSets(before.siteKey) : [];
                    if(!before || !sets.some(item => item.setId === operation.targetSetId)) throw new Error('移动笔记的来源或目标无效');
                    previews.push({type:operation.type, ref:noteRef(before), targetSetId:operation.targetSetId, before:publicNote(before)});
                }else throw new Error(`不支持的变更类型：${operation.type}`);
            }
            const timestamp = nowIso();
            const changeSet = {changeSetId:nanoid(12), status:'pending', previews, createdAt:timestamp, updatedAt:timestamp};
            await AgentStore.putChangeSet(changeSet.changeSetId, changeSet);
            return changeSet;
        });
    }

    async preview_note_changes({changeSetId}) {
        const value = await AgentStore.getChangeSet(changeSetId);
        if(!value) throw new Error('变更集不存在');
        return value;
    }

    async apply_note_changes({changeSetId, requestId} = {}) {
        return AgentStore.once(requestId, async() => {
            const changeSet = await AgentStore.getChangeSet(changeSetId);
            if(!changeSet) throw new Error('变更集不存在');
            if(changeSet.status === 'applied') return changeSet;
            if(!['approved', 'applying'].includes(changeSet.status)) throw new Error('变更集尚未在 LiberNote 中批准');
            const appliedIndexes = new Set(changeSet.appliedIndexes ?? []);
            for(let index = 0; index < changeSet.previews.length; index++){
                if(appliedIndexes.has(index)) continue;
                const preview = changeSet.previews[index];
                if(preview.type === 'update_note') await NotesStorage.changeNote(preview.ref, preview.patch);
                if(preview.type === 'create_note_set') await NotesStorage.createNoteSet(preview.siteKey, preview.name, {activate:false});
                if(preview.type === 'move_note') await NotesStorage.moveNote(preview.ref, preview.targetSetId);
                appliedIndexes.add(index);
                await AgentStore.putChangeSet(changeSetId, {...changeSet, status:'applying', appliedIndexes:[...appliedIndexes], updatedAt:nowIso()});
            }
            const applied = {...changeSet, status:'applied', appliedIndexes:[...appliedIndexes], appliedAt:nowIso(), updatedAt:nowIso()};
            await AgentStore.putChangeSet(changeSetId, applied);
            return applied;
        });
    }

    async start_capture_session({topic, allowedSources, maxNotes = 10, mode = 'review', targetSetStrategy = 'active', style = 'default', requestId} = {}) {
        return AgentStore.once(requestId, async() => {
            topic = String(topic ?? '').trim().slice(0, 200);
            if(!topic || !Array.isArray(allowedSources) || !allowedSources.length) throw new Error('需要主题和至少一个允许来源');
            if(!CAPTURE_MODES.has(mode)) throw new Error('未知采集模式');
            if(!TARGET_SET_STRATEGIES.has(targetSetStrategy)) throw new Error('未知笔记集策略');
            if(!ALLOWED_STYLES.has(style)) throw new Error('未知笔记颜色');
            maxNotes = Math.max(1, Math.min(Number(maxNotes) || 10, 100));
            const timestamp = nowIso();
            const session = {
                sessionId:nanoid(12), topic, allowedSources:[...new Set(allowedSources.map(String))], maxNotes,
                mode, targetSetStrategy, style, targetSets:{}, status:'active', authorization:'automatic',
                createdAt:timestamp, updatedAt:timestamp,
            };
            await AgentStore.putSession(session.sessionId, session);
            return session;
        });
    }

    async draft_capture({sessionId, url, quote, contextBefore = '', contextAfter = '', commentMarkdown = '', tags = [], requestId} = {}) {
        return AgentStore.once(requestId, async() => {
            const session = await AgentStore.getSession(sessionId);
            if(!session || !['active', 'approved'].includes(session.status)) throw new Error('采集任务当前不可写入');
            if(!sourceAllowed(url, session.allowedSources)) throw new Error('URL 不在采集任务的来源范围内');
            quote = String(quote ?? '').replace(/\s+/g, ' ').trim().slice(0, 20000);
            if(!quote) throw new Error('采集必须包含精确引用');
            const existing = (await AgentStore.listDrafts()).filter(item => item.sessionId === sessionId && item.status !== 'discarded');
            if(existing.length >= session.maxNotes) throw new Error('已达到本次采集数量上限');
            const timestamp = nowIso();
            const draft = {
                draftId:nanoid(12), sessionId, url:webUrl(url).href, quote,
                contextBefore:String(contextBefore).slice(-200), contextAfter:String(contextAfter).slice(0, 200),
                comment:markdownToSafeHtml(commentMarkdown), tags:cleanTags(tags), status:'ready',
                createdAt:timestamp, updatedAt:timestamp,
            };
            await AgentStore.putDraft(draft.draftId, draft);
            return draft;
        });
    }

    async review_capture_session({sessionId}) {
        const session = await AgentStore.getSession(sessionId);
        if(!session) throw new Error('采集会话不存在');
        await this.handlers.openReview?.(sessionId);
        return {session, drafts:(await AgentStore.listDrafts()).filter(item => item.sessionId === sessionId)};
    }

    async get_capture_session({sessionId}) {
        const session = await AgentStore.getSession(sessionId);
        if(!session) throw new Error('采集会话不存在');
        const drafts = (await AgentStore.listDrafts()).filter(item => item.sessionId === sessionId && item.status !== 'discarded');
        return captureSummary(session, drafts);
    }

    async ensureCaptureSet(session, url) {
        if(session.targetSetStrategy !== 'task') return null;
        const siteKey = normalizeSiteKey(webUrl(url).hostname);
        const current = session.targetSets?.[siteKey];
        if(current) return current;
        const created = await NotesStorage.createNoteSet(siteKey, `Agent · ${session.topic.slice(0, 48)}`, {activate:false});
        session.targetSets = {...session.targetSets, [siteKey]:created.setId};
        session.updatedAt = nowIso();
        await AgentStore.putSession(session.sessionId, session);
        return created.setId;
    }

    async create_note({url, target, title = '', commentMarkdown = '', tags = [], style = 'default', setId, requestId} = {}) {
        return AgentStore.once(requestId, async() => {
            if(!this.handlers.captureDraft) throw new Error('当前上下文无法锚定网页引用');
            if(!ALLOWED_STYLES.has(style)) throw new Error('未知笔记颜色');
            const cleanTarget = cleanCitationTarget(target);
            const timestamp = nowIso();
            const draft = {
                draftId:nanoid(12), sessionId:null, url:webUrl(url).href, target:cleanTarget,
                quote:cleanTarget.quote ?? '', contextBefore:cleanTarget.contextBefore ?? '', contextAfter:cleanTarget.contextAfter ?? '',
                title:String(title).trim().slice(0, 200), comment:markdownToSafeHtml(commentMarkdown),
                tags:cleanTags(tags), style, setId, status:'anchoring', createdAt:timestamp, updatedAt:timestamp,
                agentSource:{kind:'direct-create'},
            };
            await AgentStore.putDraft(draft.draftId, draft);
            try {
                const result = await this.handlers.captureDraft(draft);
                const committed = {
                    ...draft, status:'committed', targetType:result.targetType, noteRef:result.ref,
                    actualQuote:result.actualQuote, matchKind:result.matchKind, confidence:result.confidence,
                    failureReason:null, updatedAt:nowIso(),
                };
                await AgentStore.putDraft(draft.draftId, committed);
                return committed;
            } catch(error) {
                const pending = {...draft, status:'pending_anchor', failureReason:error.message, updatedAt:nowIso()};
                await AgentStore.putDraft(draft.draftId, pending);
                return pending;
            }
        });
    }

    async locate_citation_targets({citations} = {}) {
        if(!this.handlers.locateDraft) throw new Error('当前上下文无法预检网页引用');
        if(!Array.isArray(citations) || !citations.length) throw new Error('至少需要一条待预检引用');
        const results = [];
        for(const input of citations){
            const citationKey = String(input?.citationKey ?? '').trim().slice(0, 128);
            if(!citationKey) throw new Error('每条引用都需要稳定的 citationKey');
            const draft = {url:webUrl(input.url).href, target:cleanCitationTarget(input.target)};
            try {
                results.push({citationKey, url:draft.url, ...await this.handlers.locateDraft(draft)});
            } catch(error) {
                results.push({citationKey, url:draft.url, status:'missing', reason:error.message});
            }
        }
        return {results};
    }

    async capture_citations({sessionId, citations, requestId} = {}) {
        return AgentStore.once(requestId, async() => {
            const session = await AgentStore.getSession(sessionId);
            if(!session || !['active', 'approved'].includes(session.status)) throw new Error('采集任务当前不可写入');
            if(session.mode !== 'auto_citations') throw new Error('当前会话不允许自动引用写入');
            if(!this.handlers.captureDraft) throw new Error('当前上下文无法锚定网页引用');
            if(!Array.isArray(citations) || !citations.length) throw new Error('至少需要一条最终引用');
            const existing = (await AgentStore.listDrafts()).filter(item => item.sessionId === sessionId && item.status !== 'discarded');
            const byKey = new Map(existing.filter(item => item.citationKey).map(item => [item.citationKey, item]));
            const uniqueNewKeys = new Set(citations.map(item => String(item?.citationKey ?? '').trim()).filter(key => !byKey.has(key)));
            if(existing.length + uniqueNewKeys.size > session.maxNotes) throw new Error('已达到本次采集数量上限');
            const results = [];
            for(const input of citations){
                const citationKey = String(input?.citationKey ?? '').trim().slice(0, 128);
                if(!citationKey) throw new Error('每条引用都需要稳定的 citationKey');
                const previous = byKey.get(citationKey);
                if(previous){
                    results.push({...previous, status:previous.status === 'committed' ? 'duplicate' : previous.status});
                    continue;
                }
                const url = webUrl(input.url).href;
                if(!sourceAllowed(url, session.allowedSources)) throw new Error('URL 不在采集任务的来源范围内');
                const claim = String(input.claim ?? '').replace(/\s+/g, ' ').trim().slice(0, 1000);
                const impactMarkdown = String(input.impactMarkdown ?? '').trim().slice(0, 2000);
                if(!claim) throw new Error('每条引用都必须说明其支持的结论');
                if(!impactMarkdown) throw new Error('每条引用都必须说明证据如何影响结论');
                const target = cleanCitationTarget(input.target);
                const timestamp = nowIso();
                const setId = await this.ensureCaptureSet(session, url);
                const draft = {
                    draftId:nanoid(12), citationKey, sessionId, url, claim, impactMarkdown, target,
                    quote:target.quote ?? '', contextBefore:target.contextBefore ?? '', contextAfter:target.contextAfter ?? '',
                    comment:markdownToSafeHtml(`**对结论的影响：** ${impactMarkdown}`),
                    tags:cleanTags(['agent-citation', ...(input.tags ?? [])]), style:session.style ?? 'default', setId,
                    agentSource:{kind:'citation', sessionId, citationKey, topic:session.topic, claim, impact:impactMarkdown},
                    status:'anchoring', createdAt:timestamp, updatedAt:timestamp,
                };
                await AgentStore.putDraft(draft.draftId, draft);
                byKey.set(citationKey, draft);
                try {
                    const result = await this.handlers.captureDraft(draft);
                    const next = {
                        ...draft, status:'committed', targetType:result.targetType, noteRef:result.ref,
                        actualQuote:result.actualQuote, matchKind:result.matchKind, confidence:result.confidence,
                        failureReason:null, updatedAt:nowIso(),
                    };
                    await AgentStore.putDraft(draft.draftId, next);
                    byKey.set(citationKey, next);
                    results.push(next);
                } catch(error) {
                    const next = {...draft, status:'pending_anchor', failureReason:error.message, updatedAt:nowIso()};
                    await AgentStore.putDraft(draft.draftId, next);
                    byKey.set(citationKey, next);
                    results.push(next);
                }
            }
            const completed = {...session, status:'completed', completedAt:nowIso(), updatedAt:nowIso()};
            await AgentStore.putSession(sessionId, completed);
            return {sessionId, results};
        });
    }

    async commit_capture_session({sessionId, requestId} = {}) {
        return AgentStore.once(requestId, async() => {
            const session = await AgentStore.getSession(sessionId);
            if(!session || !['active', 'approved'].includes(session.status)) throw new Error('采集任务当前不可提交');
            if(!this.handlers.captureDraft) throw new Error('当前上下文无法锚定网页引用');
            const drafts = (await AgentStore.listDrafts()).filter(item => item.sessionId === sessionId && ['ready', 'approved'].includes(item.status));
            const results = [];
            for(const draft of drafts){
                try {
                    const result = await this.handlers.captureDraft(draft);
                    const next = {...draft, status:'committed', targetType:result.targetType, noteRef:result.ref, failureReason:null, updatedAt:nowIso()};
                    await AgentStore.putDraft(draft.draftId, next);
                    results.push(next);
                } catch(error) {
                    const next = {...draft, status:'pending_anchor', failureReason:error.message, updatedAt:nowIso()};
                    await AgentStore.putDraft(draft.draftId, next);
                    results.push(next);
                }
            }
            await AgentStore.putSession(sessionId, {...session, status:'completed', updatedAt:nowIso()});
            return {sessionId, results};
        });
    }

    async list_capture_inbox() {
        return {sessions:await AgentStore.listSessions(), drafts:(await AgentStore.listDrafts()).filter(item => item.status !== 'committed' && item.status !== 'discarded')};
    }

    async retry_capture({draftId}) {
        const draft = await AgentStore.getDraft(draftId);
        if(!draft || !['ready', 'approved', 'pending_anchor'].includes(draft.status)) throw new Error('草稿当前不可重试');
        if(!this.handlers.captureDraft) throw new Error('当前上下文无法锚定网页引用');
        try {
            const result = await this.handlers.captureDraft(draft);
            const next = {...draft, status:'committed', targetType:result.targetType, noteRef:result.ref, failureReason:null, updatedAt:nowIso()};
            await AgentStore.putDraft(draftId, next);
            return next;
        } catch(error) {
            const next = {...draft, status:'pending_anchor', failureReason:error.message, updatedAt:nowIso()};
            await AgentStore.putDraft(draftId, next);
            return next;
        }
    }

    async discard_capture({draftId}) {
        const draft = await AgentStore.getDraft(draftId);
        if(!draft) return {ok:true};
        await AgentStore.putDraft(draftId, {...draft, status:'discarded', updatedAt:nowIso()});
        return {ok:true};
    }

    async dispatch(method, params = {}) {
        if(!RPC_METHODS.has(method)) throw new Error(`未知 Agent 方法：${method}`);
        return this[method](params);
    }
}

export {AgentService, cleanPatch, sourceAllowed};
