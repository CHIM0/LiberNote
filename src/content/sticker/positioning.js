const EPSILON = 1e-4;

function parseLength(value) {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : 0;
}

function styleValue(value) {
    return value || 'none';
}

function positionValue(value) {
    return value || 'static';
}

function containerTypeValue(value) {
    return value || 'normal';
}

function parseTransformMatrix(transform) {
    if (!transform || transform === 'none') {
        return {is2D: true, a: 1, b: 0, c: 0, d: 1, e: 0, f: 0};
    }
    if (typeof DOMMatrixReadOnly !== 'undefined') {
        const matrix = new DOMMatrixReadOnly(transform);
        return {
            is2D: matrix.is2D,
            a: matrix.a,
            b: matrix.b,
            c: matrix.c,
            d: matrix.d,
            e: matrix.e,
            f: matrix.f,
        };
    }
    if (transform.startsWith('matrix3d(')) {
        return {is2D: false, a: 1, b: 0, c: 0, d: 1, e: 0, f: 0};
    }
    const match = /^matrix\(\s*([^)]+)\)$/.exec(transform);
    if (!match) return {is2D: true, a: 1, b: 0, c: 0, d: 1, e: 0, f: 0};
    const values = match[1].split(',').map(Number);
    if (values.length !== 6 || values.some(value => !Number.isFinite(value))) {
        return {is2D: true, a: 1, b: 0, c: 0, d: 1, e: 0, f: 0};
    }
    return {
        is2D: true,
        a: values[0],
        b: values[1],
        c: values[2],
        d: values[3],
        e: values[4],
        f: values[5],
    };
}

function styleEstablishesContainingBlock(style) {
    const willChange = String(style.willChange ?? '');
    const contain = String(style.contain ?? '');
    return positionValue(style.position) !== 'static'
        || styleValue(style.transform) !== 'none'
        || styleValue(style.translate) !== 'none'
        || styleValue(style.scale) !== 'none'
        || styleValue(style.rotate) !== 'none'
        || styleValue(style.perspective) !== 'none'
        || styleValue(style.filter) !== 'none'
        || styleValue(style.backdropFilter) !== 'none'
        || /transform|perspective|filter/.test(willChange)
        || /layout|paint|strict|content/.test(contain)
        || styleValue(style.contentVisibility) === 'auto'
        || containerTypeValue(style.containerType) !== 'normal';
}

function styleIsAxisAligned(style) {
    if (styleValue(style.perspective) !== 'none') return false;
    if (styleValue(style.rotate) !== 'none') return false;
    const transform = styleValue(style.transform);
    if (transform === 'none') return true;
    const matrix = parseTransformMatrix(transform);
    if (!matrix.is2D) return false;
    if (Math.abs(matrix.b) > EPSILON || Math.abs(matrix.c) > EPSILON) return false;
    if (matrix.a < 0 || matrix.d < 0) return false;
    return true;
}

export function isAxisAlignedContext(element) {
    let node = element;
    while (node && node.nodeType === 1) {
        const style = element.ownerDocument.defaultView.getComputedStyle(node);
        if (style.display !== 'contents' && !styleIsAxisAligned(style)) return false;
        node = node.parentElement;
    }
    return true;
}

export function findContainingBlock(element) {
    let node = element;
    while (node && node.nodeType === 1) {
        const style = element.ownerDocument.defaultView.getComputedStyle(node);
        if (style.display !== 'contents' && styleEstablishesContainingBlock(style)) return node;
        node = node.parentElement;
    }
    return element.ownerDocument.documentElement;
}

export function getLocalFrame(containingBlock) {
    const style = containingBlock.ownerDocument.defaultView.getComputedStyle(containingBlock);
    const rect = containingBlock.getBoundingClientRect();
    const borderLeft = parseLength(style.borderLeftWidth);
    const borderTop = parseLength(style.borderTopWidth);
    const scaleX = containingBlock.offsetWidth > 0 ? rect.width / containingBlock.offsetWidth : 1;
    const scaleY = containingBlock.offsetHeight > 0 ? rect.height / containingBlock.offsetHeight : 1;
    return {
        originX: rect.left + borderLeft * scaleX,
        originY: rect.top + borderTop * scaleY,
        scaleX,
        scaleY,
    };
}

export function viewportToLocal(frame, x, y) {
    return {
        x: (x - frame.originX) / frame.scaleX,
        y: (y - frame.originY) / frame.scaleY,
    };
}

export function rectToLocal(frame, rect) {
    const corners = [
        viewportToLocal(frame, rect.left, rect.top),
        viewportToLocal(frame, rect.right, rect.top),
        viewportToLocal(frame, rect.left, rect.bottom),
        viewportToLocal(frame, rect.right, rect.bottom),
    ];
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (const point of corners) {
        left = Math.min(left, point.x);
        top = Math.min(top, point.y);
        right = Math.max(right, point.x);
        bottom = Math.max(bottom, point.y);
    }
    return {
        left,
        top,
        width: right - left,
        height: bottom - top,
    };
}

export function unionLocalRects(rects) {
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (const rect of rects) {
        if (!rect || rect.width <= 0 || rect.height <= 0) continue;
        left = Math.min(left, rect.left);
        top = Math.min(top, rect.top);
        right = Math.max(right, rect.left + rect.width);
        bottom = Math.max(bottom, rect.top + rect.height);
    }
    if (!Number.isFinite(left)) return null;
    return {
        left,
        top,
        width: right - left,
        height: bottom - top,
    };
}

export function resolveLocalBounds(element) {
    if (!element || !element.isConnected) return null;
    const style = element.ownerDocument.defaultView.getComputedStyle(element);
    if (style.display === 'none') return null;
    if (!isAxisAlignedContext(element)) return null;
    const frame = getLocalFrame(findContainingBlock(element));
    let rects;
    if (style.display === 'contents') {
        const range = element.ownerDocument.createRange();
        try {
            range.selectNodeContents(element);
            rects = Array.from(range.getClientRects());
        } catch (_error) {
            rects = [];
        }
    } else {
        rects = Array.from(element.getClientRects());
    }
    if (rects.length === 0) {
        const rect = element.getBoundingClientRect();
        if (rect.width <= 0 && rect.height <= 0) return null;
        rects = [rect];
    }
    return unionLocalRects(rects.map(rect => rectToLocal(frame, rect)));
}

export function resolveRangeLocalRects(range, mountedElement) {
    if (!range || !mountedElement || !mountedElement.isConnected) return null;
    if (!isAxisAlignedContext(mountedElement)) return null;
    const frame = getLocalFrame(findContainingBlock(mountedElement));
    let rects;
    try {
        rects = Array.from(range.getClientRects());
    } catch (_error) {
        rects = [];
    }
    if (rects.length === 0) {
        const rect = range.getBoundingClientRect();
        if (rect.width <= 0 && rect.height <= 0) return null;
        rects = [rect];
    }
    const localRects = rects.map(rect => rectToLocal(frame, rect));
    return {
        rects: localRects,
        bounds: unionLocalRects(localRects),
    };
}
