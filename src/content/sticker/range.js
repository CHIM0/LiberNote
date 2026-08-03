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

export { findOffset, createRangeByTextObj };
