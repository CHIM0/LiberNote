import React ,{useState, useEffect, useCallback} from 'react'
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
    const [ismousedown, setIsmousedown] = useState(false);
    const selectionChangeHandler = useCallback((e)=>{
        if(!isOpen)return;
        let selection = window.getSelection();
        // selection为空则返回
        if(selection.rangeCount == 0) return;
        let tempRange = selection.getRangeAt(0);
        if(tempRange.startContainer === tempRange.endContainer && tempRange.startOffset === tempRange.endOffset) return;
        // 判断确实选中了东西，则允许mouseup事件触发
        setIsmousedown(true);

    })
    const wheelHandler = useCallback(()=>{
        setRects([]);
    })
    const mouseUpHandler = useCallback(()=>{
        if(ismousedown){
            setIsmousedown(false);
            let selection = window.getSelection();
            let tempRange = selection.getRangeAt(0);
            setRects(tempRange.getClientRects());
            setRect([tempRange.getBoundingClientRect()]);
            // console.log(tempRange.getBoundingClientRect());
            setCurRange({
                startContainer: tempRange.startContainer,
                endContainer: tempRange.endContainer,
                startOffset: tempRange.startOffset,
                endOffset: tempRange.endOffset
            });
            selection.empty();
            eventBus.emit('changeRect',{rect:tempRange});
        }
        
    })
    useEffect(()=>{
        eventBus.addListener('switchTextSelector', ({state}) => {
            console.log('setSwitchTextSelector', state)
            setIsOpen(state);
        })
        eventBus.addListener('switchElementSelector',({state})=>{
            console.log('setSwitchElementSelector', state)
            setIsOpen(state);
        });
        eventBus.addListener('clearTextRects',()=>{
            setRects([]);
        })
    },[])
    useEffect(()=>{
        console.log('isopen change to', isOpen)
        if(!isOpen) return;
        console.log('open!')
        document.addEventListener('selectionchange', selectionChangeHandler);
        document.addEventListener('wheel', wheelHandler);
        document.addEventListener('mouseup', mouseUpHandler);
        return ()=>{
            console.log('remove')
            document.removeEventListener('selectionchange', selectionChangeHandler);
            document.removeEventListener('wheel', wheelHandler);
            document.removeEventListener('mouseup', mouseUpHandler);
        }
    }, [isOpen, selectionChangeHandler, wheelHandler])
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