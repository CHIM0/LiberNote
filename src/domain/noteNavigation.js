const NOTE_NAVIGATION_KEY = 'libernote.pending-note-navigation';
const NOTE_NAVIGATION_TTL = 60_000;

function storageGet(storageArea, key) {
    return new Promise((resolve, reject) => {
        try {
            storageArea.get(key, result => {
                const error = globalThis.chrome?.runtime?.lastError;
                if(error) reject(new Error(error.message));
                else resolve(result?.[key]);
            });
        } catch (error) {
            reject(error);
        }
    });
}

function storageSet(storageArea, values) {
    return new Promise((resolve, reject) => {
        try {
            storageArea.set(values, () => {
                const error = globalThis.chrome?.runtime?.lastError;
                if(error) reject(new Error(error.message));
                else resolve();
            });
        } catch (error) {
            reject(error);
        }
    });
}

function validPendingEntries(entries, now) {
    if(!Array.isArray(entries)) return [];
    return entries.filter(entry => (
        entry
        && typeof entry.noteid === 'string'
        && (entry.setId === undefined || typeof entry.setId === 'string')
        && typeof entry.hostname === 'string'
        && typeof entry.pathname === 'string'
        && Number.isFinite(entry.createdAt)
        && now - entry.createdAt <= NOTE_NAVIGATION_TTL
    ));
}

async function queueNoteNavigation(note, {
    storageArea = globalThis.chrome?.storage?.session,
    now = Date.now(),
} = {}) {
    if(!storageArea || !note?.noteid || !note?.hostname || !note?.pathname) return false;
    const entries = validPendingEntries(await storageGet(storageArea, NOTE_NAVIGATION_KEY), now);
    entries.push({
        noteid: note.noteid,
        setId: note.setId ?? note.ref?.setId ?? 'default',
        hostname: note.hostname,
        pathname: note.pathname,
        createdAt: now,
    });
    await storageSet(storageArea, {[NOTE_NAVIGATION_KEY]: entries});
    return true;
}

async function consumeNoteNavigation({hostname, pathname}, {
    storageArea = globalThis.chrome?.storage?.session,
    now = Date.now(),
} = {}) {
    if(!storageArea) return null;
    const entries = validPendingEntries(await storageGet(storageArea, NOTE_NAVIGATION_KEY), now);
    const matchIndex = entries.findIndex(entry => (
        entry.hostname === hostname && entry.pathname === pathname
    ));
    if(matchIndex === -1){
        await storageSet(storageArea, {[NOTE_NAVIGATION_KEY]: entries});
        return null;
    }
    const [match] = entries.splice(matchIndex, 1);
    await storageSet(storageArea, {[NOTE_NAVIGATION_KEY]: entries});
    return match;
}

export {
    NOTE_NAVIGATION_KEY,
    NOTE_NAVIGATION_TTL,
    consumeNoteNavigation,
    queueNoteNavigation,
};
