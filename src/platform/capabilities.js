export const TARGETS = Object.freeze(['chrome', 'safari-macos', 'safari-ios']);

export function normalizeTarget(value = 'chrome') {
    const target = value === undefined || value === null || value === ''
        ? 'chrome'
        : value;

    if (typeof target !== 'string' || !TARGETS.includes(target)) {
        throw new Error(
            `Unknown LiberNote platform target "${String(target)}". ` +
            `Expected one of: ${TARGETS.join(', ')}`,
        );
    }

    return target;
}

/**
 * Return browser-platform capabilities without reading user-agent strings.
 *
 * This function is intentionally pure so callers and tests can derive a
 * capability set for any build target without requiring webpack's DefinePlugin
 * global to exist.
 */
export function capabilitiesFor(value = 'chrome') {
    const target = normalizeTarget(value);
    const isSafari = target.startsWith('safari-');
    const isIOS = target === 'safari-ios';

    return Object.freeze({
        target,
        isSafari,
        isIOS,
        agentBridge: !isIOS,
        downloadsApi: target === 'chrome',
        shortcutsPage: target === 'chrome',
    });
}

// `typeof` keeps this module safe in Vitest, Node, and other contexts where
// webpack's compile-time global has not been defined.
const compileTimeTarget = typeof __LIBERNOTE_TARGET__ === 'undefined'
    ? 'chrome'
    : __LIBERNOTE_TARGET__;

export const target = normalizeTarget(compileTimeTarget);
export const capabilities = capabilitiesFor(target);
export const {isSafari, isIOS, agentBridge, downloadsApi, shortcutsPage} = capabilities;

export default capabilities;
