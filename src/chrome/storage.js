/* eslint-disable no-undef */
// 暂时使用本地存储
function runtimeError() {
    return globalThis.chrome?.runtime?.lastError;
}
function setMany(values) {
    return new Promise((resolve, reject) => {
        chrome.storage.local.set(values, () => {
            const error = runtimeError();
            if(error) reject(new Error(error.message));
            else resolve(values);
        });
    });
}
function set(key, value) {
    return setMany({[key]:value}).then(() => value);
}
function get(key) {
    return new Promise((resolve, reject) => {
        chrome.storage.local.get(key, (result) => {
            const error = runtimeError();
            if(error) reject(new Error(error.message));
            else resolve(result[key]);
        });
    });
}
function removeMany(keys) {
    return new Promise((resolve, reject) => {
        chrome.storage.local.remove(keys, () => {
            const error = runtimeError();
            if(error) reject(new Error(error.message));
            else resolve();
        });
    });
}
function remove(key) {
    return removeMany(key);
}
function getAll() {
    return new Promise((resolve, reject) => {
        chrome.storage.local.get(null, (result) => {
            const error = runtimeError();
            if(error) reject(new Error(error.message));
            else resolve(result);
        });
    });
}
function replaceAll(items) {
    return new Promise((resolve, reject) => {
        chrome.storage.local.clear(() => {
            const clearError = runtimeError();
            if(clearError){
                reject(new Error(clearError.message));
                return;
            }
            chrome.storage.local.set(items, () => {
                const setError = runtimeError();
                if(setError) reject(new Error(setError.message));
                else resolve(items);
            });
        });
    });
}
function getBytesInUse(keys = null) {
    return new Promise((resolve, reject) => {
        if(typeof chrome.storage.local.getBytesInUse !== 'function'){
            getAll().then(items => resolve(new Blob([JSON.stringify(items)]).size), reject);
            return;
        }
        chrome.storage.local.getBytesInUse(keys, bytes => {
            const error = runtimeError();
            if(error) reject(new Error(error.message));
            else resolve(bytes);
        });
    });
}
function subscribe(listener) {
    const event = globalThis.chrome?.storage?.onChanged;
    if(!event?.addListener) return () => {};
    const wrapped = (changes, areaName) => {
        if(areaName === 'local') listener(changes);
    };
    event.addListener(wrapped);
    return () => event.removeListener?.(wrapped);
}
export { set, setMany, get, remove, removeMany, getAll, replaceAll, getBytesInUse, subscribe };
