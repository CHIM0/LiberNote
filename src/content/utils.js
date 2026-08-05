// 相交或包含关系判断
function isCrossOrInside(outside_element,inside_element){
    let outside_rect = outside_element.getBoundingClientRect()
    let inside_rect = inside_element.getBoundingClientRect()
    let outside_border = {
        left: outside_rect.left,
        right: outside_rect.left+outside_rect.width,
        top: outside_rect.top,
        bottom: outside_rect.top+outside_rect.height
    }
    let inside_border = {
        left: inside_rect.left,
        right: inside_rect.left+inside_rect.width,
        top: inside_rect.top,
        bottom: inside_rect.top+inside_rect.height
    }
    let res = true;
    if(outside_border.left>inside_border.right ||
        outside_border.right<inside_border.left ||
        outside_border.top>inside_border.bottom || 
        outside_border.bottom<inside_border.top){
        res = false;
    }
    return res;
}
function isInside(outside_element,inside_element){
    let outside_rect = outside_element.getBoundingClientRect()
    let inside_rect = inside_element.getBoundingClientRect()
    let outside_border = {
        left: outside_rect.left,
        right: outside_rect.left+outside_rect.width,
        top: outside_rect.top,
        bottom: outside_rect.top+outside_rect.height
    }
    let inside_border = {
        left: inside_rect.left,
        right: inside_rect.left+inside_rect.width,
        top: inside_rect.top,
        bottom: inside_rect.top+inside_rect.height
    }
    let res = false;
    if(outside_border.left<=inside_border.left &&
        outside_border.right>=inside_border.right &&
        outside_border.top<=inside_border.top && 
        outside_border.bottom>=inside_border.bottom){
        res = true;
    }
    return res;
}
export {isCrossOrInside, isInside};
