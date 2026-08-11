import html2canvas from 'html2canvas';
import { getBackGroundColor } from './colors';

const MAX_SCREENSHOT_EDGE = 1600;
const MAX_SCREENSHOT_PIXELS = 2_000_000;

function compactCanvas(canvas){
    const edgeScale = MAX_SCREENSHOT_EDGE / Math.max(canvas.width, canvas.height);
    const pixelScale = Math.sqrt(MAX_SCREENSHOT_PIXELS / Math.max(1, canvas.width * canvas.height));
    const scale = Math.min(1, edgeScale, pixelScale);
    if(scale >= 1) return canvas;
    const compact = canvas.ownerDocument?.createElement?.('canvas') ?? document.createElement('canvas');
    compact.width = Math.max(1, Math.round(canvas.width * scale));
    compact.height = Math.max(1, Math.round(canvas.height * scale));
    compact.getContext('2d').drawImage(canvas, 0, 0, compact.width, compact.height);
    return compact;
}

function saveElementAsPic(element){
    let useChrome = false;
    if(useChrome) return '';
    else{
        return html2canvas(element,{
            useCORS: true,
            logging: false,
            backgroundColor: getBackGroundColor(element)
        }).then(canvas => {
            return String(compactCanvas(canvas).toDataURL('image/webp', .82))
        })
    }
}

function saveElementAsPicWhenIdle(element){
    const windowRef = element.ownerDocument.defaultView;
    return new Promise((resolve, reject) => {
        const capture = () => Promise.resolve(saveElementAsPic(element)).then(resolve, reject);
        if(typeof windowRef.requestIdleCallback === 'function'){
            windowRef.requestIdleCallback(capture, {timeout: 1000});
        }else{
            windowRef.setTimeout(capture, 0);
        }
    });
}

export { saveElementAsPicWhenIdle };
