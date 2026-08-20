import React,{useMemo, useState, useEffect, useLayoutEffect, useRef} from 'react';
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
    const cutoffSq = sigma * sigma * 16;
    const twoSigmaSq = 2 * sigma * sigma;
    for(let index = 0; index < outlinePoints.length; index++){
        const point = outlinePoints[index];
        const dx = point.x - anchor.x;
        const dy = point.y - anchor.y;
        const distSq = dx * dx + dy * dy;
        const command = index === 0 ? 'M' : 'L';
        if(distSq > cutoffSq){
            // 远离锚点的点位移≈0（exp < 0.0003），直接输出原坐标，跳过开方/指数
            parts.push(`${command}${round2(point.x)} ${round2(point.y)}`);
            continue;
        }
        const falloff = Math.exp(-distSq / twoSigmaSq);
        parts.push(`${command}${round2(point.x + point.nx * bulge * falloff)} ${round2(point.y + point.ny * bulge * falloff)}`);
    }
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

function numbersBounds(nums){
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for(let i = 0; i < nums.length; i += 2){
        const x = nums[i];
        const y = nums[i + 1];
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
function Rect({
    element,
    className,
    opacity,
    translate,
    pointPosition,
    showCursorGlow = true,
    enablePointerLiquid = true,
}) {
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
    const restPathRef = useRef('');
    const restPathShapeRef = useRef(null);
    const lastDropletRef = useRef({r: 0, detached: false, separationSpeed: 0});
    const dropletOpacityRef = useRef(0);
    const pointerRef = useRef({x: 0, y: 0});
    const pointerSpeedRef = useRef(0);
    const lastPointerPosRef = useRef({x: 0, y: 0});
    const lastPointerTimeRef = useRef(0);
    const speedDecayTimerRef = useRef(null);
    const speedDecayRunningRef = useRef(false);
    const carriedFadeTimerRef = useRef(null);
    const [, setSpeedTick] = useState(0);
    const glowPathRef = useRef(null);
    const fillPathRef = useRef(null);
    const outlinePathRef = useRef(null);
    const clipPathRef = useRef(null);
    const gooFilterRef = useRef(null);
    const gooOutlineFilterRef = useRef(null);
    const edgeGlowFilterRef = useRef(null);
    const filterReachRef = useRef(40);
    const [transitionEnvelope, setTransitionEnvelope] = useState(null);
    const [morphing, setMorphing] = useState(false);
    const [carriedDroplet, setCarriedDroplet] = useState(null);
    const [carriedFading, setCarriedFading] = useState(false);
    const previousShape = previousShapeRef.current;
    useEffect(() => () => {
        if(envelopeTimerRef.current) clearTimeout(envelopeTimerRef.current);
        if(carriedFadeTimerRef.current) clearTimeout(carriedFadeTimerRef.current);
        if(speedDecayTimerRef.current) clearTimeout(speedDecayTimerRef.current);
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
    // 指针速度感知：EMA 平滑瞬时速度，用于快速移动时抑制瞬态液滴/液颈
    let pointerSpeed = 0;
    if(enablePointerLiquid){
        const speedNow = performance.now();
        const speedDt = lastPointerTimeRef.current > 0 ? speedNow - lastPointerTimeRef.current : 0;
        const speedDist = Math.hypot(pointerX - lastPointerPosRef.current.x, pointerY - lastPointerPosRef.current.y);
        let instSpeed = speedDt > 0 && speedDt <= 120 ? speedDist / speedDt : 0;
        // 单次指针更新跨越较大距离（瞬移/快速甩动）直接视为高速，
        // 避免“停顿后瞬移”因 dt 过长被误判为静止
        if(speedDist > 36) instSpeed = Math.max(instSpeed, 4);
        pointerSpeedRef.current = pointerSpeedRef.current * 0.7 + instSpeed * 0.3;
        lastPointerPosRef.current = {x: pointerX, y: pointerY};
        lastPointerTimeRef.current = speedNow;
        pointerSpeed = pointerSpeedRef.current;
    }
    // 液体物理模型：与 ElementSelector 的取消判定共用同一模块，
    // 保证“液滴分离”的时机在渲染和交互侧完全一致。
    const pointerMetrics = computeLiquidMetrics(baseShape, {x: pointerX, y: pointerY});
    // 文本长按选择只有不断变化的 Range，没有代表液体拉力的真实指针坐标。
    // 此时保持静止液面，避免把占位坐标误判为选框外的分离液滴。
    const metrics = enablePointerLiquid
        ? pointerMetrics
        : {
            ...pointerMetrics,
            stretch: -Math.max(pointerMetrics.bulgeZone, 4),
            pull: 0,
            bulge: 0,
            neckRadius: 0,
            neckOffset: 0,
            dropletRadius: 0,
            relaxing: false,
        };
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
    // 快速移动抑制：速度 ≥ 2.2 px/ms 时液滴/液颈完全淡出；
    // 已分离（relaxing）的液滴保持显示，维持“分离后液滴保留”的语义。
    const fastFactor = relaxing ? 1 : 1 - smoothstep01((pointerSpeed - 1.0) / 1.2);
    const dropletFastStyle = fastFactor <= 0.4 ? {transition: 'none'} : undefined;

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
    // 静止/深内部/分离后 bulge 为 0，路径与锚点无关——缓存同一元素的“静止路径”，
    // 指针移动时跳过整段路径重建（React 也会因值相同跳过 DOM 写入）。
    let basePath;
    if(bulge === 0){
        if(restPathShapeRef.current === baseShape && restPathRef.current){
            basePath = restPathRef.current;
        }else{
            basePath = buildLiquidPath(outlinePoints, anchor, 0, bulgeSigma);
            restPathRef.current = basePath;
            restPathShapeRef.current = baseShape;
        }
    }else{
        basePath = buildLiquidPath(outlinePoints, anchor, bulge, bulgeSigma);
    }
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
        // 时长随“位移 + 尺寸变化”自适应：小跨度保持轻快，大跨度（如全屏→小框）明显放慢
        const duration = clamp(150 + travel * 0.6, 150, 520);
        const midRect = {
            left: (startBounds.left + baseShape.left) / 2,
            top: (startBounds.top + baseShape.top) / 2,
            width: (startBounds.width + baseShape.width) / 2,
            height: (startBounds.height + baseShape.height) / 2,
        };
        // 极大目标时封顶中间圆泡尺寸：保持“大液滴”观感，同时缩短大区域模糊帧数
        const MAX_MID_SIDE = 420;
        const midScale = Math.min(1, MAX_MID_SIDE / Math.max(midRect.width, midRect.height));
        midRect.width *= midScale;
        midRect.height *= midScale;
        const midOutline = roundedRectOutlinePoints(midRect, Math.min(midRect.width, midRect.height) / 2);
        const midPath = buildLiquidPath(
            midOutline,
            {x: midRect.left + midRect.width / 2, y: midRect.top + midRect.height / 2},
            0,
            1,
        );
        // 分离后的液滴在切换 morph 期间保留在指针处（保持分离时的大小）；
        // 仅慢速分离（分离瞬间速度低于阈值）才携带，
        // 快速扫过/瞬移不生成，避免“凭空弹出小液滴”。
        // 若 morph 被打断再切换（已有携带液滴），沿用现有值保证连续。
        if(!carriedDroplet && lastDropletRef.current.detached
            && lastDropletRef.current.separationSpeed < 0.9){
            setCarriedDroplet({r: lastDropletRef.current.r});
            setCarriedFading(false);
            if(carriedFadeTimerRef.current){
                clearTimeout(carriedFadeTimerRef.current);
                carriedFadeTimerRef.current = null;
            }
        }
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
    useLayoutEffect(() => {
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
            // 终点跟随“实时路径”：morph 期间指针移动会让隆起自然衰减/生长，
            // 避免朝切换瞬间的隆起快照插值、结束瞬间再跳变到无隆起路径。
            const endNumbers = numbersOf(lastBasePathRef.current || job.end);
            const frameNums = startNumbers.map((value, i) => (
                w0 * value + w1 * midNumbers[i] + w2 * endNumbers[i]
            ));
            const bounds = numbersBounds(frameNums);
            // 回粘液颈：选框边缘朝液滴方向生成逐渐长大的凸起（路径位移），
            // 与选框天然融合；液滴保持独立，凸起触到液滴时才淡出融合。
            let neckReached = false;
            if(carriedDroplet && !fadeTriggered){
                const pnt = pointerRef.current;
                if(bounds && pnt){
                    const edgeX = clamp(pnt.x, bounds.left, bounds.left + bounds.width);
                    const edgeY = clamp(pnt.y, bounds.top, bounds.top + bounds.height);
                    const dx = pnt.x - edgeX;
                    const dy = pnt.y - edgeY;
                    const edgeDist = Math.hypot(dx, dy);
                    if(edgeDist <= 1e-3){
                        neckReached = true;
                    }else{
                        const adhereT = 1 - smoothstep01(edgeDist / (carriedDroplet.r + 44));
                        const neckAmount = carriedDroplet.r * 0.9 * adhereT;
                        if(neckAmount > 0.01){
                            const ux = dx / edgeDist;
                            const uy = dy / edgeDist;
                            const sigma = Math.max(8, carriedDroplet.r * 1.1);
                            const cutoffSq = sigma * sigma * 16;
                            const twoSigmaSq = 2 * sigma * sigma;
                            for(let i = 0; i < frameNums.length; i += 2){
                                const tx = frameNums[i] - edgeX;
                                const ty = frameNums[i + 1] - edgeY;
                                if(tx * ux + ty * uy <= 0) continue;
                                const distSq = tx * tx + ty * ty;
                                if(distSq > cutoffSq) continue;
                                const falloff = Math.exp(-distSq / twoSigmaSq);
                                frameNums[i] += ux * neckAmount * falloff;
                                frameNums[i + 1] += uy * neckAmount * falloff;
                            }
                        }
                        if(neckAmount > 0.01 && edgeDist <= neckAmount + 2){
                            neckReached = true;
                        }
                    }
                }
            }
            // 滤镜区域逐帧跟随实际形状（极大目标时避免全视口模糊）；
            // 有携带液滴时并入指针范围，保证液滴不被裁剪。
            if(bounds){
                const reach = filterReachRef.current;
                let left = bounds.left - reach;
                let top = bounds.top - reach;
                let right = bounds.left + bounds.width + reach;
                let bottom = bounds.top + bounds.height + reach;
                if(carriedDroplet){
                    const pnt = pointerRef.current;
                    if(pnt){
                        left = Math.min(left, pnt.x - carriedDroplet.r - reach);
                        right = Math.max(right, pnt.x + carriedDroplet.r + reach);
                        top = Math.min(top, pnt.y - carriedDroplet.r - reach);
                        bottom = Math.max(bottom, pnt.y + carriedDroplet.r + reach);
                    }
                }
                for(const filterRef of [gooFilterRef, gooOutlineFilterRef, edgeGlowFilterRef]){
                    const filterEl = filterRef.current;
                    if(!filterEl) continue;
                    filterEl.setAttribute('x', Math.round(left));
                    filterEl.setAttribute('y', Math.round(top));
                    filterEl.setAttribute('width', Math.round(right - left));
                    filterEl.setAttribute('height', Math.round(bottom - top));
                }
            }
            const frameD = buildD(frameNums);
            currentMorphPathRef.current = frameD;
            for(const path of paths) path.setAttribute('d', frameD);
            if(neckReached){
                triggerCarriedFade();
            }
        };
        let fadeTriggered = false;
        const triggerCarriedFade = () => {
            if(fadeTriggered || !carriedDroplet) return;
            fadeTriggered = true;
            setCarriedFading(true);
            if(carriedFadeTimerRef.current) clearTimeout(carriedFadeTimerRef.current);
            carriedFadeTimerRef.current = setTimeout(() => {
                setCarriedDroplet(null);
                setCarriedFading(false);
                carriedFadeTimerRef.current = null;
            }, 140);
        };
        let finished = false;
        const finishMorph = () => {
            if(finished) return;
            finished = true;
            // 交接携带液滴：新选框在指针处已渲染可见液滴则直接接管；
            // 否则让携带液滴淡出（沉入新选框）。
            if(carriedDroplet && !fadeTriggered){
                if(dropletOpacityRef.current >= 0.95){
                    setCarriedDroplet(null);
                    setCarriedFading(false);
                }else{
                    triggerCarriedFade();
                }
            }
            setMorphing(false);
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
                finishMorph();
            }
        };
        frameId = requestAnimationFrame(tick);
        const safetyTimer = setTimeout(() => finishMorph(), job.duration + 60);
        return () => {
            if(frameId !== null) cancelAnimationFrame(frameId);
            clearTimeout(safetyTimer);
        };
    }, [baseShape]);

    // 记录上一帧路径，作为下一次切换的变形起点
    useEffect(() => {
        lastBasePathRef.current = basePath;
        dropletOpacityRef.current = outlineDropletOpacity;
        pointerRef.current = {x: pointerX, y: pointerY};
        filterReachRef.current = filterBleed + Math.max(liquidReach, bulgeMax, fullDropletRadius);
        // 非变形状态下，当前视觉路径就是最新渲染的路径
        if(!morphing){
            currentMorphPathRef.current = basePath;
            const prevDroplet = lastDropletRef.current;
            if(relaxing){
                lastDropletRef.current = {
                    r: dropletRadius,
                    detached: true,
                    // 记录进入分离状态那一刻的指针速度，用于“仅慢速分离才携带”
                    separationSpeed: prevDroplet.detached ? prevDroplet.separationSpeed : pointerSpeedRef.current,
                };
            }else{
                lastDropletRef.current = {r: dropletRadius, detached: false, separationSpeed: 0};
            }
        }
        // 指针停止后衰减速度 EMA：避免快速移动的抑制一直卡在高位
        if(pointerSpeedRef.current > 0.05 && !speedDecayRunningRef.current){
            speedDecayRunningRef.current = true;
            const decayLoop = () => {
                speedDecayTimerRef.current = null;
                const now = performance.now();
                // 最近 50ms 内没有新的指针事件时才衰减
                if(now - lastPointerTimeRef.current > 50){
                    pointerSpeedRef.current *= 0.68;
                }
                if(pointerSpeedRef.current > 0.05){
                    speedDecayTimerRef.current = setTimeout(decayLoop, 16);
                }else{
                    pointerSpeedRef.current = 0;
                    speedDecayRunningRef.current = false;
                    // 强制一帧刷新，让液滴/液颈从抑制状态恢复
                    setSpeedTick(tick => tick + 1);
                }
            };
            speedDecayTimerRef.current = setTimeout(decayLoop, 16);
        }
    });
    // 切换渲染时先显示起点路径，避免“先闪一帧目标形状、再从起点变形”的跳变
    const renderPath = morphJobRef.current
        ? morphJobRef.current.start
        : (morphing ? (currentMorphPathRef.current || basePath) : basePath);
    // 液滴/液颈在描边、发光、填充三层里用同一个透明度平滑过渡：
    // 深度在选框内部时为 0（不影响边框），越过边缘后逐渐显现，
    // 消除“边缘内外摆动时圆点/底色突起突然出现”的跳变。
    const outlineDropletOpacity = smoothstep01((stretch + 3) / 6);
    // 携带液滴：分离后的液滴在元素切换 morph 期间保留在指针处（保持分离时的大小）
    const carried = carriedDroplet;
    // 携带液滴始终独立渲染（不进 goo 层，避免被选框边缘带走）；回粘由路径凸起完成
    // 内部不可见液滴半径/透明度渐进归零（深在内部时 r=0，goo 输入不变），
    // 但 cx/cy 与 transform 始终保持跟随指针，避免“从远处飞来的液滴”和边缘跟随变钝。
    const dropletVisible = !carried && dropletRadius > 0.5 && outlineDropletOpacity > 0.01;
    const dropletFadeIn = dropletVisible ? smoothstep01(outlineDropletOpacity) : 0;
    const renderedDropletRadius = carried ? 0 : dropletRadius * dropletFadeIn * fastFactor;
    const renderedDropletOpacity = carried ? 0 : outlineDropletOpacity * fastFactor;
    const renderedDropletCx = carried ? 0 : pointerX;
    const renderedDropletCy = carried ? 0 : pointerY;
    const renderedDropletTransform = carried ? undefined : dropletTransform;
    const renderedNeckRadius = carried ? 0 : neckRadius * fastFactor;
    const renderedNeckOpacity = carried ? 0 : outlineDropletOpacity * fastFactor;
    const renderedNeckCx = carried ? 0 : neckX;
    const renderedNeckCy = carried ? 0 : neckY;
    // 独立携带液滴：淡出时隐藏（被回粘凸起吸收）
    const carriedDropletOpacity = carried ? (carriedFading ? 0 : 1) : 0;
    // 柔光晕在接近选框边界时淡出，避免被裁剪+模糊后在边框附近形成无描边的亮色突起
    const haloFade = stretch >= 0
        ? 1
        : smoothstep01((-stretch) / (dropletGlowRadius * 0.9));
    const liquidReach = Math.max(fullDropletRadius, bulgeMax, neckOffset + neckRadius);
    const envelope = transitionEnvelope ?? {
        left: baseShape.left,
        top: baseShape.top,
        right: baseShape.right,
        bottom: baseShape.bottom,
    };
    const visibleLeft = Math.min(envelope.left, dropletVisible ? pointerX - liquidReach : envelope.left);
    const visibleTop = Math.min(envelope.top, dropletVisible ? pointerY - liquidReach : envelope.top);
    const visibleRight = Math.max(envelope.right, dropletVisible ? pointerX + liquidReach : envelope.right);
    const visibleBottom = Math.max(envelope.bottom, dropletVisible ? pointerY + liquidReach : envelope.bottom);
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
                ref={gooFilterRef}
                filterUnits="userSpaceOnUse"
                x={morphing ? undefined : filterBounds.x}
                y={morphing ? undefined : filterBounds.y}
                width={morphing ? undefined : filterBounds.width}
                height={morphing ? undefined : filterBounds.height}
                colorInterpolationFilters="sRGB"
                data-goo-calibration="gooey-react"
            >
                <feGaussianBlur in="SourceGraphic" stdDeviation={gooBlur} result="blur"/>
                <feColorMatrix in="blur" type="matrix" values={gooMatrix} result="goo"/>
                <feComposite in="SourceGraphic" in2="goo" operator="atop"/>
            </filter>
            <filter
                id="libernote-preselection-goo-outline"
                ref={gooOutlineFilterRef}
                filterUnits="userSpaceOnUse"
                x={morphing ? undefined : filterBounds.x}
                y={morphing ? undefined : filterBounds.y}
                width={morphing ? undefined : filterBounds.width}
                height={morphing ? undefined : filterBounds.height}
                colorInterpolationFilters="sRGB"
            >
                <feGaussianBlur in="SourceGraphic" stdDeviation={gooBlur} result="blur"/>
                <feColorMatrix in="blur" type="matrix" values={gooMatrix} result="goo"/>
                <feMorphology in="goo" operator="erode" radius="1.5" result="eroded"/>
                <feComposite in="goo" in2="eroded" operator="out"/>
            </filter>
            <filter
                id="libernote-preselection-edge-glow"
                ref={edgeGlowFilterRef}
                filterUnits="userSpaceOnUse"
                x={morphing ? undefined : filterBounds.x}
                y={morphing ? undefined : filterBounds.y}
                width={morphing ? undefined : filterBounds.width}
                height={morphing ? undefined : filterBounds.height}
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
            <circle className="selected-rect-goo-neck" cx={renderedNeckCx} cy={renderedNeckCy} r={renderedNeckRadius} fill={surfaceColor} opacity={renderedNeckOpacity} style={dropletFastStyle}/>
            <circle className="selected-rect-goo-shape" cx={renderedDropletCx} cy={renderedDropletCy} r={renderedDropletRadius} fill={surfaceColor} transform={renderedDropletTransform} opacity={renderedDropletOpacity} style={dropletFastStyle}/>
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
                <circle className="selected-rect-goo-neck" cx={renderedNeckCx} cy={renderedNeckCy} r={renderedNeckRadius} fill={surfaceColor} opacity={renderedNeckOpacity} style={dropletFastStyle}/>
                <circle className="selected-rect-goo-droplet selected-rect-goo-shape" cx={renderedDropletCx} cy={renderedDropletCy} r={renderedDropletRadius} fill={surfaceColor} transform={renderedDropletTransform} opacity={renderedDropletOpacity} style={dropletFastStyle}/>
            </g>
            <g className="selected-rect-stroke" opacity={strokeOpacity} filter="url(#libernote-preselection-goo-outline)">
                <path ref={outlinePathRef} className="selected-rect-goo-base-shape" d={renderPath} fill={surfaceColor}/>
                <circle className="selected-rect-goo-neck" cx={renderedNeckCx} cy={renderedNeckCy} r={renderedNeckRadius} fill={surfaceColor} opacity={renderedNeckOpacity} style={dropletFastStyle}/>
                <circle className="selected-rect-goo-shape" cx={renderedDropletCx} cy={renderedDropletCy} r={renderedDropletRadius} fill={surfaceColor} transform={renderedDropletTransform} opacity={renderedDropletOpacity} style={dropletFastStyle}/>
            </g>
        </g>
        {carried && <circle
            className="selected-rect-carried-droplet"
            cx={pointerX}
            cy={pointerY}
            r={carried.r}
            fill={surfaceColor}
            fillOpacity={fillOpacity}
            stroke={surfaceColor}
            strokeOpacity={strokeOpacity}
            strokeWidth={2}
            opacity={carriedDropletOpacity}
        />}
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
