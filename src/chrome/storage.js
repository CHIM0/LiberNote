/* eslint-disable no-undef */
// 暂时使用本地存储
function set(key, value) {
    return new Promise((resolve) => {
        chrome.storage.local.set({ [key]: value }, () => {
            resolve(value);
        });
    });
}
function get(key) {
    return new Promise((resolve) => {
        chrome.storage.local.get(key, (result) => {
            resolve(result[key]);
        });
    });
}
function remove(key) {
    return new Promise((resolve) => {
        chrome.storage.local.remove(key, () => {
            resolve();
        });
    });
}
function getAll() {
    return new Promise((resolve) => {
        chrome.storage.local.get(null, (result) => {
            resolve(result);
        });
    });
}
function replaceAll(items) {
    return new Promise((resolve) => {
        chrome.storage.local.clear(() => {
            chrome.storage.local.set(items, () => {
                resolve(items);
            });
        });
    });
}
export { set, get, remove, getAll, replaceAll };
