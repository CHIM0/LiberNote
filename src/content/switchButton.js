import React,{useState, useEffect} from 'react';
import "./button-style.scss";
// triggerKey 触发按键
// handler 触发执行事件
// switcher 按键状态切换 参数 true false, true表示active状态 false表示非active
function SwitchButton({triggerKey, handler, switcher,children,ariaLabel}) {
    // normal: 未触发状态
    // active: 触发状态，通过长按触发按键，鼠标点按图标可以触发
    // normal-hover: 未触发时 鼠标悬浮状态
    // active-hover: 触发时 鼠标悬浮状态
    // pressed： 按下状态，按键长按中，鼠标按下途中可以触发
    // disabled: 禁用状态
    const [state, setState] = useState("normal");
    const [preState, setPreState] = useState("normal");
    const [isLongPressed, setIsLongPressed] = useState(false);
    const [timeoutid, setTimeoutid] = useState(null);
    function stateChanger(action){
        // 清空定时器 
        switch(state){
            case "normal":
                if(action === 'mouseenter') setState('normal-hover');
                if(action === 'keydown') {
                    setPreState('normal');
                    setState('pressed');
                    // 设置定时器
                    if(!timeoutid){
                        setTimeoutid(setTimeout(()=>{setIsLongPressed(true)}, 300));
                    };
                }
                break;
            case "active":
                if(action === 'mouseenter') setState('active-hover');
                if(action === 'keydown') {
                    setPreState('active');
                    setState('pressed');
                }
                break;
            case "normal-hover":
                if(action === 'mouseleave') setState('normal');
                if(action === 'mousedown') {
                    setPreState('normal');
                    setState('pressed');
                }
                break;
            case "active-hover":
                if(action === 'mousedown') {
                    setPreState('active');
                    setState('pressed');
                }
                if(action === 'mouseleave') setState('active');
                break;
            case "pressed":
                if(action === 'mouseup') {
                    if(preState === 'normal') {
                        setState('active-hover');
                        switcher(true);
                    }
                    if(preState === 'active') {
                        setState('normal-hover');
                        switcher(false);
                    }
                }
                if(action === 'keyup') {
                    if(preState === 'normal') {
                        // 消费计时器结果
                        clearTimeout(timeoutid);
                        setTimeoutid(null);
                        if(isLongPressed){
                            setState('active')
                            switcher(true);
                        }else{
                            setState('normal')
                            handler();
                        }
                        setIsLongPressed(false);
                    }
                    if(preState === 'active') {
                        setState('normal');
                        switcher(false)
                    }
                }
                break;
            case "disabled":
                // 无事发生
                break;
        }
    }
    function eventHandler(event){
        if(event.type === 'keydown' || event.type === 'keyup'){
            if(event.key !== triggerKey) return;
        }
        stateChanger(event.type);
    }
    useEffect(()=>{
        document.addEventListener('keydown', eventHandler);
        document.addEventListener('keyup', eventHandler);
        return ()=>{
            document.removeEventListener('keydown', eventHandler);
            document.removeEventListener('keyup', eventHandler);
        }
    })
    return (
    <div className={`libernote-button libernote-button-${state}`}
        role="button"
        aria-label={ariaLabel}
        aria-pressed={state === 'active' || state === 'active-hover'}
        onMouseDown={eventHandler}
        onMouseUp={eventHandler}
        onMouseEnter={eventHandler}
        onMouseLeave={eventHandler}
    >
        <div style={{position:"absolute",left:"50%",top:"50%",transform: "translate(-50%,-50%)",opacity:state==='active'?"1":"1",height:"20px"}}>{children}</div>
    </div>)
}

export default SwitchButton;
