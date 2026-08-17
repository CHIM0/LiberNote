import {describe, expect, it} from 'vitest';
import {
    capabilities,
    capabilitiesFor,
    isIOS,
    isSafari,
    target,
} from '../src/platform/capabilities.js';

describe('platform capabilities', () => {
    it('falls back to Chrome when the compile-time target is absent', () => {
        expect(target).toBe('chrome');
        expect(capabilities).toEqual({
            target: 'chrome',
            isSafari: false,
            isIOS: false,
            agentBridge: true,
            downloadsApi: true,
            shortcutsPage: true,
        });
        expect(isSafari).toBe(false);
        expect(isIOS).toBe(false);
    });

    it('derives desktop Safari capabilities without user-agent detection', () => {
        expect(capabilitiesFor('safari-macos')).toEqual({
            target: 'safari-macos',
            isSafari: true,
            isIOS: false,
            agentBridge: true,
            downloadsApi: false,
            shortcutsPage: false,
        });
    });

    it('disables Agent bridge and unsupported APIs on iOS Safari', () => {
        expect(capabilitiesFor('safari-ios')).toEqual({
            target: 'safari-ios',
            isSafari: true,
            isIOS: true,
            agentBridge: false,
            downloadsApi: false,
            shortcutsPage: false,
        });
    });

    it('rejects unknown target values', () => {
        expect(() => capabilitiesFor('safari')).toThrow(/Expected one of/);
    });
});
