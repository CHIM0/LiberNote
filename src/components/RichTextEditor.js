import React, {useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {
    Check,
    Code,
    LinkSimple,
    ListBullets,
    ListNumbers,
    TextB,
    TextHTwo,
    TextHThree,
    TextItalic,
    TextStrikethrough,
    TextUnderline,
    X,
} from '@phosphor-icons/react';
import {MAX_COMMENT_TEXT_LENGTH, commentToPlainText, sanitizeCommentHtml, sanitizeHref} from '../domain/richText';
import './rich-text.scss';

function placeCaretAtEnd(element) {
    const range = document.createRange();
    range.selectNodeContents(element);
    range.collapse(false);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
}

function RichTextEditor({
    value = '',
    onChange,
    onSave,
    onBlur,
    placeholder = '写下笔记…',
    compact = false,
    autoFocus = true,
    className = '',
}) {
    const editorRef = useRef(null);
    const onChangeRef = useRef(onChange);
    const onSaveRef = useRef(onSave);
    const onBlurRef = useRef(onBlur);
    const [linkOpen, setLinkOpen] = useState(false);
    const [linkDraft, setLinkDraft] = useState('');
    const [formatState, setFormatState] = useState({});
    const linkInputRef = useRef(null);
    const savedRangeRef = useRef(null);

    useEffect(() => {
        onChangeRef.current = onChange;
        onSaveRef.current = onSave;
        onBlurRef.current = onBlur;
    });

    const emitChange = useCallback(() => {
        if (editorRef.current) onChangeRef.current?.(editorRef.current.innerHTML);
    }, []);

    const runCommand = useCallback((command, argument) => {
        const editor = editorRef.current;
        if (!editor) return;
        editor.focus({preventScroll: true});
        document.execCommand('defaultParagraphSeparator', false, 'p');
        document.execCommand(command, false, argument);
        emitChange();
    }, [emitChange]);

    const wrapInlineCode = useCallback(() => {
        const editor = editorRef.current;
        if (!editor) return;
        editor.focus({preventScroll: true});
        const selection = window.getSelection();
        if (!selection || selection.rangeCount === 0) return;
        const range = selection.getRangeAt(0);
        if (!editor.contains(range.commonAncestorContainer)) return;
        const code = document.createElement('code');
        if (range.collapsed) {
            range.insertNode(code);
            range.setStart(code, 0);
            range.collapse(true);
        } else {
            code.appendChild(range.extractContents());
            range.insertNode(code);
            range.selectNodeContents(code);
        }
        selection.removeAllRanges();
        selection.addRange(range);
        emitChange();
    }, [emitChange]);

    const refreshFormatState = useCallback(() => {
        const editor = editorRef.current;
        if (!editor) return;
        const selection = window.getSelection();
        if (!selection || selection.rangeCount === 0 || !editor.contains(selection.anchorNode)) return;
        const next = {};
        try {
            next.bold = document.queryCommandState('bold');
            next.italic = document.queryCommandState('italic');
            next.underline = document.queryCommandState('underline');
            next.strikeThrough = document.queryCommandState('strikeThrough');
            next.insertUnorderedList = document.queryCommandState('insertUnorderedList');
            next.insertOrderedList = document.queryCommandState('insertOrderedList');
            const block = String(document.queryCommandValue('formatBlock')).toLowerCase();
            next.h2 = block === 'h2';
            next.h3 = block === 'h3';
        } catch (_error) {
            // queryCommandState can throw in isolated contexts; the toolbar stays usable.
        }
        setFormatState(current => {
            const keys = [...new Set([...Object.keys(current), ...Object.keys(next)])];
            return keys.some(key => current[key] !== next[key]) ? next : current;
        });
    }, []);

    useLayoutEffect(() => {
        const editor = editorRef.current;
        if (!editor) return;
        document.execCommand('defaultParagraphSeparator', false, 'p');
        editor.innerHTML = sanitizeCommentHtml(value);
        if (autoFocus) {
            placeCaretAtEnd(editor);
            editor.focus({preventScroll: true});
        }
        document.addEventListener('selectionchange', refreshFormatState);
        return () => document.removeEventListener('selectionchange', refreshFormatState);
        // Mount-only: the editor owns its DOM while it stays mounted.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        if (linkOpen) linkInputRef.current?.focus();
    }, [linkOpen]);

    const captureSelection = useCallback(() => {
        const editor = editorRef.current;
        const selection = window.getSelection();
        if (!editor || !selection || selection.rangeCount === 0) return null;
        const range = selection.getRangeAt(0);
        if (!editor.contains(range.commonAncestorContainer)) return null;
        return range.cloneRange();
    }, []);

    const openLink = useCallback(() => {
        savedRangeRef.current = captureSelection();
        setLinkDraft('');
        setLinkOpen(true);
    }, [captureSelection]);

    const handleKeyDown = event => {
        const nativeEvent = event.nativeEvent;
        if (nativeEvent?.isComposing || event.keyCode === 229) {
            event.stopPropagation();
            return;
        }
        const modifier = event.metaKey || event.ctrlKey;
        const key = event.key.toLowerCase();
        if (modifier && key === 'enter') {
            event.preventDefault();
            setLinkOpen(false);
            onSaveRef.current?.();
            return;
        }
        if (modifier && key === 'b') {
            event.preventDefault();
            runCommand('bold');
            return;
        }
        if (modifier && key === 'i') {
            event.preventDefault();
            runCommand('italic');
            return;
        }
        if (modifier && key === 'u') {
            event.preventDefault();
            runCommand('underline');
            return;
        }
        if (modifier && key === 'k') {
            event.preventDefault();
            openLink();
            return;
        }
        if (event.key === 'Escape' && !linkOpen) {
            event.currentTarget.blur();
        }
        event.stopPropagation();
    };

    const handlePaste = event => {
        event.preventDefault();
        const clipboard = event.clipboardData;
        const editor = editorRef.current;
        if (!editor || !clipboard) return;
        editor.focus({preventScroll: true});
        const html = clipboard.getData('text/html');
        if (html) {
            const cleaned = sanitizeCommentHtml(html);
            if (cleaned) document.execCommand('insertHTML', false, cleaned);
        } else {
            const text = (clipboard.getData('text/plain') ?? '').slice(0, MAX_COMMENT_TEXT_LENGTH);
            if (text) document.execCommand('insertText', false, text);
        }
        emitChange();
    };

    const handleBlur = event => {
        onBlurRef.current?.(event);
    };

    const confirmLink = () => {
        const href = sanitizeHref(linkDraft);
        setLinkOpen(false);
        if (!href) return;
        const editor = editorRef.current;
        if (!editor) return;
        const savedRange = savedRangeRef.current;
        savedRangeRef.current = null;
        editor.focus({preventScroll: true});
        if (savedRange) {
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(savedRange);
        }
        document.execCommand('createLink', false, href);
        const selection = window.getSelection();
        if (selection?.rangeCount) {
            const range = selection.getRangeAt(0);
            range.collapse(false);
            selection.removeAllRanges();
            selection.addRange(range);
        }
        emitChange();
    };

    const linkKeyDown = event => {
        event.stopPropagation();
        if (event.key === 'Enter') {
            event.preventDefault();
            confirmLink();
        } else if (event.key === 'Escape') {
            event.preventDefault();
            savedRangeRef.current = null;
            setLinkOpen(false);
        }
    };

    const tools = [
        {key: 'bold', label: '加粗', icon: TextB, action: () => runCommand('bold'), active: formatState.bold},
        {key: 'italic', label: '斜体', icon: TextItalic, action: () => runCommand('italic'), active: formatState.italic},
        {key: 'underline', label: '下划线', icon: TextUnderline, action: () => runCommand('underline'), active: formatState.underline},
        {key: 'strikethrough', label: '删除线', icon: TextStrikethrough, action: () => runCommand('strikeThrough'), active: formatState.strikeThrough},
        {key: 'code', label: '行内代码', icon: Code, action: wrapInlineCode},
        {key: 'h2', label: '二级标题', icon: TextHTwo, action: () => runCommand('formatBlock', 'h2'), active: formatState.h2},
        {key: 'h3', label: '三级标题', icon: TextHThree, action: () => runCommand('formatBlock', 'h3'), active: formatState.h3},
        {key: 'ul', label: '无序列表', icon: ListBullets, action: () => runCommand('insertUnorderedList'), active: formatState.insertUnorderedList},
        {key: 'ol', label: '有序列表', icon: ListNumbers, action: () => runCommand('insertOrderedList'), active: formatState.insertOrderedList},
    ];

    return (
        <div
            className={`libernote-rich-text-editor${compact ? ' libernote-rich-text-editor-compact' : ''}${className ? ` ${className}` : ''}`}
        >
            <div className="libernote-rich-text-toolbar" role="toolbar" aria-label="文本格式" onMouseDown={event => event.preventDefault()}>
                {tools.map(tool => {
                    const Icon = tool.icon;
                    return <button
                        type="button"
                        className="libernote-rich-text-tool-button"
                        aria-label={tool.label}
                        aria-pressed={Boolean(tool.active)}
                        key={tool.key}
                        onClick={tool.action}
                    >
                        <Icon size={17} weight={tool.active ? 'fill' : 'regular'} />
                    </button>;
                })}
                <button
                    type="button"
                    className="libernote-rich-text-tool-button"
                    aria-label="插入链接"
                    onClick={openLink}
                >
                    <LinkSimple size={17} />
                </button>
                <span className="libernote-rich-text-toolbar-spacer" />
                <button
                    type="button"
                    className="libernote-rich-text-tool-button libernote-rich-text-done"
                    aria-label="完成"
                    onClick={() => {
                        savedRangeRef.current = null;
                        setLinkOpen(false);
                        onSaveRef.current?.();
                    }}
                >
                    <Check size={17} weight="bold" />
                </button>
            </div>
            {linkOpen && <div className="libernote-rich-text-link-popover" role="dialog" aria-label="插入链接">
                <input
                    ref={linkInputRef}
                    className="libernote-rich-text-link-input"
                    aria-label="链接地址"
                    type="url"
                    placeholder="https://…"
                    value={linkDraft}
                    onChange={event => setLinkDraft(event.target.value)}
                    onKeyDown={linkKeyDown}
                />
                <button type="button" className="libernote-rich-text-tool-button" aria-label="添加链接" onClick={confirmLink}>
                    <Check size={16} weight="bold" />
                </button>
                <button
                    type="button"
                    className="libernote-rich-text-tool-button"
                    aria-label="取消"
                    onClick={() => {
                        savedRangeRef.current = null;
                        setLinkOpen(false);
                    }}
                >
                    <X size={16} />
                </button>
            </div>}
            <div
                ref={editorRef}
                className="libernote-rich-text-content"
                contentEditable
                role="textbox"
                aria-label="笔记内容"
                aria-multiline="true"
                data-placeholder={placeholder}
                onInput={emitChange}
                onKeyDown={handleKeyDown}
                onBlur={handleBlur}
                onPaste={handlePaste}
            />
        </div>
    );
}

export function CommentContent({html = '', className = ''}) {
    const handleClick = event => {
        const anchor = event.target?.closest?.('a[href]');
        if (!anchor) return;
        const href = sanitizeHref(anchor.getAttribute('href'));
        if (!href) return;
        event.preventDefault();
        window.open(href, '_blank', 'noopener,noreferrer');
    };
    return (
        <div
            className={`libernote-comment-content${className ? ` ${className}` : ''}`}
            dangerouslySetInnerHTML={{__html: sanitizeCommentHtml(html)}}
            onClick={handleClick}
        />
    );
}

export {commentToPlainText};

export default RichTextEditor;
