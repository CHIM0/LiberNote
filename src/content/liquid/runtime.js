import {isSafari as compileTimeIsSafari} from '../../platform/capabilities.js';

const NON_SAFARI_TOKENS = /(?:Chrome|Chromium|CriOS|Edg|OPR|FxiOS|Firefox)/i;

/**
 * Detect the rendering environment without trusting a build target alone.
 *
 * The compile-time capability is intentionally injectable: Safari builds can
 * select this path even when a WebView supplies an unusual user agent, while
 * development/Chrome builds still detect a real Safari session at runtime.
 */
export function detectSafariRenderingEnvironment({
    compileTimeSafari = compileTimeIsSafari,
    navigatorRef = globalThis.navigator,
} = {}) {
    if(Boolean(compileTimeSafari)) return true;

    const userAgent = String(navigatorRef?.userAgent ?? '');
    const vendor = String(navigatorRef?.vendor ?? '');
    if(NON_SAFARI_TOKENS.test(userAgent)) return false;

    const webKitSafariUA = /AppleWebKit/i.test(userAgent) && /Safari/i.test(userAgent);
    const appleVendor = /Apple Computer|Apple Inc/i.test(vendor);
    const applePlatform = /Macintosh|iPhone|iPad|iPod/i.test(userAgent);
    return webKitSafariUA && (appleVendor || applePlatform);
}

export {NON_SAFARI_TOKENS};
