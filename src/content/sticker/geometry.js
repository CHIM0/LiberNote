// Merge overlapping client rectangles into the same shapes used by the legacy renderer.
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
    let b = 0;
    return !(r2.x > r1.x + r1.width+b
        || r2.x + r2.width+b < r1.x
        || r2.y > r1.y + r1.height+b
        || r2.y + r2.height+b < r1.y
    );
}

function merge(r1, r2) {
    const width = r1.x > r2.x ? r1.x - r2.x + r1.width : r2.x - r1.x + r2.width;
    const height = r1.y > r2.y ? r1.y - r2.y + r1.height : r2.y - r1.y + r2.height;
    return {
        x: Math.min(r1.x, r2.x),
        y: Math.min(r1.y, r2.y),
        width: width,
        height: height
    }
}

export { mergeAll };
