function targetRects(target) {
    if(!target) return [];
    if(typeof target.startContainer !== 'undefined' && typeof target.getClientRects === 'function'){
        const rects = Array.from(target.getClientRects()).filter(rect => rect.width > 0 && rect.height > 0);
        if(rects.length > 0) return rects;
    }
    const rect = target.getBoundingClientRect?.();
    return rect && rect.width > 0 && rect.height > 0 ? [rect] : [];
}

function targetDocumentTop(target, windowRef = window) {
    const rects = targetRects(target);
    if(rects.length === 0) return null;
    return Math.min(...rects.map(rect => rect.top)) + windowRef.scrollY;
}

function documentHeight(documentRef) {
    const root = documentRef.documentElement;
    const body = documentRef.body;
    return Math.max(
        root?.scrollHeight ?? 0,
        root?.offsetHeight ?? 0,
        root?.clientHeight ?? 0,
        body?.scrollHeight ?? 0,
        body?.offsetHeight ?? 0,
        body?.clientHeight ?? 0,
        1,
    );
}

function noteProgress(target, windowRef = window) {
    const rects = targetRects(target);
    if(rects.length === 0) return 0;
    const top = Math.min(...rects.map(rect => rect.top)) + windowRef.scrollY;
    const bottom = Math.max(...rects.map(rect => rect.bottom)) + windowRef.scrollY;
    const center = top + (bottom - top) / 2;
    return Math.max(0, Math.min(1, center / documentHeight(windowRef.document)));
}

const MIN_RAIL_MAGNIFICATION = 1;
const MAX_RAIL_MAGNIFICATION = 8;

function clampUnit(value) {
    return Math.max(0, Math.min(1, Number(value) || 0));
}

function createGlobalRailMapping(state, viewportRange = {start:0, end:1}) {
    const viewportStart = clampUnit(Math.min(viewportRange.start, viewportRange.end));
    const viewportEnd = clampUnit(Math.max(viewportRange.start, viewportRange.end));
    const viewportSpan = Math.max(0, viewportEnd - viewportStart);
    const viewportMaximum = viewportSpan > Number.EPSILON ? 1 / viewportSpan : MAX_RAIL_MAGNIFICATION;
    const maximumMagnification = Math.max(
        MIN_RAIL_MAGNIFICATION,
        Math.min(MAX_RAIL_MAGNIFICATION, viewportMaximum),
    );
    const magnification = Math.max(
        MIN_RAIL_MAGNIFICATION,
        Math.min(maximumMagnification, Number(state?.magnification) || MIN_RAIL_MAGNIFICATION),
    );
    const documentSpan = 1 / magnification;
    const viewportCenter = (viewportStart + viewportEnd) / 2;
    const documentStart = Math.max(0, Math.min(1 - documentSpan, viewportCenter - documentSpan / 2));
    return {
        magnification,
        maximumMagnification,
        documentStart,
        documentEnd:documentStart + documentSpan,
        documentSpan,
        viewportStart,
        viewportEnd,
        viewportCenter,
    };
}

function mapProgress(progress, mapping) {
    const value = clampUnit(progress);
    if(value <= mapping.documentStart) return 0;
    if(value >= mapping.documentEnd) return 1;
    return (value - mapping.documentStart) / (mapping.documentEnd - mapping.documentStart);
}

function unmapProgress(railRatio, mapping) {
    const value = clampUnit(railRatio);
    return mapping.documentStart + value * (mapping.documentEnd - mapping.documentStart);
}

function classifyRailProgress(progress, mapping) {
    const value = clampUnit(progress);
    if(value < mapping.documentStart - Number.EPSILON) return 'before';
    if(value > mapping.documentEnd + Number.EPSILON) return 'after';
    return 'visible';
}

function zoomGlobalRail(state, deltaY, viewportRange) {
    if(!deltaY) return state;
    const factor = Math.SQRT2 ** (-Number(deltaY) / 100);
    const mapping = createGlobalRailMapping({magnification:(state?.magnification ?? 1) * factor}, viewportRange);
    return {magnification:mapping.magnification};
}

function median(values) {
    if(values.length === 0) return 0;
    const middle = Math.floor(values.length / 2);
    return values.length % 2 === 1
        ? values[middle]
        : (values[middle - 1] + values[middle]) / 2;
}

function clusterNoteMarkers(notes, trackHeight, collisionPixels = 12) {
    const height = Math.max(1, Number(trackHeight) || 1);
    const sorted = [...notes].sort((left, right) => left.railProgress - right.railProgress);
    const clusters = [];
    let current = [];
    const flush = () => {
        if(current.length === 0) return;
        clusters.push({
            id:current.map(note => note.noteid).sort().join(':'),
            notes:current,
            railProgress:median(current.map(note => note.railProgress).sort((left, right) => left - right)),
            documentProgress:median(current.map(note => note.progress).sort((left, right) => left - right)),
        });
        current = [];
    };
    for(const note of sorted){
        const previous = current[current.length - 1];
        if(previous && (note.railProgress - previous.railProgress) * height >= collisionPixels) flush();
        current.push(note);
    }
    flush();
    return clusters;
}

function mapViewportRange(viewportRange, mapping, minimumFraction = 0) {
    let start = mapProgress(viewportRange.start, mapping);
    let end = mapProgress(viewportRange.end, mapping);
    const minimum = Math.max(0, Math.min(1, Number(minimumFraction) || 0));
    if(end - start < minimum){
        const center = (start + end) / 2;
        start = Math.max(0, Math.min(1 - minimum, center - minimum / 2));
        end = start + minimum;
    }
    return {start, end};
}

