import React,{useMemo} from 'react';
import "./Animation.scss";
import "./selected-rect.scss"
// TODO 渐出动画
    // 创建文本选择框
// function Rect({element,className,opacity,translate, pointPosition}) {
//     if(element == null) return;
//     let shape = element.getBoundingClientRect();
//     let min = Math.min(shape.width,shape.height);
//     let max = Math.max(shape.width,shape.height);
//     return (<>
//         <defs>
//             <radialGradient id="element_seleted_rect_radiaGradient" 
//                 cx="0" cy="0" r="1" 
//                 gradientUnits="userSpaceOnUse"
//                 gradientTransform={`translate(${pointPosition.x} ${pointPosition.y}) rotate(90) scale(${max} ${max})`}
//             >
//             <stop stopColor="black" stopOpacity="0.05"/>
//             <stop offset="1" stopOpacity="0.15"/>
//             </radialGradient>
//         </defs>
//         <rect
//             className={`selected-rect ${className}`} 
//             opacity={opacity}
//             width={shape.width}
//             height={shape.height} 
//             x={shape.left}
//             y={shape.top}
//             fill="url(#element_seleted_rect_radiaGradient)"
//             transform={`translate(${translate.x} ${translate.y})`}
//             rx={Math.min(min/10,10)}
//             strokeWidth={0.5}
//             stroke='black'>
//         </rect>
//     </>
//     )
// }
// 获取元素的真实背景颜色
function isDark(element){
    let cur = element;
    let backgroundColor = window.getComputedStyle(cur).backgroundColor;
    // 如果是无色或者继承色，则获取父元素的背景颜色
    while(backgroundColor == 'rgba(0, 0, 0, 0)' || backgroundColor == 'transparent' || cur?.tagName === 'IMG'){
        if(cur.parentElement == null) break;
        else{
            cur = cur.parentElement;
            backgroundColor = window.getComputedStyle(cur).backgroundColor;
        }
    }
    // 获得背景颜色，计算明度
    let color = backgroundColor.split('(')[1].split(')')[0].split(',');
    let rgba = {
        r: Number(color[0]),
        g: Number(color[1]),
        b: Number(color[2]),
        a: isNaN(Number(color[3])) ? 1 : Number(color[3])
    }
    if(rgba.a === 0) return false;
    let L = 0.3*rgba.r + 0.59*rgba.g + 0.11*rgba.b;
    // console.log(rgba, L)
    return L > 127.5 ? false : true;
}
// pointPosition: 指针位置，用来渲染radialGradient渐变填充
// translate: 图形偏移量
// opacity: 图形透明度
// className: 图形类名，此处用来控制图形动画
// element： 需要包裹的元素
// darkmode: 是否黑夜模式，boolean
function Rect({element,className,opacity,translate, pointPosition}) {
    if(element == null) return;
    const staticWithElement = useMemo(()=>{
        let shape = element.getBoundingClientRect();
        // console.log('recount!')
        return {
            shape: shape,
            min: Math.min(shape.width,shape.height),
            max: Math.max(shape.width,shape.height),
            darkmode: element.startContainer ? isDark(element.startContainer.parentElement) : isDark(element)
        }
    },[element]);
    let rectShape = {
        width: staticWithElement.shape.width + Math.abs(translate.x),
        height: staticWithElement.shape.height + Math.abs(translate.y),
        x: staticWithElement.shape.left + Math.min(translate.x,0),
        y: staticWithElement.shape.top + Math.min(translate.y,0),
    }
    return (<>
        <defs>
            <radialGradient id="element_seleted_rect_radiaGradient" 
                cx="0" cy="0" r="1" 
                gradientUnits="userSpaceOnUse"
                gradientTransform={`translate(${pointPosition.x} ${pointPosition.y}) rotate(90) scale(${staticWithElement.max} ${staticWithElement.max})`}
            >
            <stop stopColor={staticWithElement.darkmode?'white':'black'} stopOpacity={staticWithElement.darkmode?0.10:0.05}/>
            <stop offset="1" stopOpacity={staticWithElement.darkmode?0.05:0.15}/>
            </radialGradient>
        </defs>
        <rect
            className={`selected-rect ${className}`} 
            opacity={opacity}
            width={rectShape.width}
            height={rectShape.height} 
            x={rectShape.x}
            y={rectShape.y}
            fill="url(#element_seleted_rect_radiaGradient)"
            // transform={`translate(${translate.x} ${translate.y})`}
            rx={Math.min(staticWithElement.min/10,10)}
            strokeWidth={1}
            stroke={staticWithElement.darkmode?'rgba(255,255,255,1)':'rgba(0,0,0,1)'}>
        </rect>
    </>
    )
}
export default Rect;