import React, {
    useState,
    useEffect,
    useRef,
} from 'react';
import "./Animation.scss";
import Rect from "./Rect"
import eventBus from './eventBus';
import {isInside} from "./utils"
import {computeLiquidMetrics} from './liquidPhysics';
function ElementSelector() {
    const [isOpen, setIsOpen] = useState(false);
    const [isTouchSelecting, setIsTouchSelecting] = useState(false);
    const [textSelected, setTextSelected] = useState(false);
    const textSelectedRef = useRef(false);
    const [curSelected, setCurSelected] = useState(null);
    const [classes, setClasses] = useState("");
    const [opacity, setOpacity] = useState(0);
    const [translate, setTranslate] = useState({
        x: 0,
        y: 0
    });
    const [pointPosition, setPointPosition] = useState({
        x:0,
        y:0
    });
    // 辅助变量
    let mouseOverHandler;
    let cur = curSelected; // 当前选中的元素，不用curSeleted的原因是，curSeleted更新不及时，在setCurSelected的同时需要主动更新cur
    let next = null;// 下一个元素
    let renderID;
    let setID;
    let isWheeling = false;
    let curInfo; // 当前元素的一些计算信息
    let dirty = true; // 是否需要重新计算curInfo
    // 重置状态
    let restart = ()=>{
        // 清空延迟渲染
        clearTimeout(renderID);
        renderID = undefined;
        setClasses("");
        setOpacity(0);
        setTranslate({
            x: 0,
            y: 0
        });
        // setPointPosition({
        //     x:0,
        //     y:0
        // });
        // 重置选中元素
        setCurSelected(null);
        setIsTouchSelecting(false);
        textSelectedRef.current = false;
        setTextSelected(false);
        cur = null;
        // 重置辅助变量
        isWheeling = false;
        next = null;
    }
    function addWheelHandler() {
        function scrollend() {
            restart();
        }
        function wheelHandler(e) {
            // 判断向上滚动还是向下滚动 并赋予合适的退出动画
            if (!isWheeling) {
                let isToTop;
                if (e.deltaY > 0) isToTop = false
                else isToTop = true;
                if (isToTop) {
                    setClasses("slideTopToOut")
                } else {
                    setClasses("slideDownToOut")
                }
                isWheeling = true;
            }
            clearTimeout(setID);
            setID = setTimeout(scrollend, 150);
        }
        document.addEventListener('wheel', wheelHandler)
        return () => {
            document.removeEventListener('wheel', wheelHandler)
        }
    }
    // 改变选中元素，同时保证图像能被渲染出来，并发送通知
    let changeCurSelector = (element, {notify = true} = {})=>{
        dirty = true;
        setCurSelected(element);
        cur = element;
        setOpacity(1);
        // 清空延迟渲染
        clearTimeout(renderID);
        renderID = undefined;
        next = null;
        // 发送通知
        if(notify) eventBus.emit('selected-change',{element});
    }
    let addMouseOverHandler = () => {
        mouseOverHandler = (e) => {
            // 若处于textselector状态则不做处理
            if(cur == null){
                setClasses("slideIn");
                changeCurSelector(e.target)
                return;
            }
            // 若当前有选中内容，且此内容不在当前元素内部只设置下一个要选中的元素，不立即渲染，等候鼠标移出maxshape
            if(isInside(cur, e.target) && cur != e.target && textSelectedRef.current == false){
                changeCurSelector(e.target)
            }else{
                next = e.target;
            }
        }
        document.addEventListener('mouseover', mouseOverHandler)
        return () => {
            document.removeEventListener('mouseover', mouseOverHandler)
        };
    }
    // 平缓映射 -0.5 < x < 0.5 return -1 ~ 1
    function countIt(x, limit){
        if(x>0.5)return 1;
        else if(x<-0.5) return -1;
        // 重新映射为新的区间
        // let x1 = (x-limit)*(0.5/0.5-limit);
        // let x2 = (x+limit)*(0.5/0.5-limit);
        if(x>=limit){
            return (-Math.pow(2*(x-limit)*(0.5/(0.5-limit))-1,2)+1)
        } else if (x<=(0-limit)){
            return (Math.pow(2*(x+limit)*(0.5/(0.5-limit))+1,2)-1)
        } else return 0;
    }
    let addMouseMoveHandler = () => {
        // 鼠标事件可能以 120Hz+ 到达，React 状态更新按帧合并，减少无效渲染
        let pendingPointerState = null;
        let pointerRafId = null;
        const flushPointerState = () => {
            pointerRafId = null;
            if(!pendingPointerState) return;
            const state = pendingPointerState;
            pendingPointerState = null;
            // 值未变化时返回旧引用，让 React 跳过重渲染（静止/框内深部时零开销）
            setTranslate(prev => (
                prev.x === state.translate.x && prev.y === state.translate.y ? prev : state.translate
            ));
            setPointPosition(prev => (
                prev.x === state.point.x && prev.y === state.point.y ? prev : state.point
            ));
        };
        const schedulePointerState = (translate, point) => {
            pendingPointerState = {translate, point};
            if(pointerRafId !== null) return;
            pointerRafId = requestAnimationFrame(flushPointerState);
        };
        let mouseMoveHandler = (e) => {
            let pointerPosition = {x: e.clientX, y: e.clientY};
            // 若当前没有选中元素则选中当前鼠标所在元素
            if(cur == null){
                setClasses("slideIn");
                mouseOverHandler(e);
                return;
            }
            // 若有选中元素，且脏，开始计算一些基础数据
            if(dirty){
                let rect = cur.getBoundingClientRect();
                let curShape = {x: rect.left, y: rect.top, width: rect.width, height: rect.height};
                let basic = Math.max(Math.min(curShape.width, curShape.height) / 8,15);
                let basics = {
                    x: basic*1.5,
                    y: basic*1.5
                }
                let maxShape = {x:curShape.x-basics.x, y:curShape.y-basics.y, width:curShape.width+basics.x*2, height:curShape.height+basics.y*2};
                let limits = {
                    x: (maxShape.width-basics.x*4)/maxShape.width/2,
                    y: (maxShape.height-basics.y*4)/maxShape.height/2
                }
                curInfo = {
                    limits,
                    maxShape,
                    basics,
                    shape: {left: rect.left, top: rect.top, width: rect.width, height: rect.height},
                }
                dirty = false;
            }
            let ratio = {
                x: (pointerPosition.x - curInfo.maxShape.x) / curInfo.maxShape.width - 0.5, // -0.5~0.5
                y: (pointerPosition.y - curInfo.maxShape.y) / curInfo.maxShape.height - 0.5 // -0.5~0.5
            }
            let countedX = countIt(ratio.x, curInfo.limits.x);
            let countedY = countIt(ratio.y, curInfo.limits.y);
            schedulePointerState(
                {x:curInfo.basics.x*countedX, y:curInfo.basics.y*countedY},
                {x:pointerPosition.x, y:pointerPosition.y}
            );
            // 取消时机：跟随鼠标的液滴与选框分离时取消当前预选。
            // 与 Rect 渲染共用同一物理模型，保证视觉分离即交互取消。
            const metrics = computeLiquidMetrics(curInfo.shape, pointerPosition);
            const dropletSeparated = metrics.relaxing;
            // 指针回到选框内部时，取消待执行的切换
            if(renderID !== undefined && metrics.stretch < 0){
                clearTimeout(renderID);
                renderID = undefined;
            }
            if(dropletSeparated){
                if(renderID !== undefined) return;
                // 分离后给一点点时间让断颈/回弹呈现，再切换到下一个/父元素
                renderID = setTimeout(()=>{
                    if(pointerRafId !== null){
                        cancelAnimationFrame(pointerRafId);
                        pointerRafId = null;
                    }
                    pendingPointerState = null;
                    setTranslate({
                        x: 0,
                        y: 0
                    });
                    if(next){
                        changeCurSelector(next);
                    }else{
                        if(cur instanceof Range) changeCurSelector(cur.startContainer.parentElement);
                        else if(cur instanceof Element) changeCurSelector(cur.parentElement);
                    }
                    eventBus.emit('clearTextRects');
                    if(textSelectedRef.current == true){
                        textSelectedRef.current = false;
                        setTextSelected(false);
                        eventBus.emit('clearTextRects');
                    }
                }, 80)
            }
        }
        document.addEventListener('mousemove', mouseMoveHandler)
        return () => {
            if(pointerRafId !== null){
                cancelAnimationFrame(pointerRafId);
                pointerRafId = null;
            }
            pendingPointerState = null;
            document.removeEventListener('mousemove', mouseMoveHandler)
        };
    }
    useEffect(()=>{
        const switchHandler = ({state})=>{
            setIsOpen(state);
            if(state === false){
                restart();
            }
        };
        const changeRectHandler = ({rect})=>{
            // 此时的rect是个range对象
            changeCurSelector(rect);
            textSelectedRef.current = true;
            setTextSelected(true);
            // restart();
            // 让mouseOverHandler
        };
        const touchSelectionHandler = ({element, pointPosition: pointer}) => {
            const target = element instanceof Element ? element : cur;
            if (!(target instanceof Element)) return;
            setIsTouchSelecting(true);
            setClasses('slideIn');
            textSelectedRef.current = false;
            setTextSelected(false);
            setPointPosition(pointer);
            if (element instanceof Element && cur !== element) changeCurSelector(element, {notify: false});

            const rect = target.getBoundingClientRect();
            const basic = Math.max(Math.min(rect.width, rect.height) / 8, 15);
            const basics = {x: basic * 1.5, y: basic * 1.5};
            const maxShape = {
                x: rect.left - basics.x,
                y: rect.top - basics.y,
                width: rect.width + basics.x * 2,
                height: rect.height + basics.y * 2,
            };
            const limits = {
                x: (maxShape.width - basics.x * 4) / maxShape.width / 2,
                y: (maxShape.height - basics.y * 4) / maxShape.height / 2,
            };
            const ratio = {
                x: (pointer.x - maxShape.x) / maxShape.width - 0.5,
                y: (pointer.y - maxShape.y) / maxShape.height - 0.5,
            };
            setTranslate({
                x: basics.x * countIt(ratio.x, limits.x),
                y: basics.y * countIt(ratio.y, limits.y),
            });
        };
        eventBus.addListener('switchElementSelector', switchHandler);
        eventBus.addListener('changeRect', changeRectHandler);
        eventBus.addListener('touch-selection-change', touchSelectionHandler);
        eventBus.addListener('touch-selection-finish', restart);
        return () => {
            eventBus.removeListener('switchElementSelector', switchHandler);
            eventBus.removeListener('changeRect', changeRectHandler);
            eventBus.removeListener('touch-selection-change', touchSelectionHandler);
            eventBus.removeListener('touch-selection-finish', restart);
        };
    },[])
    useEffect(() => {
        if(!isOpen) return;
        let removeWheelHandler = addWheelHandler();
        let removeMouseOverHandler = addMouseOverHandler();
        let removeMouseMoveHandler = addMouseMoveHandler();
        return () => {
            removeMouseOverHandler();
            removeWheelHandler();
            removeMouseMoveHandler();
        }
    }, [isOpen, textSelected])
    return ( <>
        <Rect className = {classes}
            sourceId="element"
            priority={20}
            opacity = {isOpen || isTouchSelecting ? 1 : 0}
            element = {curSelected}
            translate = {translate}
            pointPosition = {pointPosition}
        ></Rect>
        </>
    )
}
export default ElementSelector;