function viewportDocumentRange(windowRef = window) {
    const height = documentHeight(windowRef.document);
    return {
        start:Math.max(0, Math.min(1, windowRef.scrollY / height)),
        end:Math.max(0, Math.min(1, (windowRef.scrollY + windowRef.innerHeight) / height)),
    };
}

function overlapArea(left, right) {
    const width = Math.max(0, Math.min(left.right, right.right) - Math.max(left.left, right.left));
    const height = Math.max(0, Math.min(left.bottom, right.bottom) - Math.max(left.top, right.top));
    return width * height;
}

function placePreviewAroundTarget(
    rects,
    previewSize,
    viewportBounds,
    {gap = 10, preferredSides = ['right', 'left', 'below', 'above'], occupiedRects = []} = {},
) {
    const targets = (rects ?? []).filter(rect => rect && rect.width > 0 && rect.height > 0);
    const bounds = {
        left:Number(viewportBounds?.left) || 0,
        top:Number(viewportBounds?.top) || 0,
        right:Number(viewportBounds?.right) || 0,
        bottom:Number(viewportBounds?.bottom) || 0,
    };
    const width = Math.max(1, Math.min(Number(previewSize?.width) || 1, bounds.right - bounds.left));
    const height = Math.max(1, Math.min(Number(previewSize?.height) || 1, bounds.bottom - bounds.top));
    if(targets.length === 0) return {left:bounds.left, top:bounds.top, side:'viewport'};

    const target = {
        left:Math.min(...targets.map(rect => rect.left)),
        top:Math.min(...targets.map(rect => rect.top)),
        right:Math.max(...targets.map(rect => rect.right)),
        bottom:Math.max(...targets.map(rect => rect.bottom)),
    };
    const clampLeft = value => Math.max(bounds.left, Math.min(bounds.right - width, value));
    const clampTop = value => Math.max(bounds.top, Math.min(bounds.bottom - height, value));
    const centeredLeft = clampLeft((target.left + target.right - width) / 2);
    const centeredTop = clampTop((target.top + target.bottom - height) / 2);
    const candidates = {
        right:{left:target.right + gap, top:centeredTop, side:'right'},
        left:{left:target.left - gap - width, top:centeredTop, side:'left'},
        below:{left:centeredLeft, top:target.bottom + gap, side:'below'},
        above:{left:centeredLeft, top:target.top - gap - height, side:'above'},
    };
    const toRect = candidate => ({
        ...candidate,
        right:candidate.left + width,
        bottom:candidate.top + height,
        width,
        height,
    });
    const fitsBounds = rect => (
        rect.left >= bounds.left
        && rect.top >= bounds.top
        && rect.right <= bounds.right
        && rect.bottom <= bounds.bottom
    );
    const obstacles = [...targets, ...occupiedRects];
    for(const side of preferredSides){
        const candidate = toRect(candidates[side]);
        if(fitsBounds(candidate) && obstacles.every(rect => overlapArea(candidate, rect) === 0)){
            return {left:candidate.left, top:candidate.top, side};
        }
    }

    const fallbackCandidates = preferredSides.map((side, index) => {
        const raw = candidates[side];
        const candidate = toRect({...raw, left:clampLeft(raw.left), top:clampTop(raw.top)});
        return {candidate, preference:index};
    });
    const verticalStep = Math.max(12, Math.min(32, height / 4));
    const fallbackLefts = [...new Set([bounds.left, centeredLeft, bounds.right - width])];
    for(let top = bounds.top; top <= bounds.bottom - height + 1; top += verticalStep){
        fallbackLefts.forEach(left => fallbackCandidates.push({
            candidate:toRect({left:clampLeft(left), top:clampTop(top), side:'viewport'}),
            preference:preferredSides.length,
        }));
    }
    if(bounds.bottom - height > bounds.top){
        fallbackLefts.forEach(left => fallbackCandidates.push({
            candidate:toRect({left:clampLeft(left), top:bounds.bottom - height, side:'viewport'}),
            preference:preferredSides.length,
        }));
    }
    const targetCenter = {x:(target.left + target.right) / 2, y:(target.top + target.bottom) / 2};
    return fallbackCandidates.map(({candidate, preference}) => {
        const targetOverlap = targets.reduce((sum, rect) => sum + overlapArea(candidate, rect), 0);
        const occupiedOverlap = occupiedRects.reduce((sum, rect) => sum + overlapArea(candidate, rect), 0);
        const distance = Math.hypot(
            candidate.left + width / 2 - targetCenter.x,
            candidate.top + height / 2 - targetCenter.y,
        );
        return {candidate, score:targetOverlap * 1e6 + occupiedOverlap * 1000 + distance + preference};
    }).sort((left, right) => left.score - right.score)[0].candidate;
}

function scrollToTarget(target, windowRef = window) {
    const top = targetDocumentTop(target, windowRef);
    if(top === null) return false;
    const documentRef = windowRef.document;
    const maxScroll = Math.max(0, documentRef.documentElement.scrollHeight - windowRef.innerHeight);
    const nextTop = Math.max(0, Math.min(maxScroll, top - windowRef.innerHeight * .34));
    const reduceMotion = windowRef.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    windowRef.scrollTo({top:nextTop, behavior:reduceMotion ? 'auto' : 'smooth'});
    return true;
}

export {
    classifyRailProgress,
    clusterNoteMarkers,
    createGlobalRailMapping,
    documentHeight,
    mapProgress,
    mapViewportRange,
    noteProgress,
    placePreviewAroundTarget,
    scrollToTarget,
    targetDocumentTop,
    targetRects,
    unmapProgress,
    viewportDocumentRange,
    zoomGlobalRail,
};
