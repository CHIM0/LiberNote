import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';

const manifest = JSON.parse(readFileSync(new URL('../src/manifest.json', import.meta.url), 'utf8'));

describe('extension manifest', () => {
    it('uses Manifest V3 with a service worker', () => {
        expect(manifest.manifest_version).toBe(3);
        expect(manifest.background.service_worker).toBe('background.js');
    });

    it('does not advertise the external blog as the extension destination', () => {
        expect(manifest.homepage_url).toBeUndefined();
        expect(manifest.action.default_popup).toBeUndefined();
    });

    it('does not ship experimental network interception permissions', () => {
        expect(manifest.permissions).not.toContain('declarativeNetRequest');
        expect(manifest.permissions).not.toContain('declarativeNetRequestFeedback');
        expect(manifest.declarative_net_request).toBeUndefined();
    });

    it('declares only permissions used by the extension runtime', () => {
        expect(manifest.permissions).toEqual(['storage', 'tabs', 'downloads', 'alarms']);
    });
});
