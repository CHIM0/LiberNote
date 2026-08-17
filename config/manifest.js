const fs = require('node:fs');
const path = require('node:path');
const {normalizeTarget} = require('./targets');

const BASE_MANIFEST_PATH = path.resolve(__dirname, '../src/manifest.json');

const SAFARI_MANIFEST_OVERLAY = Object.freeze({
    browser_specific_settings: {
        safari: {
            strict_min_version: '16.4',
        },
    },
    permissions: [
        'storage',
        'tabs',
        'alarms',
        'unlimitedStorage',
    ],
    host_permissions: [
        'http://*/*',
        'https://*/*',
    ],
});

const SAFARI_MACOS_OVERLAY = Object.freeze({
    host_permissions: [
        ...SAFARI_MANIFEST_OVERLAY.host_permissions,
        'http://127.0.0.1/*',
    ],
});

function readBaseManifest() {
    return JSON.parse(fs.readFileSync(BASE_MANIFEST_PATH, 'utf8'));
}

/**
 * Merge a target overlay into the checked-in base manifest.
 *
 * Manifest arrays are complete target values, not additive lists. This is
 * important for Safari, where the Chrome-only downloads permission and
 * loopback host access must not leak into the iOS package.
 */
function createManifest(target) {
    const normalizedTarget = normalizeTarget(target);
    const baseManifest = readBaseManifest();

    if (normalizedTarget === 'chrome') {
        return baseManifest;
    }

    const overlay = normalizedTarget === 'safari-macos'
        ? {...SAFARI_MANIFEST_OVERLAY, ...SAFARI_MACOS_OVERLAY}
        : SAFARI_MANIFEST_OVERLAY;

    return {
        ...baseManifest,
        ...overlay,
        browser_specific_settings: {
            ...baseManifest.browser_specific_settings,
            ...overlay.browser_specific_settings,
        },
    };
}

function manifestCopyTransform(target) {
    const normalizedTarget = normalizeTarget(target);

    return (content) => {
        // Preserve the exact checked-in Chrome source bytes and output shape.
        if (normalizedTarget === 'chrome') {
            return content;
        }

        return Buffer.from(`${JSON.stringify(createManifest(normalizedTarget), null, 4)}\n`);
    };
}

module.exports = {
    BASE_MANIFEST_PATH,
    createManifest,
    manifestCopyTransform,
    readBaseManifest,
};
