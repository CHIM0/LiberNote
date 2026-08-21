import React, {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {flushSync} from 'react-dom';
import {
    Article,
    ArrowCounterClockwise,
    Check,
    Crosshair,
    ListBullets,
    Minus,
    PencilSimple,
    Plus,
    PushPin,
    Trash,
    X,
} from '@phosphor-icons/react';
import RichTextEditor, {CommentContent} from '../components/RichTextEditor';
import {commentToPlainText} from '../domain/richText';
import {
    classifyRailProgress,
    clusterNoteMarkers,
    createGlobalRailMapping,
    mapProgress,
    mapViewportRange,
    noteProgress,
    placePreviewAroundTarget,
    scrollToTarget,
    targetRects,
    viewportDocumentRange,
    zoomGlobalRail,
} from '../domain/notePosition';
import {getViewportBounds, subscribeToViewport} from '../domain/viewport';
import {MARK_COLORS} from './touch';

const PREVIEW_DELAY = 260;
const PREVIEW_CLOSE_DELAY = 180;
const PREVIEW_EXIT_DURATION = 160;
const IOS_SCROLL_LAYOUT_INTERVAL = 80;
const IOS_KEYBOARD_SAFE_HEIGHT_RATIO = .52;
const IOS_KEYBOARD_ACCESSORY_INSET = 48;
const IOS_KEYBOARD_MIN_EDITOR_HEIGHT = 240;
const PREVIEW_DRAG_THRESHOLD = 4;
const PREVIEW_SNAP_DISTANCE = 64;
const PREVIEW_SNAP_DURATION = 190;
const DEFAULT_RAIL_SCALE = {magnification:1};
const BUTTON_ZOOM_FACTOR = Math.SQRT2;

function noteColor(note) {
    return MARK_COLORS.find(color => color.name === note.stylename)?.value ?? MARK_COLORS[0].value;
}

function noteSourceText(note) {
    if(note.type === 'range') return String(note.target?.toString?.() ?? '').trim();
    return String(note.target?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
}

function noteLabel(note) {
    const comment = commentToPlainText(note.comment);
    return comment || noteSourceText(note) || (note.type === 'range' ? '文本笔记' : '元素笔记');
}

function containsPoint(rect, x, y, padding = 4) {
    return x >= rect.left - padding
        && x <= rect.right + padding
        && y >= rect.top - padding
        && y <= rect.bottom + padding;
}

function targetIsInViewport(target, viewport = getViewportBounds(window)) {
    return targetRects(target).some(rect => (
        rect.bottom > viewport.top
        && rect.top < viewport.bottom
        && rect.right > viewport.left
        && rect.left < viewport.right
    ));
}

function rectDistance(left, right) {
    const horizontal = Math.max(left.left - right.right, right.left - left.right, 0);
    const vertical = Math.max(left.top - right.bottom, right.top - left.bottom, 0);
    return Math.hypot(horizontal, vertical);
}

function DesktopNoteNavigator({
    notes,
    expanded,
    onOpenNotebook,
    unmountedCount = 0,
    focusNoteId = null,
    navigationReady = false,
    pageKey = window.location.hostname + window.location.pathname,
    onFocusHandled = () => {},
    proximityEnabled = true,
    onInteractionEnter = () => {},
    onInteractionLeave = () => {},
    onInteractionEvent = () => {},
    onInteractionExit = () => {},
    touchMode = false,
    editRequest = null,
    onEditRequestHandled = () => {},
    onSaveNote = () => {},
    onDeleteNote = () => {},
    onChangeNoteColor = () => {},
}) {
    const iosSafari = document.getElementById('libernote-interact-layer')
        ?.getAttribute('data-libernote-platform') === 'safari-ios';
    const [layoutVersion, setLayoutVersion] = useState(0);
    const [previews, setPreviewState] = useState([]);
    const [highlightNoteId, setHighlightNoteId] = useState(null);
    const [notice, setNotice] = useState('');
    const [railScale, setRailScale] = useState(DEFAULT_RAIL_SCALE);
    const [hoverRailRatio, setHoverRailRatio] = useState(null);
    const [zoomNotice, setZoomNotice] = useState('');
    const [openClusterId, setOpenClusterId] = useState(null);
    const openTimer = useRef(null);
    const pendingOpenNoteId = useRef(null);
    const closeTimer = useRef(null);
    const previewExitTimers = useRef(new Map());
    const previewExitTokens = useRef(new Map());
    const previewSnapTimers = useRef(new Map());
    const highlightTimer = useRef(null);
    const noticeTimer = useRef(null);
    const pointerFrame = useRef(null);
    const latestPointer = useRef(null);
    const railTrackRef = useRef(null);
    const wheelFrame = useRef(null);
    const pendingWheel = useRef({deltaY:0});
    const zoomNoticeTimer = useRef(null);
    const previousMagnification = useRef(1);
    const pageSession = useRef(pageKey);
    const clusterButtonRefs = useRef(new Map());
    const focusSubtrackOnOpen = useRef(false);
    const previewsRef = useRef([]);
    const previewAppearanceSequence = useRef(0);
    const previewNodes = useRef(new Map());
    const previewSizeCache = useRef(new Map());
    const previewEditViewportHeights = useRef(new Map());
    const previewDrag = useRef(null);
    const previewVisibilityGrace = useRef(new Map());
    const previewVisibilityTimer = useRef(null);
    const viewportBounds = useMemo(() => getViewportBounds(window), [layoutVersion]);

    const locatedNotes = useMemo(() => {
        return notes.map(note => ({
            ...note,
            progress:noteProgress(note.target),
            inViewport:targetIsInViewport(note.target, viewportBounds),
        }));
    }, [notes, layoutVersion, viewportBounds]);

    const documentViewport = useMemo(() => viewportDocumentRange(), [layoutVersion]);
    const railMapping = useMemo(
        () => createGlobalRailMapping(railScale, documentViewport),
        [railScale, documentViewport],
    );
    const fallbackTrackHeight = Math.max(80, viewportBounds.height - (unmountedCount > 0 ? 202 : 168));
    const trackHeight = railTrackRef.current?.clientHeight || fallbackTrackHeight;
    const positionedNotes = useMemo(() => locatedNotes.map(note => ({
        ...note,
        railProgress:mapProgress(note.progress, railMapping),
        railVisibility:classifyRailProgress(note.progress, railMapping),
    })), [locatedNotes, railMapping]);
    const markerGroups = useMemo(
        () => clusterNoteMarkers(positionedNotes, trackHeight, touchMode ? 20 : 12),
        [positionedNotes, trackHeight, touchMode],
    );

    const highlightNote = locatedNotes.find(note => note.noteid === highlightNoteId) ?? null;
    const scaleChanged = railMapping.magnification > 1.0001;
    const atMaximumMagnification = railMapping.magnification >= railMapping.maximumMagnification - .0001;
    const viewportWindow = useMemo(() => {
        return mapViewportRange(documentViewport, railMapping, 22 / trackHeight);
    }, [railMapping, documentViewport, expanded, trackHeight]);

    const clearOpenTimer = () => {
        if(openTimer.current !== null) window.clearTimeout(openTimer.current);
        openTimer.current = null;
        pendingOpenNoteId.current = null;
    };
    const clearCloseTimer = () => {
        if(closeTimer.current !== null) window.clearTimeout(closeTimer.current);
        closeTimer.current = null;
    };
    const updatePreviews = updater => {
        const current = previewsRef.current;
        const next = typeof updater === 'function' ? updater(current) : updater;
        previewsRef.current = next;
        setPreviewState(next);
    };
    const clearPreviewExitTimer = noteid => {
        const timer = previewExitTimers.current.get(noteid);
        if(timer !== undefined) window.clearTimeout(timer);
        previewExitTimers.current.delete(noteid);
        previewExitTokens.current.delete(noteid);
    };
    const clearAllPreviewExitTimers = () => {
        previewExitTimers.current.forEach(timer => window.clearTimeout(timer));
        previewExitTimers.current.clear();
        previewExitTokens.current.clear();
    };
    const commitPreview = (note, source, {editing = false, focusEditor = false} = {}) => {
        updatePreviews(current => {
            const existing = current.find(preview => preview.noteid === note.noteid);
            if(existing){
                const restarting = existing.phase === 'exiting';
                clearPreviewExitTimer(note.noteid);
                return current.map(preview => preview.noteid === note.noteid
                    ? {
                        ...preview,
                        source,
                        phase:'visible',
                        ...(restarting ? {
                            appearanceId:++previewAppearanceSequence.current,
                            detached:false,
                            dragging:false,
                            snapping:false,
                            manualPosition:null,
                        } : {}),
                        ...(editing ? {editing:true, focusEditor, draft:note.comment ?? ''} : {}),
                    }
                    : preview);
            }
            return [...current, {
                noteid:note.noteid,
                source,
                phase:'visible',
                appearanceId:++previewAppearanceSequence.current,
                pinned:false,
                detached:false,
                dragging:false,
                snapping:false,
                manualPosition:null,
                editing,
                focusEditor:editing && focusEditor,
                draft:editing ? note.comment ?? '' : '',
            }];
        });
    };
    const finishPreviewExit = (noteid, token) => {
        if(previewExitTokens.current.get(noteid) !== token) return;
        previewExitTokens.current.delete(noteid);
        previewExitTimers.current.delete(noteid);
        const snapTimer = previewSnapTimers.current.get(noteid);
        if(snapTimer !== undefined) window.clearTimeout(snapTimer);
        previewSnapTimers.current.delete(noteid);
        updatePreviews(current => current.filter(preview => preview.noteid !== noteid));
    };
    const beginPreviewExit = (noteid, {freezePosition = null} = {}) => {
        if(!noteid) return;
        const snapTimer = previewSnapTimers.current.get(noteid);
        if(snapTimer !== undefined) window.clearTimeout(snapTimer);
        previewSnapTimers.current.delete(noteid);
        const nodeRect = previewNodes.current.get(noteid)?.getBoundingClientRect();
        const stablePosition = freezePosition ?? (nodeRect ? {left:nodeRect.left, top:nodeRect.top} : null);
        updatePreviews(current => current.map(preview => preview.noteid === noteid
            ? {
                ...preview,
                source:null,
                phase:'exiting',
                ...(stablePosition ? {detached:true, manualPosition:stablePosition} : {}),
            }
            : preview));
        clearPreviewExitTimer(noteid);
        const token = Symbol(noteid);
        previewExitTokens.current.set(noteid, token);
        previewExitTimers.current.set(
            noteid,
            window.setTimeout(() => finishPreviewExit(noteid, token), PREVIEW_EXIT_DURATION),
        );
    };
    const openPreview = (note, source, delayed = false, {editing = false, focusEditor = false} = {}) => {
        clearCloseTimer();
        const apply = () => {
            const existing = previewsRef.current.find(preview => preview.noteid === note.noteid);
            if(existing){
                if(existing.pinned && !editing) return;
                const otherTransient = [...previewsRef.current].reverse().find(preview => (
                    !preview.pinned
                    && preview.phase !== 'exiting'
                    && preview.noteid !== note.noteid
                ));
                if(otherTransient){
                    if(otherTransient.editing) return;
                    beginPreviewExit(otherTransient.noteid);
                }
                clearPreviewExitTimer(note.noteid);
                updatePreviews(current => current.map(preview => preview.noteid === note.noteid
                    ? {
                        ...preview,
                        phase:'visible',
                        source,
                        ...(preview.phase === 'exiting' ? {
                            appearanceId:++previewAppearanceSequence.current,
                            detached:false,
                            dragging:false,
                            snapping:false,
                            manualPosition:null,
                        } : {}),
                        ...(editing ? {editing:true, focusEditor, draft:note.comment ?? ''} : {}),
                    }
                    : preview));
                return;
            }
            const transient = [...previewsRef.current].reverse().find(preview => (
                !preview.pinned && preview.phase !== 'exiting'
            ));
            if(transient){
                if(transient.editing) return;
                beginPreviewExit(transient.noteid);
            }
            commitPreview(note, source, {editing, focusEditor});
        };
        if(delayed){
            if(openTimer.current !== null && pendingOpenNoteId.current === note.noteid) return;
            clearOpenTimer();
            pendingOpenNoteId.current = note.noteid;
            openTimer.current = window.setTimeout(() => {
                openTimer.current = null;
                pendingOpenNoteId.current = null;
                apply();
            }, PREVIEW_DELAY);
        }else{
            clearOpenTimer();
            apply();
        }
    };
    const closePreview = (force = false, noteid = null) => {
        clearOpenTimer();
        clearCloseTimer();
        const apply = () => {
            const preview = previewsRef.current.find(item => item.noteid === noteid)
                ?? [...previewsRef.current].reverse().find(item => !item.pinned && item.phase !== 'exiting');
            if(!preview || (!force && (preview.pinned || preview.snapping || preview.editing || preview.source === 'locked'))) return;
            previewEditViewportHeights.current.delete(preview.noteid);
            const rect = preview.detached
                ? previewNodes.current.get(preview.noteid)?.getBoundingClientRect()
                : null;
            beginPreviewExit(preview.noteid, {
                freezePosition:rect ? {left:rect.left, top:rect.top} : null,
            });
        };
        if(force) apply();
        else closeTimer.current = window.setTimeout(apply, PREVIEW_CLOSE_DELAY);
    };
    const highlight = (note, {persistent = false} = {}) => {
        if(highlightTimer.current !== null) window.clearTimeout(highlightTimer.current);
        highlightTimer.current = null;
        setHighlightNoteId(note.noteid);
        if(!persistent){
            highlightTimer.current = window.setTimeout(() => setHighlightNoteId(null), 1800);
        }
    };
    const locateNote = note => {
        if(!scrollToTarget(note.target)) return false;
        previewVisibilityGrace.current.set(note.noteid, Date.now() + 900);
        if(previewVisibilityTimer.current !== null) window.clearTimeout(previewVisibilityTimer.current);
        previewVisibilityTimer.current = window.setTimeout(() => {
            previewVisibilityTimer.current = null;
            setLayoutVersion(version => version + 1);
        }, 920);
        highlight(note);
        return true;
    };
    const jumpToNote = (note, {lockPreview = true} = {}) => {
        if(!locateNote(note)) return false;
        openPreview(note, lockPreview ? 'locked' : 'target');
        return true;
    };
    const activatePreviewPin = (noteid, {detached = false} = {}) => {
        clearOpenTimer();
        clearCloseTimer();
        clearPreviewExitTimer(noteid);
        const snapTimer = previewSnapTimers.current.get(noteid);
        if(snapTimer !== undefined) window.clearTimeout(snapTimer);
        previewSnapTimers.current.delete(noteid);
        updatePreviews(current => current.map(preview => preview.noteid === noteid
            ? {...preview, phase:'visible', pinned:true, detached:detached || preview.detached, snapping:false}
            : preview));
    };
    const togglePreviewPin = noteid => {
        const preview = previewsRef.current.find(item => item.noteid === noteid);
        if(!preview) return;
        if(preview.pinned){
            const note = locatedNotes.find(item => item.noteid === noteid);
            if(!note || !targetIsInViewport(note.target)){
                const rect = previewNodes.current.get(noteid)?.getBoundingClientRect();
                beginPreviewExit(noteid, {freezePosition:rect ? {left:rect.left, top:rect.top} : preview.manualPosition});
                return;
            }
            const otherTransient = [...previewsRef.current].reverse().find(item => (
                !item.pinned && item.phase !== 'exiting' && item.noteid !== noteid
            ));
            if(otherTransient) beginPreviewExit(otherTransient.noteid);
            updatePreviews(current => current.map(item => item.noteid === noteid
                ? {...item, pinned:false, detached:false, manualPosition:null, source:'target'}
                : item));
            return;
        }
        activatePreviewPin(noteid);
    };
    const adaptivePreviewPlacement = (note, width, height, occupiedRects = []) => {
        const rightInset = touchMode ? 72 : 82;
        const viewport = getViewportBounds(window);
        return placePreviewAroundTarget(
            targetRects(note.target),
            {width, height},
            {
                left:viewport.left + 12,
                top:viewport.top + 12,
                right:Math.max(viewport.left + 13, viewport.right - rightInset),
                bottom:Math.max(viewport.top + 13, viewport.bottom - 12),
            },
            {
                preferredSides:touchMode
                    ? ['below', 'above', 'right', 'left']
                    : ['right', 'left', 'below', 'above'],
                occupiedRects,
            },
        );
    };
    const startInlineEdit = (note, {focusEditor = false, synchronous = false} = {}) => {
        if(!touchMode) return;
        if(iosSafari){
            previewEditViewportHeights.current.set(
                note.noteid,
                Number(window.visualViewport?.height) || window.innerHeight,
            );
        }
        const openEditor = () => openPreview(note, 'touch-edit', false, {editing:true, focusEditor});
        if(synchronous) flushSync(openEditor);
        else openEditor();
    };
    const changeInlineDraft = (noteid, draft) => {
        updatePreviews(current => current.map(preview => preview.noteid === noteid
            ? {...preview, draft}
            : preview));
    };
    const finishInlineEdit = note => {
        const preview = previewsRef.current.find(item => item.noteid === note.noteid);
        if(!preview?.editing) return;
        document.activeElement?.blur?.();
        previewEditViewportHeights.current.delete(note.noteid);
        onSaveNote(note, preview.draft ?? '');
        updatePreviews(current => current.map(item => item.noteid === note.noteid
            ? {...item, editing:false, focusEditor:false, source:'touch'}
            : item));
    };
    const deleteInlineNote = note => {
        onDeleteNote(note);
        closePreview(true, note.noteid);
    };
    const handlePreviewPointerDown = (event, noteid) => {
        if(event.button !== 0 || event.target.closest?.('button, .libernote-preview-inline-editor')) return;
        const rect = previewNodes.current.get(noteid)?.getBoundingClientRect();
        if(!rect) return;
        previewDrag.current = {
            noteid,
            pointerId:event.pointerId,
            startX:event.clientX,
            startY:event.clientY,
            startLeft:rect.left,
            startTop:rect.top,
            dragged:false,
        };
        event.currentTarget.setPointerCapture?.(event.pointerId);
    };
    const handlePreviewPointerMove = event => {
        const drag = previewDrag.current;
        if(!drag || drag.pointerId !== event.pointerId) return;
        const deltaX = event.clientX - drag.startX;
        const deltaY = event.clientY - drag.startY;
        if(!drag.dragged && Math.hypot(deltaX, deltaY) < PREVIEW_DRAG_THRESHOLD) return;
        if(!drag.dragged){
            drag.dragged = true;
            activatePreviewPin(drag.noteid, {detached:true});
            updatePreviews(current => current.map(preview => preview.noteid === drag.noteid
                ? {...preview, dragging:true}
                : preview));
            const note = locatedNotes.find(item => item.noteid === drag.noteid);
            if(note) highlight(note, {persistent:true});
        }
        const rect = previewNodes.current.get(drag.noteid)?.getBoundingClientRect();
        const width = rect?.width ?? 300;
        const height = rect?.height ?? 180;
        const viewport = getViewportBounds(window);
        const manualPosition = {
            left:Math.max(viewport.left + 8, Math.min(viewport.right - width - 8, drag.startLeft + deltaX)),
            top:Math.max(viewport.top + 8, Math.min(viewport.bottom - height - 8, drag.startTop + deltaY)),
        };
        updatePreviews(current => current.map(preview => preview.noteid === drag.noteid
            ? {...preview, manualPosition}
            : preview));
        event.preventDefault();
    };
    const handlePreviewPointerUp = event => {
        const drag = previewDrag.current;
        if(!drag || drag.pointerId !== event.pointerId) return;
        previewDrag.current = null;
        event.currentTarget.releasePointerCapture?.(event.pointerId);
        const previewElementRect = previewNodes.current.get(drag.noteid)?.getBoundingClientRect();
        const preview = previewsRef.current.find(item => item.noteid === drag.noteid);
        const previewRect = preview?.manualPosition && previewElementRect
            ? {
                left:preview.manualPosition.left,
                right:preview.manualPosition.left + previewElementRect.width,
                top:preview.manualPosition.top,
                bottom:preview.manualPosition.top + previewElementRect.height,
            }
            : previewElementRect;
        const note = locatedNotes.find(item => item.noteid === drag.noteid);
        const shouldSnap = drag.dragged
            && previewRect
            && note?.inViewport
            && targetRects(note.target).some(rect => rectDistance(previewRect, rect) <= PREVIEW_SNAP_DISTANCE);
        let snapPosition = null;
        if(shouldSnap && previewElementRect){
            const placement = adaptivePreviewPlacement(note, previewElementRect.width, previewElementRect.height);
            snapPosition = {left:placement.left, top:placement.top};
        }
        updatePreviews(current => current.map(preview => preview.noteid === drag.noteid
            ? {
                ...preview,
                dragging:false,
                ...(shouldSnap ? {
                    pinned:false,
                    detached:true,
                    snapping:true,
                    manualPosition:snapPosition,
                    source:'target',
                } : {}),
            }
            : preview));
        if(shouldSnap){
            const previousTimer = previewSnapTimers.current.get(drag.noteid);
            if(previousTimer !== undefined) window.clearTimeout(previousTimer);
            previewSnapTimers.current.set(drag.noteid, window.setTimeout(() => {
                previewSnapTimers.current.delete(drag.noteid);
                updatePreviews(current => current.map(item => item.noteid === drag.noteid
                    ? {...item, detached:false, snapping:false, manualPosition:null}
                    : item));
            }, PREVIEW_SNAP_DURATION));
        }
        if(highlightTimer.current !== null) window.clearTimeout(highlightTimer.current);
        highlightTimer.current = window.setTimeout(() => setHighlightNoteId(null), shouldSnap ? 900 : 260);
    };
    const resetScale = () => setRailScale(DEFAULT_RAIL_SCALE);
    const adjustScale = direction => {
        setRailScale(state => {
            const viewport = viewportDocumentRange();
            const mapping = createGlobalRailMapping(state, viewport);
            const factor = direction === 'in' ? BUTTON_ZOOM_FACTOR : 1 / BUTTON_ZOOM_FACTOR;
            const next = createGlobalRailMapping({magnification:mapping.magnification * factor}, viewport);
            return {magnification:next.magnification};
        });
    };

    const toggleCluster = (group, event) => {
        focusSubtrackOnOpen.current = event.detail === 0;
        setOpenClusterId(clusterId => clusterId === group.id ? null : group.id);
    };

    const closeCluster = ({restoreFocus = true} = {}) => {
        const clusterId = openClusterId;
        setOpenClusterId(null);
        if(restoreFocus && clusterId){
            window.requestAnimationFrame(() => clusterButtonRefs.current.get(clusterId)?.focus());
        }
    };

    const railRatioFromEvent = event => {
        const rect = railTrackRef.current?.getBoundingClientRect();
        if(!rect || rect.height <= 0) return .5;
        return Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
    };

    const handleTrackKeyDown = event => {
        if(event.key === '+' || event.key === '='){
            event.preventDefault();
            adjustScale('in');
            return;
        }
        if(event.key === '-'){
            event.preventDefault();
            adjustScale('out');
            return;
        }
        if(event.key === '0'){
            event.preventDefault();
            resetScale();
            return;
        }
        const direction = ['ArrowUp', 'ArrowLeft'].includes(event.key)
            ? -1
            : ['ArrowDown', 'ArrowRight'].includes(event.key) ? 1 : 0;
        if(!direction || !scaleChanged) return;
        event.preventDefault();
        window.scrollBy({top:window.innerHeight * .2 * direction, behavior:'auto'});
    };

    useEffect(() => {
        const track = railTrackRef.current;
        if(!track) return undefined;
        const onWheel = event => {
            event.preventDefault();
            event.stopPropagation();
            pendingWheel.current.deltaY += event.deltaY;
            if(wheelFrame.current !== null) return;
            wheelFrame.current = window.requestAnimationFrame(() => {
                wheelFrame.current = null;
                const pending = pendingWheel.current;
                pendingWheel.current = {deltaY:0};
                setRailScale(state => zoomGlobalRail(state, pending.deltaY, viewportDocumentRange()));
            });
        };
        track.addEventListener('wheel', onWheel, {passive:false});
        return () => {
            track.removeEventListener('wheel', onWheel);
            if(wheelFrame.current !== null) window.cancelAnimationFrame(wheelFrame.current);
            wheelFrame.current = null;
        };
    }, []);

    useEffect(() => {
        if(Math.abs(previousMagnification.current - railMapping.magnification) < .001) return;
        previousMagnification.current = railMapping.magnification;
        const label = `${Number(railMapping.magnification.toFixed(1))}×`;
        setZoomNotice(label);
        if(zoomNoticeTimer.current !== null) window.clearTimeout(zoomNoticeTimer.current);
        zoomNoticeTimer.current = window.setTimeout(() => setZoomNotice(''), 900);
    }, [railMapping.magnification]);

    useEffect(() => {
        if(pageSession.current === pageKey) return;
        pageSession.current = pageKey;
        setRailScale(DEFAULT_RAIL_SCALE);
        setOpenClusterId(null);
        clearAllPreviewExitTimers();
        previewSnapTimers.current.forEach(timer => window.clearTimeout(timer));
        previewSnapTimers.current.clear();
        previewAppearanceSequence.current = 0;
        updatePreviews([]);
    }, [pageKey]);

    const previewModeSignature = previews
        .map(preview => `${preview.noteid}:${preview.appearanceId}:${preview.editing}`)
        .join('|');
    useLayoutEffect(() => {
        previews.forEach(preview => previewSizeCache.current.delete(preview.noteid));
        if(previews.length > 0) setLayoutVersion(version => version + 1);
        return undefined;
        // Re-measure only when a preview opens, closes, or changes edit mode.
        // Draft changes deliberately do not participate in this signature.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [previewModeSignature]);

    useEffect(() => {
        previewsRef.current.forEach(preview => {
            if(preview.pinned || preview.editing || preview.phase === 'exiting') return;
            const note = locatedNotes.find(item => item.noteid === preview.noteid);
            const graceUntil = previewVisibilityGrace.current.get(preview.noteid) ?? 0;
            if(note?.inViewport || Date.now() < graceUntil) return;
            beginPreviewExit(preview.noteid);
        });
    }, [locatedNotes, previews]);

    useEffect(() => {
        if(!expanded) return undefined;
        const frame = window.requestAnimationFrame(() => setLayoutVersion(version => version + 1));
        return () => window.cancelAnimationFrame(frame);
    }, [expanded, unmountedCount]);

    useEffect(() => {
        let frame = null;
        let iosScrollTimer = null;
        const update = () => {
            if(frame !== null) return;
            frame = window.requestAnimationFrame(() => {
                frame = null;
                setLayoutVersion(version => version + 1);
            });
        };
        const updateAfterIOSScroll = () => {
            if(iosScrollTimer !== null) return;
            iosScrollTimer = window.setTimeout(() => {
                iosScrollTimer = null;
                update();
            }, IOS_SCROLL_LAYOUT_INTERVAL);
        };
        const updateIOSOverlay = () => {
            // Document-attached note affordances deliberately use the slower
            // compositor-friendly path. A keyboard editor is fixed to the
            // visual viewport and must follow its offset every animation frame.
            if(previewsRef.current.some(preview => preview.editing)) update();
            else updateAfterIOSScroll();
        };
        const onScroll = event => {
            const documentScroll = event.target === document
                || event.target === window
                || event.target === document.documentElement
                || event.target === document.body;
            if(iosSafari && documentScroll) updateIOSOverlay();
            else update();
        };
        const onResize = () => {
            previewSizeCache.current.clear();
            update();
        };
        const resizeObserver = globalThis.ResizeObserver
            ? new globalThis.ResizeObserver(onResize)
            : null;
        resizeObserver?.observe(document.documentElement);
        window.addEventListener('scroll', onScroll, true);
        const unsubscribeViewport = subscribeToViewport(
            window,
            iosSafari ? updateIOSOverlay : update,
        );
        return () => {
            resizeObserver?.disconnect();
            window.removeEventListener('scroll', onScroll, true);
            unsubscribeViewport();
            if(frame !== null) window.cancelAnimationFrame(frame);
            if(iosScrollTimer !== null) window.clearTimeout(iosScrollTimer);
        };
    }, [iosSafari]);

    useEffect(() => {
        if(!proximityEnabled) return undefined;
        const inspectPointer = () => {
            pointerFrame.current = null;
            const point = latestPointer.current;
            if(!point) return;
            const transient = [...previewsRef.current].reverse().find(preview => (
                !preview.pinned && preview.phase !== 'exiting'
            ));
            if(transient?.source === 'locked') return;
            const note = [...locatedNotes].reverse().find(item => (
                commentToPlainText(item.comment)
                && targetRects(item.target).some(rect => containsPoint(rect, point.x, point.y))
            ));
            if(note){
                if(transient?.noteid === note.noteid && transient.phase === 'visible'){
                    clearCloseTimer();
                    if(transient.source !== 'target') openPreview(note, 'target');
                }else{
                    openPreview(note, 'target', Boolean(transient && transient.noteid !== note.noteid));
                }
            }else{
                clearOpenTimer();
                if(transient?.source === 'target') closePreview();
            }
        };
        const onPointerMove = event => {
            if(event.target?.closest?.('#libernote-interact-layer')) return;
            latestPointer.current = {x:event.clientX, y:event.clientY};
            if(pointerFrame.current === null){
                pointerFrame.current = window.requestAnimationFrame(inspectPointer);
            }
        };
        document.addEventListener('pointermove', onPointerMove, true);
        return () => {
            document.removeEventListener('pointermove', onPointerMove, true);
            if(pointerFrame.current !== null) window.cancelAnimationFrame(pointerFrame.current);
        };
    }, [locatedNotes, proximityEnabled, previews]);

    useEffect(() => {
        if(!touchMode) return undefined;
        const dismissTransientPreview = event => {
            if(event.target?.closest?.('#libernote-interact-layer')) return;
            const transient = [...previewsRef.current].reverse().find(preview => (
                !preview.pinned && preview.phase !== 'exiting'
            ));
            if(transient) closePreview(false, transient.noteid);
        };
        document.addEventListener('pointerdown', dismissTransientPreview, true);
        return () => document.removeEventListener('pointerdown', dismissTransientPreview, true);
    }, [touchMode, previews]);

    useLayoutEffect(() => {
        if(!touchMode || !iosSafari || !editRequest?.noteid) return;
        const note = locatedNotes.find(item => item.noteid === editRequest.noteid);
        if(!note) return;
        // A layout effect reached from Editor's pointer-event flush keeps the
        // focus call inside iOS Safari's transient user activation. A passive
        // effect focuses visually but arrives too late to summon the keyboard.
        startInlineEdit(note, {focusEditor:true});
        onEditRequestHandled(editRequest.requestId);
    }, [touchMode, iosSafari, editRequest?.requestId, locatedNotes]);

    useEffect(() => {
        if(!touchMode || iosSafari || !editRequest?.noteid) return;
        const note = locatedNotes.find(item => item.noteid === editRequest.noteid);
        if(!note) return;
        startInlineEdit(note);
        onEditRequestHandled(editRequest.requestId);
    }, [touchMode, iosSafari, editRequest?.requestId, locatedNotes]);

    useEffect(() => {
        if(!focusNoteId || !navigationReady) return;
        const note = locatedNotes.find(item => item.noteid === focusNoteId);
        if(note){
            jumpToNote(note);
        }else{
            setNotice('这条笔记当前无法在页面中定位');
            if(noticeTimer.current !== null) window.clearTimeout(noticeTimer.current);
            noticeTimer.current = window.setTimeout(() => setNotice(''), 3200);
        }
        onFocusHandled(focusNoteId);
    }, [focusNoteId, navigationReady, locatedNotes]);

    useEffect(() => {
        if(!openClusterId || !focusSubtrackOnOpen.current) return;
        focusSubtrackOnOpen.current = false;
        const frame = window.requestAnimationFrame(() => {
            document.querySelector('.libernote-note-rail-subtrack button')?.focus();
        });
        return () => window.cancelAnimationFrame(frame);
    }, [openClusterId]);

    useEffect(() => {
        const onKeyDown = event => {
            if(event.key !== 'Escape') return;
            if(openClusterId) closeCluster();
            else{
                const preview = [...previewsRef.current].reverse().find(item => (
                    !item.pinned && item.phase !== 'exiting'
                ))
                    ?? previewsRef.current.at(-1);
                if(preview) closePreview(true, preview.noteid);
            }
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [openClusterId]);

    useEffect(() => () => {
        clearOpenTimer();
        clearCloseTimer();
        clearAllPreviewExitTimers();
        if(highlightTimer.current !== null) window.clearTimeout(highlightTimer.current);
        if(noticeTimer.current !== null) window.clearTimeout(noticeTimer.current);
        if(zoomNoticeTimer.current !== null) window.clearTimeout(zoomNoticeTimer.current);
        if(previewVisibilityTimer.current !== null) window.clearTimeout(previewVisibilityTimer.current);
    }, []);

    const previewModels = previews.map(preview => ({
        preview,
        note:locatedNotes.find(note => note.noteid === preview.noteid),
    })).filter(model => model.note);
    const previewLayouts = new Map();
    const visualViewportEditingIds = new Set();
    const viewportFixedPinnedIds = new Set();
    const occupiedPreviewRects = [];
    previewModels
        .filter(({preview}) => !preview.detached || (iosSafari && preview.editing))
        .sort((left, right) => left.note.progress - right.note.progress)
        .forEach(({preview, note}) => {
            const node = previewNodes.current.get(note.noteid);
            const sizeSignature = `${preview.appearanceId}:${preview.editing}:${expanded}:${touchMode}`;
            const cachedSize = previewSizeCache.current.get(note.noteid);
            const width = cachedSize?.signature === sizeSignature
                ? cachedSize.width
                : node?.offsetWidth ?? Math.min(340, viewportBounds.width - (touchMode ? 96 : 118));
            const height = cachedSize?.signature === sizeSignature
                ? cachedSize.height
                : preview.editing
                    ? 430
                    : node?.offsetHeight ?? 220;
            if(node && cachedSize?.signature !== sizeSignature){
                previewSizeCache.current.set(note.noteid, {signature:sizeSignature, width, height});
            }
            const editViewportHeight = previewEditViewportHeights.current.get(note.noteid)
                ?? window.innerHeight;
            const useVisualViewportLayout = iosSafari && preview.editing;
            const usePinnedViewportLayout = iosSafari
                && preview.pinned
                && !preview.detached
                && !note.inViewport;
            const keyboardSafeHeight = useVisualViewportLayout
                ? Math.max(1, Math.min(
                    Math.max(1, viewportBounds.height - IOS_KEYBOARD_ACCESSORY_INSET),
                    Math.max(
                        IOS_KEYBOARD_MIN_EDITOR_HEIGHT,
                        editViewportHeight * IOS_KEYBOARD_SAFE_HEIGHT_RATIO - IOS_KEYBOARD_ACCESSORY_INSET,
                    ),
                ))
                : viewportBounds.height;
            const keyboardSafeLeft = viewportBounds.left + (useVisualViewportLayout ? 8 : 12);
            const keyboardSafeRight = viewportBounds.right - (useVisualViewportLayout ? 8 : (touchMode ? 72 : 12));
            const keyboardSafeWidth = Math.max(1, keyboardSafeRight - keyboardSafeLeft);
            const renderedWidth = useVisualViewportLayout
                ? keyboardSafeWidth
                : width;
            const renderedHeight = useVisualViewportLayout
                ? Math.max(1, keyboardSafeHeight - 12)
                : height;
            if(useVisualViewportLayout) visualViewportEditingIds.add(note.noteid);
            if(usePinnedViewportLayout) viewportFixedPinnedIds.add(note.noteid);
            const placement = useVisualViewportLayout
                ? {
                    left:keyboardSafeLeft,
                    top:viewportBounds.top + 8,
                }
                : adaptivePreviewPlacement(note, width, height, occupiedPreviewRects);
            const useDocumentCoordinates = iosSafari
                && !preview.detached
                && !useVisualViewportLayout
                && !usePinnedViewportLayout;
            previewLayouts.set(note.noteid, {
                left:placement.left + (useDocumentCoordinates ? window.scrollX : 0),
                right:'auto',
                top:placement.top + (useDocumentCoordinates ? window.scrollY : 0),
                ...(useVisualViewportLayout ? {
                    width:renderedWidth,
                    height:renderedHeight,
                    maxHeight:renderedHeight,
                } : {}),
            });
            occupiedPreviewRects.push({
                left:placement.left,
                top:placement.top,
                right:placement.left + width,
                bottom:placement.top + height,
                width,
                height,
            });
        });
    previewModels.filter(({preview}) => (
        preview.detached && !(iosSafari && preview.editing)
    )).forEach(({preview, note}) => {
        previewLayouts.set(note.noteid, preview.manualPosition
            ? {left:preview.manualPosition.left, right:'auto', top:preview.manualPosition.top}
            : {top:viewportBounds.top + 12});
    });
    const highlightRects = highlightNote ? targetRects(highlightNote.target) : [];
    const dragHighlightActive = previews.some(preview => (
        preview.dragging && preview.noteid === highlightNoteId
    ));
    const touchPinModels = touchMode ? locatedNotes.flatMap(note => {
        if(!commentToPlainText(note.comment)) return [];
        const rect = targetRects(note.target).find(item => (
            item.width > 0
            && item.height > 0
            && item.bottom > viewportBounds.top
            && item.top < viewportBounds.bottom
            && item.right > viewportBounds.left
            && item.left < viewportBounds.right
        ));
        if(!rect) return [];
        return [{
            note,
            position:iosSafari ? {
                left:rect.left + window.scrollX - 22,
                top:rect.bottom + window.scrollY - 22,
            } : {
                left:Math.max(viewportBounds.left + 8, Math.min(viewportBounds.right - 48, rect.left - 22)),
                top:Math.max(viewportBounds.top + 8, Math.min(viewportBounds.bottom - 48, rect.bottom - 22)),
            },
        }];
    }) : [];
    const openCluster = markerGroups.find(group => group.id === openClusterId) ?? null;
    const trackRect = railTrackRef.current?.getBoundingClientRect();
    const subtrackHeight = openCluster
        ? Math.min(
            Math.max(56, trackHeight - 8),
            Math.max(66, openCluster.notes.length * (touchMode ? 36 : 28) + 14),
        )
        : 66;
    const trackTop = trackRect?.top ?? 72;
    const renderedTrackHeight = trackRect?.height ?? trackHeight;
    const subtrackTop = openCluster
        ? Math.max(
            trackTop + 4,
            Math.min(
                trackTop + renderedTrackHeight - subtrackHeight - 4,
                trackTop + openCluster.railProgress * renderedTrackHeight - subtrackHeight / 2,
            ),
        )
        : trackTop;
    const zoomNoticeTop = Math.max(viewportBounds.top + 12, Math.min(
        viewportBounds.bottom - 24,
        (trackRect?.top ?? 72)
            + ((viewportWindow.start + viewportWindow.end) / 2) * (trackRect?.height ?? trackHeight),
    ));

    return <>
        <aside
            className={`libernote-note-rail libernote-note-navigation-surface${expanded ? ' libernote-note-rail-expanded' : ''}${unmountedCount > 0 ? ' libernote-note-rail-has-footer' : ''}${touchMode ? ' libernote-note-rail-touch' : ''}`}
            aria-label="页内笔记导航"
            aria-hidden={!expanded}
            onMouseEnter={onInteractionEnter}
            onMouseLeave={onInteractionLeave}
            onMouseOver={onInteractionEvent}
            onMouseMove={onInteractionEvent}
            onClick={onInteractionEvent}
            onPointerDown={touchMode ? onInteractionEvent : undefined}
        >
            {expanded && <header>
                {(touchMode ? ['in', 'reset', 'out'] : ['out', 'reset', 'in']).map(control => {
                    if(control === 'reset') return <button
                        type="button"
                        className="libernote-note-rail-reset"
                        aria-label="还原轨道比例尺"
                        title="还原为 1×"
                        disabled={!scaleChanged}
                        onClick={resetScale}
                        key={control}
                    ><ArrowCounterClockwise size={13} /></button>;
                    const zoomIn = control === 'in';
                    const Icon = zoomIn ? Plus : Minus;
                    return <button
                        type="button"
                        className="libernote-note-rail-zoom"
                        aria-label={`${zoomIn ? '放大' : '缩小'}轨道比例尺`}
                        title={`${zoomIn ? '放大' : '缩小'}比例尺`}
                        disabled={zoomIn ? atMaximumMagnification : !scaleChanged}
                        onClick={() => adjustScale(control)}
                        key={control}
                    ><Icon size={12} weight="bold" /></button>;
                })}
            </header>}
            <div
                ref={railTrackRef}
                className="libernote-note-rail-track"
                role="region"
                aria-label="笔记位置比例尺，向上滚轮放大，向下滚轮缩小"
                title="向上滚轮放大，向下滚轮缩小"
                aria-hidden={!expanded}
                tabIndex={expanded ? 0 : -1}
                data-scale-magnification={railMapping.magnification.toFixed(3)}
                data-document-start={railMapping.documentStart.toFixed(4)}
                data-document-end={railMapping.documentEnd.toFixed(4)}
                onKeyDown={handleTrackKeyDown}
                onPointerMove={event => setHoverRailRatio(railRatioFromEvent(event))}
                onPointerLeave={() => setHoverRailRatio(null)}
            >
                {hoverRailRatio !== null && <div
                    className="libernote-note-rail-locator"
                    style={{top:`${hoverRailRatio * 100}%`}}
                    aria-hidden="true"
                />}
                <div
                    className="libernote-note-rail-viewport"
                    data-viewport-start={viewportWindow.start.toFixed(4)}
                    data-viewport-end={viewportWindow.end.toFixed(4)}
                    style={{
                        top:`${viewportWindow.start * 100}%`,
                        height:`${(viewportWindow.end - viewportWindow.start) * 100}%`,
                    }}
                    aria-hidden="true"
                />
                {markerGroups.map(group => {
                    if(group.notes.length === 1){
                        const note = group.notes[0];
                        return <button
                            type="button"
                            className="libernote-note-rail-marker"
                            key={note.noteid}
                            data-note-count="1"
                            data-rail-visibility={note.railVisibility}
                            aria-label={`${noteLabel(note)}，位于页面 ${Math.round(note.progress * 100)}%`}
                            style={{
                                top:`clamp(10px, ${note.railProgress * 100}%, calc(100% - 10px))`,
                                '--libernote-note-color':noteColor(note),
                            }}
                            tabIndex={expanded ? 0 : -1}
                            onMouseEnter={() => openPreview(note, 'rail')}
                            onMouseLeave={() => closePreview()}
                            onFocus={() => openPreview(note, 'rail')}
                            onBlur={() => closePreview()}
                            onClick={() => jumpToNote(note)}
                        ><span /></button>;
                    }
                    return <button
                        type="button"
                        className="libernote-note-rail-cluster"
                        key={group.id}
                        data-note-count={group.notes.length}
                        data-rail-visibility={group.notes.every(note => note.railVisibility === 'before')
                            ? 'before'
                            : group.notes.every(note => note.railVisibility === 'after') ? 'after' : 'visible'}
                        ref={element => {
                            if(element) clusterButtonRefs.current.set(group.id, element);
                            else clusterButtonRefs.current.delete(group.id);
                        }}
                        aria-label={`${group.notes.length} 条重叠笔记，展开子轨道`}
                        style={{top:`clamp(13px, ${group.railProgress * 100}%, calc(100% - 13px))`}}
                        tabIndex={expanded ? 0 : -1}
                        onClick={event => toggleCluster(group, event)}
                    >
                        {group.notes.slice(0, 3).map((note, index) => <span
                            key={note.noteid}
                            style={{'--libernote-note-color':noteColor(note), '--libernote-cluster-index':index}}
                        />)}
                        <strong>{group.notes.length}</strong>
                    </button>;
                })}
            </div>
            {expanded && unmountedCount > 0 && <footer>
                <button type="button" onClick={() => onOpenNotebook(true)}><ListBullets size={15} />{unmountedCount} 条未挂载</button>
            </footer>}
        </aside>

        {zoomNotice && <span
            className={`libernote-note-rail-magnification${touchMode ? ' libernote-note-rail-magnification-touch' : ''}`}
            style={{top:zoomNoticeTop}}
            aria-hidden="true"
        >{zoomNotice}</span>}

        <span className="libernote-visually-hidden" role="status" aria-live="polite">
            {zoomNotice ? `轨道比例尺 ${zoomNotice}` : ''}
        </span>

        {openCluster && <aside
            className={`libernote-note-rail-subtrack libernote-note-navigation-surface${touchMode ? ' libernote-note-rail-subtrack-touch' : ''}`}
            role="group"
            aria-label={`${openCluster.notes.length} 条重叠笔记子轨道`}
            style={{top:subtrackTop, height:subtrackHeight}}
            onMouseEnter={onInteractionEnter}
            onMouseLeave={onInteractionLeave}
            onMouseOver={onInteractionEvent}
            onMouseMove={onInteractionEvent}
            onClick={onInteractionEvent}
        >
            {openCluster.notes.map(note => <button
                    type="button"
                    key={note.noteid}
                    className="libernote-note-rail-subtrack-marker"
                    aria-label={`${noteLabel(note)}，位于页面 ${Math.round(note.progress * 100)}%`}
                    onClick={() => {
                        closeCluster({restoreFocus:false});
                        onInteractionExit();
                        jumpToNote(note);
                    }}
                >
                    <span style={{'--libernote-note-color':noteColor(note)}} aria-hidden="true" />
                </button>)}
        </aside>}

        {touchPinModels.map(({note, position}) => <button
            type="button"
            className={`libernote-touch-note-pin${previews.some(preview => preview.noteid === note.noteid) ? ' libernote-touch-note-pin-active' : ''}`}
            aria-label={`查看笔记：${noteLabel(note)}`}
            aria-expanded={previews.some(preview => preview.noteid === note.noteid)}
            data-noteid={note.noteid}
            data-preview-trigger-icon="article"
            key={note.noteid}
            style={{...position, '--libernote-note-color':noteColor(note)}}
            onPointerDown={event => event.stopPropagation()}
            onClick={event => {
                event.preventDefault();
                event.stopPropagation();
                openPreview(note, 'touch');
            }}
        >
            <span className="libernote-touch-note-pin-visual">
                <Article size={17} weight="bold" aria-hidden="true" />
            </span>
        </button>)}

        {previewModels.map(({preview, note}) => <aside
            key={`${note.noteid}:${preview.appearanceId}`}
            ref={element => {
                if(element) previewNodes.current.set(note.noteid, element);
                else previewNodes.current.delete(note.noteid);
            }}
            className={`libernote-desktop-note-preview${preview.phase === 'exiting' ? ' libernote-desktop-note-preview-closing' : ''}${preview.pinned ? ' libernote-desktop-note-preview-pinned' : ''}${preview.detached ? ' libernote-desktop-note-preview-detached' : ''}${preview.dragging ? ' libernote-desktop-note-preview-dragging' : ''}${preview.snapping ? ' libernote-desktop-note-preview-snapping' : ''}${preview.editing ? ' libernote-desktop-note-preview-editing' : ''}${visualViewportEditingIds.has(note.noteid) ? ' libernote-desktop-note-preview-visual-viewport' : ''}${viewportFixedPinnedIds.has(note.noteid) ? ' libernote-desktop-note-preview-viewport-fixed' : ''}${expanded && !preview.detached ? ' libernote-desktop-note-preview-rail-open' : ''}${touchMode ? ' libernote-desktop-note-preview-touch' : ''}`}
            role={touchMode ? 'dialog' : undefined}
            aria-modal={touchMode ? 'false' : undefined}
            aria-label={`笔记预览：${noteLabel(note)}`}
            data-preview-note-id={note.noteid}
            data-preview-appearance-id={preview.appearanceId}
            data-preview-phase={preview.phase}
            data-preview-pinned={preview.pinned ? 'true' : 'false'}
            data-preview-detached={preview.detached ? 'true' : 'false'}
            data-preview-snapping={preview.snapping ? 'true' : 'false'}
            data-preview-editing={preview.editing ? 'true' : 'false'}
            style={{...previewLayouts.get(note.noteid), '--libernote-note-color':noteColor(note)}}
            onMouseEnter={iosSafari ? undefined : clearCloseTimer}
            onMouseLeave={iosSafari ? undefined : () => {
                if(!preview.snapping) closePreview(false, note.noteid);
            }}
        >
            <header
                onPointerDown={event => handlePreviewPointerDown(event, note.noteid)}
                onPointerMove={handlePreviewPointerMove}
                onPointerUp={handlePreviewPointerUp}
                onPointerCancel={handlePreviewPointerUp}
                onLostPointerCapture={handlePreviewPointerUp}
            >
                <span className="libernote-desktop-note-preview-dot" aria-hidden="true" />
                <span>{note.type === 'range' ? '文本笔记' : '元素笔记'} · {Math.round(note.progress * 100)}%</span>
                {touchMode && !preview.editing && <button
                    type="button"
                    className="libernote-desktop-note-preview-edit"
                    aria-label="编辑"
                    title="编辑笔记"
                    onClick={() => startInlineEdit(note, {
                        focusEditor:iosSafari,
                        synchronous:iosSafari,
                    })}
                ><PencilSimple size={15} /></button>}
                {(!touchMode || !preview.editing) && <button
                    type="button"
                    className="libernote-desktop-note-preview-locate"
                    aria-label="定位到笔记元素"
                    title="定位到笔记元素"
                    onClick={() => locateNote(note)}
                ><Crosshair size={15} /></button>}
                {(!touchMode || !preview.editing) && <button
                    type="button"
                    className="libernote-desktop-note-preview-pin"
                    aria-label={preview.pinned ? '取消固定笔记预览' : '固定笔记预览'}
                    aria-pressed={preview.pinned}
                    title={preview.pinned ? '取消固定' : '固定预览'}
                    onClick={() => togglePreviewPin(note.noteid)}
                ><PushPin size={15} weight={preview.pinned ? 'fill' : 'regular'} /></button>}
                {touchMode && iosSafari && preview.editing && <button
                    type="button"
                    className="libernote-preview-inline-confirm libernote-preview-inline-confirm-compact"
                    aria-label="完成编辑"
                    onClick={() => finishInlineEdit(note)}
                ><Check size={16} weight="bold" /><span>完成</span></button>}
                <button type="button" aria-label="关闭笔记预览" onClick={() => closePreview(true, note.noteid)}><X size={16} /></button>
            </header>
            {touchMode && preview.editing
                ? <div className="libernote-preview-inline-editor">
                    <RichTextEditor
                        value={preview.draft ?? note.comment ?? ''}
                        onChange={value => changeInlineDraft(note.noteid, value)}
                        onSave={() => finishInlineEdit(note)}
                        placeholder="写下笔记…"
                        compact
                        autoFocus={!iosSafari || preview.focusEditor}
                    />
                    <div className="libernote-preview-inline-actions">
                        <div className="libernote-color-selector" aria-label="切换标记颜色">
                            {MARK_COLORS.map(color => <button
                                type="button"
                                aria-label={color.label}
                                aria-pressed={note.stylename === color.name}
                                key={color.name}
                                className="libernote-color-button"
                                style={{backgroundColor:color.value}}
                                onClick={() => onChangeNoteColor(note, color.name)}
                            />)}
                        </div>
                        <button
                            type="button"
                            className="libernote-preview-inline-delete"
                            aria-label="删除笔记"
                            onClick={() => deleteInlineNote(note)}
                        ><Trash size={18} /></button>
                        {!iosSafari && <button
                            type="button"
                            className="libernote-preview-inline-confirm"
                            aria-label="完成编辑"
                            onClick={() => finishInlineEdit(note)}
                        ><Check size={19} weight="bold" /><span>完成</span></button>}
                    </div>
                </div>
                : commentToPlainText(note.comment)
                    ? <CommentContent html={note.comment} className="libernote-desktop-note-preview-content" />
                    : <p className="libernote-desktop-note-preview-empty">这条笔记还没有补充文字。</p>}
            <p className="libernote-desktop-note-preview-source">{noteSourceText(note)}</p>
        </aside>)}

        {highlightRects.map((rect, index) => <div
            className={`libernote-note-focus-ring${dragHighlightActive ? ' libernote-note-focus-ring-dragging' : ''}`}
            key={`${highlightNoteId}-${index}`}
            style={{left:rect.left, top:rect.top, width:rect.width, height:rect.height}}
        />)}
        {notice && <div className="libernote-note-navigation-notice" role="status">{notice}</div>}
    </>;
}

export default DesktopNoteNavigator;
