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

export { saveElementAsPic };
