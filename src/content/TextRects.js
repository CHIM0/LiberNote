import React from 'react';
import { useEffect } from 'react';
import { useState } from 'react';
import "./Animation.scss";
import eventBus from './eventBus';
import {mergeAll} from './sticker/geometry';
eventBus.emit('add-filter', { filter:
        <filter id="shadow2" key="shadow2" x="0" y="0" width="200%" height="200%" filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
            <feFlood floodOpacity="0" result="BackgroundImageFix"/>
            <feColorMatrix in="SourceAlpha" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 127 0" result="hardAlpha"/>
            <feOffset/>
            <feGaussianBlur stdDeviation="0.25"/>
            <feComposite in2="hardAlpha" operator="out"/>
            <feColorMatrix type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0.65 0"/>
            <feBlend mode="normal" in2="BackgroundImageFix" result="effect1_dropShadow_792_940"/>
            <feColorMatrix in="SourceAlpha" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 127 0" result="hardAlpha"/>
            <feOffset dy="2"/>
            <feGaussianBlur stdDeviation="2"/>
            <feComposite in2="hardAlpha" operator="out"/>
            <feColorMatrix type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0.25 0"/>
            <feBlend mode="normal" in2="effect1_dropShadow_792_940" result="effect2_dropShadow_792_940"/>
            <feBlend mode="normal" in="SourceGraphic" in2="effect2_dropShadow_792_940" result="shape"/>
        </filter>
    }
)
// TODO 同一行合并， 包含的合并
    // 创建文本选择框
function TextRects({rects, rect}) {
    const [minrects, setMinrects] = useState([]);
    // const [minrect, setMinrect] = useState([]);
    useEffect(()=>{
        let array = [...rects];
        let tempRects = mergeAll(array);
        setMinrects(tempRects);
        // setMinrect(rect[0]);
    },[rects]);
    return (
        <g className='TextGroup'>
            {/* {minrect?<rect clipPath={'url(#shape)'} fill='rgba(0,0,0,0.15)' x={minrect.x} y={minrect.y} width={minrect.width} height={minrect.height}></rect>:null} */}
            {Array.prototype.map.call(minrects,(
                element => <rect key={element.x+element.y+element.width+element.height} x={element.x} y={element.y} width={element.width} height={element.height} fill="rgba(93,109,247,0.11)" stroke="rgba(93,109,247,0.42)" strokeWidth="1.15" rx="7"></rect>
            ))}
        </g>
    )
}
  export default TextRects;
