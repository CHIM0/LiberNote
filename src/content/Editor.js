import React,{useEffect, useState, useRef} from 'react';
import {flushSync} from 'react-dom';
import {ListBullets, NotePencil, PencilSimple, Power, Trash} from '@phosphor-icons/react';
import eventBus from './eventBus';
import "./editor-style.scss";
import SwitchButton from './switchButton';
import Button from './Button';
import {contentClient, ChromeMessage} from '../chrome'
import { Sticker } from './sticker';
import { mergeAll } from './sticker/geometry';
import TouchColorPalette from './TouchColorPalette';
import TouchNotePreview from './TouchNotePreview';
import {isTouchInput, MARK_COLORS} from './touch';
    // 创建文本选择框
function Editor({rects}) {
    const [touchMode, setTouchMode] = useState(() => isTouchInput());
    const [origin, setOrigin] = useState(window.location.hostname+window.location.pathname);
    const [stickers, setStickers] = useState({});
    const [observer, setObserver] = useState(null);
    const textArea = useRef(null);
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
    const [touchNotes, setTouchNotes] = useState([]);
    const [previewNote, setPreviewNote] = useState(null);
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
            setIsTextEditorOpen(false);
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
            setPreviewNote(null);
        }
    }
    function clickEditHandler(){
        setIsTextEditorOpen(isTextEditorOpen?false:true);
        // setIsTextEditorOpen(true);
    }
    useEffect(() => {// 重要，固定下这个值，不然有bug
        if(isTextEditorOpen && textArea.current){
            textArea.current.innerHTML = curComment;
            textArea.current.focus();
        }
    }, [isTextEditorOpen]);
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
    // 为textArea添加链接
    async function addLink(){
        let input = textArea.current;
        let s = document.getSelection();
        let range;
        if(s.focusNode.parentElement === input || s.focusNode === input){
            range = document.createRange();
            range.setStart(s.focusNode, s.focusOffset);
            range.setEnd(s.focusNode, s.focusOffset);
        }
        range.insertNode(await CreateLink());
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
    useEffect(()=>{
        if(isTextEditorOpen && textArea.current){
            textArea.current.innerHTML = curComment;
            textArea.current.focus();
        }
    }, [isTextEditorOpen])
    // stickers 调用相关
    useEffect(()=>{
        let timer;
        let createSticker = ()=>{
            setTimeout(()=>{
                let hostname = window.location.hostname;
                let pathname = window.location.pathname;
                if(!stickers[hostname+pathname]){
                    // 若没有现有sticker，则创建一个
                    let sticker = new Sticker(setTriggerRanges, {onNotesChange:setTouchNotes});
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
    function openMainpage(){
        contentClient.sendMessage(new ChromeMessage('open', {url:`/main.html#/notes/${window.location.hostname}/${window.location.pathname.split('/').join('-LN-')}`}));
    }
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
        setPreviewNote(null);

        const existing = sticker.checksticker(element) ?? {};
        let noteid = existing.noteid;
        if(noteid){
            sticker.refreshElement(element, noteid, {stylename: color});
        }else{
            noteid = sticker.stickElement(element, color);
        }

        flushSync(() => {
            setCurSelectedElement(element);
            setCurSelectedNoteid(noteid);
            setCurComment(existing.comment ?? '');
            setIsSticked(true);
            isStickedRef.current = true;
            setIsTextEditorOpen(true);
        });
        if(textArea.current){
            textArea.current.innerHTML = existing.comment ?? '';
            textArea.current.focus({preventScroll: true});
        }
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
    var inputFlag = true;
    function compositionEndHandler(){
        inputFlag = true;
    }
    function compositionStartHandler(){
        inputFlag = false;
    }
    // textArea隔离
    // const [lock,setLock] = useState(false);
    const saveCurrentComment = ()=>{
        if(!textArea.current || !curSelectedNoteid) return;
        const sticker = currentSticker();
        if(!sticker) return;
        const value = textArea.current.innerHTML;
        if(curSelectedElement instanceof Range){
            sticker.changeRangeComment(curSelectedElement, curSelectedNoteid, value);
        }else if(curSelectedElement instanceof Element){
            sticker.changeElementComment(curSelectedElement, curSelectedNoteid, value);
        }
        const noteState = sticker.checksticker(curSelectedElement, curSelectedNoteid) ?? {};
        const plainText = document.createElement('div');
        plainText.innerHTML = value;
        setTouchNotes(notes => {
            const remaining = notes.filter(item => item.noteid !== curSelectedNoteid);
            if(!plainText.textContent?.trim()) return remaining;
            return [...remaining, {
                type:curSelectedElement instanceof Range ? 'range' : 'element',
                target:curSelectedElement,
                noteid:curSelectedNoteid,
                comment:value,
                stylename:noteState.stylename ?? 'default',
            }];
        });
        setCurComment(value);
    }
    const closeTouchEditor = ()=>{
        if(!touchMode) return;
        setIsTextEditorOpen(false);
        setCurSelectedElement(null);
        setCurSelectedNoteid(null);
        setIsSticked(false);
        isStickedRef.current = false;
    }
    const textAreaBlurHandler = event=>{
        saveCurrentComment();
        if(editorButtons.current?.contains(event.relatedTarget)) return;
        closeTouchEditor();
    }
    const keydownHandler = (e)=>{
        if(inputFlag){
            if (e.code === 'Enter') {
                saveCurrentComment();
                textArea.current.blur()
                e.preventDefault();
            }
        }
        e.stopPropagation();
    }
    useEffect(()=>{
        let hostname = window.location.hostname;
        let pathname = window.location.pathname;
        setTimeout(()=>{
            let sticker = new Sticker(setTriggerRanges, {onNotesChange:setTouchNotes});
            setStickers({...stickers, [hostname+pathname]:sticker});
        },500);
    },[])
    function openTouchPreview(noteItem){
        setIsTextEditorOpen(false);
        setCurSelectedElement(null);
        setPreviewNote(noteItem);
    }
    function closeTouchPreview(){
        setPreviewNote(null);
    }
    function editTouchPreview(noteItem){
        flushSync(() => {
            setPreviewNote(null);
            setCurSelectedElement(noteItem.target);
            setCurSelectedNoteid(noteItem.noteid);
            setCurComment(noteItem.comment);
            setIsSticked(true);
            isStickedRef.current = true;
            setIsTextEditorOpen(true);
        });
        if(textArea.current){
            textArea.current.innerHTML = noteItem.comment;
            textArea.current.focus({preventScroll:true});
        }
    }
    // TODO 鼠标进入editor之后复原selector状态
    return (
    <>
        {/* 交互区域 */}
        {!touchMode &&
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
            curSelectedElement?
            <div ref={editorButtons} className={`libernote-editor-buttons${touchMode ? ' libernote-editor-buttons-touch' : ''}`} style={touchMode ? undefined : {
                    left:isSticked?curSelectedElement.getBoundingClientRect().left+curSelectedElement.getBoundingClientRect().width - 230:curSelectedElement.getBoundingClientRect().left+curSelectedElement.getBoundingClientRect().width - 50,
                    top:curSelectedElement.getBoundingClientRect().top+curSelectedElement.getBoundingClientRect().height-3,
            }} onMouseOver={stopPropagation} onMouseMove={stopPropagation}>
                    <>
                        {isTextEditorOpen?
                            (<div className='text-area-container jumpIn'>
                                <div className='textArea' contentEditable ref={textArea} role="textbox" aria-label="笔记内容" onKeyDown={keydownHandler} onBlur={textAreaBlurHandler} onMouseOver={stopPropagation} onMouseMove={stopPropagation} onCompositionStart={compositionStartHandler} onCompositionEnd={compositionEndHandler}></div>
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
        {touchMode && <TouchColorPalette
            disabled={!currentSticker()}
            onPreview={previewTouchSelection}
            onComplete={completeTouchSelection}
            onCancel={cancelTouchSelection}
            onOpenNotebook={openMainpage}
        />}
        {touchMode && <TouchNotePreview
            notes={touchNotes}
            activeNote={previewNote}
            onOpen={openTouchPreview}
            onClose={closeTouchPreview}
            onEdit={editTouchPreview}
        />}
        {/* 全局状态栏 */}
        {!touchMode && <div className={`libernote-editor`} onClick={stopPropagation} onMouseOver={stopPropagation} onMouseMove={stopPropagation} onMouseEnter={onMouseLeaveHandler} onMouseLeave={onMouseEnterHandler}>
            <div className={`libernote-editor-main libernote-editor-close`}>
            </div>
            <div className='libernote-editor-bottom-middle'>
                <Button handler={openMainpage} ariaLabel="打开笔记列表">
                    <ListBullets size={19} />
                </Button>
                {/* <SwitchButton triggerKey={'r'} handler={()=>{}} switcher={(res)=>{setIsRead}}>
                    <img className="libernote-button-img"  src={shutdown} alt=""/>
                </SwitchButton> */}
                <SwitchButton triggerKey={'e'} ariaLabel="切换元素选择" handler={()=>{}} switcher={(res)=>{setIsopen(res);}}>
                    <Power size={19} />
                </SwitchButton>
            </div>
        </div>}
    </>)
}
export default Editor;
