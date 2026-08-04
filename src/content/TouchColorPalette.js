import React, {useEffect, useRef, useState} from 'react';
import {ListBullets} from '@phosphor-icons/react';
import {MARK_COLORS, selectableElementAtPoint} from './touch';

function TouchColorPalette({disabled = false, onPreview, onComplete, onCancel, onOpenNotebook}) {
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
        if (!listeners) return;
        window.removeEventListener('pointermove', listeners.move);
        window.removeEventListener('pointerup', listeners.finish);
        window.removeEventListener('pointercancel', listeners.cancel);
        activeListeners.current = null;
    }

    function targetAt(event) {
        return selectableElementAtPoint(document, event.clientX, event.clientY);
    }

    function moveDrag(event) {
        const drag = activeDrag.current;
        if (!drag || event.pointerId !== drag.pointerId) return;
        event.preventDefault();

        const target = targetAt(event);
        drag.target = target;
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

        const target = targetAt(event) ?? drag.target;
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
