import html2canvas from 'html2canvas';
import { getBackGroundColor } from './colors';

function saveElementAsPic(element){
    let useChrome = false;
    if(useChrome) return '';
    else{
        return html2canvas(element,{
            useCORS: true,
            logging: false,
            backgroundColor: getBackGroundColor(element)
        }).then(canvas => {
            return String(canvas.toDataURL('image/png'))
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
