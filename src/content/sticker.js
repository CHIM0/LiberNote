import getCssSelector from "./cssGetter";
import html2canvas from 'html2canvas'
import {get,set} from '../chrome/storage';
import { nanoid } from "nanoid";
import { NotesStorage } from '../utils';
import "./Animation.scss"
// const demo_cssSelectors = {
//     elementObj: 'stylename',
//     textObj: [range]
// }
// 存储方式
// const demo_cssSelectors = {
//     elementObj: {
//         stylename: 'default', 
//         noteid: 'noteid',
//         comment: ''
//     },
//     textObj: [
//         {
//             range:range,
//             stylename:'default',
//             noteid:'noteid',
//             comment:'',
//             startOffset:0,
//             endOffset:0
//             startContainer:{cssSelector:'',offset:0},
//             endContainer:{cssSelector:'',offset:0}
//         }
//     ]
// }
function getStyle(stylename){
    switch(stylename){
        case 'blue':
            return "rgba(111,125,255,0.15)";
        case 'yellow':
            return "rgba(245,245,87,0.25)";
        case 'green':
            return "rgba(115,237,95,0.25)";
        case 'default':
            return "rgba(255,171,171,0.25)";
    }
    return 'rgba(255,171,171,0.25)';
}
function findOffset(textnode){
    let offset = -1;
    let parent = textnode.parentElement;
    let children = parent.childNodes;
    for(let i = 0; i < children.length; i++){
        if(children[i] === textnode){
            offset = i;
            break;
        }
    }
    return offset;
}
function createRangeByTextObj(textobj){
    let range = document.createRange();
    let startContainer = document.querySelector(textobj.startContainer.cssSelector).childNodes[textobj.startContainer.offset];
    let endContainer = document.querySelector(textobj.endContainer.cssSelector).childNodes[textobj.endContainer.offset];
    range.setStart(startContainer, textobj.startOffset);
    range.setEnd(endContainer, textobj.endOffset);
    return range;
}
class Sticker {
    savecallback = ()=>{};
    constructor(callback) {
        console.log('create new sticker');
        this.lock = false;
        this.cssSelectors = {};
        NotesStorage.getCurPageNotes().then(async(notes) => {
            console.log('当前页面笔记列表',notes);
            let ranges = []
            for(let note of notes){
                // await this.waitfunction();
                if(note.type === 'element'){
                    console.log('cssSelector',note.cssSelector);
                    if(!document.querySelector(note.cssSelector)){
                        console.log('丢失');
                        continue;
                    }
                    this.repaintElement(document.querySelector(note.cssSelector), note.noteid, note.comment, note.style);
                }else if(note.type === 'range'){
                    // 创建range对象
                    let range = createRangeByTextObj(note);
                    this.repaintRange(range, note.noteid, note.comment, {
                        startContainer:{cssSelector:note.startContainer.cssSelector,offset:note.startContainer.offset},
                        endContainer:{cssSelector:note.endContainer.cssSelector,offset:note.endContainer.offset},
                        startOffset:note.startOffset,
                        endOffset:note.endOffset
                    }, note.style);
                    ranges.push({
                        range:range,
                        noteid: note.noteid,
                    });
                }
            }
            callback(ranges);
            this.savecallback = callback;
        })
    }
    // range对象才需要nanoID, 若对象已有笔记，返回noteid
    checksticker(element, nanoID){
        if(element instanceof Range){
            let textObjs = this.cssSelectors[getCssSelector(element.startContainer.parentElement)]?.textObj;
            if(textObjs){
                for(let textObj of textObjs){
                    if(textObj.noteid === nanoID){
                        console.log('checksticker, range',textObj.comment);
                        return {
                            noteid:textObj.noteid,
                            comment:textObj.comment
                        }
                    }
                }
                return {};
            }else{
                return {};
            }
        }else if(element instanceof Element){
            let elementObj = this.cssSelectors[getCssSelector(element)]?.elementObj;
            return elementObj ? {
                noteid:elementObj.noteid,
                comment:elementObj.comment,
            } : {};
        }
    }
    // 关闭当前sticker的样式
    closeSticker(){
        Object.keys(this.cssSelectors).forEach(cssSelector => {
            let style = document.getElementById(cssSelector);
            style.innerHTML = '';
        })
    }
    changeRangeComment(range,noteid,comment){
        let startContainerParentElement = range.startContainer.parentElement; 
        let style = this.getStyleElement(startContainerParentElement)
        let ranges = this.cssSelectors[getCssSelector(startContainerParentElement)].textObj;
        let elementObj = this.cssSelectors[getCssSelector(startContainerParentElement)].elementObj;
        for(let i = 0; i < ranges.length; ++i){
            if(ranges[i].noteid === noteid){
                this.cssSelectors[getCssSelector(startContainerParentElement)].textObj[i].comment = comment;
            }
        }
        this.setStyleInner(style, startContainerParentElement, this.createComplexSvg(startContainerParentElement));
        NotesStorage.changeNote(noteid,{comment:comment})
    }
    changeElementComment(element,noteid,comment){
        let style = this.getStyleElement(element)
        this.cssSelectors[getCssSelector(element)].elementObj.comment = comment;
        this.setStyleInner(style, element, this.createComplexSvg(element));
        NotesStorage.changeNote(noteid,{comment:comment})
    }
    // 重新绘制笔记
    reloadStick(){
        // 重绘图像
        Object.keys(this.cssSelectors).forEach(cssSelector => {
            let element = document.querySelector(cssSelector);
            let style = this.getStyleElement(element);
            this.setStyleInner(style, element, this.createComplexSvg(element));
        })
        // 重建range，并提供给editor创建交互区域
        let ranges = [];
        Object.keys(this.cssSelectors).forEach(cssSelector => {
            this.cssSelectors[cssSelector].textObj.forEach(item => {
                ranges.push({
                    range:createRangeByTextObj(item.rangeBuilder),
                    noteid: item.noteid
                });
            })
        })
        console.log(ranges)
        this.savecallback(ranges);
    }
    waitfunction(){
        return new Promise((resolve, _)=>{
            setTimeout(()=>{
                resolve();
            }, 1000)
        })
    }

