import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import editIcon from '../static/img/edit.png';
import listIcon from '../static/img/list.png';
import noteIcon from '../static/img/note.png';
import shutdownIcon from '../static/img/shutdown.png';
import trashIcon from '../static/img/trashcan.png';
import type { Note, NoteDraft, NoteStyle } from '../domain/note';
import { pageRefFromLocation } from '../domain/note';
import { callRpc } from '../platform/rpc';
import { captureElementAnchor, captureRangeAnchor, resolveAnchor } from './anchor-service';
import { editorReducer, initialEditorState, type SelectionTarget } from './editor-state';
import { captureScreenshot } from './screenshot';

type ContentAppProps = {
  shadowHost: HTMLElement;
};

type ResolvedNote = {
  note: Note;
  target: Element | Range;
};

const styleColors: Record<NoteStyle, string> = {
  default: 'rgba(255, 171, 171, 0.28)',
  blue: 'rgba(111, 125, 255, 0.28)',
  yellow: 'rgba(245, 245, 87, 0.35)',
  green: 'rgba(115, 237, 96, 0.3)',
};

export function ContentApp({ shadowHost }: ContentAppProps) {
  const [state, dispatch] = useReducer(editorReducer, initialEditorState);
  const [notes, setNotes] = useState<Note[]>([]);
  const [layoutVersion, setLayoutVersion] = useState(0);
  const [status, setStatus] = useState('');
  const [comment, setComment] = useState('');
  const composing = useRef(false);

  const loadNotes = useCallback(async () => {
    const requestedPage = `${window.location.hostname}${window.location.pathname || '/'}`;
    try {
      const nextNotes = await callRpc('notes.list', {
        hostname: window.location.hostname,
        pathname: window.location.pathname || '/',
      });
      const currentPage = `${window.location.hostname}${window.location.pathname || '/'}`;
      if (currentPage !== requestedPage) return;
      setNotes(nextNotes);
      setStatus('');
      dispatch({ type: 'clear' });
    } catch (error) {
      setStatus(error instanceof Error ? error.message : '读取笔记失败');
    }
  }, []);

  useEffect(() => {
    void loadNotes();
  }, [loadNotes]);

  useEffect(() => {
    let timeout: number | undefined;
    const onLocationChange = () => {
      setNotes([]);
      dispatch({ type: 'clear' });
      window.clearTimeout(timeout);
      timeout = window.setTimeout(() => void loadNotes(), 300);
    };
    window.addEventListener('wxt:locationchange', onLocationChange);
    return () => {
      window.removeEventListener('wxt:locationchange', onLocationChange);
      window.clearTimeout(timeout);
    };
  }, [loadNotes]);

  useEffect(() => {
    if (state.mode === 'disabled' || state.mode === 'editing') return undefined;
    const onMouseMove = (event: MouseEvent) => {
      const element = document.elementFromPoint(event.clientX, event.clientY);
      if (
        element === null ||
        element === document.body ||
        element === document.documentElement ||
        shadowHost.contains(element)
      ) {
        return;
      }
      const existing = notes.find((note) => {
        const target = resolveAnchor(note.anchor);
        return target instanceof Element && target === element;
      });
      dispatch({
        type: 'select',
        target: { kind: 'element', value: element, note: existing ?? null },
      });
      setComment(existing?.comment ?? '');
    };
    const onMouseUp = () => {
      const selection = window.getSelection();
      if (selection === null || selection.rangeCount === 0 || selection.isCollapsed) return;
      const range = selection.getRangeAt(0).cloneRange();
      if (shadowHost.contains(range.commonAncestorContainer)) return;
      const existing = notes.find((note) => {
        const target = resolveAnchor(note.anchor);
        return target instanceof Range && target.toString() === range.toString();
      });
      dispatch({
        type: 'select',
        target: { kind: 'range', value: range, note: existing ?? null },
      });
      setComment(existing?.comment ?? '');
    };
    document.addEventListener('mousemove', onMouseMove, { passive: true });
    document.addEventListener('mouseup', onMouseUp);
    return () => {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
    };
  }, [notes, shadowHost, state.mode]);

  useEffect(() => {
    const refreshLayout = () => setLayoutVersion((version) => version + 1);
    window.addEventListener('resize', refreshLayout);
    window.addEventListener('scroll', refreshLayout, true);
    return () => {
      window.removeEventListener('resize', refreshLayout);
      window.removeEventListener('scroll', refreshLayout, true);
    };
  }, []);

  useEffect(() => {
    let previousPage = `${window.location.hostname}${window.location.pathname}`;
    const browserWindow = window;
    let active = true;
    let timeout: number | undefined;
    const observer = new MutationObserver(() => {
      if (!active) return;
      const currentPage = `${browserWindow.location.hostname}${browserWindow.location.pathname}`;
      if (currentPage === previousPage) return;
      previousPage = currentPage;
      setNotes([]);
      dispatch({ type: 'clear' });
      browserWindow.clearTimeout(timeout);
      timeout = browserWindow.setTimeout(() => void loadNotes(), 300);
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    return () => {
      active = false;
      observer.disconnect();
      browserWindow.clearTimeout(timeout);
    };
  }, [loadNotes]);

  useEffect(() => {
    let timer: number | undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        event.code !== 'KeyE' ||
        event.repeat ||
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLElement && target.isContentEditable)
      ) {
        return;
      }
      timer = window.setTimeout(() => dispatch({ type: 'toggle' }), 500);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'KeyE') window.clearTimeout(timer);
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('keyup', onKeyUp);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('keyup', onKeyUp);
      window.clearTimeout(timer);
    };
  }, []);

  const resolvedNotes = useMemo<ResolvedNote[]>(
    () =>
      notes.flatMap((note) => {
        const target = resolveAnchor(note.anchor);
        return target === null ? [] : [{ note, target }];
      }),
    // layoutVersion intentionally reruns DOM resolution after layout changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [notes, layoutVersion],
  );

  const replaceSelectedNote = (note: Note) => {
    setNotes((current) => current.map((item) => (item.id === note.id ? note : item)));
    if (state.target !== null) {
      dispatch({ type: 'select', target: { ...state.target, note } });
    }
  };

  const createNote = async () => {
    if (state.target === null) return;
    try {
      setStatus('正在保存…');
      let screenshot: string | undefined;
      try {
        screenshot = await captureScreenshot(state.target.value);
      } catch {
        screenshot = undefined;
      }
      const draft: NoteDraft = {
        page: pageRefFromLocation(window.location),
        anchor:
          state.target.kind === 'element'
            ? captureElementAnchor(state.target.value)
            : captureRangeAnchor(state.target.value),
        style: state.target.kind === 'element' ? 'blue' : 'default',
        comment: '',
        ...(screenshot === undefined ? {} : { screenshot }),
      };
      const note = await callRpc('notes.create', draft);
      setNotes((current) => [...current, note]);
      dispatch({ type: 'select', target: { ...state.target, note } });
      setStatus('');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : '保存笔记失败');
    }
  };

  const updateStyle = async (style: NoteStyle) => {
    const note = state.target?.note;
    if (note === null || note === undefined) return;
    try {
      replaceSelectedNote(await callRpc('notes.update', { id: note.id, patch: { style } }));
    } catch (error) {
      setStatus(error instanceof Error ? error.message : '更新颜色失败');
    }
  };

  const saveComment = async () => {
    const note = state.target?.note;
    if (note === null || note === undefined) return;
    try {
      replaceSelectedNote(await callRpc('notes.update', { id: note.id, patch: { comment } }));
      dispatch({ type: 'finish-editing' });
      setStatus('');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : '保存批注失败');
    }
  };

  const deleteNote = async () => {
    const note = state.target?.note;
    if (note === null || note === undefined) return;
    try {
      await callRpc('notes.delete', { id: note.id });
      setNotes((current) => current.filter((item) => item.id !== note.id));
      setComment('');
      dispatch({ type: 'clear' });
    } catch (error) {
      setStatus(error instanceof Error ? error.message : '删除笔记失败');
    }
  };

  const openNotebook = async () => {
    const route = `#/notes/${encodeURIComponent(window.location.hostname)}/${encodeURIComponent(
      window.location.pathname || '/',
    )}`;
    try {
      await callRpc('notebook.open', { route });
    } catch (error) {
      setStatus(error instanceof Error ? error.message : '打开笔记本失败');
    }
  };

  return (
    <div className="libernote-app" data-layout-version={layoutVersion}>
      {resolvedNotes.map(({ note, target }) => (
        <NoteOverlay
          key={note.id}
          note={note}
          target={target}
          onSelect={() => {
            const selectionTarget: SelectionTarget =
              target instanceof Range
                ? { kind: 'range', value: target, note }
                : { kind: 'element', value: target, note };
            dispatch({ type: 'select', target: selectionTarget });
            setComment(note.comment);
          }}
        />
      ))}

      {state.target !== null ? (
        <SelectionEditor target={state.target}>
          {state.mode === 'editing' ? (
            <textarea
              aria-label="笔记批注"
              autoFocus
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              onCompositionStart={() => (composing.current = true)}
              onCompositionEnd={() => (composing.current = false)}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === 'Enter' && !event.shiftKey && !composing.current) {
                  event.preventDefault();
                  void saveComment();
                }
              }}
            />
          ) : null}
          {state.target.note === null ? (
            <IconButton label="创建笔记" icon={noteIcon} onClick={() => void createNote()} />
          ) : (
            <>
              <IconButton label="删除笔记" icon={trashIcon} onClick={() => void deleteNote()} />
              <IconButton
                label="编辑批注"
                icon={editIcon}
                onClick={() => dispatch({ type: 'edit' })}
              />
              <div className="libernote-colors" aria-label="笔记颜色">
                {(['default', 'blue', 'yellow', 'green'] as const).map((style) => (
                  <button
                    key={style}
                    type="button"
                    aria-label={style}
                    className={state.target.note?.style === style ? 'active' : ''}
                    style={{ backgroundColor: styleColors[style] }}
                    onClick={() => void updateStyle(style)}
                  />
                ))}
              </div>
            </>
          )}
        </SelectionEditor>
      ) : null}

      <div className="libernote-toolbar" role="toolbar" aria-label="LiberNote">
        <IconButton label="打开笔记本" icon={listIcon} onClick={() => void openNotebook()} />
        <IconButton
          label={state.mode === 'disabled' ? '开启笔记' : '关闭笔记'}
          icon={shutdownIcon}
          active={state.mode !== 'disabled'}
          onClick={() => dispatch({ type: 'toggle' })}
        />
      </div>
      {status ? <div className="libernote-status">{status}</div> : null}
    </div>
  );
}

