import {downloadsApi, isIOS} from '../platform/capabilities';

const DOWNLOAD_REVOKE_DELAY = 1000;

function chromeDownload(download, details, globals) {
    return new Promise((resolve, reject) => {
        let settled = false;
        const finish = error => {
            if(settled) return;
            settled = true;
            if(error) reject(error);
            else resolve();
        };
        const callback = () => {
            const runtimeError = globals.chrome?.runtime?.lastError;
            finish(runtimeError ? new Error(runtimeError.message) : undefined);
        };
        try{
            const result = download.call(globals.chrome.downloads, details, callback);
            if(result && typeof result.then === 'function') result.then(() => finish()).catch(finish);
            // Promise-based Chrome mocks/APIs may omit the callback entirely.
            else if(download.length < 2) finish();
        }catch(error){
            finish(error);
        }
    });
}

function shareCancellation(error) {
    return error?.name === 'AbortError' || error?.name === 'NotAllowedError';
}

/**
 * Hand off an export to the platform's supported file mechanism.
 * `globals`, `timers`, and `capabilities` are injectable for browser-free
 * verification and to keep URL lifetime behavior explicit.
 */
async function triggerDownload({blob, filename}, {
    globals = globalThis,
    timers = globalThis,
    capabilities = {downloadsApi, isIOS},
    revokeDelay = DOWNLOAD_REVOKE_DELAY,
} = {}) {
    const URLApi = globals.URL;
    let url;
    let urlAttempted = false;
    const createUrl = () => {
        if(urlAttempted) return url;
        urlAttempted = true;
        if(typeof URLApi?.createObjectURL !== 'function') throw new Error('当前浏览器无法创建下载文件');
        try{
            url = URLApi.createObjectURL(blob);
        }catch(error){
            throw new Error(`无法创建下载文件：${error.message}`);
        }
        if(!url) throw new Error('当前浏览器无法创建下载文件');
        return url;
    };
    let cleanupScheduled = false;
    const scheduleCleanup = () => {
        if(cleanupScheduled || !url) return;
        cleanupScheduled = true;
        const setTimer = timers.setTimeout ?? globalThis.setTimeout;
        setTimer(() => URLApi.revokeObjectURL?.(url), revokeDelay);
    };

    if(capabilities.downloadsApi && typeof globals.chrome?.downloads?.download === 'function'){
        try{
            await chromeDownload(globals.chrome.downloads.download, {url:createUrl(), filename}, globals);
            scheduleCleanup();
            return {method:'chrome'};
        }catch(error){
            scheduleCleanup();
            throw new Error(`下载失败：${error.message}`);
        }
    }

    if(capabilities.isIOS){
        const navigatorApi = globals.navigator;
        const FileApi = globals.File;
        let file;
        let shareSupported = false;
        try{
            if(typeof FileApi === 'function'
                && typeof navigatorApi?.canShare === 'function'
                && typeof navigatorApi?.share === 'function'){
                file = new FileApi([blob], filename, {type:blob.type || 'application/octet-stream'});
                shareSupported = navigatorApi.canShare({files:[file]}) === true;
            }
        }catch(_error){
            shareSupported = false;
        }
        if(shareSupported){
            try{
                await navigatorApi.share({files:[file], title:'LiberNote 备份'});
                scheduleCleanup();
                return {method:'share'};
            }catch(error){
                scheduleCleanup();
                // A share rejection (including user cancellation) is a real
                // failed handoff. Do not claim success via an anchor fallback.
                throw new Error(shareCancellation(error) ? '分享已取消' : `分享失败：${error.message}`);
            }
        }
    }

    url = createUrl();
    const documentApi = globals.document;
    if(typeof documentApi?.createElement !== 'function'){
        scheduleCleanup();
        throw new Error('当前浏览器无法下载文件');
    }
    try{
        const anchor = documentApi.createElement('a');
        anchor.href = url;
        anchor.download = filename;
        anchor.style.display = 'none';
        const parent = documentApi.body || documentApi.documentElement;
        parent?.appendChild?.(anchor);
        anchor.click();
        anchor.remove?.();
        scheduleCleanup();
        return {method:'anchor'};
    }catch(error){
        scheduleCleanup();
        throw new Error(`下载失败：${error.message}`);
    }
}

export {DOWNLOAD_REVOKE_DELAY, triggerDownload};
