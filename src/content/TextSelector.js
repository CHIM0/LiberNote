import React ,{useState, useEffect, useRef} from 'react'
import "./Animation.scss";
import TextRects from './TextRects';
// import TextPoint from './TextPoint';
import Rect from './Rect';
import eventBus from './eventBus';
function TextSelector(props){
    // const [TextPoints,setTextPoints] = useState([]);
    const [isOpen, setIsOpen] = useState(false);
    const [rects, setRects] = useState([]);
    const [touchRange, setTouchRange] = useState(null);
    const isOpenRef = useRef(false);
    const touchModeRef = useRef(false);
    const pendingRangeRef = useRef(null);
    const pendingTouchRangeRef = useRef(null);
    const touchFrameRef = useRef(null);
    const touchSelectionActiveRef = useRef(false);

    function cancelTouchFrame(){
        if(touchFrameRef.current === null) return;
        window.cancelAnimationFrame(touchFrameRef.current);
        touchFrameRef.current = null;
    }
    function clearPreselection(){
        pendingTouchRangeRef.current = null;
        touchSelectionActiveRef.current = false;
        cancelTouchFrame();
        setRects(current => current.length === 0 ? current : []);
        setTouchRange(current => current === null ? current : null);
    }
    function scheduleTouchSelection(range){
        pendingTouchRangeRef.current = range;
        touchSelectionActiveRef.current = true;
        if(touchFrameRef.current !== null) return;
        touchFrameRef.current = window.requestAnimationFrame(()=>{
            touchFrameRef.current = null;
            const latestRange = pendingTouchRangeRef.current;
            pendingTouchRangeRef.current = null;
            if(!latestRange || !touchSelectionActiveRef.current) return;
            setTouchRange(latestRange);
            eventBus.emit('text-selection-change',{range:latestRange});
        });
    }
    useEffect(()=>{
        const switchHandler = ({state, touchMode = false}) => {
            isOpenRef.current = state;
            touchModeRef.current = touchMode;
            setIsOpen(state);
            if(!state){
                pendingRangeRef.current = null;
                clearPreselection();
            }
        };
        const clearHandler = ()=>clearPreselection();
        eventBus.addListener('switchTextSelector', switchHandler);
        eventBus.addListener('clearTextRects', clearHandler);
        return () => {
            cancelTouchFrame();
            eventBus.removeListener('switchTextSelector', switchHandler);
            eventBus.removeListener('clearTextRects', clearHandler);
        };
    },[])
    useEffect(()=>{
        if(!isOpen) return;
        const selectionChangeHandler = ()=>{
            if(!isOpenRef.current) return;
            const selection = window.getSelection();
            if(selection.rangeCount === 0 || selection.isCollapsed){
                pendingRangeRef.current = null;
                if(touchModeRef.current && touchSelectionActiveRef.current){
                    clearPreselection();
                    eventBus.emit('text-selection-clear');
                }
                return;
            }

            const range = selection.getRangeAt(0).cloneRange();
            if(touchModeRef.current){
                scheduleTouchSelection(range);
            }else{
                pendingRangeRef.current = range;
            }
        };
        const wheelHandler = ()=>setRects(current => current.length === 0 ? current : []);
        const mouseUpHandler = ()=>{
            if(touchModeRef.current) return;
            const range = pendingRangeRef.current;
            if(!range) return;
            pendingRangeRef.current = null;
            setRects(range.getClientRects());
            window.getSelection().removeAllRanges();
            eventBus.emit('changeRect',{rect:range});
        };
        document.addEventListener('selectionchange', selectionChangeHandler);
        document.addEventListener('wheel', wheelHandler);
        document.addEventListener('mouseup', mouseUpHandler);
        return ()=>{
            cancelTouchFrame();
            document.removeEventListener('selectionchange', selectionChangeHandler);
            document.removeEventListener('wheel', wheelHandler);
            document.removeEventListener('mouseup', mouseUpHandler);
        }
    }, [isOpen])
    return (
        <>
            <Rect
                className="slideIn"
                sourceId="text-range"
                priority={10}
                opacity={1}
                element={touchRange}
                translate={{x:0,y:0}}
                pointPosition={null}
                showCursorGlow={false}
                enablePointerLiquid={false}
            />
            <TextRects rects={rects}/>
        </>
    )
  }
  export default TextSelector;
