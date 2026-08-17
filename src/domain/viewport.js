function finitePositive(value) {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : null;
}

function finiteNonNegative(value) {
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? number : 0;
}

function sameBounds(left, right) {
    return left.left === right.left
        && left.top === right.top
        && left.width === right.width
        && left.height === right.height;
}

/**
 * Return the visible viewport in the coordinate space used by fixed UI.
 *
 * VisualViewport offsets are intentionally kept as bounds rather than being
 * applied to element rects. Callers must compare target rects directly with
 * these bounds and must not add the offsets a second time.
 */
export function getViewportBounds(windowRef = globalThis.window) {
    const visualViewport = windowRef?.visualViewport;
    const layoutWidth = finitePositive(windowRef?.innerWidth) ?? 0;
    const layoutHeight = finitePositive(windowRef?.innerHeight) ?? 0;
    const width = finitePositive(visualViewport?.width) ?? layoutWidth;
    const height = finitePositive(visualViewport?.height) ?? layoutHeight;
    const left = visualViewport ? finiteNonNegative(visualViewport.offsetLeft) : 0;
    const top = visualViewport ? finiteNonNegative(visualViewport.offsetTop) : 0;

    return {
        left,
        top,
        width,
        height,
        right:left + width,
        bottom:top + height,
    };
}

/**
 * Subscribe to layout and visual viewport changes.
 *
 * Events from both viewport objects are coalesced into one animation-frame
 * callback, and unchanged bounds are ignored. The returned cleanup is
 * idempotent and removes each listener exactly once, including environments
 * where visualViewport aliases window.
 */
export function subscribeToViewport(windowRef = globalThis.window, listener = () => {}) {
    if(!windowRef || typeof listener !== 'function') return () => {};

    const visualViewport = windowRef.visualViewport;
    const sources = [...new Set([windowRef, visualViewport].filter(source => (
        source && typeof source.addEventListener === 'function'
    )))];
    const requestFrame = typeof windowRef.requestAnimationFrame === 'function'
        ? windowRef.requestAnimationFrame.bind(windowRef)
        : callback => windowRef.setTimeout?.(callback, 0) ?? setTimeout(callback, 0);
    const cancelFrame = typeof windowRef.cancelAnimationFrame === 'function'
        ? windowRef.cancelAnimationFrame.bind(windowRef)
        : frame => windowRef.clearTimeout?.(frame) ?? clearTimeout(frame);
    let frame = null;
    let active = true;
    let previousBounds = getViewportBounds(windowRef);

    const notify = () => {
        if(!active || frame !== null) return;
        frame = requestFrame(() => {
            frame = null;
            if(!active) return;
            const nextBounds = getViewportBounds(windowRef);
            if(sameBounds(previousBounds, nextBounds)) return;
            previousBounds = nextBounds;
            listener(nextBounds);
        });
    };
    const subscriptions = [];
    sources.forEach(source => {
        const events = source === visualViewport ? ['resize', 'scroll'] : ['resize'];
        events.forEach(eventName => {
            source.addEventListener(eventName, notify);
            subscriptions.push({source, eventName});
        });
    });

    return () => {
        if(!active) return;
        active = false;
        subscriptions.forEach(({source, eventName}) => source.removeEventListener?.(eventName, notify));
        subscriptions.length = 0;
        if(frame !== null) cancelFrame(frame);
        frame = null;
    };
}

// Keep a descriptive alias available to callers that only react to the
// visual viewport while sharing the same layout-resize fallback behavior.
export const subscribeToVisualViewport = subscribeToViewport;
