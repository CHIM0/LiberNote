import React, {useEffect, useRef, useState} from 'react';
import {Check, Plus, Stack} from '@phosphor-icons/react';

const ACTIVATION_MS = 260;
const FADE_MS = 180;

const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

function NoteSetPopover({
    noteSets = [],
    activeSetId = '',
    onSwitchNoteSet = () => {},
    onCreateNoteSet = () => {},
    placement = 'touch',
}) {
    const [open, setOpen] = useState(false);
    const [closing, setClosing] = useState(false);
    const [activatingSetId, setActivatingSetId] = useState(null);
    const [busy, setBusy] = useState(false);
    const [creating, setCreating] = useState(false);
    const [draftName, setDraftName] = useState('');
    const rootRef = useRef(null);
    const activeSet = noteSets.find(noteSet => noteSet.setId === activeSetId);
    const iosTouchPlacement = placement === 'touch'
        && document.getElementById('libernote-interact-layer')
            ?.getAttribute('data-libernote-platform') === 'safari-ios';

    useEffect(() => {
        if(!open) return undefined;
        const closeOnOutsidePointer = event => {
            if(!rootRef.current?.contains(event.target)) closeMenu();
        };
        const closeOnEscape = event => {
            if(event.key === 'Escape') closeMenu();
        };
        document.addEventListener('pointerdown', closeOnOutsidePointer);
        document.addEventListener('keydown', closeOnEscape);
        return () => {
            document.removeEventListener('pointerdown', closeOnOutsidePointer);
            document.removeEventListener('keydown', closeOnEscape);
        };
    }, [open, busy]);

    async function closeMenu(afterClose) {
        if(!open || closing || busy) return;
        setClosing(true);
        await delay(FADE_MS);
        setOpen(false);
        setClosing(false);
        setActivatingSetId(null);
        setCreating(false);
        setDraftName('');
        afterClose?.();
    }

    async function activate(noteSet) {
        if(busy) return;
        setBusy(true);
        setActivatingSetId(noteSet.setId);
        await delay(ACTIVATION_MS);
        if(iosTouchPlacement){
            setClosing(true);
            await delay(FADE_MS);
            setOpen(false);
            setClosing(false);
            setActivatingSetId(null);
            await onSwitchNoteSet(noteSet.setId);
            setBusy(false);
            return;
        }
        await onSwitchNoteSet(noteSet.setId);
        setClosing(true);
        await delay(FADE_MS);
        setOpen(false);
        setClosing(false);
        setActivatingSetId(null);
        setBusy(false);
    }

    async function createFromTouchToolbar(event) {
        event.preventDefault();
        const name = draftName.trim();
        if(!name || busy) return;
        setBusy(true);
        setClosing(true);
        await delay(FADE_MS);
        setOpen(false);
        setClosing(false);
        setCreating(false);
        const created = await onCreateNoteSet(name);
        if(!created){
            setOpen(true);
            setCreating(true);
            setBusy(false);
            return;
        }
        setDraftName('');
        setActivatingSetId(null);
        setBusy(false);
    }

    const triggerClass = placement === 'touch'
        ? 'libernote-touch-notebook-button libernote-note-set-trigger libernote-note-set-trigger-touch'
        : 'libernote-note-set-trigger libernote-note-set-trigger-desktop';

    return <div className={`libernote-note-set-control libernote-note-set-control-${placement}`} ref={rootRef}>
        <button
            type="button"
            className={`${triggerClass}${open ? ' libernote-note-set-trigger-active' : ''}`}
            aria-label={`笔记集：${activeSet?.name ?? '默认'}`}
            aria-expanded={open}
            onPointerDown={event => event.stopPropagation()}
            onClick={() => open ? closeMenu() : setOpen(true)}
        >
            <Stack size={18} weight={open ? 'fill' : 'regular'} aria-hidden="true" />
        </button>
        {open && <section
            className={`libernote-note-set-popover libernote-note-set-popover-${placement}${closing ? ' libernote-note-set-popover-closing' : ''}`}
            role="menu"
            aria-label="笔记集"
        >
            <header>
                <div className="libernote-note-set-heading">
                    <span className="libernote-note-set-heading-icon" aria-hidden="true">
                        <Stack size={16} weight="fill" />
                    </span>
                    <span className="libernote-note-set-heading-copy">
                        <strong>切换笔记集</strong>
                        <small title={activeSet?.name ?? '默认'}>{activeSet?.name ?? '默认'}</small>
                    </span>
                </div>
                <button
                    type="button"
                    className="libernote-note-set-new"
                    role="menuitem"
                    aria-label="新建笔记集"
                    disabled={busy}
                    onPointerDown={event => event.stopPropagation()}
                    onClick={() => {
                        if(iosTouchPlacement) setCreating(true);
                        else closeMenu(onCreateNoteSet);
                    }}
                ><Plus size={17} aria-hidden="true" /></button>
            </header>
            {iosTouchPlacement && creating && <form
                className="libernote-note-set-create"
                onPointerDown={event => event.stopPropagation()}
                onSubmit={createFromTouchToolbar}
            >
                <input
                    type="text"
                    aria-label="笔记集名称"
                    autoComplete="off"
                    autoFocus
                    maxLength={80}
                    value={draftName}
                    disabled={busy}
                    onChange={event => setDraftName(event.target.value)}
                />
                <button
                    type="submit"
                    aria-label="创建笔记集"
                    disabled={busy || !draftName.trim()}
                >创建</button>
                <button
                    type="button"
                    aria-label="取消新建笔记集"
                    disabled={busy}
                    onClick={() => {
                        setCreating(false);
                        setDraftName('');
                    }}
                >取消</button>
            </form>}
            <div className="libernote-note-set-list">
                {noteSets.map(noteSet => {
                    const active = noteSet.setId === activeSetId;
                    const activating = noteSet.setId === activatingSetId;
                    return <button
                        type="button"
                        role="menuitemradio"
                        aria-checked={active || activating}
                        className={`${active ? 'libernote-note-set-active ' : ''}${activating ? 'libernote-note-set-activating' : ''}`.trim()}
                        key={noteSet.setId}
                        disabled={busy && !activating}
                        onPointerDown={event => event.stopPropagation()}
                        onClick={() => activate(noteSet)}
                    >
                        <span className="libernote-note-set-name">{noteSet.name}</span>
                        {noteSet.isDefault && noteSet.name !== '默认' && <small className="libernote-note-set-default">默认</small>}
                        <span className="libernote-note-set-check-shell" aria-hidden="true">
                            {(active || activating) && <Check size={13} weight="bold" color="#fff" />}
                        </span>
                    </button>;
                })}
            </div>
        </section>}
    </div>;
}

export default NoteSetPopover;
