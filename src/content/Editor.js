import React,{useEffect, useState, useRef} from 'react';
import {flushSync} from 'react-dom';
import {CaretDown, CaretUp, ListBullets, NotePencil, PencilSimple, Power, Trash} from '@phosphor-icons/react';
import eventBus from './eventBus';
import "./editor-style.scss";
import SwitchButton from './switchButton';
import Button from './Button';
import RichTextEditor from '../components/RichTextEditor';
import {sanitizeCommentHtml} from '../domain/richText';
import {contentClient, ChromeMessage} from '../chrome'
import { Sticker } from './sticker';
import { mergeAll } from './sticker/geometry';
import TouchColorPalette from './TouchColorPalette';
import DesktopNoteNavigator from './DesktopNoteNavigator';
import {isTouchInput, MARK_COLORS} from './touch';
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
    const touchEditRequestSequence = useRef(0);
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
        return stickers[window.location.hostname+window.location.pathname];
    }
    function requestTouchEdit(noteid){
        if(!touchMode || !noteid) return;
        touchEditRequestSequence.current += 1;
        setTouchEditRequest({noteid, requestId:touchEditRequestSequence.current});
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
                requestTouchEdit(noteid);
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
                stickers[window.location.hostname+window.location.pathname].removeRange(curSelectedElement, curSelectedNoteid);
                // 移除交互区
                setTriggerRanges(triggerRanges.filter(item => item.range !== curSelectedElement));
            }
            // 如果是元素对象
            if(curSelectedElement instanceof Element){
                stickers[window.location.hostname+window.location.pathname].removeElement(curSelectedElement);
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
    // 防抖
    let setid;
    function resizeEventHandler(event){
        // TODO 清空笔记内容
        stickers[window.location.hostname+window.location.pathname].closeSticker();
        clearTimeout(setid);
        setid = setTimeout(()=>{
            switchElementSelector(true);
            stickers[window.location.hostname+window.location.pathname].reloadStick();
        },500)
    }
    let changeToRect = (range, noteid)=>{
        if(isopen){
            // 如果是range对象（已经达成目的）则停止触发
            if(curSelectedElement instanceof Range) return;;
            eventBus.emit('changeRect',{rect:range});
            setIsSticked(true);
            setCurSelectedNoteid(noteid);
            let {comment} = stickers[window.location.hostname+window.location.pathname].checksticker(range, noteid);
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
        window.addEventListener('resize', resizeEventHandler)
        return ()=>{
            window.removeEventListener('resize', resizeEventHandler)
        }
    }, [isopen, stickers])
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
    // stickers 调用相关
    useEffect(()=>{
        let timer;
        let createSticker = ()=>{
            setTimeout(()=>{
                let hostname = window.location.hostname;
                let pathname = window.location.pathname;
                if(!stickers[hostname+pathname]){
                    // 若没有现有sticker，则创建一个
                    let sticker = new Sticker(setTriggerRanges, {onNotesChange:setMountedNotes, onMountStateChange:setMountSummary});
                    setStickers({...stickers, [hostname+pathname]:sticker});
                }else{
                    // 若有sticker，则直接沿用
                    stickers[hostname+pathname].reloadStick();
                }
            },0);
        };
        let observer = new MutationObserver(mutations=> {
            let change = false;
            mutations.forEach(function(mutation) {
                if(mutation.target.id !== 'libernote-paint-layer' && mutation.target.id !== 'libernote-interact-layer'){
                    change = true;
                }
            });
            if(change){
                // 判断origin是否变化
                let curOrigin = window.location.hostname+window.location.pathname;
                if(curOrigin !== origin){
                    stickers[origin].closeSticker();
                    setOrigin(curOrigin);
                    clearTimeout(timer);
                    timer = setTimeout(()=>{
                        createSticker();
                    },500);
                }
            }
        });
        observer.observe(document.body, {childList:true, subtree:true});
        setObserver(observer);
        return ()=>{
            observer.disconnect();
        }
    }, [stickers,origin])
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
            stickers[window.location.hostname+window.location.pathname].refreshRange(curSelectedElement, curSelectedNoteid, {stylename:color});
        }else if(curSelectedElement instanceof Element){
            stickers[window.location.hostname+window.location.pathname].refreshElement(curSelectedElement, curSelectedNoteid, {stylename:color});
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

        flushSync(() => requestTouchEdit(noteid));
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
        if(!curSelectedNoteid) return;
        const sticker = currentSticker();
        if(!sticker) return;
        const value = sanitizeCommentHtml(curComment);
        if(curSelectedElement instanceof Range){
            sticker.changeRangeComment(curSelectedElement, curSelectedNoteid, value);
        }else if(curSelectedElement instanceof Element){
            sticker.changeElementComment(curSelectedElement, curSelectedNoteid, value);
        }
        setCurComment(value);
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
        let hostname = window.location.hostname;
        let pathname = window.location.pathname;
        setTimeout(()=>{
            let sticker = new Sticker(setTriggerRanges, {onNotesChange:setMountedNotes, onMountStateChange:setMountSummary});
            setStickers({...stickers, [hostname+pathname]:sticker});
        },500);
    },[])
    useEffect(()=>{
        let cancelled = false;
        contentClient.sendMessage(new ChromeMessage('consume-note-navigation', {
            hostname:window.location.hostname,
            pathname:window.location.pathname,
        })).then(response => {
            if(!cancelled && response?.noteid) setFocusNoteId(response.noteid);
        });
        return ()=>{ cancelled = true; };
    },[origin]);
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
            <div ref={editorButtons} className="libernote-editor-buttons" style={{
                    left:isSticked?curSelectedElement.getBoundingClientRect().left+curSelectedElement.getBoundingClientRect().width - 230:curSelectedElement.getBoundingClientRect().left+curSelectedElement.getBoundingClientRect().width - 50,
                    top:curSelectedElement.getBoundingClientRect().top+curSelectedElement.getBoundingClientRect().height-3,
            }} onMouseOver={stopPropagation} onMouseMove={stopPropagation}>
                    <>
                        {isTextEditorOpen?
                            (<div className='text-area-container jumpIn' onMouseOver={stopPropagation} onMouseMove={stopPropagation}>
                                <RichTextEditor
                                    value={curComment}
                                    onChange={setCurComment}
                                    onSave={saveAndCloseComment}
                                    onBlur={editorBlurHandler}
                                    placeholder="写下笔记…"
                                    compact={false}
                                />
                            </div>):null
                        }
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
            <div className={`libernote-editor-main libernote-editor-close`}>
            </div>
            <div className='libernote-editor-bottom-middle'>
                <SwitchButton triggerKey={'e'} ariaLabel="切换元素选择" handler={()=>{}} switcher={(res)=>{setIsopen(res);}}>
                    <Power size={19} />
                </SwitchButton>
                <Button handler={openMainpage} ariaLabel="打开笔记列表">
                    <ListBullets size={19} />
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
            <button
                type="button"
                className={`libernote-note-rail-trigger${noteRailExpanded ? ' libernote-note-rail-trigger-expanded' : ''}`}
                aria-label={noteRailExpanded ? '收起笔记位置轨道' : '展开笔记位置轨道'}
                aria-expanded={noteRailExpanded}
                onClick={()=>setNoteRailExpanded(value => !value)}
            >
                {noteRailExpanded ? <CaretDown size={17} weight="bold" /> : <CaretUp size={17} weight="bold" />}
            </button>
        </div>}
    </>)
}
export default Editor;
