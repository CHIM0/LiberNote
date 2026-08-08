// 预选框液体物理模型：供 Rect 渲染与 ElementSelector 的取消判定共用，
// 保证“液滴分离 = 取消当前选框”的时机与视觉完全一致。

function clamp(value, min, max){
    return Math.min(Math.max(value, min), max);
}

function smoothstep01(value){
    const t = clamp(value, 0, 1);
    return t * t * (3 - 2 * t);
}

// 液滴尺寸：随选框短边温和增长，但有上下限（8.5~19px），
// 避免小选框时液滴过小、大选框（含全屏）时液滴过大。
function computeFullDropletRadius(shortSide){
    return clamp(8.5 + shortSide * 0.05, 8.5, 19);
}

// 求圆角矩形边界上距离 (px,py) 最近的点，返回该点与外法线。
// 用于计算“指针到选框最近边界的带符号垂直距离”，
// 替代旧实现“中心射线长度差”：斜向路径会把突出量算得过大、且在边界处不连续。
function closestRoundedRectPoint(rect, radius, px, py){
    const r = clamp(radius, 0, Math.min(rect.width, rect.height) / 2);
    const left = rect.left;
    const top = rect.top;
    const right = left + rect.width;
    const bottom = top + rect.height;
    const x0 = left + r;
    const x1 = right - r;
    const y0 = top + r;
    const y1 = bottom - r;
    let best = null;
    let bestDistance = Infinity;
    const consider = (x, y, nx, ny) => {
        const dx = px - x;
        const dy = py - y;
        const distance = Math.hypot(dx, dy);
        if(distance < bestDistance){
            bestDistance = distance;
            best = {x, y, normalX: nx, normalY: ny};
        }
    };
    const angleInRange = (angle, start, end) => {
        const a = ((angle - start) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
        return a <= (end - start);
    };
    // 四条直边：投影到边上的最近点
    consider(clamp(px, x0, x1), top, 0, -1);
    consider(right, clamp(py, y0, y1), 1, 0);
    consider(clamp(px, x0, x1), bottom, 0, 1);
    consider(left, clamp(py, y0, y1), -1, 0);
    // 四个圆角弧：仅当指针相对弧心的方向落在该弧的角度范围内才参与比较
    if(r > 0){
        const arcs = [
            {cx: x1, cy: y0, start: -Math.PI / 2, end: 0},
            {cx: x1, cy: y1, start: 0, end: Math.PI / 2},
            {cx: x0, cy: y1, start: Math.PI / 2, end: Math.PI},
            {cx: x0, cy: y0, start: Math.PI, end: Math.PI * 1.5},
        ];
        for(const arc of arcs){
            const dx = px - arc.cx;
            const dy = py - arc.cy;
            const distance = Math.hypot(dx, dy);
            if(distance < 1e-9) continue;
            const nx = dx / distance;
            const ny = dy / distance;
            if(!angleInRange(Math.atan2(ny, nx), arc.start, arc.end)) continue;
            consider(arc.cx + nx * r, arc.cy + ny * r, nx, ny);
        }
    }
    return best;
}

// 计算一次完整的液体状态。
// rect 需要 left/top/width/height；pointer 需要 x/y。
function computeLiquidMetrics(rect, pointer){
    const shortSide = Math.max(Math.min(rect.width, rect.height), 1);
    const fullDropletRadius = computeFullDropletRadius(shortSide);
    const basic = Math.max(shortSide / 8, 15);
    // 与 Rect 的 goo 校准一致，用于估算视觉分离所需的最小间隙
    const gooBlur = 2.5 + 6 * (1 - Math.exp(-shortSide / 180));
    const radius = Math.max(0, Math.min(
        Math.max(shortSide / 8, 8),
        16,
        rect.width / 2,
        rect.height / 2,
    ));
    const anchor = closestRoundedRectPoint(rect, radius, pointer.x, pointer.y);
    // stretch：指针到最近边界的带符号垂直距离（向外为正、向内为负）。
    // 用最近点法线方向上的投影，斜向路径也与真实“突出量”一致，且边界处连续。
    const stretch = (pointer.x - anchor.x) * anchor.normalX + (pointer.y - anchor.y) * anchor.normalY;
    // 阶段一：指针在内部靠近边缘时，压力让边界向外凸起
    const bulgeZone = basic * 1.5;
    const pressure = clamp(1 + stretch / bulgeZone, 0, 1);
    // 阶段二/三：越过边缘后拉出液颈，直到 detachAt 处断裂。
    // 断裂点必须让液滴“视觉上真正分离”：
    // 液滴边缘（≈0.88×full）与选框之间留出足够抵消 goo 模糊的间隙，
    // 否则液颈虽然归零，模糊仍会把两者连在一起，看起来像提前取消。
    const detachAt = clamp(fullDropletRadius * 0.88 + gooBlur * 1.6, 12, 32);
    const stretchRatio = smoothstep01(stretch / detachAt);
    const pull = stretch < 0 ? 0 : stretchRatio;
    // 凸起幅度、液颈粗细、鼓包宽度全部跟随液滴尺寸，
    // 避免大选框出现“凸起比液滴还大”的突兀比例（更符合液体体积守恒的直觉）。
    const bulgeMax = clamp(fullDropletRadius * 0.85, 6, 18);
    const bulgeSigma = Math.max(12, fullDropletRadius * 1.4);
    const bulge = stretch < 0
        ? bulgeMax * smoothstep01(pressure)
        : stretch >= detachAt
            ? 0
            : bulgeMax * (1 - stretchRatio * 0.82);
    const neckMax = clamp(fullDropletRadius * 0.55, 3, 13);
    // 液颈轮廓：出边后前 16% 快速长到满宽，保持到 72%，最后 28% 平滑收窄；
    // 全程不低于 2.2px，避免快速移动时出现突兀的细颈。
    const MIN_NECK_RADIUS = 2.2;
    const neckGrow = smoothstep01(stretchRatio / 0.16);
    const neckTaper = 1 - smoothstep01((stretchRatio - 0.72) / 0.28);
    const neckProfile = Math.min(neckGrow, neckTaper);
    const neckRadius = stretch <= 0 || stretch >= detachAt
        ? 0
        : Math.max(MIN_NECK_RADIUS, neckMax * (0.28 + 0.72 * neckProfile));
    const neckOffset = stretch < 0 ? 0 : Math.min(stretch * 0.45, detachAt * 0.5);
    const pointerToAnchorDistance = Math.max(1e-6, Math.hypot(pointer.x - anchor.x, pointer.y - anchor.y));
    const directionX = (pointer.x - anchor.x) / pointerToAnchorDistance;
    const directionY = (pointer.y - anchor.y) / pointerToAnchorDistance;
    const neckX = anchor.x + directionX * neckOffset;
    const neckY = anchor.y + directionY * neckOffset;
    // 液滴半径在边缘处连续：内部深处 0.35×full → 边缘 0.85×full → 拉出后 1.0×full，
    // 断裂后回落到 0.88×full（由回弹动画过渡）。
    const dropletRadius = stretch >= detachAt
        ? fullDropletRadius * 0.88
        : fullDropletRadius * (
            0.35
            + 0.5 * smoothstep01(1 + stretch / bulgeZone)
            + 0.15 * smoothstep01(stretch / (detachAt * 0.4))
        );
    // relaxing = 液滴已与选框分离（取消当前选框的时机）
    const relaxing = stretch >= detachAt;
    const dropletGlowRadius = Math.max(fullDropletRadius * 1.8, dropletRadius * 2.2, 14);
    return {
        shortSide,
        fullDropletRadius,
        basic,
        radius,
        anchor,
        stretch,
        pressure,
        bulgeZone,
        detachAt,
        stretchRatio,
        pull,
        bulge,
        bulgeMax,
        bulgeSigma,
        neckMax,
        neckRadius,
        neckOffset,
        directionX,
        directionY,
        neckX,
        neckY,
        dropletRadius,
        relaxing,
        dropletGlowRadius,
    };
}

export {
    clamp,
    smoothstep01,
    computeFullDropletRadius,
    closestRoundedRectPoint,
    computeLiquidMetrics,
};
