import {describe, expect, it} from 'vitest';
import {readFileSync} from 'node:fs';
import manifestTools from '../config/manifest.js';
import targetTools from '../config/targets.js';

const {createManifest, manifestCopyTransform} = manifestTools;
const {normalizeTarget, outputPathForTarget} = targetTools;
const chromeSource = readFileSync(new URL('../src/manifest.json', import.meta.url), 'utf8');

describe('target manifests', () => {
    it('keeps the Chrome base manifest unchanged', () => {
        expect(createManifest('chrome')).toEqual(JSON.parse(chromeSource));
        expect(manifestCopyTransform('chrome')(Buffer.from(chromeSource)).toString()).toBe(chromeSource);
    });

    it('generates the macOS Safari manifest from the base plus narrow overlays', () => {
        const manifest = createManifest('safari-macos');

        expect(manifest.manifest_version).toBe(3);
        expect(manifest.background.service_worker).toBe('background.js');
        expect(manifest.browser_specific_settings.safari.strict_min_version).toBe('16.4');
        expect(manifest.permissions).toEqual(['storage', 'tabs', 'alarms', 'unlimitedStorage']);
        expect(manifest.permissions).not.toContain('downloads');
        expect(manifest.host_permissions).toEqual([
            'http://*/*',
            'https://*/*',
            'http://127.0.0.1/*',
        ]);
    });

    it('generates the iOS Safari manifest without downloads or loopback access', () => {
        const manifest = createManifest('safari-ios');

        expect(manifest.browser_specific_settings.safari.strict_min_version).toBe('16.4');
        expect(manifest.permissions).toEqual(['storage', 'tabs', 'alarms', 'unlimitedStorage']);
        expect(manifest.permissions).not.toContain('downloads');
        expect(manifest.host_permissions).toEqual(['http://*/*', 'https://*/*']);
        expect(manifest.host_permissions).not.toContain('http://127.0.0.1/*');
    });

    it('normalizes only the supported public target values', () => {
        expect(normalizeTarget()).toBe('chrome');
        expect(normalizeTarget({target: 'safari-ios'})).toBe('safari-ios');
        expect(outputPathForTarget('safari-macos')).toMatch(/\.output\/safari\/macos$/);
        expect(() => normalizeTarget('safari')).toThrow(/Expected one of/);
    });
});
