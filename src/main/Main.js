import React, {useEffect, useMemo, useState} from 'react';
import {
  ArrowLeft,
  ArrowSquareOut,
  Check,
  Database,
  FileText,
  Funnel,
  GlobeSimple,
  ListBullets,
  MagnifyingGlass,
  NoteBlank,
  Palette,
  PencilSimple,
  Plus,
  Stack,
  Star,
  Tag,
  Trash,
  Warning,
  Robot,
  X,
} from '@phosphor-icons/react';
import './main.scss';
import appIcon from '../static/images/icon-128.png';
import DomSnapshotFrame from './DomSnapshotFrame';
import DataManagementDialog from './DataManagementDialog';
import AgentDialog from './AgentDialog';
import RichTextEditor, {CommentContent} from '../components/RichTextEditor';
import {commentToPlainText, sanitizeCommentHtml} from '../domain/richText';
import {isValidDomSnapshot} from '../domain/domSnapshot';
import {BackupModule, NoteRepository, NoteSetStore} from '../utils';
import {ChromeMessage, contentClient} from '../chrome';
import {agentBridge} from '../platform/capabilities';
import {installMagneticControls} from '../ui/magneticControls';

const COLORS = {
  default: {label: '珊瑚', value: '#ff7c70', soft: 'rgba(255, 124, 112, .14)'},
  blue: {label: '长春花蓝', value: '#6f7dff', soft: 'rgba(111, 125, 255, .14)'},
  yellow: {label: '暖黄', value: '#f4d83d', soft: 'rgba(244, 216, 61, .16)'},
  green: {label: '新绿', value: '#65d866', soft: 'rgba(101, 216, 102, .14)'},
};

const DEFAULT_SET_ID = 'default';
const LIBRARY_MAGNETIC_SELECTOR = [
  '.library-shell button:not(.note-row):not(.site-nav *)',
  '.library-shell .sidebar-utility',
].join(',');

function noteIdentity(note) {
  const ref = note?.ref ?? note;
  return ref ? `${ref.siteKey ?? note.hostname}\u0000${ref.setId ?? DEFAULT_SET_ID}\u0000${ref.noteId ?? note.noteid}` : '';
}

function plainText(value = '') {
  return commentToPlainText(value);
}

function noteTitle(note) {
  const explicit = note.title?.trim();
  if (explicit) return explicit;
  const comment = plainText(note.comment);
  if (comment) return comment.slice(0, 52);
  if (note.text?.trim()) return note.text.trim().slice(0, 52);
  const lastPath = note.pathname?.split('/').filter(Boolean).at(-1);
  return lastPath ? decodeURIComponent(lastPath).replaceAll('-', ' ') : '未命名笔记';
}

function noteExcerpt(note) {
  const comment = plainText(note.comment);
  if (comment && comment !== noteTitle(note)) return comment;
  if (note.text?.trim()) return note.text.trim();
  if (note.anchor?.text?.trim()) return note.anchor.text.trim();
  return note.type === 'element' ? '保存的网页元素' : '保存的文本片段';
}

function isUnmounted(note) {
  return note?.mountState === 'missing' || note?.mountState === 'ambiguous';
}

function mountReasonText(note) {
  const reasons = {
    'text-not-found': '找不到与保存内容一致的文本',
    'text-context-mismatch': '找到相同文本，但前后文与保存时不一致',
    'text-multiple-matches': '页面中存在多处相同文本，无法确定挂载位置',
    'content-mismatch': '候选元素的内容与保存时差异过大',
    'semantic-mismatch': '候选元素的链接、图片或无障碍语义与保存时不一致',
    'context-mismatch': '候选元素的周边内容与保存时不一致',
    'no-confident-match': '没有找到足够可信的匹配元素',
    'multiple-similar-matches': '存在多个相似候选，无法确定挂载位置',
    'different-page': '页面路径已改变',
    'unsupported-anchor': '锚点版本不受支持',
    'invalid-anchor': '锚点数据不完整或已损坏',
  };
  return reasons[note?.mountReason] ?? '挂载状态未知';
}

function pageTitle(pathname = '/') {
  if (pathname === '/') return '首页';
  const segment = pathname.split('/').filter(Boolean).at(-1) ?? pathname;
  try {
    return decodeURIComponent(segment).replaceAll('-', ' ');
  } catch (_error) {
    return segment.replaceAll('-', ' ');
  }
}

