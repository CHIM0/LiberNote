const path = require('node:path');

const TARGETS = Object.freeze(['chrome', 'safari-macos', 'safari-ios']);

/**
 * Normalize the value supplied to a webpack config factory.
 *
 * Webpack passes the value from `--env target=...` as a property on an object,
 * while callers of the helpers generally pass the string directly. Keeping
 * this boundary strict makes misspelled targets fail before compilation.
 */
function normalizeTarget(value) {
    const candidate = value && typeof value === 'object' ? value.target : value;
    const target = candidate === undefined || candidate === null || candidate === ''
        ? 'chrome'
        : candidate;

    if (typeof target !== 'string' || !TARGETS.includes(target)) {
        throw new Error(
            `Unknown LiberNote build target "${String(target)}". ` +
            `Expected one of: ${TARGETS.join(', ')}`,
        );
    }

    return target;
}

function outputPathForTarget(target, rootDirectory) {
    const normalizedTarget = normalizeTarget(target);
    const root = rootDirectory || path.resolve(__dirname, '..');

    switch (normalizedTarget) {
        case 'chrome':
            return path.join(root, 'build');
        case 'safari-macos':
            return path.join(root, '.output', 'safari', 'macos');
        case 'safari-ios':
            return path.join(root, '.output', 'safari', 'ios');
        default:
            // normalizeTarget above makes this unreachable, but keeping a
            // defensive branch makes this helper safe if targets are extended.
            throw new Error(`No output path configured for target "${normalizedTarget}"`);
    }
}

module.exports = {
    TARGETS,
    normalizeTarget,
    outputPathForTarget,
};
