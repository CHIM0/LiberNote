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
function Rect({element,className,opacity,translate, pointPosition, showCursorGlow = true}) {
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
    const glowColor = staticWithElement.darkmode ? '#dce2ff' : '#7184ff';
    const diffuseRadiusX = Math.min(Math.max(rectShape.width * 0.42, 72), 300);
    const diffuseRadiusY = Math.min(Math.max(rectShape.height * 0.78, 64), 220);
    const specularRadiusX = Math.min(Math.max(rectShape.width * 0.22, 56), 160);
    const specularRadiusY = Math.min(Math.max(rectShape.height * 0.34, 28), 72);
    const specularOffsetX = Math.min(Math.max(rectShape.width * 0.04, 10), 22);
    const specularOffsetY = Math.min(Math.max(rectShape.height * 0.07, 8), 18);
    const edgeGlowBlur = Math.min(Math.max(staticWithElement.min / 16, 3.5), 7.5);
    const edgeGlowBleed = edgeGlowBlur * 4 + 4;
    const edgeGlowOpacity = staticWithElement.darkmode ? 0.42 : 0.32;
    const radius = Math.min(Math.max(staticWithElement.min/8, 8), 16);
    return (<>
        <defs>
            <filter
                id="libernote-preselection-edge-glow"
                filterUnits="userSpaceOnUse"
                x={rectShape.x - edgeGlowBleed}
                y={rectShape.y - edgeGlowBleed}
                width={rectShape.width + edgeGlowBleed * 2}
                height={rectShape.height + edgeGlowBleed * 2}
                colorInterpolationFilters="sRGB"
            >
                <feGaussianBlur in="SourceGraphic" stdDeviation={edgeGlowBlur}/>
            </filter>
            <radialGradient
                id="libernote-preselection-cursor-glow"
                gradientUnits="userSpaceOnUse"
                cx="0"
                cy="0"
                r="1"
                gradientTransform={`translate(${pointPosition.x} ${pointPosition.y}) rotate(-12) scale(${diffuseRadiusX} ${diffuseRadiusY})`}
            >
                <stop offset="0" stopColor="#ffffff" stopOpacity={staticWithElement.darkmode ? 0.18 : 0.16}/>
                <stop offset="0.24" stopColor="#cfd7ff" stopOpacity={staticWithElement.darkmode ? 0.15 : 0.11}/>
                <stop offset="0.60" stopColor={glowColor} stopOpacity={staticWithElement.darkmode ? 0.07 : 0.04}/>
                <stop offset="1" stopColor={glowColor} stopOpacity="0"/>
            </radialGradient>
            <radialGradient
                id="libernote-preselection-specular-glow"
                gradientUnits="userSpaceOnUse"
                cx="0"
                cy="0"
                r="1"
                gradientTransform={`translate(${pointPosition.x - specularOffsetX} ${pointPosition.y - specularOffsetY}) rotate(-18) scale(${specularRadiusX} ${specularRadiusY})`}
            >
                <stop offset="0" stopColor="#ffffff" stopOpacity={staticWithElement.darkmode ? 0.34 : 0.46}/>
                <stop offset="0.20" stopColor="#ffffff" stopOpacity={staticWithElement.darkmode ? 0.24 : 0.30}/>
                <stop offset="0.52" stopColor="#eef1ff" stopOpacity={staticWithElement.darkmode ? 0.11 : 0.13}/>
                <stop offset="1" stopColor="#eef1ff" stopOpacity="0"/>
            </radialGradient>
        </defs>
        <rect
            className={`selected-rect-glow ${className}`}
            opacity={opacity}
            width={rectShape.width + 4}
            height={rectShape.height + 4}
            x={rectShape.x - 2}
            y={rectShape.y - 2}
            fill="none"
            rx={radius + 2}
            strokeWidth={3}
            stroke={stroke}
            filter="url(#libernote-preselection-edge-glow)"
            style={{'--libernote-edge-glow-opacity': edgeGlowOpacity}}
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
        {showCursorGlow && <rect
                className={`selected-rect-cursor-glow ${className}`}
                data-selection-cursor-glow="true"
                opacity={opacity}
                width={rectShape.width}
                height={rectShape.height}
                x={rectShape.x}
                y={rectShape.y}
                fill="url(#libernote-preselection-cursor-glow)"
                rx={radius}
            />}
        {showCursorGlow && <rect
                className={`selected-rect-specular-glow ${className}`}
                data-selection-specular-glow="true"
                opacity={opacity}
                width={rectShape.width}
                height={rectShape.height}
                x={rectShape.x}
                y={rectShape.y}
                fill="url(#libernote-preselection-specular-glow)"
                rx={radius}
            />}
    </>
    )
}
export default Rect;