function IconButton({
  label,
  icon,
  active = false,
  onClick,
}: {
  label: string;
  icon: string;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`libernote-icon-button${active ? ' active' : ''}`}
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <img src={icon} alt="" />
    </button>
  );
}

function NoteOverlay({
  note,
  target,
  onSelect,
}: {
  note: Note;
  target: Element | Range;
  onSelect: () => void;
}) {
  return (
    <>
      {rectangles(target).map((rect, index) => (
        <button
          // Geometry is stable enough for restored overlays; index distinguishes range fragments.
          key={`${note.id}-${index}`}
          type="button"
          className="libernote-overlay"
          aria-label="打开笔记"
          style={{
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
            backgroundColor: styleColors[note.style],
          }}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onSelect();
          }}
        />
      ))}
    </>
  );
}

function SelectionEditor({
  target,
  children,
}: {
  target: SelectionTarget;
  children: React.ReactNode;
}) {
  const rect = target.value.getBoundingClientRect();
  return (
    <div
      className="libernote-selection-editor"
      style={{ left: Math.max(8, rect.right - 230), top: Math.max(8, rect.bottom + 4) }}
      onMouseDown={(event) => event.stopPropagation()}
    >
      {children}
    </div>
  );
}

function rectangles(target: Element | Range): DOMRect[] {
  return target instanceof Range
    ? Array.from(target.getClientRects())
    : [target.getBoundingClientRect()];
}
