import React,{useMemo, useState, useEffect, useRef} from 'react';
import "./Animation.scss";
import "./selected-rect.scss"
import {computeLiquidMetrics, smoothstep01} from './liquidPhysics';

function clamp(value, min, max){
    return Math.min(Math.max(value, min), max);
}

function round2(value){
    return Math.round(value * 100) / 100;
}

const LIQUID_TOTAL_POINTS = 176;
const LIQUID_EDGE_POINTS = 32;
const LIQUID_CORNER_POINTS = 12;

// 固定分段采样：四条直边各 32 点、四个圆角弧各 12 点（含接缝重复点）。
// 任何形状的第 i 个点都对应同一个“语义位置”（上边第 k 点 / 右上弧第 k 点 …），
// 因此不同宽高比的矩形之间按索引变形时，点与点一一对应，不会拉出梯形。
function roundedRectOutlinePoints(rect, radius){
    const r = clamp(radius, 0, Math.min(rect.width, rect.height) / 2);
    const left = rect.left;
    const top = rect.top;
    const right = left + rect.width;
    const bottom = top + rect.height;
    const x0 = left + r;
    const x1 = right - r;
    const y0 = top + r;
    const y1 = bottom - r;
    const points = [];
    const pushEdge = (ax, ay, bx, by, nx, ny) => {
        for(let i = 0; i < LIQUID_EDGE_POINTS; i++){
            const t = i / (LIQUID_EDGE_POINTS - 1);
            points.push({x: ax + (bx - ax) * t, y: ay + (by - ay) * t, nx, ny});
        }
    };
    const pushArc = (cx, cy, startAngle, endAngle) => {
        for(let i = 0; i < LIQUID_CORNER_POINTS; i++){
            const angle = startAngle + (endAngle - startAngle) * i / (LIQUID_CORNER_POINTS - 1);
            points.push({
                x: cx + r * Math.cos(angle),
                y: cy + r * Math.sin(angle),
                nx: Math.cos(angle),
                ny: Math.sin(angle),
            });
        }
    };
    pushEdge(x0, top, x1, top, 0, -1);
    pushArc(x1, y0, -Math.PI / 2, 0);
    pushEdge(right, y0, right, y1, 1, 0);
    pushArc(x1, y1, 0, Math.PI / 2);
    pushEdge(x1, bottom, x0, bottom, 0, 1);
    pushArc(x0, y1, Math.PI / 2, Math.PI);
    pushEdge(left, y1, left, y0, -1, 0);
    pushArc(x0, y0, Math.PI, Math.PI * 1.5);
    return points;
}

// 对预计算好的轮廓点施加局部凸起，生成 d 字符串
function buildLiquidPath(outlinePoints, anchor, bulge, sigma){
    const parts = [];
    outlinePoints.forEach((point, index) => {
        const distance = Math.hypot(point.x - anchor.x, point.y - anchor.y);
        const falloff = Math.exp(-(distance * distance) / (2 * sigma * sigma));
        const dx = point.x + point.nx * bulge * falloff;
        const dy = point.y + point.ny * bulge * falloff;
        parts.push(`${index === 0 ? 'M' : 'L'}${round2(dx)} ${round2(dy)}`);
    });
    return `${parts.join('')}Z`;
}

function pathBounds(d){
    const nums = String(d ?? '').match(/-?\d+(?:\.\d+)?/g) ?? [];
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for(let i = 0; i < nums.length; i += 2){
        const x = Number(nums[i]);
        const y = Number(nums[i + 1]);
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
    }
    if(!Number.isFinite(minX)) return null;
    return {left: minX, top: minY, width: maxX - minX, height: maxY - minY};
}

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

