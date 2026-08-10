import React,{useRef, useState} from 'react';
import "./button-style.scss";
// triggerKey 触发按键
// handler 触发执行事件
// switcher 按键状态切换 参数 true false, true表示active状态 false表示非active
function Button({handler, children, ariaLabel, ariaExpanded}) {
    // normal: 未触发状态
    // normal-hover: 未触发时 鼠标悬浮状态
    // pressed： 按下状态，按键长按中，鼠标按下途中可以触发
    // disabled: 禁用状态
    const [state, setState] = useState("normal");
    const [preState, setPreState] = useState("normal");
    const [timeoutid, setTimeoutid] = useState(null);
    const handledTouch = useRef(false);
    function stateChanger(action){
        // 清空定时器
        switch(state){
            case "normal":
                if(action === 'mouseenter') setState('normal-hover');
                break;
            case "normal-hover":
                if(action === 'mouseleave') setState('normal');
                if(action === 'mousedown') {
                    setPreState('normal');
                    setState('pressed');
                }
                break;
            case "pressed":
                if(action === 'mouseup') {
                    if(preState === 'normal') {
                        setState('normal-hover');
                    }
                }
                break;
            case "disabled":
                break;
        }
    }
    function eventHandler(event){
        stateChanger(event.type);
    }
    function touchPointerDown(event){
        if(event.pointerType !== 'touch') return;
        event.preventDefault();
        setPreState('normal');
        setState('pressed');
    }
    function touchPointerUp(event){
        if(event.pointerType !== 'touch') return;
        event.preventDefault();
        setState('normal');
        handledTouch.current = true;
        handler();
        setTimeout(() => {
            handledTouch.current = false;
        }, 0);
    }
    function clickHandler(){
        if(handledTouch.current) return;
        handler();
    }
    function keyDownHandler(event){
        if(event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        handler();
    }
    return (
    <div className={`libernote-button libernote-button-${state}`}
        role="button"
        tabIndex={0}
        aria-label={ariaLabel}
        aria-expanded={ariaExpanded}
        onPointerDown={touchPointerDown}
        onPointerUp={touchPointerUp}
        onClick={clickHandler}
        onKeyDown={keyDownHandler}
        onMouseDown={eventHandler}
        onMouseUp={eventHandler}
        onMouseEnter={eventHandler}
        onMouseLeave={eventHandler}
    >
        <div style={{position:"absolute",left:"50%",top:"50%",transform: "translate(-50%,-50%)",height:"20px"}}>{children}</div>
    </div>)
}
export default Button;
