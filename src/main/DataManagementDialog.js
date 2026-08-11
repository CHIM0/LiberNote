import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Check, DownloadSimple, UploadSimple, X} from '@phosphor-icons/react';
import {BackupModule, NoteSetStore, NotesStorage} from '../utils';
import './data-management.scss';

const refKey = ref => `${ref.siteKey}\u0000${ref.setId ?? ref.sourceSetId}`;
const DEFAULT_SET_ID = 'default';
const formatBytes = bytes => bytes == null ? '' : bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;

function triggerDownload({blob, filename}) {
    const url = URL.createObjectURL(blob);
    if(globalThis.chrome?.downloads?.download){
        chrome.downloads.download({url, filename}, () => URL.revokeObjectURL(url));
        return;
    }
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
}

function SetTree({sites, selected, onToggle, onToggleSite, source = false}) {
    return <div className="data-set-tree">
        {sites.map(site => {
            const refs = site.noteSets.map(noteSet => source
                ? {siteKey:site.siteKey, sourceSetId:noteSet.sourceSetId}
                : {siteKey:site.siteKey, setId:noteSet.setId});
            const selectedCount = refs.filter(ref => selected.has(refKey(ref))).length;
            return <fieldset key={site.siteKey}>
            <legend><label><input type="checkbox" checked={selectedCount === refs.length && refs.length > 0} ref={input => { if(input) input.indeterminate = selectedCount > 0 && selectedCount < refs.length; }} onChange={event => onToggleSite(refs, event.target.checked)} /><span>{site.siteKey}</span><small>{site.noteCount ?? site.noteSets.reduce((sum, item) => sum + item.noteCount, 0)} 条{site.estimatedBytes != null ? ` · ${formatBytes(site.estimatedBytes)}` : ''}</small></label></legend>
            {site.noteSets.map(noteSet => {
                const ref = source
                    ? {siteKey:site.siteKey, sourceSetId:noteSet.sourceSetId}
                    : {siteKey:site.siteKey, setId:noteSet.setId};
                return <label key={refKey(ref)}>
                    <input type="checkbox" checked={selected.has(refKey(ref))} onChange={() => onToggle(ref)} />
                    <span>{noteSet.name}{(noteSet.sourceWasDefault || noteSet.isDefault) && noteSet.name !== '默认' ? ' · 默认' : ''}</span>
                    <small>{noteSet.noteCount} 条{noteSet.estimatedBytes != null ? ` · ${formatBytes(noteSet.estimatedBytes)}` : ''}</small>
                </label>;
            })}
        </fieldset>;})}
    </div>;
}

