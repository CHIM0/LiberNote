import React from 'react';
import { useEffect } from 'react';
import { useState } from 'react';
import "./Animation.scss";
import eventBus from './eventBus';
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
function mergeAll(array) {
    let newArr, didMerge, i;
    sort(array);
    do {
        newArr = [];
        didMerge = false;
        i = 0;
        while (i < array.length) {
            const curr = array[i];
            const next = array[i + 1];
            if (intersects(curr, next)) {
                newArr.push(merge(curr, next));
                i++;
                didMerge = true;
            } else {
                newArr.push(curr);
            }
            i++;
        }
        if (newArr.length > 0) {
          array = newArr; 
        }
    } while (didMerge);
    return array;
}
function sort(array) {
    array.sort((r1, r2) => {
        if (r1.y === r2.y) {
            return r1.x - r2.x;
        }
        return r1.y - r2.y;
    });
}
function intersects(r1, r2) {
    if (!r2) {
        return false;
    }
    // 膨胀大小 b = 1;
    let b = 0;
    return !(r2.x > r1.x + r1.width+b
        || r2.x + r2.width+b < r1.x
        || r2.y > r1.y + r1.height+b
        || r2.y + r2.height+b < r1.y
    );
}
function merge(r1, r2) {
    // const width = r1.width > r2.width ? r1.width : r2.width + Math.abs(r2.x - r1.x);
    // const height = r1.height > r2.height ? r1.height : r2.height + Math.abs(r2.y - r1.y);
    const width = r1.x > r2.x ? r1.x - r2.x + r1.width : r2.x - r1.x + r2.width;
    const height = r1.y > r2.y ? r1.y - r2.y + r1.height : r2.y - r1.y + r2.height;
    return {
        x: Math.min(r1.x, r2.x),
        y: Math.min(r1.y, r2.y),
        width: width,
        height: height
    }
}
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
                element => <rect key={element.x+element.y+element.width+element.height} x={element.x} y={element.y} width={element.width} height={element.height} fill="rgba(98,116,245,0.13)" stroke="rgba(98,116,245,0.34)" strokeWidth="1" rx="6"></rect>
            ))}
        </g>
    )
}
  export default TextRects;
