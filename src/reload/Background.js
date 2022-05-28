import { backgroundClient, ChromeMessage, reload } from '../chrome';
chrome.tabs.create({ url: chrome.runtime.getURL("/main.html"), active: false });
// chrome.tabs.create({ url: chrome.runtime.getURL("/options.html"), active: false});
let eventSource;
function startEvenSource(){
    eventSource = new EventSource('http://localhost:8080/reload/');
    eventSource.addEventListener('compiled successfully', () => {
        chrome.tabs.query({ active: true }, async (tabs) => {
            if (tabs.length > 0) {
                reload();
            } 
        });
    });
}
startEvenSource();
chrome.tabs.query({ active: true }, (tabs) => {
    chrome.tabs.reload(tabs[0].id);
});
