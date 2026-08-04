// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
    captureDomSnapshot,
    createSnapshotDocument,
    isValidDomSnapshot,
} from '../src/domain/domSnapshot';

describe('DOM snapshot module', () => {
    it('captures styled nested DOM while removing executable content', () => {
        document.body.innerHTML = `
            <article id="card" style="color: rgb(10, 20, 30); padding: 12px" onclick="steal()">
                <h2>Preserved heading</h2>
                <img src="/cover.png" onerror="steal()">
                <a href="javascript:steal()">unsafe link</a>
                <script>steal()</script>
            </article>
        `;
        const snapshot = captureDomSnapshot(document.querySelector('#card'));

        expect(isValidDomSnapshot(snapshot)).toBe(true);
        expect(snapshot.html).toContain('<article');
        expect(snapshot.html).toContain('Preserved heading');
        expect(snapshot.html).toContain('color:rgb(10, 20, 30)');
        expect(snapshot.html).not.toContain('onclick');
        expect(snapshot.html).not.toContain('onerror');
        expect(snapshot.html).not.toContain('javascript:');
        expect(snapshot.html).not.toContain('<script');
        expect(snapshot.html).toContain('http://localhost:3000/cover.png');
    });

    it('builds an interactive isolated document and rejects malformed snapshots', () => {
        const snapshot = {
            version: 1,
            baseUrl: 'https://example.com/page',
            width: 640,
            height: 180,
            html: '<section><strong>Exact DOM</strong></section>',
        };
        const source = createSnapshotDocument(snapshot);

        expect(source).toContain('<base href="https://example.com/page">');
        expect(source).toContain('width:640px');
        expect(source).toContain('<strong>Exact DOM</strong>');
        expect(source).not.toContain('pointer-events:none');
        expect(createSnapshotDocument({version: 1})).toBeNull();
    });

    it('returns null so callers can fall back to a screenshot when a subtree is too large', () => {
        document.body.innerHTML = '<div id="large"><i></i><i></i></div>';
        expect(captureDomSnapshot(document.querySelector('#large'), {maxNodes: 2})).toBeNull();
    });

    it('falls back for browser state that cannot be faithfully represented as inert DOM', () => {
        document.body.innerHTML = '<article><canvas></canvas></article>';
        expect(captureDomSnapshot(document.querySelector('article'))).toBeNull();
    });

    it('falls back when an inner scroller is not at its origin', () => {
        document.body.innerHTML = '<article><div id="scroller">content</div></article>';
        Object.defineProperty(document.querySelector('#scroller'), 'scrollTop', {value: 20});
        expect(captureDomSnapshot(document.querySelector('article'))).toBeNull();
    });
});
