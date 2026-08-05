// Merge adjacent fragments on the same visual line without collapsing wrapped lines.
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
    const center1 = r1.y + r1.height / 2;
    const center2 = r2.y + r2.height / 2;
    const smallerHeight = Math.min(r1.height, r2.height);
    const sameLineTolerance = Math.max(1, smallerHeight / 2);
    const verticalOverlap = Math.max(0, Math.min(r1.y + r1.height, r2.y + r2.height) - Math.max(r1.y, r2.y));
    const hasSignificantVerticalOverlap = verticalOverlap >= smallerHeight * 0.25;
    const isSameVisualLine = Math.abs(center1 - center2) <= sameLineTolerance || hasSignificantVerticalOverlap;
    const overlapsHorizontally = !(r2.x > r1.x + r1.width
        || r2.x + r2.width < r1.x);
    return isSameVisualLine && overlapsHorizontally;
}

function merge(r1, r2) {
    const left = Math.min(r1.x, r2.x);
    const top = Math.min(r1.y, r2.y);
    const right = Math.max(r1.x + r1.width, r2.x + r2.width);
    const bottom = Math.max(r1.y + r1.height, r2.y + r2.height);
    return {
        x: left,
        y: top,
        width: right - left,
        height: bottom - top
    }
}

export { mergeAll };
