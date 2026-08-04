import React,{useMemo} from 'react';
import "./Animation.scss";
import "./selected-rect.scss"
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
    const stroke = staticWithElement.darkmode ? 'rgba(198,207,255,0.98)' : 'rgba(98,116,245,0.98)';
    const fill = staticWithElement.darkmode ? 'rgba(164,177,255,0.16)' : 'rgba(98,116,245,0.10)';
    const radius = Math.min(Math.max(staticWithElement.min/8, 8), 16);
    return (<>
        <rect
            className="selected-rect-glow"
            opacity={opacity}
            width={rectShape.width + 6}
            height={rectShape.height + 6}
            x={rectShape.x - 3}
            y={rectShape.y - 3}
            fill="none"
            rx={radius + 3}
            strokeWidth={6}
            stroke={stroke}
        />
        <rect
            className={`selected-rect ${className}`} 
            opacity={opacity}
            width={rectShape.width}
            height={rectShape.height} 
            x={rectShape.x}
            y={rectShape.y}
            fill={fill}
            rx={radius}
            strokeWidth={1.5}
            stroke={stroke}>
        </rect>
    </>
    )
}
export default Rect;
