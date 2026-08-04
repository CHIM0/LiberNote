import React ,{useEffect}from 'react'
import "./Animation.scss";
import eventBus from './eventBus';
eventBus.emit('add-filter', {filter: 
        <filter id="shadow1" key="shadow1" x="0" y="0" width="200%" height="200%" filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
            <feFlood floodOpacity="0" result="BackgroundImageFix"/>
            <feColorMatrix in="SourceAlpha" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 127 0" result="hardAlpha"/>
            <feOffset dy="1"/>
            <feGaussianBlur stdDeviation="3"/>
            <feComposite in2="hardAlpha" operator="out"/>
            <feColorMatrix type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0.25 0"/>
            <feBlend mode="normal" in2="BackgroundImageFix" result="effect1_dropShadow_792_941"/>
            <feBlend mode="normal" in="SourceGraphic" in2="effect1_dropShadow_792_941" result="shape"/>
        </filter>
    }
)
function TextPoint({rangePoint}){
    // 计算位置
    let height = rangePoint.getClientRects()[0].height*0.7;
    let width = height * 0.4;
    let x = rangePoint.getClientRects()[0].left-width/2;
    let y = rangePoint.getClientRects()[0].top+(rangePoint.getClientRects()[0].height-height)/2;
    let rx = width/2;
    let strokeWidth = rx/2;
    // addRangePoints(point,rangePoint);
    return (
        <g className="slideIn" filter='url(#shadow1)'>
            <rect className="text-selector-point" fill="#6f7dff" x={x} y={y} width={width} height={height} rx={rx}></rect>
            <rect className="text-selector-point-stroke" fill="none" stroke="rgba(255,255,255,.92)" x={x+strokeWidth/2} y={y+strokeWidth/2} width={width-strokeWidth} height={height-strokeWidth} rx={rx-strokeWidth/2} strokeWidth={strokeWidth}></rect>
        </g>
    );
  }
  export default TextPoint;
