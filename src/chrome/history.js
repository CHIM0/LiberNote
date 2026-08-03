/* eslint-disable no-undef */
function go(url, callback) {
    const win = window.open(url);
    if (callback) {
        callback(win);
    }
}
function createpage(url, active= true){
    chrome.tabs.create({ url: chrome.runtime.getURL(url), active: active});
}
export {
    go, createpage
};
