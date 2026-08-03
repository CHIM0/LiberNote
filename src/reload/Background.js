import { backgroundClient, ChromeMessage, reload } from '../chrome';
// 这个JavaScript函数通过Chrome扩展创建一个标签页并访问指定的URL。然后，它使用EventSource创建一个与服务器的长连接。
// 当服务器发送"compiled successfully"消息时，它会调用reload函数来刷新当前活动的标签页。
// 最后，它使用chrome.tabs.query方法查询活动标签页，并使用chrome.tabs.reload方法刷新该标签页。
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
