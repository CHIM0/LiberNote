const navigationChannels = new WeakMap();

export function subscribeToNavigation(windowRef, listener) {
    let channel = navigationChannels.get(windowRef);
    if (!channel) {
        const listeners = new Set();
        const originalPushState = windowRef.history.pushState;
        const originalReplaceState = windowRef.history.replaceState;
        const notify = () => {
            for (const registered of listeners) registered();
        };
        windowRef.history.pushState = function (...args) {
            const result = originalPushState.apply(this, args);
            notify();
            return result;
        };
        windowRef.history.replaceState = function (...args) {
            const result = originalReplaceState.apply(this, args);
            notify();
            return result;
        };
        windowRef.addEventListener('popstate', notify);
        windowRef.addEventListener('hashchange', notify);
        channel = {
            listeners,
            restore() {
                windowRef.history.pushState = originalPushState;
                windowRef.history.replaceState = originalReplaceState;
                windowRef.removeEventListener('popstate', notify);
                windowRef.removeEventListener('hashchange', notify);
                navigationChannels.delete(windowRef);
            },
        };
        navigationChannels.set(windowRef, channel);
    }
    channel.listeners.add(listener);
    return () => {
        channel.listeners.delete(listener);
        if (channel.listeners.size === 0) channel.restore();
    };
}
