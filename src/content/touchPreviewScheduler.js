// Coalesce the latest touch preview payload to one UI commit per animation frame.
export function createTouchPreviewScheduler(onCommit, windowRef = globalThis.window) {
    let pending = null;
    let frame = null;

    const flush = () => {
        frame = null;
        if (!pending) return;
        const payload = pending;
        pending = null;
        onCommit(payload);
    };

    const schedule = payload => {
        pending = payload;
        if (frame !== null) return;

        const requestFrame = typeof windowRef?.requestAnimationFrame === 'function'
            ? callback => windowRef.requestAnimationFrame(callback)
            : callback => windowRef?.setTimeout?.(callback, 0) ?? setTimeout(callback, 0);
        const cancelFrame = typeof windowRef?.cancelAnimationFrame === 'function'
            ? frameId => windowRef.cancelAnimationFrame(frameId)
            : frameId => windowRef?.clearTimeout?.(frameId) ?? clearTimeout(frameId);
        // Install the sentinel before requesting the frame so an injectable
        // synchronous frame implementation cannot leave a stale pending frame.
        const scheduled = {id: null, cancel: cancelFrame};
        frame = scheduled;
        scheduled.id = requestFrame(flush);
    };

    const cancel = () => {
        const scheduled = frame;
        frame = null;
        pending = null;
        if (scheduled) scheduled.cancel(scheduled.id);
    };

    return {schedule, cancel};
}
