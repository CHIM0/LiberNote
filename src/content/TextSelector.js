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
    const [rect, setRect] = useState([]);
    const [curRange, setCurRange] = useState({
        startContainer: null,
        endContainer: null,
        startOffset: 0,
        endOffset: 0
    });
    const isOpenRef = useRef(false);
    const touchModeRef = useRef(false);
    const pendingRangeRef = useRef(null);

    function rememberRange(range){
        setCurRange({
            startContainer: range.startContainer,
            endContainer: range.endContainer,
            startOffset: range.startOffset,
            endOffset: range.endOffset
        });
    }
    useEffect(()=>{
        const switchHandler = ({state, touchMode = false}) => {
            isOpenRef.current = state;
            touchModeRef.current = touchMode;
            setIsOpen(state);
            if(!state) pendingRangeRef.current = null;
        };
        const clearHandler = ()=>{
            setRects([]);
        };
        eventBus.addListener('switchTextSelector', switchHandler);
        eventBus.addListener('clearTextRects', clearHandler);
        return () => {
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
                if(touchModeRef.current){
                    setRects([]);
                    eventBus.emit('text-selection-clear');
                }
                return;
            }

            const range = selection.getRangeAt(0).cloneRange();
            pendingRangeRef.current = range;
            if(touchModeRef.current){
                rememberRange(range);
                setRects([]);
                eventBus.emit('text-selection-change',{range});
            }
        };
        const wheelHandler = ()=>setRects([]);
        const mouseUpHandler = ()=>{
            if(touchModeRef.current) return;
            const range = pendingRangeRef.current;
            if(!range) return;
            pendingRangeRef.current = null;
            setRects(range.getClientRects());
            setRect([range.getBoundingClientRect()]);
            rememberRange(range);
            window.getSelection().removeAllRanges();
            eventBus.emit('changeRect',{rect:range});
        };
        document.addEventListener('selectionchange', selectionChangeHandler);
        document.addEventListener('wheel', wheelHandler);
        document.addEventListener('mouseup', mouseUpHandler);
        return ()=>{
            document.removeEventListener('selectionchange', selectionChangeHandler);
            document.removeEventListener('wheel', wheelHandler);
            document.removeEventListener('mouseup', mouseUpHandler);
        }
    }, [isOpen])
    return (
        <>
            <TextRects
                rects={rects}
                curRange={curRange}
                rect={rect}
            />
        </>
    )
  }
  export default TextSelector;
