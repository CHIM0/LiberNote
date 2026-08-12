import React, {useEffect, useState} from 'react';
import {Check, Plug, Robot, Trash, X} from '@phosphor-icons/react';
import {AgentStore} from '../storage/AgentStore';
import {ChromeMessage, contentClient} from '../chrome';
import './agent-dialog.scss';

const stamp = () => new Date().toISOString();
const bridgeLabels = {
    disabled:'已关闭', connecting:'正在连接', connected:'已连接', disconnected:'已断开', error:'连接失败',
};

async function backgroundAction(method, params = {}) {
    const response = await contentClient.sendMessage(new ChromeMessage('agent-action', {method, params}));
    if(!response?.ok) throw new Error(response?.error ?? 'Agent 操作失败');
    return response.result;
}

function referenceLabel(preview) {
    const ref = preview.ref;
    return ref ? `${ref.siteKey} / ${ref.setId} / ${ref.noteId}` : preview.siteKey;
}

function AgentDialog({open, onClose, onChanged}) {
    const [config, setConfig] = useState({enabled:false, port:32145, secret:''});
    const [bridgeStatus, setBridgeStatus] = useState({state:'disabled', reason:null});
    const [sessions, setSessions] = useState([]);
    const [drafts, setDrafts] = useState([]);
    const [changeSets, setChangeSets] = useState([]);
    const [notice, setNotice] = useState('');

    const reload = async() => {
        const [nextConfig, nextStatus, nextSessions, nextDrafts, nextChangeSets] = await Promise.all([
            AgentStore.getConfig(), AgentStore.getStatus(), AgentStore.listSessions(), AgentStore.listDrafts(), AgentStore.listChangeSets(),
        ]);
        setConfig(nextConfig); setBridgeStatus(nextStatus); setSessions(nextSessions); setDrafts(nextDrafts); setChangeSets(nextChangeSets);
    };

    useEffect(() => { if(open) reload().catch(error => setNotice(error.message)); }, [open]);
    useEffect(() => {
        if(!open || !globalThis.chrome?.storage?.onChanged) return undefined;
        const listener = changes => {
            if(Object.keys(changes).some(key => key.startsWith('ln:agent:'))) reload().catch(error => setNotice(error.message));
        };
        chrome.storage.onChanged.addListener(listener);
        return () => chrome.storage.onChanged.removeListener(listener);
    }, [open]);
    if(!open) return null;

    const saveConfig = async() => {
        const nextConfig = {...config, port:Number(config.port) || 32145, secret:config.secret.trim()};
        const nextStatus = {state:nextConfig.enabled ? 'connecting' : 'disabled', reason:null, updatedAt:stamp()};
        await AgentStore.setStatus(nextStatus);
        await AgentStore.setConfig(nextConfig);
        setBridgeStatus(nextStatus);
        setNotice(nextConfig.enabled ? '桥接配置已保存。' : '本地桥接已关闭。');
    };
    const updateSession = async(session, status) => {
        await AgentStore.putSession(session.sessionId, {...session, status, updatedAt:stamp()});
        await reload();
    };
    const updateDraft = async(draft, status) => {
        await AgentStore.putDraft(draft.draftId, {...draft, status, updatedAt:stamp()});
        await reload();
    };
    const approveChangeSet = async(changeSet) => {
        await AgentStore.putChangeSet(changeSet.changeSetId, {...changeSet, status:'approved', updatedAt:stamp()});
        await reload();
    };
    const applyChangeSet = async(changeSet) => {
        if(!window.confirm(`执行这组 ${changeSet.previews.length} 项 Agent 变更？`)) return;
        await backgroundAction('apply_note_changes', {changeSetId:changeSet.changeSetId, requestId:`ui:${changeSet.changeSetId}`});
        await reload(); onChanged?.();
    };
    const commitSession = async(session) => {
        await backgroundAction('commit_capture_session', {sessionId:session.sessionId, requestId:`ui:${session.sessionId}`});
        await reload(); onChanged?.();
    };
    const retry = async draft => {
        await backgroundAction('retry_capture', {draftId:draft.draftId});
        await reload(); onChanged?.();
    };

    const visibleDrafts = drafts.filter(item => item.status !== 'discarded');
    return <div className="agent-dialog-backdrop" role="presentation" onMouseDown={event => event.target === event.currentTarget && onClose()}>
        <section className="agent-dialog" role="dialog" aria-modal="true" aria-labelledby="agent-dialog-title">
            <header><div><h2 id="agent-dialog-title"><Robot size={23} /> Agent 工作台</h2><p>连接本地 MCP，查看新增笔记执行结果并审核既有笔记变更。</p></div><button type="button" aria-label="关闭 Agent 工作台" onClick={onClose}><X size={19} /></button></header>
            <div className="agent-dialog-body">
                <section className="agent-panel">
                    <h3><Plug size={18} /> 本地桥接</h3>
                    <div className={`agent-bridge-status is-${bridgeStatus.state}`} role="status"><span />{bridgeLabels[bridgeStatus.state] ?? bridgeStatus.state}{bridgeStatus.reason && <small>{bridgeStatus.reason}</small>}</div>
                    <label className="agent-toggle"><input type="checkbox" checked={config.enabled} onChange={event => setConfig(current => ({...current, enabled:event.target.checked}))} />启用 Agent 连接</label>
                    <div className="agent-config-row"><label>端口<input type="number" min="1024" max="65535" value={config.port} onChange={event => setConfig(current => ({...current, port:event.target.value}))} /></label><label>配对密钥<input type="password" value={config.secret} placeholder="与 sidecar 的 LIBERNOTE_PAIRING_SECRET 一致" onChange={event => setConfig(current => ({...current, secret:event.target.value}))} /></label><button type="button" onClick={() => saveConfig().catch(error => setNotice(error.message))}>保存连接</button></div>
                </section>

                <section className="agent-panel">
                    <h3>采集任务</h3>
                    {sessions.length ? sessions.sort((a,b) => b.createdAt.localeCompare(a.createdAt)).map(session => <article className="agent-card" key={session.sessionId}><div><strong>{session.topic}</strong><small>{session.allowedSources.join('、')} · 最多 {session.maxNotes} 条 · {session.status}</small>{session.authorization === 'automatic' && <small>新增笔记自动允许；此任务记录仅用于来源范围、数量限制和执行结果。</small>}</div><div>{session.status === 'pending' && <><button type="button" onClick={() => updateSession(session, 'approved')}>批准旧版任务</button><button type="button" onClick={() => updateSession(session, 'rejected')}>拒绝</button></>}{['active', 'approved'].includes(session.status) && session.mode !== 'auto_citations' && <button type="button" onClick={() => commitSession(session).catch(error => setNotice(error.message))}>立即提交就绪草稿</button>}</div></article>) : <p className="agent-empty">暂无采集会话。</p>}
                </section>

                <section className="agent-panel">
                    <h3>候选笔记与待锚定收件箱</h3>
                    {visibleDrafts.length ? visibleDrafts.sort((a,b) => b.createdAt.localeCompare(a.createdAt)).map(draft => <article className="agent-draft" key={draft.draftId}><div><strong>{draft.quote ? `“${draft.quote}”` : draft.target?.elementHint?.text || '元素引用'}</strong>{draft.claim && <span>{draft.claim}</span>}{draft.impactMarkdown && <small>对结论的影响：{draft.impactMarkdown}</small>}<a href={draft.url} target="_blank" rel="noreferrer">{draft.url}</a>{draft.noteRef && <small>{referenceLabel({ref:draft.noteRef})}</small>}{draft.failureReason && <small className="agent-error">{draft.failureReason}</small>}<small>{draft.targetType ?? draft.target?.type ?? 'text'} · {draft.status}</small></div><div>{draft.status === 'draft' && <button type="button" onClick={() => updateDraft(draft, 'approved')}><Check size={15} />批准旧版草稿</button>}{draft.status === 'pending_anchor' && <button type="button" onClick={() => retry(draft).catch(error => setNotice(error.message))}>重试锚定</button>}<button type="button" onClick={() => updateDraft(draft, 'discarded')}><Trash size={15} />丢弃</button></div></article>) : <p className="agent-empty">暂无候选笔记。</p>}
                </section>

                <section className="agent-panel">
                    <h3>变更审核</h3>
                    {changeSets.length ? changeSets.sort((a,b) => b.createdAt.localeCompare(a.createdAt)).map(changeSet => <article className="agent-change" key={changeSet.changeSetId}><header><strong>{changeSet.previews.length} 项变更</strong><small>{changeSet.status}</small></header>{changeSet.previews.map((preview, index) => <div className="agent-diff" key={`${preview.type}-${index}`}><code>{preview.type}</code><span>{referenceLabel(preview)}</span>{preview.patch && <pre>{JSON.stringify(preview.patch, null, 2)}</pre>}</div>)}<footer>{changeSet.status === 'pending' && <><button type="button" onClick={() => approveChangeSet(changeSet)}>批准变更集</button><button type="button" onClick={() => AgentStore.putChangeSet(changeSet.changeSetId, {...changeSet, status:'rejected', updatedAt:stamp()}).then(reload)}>拒绝</button></>}{changeSet.status === 'approved' && <button type="button" onClick={() => applyChangeSet(changeSet).catch(error => setNotice(error.message))}>执行变更</button>}</footer></article>) : <p className="agent-empty">暂无待审核变更。</p>}
                </section>
                {notice && <p className="agent-notice" role="status">{notice}</p>}
            </div>
        </section>
    </div>;
}

export default AgentDialog;
