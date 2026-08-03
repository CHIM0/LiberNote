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
export {isCrossOrInside, isInside, mergeAll};