    async setStyleInner(styleElement, element, svgContent){
        let {svg,shift} = svgContent;
        let cssSelector = getCssSelector(element);
        let rectShape = element.getBoundingClientRect();
        // 根据元素display类型进行位置设置
        // 如果是inline元素
        // 如果是block元素
        // 如果是inlinde-block元素
        // 如果flex元素
        // 如果是table元素
        let display = window.getComputedStyle(element).display;
        console.log(display)
        if(display==="inline"){
            console.log('inline');
            // 获取上一个display为block的元素
            let target = element;
            while(window.getComputedStyle(target).display !=='block' && window.getComputedStyle(target).display !=='list-item'){
                target = target.parentElement;
            }
            let targetRect = target.getBoundingClientRect();
            console.log(targetRect)
            styleElement.innerHTML =`
                ${cssSelector}::after{
                    content: url("${svg}");
                    position: absolute;
                    display: block;
                    z-index: 0;
                    transform: translate(${rectShape.x - targetRect.x+shift.X}px,${-rectShape.height-3+shift.Y}px);
                    pointer-events: none;
                    animation: 0.15s ease-out 0s 1 both slideIn;
                }
            `;
        }
        if(display==="block"){
            // border-box 和 content-box行为一致
            // 获取padding和border的值
            let paddingLeft = Number(window.getComputedStyle(element).paddingLeft.split('px')[0]);
            let paddingBottom = Number(window.getComputedStyle(element).paddingBottom.split('px')[0]);
            styleElement.innerHTML = `
                ${cssSelector}::after{
                    content: url("${svg}");
                    position: absolute;
                    display: block;
                    z-index: 0;
                    transform: translate(${-paddingLeft+shift.X}px,${-rectShape.height+paddingBottom+shift.Y}px);
                    pointer-events: none;
                    animation: 0.15s ease-out 0s 1 both slideIn;
                }
            `;
        }
        if(display==="inline-block"){
            // border-box 和 content-box行为一致
            // 获取padding和border的值
            let paddingLeft = Number(window.getComputedStyle(element).paddingLeft.split('px')[0]);
            let paddingTop = Number(window.getComputedStyle(element).paddingTop.split('px')[0]);
            let lineheight = window.getComputedStyle(element).lineHeight.split('px')[0];
            styleElement.innerHTML = `
                ${cssSelector}::after{
                    content: url("${svg}");
                    position: absolute;
                    display: block;
                    z-index: 0;
                    transform: translate(${-paddingLeft+shift.X}px,${-paddingTop+shift.Y-lineheight}px);
                    pointer-events: none;
                    animation: 0.15s ease-out 0s 1 both slideIn;
                }
            `;
        }
        if(display==="flex"){
            // border-box 和 content-box行为一致
            // 获取padding和border的值
            let paddingLeft = Number(window.getComputedStyle(element).paddingLeft.split('px')[0]);
            let paddingBottom = Number(window.getComputedStyle(element).paddingBottom.split('px')[0]);
            styleElement.innerHTML = `
                ${cssSelector}::after{
                    content: url("${svg}");
                    position: absolute;
                    display: block;
                    z-index: 0;
                    transform: translate(${-paddingLeft+shift.X}px,${paddingBottom+shift.Y}px);
                    pointer-events: none;
                    animation: 0.15s ease-out 0s 1 both slideIn;
                }
            `;
        }
        if(display==="table"){
            return false;
        }
        if(display==="list-item"){
            let paddingLeft = Number(window.getComputedStyle(element).paddingLeft.split('px')[0]);
            let paddingBottom = Number(window.getComputedStyle(element).paddingBottom.split('px')[0]);
            styleElement.innerHTML = `
                ${cssSelector}::after{
                    content: url("${svg}");
                    position: absolute;
                    display: block;
                    z-index: 0;
                    transform: translate(${-paddingLeft+shift.X}px,${-rectShape.height+paddingBottom+shift.Y}px);
                    pointer-events: none;
                    animation: 0.15s ease-out 0s 1 both slideIn;
                }
            `;
            return true;
        }
        return true;
    }
    createComplexSvg(element){
        let dataHeader = "data:image/svg+xml;utf8,";
        let cssSelector = getCssSelector(element);
        let elementObj = this.cssSelectors[cssSelector]?.elementObj; // {}
        let textObj = this.cssSelectors[cssSelector]?.textObj; // []
        // 寻找最大长宽
        let lefter = element.getBoundingClientRect().left;
        let righter = element.getBoundingClientRect().right;
        let topper = element.getBoundingClientRect().top;
        let bottomer = element.getBoundingClientRect().bottom;
        let ranges = [];
        for(let item of textObj){
            let range = createRangeByTextObj(item.rangeBuilder);
            ranges.push({range:range, stylename:item.stylename, comment:item.comment});
            let shape = range.getBoundingClientRect();
            if(shape.top<topper){
                topper = shape.top
            }
            if(shape.bottom>bottomer){
                bottomer = shape.bottom;
            }
            if(shape.left<lefter){
                lefter = shape.left;
            }
            if(shape.right>righter){
                righter = shape.right;
            }
        }
        let maxWidth = righter - lefter;
        let maxHeight = bottomer - topper;
        let shift = {
            X:lefter-element.getBoundingClientRect().left,
            Y:topper-element.getBoundingClientRect().top
        }
        let svgs = elementObj?this.createSvgUrl(shift, element,elementObj.stylename, elementObj.comment?true:false):'';
        for(let range of ranges){
            svgs = svgs + this.createSvgsUrl(shift, range.range, element,range.stylename, range.comment?true:false);
        }
        let svgUrl = `<svg xmlns='http://www.w3.org/2000/svg' width='${maxWidth}' height='${maxHeight}' fill='black'>${svgs}</svg>`;
        return {
            svg:dataHeader + svgUrl,
            shift:shift
        }
    }
    createSvgUrl(shift, element, stylename="default", hasComment=false){
        let shape = element.getBoundingClientRect();
        let svgUrl = `<rect width='${shape.width}' height='${shape.height}' x='${0-shift.X}' y='${0-shift.Y}' fill='${getStyle(stylename)}' rx='8'/>${hasComment?`<rect x='${1-shift.X}' y='${1-shift.Y}' width='7' height='7' fill='white' stroke='black' stroke-width='2' rx='5'/>`:""}`;
        return svgUrl;
    }
    // 创建文本框svg
    createSvgsUrl(shift, range, mounted, stylename="default", hasComment=false){
        let shape = mounted.getBoundingClientRect();
        let rects = range.getClientRects();
        let rangeShape = range.getBoundingClientRect();
        let parentRect = mounted.getBoundingClientRect();
        console.log('parentRect',parentRect);
        let array = [...rects];
        let minrects = mergeAll(array);
        let rectsSvg = Array.prototype.reduce.call(minrects,(
            (pre,element) => pre + `<rect x='${element.x-shape.x-shift.X}' y='${element.y-shape.y-shift.Y}' width='${element.width}' height='${element.height}' fill='${getStyle(stylename)}' rx='5'></rect>`
        ),'')
        return `<g>${rectsSvg + (hasComment?`<rect x='${minrects[0].x-shape.x+1-shift.X}' y='${minrects[0].y-shape.y+1-shift.Y}' width='7' height='7' fill='white' stroke='black' stroke-width='2' rx='5'/>`:"")}</g>`;
    }
    stickElement(element, stylename="default"){
        // 创建新的nanoid
        let nanoID = nanoid(10);
        let style = this.getStyleElement(element)
        this.cssSelectors[getCssSelector(element)].elementObj = {
            stylename:stylename,
            noteid: nanoID,
            comment: '',
        };
        this.setStyleInner(style, element, this.createComplexSvg(element));
        saveElementAsPic(element).then(res=>{
            NotesStorage.addElementNote(element, res, nanoID, stylename);
        })
        return nanoID;
    }
    repaintElement(element, noteid, comment,stylename="default"){
        let style = this.getStyleElement(element)
        this.cssSelectors[getCssSelector(element)].elementObj = {
            stylename:stylename,
            noteid: noteid,
            comment: comment,
        }
        this.setStyleInner(style, element, this.createComplexSvg(element));
    }
    refreshElement(element, noteid, {comment,stylename}){
        let style = this.getStyleElement(element)
        let elementObj = this.cssSelectors[getCssSelector(element)]?.elementObj;
        let prestylename;
        if(elementObj){
            prestylename = elementObj.stylename;
            elementObj.stylename = stylename?stylename:elementObj.stylename;
            elementObj.noteid = noteid?noteid:elementObj.noteid;
            elementObj.comment = comment?comment:elementObj.comment;
        }
        this.setStyleInner(style, element, this.createComplexSvg(element));
        // 改变颜色需要重新生成pic
        if(stylename!==prestylename){
            saveElementAsPic(element).then(res=>{
                NotesStorage.changeNote(noteid,{comment:comment,style:stylename,pic:res})
            })
        }
    }
    refreshRange(range, noteid,{comment,stylename}){
        let startContainerParentElement = range.startContainer.parentElement; 
        let style = this.getStyleElement(startContainerParentElement)
        let ranges = this.cssSelectors[getCssSelector(startContainerParentElement)].textObj;
        let elementObj = this.cssSelectors[getCssSelector(startContainerParentElement)].elementObj;
        for(let i = 0; i < ranges.length; ++i){
            if(ranges[i].noteid === noteid){
                if(comment)this.cssSelectors[getCssSelector(startContainerParentElement)].textObj[i].comment = comment;
                if(stylename)this.cssSelectors[getCssSelector(startContainerParentElement)].textObj[i].stylename = stylename;
            }
        }
        this.setStyleInner(style, startContainerParentElement, this.createComplexSvg(startContainerParentElement));
        NotesStorage.changeNote(noteid,{comment:comment,style:stylename})
        // 改变range内容需要重新生成pic（如果有element元素的话）
        saveElementAsPic(startContainerParentElement).then(res=>{
            if(elementObj?.noteid)NotesStorage.changeNote(elementObj.noteid,{pic:res})
        })
    }
    removeElement(element){
        let cssSelector = getCssSelector(element);
        let style = this.getStyleElement(element)
        let noteid = this.cssSelectors[cssSelector].elementObj.noteid;
        this.cssSelectors[cssSelector].elementObj = null;
        this.setStyleInner(style, element, this.createComplexSvg(element));
        NotesStorage.deleteNote(noteid);
    }
    stickRange(range, stylename="default"){
        let nanoID = nanoid(10);
        let startContainerParentElement = range.startContainer.parentElement; 
        let style = this.getStyleElement(startContainerParentElement)
        let elementObj = this.cssSelectors[getCssSelector(startContainerParentElement)].elementObj;
        this.cssSelectors[getCssSelector(startContainerParentElement)].textObj.push({
            range:range,
            stylename: stylename,
            noteid: nanoID,
            comment: '',
            rangeBuilder: {
                startContainer: {
                    cssSelector: getCssSelector(range.startContainer.parentElement),
                    offset: findOffset(range.startContainer),
                },
                startOffset: range.startOffset,
                endContainer: {
                    cssSelector: getCssSelector(range.endContainer.parentElement),
                    offset: findOffset(range.endContainer),
                },
                endOffset: range.endOffset,
            },
        });
        this.setStyleInner(style, startContainerParentElement, this.createComplexSvg(startContainerParentElement));
        NotesStorage.addRangeNote(range, nanoID,stylename);
        // 若有elementObj则更新element笔记
        if(elementObj){
            saveElementAsPic(startContainerParentElement).then(res=>{
                NotesStorage.changeNote(elementObj.noteid,{pic:res})
            })
        }
        return nanoID;
    };
    repaintRange(range, noteid, comment, rangeBuilder, stylename="default"){
        let startContainerParentElement = range.startContainer.parentElement; 
        let style = this.getStyleElement(startContainerParentElement)
        this.cssSelectors[getCssSelector(startContainerParentElement)].textObj.push({
            range:range,
            stylename: stylename,
            noteid: noteid,
            comment: comment,
            rangeBuilder: rangeBuilder,
        });
        this.setStyleInner(style, startContainerParentElement, this.createComplexSvg(startContainerParentElement));
    }
    removeRange(range, noteid){
        let startContainerParentElement = range.startContainer.parentElement; 
        let style = this.getStyleElement(startContainerParentElement)
        let temp = this.cssSelectors[getCssSelector(startContainerParentElement)].textObj;
        let elementObj = this.cssSelectors[getCssSelector(startContainerParentElement)].elementObj;
        for(let i = 0; i < temp.length; ++i){
            if(temp[i].noteid===noteid){
                temp.splice(i,1);
            }
        }
        this.cssSelectors[getCssSelector(startContainerParentElement)].textObj = temp;
        this.setStyleInner(style, startContainerParentElement, this.createComplexSvg(startContainerParentElement));
        NotesStorage.deleteNote(noteid);
        if(elementObj){
            saveElementAsPic(startContainerParentElement).then(res=>{
                NotesStorage.changeNote(elementObj.noteid,{pic:res})
            })
        }
    }
    getStyleElement(element) {
        let ID = getCssSelector(element);
        let res = document.getElementById(ID);
        if (res){
            console.log('有现成的样式');
            if(!this.cssSelectors[ID]){
                this.cssSelectors[ID] = {
                    elementObj: null,
                    textObj:[]
                }
            }
            // 修改旧样式
            return res;
        }else{
            console.log('没有现成的样式')
            // 创建新样式
            let style = document.createElement('style');
            style.id = ID;
            this.cssSelectors[ID] = {
                elementObj: null,
                textObj:[]
            }
            document.head.appendChild(style);
            return style;
        }
    }
}
// 并查集
function mergeAll(array) {
    let newArr, didMerge, i;
    sort(array);
    do {
        newArr = [];
        didMerge = false;
        i = 0;
        while (i < array.length) {
            const curr = array[i];
            const next = array[i + 1];
            if (intersects(curr, next)) {
                newArr.push(merge(curr, next));
                i++;
                didMerge = true;
            } else {
                newArr.push(curr);
            }
            i++;
        }
        if (newArr.length > 0) {
          array = newArr; 
        }
    } while (didMerge);
    return array;
}
function sort(array) {
    array.sort((r1, r2) => {
        if (r1.y === r2.y) {
            return r1.x - r2.x;
        }
        return r1.y - r2.y;
    });
}
function intersects(r1, r2) {
    if (!r2) {
        return false;
    }
    // 膨胀大小 b = 1;
    let b = 0;
    return !(r2.x > r1.x + r1.width+b
        || r2.x + r2.width+b < r1.x
        || r2.y > r1.y + r1.height+b
        || r2.y + r2.height+b < r1.y
    );
}
function merge(r1, r2) {
    // const width = r1.width > r2.width ? r1.width : r2.width + Math.abs(r2.x - r1.x);
    // const height = r1.height > r2.height ? r1.height : r2.height + Math.abs(r2.y - r1.y);
    const width = r1.x > r2.x ? r1.x - r2.x + r1.width : r2.x - r1.x + r2.width;
    const height = r1.y > r2.y ? r1.y - r2.y + r1.height : r2.y - r1.y + r2.height;
    return {
        x: Math.min(r1.x, r2.x),
        y: Math.min(r1.y, r2.y),
        width: width,
        height: height
    }
}
function getBackGroundColor(element){
    let cur = element;
    let backgroundColor = window.getComputedStyle(cur).backgroundColor;
    // 如果是无色或者继承色，则获取父元素的背景颜色
    while(backgroundColor == 'rgba(0, 0, 0, 0)' || backgroundColor == 'transparent' || cur?.tagName === 'IMG'){
        if(cur.parentElement == null) break;
        else{
            cur = cur.parentElement;
            backgroundColor = window.getComputedStyle(cur).backgroundColor;
        }
    }
    // 获得背景颜色，计算明度
    return backgroundColor?backgroundColor:'white';
}
function saveElementAsPic(element){
    // return Promise.resolve('');
    let useChrome = false;
    if(useChrome) return '';
    else{  
        // 兼容性好
        return html2canvas(element,{
            useCORS: true,
            logging: false,
            backgroundColor: getBackGroundColor(element)
        }).then(canvas => {
            return String(canvas.toDataURL('image/png'))
        })
    }
}
export {Sticker}