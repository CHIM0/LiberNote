import React, {useEffect, useRef, useState} from 'react';
import {CaretDown, CaretUp, ListBullets} from '@phosphor-icons/react';
import {MARK_COLORS, selectableElementAtPoint, isAncestorElement} from './touch';
import NoteSetPopover from './NoteSetPopover';

// 手指从当前预览元素移到其祖先容器上时，需要停留这么久才切换预览，
// 避免只是划过容器留白就瞬间把选框放大成整个容器。
const ANCESTOR_DWELL_MS = 200;

function TouchColorPalette({
    disabled = false,
    onPreview,
    onComplete,
    onCancel,
    onOpenNotebook,
    railExpanded = false,
    onToggleRail = () => {},
    noteSets = [],
    activeSetId = '',
    onSwitchNoteSet = () => {},
    onCreateNoteSet = () => {},
}) {
    const activeDrag = useRef(null);
    const activeListeners = useRef(null);
    const callbacks = useRef({onPreview, onComplete, onCancel});
    const [dragging, setDragging] = useState(null);

    useEffect(() => {
        callbacks.current = {onPreview, onComplete, onCancel};
    }, [onPreview, onComplete, onCancel]);

    useEffect(() => () => {
        removeDragListeners();
    }, []);

    function removeDragListeners() {
        const listeners = activeListeners.current;
        if (activeDrag.current) clearAncestorTimer(activeDrag.current);
        if (!listeners) return;
        window.removeEventListener('pointermove', listeners.move);
        window.removeEventListener('pointerup', listeners.finish);
        window.removeEventListener('pointercancel', listeners.cancel);
        activeListeners.current = null;
    }

    function clearAncestorTimer(drag) {
        if (drag && drag.ancestorTimer) {
            clearTimeout(drag.ancestorTimer);
            drag.ancestorTimer = null;
        }
    }

    function targetAt(event) {
        return selectableElementAtPoint(document, event.clientX, event.clientY);
    }

    function moveDrag(event) {
        const drag = activeDrag.current;
        if (!drag || event.pointerId !== drag.pointerId) return;
        event.preventDefault();

        const rawTarget = targetAt(event);
        const previous = drag.target;
        let target = rawTarget;
        // 祖先容器门槛：目标是指针当前预览元素的祖先时，需要短暂停留确认
        if (rawTarget && previous && isAncestorElement(rawTarget, previous)) {
            if (drag.ancestorCandidate === rawTarget) {
                if (performance.now() - drag.ancestorSince >= ANCESTOR_DWELL_MS) {
                    clearAncestorTimer(drag);
                    drag.ancestorCandidate = null;
                } else {
                    target = previous;
                }
            } else {
                clearAncestorTimer(drag);
                drag.ancestorCandidate = rawTarget;
                drag.ancestorSince = performance.now();
                drag.ancestorTimer = setTimeout(() => {
                    const current = activeDrag.current;
                    if (!current || current.ancestorCandidate !== rawTarget) return;
                    current.ancestorCandidate = null;
                    current.target = rawTarget;
                    callbacks.current.onPreview?.(rawTarget, {x: current.x, y: current.y});
                }, ANCESTOR_DWELL_MS);
                target = previous;
            }
        } else {
            clearAncestorTimer(drag);
            drag.ancestorCandidate = null;
            target = rawTarget;
        }
        drag.target = target;
        drag.x = event.clientX;
        drag.y = event.clientY;
        setDragging({...drag, x: event.clientX, y: event.clientY});
        if (target) {
            callbacks.current.onPreview?.(target, {
                x: event.clientX,
                y: event.clientY,
            });
        }
    }

    function finishDrag(event) {
        const drag = activeDrag.current;
        if (!drag || event.pointerId !== drag.pointerId) return;
        event.preventDefault();

        // 空白/body 处松手 = 取消（不再回退到上一次预览的元素）
        const target = targetAt(event);
        removeDragListeners();
        activeDrag.current = null;
        setDragging(null);
        if (target) callbacks.current.onComplete?.(target, drag.color);
        else callbacks.current.onCancel?.();
    }

    function cancelDrag(event) {
        const drag = activeDrag.current;
        if (!drag || event.pointerId !== drag.pointerId) return;
        removeDragListeners();
        activeDrag.current = null;
        setDragging(null);
        callbacks.current.onCancel?.();
    }

    function startDrag(event, color) {
        if (disabled || activeDrag.current) return;
        event.preventDefault();
        event.stopPropagation();

        activeDrag.current = {
            pointerId: event.pointerId,
            color,
            target: null,
            ancestorCandidate: null,
            ancestorSince: 0,
            ancestorTimer: null,
            x: event.clientX,
            y: event.clientY,
        };
        setDragging(activeDrag.current);
        try {
            event.currentTarget.setPointerCapture(event.pointerId);
        } catch (_error) {
            // Window listeners still keep the drag alive in older mobile browsers.
        }
        window.addEventListener('pointermove', moveDrag, {passive: false});
        window.addEventListener('pointerup', finishDrag, {passive: false});
        window.addEventListener('pointercancel', cancelDrag);
        activeListeners.current = {
            move: moveDrag,
            finish: finishDrag,
            cancel: cancelDrag,
        };
    }

    return <>
        <div
            className={`libernote-touch-palette${disabled ? ' libernote-touch-palette-disabled' : ''}`}
            data-testid="libernote-touch-palette"
            aria-label="拖动颜色到页面元素上创建笔记"
        >
            <button
                type="button"
                className={`libernote-touch-notebook-button libernote-touch-rail-button${railExpanded ? ' libernote-touch-rail-button-active' : ''}`}
                aria-label={railExpanded ? '收起笔记位置轨道' : '展开笔记位置轨道'}
                aria-expanded={railExpanded}
                onPointerDown={event => event.stopPropagation()}
                onClick={onToggleRail}
            >
                {railExpanded
                    ? <CaretDown size={18} weight="bold" aria-hidden="true" />
                    : <CaretUp size={18} weight="bold" aria-hidden="true" />}
            </button>
            <NoteSetPopover
                noteSets={noteSets}
                activeSetId={activeSetId}
                onSwitchNoteSet={onSwitchNoteSet}
                onCreateNoteSet={onCreateNoteSet}
                placement="touch"
            />
            <button
                type="button"
                className="libernote-touch-notebook-button"
                aria-label="打开笔记列表"
                onPointerDown={event => event.stopPropagation()}
                onClick={onOpenNotebook}
            >
                <ListBullets size={18} weight="bold" aria-hidden="true" />
            </button>
            <span className="libernote-touch-palette-divider" aria-hidden="true" />
            {MARK_COLORS.map(color => (
                <button
                    type="button"
                    className="libernote-touch-color"
                    data-color={color.name}
                    aria-label={`拖动${color.label}标记`}
                    disabled={disabled}
                    key={color.name}
                    style={{backgroundColor: color.value}}
                    onPointerDown={event => startDrag(event, color.name)}
                />
            ))}
        </div>
        {dragging && <div
            className="libernote-touch-color-dragging"
            data-color={dragging.color}
            style={{
                '--libernote-drag-color': MARK_COLORS.find(color => color.name === dragging.color)?.value,
                left: dragging.x,
                top: dragging.y,
            }}
        />}
    </>;
}

export default TouchColorPalette;
