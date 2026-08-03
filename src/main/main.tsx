import { StrictMode, useCallback, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Note } from '../domain/note';
import { callRpc } from '../platform/rpc';
import logo from '../static/img/logo.png';
import './main.scss';

type RouteSelection = {
  hostname: string | null;
  pathname: string | null;
};

function readRoute(): RouteSelection {
  const match = /^#\/notes\/([^/]+)\/(.+)$/.exec(window.location.hash);
  if (match === null) return { hostname: null, pathname: null };
  return {
    hostname: decodeURIComponent(match[1] ?? ''),
    pathname: decodeURIComponent(match[2] ?? ''),
  };
}

export function NotebookApp() {
  const route = useMemo(() => readRoute(), []);
  const [notes, setNotes] = useState<Note[]>([]);
  const [selectedSite, setSelectedSite] = useState<string | null>(route.hostname);
  const [selectedPath, setSelectedPath] = useState<string | null>(route.pathname);
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);

  const loadNotes = useCallback(async () => {
    try {
      setLoading(true);
      const nextNotes = await callRpc('notes.list', {});
      setNotes(nextNotes);
      const sites = [...new Set(nextNotes.map((note) => note.page.hostname))].sort();
      setSelectedSite((current) =>
        current !== null && sites.includes(current) ? current : (sites[0] ?? null),
      );
      setStatus('');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : '读取笔记失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadNotes();
  }, [loadNotes]);

  const sites = useMemo(
    () => [...new Set(notes.map((note) => note.page.hostname))].sort(),
    [notes],
  );
  const paths = useMemo(
    () =>
      selectedSite === null
        ? []
        : [
            ...new Set(
              notes
                .filter((note) => note.page.hostname === selectedSite)
                .map((note) => note.page.pathname),
            ),
          ].sort(),
    [notes, selectedSite],
  );

  useEffect(() => {
    setSelectedPath((current) =>
      current !== null && paths.includes(current) ? current : (paths[0] ?? null),
    );
  }, [paths]);

  const visibleNotes = useMemo(
    () =>
      notes.filter(
        (note) =>
          note.page.hostname === selectedSite &&
          (selectedPath === null || note.page.pathname === selectedPath),
      ),
    [notes, selectedPath, selectedSite],
  );

  const exportBackup = async () => {
    try {
      const backup = await callRpc('backup.export', null);
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }),
      );
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `LiberNote_${backup.exportedAt.replaceAll(':', '-')}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      setStatus('备份已导出');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : '导出失败');
    }
  };

  const importBackup = async (file: File) => {
    try {
      const input: unknown = JSON.parse(await file.text());
      const result = await callRpc('backup.import', input);
      await loadNotes();
      setStatus(`已导入 ${result.imported} 条笔记`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : '导入失败');
    }
  };

  return (
    <main className="notebook-shell">
      <aside className="notebook-sidebar">
        <header>
          <img src={logo} alt="LiberNote" />
          <strong>LiberNote</strong>
        </header>
        <nav aria-label="站点">
          {sites.map((site) => (
            <button
              key={site}
              type="button"
              className={selectedSite === site ? 'active' : ''}
              onClick={() => {
                setSelectedSite(site);
                setSelectedPath(null);
              }}
            >
              {site}
            </button>
          ))}
        </nav>
        <div className="backup-actions">
          <button type="button" onClick={() => void exportBackup()}>
            导出备份
          </button>
          <label>
            导入备份
            <input
              type="file"
              accept="application/json"
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                if (file !== undefined) void importBackup(file);
                event.currentTarget.value = '';
              }}
            />
          </label>
        </div>
      </aside>
      <section className="notebook-content">
        <div className="path-tabs" aria-label="页面路径">
          {paths.map((path) => (
            <button
              key={path}
              type="button"
              className={selectedPath === path ? 'active' : ''}
              onClick={() => setSelectedPath(path)}
            >
              {path}
            </button>
          ))}
        </div>
        {loading ? <p className="empty-state">正在读取笔记…</p> : null}
        {!loading && visibleNotes.length === 0 ? (
          <p className="empty-state">还没有笔记。打开网页并使用 LiberNote 创建第一条笔记。</p>
        ) : (
          <div className="note-grid">
            {visibleNotes.map((note) => (
              <article key={note.id} className={`note-card note-${note.style}`}>
                {note.screenshot ? <img src={note.screenshot} alt="笔记截图" /> : null}
                <div>
                  <p>
                    {note.comment ||
                      (note.anchor.kind === 'range' ? note.anchor.quote : '元素笔记')}
                  </p>
                  <a href={note.page.url} target="_blank" rel="noreferrer">
                    打开原页面
                  </a>
                </div>
              </article>
            ))}
          </div>
        )}
        {status ? (
          <p className="status" role="status">
            {status}
          </p>
        ) : null}
      </section>
    </main>
  );
}

const rootElement = document.querySelector('#root');
if (rootElement === null) throw new Error('Notebook root element is missing');
createRoot(rootElement).render(
  <StrictMode>
    <NotebookApp />
  </StrictMode>,
);
