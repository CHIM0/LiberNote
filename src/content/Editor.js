import React,{useEffect, useLayoutEffect, useState, useRef} from 'react';
import {flushSync} from 'react-dom';
import {Notebook, NotePencil, PencilSimple, Power, Trash} from '@phosphor-icons/react';
import eventBus from './eventBus';
import "./editor-style.scss";
import SwitchButton from './switchButton';
import Button from './Button';
import RichTextEditor from '../components/RichTextEditor';
import {sanitizeCommentHtml} from '../domain/richText';
import {contentClient, ChromeMessage} from '../chrome'
import {PageNoteSession} from './PageNoteSession';
import {NoteSetStore} from '../utils';
import { mergeAll } from './sticker/geometry';
import TouchColorPalette from './TouchColorPalette';
import DesktopNoteNavigator from './DesktopNoteNavigator';
import NoteSetPopover from './NoteSetPopover';
import RailTrigger from './RailTrigger';
import {isTouchInput, MARK_COLORS} from './touch';
import {installMagneticControls} from '../ui/magneticControls';
import {getViewportBounds, subscribeToViewport} from '../domain/viewport';

const EDITOR_VIEWPORT_PADDING = 8;
const TEXT_EDITOR_EXIT_MS = 160;
const CONTENT_MAGNETIC_SELECTOR = [
    '#libernote-interact-layer .libernote-editor .libernote-button',
    '#libernote-interact-layer .libernote-editor .libernote-note-set-trigger',
    '#libernote-interact-layer .libernote-note-rail > header button',
    '#libernote-interact-layer .libernote-note-set-popover > header button',
    '#libernote-interact-layer .libernote-desktop-note-preview > header button',
    '#libernote-interact-layer .libernote-editor-buttons .libernote-button',
].join(',');

function clamp(value, min, max){
    if(max < min) return min;
    return Math.min(Math.max(value, min), max);
}

function TextEditorSurface({open, children, onMouseOver, onMouseMove}) {
    const [mounted, setMounted] = useState(open);
    const [phase, setPhase] = useState(open ? 'entering' : 'closed');
    const surfaceRef = useRef(null);

    useEffect(() => {
        if(open){
            setMounted(true);
            setPhase('entering');
            return undefined;
        }
        if(!mounted) return undefined;
        if(surfaceRef.current?.contains(document.activeElement)) document.activeElement.blur();
        setPhase('exiting');
        const timer = window.setTimeout(() => {
            setMounted(false);
            setPhase('closed');
        }, TEXT_EDITOR_EXIT_MS);
        return () => window.clearTimeout(timer);
    }, [open, mounted]);

    if(!mounted) return null;
    return <div
        ref={surfaceRef}
        className={`text-area-container libernote-text-editor-${phase}`}
        data-editor-phase={phase}
        onMouseOver={onMouseOver}
        onMouseMove={onMouseMove}
    >{children}</div>;
}

    // 创建文本选择框
