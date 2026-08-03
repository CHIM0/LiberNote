import React,{useEffect, useState, useRef} from 'react';
import eventBus from './eventBus';
import "./editor-style.scss";
import SwitchButton from './switchButton';
import Button from './Button';
import Dropdown from './Dropdown';
import {contentClient, ChromeMessage} from '../chrome'
import { Sticker } from './sticker';
import { mergeAll } from './utils';
import pin from "../static/img/pin.png"
import shutdown from "../static/img/shutdown.png"
import add_link from "../static/img/add_link.png"
import enter_key from "../static/img/enter_key.png"
import list from "../static/img/list.png"
import note from "../static/img/note.png"
import trashcan from "../static/img/trashcan.png"
import edit from "../static/img/edit.png"
import { nanoid } from 'nanoid';
    // 创建文本选择框
function Editor({rects}) {
    const [origin, setOrigin] = useState(window.location.hostname+window.location.pathname);
    const [stickers, setStickers] = useState({});
    const [observer, setObserver] = useState(null);
    const textArea = useRef(null);
    const [curComment, setCurComment] = useState('');
    const [eleClick, setEleClick] = useState(false);
    const [isopen,setIsopen] = useState(false);
    const [curSelectedElement, setCurSelectedElement] = useState(null);
    const [curSelectedNoteid, setCurSelectedNoteid] = useState(null);
    // 触发区域
    const [triggerRanges, setTriggerRanges] = useState([]);
    // 选中内容是否已经做笔记
    const [isSticked, setIsSticked] = useState(false);
    const [isTextEditorOpen, setIsTextEditorOpen] = useState(false);
    function stopPropagation(event){
        event.stopPropagation()
    }
    function onMouseEnterHandler(event) {
        switchElementSelector(true)
    }
    function onMouseLeaveHandler(event) {
        switchElementSelector(false)
        console.log('mouseLeave改变时设置curselectedelement为null')
        // setCurSelectedElement(null);
    }
    function wheelHandler(e) {
        // 判断向上滚动还是向下滚动 并赋予合适的退出动画
        console.log('wheel改变时设置curselectedelement为null')
        setCurSelectedElement(null);        
    }
    // let curSelectedElement = null;
    // 开关元素选择模块 true为开启 false为关闭
    function switchElementSelector(state){
        if(isopen)eventBus.emit('switchElementSelector',{state});
    }
    function clickEventHandler(){
        // event.preventDefault();
        let noteid;
        if(curSelectedElement){
            // 如果是Range对象
            if(curSelectedElement instanceof Range){
                console.log('Range note!')
                noteid = stickers[window.location.hostname+window.location.pathname].stickRange(curSelectedElement, 'default');
                // 更新交互区域
                setTriggerRanges([...triggerRanges, {range:curSelectedElement, noteid:noteid}]);
                // 删除当前选中
                eventBus.emit('clearTextRects');
            }
            // 如果是元素对象
            if(curSelectedElement instanceof Element){
                console.log('Element note!')
                noteid = stickers[window.location.hostname+window.location.pathname].stickElement(curSelectedElement, 'blue');
            }
            setIsSticked(true);
            setCurSelectedNoteid(noteid)
        }
        // saveElementAsPic(curSelectedElement);
    }
    function clickdeleteHandler(){
        if(curSelectedElement){
            if(curSelectedElement instanceof Range){
                console.log('Range note!')
                stickers[window.location.hostname+window.location.pathname].removeRange(curSelectedElement, curSelectedNoteid);
                // 移除交互区
                setTriggerRanges(triggerRanges.filter(item => item.range !== curSelectedElement));
            }
            // 如果是元素对象
            if(curSelectedElement instanceof Element){
                console.log('Element note!')
                stickers[window.location.hostname+window.location.pathname].removeElement(curSelectedElement);
            }
            setIsSticked(false);
        }
    }
    useEffect(()=>{
        console.log('curSelectedElement',curSelectedElement)
    },[isSticked])
    function clickEditHandler(){
        setIsTextEditorOpen(isTextEditorOpen?false:true);
        // setIsTextEditorOpen(true);
    }
    useEffect(() => {// 重要，固定下这个值，不然有bug
        if(isTextEditorOpen){
            eventBus.emit('switchTextSelector',{state:false});
            textArea.current.innerHTML = curComment;
            textArea.current.focus();
        }else{
            eventBus.emit('switchTextSelector',{state:true});
        }
    }, [isTextEditorOpen]);
    useEffect(()=>{
        let state = isopen; // 重要，固定下这个值，不然有bug
        eventBus.emit('switchElementSelector',{state});
        eventBus.emit('clearTextRects');
        console.log('isopen改变时设置curselectedelement为null')
        setCurSelectedElement(null);
        setCurComment('');
        setIsSticked(false);
    },[isopen])
    useEffect(()=>{
        setIsTextEditorOpen(false);
    }, [isSticked])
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
        eventBus.addListener('selected-change', ({element})=>{
            setCurSelectedElement(element);
            setIsTextEditorOpen(false);
            let {noteid,comment} = stickers[window.location.hostname+window.location.pathname].checksticker(element);
            setIsSticked(noteid?true:false);
            if(noteid)setCurSelectedNoteid(noteid);
            if(comment){
                setCurComment(comment);
            }else{
                setCurComment('');
            }
        })
        return ()=>{
            eventBus.removeAllListeners('selected-change');
        }
    },[stickers])
    useEffect(()=>{
        if(curComment)setIsTextEditorOpen(true);
    }, [curComment])
    useEffect(()=>{
        if(isTextEditorOpen){
            if(textArea?.current)textArea.current.innerHTML = curComment;
            else textArea.current.focus();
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
                    console.log('新建sticker');
                    // 若没有现有sticker，则创建一个
                    let sticker = new Sticker(setTriggerRanges);
                    setStickers({...stickers, [hostname+pathname]:sticker});
                }else{
                    // 若有sticker，则直接沿用
                    console.log('沿用sticker')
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
                    console.log('origin变化，重新选用sticker');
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
            console.log('disconnect observer');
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
    var inputFlag = true;
    function compositionEndHandler(){
        inputFlag = true;
    }
    function compositionStartHandler(){
        inputFlag = false;
    }
    // textArea隔离
    // const [lock,setLock] = useState(false);
    const keydownHandler = (e)=>{
        if(inputFlag){
            if (e.code === 'Enter') {
                console.log('结束编辑')
                textArea.current.blur()
                let value = textArea.current.innerHTML;
                // 保存笔记
                if(curSelectedElement instanceof Range){
                    stickers[window.location.hostname+window.location.pathname].changeRangeComment(curSelectedElement, curSelectedNoteid, value);
                }else if(curSelectedElement instanceof Element){
                    console.log('保存element笔记')
                    stickers[window.location.hostname+window.location.pathname].changeElementComment(curSelectedElement, curSelectedNoteid, value);
                }
                e.preventDefault();
            }
        }
        e.stopPropagation();
    }
    useEffect(()=>{
        let hostname = window.location.hostname;
        let pathname = window.location.pathname;
        setTimeout(()=>{
            console.log('load sticker');
            let sticker = new Sticker(setTriggerRanges);
            setStickers({...stickers, [hostname+pathname]:sticker});
        },500);
    },[])
    useEffect(()=>{
        console.log('curSelectedElement', curSelectedElement);
    }, [curSelectedElement])
    // TODO 鼠标进入editor之后复原selector状态
    return (
    <>
        {/* 交互区域 */}
        {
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
            <div className="libernote-editor-buttons" style={{
                    left:isSticked?curSelectedElement.getBoundingClientRect().left+curSelectedElement.getBoundingClientRect().width - 230:curSelectedElement.getBoundingClientRect().left+curSelectedElement.getBoundingClientRect().width - 50,
                    top:curSelectedElement.getBoundingClientRect().top+curSelectedElement.getBoundingClientRect().height-3,
            }} onMouseOver={stopPropagation} onMouseMove={stopPropagation}>
                    <>
                        {isTextEditorOpen?
                            (<div className='text-area-container jumpIn'>
                                <div className='textArea' contentEditable ref={textArea} onKeyDown={keydownHandler} onMouseOver={stopPropagation} onMouseMove={stopPropagation} onCompositionStart={compositionStartHandler} onCompositionEnd={compositionEndHandler}></div>
                            </div>):null
                        }
                        {isSticked &&<>
                                <Button handler={clickdeleteHandler} >
                                    <img className="libernote-button-img" src={trashcan} alt=""/>
                                </Button>
                                <Button handler={clickEditHandler}>
                                    <img className="libernote-button-img" src={edit} alt=""/>
                                </Button>
                                <div className='libernote-color-selector'>
                                    <div className='libernote-color-button' onMouseDown={(e)=>{e.target.className="libernote-color-button-active"}} onMouseUp={(e)=>{onColorSelector('default');e.target.className="libernote-color-button"}} style={{backgroundColor:'rgba(255,171,171,0.25)'}}></div>
                                    <div className='libernote-color-button' onMouseDown={(e)=>{e.target.className="libernote-color-button-active"}} onMouseUp={(e)=>{onColorSelector('blue');e.target.className="libernote-color-button"}} style={{backgroundColor:'rgba(111,125,255,0.25)'}}></div>
                                    <div className='libernote-color-button' onMouseDown={(e)=>{e.target.className="libernote-color-button-active"}} onMouseUp={(e)=>{onColorSelector('yellow');e.target.className="libernote-color-button"}} style={{backgroundColor:'rgba(245,245,87,0.25)'}}></div>
                                    <div className='libernote-color-button' onMouseDown={(e)=>{e.target.className="libernote-color-button-active"}} onMouseUp={(e)=>{onColorSelector('green');e.target.className="libernote-color-button"}} style={{backgroundColor:'rgba(115,237,96,0.25)'}}></div>
                                </div>
                            </>
                        }
                        {
                            !isSticked && <Button handler={clickEventHandler}>
                                <img className="libernote-button-img" src={note} alt=""/>
                            </Button>
                        }
                    </>
            </div> : null
        }
        {/* 全局状态栏 */}
        <div className={`libernote-editor`} onClick={stopPropagation} onMouseOver={stopPropagation} onMouseMove={stopPropagation} onMouseEnter={onMouseLeaveHandler} onMouseLeave={onMouseEnterHandler}>
            <div className={`libernote-editor-main libernote-editor-close`}>
            </div>
            <div className='libernote-editor-bottom-middle'>
                <Button handler={openMainpage}>
                    <img  className="libernote-button-img"  src={list} alt=""/>
                </Button>
                {/* <SwitchButton triggerKey={'r'} handler={()=>{}} switcher={(res)=>{setIsRead}}>
                    <img className="libernote-button-img"  src={shutdown} alt=""/>
                </SwitchButton> */}
                <SwitchButton triggerKey={'e'} handler={()=>{}} switcher={(res)=>{setIsopen(res);}}>
                    <img className="libernote-button-img"  src={shutdown} alt=""/>
                </SwitchButton>
            </div>
        </div>
    </>)
}
export default Editor;