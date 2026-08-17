import React, {useEffect, useMemo, useRef, useState} from 'react';
import {NotePencil, PencilSimple, X} from '@phosphor-icons/react';
import {MARK_COLORS} from './touch';
import {CommentContent} from '../components/RichTextEditor';
import {getViewportBounds, subscribeToViewport} from '../domain/viewport';

function targetRect(target) {
    if (target instanceof Range) {
        return Array.from(target.getClientRects()).find(rect => rect.width > 0 && rect.height > 0)
            ?? target.getBoundingClientRect();
    }
    return target?.getBoundingClientRect?.() ?? null;
}

function pinPosition(target) {
    const rect = targetRect(target);
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    const viewport = getViewportBounds(window);
    if (rect.bottom < viewport.top
        || rect.top > viewport.bottom
        || rect.right < viewport.left
        || rect.left > viewport.right) return null;

    return {
        left: Math.max(viewport.left + 8, Math.min(viewport.right - 48, rect.right - 20)),
        top: Math.max(viewport.top + 8, Math.min(viewport.bottom - 48, rect.top - 20)),
    };
}

function TouchNotePreview({notes, activeNote, onOpen, onClose, onEdit}) {
    const surface = useRef(null);
    const [layoutVersion, setLayoutVersion] = useState(0);

    useEffect(() => {
        let frame = null;
        const updateLayout = () => {
            if (frame !== null) return;
            frame = requestAnimationFrame(() => {
                frame = null;
                setLayoutVersion(version => version + 1);
            });
        };
        window.addEventListener('scroll', updateLayout, true);
        const unsubscribeViewport = subscribeToViewport(window, updateLayout);
        return () => {
            window.removeEventListener('scroll', updateLayout, true);
            unsubscribeViewport();
            if (frame !== null) cancelAnimationFrame(frame);
        };
    }, []);

    useEffect(() => {
        if (!activeNote) return;
        const dismissOnPageInteraction = event => {
            if (!surface.current?.contains(event.target)) onClose();
        };
        document.addEventListener('pointerdown', dismissOnPageInteraction, true);
        return () => document.removeEventListener('pointerdown', dismissOnPageInteraction, true);
    }, [activeNote, onClose]);

    const positionedNotes = useMemo(() => notes.map(item => ({
        ...item,
        position: pinPosition(item.target),
    })).filter(item => item.position), [notes, layoutVersion]);

    return <>
        {positionedNotes.map(item => {
            const color = MARK_COLORS.find(entry => entry.name === item.stylename)?.value
                ?? MARK_COLORS[0].value;
            return <button
                type="button"
                className={`libernote-touch-note-pin${activeNote?.noteid === item.noteid ? ' libernote-touch-note-pin-active' : ''}`}
                aria-label="查看笔记"
                aria-expanded={activeNote?.noteid === item.noteid}
                data-noteid={item.noteid}
                key={item.noteid}
                style={{...item.position, '--libernote-note-color': color}}
                onPointerDown={event => event.stopPropagation()}
                onClick={event => {
                    event.preventDefault();
                    event.stopPropagation();
                    onOpen(item);
                }}
            >
                <span className="libernote-touch-note-pin-visual">
                    <NotePencil size={16} weight="fill" aria-hidden="true" />
                </span>
            </button>;
        })}
        {activeNote && <section
            ref={surface}
            className="libernote-touch-note-preview"
            role="dialog"
            aria-modal="false"
            aria-label="笔记预览"
        >
            <div className="libernote-touch-note-preview-handle" aria-hidden="true" />
            <header>
                <span
                    className="libernote-touch-note-preview-color"
                    style={{backgroundColor: MARK_COLORS.find(entry => entry.name === activeNote.stylename)?.value ?? MARK_COLORS[0].value}}
                    aria-hidden="true"
                />
                <button type="button" className="libernote-touch-note-preview-close" aria-label="关闭" onClick={onClose}><X size={19} /></button>
            </header>
            <CommentContent html={activeNote.comment} className="libernote-touch-note-preview-content" />
            <button type="button" className="libernote-touch-note-preview-edit" onClick={() => onEdit(activeNote)}>
                <PencilSimple size={17} aria-hidden="true" />
                <span>编辑</span>
            </button>
        </section>}
    </>;
}

export default TouchNotePreview;