function Editor({rects}) {
    const [touchMode, setTouchMode] = useState(() => isTouchInput());
    const [origin, setOrigin] = useState(window.location.hostname+window.location.pathname);
    const [stickers, setStickers] = useState({});
    const [observer, setObserver] = useState(null);
    const editorButtons = useRef(null);
    const [curComment, setCurComment] = useState('');
    const [eleClick, setEleClick] = useState(false);
    const [isopen,setIsopen] = useState(false);
    const [curSelectedElement, setCurSelectedElement] = useState(null);
    const latestTouchRangeRef = useRef(null);
    const touchTextSelectionActiveRef = useRef(false);
    const [curSelectedNoteid, setCurSelectedNoteid] = useState(null);
    // 触发区域
    const [triggerRanges, setTriggerRanges] = useState([]);
    // 选中内容是否已经做笔记
    const [isSticked, setIsSticked] = useState(false);
    const isStickedRef = useRef(false);
    const [isTextEditorOpen, setIsTextEditorOpen] = useState(false);
    const [mountedNotes, setMountedNotes] = useState([]);
    const [mountSummary, setMountSummary] = useState({ready:false,total:0,mounted:0,unmounted:0,unknown:0});
    const [noteRailExpanded, setNoteRailExpanded] = useState(false);
    const [focusNoteId, setFocusNoteId] = useState(null);
    const [touchEditRequest, setTouchEditRequest] = useState(null);
    const [editorPlacement, setEditorPlacement] = useState('below');
    const [editorPosition, setEditorPosition] = useState(null);
    const [noteSets, setNoteSets] = useState([]);
    const [activeNoteSet, setActiveNoteSet] = useState(null);
    const [agentNoteRevision, setAgentNoteRevision] = useState(0);
    const [noteSetNotice, setNoteSetNotice] = useState('');
    const sessionRef = useRef(null);
    const draftStateRef = useRef(null);
    const activeSetIdRef = useRef(null);
    const switchRequestRef = useRef(0);
    const touchEditRequestSequence = useRef(0);
    draftStateRef.current = {curSelectedNoteid, curSelectedElement, curComment};
    activeSetIdRef.current = activeNoteSet?.setId ?? null;
    function stopPropagation(event){
        event.stopPropagation()
    }
    function onMouseEnterHandler(event) {
        switchElementSelector(true)
    }
    function onMouseLeaveHandler(event) {
        switchElementSelector(false)
        // setCurSelectedElement(null);
    }
    function noteNavigationEnter(event){
        stopPropagation(event);
        onMouseLeaveHandler(event);
    }
    function noteNavigationLeave(event){
        stopPropagation(event);
        if(event.relatedTarget?.closest?.('.libernote-note-navigation-surface')) return;
        onMouseEnterHandler(event);
    }
    function wheelHandler(e) {
        // 判断向上滚动还是向下滚动 并赋予合适的退出动画
        setCurSelectedElement(current => current === null ? current : null);
    }
    // let curSelectedElement = null;
    // 开关元素选择模块 true为开启 false为关闭
    function switchElementSelector(state){
        if(isopen)eventBus.emit('switchElementSelector',{state});
    }
    function currentSticker(){
        return sessionRef.current;
    }
    function persistCurrentDraft(){
        const {curSelectedNoteid:noteId, curSelectedElement:selected, curComment:comment} = draftStateRef.current ?? {};
        const sticker = currentSticker();
        if(!noteId || !sticker) return Promise.resolve();
        const value = sanitizeCommentHtml(comment);
        if(selected instanceof Range) return sticker.changeRangeComment(selected, noteId, value);
        if(selected instanceof Element) return sticker.changeElementComment(selected, noteId, value);
        return Promise.resolve();
    }
    function requestTouchEdit(noteid, {synchronous = false} = {}){
        if(!touchMode || !noteid) return;
        touchEditRequestSequence.current += 1;
        const request = {noteid, requestId:touchEditRequestSequence.current};
        if(synchronous) flushSync(() => setTouchEditRequest(request));
        else setTouchEditRequest(request);
    }
    function clickEventHandler(stylename = 'blue'){
        // event.preventDefault();
        let noteid;
        const selectedElement = curSelectedElement instanceof Range && latestTouchRangeRef.current
            ? latestTouchRangeRef.current
            : curSelectedElement;
        if(selectedElement){
            // 如果是Range对象
            if(selectedElement instanceof Range){
                noteid = currentSticker().stickRange(selectedElement, 'default');
                // 更新交互区域
                setTriggerRanges([...triggerRanges, {range:selectedElement, noteid:noteid}]);
                setCurSelectedElement(selectedElement);
                touchTextSelectionActiveRef.current = false;
                // 删除当前选中
                eventBus.emit('clearTextRects');
            }
            // 如果是元素对象
            if(selectedElement instanceof Element){
                noteid = currentSticker().stickElement(selectedElement, stylename);
            }
            setIsSticked(true);
            isStickedRef.current = true;
            setCurSelectedNoteid(noteid)
            setCurComment('');
            setIsTextEditorOpen(false);
            if(touchMode){
                const iosSafari = document.getElementById('libernote-interact-layer')
                    ?.getAttribute('data-libernote-platform') === 'safari-ios';
                requestTouchEdit(noteid, {synchronous:iosSafari});
                setCurSelectedElement(null);
                setCurSelectedNoteid(null);
                setIsSticked(false);
                isStickedRef.current = false;
            }
        }
        // saveElementAsPic(curSelectedElement);
    }
    function clickdeleteHandler(){
        if(curSelectedElement){
            if(curSelectedElement instanceof Range){
                currentSticker()?.removeRange(curSelectedElement, curSelectedNoteid);
                // 移除交互区
                setTriggerRanges(triggerRanges.filter(item => item.range !== curSelectedElement));
            }
            // 如果是元素对象
            if(curSelectedElement instanceof Element){
                currentSticker()?.removeElement(curSelectedElement);
            }
            setIsSticked(false);
            isStickedRef.current = false;
            setIsTextEditorOpen(false);
        }
    }
    function clickEditHandler(){
        setIsTextEditorOpen(isTextEditorOpen?false:true);
        // setIsTextEditorOpen(true);
    }
    useEffect(() => installMagneticControls({
        root:document,
        selector:CONTENT_MAGNETIC_SELECTOR,
        shellStrength:1.8,
        iconStrength:4.2,
    }), []);
    useEffect(()=>{
        let state = touchMode ? false : isopen;
        eventBus.emit('switchElementSelector',{state});
        eventBus.emit('clearTextRects');
        setCurSelectedElement(null);
        setCurComment('');
        setIsSticked(false);
        isStickedRef.current = false;
    },[isopen, touchMode])
    useEffect(()=>{
        eventBus.emit('switchTextSelector',{
            state: (touchMode || isopen) && !isTextEditorOpen,
            touchMode,
        });
    },[touchMode, isopen, isTextEditorOpen])
    useEffect(() => {
        const primaryPointer = window.matchMedia?.('(pointer: coarse)');
        const anyPointer = window.matchMedia?.('(any-pointer: coarse)');
        const updateTouchMode = () => {
            const enabled = isTouchInput();
            setTouchMode(enabled);
        };
        primaryPointer?.addEventListener?.('change', updateTouchMode);
        anyPointer?.addEventListener?.('change', updateTouchMode);
        return () => {
            primaryPointer?.removeEventListener?.('change', updateTouchMode);
            anyPointer?.removeEventListener?.('change', updateTouchMode);
        };
    }, []);
    let changeToRect = (range, noteid)=>{
        if(isopen){
            // 如果是range对象（已经达成目的）则停止触发
            if(curSelectedElement instanceof Range) return;;
            eventBus.emit('changeRect',{rect:range});
            setIsSticked(true);
            setCurSelectedNoteid(noteid);
            let {comment} = currentSticker()?.checksticker(range, noteid) ?? {};
            if(comment){
                setCurComment(comment);
            }else{
                setCurComment('');
            }
        }
    }
    // 添加resize事件和鼠标移出窗口事件
    useEffect(()=>{
        window.addEventListener('mouseenter', onMouseEnterHandler)
        window.addEventListener('mouseleave', onMouseLeaveHandler)
        document.addEventListener('wheel', wheelHandler)
        // TODO 测试用，等待删除
        // document.addEventListener('click', test);
        return ()=>{
            window.removeEventListener('mouseenter', onMouseEnterHandler)
            window.removeEventListener('mouseleave', onMouseLeaveHandler)
            document.removeEventListener('wheel', wheelHandler)
            // TODO 测试用，等待删除
            // document.removeEventListener('click', test);
        }
    },[isopen])
    useEffect(()=>{
        let selectorRefreshTimer = null;
        const resizeEventHandler = () => {
            if(selectorRefreshTimer !== null) window.clearTimeout(selectorRefreshTimer);
            selectorRefreshTimer = window.setTimeout(() => {
                selectorRefreshTimer = null;
                switchElementSelector(true);
            }, 120);
        };
        window.addEventListener('resize', resizeEventHandler);
        return ()=>{
            window.removeEventListener('resize', resizeEventHandler);
            if(selectorRefreshTimer !== null) window.clearTimeout(selectorRefreshTimer);
        };
    }, [isopen])
    useEffect(()=>{
        const selectedChangeHandler = ({element})=>{
            setCurSelectedElement(element);
            setIsTextEditorOpen(false);
            const sticker = currentSticker();
            if(!sticker) return;
            let {noteid,comment} = sticker.checksticker(element);
            setIsSticked(noteid?true:false);
            isStickedRef.current = Boolean(noteid);
            if(noteid)setCurSelectedNoteid(noteid);
            if(comment){
                setCurComment(comment);
            }else{
                setCurComment('');
            }
        };
        const textSelectionChangeHandler = ({range}) => {
            latestTouchRangeRef.current = range;
            if(touchTextSelectionActiveRef.current) return;
            touchTextSelectionActiveRef.current = true;
            setCurSelectedElement(range);
            setCurSelectedNoteid(null);
            setCurComment('');
            setIsSticked(false);
            isStickedRef.current = false;
            setIsTextEditorOpen(false);
        };
        const textSelectionClearHandler = () => {
            latestTouchRangeRef.current = null;
            touchTextSelectionActiveRef.current = false;
            if(isStickedRef.current) return;
            setCurSelectedElement(current => current instanceof Range ? null : current);
            setCurSelectedNoteid(null);
            setCurComment('');
            setIsTextEditorOpen(false);
        };
        eventBus.addListener('selected-change', selectedChangeHandler);
        eventBus.addListener('text-selection-change', textSelectionChangeHandler);
        eventBus.addListener('text-selection-clear', textSelectionClearHandler);
        return ()=>{
            eventBus.removeListener('selected-change', selectedChangeHandler);
            eventBus.removeListener('text-selection-change', textSelectionChangeHandler);
            eventBus.removeListener('text-selection-clear', textSelectionClearHandler);
        }
    },[stickers])
    useEffect(()=>{
        if(!touchMode && curComment)setIsTextEditorOpen(true);
    }, [curComment, touchMode])
    useLayoutEffect(() => {
        if(touchMode || !curSelectedElement) {
            setEditorPosition(null);
            setEditorPlacement('below');
            return undefined;
        }

        const repositionEditor = () => {
            const panel = editorButtons.current;
            const targetRect = curSelectedElement.getBoundingClientRect?.();
            if(!panel || !targetRect) return;

            const panelRect = panel.getBoundingClientRect();
            const textAreaRect = panel.querySelector('.text-area-container')?.getBoundingClientRect() ?? null;
            const textAreaHeight = textAreaRect?.height ?? 0;
            const contentHeight = panelRect.height + textAreaHeight;
            const viewport = getViewportBounds(window);
            const belowTop = targetRect.bottom - 3;
            const aboveTop = targetRect.top - panelRect.height + 3;
            const canFitBelow = belowTop + contentHeight <= viewport.bottom - EDITOR_VIEWPORT_PADDING;
            const canFitAbove = aboveTop - textAreaHeight >= viewport.top + EDITOR_VIEWPORT_PADDING;
            const spaceAbove = targetRect.top - viewport.top - EDITOR_VIEWPORT_PADDING;
            const spaceBelow = viewport.bottom - EDITOR_VIEWPORT_PADDING - targetRect.bottom;
            const nextPlacement = canFitBelow
                ? 'below'
                : (canFitAbove || spaceAbove >= spaceBelow ? 'above' : 'below');
            const top = nextPlacement === 'above'
                ? Math.max(aboveTop, viewport.top + EDITOR_VIEWPORT_PADDING + textAreaHeight)
                : Math.min(belowTop, viewport.bottom - EDITOR_VIEWPORT_PADDING - contentHeight);

            const textLeftOffset = textAreaRect
                ? textAreaRect.left - panelRect.left
                : 0;
            const textRightOffset = textAreaRect
                ? textAreaRect.right - panelRect.left
                : panelRect.width;
            const left = clamp(
                targetRect.right - (isSticked ? 230 : 50),
                viewport.left + EDITOR_VIEWPORT_PADDING - Math.min(0, textLeftOffset),
                viewport.right - EDITOR_VIEWPORT_PADDING - Math.max(panelRect.width, textRightOffset),
            );

            setEditorPlacement(previous => previous === nextPlacement ? previous : nextPlacement);
            setEditorPosition(previous => (
                previous
                && Math.abs(previous.left - left) < 0.5
                && Math.abs(previous.top - top) < 0.5
                    ? previous
                    : {left, top}
            ));
        };

        repositionEditor();
        const panel = editorButtons.current;
        if(!panel) return undefined;
        const layoutObserver = new MutationObserver(() => window.requestAnimationFrame(repositionEditor));
        layoutObserver.observe(panel, {childList:true});
        const unsubscribeViewport = subscribeToViewport(window, repositionEditor);
        window.addEventListener('scroll', repositionEditor, true);
        return () => {
            layoutObserver.disconnect();
            unsubscribeViewport();
            window.removeEventListener('scroll', repositionEditor, true);
        };
    }, [curSelectedElement, editorPlacement, isSticked, isTextEditorOpen, touchMode]);
    useEffect(()=>{
        let cancelled = false;
        const siteKey = window.location.hostname;
        const refresh = async setId => {
            const storedActive = setId ? null : await NoteSetStore.getActive(siteKey);
            const sets = await NoteSetStore.list(siteKey);
            const active = setId ? sets.find(item => item.setId === setId) : storedActive;
            if(cancelled) return;
            setNoteSets(sets);
            setActiveNoteSet(active ?? sets.find(item => item.isDefault) ?? null);
        };
        refresh();
        const unsubscribe = NoteSetStore.subscribeActive(siteKey, async setId => {
            if(setId === activeSetIdRef.current) return refresh(setId);
            try{
                await persistCurrentDraft();
                await refresh(setId);
            }catch(error){
                setNoteSetNotice(`外部切换已中止：${error.message}`);
                if(activeSetIdRef.current) await NoteSetStore.setActive(siteKey, activeSetIdRef.current).catch(() => {});
            }
        });
        return ()=>{
            cancelled = true;
            unsubscribe();
        };
    }, [window.location.hostname]);
    useEffect(()=>{
        if(!activeNoteSet) return undefined;
        const noteSetRef = {siteKey:window.location.hostname, setId:activeNoteSet.setId};
        const session = new PageNoteSession(setTriggerRanges, {
            noteSetRef,
            onNotesChange:setMountedNotes,
            onMountStateChange:setMountSummary,
        });
        sessionRef.current = session;
        setStickers({[`${origin}:${activeNoteSet.setId}`]:session});
        return ()=>{
            session.dispose();
            if(sessionRef.current === session) sessionRef.current = null;
        };
    }, [origin, activeNoteSet?.setId, agentNoteRevision]);
    useEffect(()=>{
        const refreshAgentNote = event => {
            if(event.detail?.setId === activeSetIdRef.current) setAgentNoteRevision(value => value + 1);
        };
        window.addEventListener('libernote-agent-note-created', refreshAgentNote);
        return ()=>window.removeEventListener('libernote-agent-note-created', refreshAgentNote);
    }, []);
    useEffect(()=>{
        const observer = new MutationObserver(mutations => {
            if(!mutations.some(mutation => mutation.target.id !== 'libernote-paint-layer' && mutation.target.id !== 'libernote-interact-layer')) return;
            const nextOrigin = window.location.hostname + window.location.pathname;
            if(nextOrigin !== origin) setOrigin(nextOrigin);
        });
        observer.observe(document.body, {childList:true, subtree:true});
        setObserver(observer);
        return ()=>observer.disconnect();
    }, [origin]);
    function troller(func, context) {
        let timer;
        return function () {
            clearTimeout(timer);
            timer = setTimeout(() => {
                func.call(context);
            }, 500);
        }
    }
    function openNotebook(filterUnmounted = false){
        const mountQuery = filterUnmounted ? '?mount=unmounted' : '';
        contentClient.sendMessage(new ChromeMessage('open', {url:`/main.html#/notes/${window.location.hostname}/${window.location.pathname.split('/').join('-LN-')}${mountQuery}`}));
    }
    function openMainpage(){
        openNotebook(false);
    }
    const mountIndicatorState = !mountSummary.ready || mountSummary.total === 0
        ? 'off'
        : mountSummary.unmounted > 0
            ? 'yellow'
            : 'green';
    const compactMountCount = value => value > 99 ? '99+' : String(value);
    const mountCountText = mountSummary.ready
        ? `${compactMountCount(mountSummary.mounted)}/${compactMountCount(mountSummary.total)}`
        : '–';
    const mountIndicatorLabel = !mountSummary.ready
        ? '正在检查笔记挂载状态'
        : mountSummary.total === 0
            ? '当前页面没有笔记，点击打开笔记列表'
            : mountSummary.unmounted > 0
                ? `已挂载 ${mountSummary.mounted} 条，共 ${mountSummary.total} 条，${mountSummary.unmounted} 条未挂载，点击打开笔记列表`
                : `已挂载 ${mountSummary.mounted} 条，共 ${mountSummary.total} 条，点击打开笔记列表`;
    function onColorSelector(color){
        if(curSelectedElement instanceof Range){
            currentSticker()?.refreshRange(curSelectedElement, curSelectedNoteid, {stylename:color});
        }else if(curSelectedElement instanceof Element){
            currentSticker()?.refreshElement(curSelectedElement, curSelectedNoteid, {stylename:color});
        }
    }
    function previewTouchSelection(element, pointPosition){
        eventBus.emit('touch-selection-change',{element, pointPosition});
    }
    function completeTouchSelection(element, color){
        const sticker = currentSticker();
        if(!sticker) return;
        eventBus.emit('touch-selection-finish');

        const existing = sticker.checksticker(element) ?? {};
        let noteid = existing.noteid;
        if(noteid){
            sticker.refreshElement(element, noteid, {stylename: color});
        }else{
            noteid = sticker.stickElement(element, color);
        }

        requestTouchEdit(noteid, {synchronous:true});
    }
    function cancelTouchSelection(){
        eventBus.emit('touch-selection-finish');
    }
    function colorPointerDown(event){
        event.currentTarget.classList.add('libernote-color-button-active');
    }
    function colorPointerUp(event, color){
        event.preventDefault();
        onColorSelector(color);
        event.currentTarget.classList.remove('libernote-color-button-active');
    }
    function colorPointerCancel(event){
        event.currentTarget.classList.remove('libernote-color-button-active');
    }
    const saveCurrentComment = ()=>{
        const value = sanitizeCommentHtml(curComment);
        const saved = persistCurrentDraft();
        setCurComment(value);
        return saved;
    }
    const saveAndCloseComment = ()=>{
        saveCurrentComment();
        setIsTextEditorOpen(false);
        if(touchMode) closeTouchEditor();
    }
    const closeTouchEditor = ()=>{
        if(!touchMode) return;
        setIsTextEditorOpen(false);
        setCurSelectedElement(null);
        setCurSelectedNoteid(null);
        setIsSticked(false);
        isStickedRef.current = false;
    }
    const editorBlurHandler = event=>{
        saveCurrentComment();
        if(editorButtons.current?.contains(event.relatedTarget)) return;
        closeTouchEditor();
    }
    useEffect(()=>{
        let cancelled = false;
        contentClient.sendMessage(new ChromeMessage('consume-note-navigation', {
            hostname:window.location.hostname,
            pathname:window.location.pathname,
        })).then(async response => {
            if(cancelled || !response?.noteid) return;
            if(response.setId && response.setId !== activeNoteSet?.setId){
                try{
                    await NoteSetStore.setActive(window.location.hostname, response.setId);
                }catch(error){
                    setNoteSetNotice(`无法切换到笔记所在笔记集：${error.message}`);
                    return;
                }
            }
            if(!cancelled) setFocusNoteId(response.noteid);
        });
        return ()=>{ cancelled = true; };
    },[origin, activeNoteSet?.setId]);
    function saveTouchPreviewNote(noteItem, comment){
        const sticker = currentSticker();
        if(!sticker) return;
        const value = sanitizeCommentHtml(comment);
        if(noteItem.type === 'range') sticker.changeRangeComment(noteItem.target, noteItem.noteid, value);
        else sticker.changeElementComment(noteItem.target, noteItem.noteid, value);
    }
    function deleteTouchPreviewNote(noteItem){
        const sticker = currentSticker();
        if(!sticker) return;
        if(noteItem.type === 'range'){
            sticker.removeRange(noteItem.target, noteItem.noteid);
            setTriggerRanges(current => current.filter(item => item.noteid !== noteItem.noteid));
        }else{
            sticker.removeElement(noteItem.target);
        }
        setTouchEditRequest(current => current?.noteid === noteItem.noteid ? null : current);
    }
    function changeTouchPreviewColor(noteItem, color){
        const sticker = currentSticker();
        if(!sticker) return;
        if(noteItem.type === 'range') sticker.refreshRange(noteItem.target, noteItem.noteid, {stylename:color});
        else sticker.refreshElement(noteItem.target, noteItem.noteid, {stylename:color});
    }
    async function switchNoteSet(setId){
        if(!setId || setId === activeNoteSet?.setId) return;
        const requestId = ++switchRequestRef.current;
        setNoteSetNotice('');
        try{
            await saveCurrentComment();
            if(requestId !== switchRequestRef.current) return;
            setCurSelectedElement(null);
            setCurSelectedNoteid(null);
            setCurComment('');
            setIsTextEditorOpen(false);
            setNoteRailExpanded(false);
            eventBus.emit('clearTextRects');
            await NoteSetStore.setActive(window.location.hostname, setId);
            if(requestId !== switchRequestRef.current) return;
            const iosSafari = document.getElementById('libernote-interact-layer')
                ?.getAttribute('data-libernote-platform') === 'safari-ios';
            if(iosSafari){
                const sets = await NoteSetStore.list(window.location.hostname);
                if(requestId !== switchRequestRef.current) return;
                setNoteSets(sets);
                setActiveNoteSet(sets.find(item => item.setId === setId) ?? null);
            }
        }catch(error){
            setNoteSetNotice(`切换失败：${error.message}`);
        }
    }
    async function createNoteSet(requestedName){
        const name = requestedName ?? window.prompt('新笔记集名称');
        if(name === null) return;
        setNoteSetNotice('');
        try{
            await saveCurrentComment();
            const created = await NoteSetStore.create(window.location.hostname, name);
            setNoteSets(await NoteSetStore.list(window.location.hostname));
            setActiveNoteSet(created);
            return created;
        }catch(error){
            setNoteSetNotice(`创建失败：${error.message}`);
            return null;
        }
    }
    // TODO 鼠标进入editor之后复原selector状态
    return (
    <>
        {/* 交互区域 */}
        {!touchMode && isopen &&
            triggerRanges.map(triggerRange=>{
                let range = triggerRange.range;
                let noteid = triggerRange.noteid;
                let rects = range.getClientRects();
                let array = [...rects];
                let minRects = mergeAll(array);
                return (
                    Array.prototype.map.call(minRects,(
                        rect => <div className='trigger-area' onMouseOver={stopPropagation} onMouseEnter={()=>{changeToRect(range, noteid)}} key={rect.x+rect.y+rect.width+rect.height} style={{width:rect.width,height:rect.height,left:rect.x,top:rect.y}}></div>
                    ))
                )
            })
        }
        {/* 悬浮按钮 */}
        {
            !touchMode && curSelectedElement?
            <div ref={editorButtons} className={`libernote-editor-buttons libernote-editor-buttons-${editorPlacement}`} style={{
                    left:editorPosition?.left ?? (isSticked?curSelectedElement.getBoundingClientRect().left+curSelectedElement.getBoundingClientRect().width - 230:curSelectedElement.getBoundingClientRect().left+curSelectedElement.getBoundingClientRect().width - 50),
                    top:editorPosition?.top ?? curSelectedElement.getBoundingClientRect().top+curSelectedElement.getBoundingClientRect().height-3,
            }} onMouseOver={stopPropagation} onMouseMove={stopPropagation}>
                    <>
                        <TextEditorSurface
                            open={isTextEditorOpen}
                            onMouseOver={stopPropagation}
                            onMouseMove={stopPropagation}
                        >
                                <RichTextEditor
                                    value={curComment}
                                    onChange={setCurComment}
                                    onSave={saveAndCloseComment}
                                    onBlur={editorBlurHandler}
                                    placeholder="写下笔记…"
                                    compact={false}
                                />
                        </TextEditorSurface>
                        {isSticked &&<>
                                <Button handler={clickdeleteHandler} ariaLabel="删除笔记">
                                    <Trash size={19} />
                                </Button>
                                <Button handler={clickEditHandler} ariaLabel="编辑笔记">
                                    <PencilSimple size={19} />
                                </Button>
                                <div className='libernote-color-selector' aria-label="切换标记颜色">
                                    {MARK_COLORS.map(color => <button type="button" aria-label={color.label} key={color.name} className='libernote-color-button' onPointerDown={colorPointerDown} onPointerUp={(event)=>colorPointerUp(event, color.name)} onPointerCancel={colorPointerCancel} style={{backgroundColor:color.value}} />)}
                                </div>
                            </>
                        }
                        {
                            !isSticked && <Button handler={clickEventHandler} ariaLabel="创建笔记">
                                <NotePencil size={19} />
                            </Button>
                        }
                    </>
            </div> : null
        }
        {touchMode && curSelectedElement && !isSticked && <div
            className="libernote-touch-text-note-action"
            onPointerDown={stopPropagation}
        >
            <Button handler={clickEventHandler} ariaLabel="创建笔记">
                <NotePencil size={19} />
            </Button>
        </div>}
        {touchMode && <TouchColorPalette
            disabled={!currentSticker()}
            onPreview={previewTouchSelection}
            onComplete={completeTouchSelection}
            onCancel={cancelTouchSelection}
            onOpenNotebook={openMainpage}
            railExpanded={noteRailExpanded}
            onToggleRail={()=>setNoteRailExpanded(value => !value)}
            noteSets={noteSets}
            activeSetId={activeNoteSet?.setId ?? ''}
            onSwitchNoteSet={switchNoteSet}
            onCreateNoteSet={createNoteSet}
        />}
        <DesktopNoteNavigator
            notes={mountedNotes}
            expanded={noteRailExpanded}
            onOpenNotebook={openNotebook}
            unmountedCount={mountSummary.unmounted}
            focusNoteId={focusNoteId}
            navigationReady={mountSummary.ready && mountedNotes.length >= mountSummary.mounted}
            pageKey={origin}
            onFocusHandled={() => setFocusNoteId(null)}
            proximityEnabled={!touchMode && !isopen && !isTextEditorOpen}
            touchMode={touchMode}
            editRequest={touchMode ? touchEditRequest : null}
            onEditRequestHandled={requestId => setTouchEditRequest(current => (
                current?.requestId === requestId ? null : current
            ))}
            onSaveNote={touchMode ? saveTouchPreviewNote : undefined}
            onDeleteNote={touchMode ? deleteTouchPreviewNote : undefined}
            onChangeNoteColor={touchMode ? changeTouchPreviewColor : undefined}
            onInteractionEnter={noteNavigationEnter}
            onInteractionLeave={noteNavigationLeave}
            onInteractionEvent={stopPropagation}
            onInteractionExit={onMouseEnterHandler}
        />
        {/* 全局状态栏 */}
        {!touchMode && <div className={`libernote-editor`} onClick={stopPropagation} onMouseOver={stopPropagation} onMouseMove={stopPropagation} onMouseEnter={onMouseLeaveHandler} onMouseLeave={onMouseEnterHandler}>
            <div className={`libernote-editor-main libernote-editor-close`} aria-hidden="true" />
            <RailTrigger
                expanded={noteRailExpanded}
                onToggle={()=>setNoteRailExpanded(value => !value)}
            />
            <div className='libernote-editor-bottom-middle'>
                <NoteSetPopover
                    noteSets={noteSets}
                    activeSetId={activeNoteSet?.setId ?? ''}
                    onSwitchNoteSet={switchNoteSet}
                    onCreateNoteSet={createNoteSet}
                    placement="desktop"
                />
                <SwitchButton triggerKey={'e'} ariaLabel="切换元素选择" handler={()=>{}} switcher={(res)=>{setIsopen(res);}}>
                    <Power size={19} />
                </SwitchButton>
                <Button handler={openMainpage} ariaLabel="打开笔记列表">
                    <Notebook size={19} />
                </Button>
                <Button
                    handler={openMainpage}
                    ariaLabel={mountIndicatorLabel}
                >
                    <span className="libernote-mount-summary" aria-hidden="true">
                        <span className={`libernote-mount-indicator libernote-mount-indicator-${mountIndicatorState}`} />
                        <span className="libernote-mount-count">{mountCountText}</span>
                    </span>
                </Button>
            </div>
            {noteSetNotice && <span className="libernote-note-set-status" role="status">{noteSetNotice}</span>}
        </div>}
    </>)
}
export default Editor;