// pointPosition: 指针位置，用来定位metaball液滴和radialGradient渐变填充
// translate: 图形偏移量，同时作为接近边缘时的表面张力强度
// opacity: 图形透明度
// className: 图形类名，此处用来控制图形动画
// element： 需要包裹的元素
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
    const baseShape = staticWithElement.shape;
    // 滤镜裁剪包络：元素切换时先覆盖新旧矩形的并集，路径变形期间不会被新滤镜区域裁掉。
    // 必须在渲染阶段同步更新，确保切换后的第一帧就使用并集区域，而不是先画一帧裁剪后的形状。
    const previousShapeRef = useRef(baseShape);
    const envelopeTimerRef = useRef(null);
    const morphJobRef = useRef(null);
    const lastBasePathRef = useRef('');
    const currentMorphPathRef = useRef('');
    const glowPathRef = useRef(null);
    const fillPathRef = useRef(null);
    const outlinePathRef = useRef(null);
    const clipPathRef = useRef(null);
    const [transitionEnvelope, setTransitionEnvelope] = useState(null);
    const [morphing, setMorphing] = useState(false);
    const previousShape = previousShapeRef.current;
    useEffect(() => () => {
        if(envelopeTimerRef.current) clearTimeout(envelopeTimerRef.current);
    }, []);
    const liquidBounds = {
        width: baseShape.width + Math.abs(translate.x),
        height: baseShape.height + Math.abs(translate.y),
        x: baseShape.left + Math.min(translate.x,0),
        y: baseShape.top + Math.min(translate.y,0),
    };
    const viewportArea = Math.max(1, window.innerWidth * window.innerHeight);
    const coverage = clamp((baseShape.width * baseShape.height) / viewportArea, 0, 1);
    const visualFade = 1 - 0.62 * Math.pow(coverage, 0.72);
    const surfaceColor = staticWithElement.darkmode ? '#c6cfff' : '#6274f5';
    const glowColor = staticWithElement.darkmode ? '#dce2ff' : '#7184ff';
    const fillOpacity = (staticWithElement.darkmode ? 0.16 : 0.10) * visualFade;
    const strokeOpacity = 0.98 * visualFade;
    const edgeGlowOpacity = (staticWithElement.darkmode ? 0.42 : 0.32) * visualFade;
    const pointerX = Number.isFinite(pointPosition?.x) ? pointPosition.x : baseShape.left + baseShape.width / 2;
    const pointerY = Number.isFinite(pointPosition?.y) ? pointPosition.y : baseShape.top + baseShape.height / 2;
    // 液体物理模型：与 ElementSelector 的取消判定共用同一模块，
    // 保证“液滴分离”的时机在渲染和交互侧完全一致。
    const metrics = computeLiquidMetrics(baseShape, {x: pointerX, y: pointerY});
    const {
        shortSide,
        fullDropletRadius,
        radius,
        anchor,
        stretch,
        pull,
        bulge,
        bulgeMax,
        bulgeSigma,
        neckRadius,
        neckOffset,
        directionX,
        directionY,
        neckX,
        neckY,
        dropletRadius,
        relaxing,
        dropletGlowRadius,
    } = metrics;

    // Classic SVG gooey/metaball calibration from gooey-react (MIT):
    // https://github.com/luukdv/gooey-react
    const sizeResponse = 1 - Math.exp(-shortSide / 180);
    const gooBlur = 2.5 + 6 * sizeResponse;
    const gooAlpha = gooBlur * 6;
    const gooShift = gooAlpha / -2;
    const gooMatrix = `1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 ${gooAlpha} ${gooShift}`;

    // 液滴形状：被拉出时沿拉力方向轻微拉长，更像被拽离的真实液滴
    const dropletAngle = Math.atan2(directionY, directionX) * 180 / Math.PI;
    const dropletScaleX = 1 + 0.18 * pull;
    const dropletScaleY = 1 - 0.10 * pull;
    const dropletTransform = `translate(${round2(pointerX)} ${round2(pointerY)}) rotate(${round2(dropletAngle)}) scale(${round2(dropletScaleX)} ${round2(dropletScaleY)}) translate(${round2(-pointerX)} ${round2(-pointerY)})`;
    // 轮廓基础点只随矩形尺寸变化，拖拽过程中复用，避免每帧重复做分段/圆弧计算
    const outlinePoints = useMemo(
        () => roundedRectOutlinePoints(baseShape, radius),
        [baseShape, radius],
    );
    const basePath = buildLiquidPath(outlinePoints, anchor, bulge, bulgeSigma);
    // —— 元素切换：更慢、更明显的非线性变形 ——
    // 中间经过一个“药丸/圆”形关键帧：四条边的中点先就位、四角最后填满，
    // 呈现水滴从中间向四周铺开的感觉。
    if(previousShape !== baseShape){
        // 如果上一段变形还没放完，从“当前视觉位置”继续，
        // 而不是从上一个目标形状跳变（经过大选框再落到中等选框的场景）。
        const currentStart = currentMorphPathRef.current || lastBasePathRef.current || basePath;
        const startBounds = pathBounds(currentStart) ?? {
            left: previousShape.left,
            top: previousShape.top,
            width: previousShape.width,
            height: previousShape.height,
        };
        const prevCenterX = startBounds.left + startBounds.width / 2;
        const prevCenterY = startBounds.top + startBounds.height / 2;
        const curCenterX = baseShape.left + baseShape.width / 2;
        const curCenterY = baseShape.top + baseShape.height / 2;
        const travel = Math.hypot(curCenterX - prevCenterX, curCenterY - prevCenterY)
            + (Math.abs(baseShape.width - startBounds.width) + Math.abs(baseShape.height - startBounds.height)) * 0.5;
        const duration = clamp(140 + travel * 0.45, 140, 360);
        const midRect = {
            left: (startBounds.left + baseShape.left) / 2,
            top: (startBounds.top + baseShape.top) / 2,
            width: (startBounds.width + baseShape.width) / 2,
            height: (startBounds.height + baseShape.height) / 2,
        };
        const midOutline = roundedRectOutlinePoints(midRect, Math.min(midRect.width, midRect.height) / 2);
        const midPath = buildLiquidPath(
            midOutline,
            {x: midRect.left + midRect.width / 2, y: midRect.top + midRect.height / 2},
            0,
            1,
        );
        previousShapeRef.current = baseShape;
        setTransitionEnvelope({
            left: Math.min(startBounds.left, baseShape.left),
            top: Math.min(startBounds.top, baseShape.top),
            right: Math.max(startBounds.left + startBounds.width, baseShape.left + baseShape.width),
            bottom: Math.max(startBounds.top + startBounds.height, baseShape.top + baseShape.height),
        });
        morphJobRef.current = {
            start: currentStart,
            mid: midPath,
            end: basePath,
            duration,
        };
        setMorphing(true);
        if(envelopeTimerRef.current) clearTimeout(envelopeTimerRef.current);
        envelopeTimerRef.current = setTimeout(() => setTransitionEnvelope(null), duration + 60);
    }

    // 用 Web Animations 播放 起点 → 药丸/圆 → 终点 的三段式变形；
    // 第一段 ease-in（开头慢）、第二段 ease-out（结尾慢），中间最快。
    // 用 requestAnimationFrame 直接插值 d，播放 起点 → 药丸/圆 → 终点 的三段式变形；
    // 前一半 ease-in（开头慢）、后一半 ease-out（结尾慢），中间最快。
    useEffect(() => {
        const job = morphJobRef.current;
        if(!job) return undefined;
        morphJobRef.current = null;
        const paths = [
            glowPathRef.current,
            fillPathRef.current,
            outlinePathRef.current,
            clipPathRef.current,
        ].filter(Boolean);
        if(paths.length === 0) return undefined;
        const numbersOf = d => d.match(/-?\d+(?:\.\d+)?/g).map(Number);
        const startNumbers = numbersOf(job.start);
        const midNumbers = numbersOf(job.mid);
        const endNumbers = numbersOf(job.end);
        // 立方缓入缓出：开头和末尾明显更慢
        const easeInOut = t => t < 0.5
            ? 4 * t * t * t
            : 1 - Math.pow(-2 * t + 2, 3) / 2;
        const buildD = nums => {
            let d = `M${round2(nums[0])} ${round2(nums[1])}`;
            for(let i = 2; i < nums.length; i += 2){
                d += `L${round2(nums[i])} ${round2(nums[i + 1])}`;
            }
            return `${d}Z`;
        };
        const applyFrame = progress => {
            // 二次贝塞尔：起点 → 药丸/圆（控制点）→ 终点，
            // 中间帧被药丸控制点“拉圆”，呈现水滴从中间向四周铺开
            const p = easeInOut(progress);
            const w0 = (1 - p) * (1 - p);
            const w1 = 2 * p * (1 - p);
            const w2 = p * p;
            const frameD = buildD(startNumbers.map((value, i) => (
                w0 * value + w1 * midNumbers[i] + w2 * endNumbers[i]
            )));
            currentMorphPathRef.current = frameD;
            for(const path of paths) path.setAttribute('d', frameD);
        };
        const startTime = performance.now();
        let frameId = null;
        const tick = now => {
            const progress = Math.min(1, (now - startTime) / job.duration);
            applyFrame(progress);
            if(progress < 1){
                frameId = requestAnimationFrame(tick);
            }else{
                // 结束帧使用最新渲染的路径（拖拽中的凸起可能已变化）
                const finalD = lastBasePathRef.current || job.end;
                currentMorphPathRef.current = finalD;
                for(const path of paths) path.setAttribute('d', finalD);
                setMorphing(false);
            }
        };
        frameId = requestAnimationFrame(tick);
        const safetyTimer = setTimeout(() => setMorphing(false), job.duration + 60);
        return () => {
            if(frameId !== null) cancelAnimationFrame(frameId);
            clearTimeout(safetyTimer);
        };
    }, [baseShape]);

    // 记录上一帧路径，作为下一次切换的变形起点
    useEffect(() => {
        lastBasePathRef.current = basePath;
        // 非变形状态下，当前视觉路径就是最新渲染的路径
        if(!morphing){
            currentMorphPathRef.current = basePath;
        }
    });
    // 切换渲染时先显示起点路径，避免“先闪一帧目标形状、再从起点变形”的跳变
    const renderPath = morphJobRef.current
        ? morphJobRef.current.start
        : (currentMorphPathRef.current || basePath);
    // 液滴/液颈在描边、发光、填充三层里用同一个透明度平滑过渡：
    // 深度在选框内部时为 0（不影响边框），越过边缘后逐渐显现，
    // 消除“边缘内外摆动时圆点/底色突起突然出现”的跳变。
    const outlineDropletOpacity = smoothstep01((stretch + 3) / 6);
    // 柔光晕在接近选框边界时淡出，避免被裁剪+模糊后在边框附近形成无描边的亮色突起
    const haloFade = stretch >= 0
        ? 1
        : smoothstep01((-stretch) / (dropletGlowRadius * 0.9));
    const activeDroplet = dropletRadius > 0.01;
    const liquidReach = Math.max(fullDropletRadius, bulgeMax, neckOffset + neckRadius);
    const envelope = transitionEnvelope ?? {
        left: baseShape.left,
        top: baseShape.top,
        right: baseShape.right,
        bottom: baseShape.bottom,
    };
    const visibleLeft = Math.min(envelope.left,activeDroplet ? pointerX - liquidReach : envelope.left);
    const visibleTop = Math.min(envelope.top,activeDroplet ? pointerY - liquidReach : envelope.top);
    const visibleRight = Math.max(envelope.right,activeDroplet ? pointerX + liquidReach : envelope.right);
    const visibleBottom = Math.max(envelope.bottom,activeDroplet ? pointerY + liquidReach : envelope.bottom);
    const edgeGlowBlur = Math.min(Math.max(staticWithElement.min / 16,3.5),7.5);
    const filterBleed = Math.max(edgeGlowBlur * 4 + 4,gooBlur * 4 + 4);
    const filterBounds = {
        x: visibleLeft - filterBleed,
        y: visibleTop - filterBleed,
        width: visibleRight - visibleLeft + filterBleed * 2,
        height: visibleBottom - visibleTop + filterBleed * 2,
    };
    const gradientOpacity = value => value * visualFade;
    return (<>
        <defs>
            <filter
                id="libernote-preselection-goo"
                filterUnits="userSpaceOnUse"
                x={filterBounds.x}
                y={filterBounds.y}
                width={filterBounds.width}
                height={filterBounds.height}
                colorInterpolationFilters="sRGB"
                data-goo-calibration="gooey-react"
            >
                <feGaussianBlur in="SourceGraphic" stdDeviation={gooBlur} result="blur"/>
                <feColorMatrix in="blur" type="matrix" values={gooMatrix} result="goo"/>
                <feComposite in="SourceGraphic" in2="goo" operator="atop"/>
            </filter>
            <filter
                id="libernote-preselection-goo-outline"
                filterUnits="userSpaceOnUse"
                x={filterBounds.x}
                y={filterBounds.y}
                width={filterBounds.width}
                height={filterBounds.height}
                colorInterpolationFilters="sRGB"
            >
                <feGaussianBlur in="SourceGraphic" stdDeviation={gooBlur} result="blur"/>
                <feColorMatrix in="blur" type="matrix" values={gooMatrix} result="goo"/>
                <feMorphology in="goo" operator="erode" radius="1.5" result="eroded"/>
                <feComposite in="goo" in2="eroded" operator="out"/>
            </filter>
            <filter
                id="libernote-preselection-edge-glow"
                filterUnits="userSpaceOnUse"
                x={filterBounds.x}
                y={filterBounds.y}
                width={filterBounds.width}
                height={filterBounds.height}
                colorInterpolationFilters="sRGB"
            >
                <feGaussianBlur in="SourceGraphic" stdDeviation={gooBlur} result="blur"/>
                <feColorMatrix in="blur" type="matrix" values={gooMatrix} result="goo"/>
                <feMorphology in="goo" operator="erode" radius="2" result="eroded"/>
                <feComposite in="goo" in2="eroded" operator="out" result="edge"/>
                <feGaussianBlur data-edge-glow-blur="true" in="edge" stdDeviation={edgeGlowBlur}/>
            </filter>
            <radialGradient
                id="libernote-preselection-droplet-glow"
                gradientUnits="userSpaceOnUse"
                cx="0"
                cy="0"
                r="1"
                gradientTransform={`translate(${pointerX} ${pointerY}) scale(${dropletGlowRadius})`}
            >
                <stop offset="0" stopColor="#ffffff" stopOpacity={gradientOpacity(0.32)}/>
                <stop offset="0.34" stopColor={glowColor} stopOpacity={gradientOpacity(0.17)}/>
                <stop offset="1" stopColor={glowColor} stopOpacity="0"/>
            </radialGradient>
            <filter
                id="libernote-preselection-halo-soften"
                x="-30%"
                y="-30%"
                width="160%"
                height="160%"
            >
                <feGaussianBlur in="SourceGraphic" stdDeviation={Math.max(4, dropletGlowRadius * 0.12)}/>
            </filter>
        </defs>
        <g
            className={`selected-rect-glow ${className}${relaxing ? ' selected-rect-relaxing' : ''}${morphing ? ' selected-rect-morphing' : ''}`}
            opacity={opacity}
            width={liquidBounds.width}
            height={liquidBounds.height}
            x={liquidBounds.x}
            y={liquidBounds.y}
            filter="url(#libernote-preselection-edge-glow)"
            style={{'--libernote-edge-glow-opacity': edgeGlowOpacity}}
        >
            <path ref={glowPathRef} className="selected-rect-goo-base-shape" d={renderPath} fill={surfaceColor}/>
            <circle className="selected-rect-goo-neck" cx={neckX} cy={neckY} r={neckRadius} fill={surfaceColor} opacity={outlineDropletOpacity}/>
            <circle className="selected-rect-goo-shape" cx={pointerX} cy={pointerY} r={dropletRadius} fill={surfaceColor} transform={dropletTransform} opacity={outlineDropletOpacity}/>
        </g>
        <g
            className={`selected-rect ${className}${relaxing ? ' selected-rect-relaxing' : ''}${morphing ? ' selected-rect-morphing' : ''}`}
            opacity={opacity}
            width={liquidBounds.width}
            height={liquidBounds.height}
            x={liquidBounds.x}
            y={liquidBounds.y}
            data-liquid-surface="true"
            data-liquid-model="gooey-react-metaball"
            data-visual-opacity={visualFade}
            data-droplet-max-radius={fullDropletRadius}
        >
            <clipPath id="libernote-preselection-liquid-clip">
                <path ref={clipPathRef} className="selected-rect-goo-base-shape" d={renderPath}/>
            </clipPath>
            <g className="selected-rect-fill" opacity={fillOpacity} filter="url(#libernote-preselection-goo)">
                <path ref={fillPathRef} className="selected-rect-goo-base selected-rect-goo-base-shape" d={renderPath} fill={surfaceColor}/>
                <circle className="selected-rect-goo-neck" cx={neckX} cy={neckY} r={neckRadius} fill={surfaceColor} opacity={outlineDropletOpacity}/>
                <circle className="selected-rect-goo-droplet selected-rect-goo-shape" cx={pointerX} cy={pointerY} r={dropletRadius} fill={surfaceColor} transform={dropletTransform} opacity={outlineDropletOpacity}/>
            </g>
            <g className="selected-rect-stroke" opacity={strokeOpacity} filter="url(#libernote-preselection-goo-outline)">
                <path ref={outlinePathRef} className="selected-rect-goo-base-shape" d={renderPath} fill={surfaceColor}/>
                <circle className="selected-rect-goo-neck" cx={neckX} cy={neckY} r={neckRadius} fill={surfaceColor} opacity={outlineDropletOpacity}/>
                <circle className="selected-rect-goo-shape" cx={pointerX} cy={pointerY} r={dropletRadius} fill={surfaceColor} transform={dropletTransform} opacity={outlineDropletOpacity}/>
            </g>
        </g>
        {showCursorGlow && <circle
            className={`selected-rect-droplet-glow ${className}`}
            data-droplet-glow="true"
            opacity={opacity * haloFade}
            cx={pointerX}
            cy={pointerY}
            r={dropletGlowRadius}
            filter="url(#libernote-preselection-halo-soften)"
            clipPath="url(#libernote-preselection-liquid-clip)"
            fill="url(#libernote-preselection-droplet-glow)"
        />}
    </>);
}
export default Rect;
