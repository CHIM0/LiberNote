export function textSimilarity(left, right) {
    if (!left || !right) return 0;
    if (left === right) return 1;
    if (left.includes(right) || right.includes(left)) {
        return Math.min(left.length, right.length) / Math.max(left.length, right.length);
    }
    const grams = value => {
        const result = new Map();
        for (let index = 0; index < value.length - 1; index++) {
            const gram = value.slice(index, index + 2);
            result.set(gram, (result.get(gram) ?? 0) + 1);
        }
        return result;
    };
    const leftGrams = grams(left);
    const rightGrams = grams(right);
    let overlap = 0;
    for (const [gram, count] of leftGrams) {
        overlap += Math.min(count, rightGrams.get(gram) ?? 0);
    }
    return (2 * overlap) / Math.max(1, left.length + right.length - 2);
}

function sharedBoundaryRatio(expected, actual, fromEnd) {
    if (!expected || !actual) return 0;
    const comparableLength = Math.min(expected.length, actual.length);
    let matching = 0;
    while (matching < comparableLength) {
        const expectedIndex = fromEnd ? expected.length - matching - 1 : matching;
        const actualIndex = fromEnd ? actual.length - matching - 1 : matching;
        if (expected[expectedIndex] !== actual[actualIndex]) break;
        matching++;
    }
    return matching / expected.length;
}

function contextSideSimilarity(expected, actual, fromEnd) {
    return Math.max(
        sharedBoundaryRatio(expected, actual, fromEnd),
        textSimilarity(expected, actual),
    );
}

export function matchesTextContext(expected, actual, {minLength = 8, floor = 0.72} = {}) {
    if (!expected || typeof expected !== 'object') return true;
    const scores = [];
    if (typeof expected.prefix === 'string' && expected.prefix.length >= minLength) {
        scores.push(contextSideSimilarity(expected.prefix, actual?.prefix ?? '', true));
    }
    if (typeof expected.suffix === 'string' && expected.suffix.length >= minLength) {
        scores.push(contextSideSimilarity(expected.suffix, actual?.suffix ?? '', false));
    }
    if (scores.length === 0) return true;
    return Math.max(...scores) >= floor;
}