function formatTime(note) {
  const value = note.updatedAt ?? note.createdAt;
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const today = new Date();
  if (date.toDateString() === today.toDateString()) {
    return date.toLocaleTimeString('zh-CN', {hour: '2-digit', minute: '2-digit'});
  }
  return date.toLocaleDateString('zh-CN', {month: 'numeric', day: 'numeric'});
}

function initialRoute() {
  const match = window.location.hash.match(/^#\/notes\/([^/]+)\/(.*)$/);
  if (!match) return {};
  const [encodedPath, query = ''] = match[2].split('?');
  const params = new URLSearchParams(query);
  return {
    hostname: decodeURIComponent(match[1]),
    pathname: `/${encodedPath.replaceAll('-LN-', '/')}`.replace('//', '/'),
    mountFilter: params.get('mount') === 'unmounted' ? 'unmounted' : 'all',
  };
}

async function openOriginal(note) {
  const url = note.url ?? `https://${note.hostname}${note.pathname}`;
  if (globalThis.chrome?.runtime?.sendMessage) {
    const response = await contentClient.sendMessage(new ChromeMessage('open-note', {
      url,
      noteid: note.noteid,
      setId: note.setId ?? note.ref?.setId ?? DEFAULT_SET_ID,
      hostname: note.hostname,
      pathname: note.pathname,
    }));
    if(!response?.ok && globalThis.chrome?.tabs?.create) chrome.tabs.create({url});
  }
  else window.open(url, '_blank', 'noopener,noreferrer');
}

function NoteDetail({note, onChange, onDelete, onCloseMobile}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({title: '', comment: '', tags: [], style: 'default'});

  useEffect(() => {
    if (!note) return;
    setDraft({
      title: note.title ?? '',
      comment: note.comment ?? '',
      tags: Array.isArray(note.tags) ? note.tags : [],
      style: note.style ?? 'default',
    });
    setEditing(false);
  }, [noteIdentity(note)]);

  if (!note) {
    return <section className="note-detail note-detail-empty">
      <NoteBlank size={36} weight="duotone" />
      <h2>选择一条笔记</h2>
      <p>查看来源片段、编辑内容与标签。</p>
    </section>;
  }

  const color = COLORS[note.style] ?? COLORS.default;
  const hasDomSnapshot = note.type === 'element' && isValidDomSnapshot(note.domSnapshot);
  const save = async () => {
    const nextTags = draft.tags.map(tagValue => tagValue.trim()).filter(Boolean).slice(0, 8);
    await onChange(note, {
      title: draft.title.trim(),
      comment: sanitizeCommentHtml(draft.comment),
      tags: [...new Set(nextTags)],
      style: draft.style,
    });
    setEditing(false);
  };

  return <section className="note-detail" aria-label="笔记详情">
    <header className="detail-breadcrumb">
      <button type="button" className="icon-button mobile-back" aria-label="返回笔记列表" onClick={onCloseMobile}>
        <ArrowLeft size={19} />
      </button>
      <span>{note.hostname}</span><span className="breadcrumb-separator">›</span><span>{pageTitle(note.pathname)}</span>
      <button type="button" className="icon-button detail-open-icon" aria-label="在原页面定位笔记" onClick={() => openOriginal(note)}>
        <ArrowSquareOut size={19} />
      </button>
    </header>

    <div className="detail-scroll">
      <div className="detail-heading-row">
        <div>
          <div className="note-kind"><span className="color-dot" style={{background: color.value}} />{note.type === 'element' ? '元素笔记' : '文本笔记'}</div>
          {editing
            ? <input className="title-editor" aria-label="笔记标题" value={draft.title} placeholder={noteTitle(note)} onChange={event => setDraft(current => ({...current, title: event.target.value}))} />
            : <h1>{noteTitle(note)}</h1>}
        </div>
        <div className="detail-actions">
          <button type="button" className="glass-button accent-button" onClick={() => editing ? save() : setEditing(true)}>
            {editing ? <Check size={17} weight="bold" /> : <PencilSimple size={17} />}<span>{editing ? '完成' : '编辑'}</span>
          </button>
          <button type="button" className="glass-button" onClick={() => openOriginal(note)}><ArrowSquareOut size={17} /><span>定位到原页面</span></button>
          <button
            type="button"
            className={`icon-button${note.favorite ? ' icon-button-active' : ''}`}
            aria-label={note.favorite ? '取消收藏' : '收藏'}
            onClick={() => onChange(note, {favorite: !note.favorite})}
          >
            <Star size={19} weight={note.favorite ? 'fill' : 'regular'} />
          </button>
        </div>
      </div>

      {isUnmounted(note) && <div className="mount-warning-banner" role="status">
        <Warning size={17} weight="fill" aria-hidden="true" />
        <span>未能挂载：{mountReasonText(note)}</span>
      </div>}

      {editing ? <RichTextEditor
        className="note-comment-editor"
        value={draft.comment}
        onChange={comment => setDraft(current => ({...current, comment}))}
        onSave={save}
        placeholder="写下你的理解、线索或下一步……"
      /> : commentToPlainText(note.comment)
        ? <CommentContent html={note.comment} className="note-comment" />
        : <p className="note-comment">这条笔记还没有补充内容。</p>}

      <div className="tag-row" aria-label="笔记标签">
        {(editing ? draft.tags : note.tags ?? []).map((tagValue, index) => <span className="tag-chip" key={`${tagValue}-${index}`}>
          {tagValue}
          {editing && <button type="button" aria-label={`移除标签 ${tagValue}`} onClick={() => setDraft(current => ({...current, tags: current.tags.filter((_, tagIndex) => tagIndex !== index)}))}><X size={12} /></button>}
        </span>)}
        {editing && <input
          className="tag-input"
          aria-label="添加标签"
          placeholder="添加标签"
          onKeyDown={event => {
            if (event.key !== 'Enter' || !event.currentTarget.value.trim()) return;
            event.preventDefault();
            const value = event.currentTarget.value.trim();
            setDraft(current => ({...current, tags: [...new Set([...current.tags, value])]}));
            event.currentTarget.value = '';
          }}
        />}
      </div>

      {editing && <div className="detail-color-picker" aria-label="标记颜色">
        <span>颜色</span>
        {Object.entries(COLORS).map(([name, colorItem]) => <button
          type="button"
          aria-label={colorItem.label}
          aria-pressed={draft.style === name}
          key={name}
          style={{'--swatch': colorItem.value}}
          onClick={() => setDraft(current => ({...current, style: name}))}
        />)}
      </div>}

      <hr />
      <section className="source-section">
        <h2>来源片段</h2>
        <blockquote style={{'--note-soft': color.soft, '--note-color': color.value}}>{noteExcerpt(note)}</blockquote>
      </section>

      {(hasDomSnapshot || note.pic) && <section className="source-section page-preview-section">
        <div className="section-heading"><h2>页面预览</h2><button type="button" onClick={() => openOriginal(note)}>定位到笔记 <ArrowSquareOut size={15} /></button></div>
        <div className="page-preview">
          {hasDomSnapshot ? <DomSnapshotFrame snapshot={note.domSnapshot} /> : <img className="element-note-pic" data-screenshot-fallback="true" src={note.pic} alt="保存的网页元素" />}
          <div className="page-preview-copy"><strong>{pageTitle(note.pathname)}</strong><span>{note.hostname}{note.pathname}</span></div>
        </div>
      </section>}

      <footer className="detail-meta">
        <span>创建于 {note.createdAt ? new Date(note.createdAt).toLocaleString('zh-CN') : '旧版笔记'}</span>
        <span>更新于 {note.updatedAt ? new Date(note.updatedAt).toLocaleString('zh-CN') : '—'}</span>
        <button type="button" className="danger-button" onClick={() => onDelete(note)}><Trash size={16} />删除笔记</button>
      </footer>
    </div>
  </section>;
}

function Main() {
  const route = useMemo(initialRoute, []);
  const [notes, setNotes] = useState([]);
  const [catalog, setCatalog] = useState([]);
  const [selectedNoteKey, setSelectedNoteKey] = useState(null);
  const [selectedNote, setSelectedNote] = useState(null);
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState('all');
  const [noteSetScope, setNoteSetScope] = useState('active');
  const [site, setSite] = useState(route.hostname ?? 'all');
  const [setFilter, setSetFilter] = useState('all');
  const [type, setType] = useState('all');
  const [tag, setTag] = useState('all');
  const [style, setStyle] = useState('all');
  const [mountFilter, setMountFilter] = useState(route.mountFilter ?? 'all');
  const [notice, setNotice] = useState('');
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const [dataDialogOpen, setDataDialogOpen] = useState(false);
  const [agentDialogOpen, setAgentDialogOpen] = useState(() => agentBridge && window.location.hash.startsWith('#/agent'));
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(100);
  const [dataVersion, setDataVersion] = useState(0);

  useEffect(() => installMagneticControls({
    root:document,
    selector:LIBRARY_MAGNETIC_SELECTOR,
  }), []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      NoteRepository.query({scope: noteSetScope, includeRepresentation: false}),
      BackupModule.catalog(),
    ]).then(([result, nextCatalog]) => {
      if (cancelled) return;
      setNotes(result);
      setCatalog(nextCatalog);
      const routed = result.find(note => note.hostname === route.hostname
        && note.pathname === route.pathname
        && (route.mountFilter !== 'unmounted' || isUnmounted(note)));
      setSelectedNoteKey(current => current && result.some(note => noteIdentity(note) === current)
        ? current
        : noteIdentity(routed ?? result[0]) || null);
    }).catch(error => setNotice(error.message));
    return () => { cancelled = true; };
  }, [dataVersion, noteSetScope]);

  useEffect(() => {
    const unsubscribers = catalog.map(item => NoteSetStore.subscribeActive(item.siteKey, () => {
      setDataVersion(version => version + 1);
    }));
    return () => unsubscribers.forEach(unsubscribe => unsubscribe?.());
  }, [catalog.map(item => item.siteKey).join('|')]);

  const sites = useMemo(() => [...new Set([...catalog.map(item => item.siteKey), ...notes.map(note => note.hostname)])], [catalog, notes]);
  const tags = useMemo(() => [...new Set(notes.flatMap(note => Array.isArray(note.tags) ? note.tags : []))].sort(), [notes]);
  const siteCounts = useMemo(() => Object.fromEntries(sites.map(hostname => [hostname, notes.filter(note => note.hostname === hostname).length])), [sites, notes]);
  const availableSets = useMemo(() => (site === 'all'
    ? catalog.flatMap(item => item.noteSets.map(noteSet => ({...noteSet, siteKey: item.siteKey})))
    : catalog.find(item => item.siteKey === site)?.noteSets ?? []).filter(noteSet => noteSetScope === 'all' || noteSet.active), [catalog, site, noteSetScope]);
  const selectedSiteCatalog = catalog.find(item => item.siteKey === site);
  const activeSet = selectedSiteCatalog?.noteSets.find(item => item.active);

  const filtered = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    return notes.filter(note => {
      if (scope === 'favorites' && !note.favorite) return false;
      if (site !== 'all' && note.hostname !== site) return false;
      if (setFilter !== 'all') {
        const filterValue = site === 'all' ? `${note.hostname}\u0000${note.setId}` : note.setId;
        if (filterValue !== setFilter) return false;
      }
      if (type !== 'all' && note.type !== type) return false;
      if (style !== 'all' && (note.style ?? 'default') !== style) return false;
      if (mountFilter === 'unmounted' && !isUnmounted(note)) return false;
      if (tag !== 'all' && !(note.tags ?? []).includes(tag)) return false;
      if (!normalizedQuery) return true;
      return [noteTitle(note), noteExcerpt(note), note.hostname, note.pathname, note.setName, ...(note.tags ?? [])]
        .join(' ').toLocaleLowerCase().includes(normalizedQuery);
    }).sort((left, right) => {
      const leftTime = new Date(left.updatedAt ?? left.createdAt ?? 0).getTime();
      const rightTime = new Date(right.updatedAt ?? right.createdAt ?? 0).getTime();
      return rightTime - leftTime;
    });
  }, [notes, query, scope, site, setFilter, type, style, tag, mountFilter]);

  useEffect(() => {
    if (selectedNoteKey && filtered.some(note => noteIdentity(note) === selectedNoteKey)) return;
    setSelectedNoteKey(noteIdentity(filtered[0]) || null);
  }, [filtered, selectedNoteKey]);

  useEffect(() => {
    setVisibleLimit(100);
  }, [query, scope, noteSetScope, site, setFilter, type, style, tag, mountFilter]);

  useEffect(() => {
    const summary = notes.find(note => noteIdentity(note) === selectedNoteKey);
    if (!summary) {
      setSelectedNote(null);
      return;
    }
    let cancelled = false;
    NoteRepository.find(summary.ref ?? summary).then(fullNote => {
      if (!cancelled) setSelectedNote(fullNote ? {...fullNote, setName: summary.setName} : null);
    }).catch(error => setNotice(error.message));
    return () => { cancelled = true; };
  }, [notes, selectedNoteKey]);

  const grouped = useMemo(() => {
    const result = new Map();
    filtered.slice(0, visibleLimit).forEach(note => {
      const key = `${note.hostname}\u0000${note.setId}\u0000${note.pathname}`;
      if (!result.has(key)) result.set(key, {hostname: note.hostname, pathname: note.pathname, setId: note.setId, setName: note.setName, notes: []});
      result.get(key).notes.push(note);
    });
    return [...result.values()];
  }, [filtered, visibleLimit]);

  const updateNote = async (note, patch) => {
    const ref = note.ref ?? note;
    await NoteRepository.update(ref, patch);
    const [summary, full] = await Promise.all([
      NoteRepository.findSummary(ref),
      NoteRepository.find(ref),
    ]);
    if (summary) setNotes(current => current.map(item => noteIdentity(item) === noteIdentity(summary) ? {...summary, setName: item.setName} : item));
    if (full) setSelectedNote({...full, setName: note.setName});
  };
  const deleteNote = async note => {
    if (!window.confirm(`删除“${noteTitle(note)}”？此操作无法撤销。`)) return;
    await NoteRepository.remove(note.ref ?? note);
    setNotes(current => current.filter(item => noteIdentity(item) !== noteIdentity(note)));
    setMobileDetailOpen(false);
  };
  const clearFilters = () => {
    setQuery(''); setSite('all'); setSetFilter('all'); setType('all'); setTag('all'); setStyle('all'); setScope('all'); setMountFilter('all');
  };

  const createSet = async () => {
    if (site === 'all') return;
    const name = window.prompt('新笔记集名称');
    if (!name) return;
    try {
      await NoteSetStore.create(site, name);
      setSetFilter('all');
      setDataVersion(version => version + 1);
    } catch (error) { setNotice(error.message); }
  };
  const renameSet = async () => {
    if (!activeSet) return;
    const name = window.prompt('重命名笔记集', activeSet.name);
    if (!name || name.trim() === activeSet.name) return;
    try {
      await NoteSetStore.rename(site, activeSet.setId, name);
      setDataVersion(version => version + 1);
    } catch (error) { setNotice(error.message); }
  };
  const removeSet = async () => {
    if (!activeSet || activeSet.isDefault) return;
    const count = activeSet.noteCount ?? 0;
    const message = count
      ? `“${activeSet.name}”包含 ${count} 条笔记。确定后将全部移动到默认笔记集，再删除该集。`
      : `删除空笔记集“${activeSet.name}”？`;
    if (!window.confirm(message)) return;
    try {
      await NoteSetStore.remove(site, activeSet.setId, count ? {moveToSetId: DEFAULT_SET_ID} : {permanent: true});
      setSetFilter('all');
      setDataVersion(version => version + 1);
    } catch (error) { setNotice(error.message); }
  };

  return <div className="library-shell">
    <aside className="library-sidebar">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true"><img src={appIcon} alt="" /></span>
        <span className="brand-copy"><strong>LiberNote</strong><small>本地网页笔记</small></span>
      </div>
      <nav aria-label="笔记范围">
        <button type="button" aria-current={scope === 'all'} onClick={() => setScope('all')}><NoteBlank size={19} weight={scope === 'all' ? 'fill' : 'regular'} /><span>所有笔记</span><small>{notes.length}</small></button>
        <button type="button" aria-current={scope === 'favorites'} onClick={() => setScope('favorites')}><Star size={19} weight={scope === 'favorites' ? 'fill' : 'regular'} /><span>收藏</span><small>{notes.filter(note => note.favorite).length}</small></button>
      </nav>
      <div className="sidebar-label"><span>网站</span></div>
      <nav className="site-nav" aria-label="网站">
        {sites.map(hostname => <button type="button" aria-current={site === hostname} key={hostname} onClick={() => setSite(hostname)}>
          <span className="favicon" style={{backgroundImage: `url(https://${hostname}/favicon.ico)`}}><GlobeSimple size={15} /></span>
          <span className="site-copy"><span>{hostname}</span><em>{catalog.find(item => item.siteKey === hostname)?.noteSets.find(noteSet => noteSet.active)?.name ?? '默认'}</em></span><small>{siteCounts[hostname]}</small>
        </button>)}
      </nav>
      <div className="sidebar-footer">
        {agentBridge && <button type="button" className="sidebar-utility" onClick={() => setAgentDialogOpen(true)}><Robot size={18} />Agent 工作台</button>}
        <button type="button" className="sidebar-utility" onClick={() => setDataDialogOpen(true)}><Database size={18} />导入、导出与存储</button>
        {notice && <p role="status">{notice}</p>}
      </div>
    </aside>

    <main className="library-main">
      <header className="command-bar">
        <label className="search-field"><MagnifyingGlass size={20} /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索全部笔记" aria-label="搜索全部笔记" />{query && <button type="button" aria-label="清空搜索" onClick={() => setQuery('')}><X size={15} /></button>}</label>
        <button type="button" className="mobile-filter-toggle" aria-label="筛选与网站管理" aria-expanded={mobileFiltersOpen} onClick={() => setMobileFiltersOpen(open => !open)}><Funnel size={20} /></button>
      </header>
      <div className={`filter-bar${mobileFiltersOpen ? ' filter-bar-open' : ''}`} aria-label="筛选笔记">
        <label><Stack size={17} /><select aria-label="笔记集范围" value={noteSetScope} onChange={event => {setNoteSetScope(event.target.value); setSetFilter('all');}}><option value="active">活动笔记集</option><option value="all">全部笔记集</option></select></label>
        <label><GlobeSimple size={17} /><select aria-label="筛选网站" value={site} onChange={event => {setSite(event.target.value); setSetFilter('all');}}><option value="all">网站</option>{sites.map(hostname => <option key={hostname} value={hostname}>{hostname}</option>)}</select></label>
        <label><Stack size={17} /><select aria-label="筛选笔记集" value={setFilter} onChange={event => setSetFilter(event.target.value)}><option value="all">笔记集</option>{availableSets.map(noteSet => <option key={`${noteSet.siteKey ?? site}:${noteSet.setId}`} value={site === 'all' ? `${noteSet.siteKey}\u0000${noteSet.setId}` : noteSet.setId}>{site === 'all' ? `${noteSet.siteKey} · ` : ''}{noteSet.name}</option>)}</select></label>
        <label><FileText size={17} /><select aria-label="筛选类型" value={type} onChange={event => setType(event.target.value)}><option value="all">类型</option><option value="element">元素笔记</option><option value="range">文本笔记</option></select></label>
        <label><Tag size={17} /><select aria-label="筛选标签" value={tag} onChange={event => setTag(event.target.value)}><option value="all">标签</option>{tags.map(tagValue => <option value={tagValue} key={tagValue}>{tagValue}</option>)}</select></label>
        <label><Palette size={17} /><select aria-label="筛选颜色" value={style} onChange={event => setStyle(event.target.value)}><option value="all">颜色</option>{Object.entries(COLORS).map(([name, color]) => <option value={name} key={name}>{color.label}</option>)}</select></label>
        <label><Warning size={17} /><select aria-label="筛选挂载状态" value={mountFilter} onChange={event => setMountFilter(event.target.value)}><option value="all">状态</option><option value="unmounted">未挂载</option></select></label>
        <button type="button" className="clear-filter" onClick={clearFilters}>清除筛选</button>
        {selectedSiteCatalog && <div className="set-manager" aria-label="当前网站笔记集管理">
          <select aria-label="切换活动笔记集" value={activeSet?.setId ?? DEFAULT_SET_ID} onChange={async event => {await NoteSetStore.setActive(site, event.target.value); setDataVersion(version => version + 1);}}>{selectedSiteCatalog.noteSets.map(noteSet => <option value={noteSet.setId} key={noteSet.setId}>{noteSet.name} · {noteSet.noteCount} 条</option>)}</select>
          <button type="button" aria-label="新建笔记集" onClick={createSet}><Plus size={16} /></button>
          <button type="button" onClick={renameSet}>重命名</button>
          {!activeSet?.isDefault && <button type="button" onClick={removeSet}>删除</button>}
        </div>}
        <span className="result-count">{filtered.length} 条</span>
      </div>

      <div className="workspace">
        <section className="note-list-pane" aria-label="笔记列表">
          <div className="list-heading"><h1>{scope === 'favorites' ? '收藏' : noteSetScope === 'active' ? '活动笔记集' : '全部笔记集'}</h1><span>{filtered.length} 条笔记</span></div>
          {grouped.length ? <>{grouped.map(group => <section className="page-group" key={`${group.hostname}:${group.setId}:${group.pathname}`}>
            <header><div><strong>{pageTitle(group.pathname)}</strong><span>{group.hostname}{group.pathname}{noteSetScope === 'all' ? ` · ${group.setName}` : ''}</span></div><small>{group.notes.length} 条{group.notes.some(isUnmounted) ? ` · ${group.notes.filter(isUnmounted).length} 未挂载` : ''}</small></header>
            {group.notes.map(note => {
              const color = COLORS[note.style] ?? COLORS.default;
              return <button
                type="button"
                className="note-row"
                aria-current={selectedNoteKey === noteIdentity(note)}
                key={noteIdentity(note)}
                onClick={() => {setSelectedNoteKey(noteIdentity(note)); setMobileDetailOpen(true);}}
              >
                <span className="note-row-mark">
                  <span className="color-dot" style={{background: color.value}} />
                  {isUnmounted(note) && <Warning size={16} weight="fill" className="mount-warning" aria-label="未能挂载" />}
                </span>
                <span className="note-row-copy"><strong>{noteTitle(note)}</strong><small>{noteExcerpt(note)}</small></span>
                <span className="note-row-meta"><small>{noteSetScope === 'all' ? note.setName : note.type === 'element' ? '元素笔记' : '文本笔记'}</small><time>{formatTime(note)}</time></span>
              </button>;
            })}
          </section>)}{visibleLimit < filtered.length && <button type="button" className="load-more" onClick={() => setVisibleLimit(limit => limit + 100)}>再显示 100 条</button>}</> : <div className="empty-results"><MagnifyingGlass size={32} weight="duotone" /><h2>{mountFilter === 'unmounted' ? '没有未挂载的笔记' : '没有匹配的笔记'}</h2><p>{mountFilter === 'unmounted' ? '当前筛选条件下没有状态为未挂载的笔记。' : '换一个关键词或清除筛选条件。'}</p><button type="button" onClick={clearFilters}>清除筛选</button></div>}
        </section>
        <div className={mobileDetailOpen ? 'detail-pane mobile-detail-open' : 'detail-pane'}>
          <NoteDetail note={selectedNote} onChange={updateNote} onDelete={deleteNote} onCloseMobile={() => setMobileDetailOpen(false)} />
        </div>
      </div>
    </main>

    <nav className="mobile-bottom-nav" aria-label="移动端导航">
      <button type="button" aria-current={scope === 'all'} onClick={() => {setScope('all'); setMobileDetailOpen(false);}}><ListBullets size={21} /><span>笔记</span></button>
      <button type="button" aria-current={scope === 'favorites'} onClick={() => {setScope('favorites'); setMobileDetailOpen(false);}}><Star size={21} weight={scope === 'favorites' ? 'fill' : 'regular'} /><span>收藏</span></button>
      <button type="button" aria-current={site !== 'all'} onClick={() => {setSite(site === 'all' ? sites[0] ?? 'all' : 'all'); setMobileDetailOpen(false);}}><GlobeSimple size={21} /><span>网站</span></button>
      <button type="button" onClick={() => setDataDialogOpen(true)}><Database size={21} /><span>数据</span></button>
    </nav>
    <DataManagementDialog open={dataDialogOpen} currentSite={site} onClose={() => setDataDialogOpen(false)} onImported={() => setDataVersion(version => version + 1)} />
    {agentBridge && <AgentDialog open={agentDialogOpen} onClose={() => setAgentDialogOpen(false)} onChanged={() => setDataVersion(version => version + 1)} />}
  </div>;
}

export default Main;