function DataManagementDialog({open, onClose, onImported, currentSite = null}) {
    const [catalog, setCatalog] = useState([]);
    const [usage, setUsage] = useState(null);
    const [exportSelection, setExportSelection] = useState(new Set());
    const [inspection, setInspection] = useState(null);
    const [importSelection, setImportSelection] = useState(new Set());
    const [plan, setPlan] = useState(null);
    const [importResult, setImportResult] = useState(null);
    const [exportSearch, setExportSearch] = useState('');
    const [notice, setNotice] = useState('');
    const [busy, setBusy] = useState(false);
    const returnFocusRef = useRef(null);

    const importSelectionKey = useMemo(() => [...importSelection].sort().join('|'), [importSelection]);

    useEffect(() => {
        if(!open) return;
        let cancelled = false;
        Promise.all([BackupModule.catalog({includeEstimates:true}), NotesStorage.getStorageUsage()]).then(([nextCatalog, nextUsage]) => {
            if(cancelled) return;
            setCatalog(nextCatalog);
            setUsage(nextUsage);
            setExportSelection(new Set(nextCatalog.flatMap(site => site.noteSets.map(noteSet => refKey({siteKey:site.siteKey, setId:noteSet.setId})))));
        }).catch(error => setNotice(error.message));
        return () => { cancelled = true; };
    }, [open]);

    useEffect(() => {
        if(!open) return undefined;
        returnFocusRef.current = document.activeElement;
        const onKeyDown = event => {
            if(event.key === 'Escape') onClose();
        };
        document.addEventListener('keydown', onKeyDown);
        return () => {
            document.removeEventListener('keydown', onKeyDown);
            returnFocusRef.current?.focus?.();
        };
    }, [open]);

    useEffect(() => {
        if(!inspection) return;
        const selectedRefs = inspection.sites.flatMap(site => site.noteSets
            .filter(noteSet => importSelection.has(refKey({siteKey:site.siteKey, sourceSetId:noteSet.sourceSetId})))
            .map(noteSet => ({siteKey:site.siteKey, sourceSetId:noteSet.sourceSetId})));
        BackupModule.prepareImport(inspection, selectedRefs).then(setPlan).catch(error => setNotice(error.message));
    }, [inspection, importSelectionKey]);

    if(!open) return null;

    const toggle = (setter, ref) => setter(current => {
        const next = new Set(current);
        const key = refKey(ref);
        if(next.has(key)) next.delete(key);
        else next.add(key);
        return next;
    });
    const toggleSite = (setter, refs, checked) => setter(current => {
        const next = new Set(current);
        refs.forEach(ref => checked ? next.add(refKey(ref)) : next.delete(refKey(ref)));
        return next;
    });
    const visibleCatalog = catalog.map(siteItem => ({
        ...siteItem,
        noteSets:siteItem.noteSets.filter(noteSet => `${siteItem.siteKey} ${noteSet.name}`.toLocaleLowerCase().includes(exportSearch.trim().toLocaleLowerCase())),
    })).filter(siteItem => siteItem.noteSets.length);
    const allExportKeys = new Set(catalog.flatMap(siteItem => siteItem.noteSets.map(noteSet => refKey({siteKey:siteItem.siteKey, setId:noteSet.setId}))));
    const activeExportKeys = new Set(catalog.flatMap(siteItem => siteItem.noteSets.filter(noteSet => noteSet.active).map(noteSet => refKey({siteKey:siteItem.siteKey, setId:noteSet.setId}))));
    const currentSiteExportKeys = new Set(catalog.find(siteItem => siteItem.siteKey === currentSite)?.noteSets.map(noteSet => refKey({siteKey:currentSite, setId:noteSet.setId})) ?? []);
    const selectedSetRefs = catalog.flatMap(site => site.noteSets
        .filter(noteSet => exportSelection.has(refKey({siteKey:site.siteKey, setId:noteSet.setId})))
        .map(noteSet => ({siteKey:site.siteKey, setId:noteSet.setId})));
    const doExport = async format => {
        setBusy(true); setNotice('');
        try{
            triggerDownload(await BackupModule.createExport({setRefs:selectedSetRefs}, {format}));
            setNotice(`已导出 ${selectedSetRefs.length} 个笔记集`);
        }catch(error){ setNotice(`导出失败：${error.message}`); }
        finally{ setBusy(false); }
    };
    const readImport = async event => {
        const file = event.target.files?.[0];
        if(!file) return;
        setBusy(true); setNotice('');
        try{
            const next = await BackupModule.inspect(file);
            setInspection(next);
            setImportSelection(new Set(next.sites.flatMap(site => site.noteSets.map(noteSet => refKey({siteKey:site.siteKey, sourceSetId:noteSet.sourceSetId})))));
            setNotice(`已读取 ${next.sites.length} 个网站，请选择导入范围和目标`);
        }catch(error){ setNotice(`读取失败：${error.message}`); }
        finally{ setBusy(false); event.target.value = ''; }
    };
    const updateMapping = (index, patch) => setPlan(current => ({
        ...current,
        mappings:current.mappings.map((mapping, mappingIndex) => mappingIndex === index ? {...mapping, ...patch} : mapping),
    }));
    const applyImport = async () => {
        if(!plan?.mappings.length) return;
        setBusy(true); setNotice('');
        try{
            const result = await BackupModule.applyImport(plan);
            setImportResult(result);
            setNotice(`导入完成：新增 ${result.added} 条，更新 ${result.updated} 条，跳过 ${result.skipped} 条`);
            setCatalog(await BackupModule.catalog({includeEstimates:true}));
            onImported?.(result);
        }catch(error){ setNotice(`导入失败：${error.message}`); }
        finally{ setBusy(false); }
    };

    return <div className="data-dialog-backdrop" role="presentation" onMouseDown={event => { if(event.target === event.currentTarget) onClose(); }}>
        <section className="data-dialog" role="dialog" aria-modal="true" aria-labelledby="data-dialog-title">
            <header><div><h2 id="data-dialog-title">数据管理</h2><p>{usage ? `已使用 ${(usage.usedBytes / 1024 / 1024).toFixed(2)} MB / ${(usage.quotaBytes / 1024 / 1024).toFixed(0)} MB` : '正在读取存储用量…'}</p></div><button type="button" aria-label="关闭数据管理" autoFocus onClick={onClose}><X size={19} /></button></header>
            {usage?.ratio >= .8 && <div className="data-warning">存储用量已超过 80%，建议导出备份并清理不需要的预览资源。</div>}
            <div className="data-dialog-columns">
                <section><h3>导出</h3><p>选择网站和笔记集。默认使用体积更小的 .libernote 格式。</p>
                    <input className="data-search" type="search" value={exportSearch} onChange={event => setExportSearch(event.target.value)} placeholder="搜索网站或笔记集" aria-label="搜索导出范围" />
                    <div className="data-selection-actions"><button type="button" onClick={() => setExportSelection(allExportKeys)}>全选</button><button type="button" onClick={() => setExportSelection(new Set())}>全不选</button><button type="button" onClick={() => setExportSelection(activeExportKeys)}>仅活动笔记集</button>{currentSite && currentSite !== 'all' && <button type="button" onClick={() => setExportSelection(currentSiteExportKeys)}>仅当前网站</button>}</div>
                    <SetTree sites={visibleCatalog} selected={exportSelection} onToggle={ref => toggle(setExportSelection, ref)} onToggleSite={(refs, checked) => toggleSite(setExportSelection, refs, checked)} />
                    <div className="data-primary-actions"><button type="button" disabled={busy || !selectedSetRefs.length} onClick={() => doExport('compressed')}><DownloadSimple size={17} />导出 .libernote</button><button type="button" disabled={busy || !selectedSetRefs.length} onClick={() => doExport('json')}>可读 JSON</button></div>
                </section>
                <section><h3>导入</h3><p>先读取和选择范围，再为每个来源笔记集指定合并、覆盖或新建。</p>
                    <label className="data-file-button" tabIndex="0" onKeyDown={event => {if(event.key === 'Enter' || event.key === ' '){event.preventDefault(); event.currentTarget.querySelector('input').click();}}}><UploadSimple size={17} />选择备份<input type="file" accept=".libernote,.json,application/json,application/gzip" onChange={readImport} /></label>
                    {inspection && <><SetTree sites={inspection.sites} selected={importSelection} source onToggle={ref => toggle(setImportSelection, ref)} onToggleSite={(refs, checked) => toggleSite(setImportSelection, refs, checked)} />
                        <div className="site-import-strategies">{inspection.sites.map(sourceSite => <label key={sourceSite.siteKey}>{sourceSite.siteKey}<select defaultValue="" aria-label={`${sourceSite.siteKey} 快速导入策略`} onChange={event => {
                            const mode = event.target.value;
                            if(!mode) return;
                            const localSets = catalog.find(item => item.siteKey === sourceSite.siteKey)?.noteSets ?? [];
                            setPlan(current => ({...current, mappings:current.mappings.map(mapping => mapping.siteKey === sourceSite.siteKey ? {...mapping, mode, targetSetId:mode === 'new' ? null : localSets[0]?.setId ?? DEFAULT_SET_ID} : mapping)}));
                        }}><option value="">网站快速操作</option><option value="merge">全部合并</option><option value="replace">全部覆盖</option><option value="new">全部新建</option></select></label>)}</div>
                        <div className="import-mappings">{plan?.mappings.map((mapping, index) => {
                            const localSets = catalog.find(site => site.siteKey === mapping.siteKey)?.noteSets ?? [];
                            return <div className="import-mapping" key={`${mapping.siteKey}:${mapping.sourceSetId}`}><strong>{mapping.siteKey}</strong><span>{inspection.envelope.sites.find(site => site.siteKey === mapping.siteKey)?.noteSets.find(noteSet => noteSet.sourceSetId === mapping.sourceSetId)?.name}</span>
                                <select aria-label="导入方式" value={mapping.mode} onChange={event => updateMapping(index, {mode:event.target.value, targetSetId:event.target.value === 'new' ? null : localSets[0]?.setId ?? 'default'})}><option value="merge">合并</option><option value="replace">覆盖</option><option value="new">新建笔记集</option></select>
                                {mapping.mode === 'new'
                                    ? <input aria-label="新笔记集名称" value={mapping.newName ?? ''} onChange={event => updateMapping(index, {newName:event.target.value})} />
                                    : <select aria-label="目标笔记集" value={mapping.targetSetId ?? ''} onChange={event => updateMapping(index, {targetSetId:event.target.value})}>{localSets.length ? localSets.map(noteSet => <option value={noteSet.setId} key={noteSet.setId}>{noteSet.name}</option>) : <option value="default">默认</option>}</select>}
                            </div>;
                        })}</div>
                        <button className="data-import-apply" type="button" disabled={busy || !plan?.mappings.length} onClick={applyImport}><Check size={17} />执行导入</button>
                        {importResult?.createdSets?.length > 0 && <div className="import-created-sets"><strong>切换到新笔记集</strong>{importResult.createdSets.map(noteSet => <button type="button" key={`${noteSet.siteKey}:${noteSet.setId}`} onClick={async () => {await NoteSetStore.setActive(noteSet.siteKey, noteSet.setId); setNotice(`已将 ${noteSet.siteKey} 切换到“${noteSet.name}”`); onImported?.(importResult);}}>{noteSet.siteKey} · {noteSet.name}</button>)}</div>}
                    </>}
                </section>
            </div>
            {notice && <p className="data-dialog-notice" role="status">{notice}</p>}
        </section>
    </div>;
}

export default DataManagementDialog;
