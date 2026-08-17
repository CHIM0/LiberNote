import React, {useEffect, useState} from 'react';
import {
  ArrowRight,
  BookOpenText,
  Command,
  Database,
  Drop,
  Keyboard,
  LockKey,
  NotePencil,
  Sparkle,
} from '@phosphor-icons/react';
import appIcon from '../static/images/icon-128.png';
import {installMagneticControls} from '../ui/magneticControls';
import {NotesStorage} from '../utils';
import {shortcutsPage} from '../platform/capabilities';

const OPTIONS_MAGNETIC_SELECTOR = [
  '.options-shell button',
].join(',');

function openExtensionPage(path) {
  const url = globalThis.chrome?.runtime?.getURL ? chrome.runtime.getURL(path) : path;
  if (globalThis.chrome?.tabs?.create) chrome.tabs.create({url});
  else window.location.assign(url);
}

function openShortcuts() {
  if (!shortcutsPage) return;
  const url = 'chrome://extensions/shortcuts';
  if (globalThis.chrome?.tabs?.create) chrome.tabs.create({url});
  else window.open(url, '_blank', 'noopener,noreferrer');
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '尚未写入';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatStorageUsage(usage) {
  if (!usage) return '正在读取…';
  const used = formatBytes(usage.usedBytes);
  return usage.unlimited ? `${used} / 不限制` : `${used} / ${formatBytes(usage.quotaBytes)}`;
}

function Options() {
  const [storageUsage, setStorageUsage] = useState(null);

  useEffect(() => installMagneticControls({
    root:document,
    selector:OPTIONS_MAGNETIC_SELECTOR,
  }), []);

  useEffect(() => {
    if (!globalThis.chrome?.storage?.local) return;
    NotesStorage.getStorageUsage().then(setStorageUsage).catch(() => setStorageUsage(null));
  }, []);

  return <main className="options-shell">
    <div className="options-ambient options-ambient-one" aria-hidden="true" />
    <div className="options-ambient options-ambient-two" aria-hidden="true" />

    <header className="options-header">
      <a className="options-brand" href="main.html" onClick={event => {event.preventDefault(); openExtensionPage('main.html');}}>
        <span className="options-brand-mark"><img src={appIcon} alt="" /></span>
        <span><strong>LiberNote</strong><small>本地网页笔记</small></span>
      </a>
      <button className="options-header-action" type="button" onClick={() => openExtensionPage('main.html')}>
        打开笔记库 <ArrowRight size={17} weight="bold" />
      </button>
    </header>

    <section className="options-hero" aria-labelledby="options-title">
      <div className="options-hero-copy">
        <span className="options-eyebrow"><Sparkle size={15} weight="fill" /> LiberNote 控制中心</span>
        <h1 id="options-title">让思考凝在网页上，<br /><em>也能流回原处。</em></h1>
        <p>选择页面内容、写下判断，LiberNote 会把笔记、来源与页面位置保存在本地。再访网页时，它们仍附着在你留下的位置。</p>
        <div className="options-hero-actions">
          <button className="options-primary" type="button" onClick={() => openExtensionPage('main.html')}>
            <BookOpenText size={20} weight="duotone" />进入笔记库<ArrowRight size={17} weight="bold" />
          </button>
          {shortcutsPage && <button className="options-secondary" type="button" onClick={openShortcuts}>
            <Keyboard size={20} />管理快捷键
          </button>}
        </div>
      </div>
      <div className="options-orbit" aria-hidden="true">
        <span className="options-orbit-ring" />
        <span className="options-orbit-drop options-orbit-drop-main"><Drop size={54} weight="fill" /></span>
        <span className="options-orbit-drop options-orbit-drop-note"><NotePencil size={25} weight="duotone" /></span>
        <span className="options-orbit-drop options-orbit-drop-lock"><LockKey size={23} weight="duotone" /></span>
      </div>
    </section>

    <section className="options-grid" aria-label="使用 LiberNote">
      <article className="options-card options-card-guide">
        <header><span><Command size={20} /></span><div><small>快速开始</small><h2>从网页到笔记，只需一条流线</h2></div></header>
        <ol>
          <li><span>01</span><div><strong>进入笔记模式</strong><p>长按 <kbd>E</kbd>，工具栏会从页面边缘浮现。</p></div></li>
          <li><span>02</span><div><strong>选择内容</strong><p>移动指针选择元素，或直接划选一段文字。</p></div></li>
          <li><span>03</span><div><strong>留下判断</strong><p>选择颜色、补充笔记，标记会附着在原页面。</p></div></li>
        </ol>
      </article>

      <article className="options-card options-card-local">
        <header><span><LockKey size={20} /></span><div><small>隐私与存储</small><h2>你的阅读痕迹留在本机</h2></div></header>
        <p>LiberNote 默认使用浏览器本地存储，不需要账户。你可以随时从笔记库导出备份。</p>
        <div className="options-storage">
          <span><Database size={18} /></span>
          <div><small>当前本地数据</small><strong>{formatStorageUsage(storageUsage)}</strong></div>
          <span className="options-storage-state">仅本机</span>
        </div>
        <button type="button" className="options-text-action" onClick={() => openExtensionPage('main.html')}>
          管理笔记与备份 <ArrowRight size={16} />
        </button>
      </article>
    </section>

    <footer className="options-footer">
      <span><span className="options-status-dot" />扩展已就绪</span>
      <span>Liquid memory, locally kept.</span>
    </footer>
  </main>;
}

export default Options;
