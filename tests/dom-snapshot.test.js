// @vitest-environment jsdom
import {readFileSync} from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
    captureDomSnapshot,
    captureDomSnapshotWhenIdle,
    createSnapshotDocument,
    isValidDomSnapshot,
    normalizeSnapshotDimension,
} from '../src/domain/domSnapshot';

const notebookStyles = readFileSync('src/main/main.scss', 'utf8');

describe('DOM snapshot module', () => {
    it('stabilizes only the workspace that contains a DOM snapshot preview', () => {
        const stableRule = notebookStyles.match(/\.workspace:has\(\.element-note-dom\)\s*\{([^}]*)\}/s)?.[1] ?? '';

        expect(stableRule).toMatch(/animation:\s*none\s*!important/);
        expect(stableRule).toMatch(/transform:\s*none\s*!important/);
        expect(notebookStyles).toContain('animation: ln-liquid-arrive .42s var(--ln-flow) both;');
    });

    it.each([
        [360, 360],
        [359.99999, 360],
        [360.00001, 360],
        [12.5, 12.5],
        [0, 1],
        [-4, 1],
        [Number.NaN, 1],
        [Number.POSITIVE_INFINITY, 1],
    ])('normalizes snapshot dimension %s to %s', (value, expected) => {
        expect(normalizeSnapshotDimension(value)).toBe(expected);
    });

    it('removes in-SVG annotation markers from saved snapshots', () => {
        document.body.innerHTML = `
            <svg id="chart" viewBox="0 0 20 20">
                <rect data-testid="target" width="20" height="20"></rect>
                <g data-libernote-marker="true"><rect width="20" height="20" /></g>
            </svg>
        `;

        const snapshot = captureDomSnapshot(document.querySelector('#chart'));

        expect(snapshot.html).toContain('data-testid="target"');
        expect(snapshot.html).not.toContain('data-libernote-marker');
    });

    it('captures styled nested DOM while removing executable content', () => {
        document.body.innerHTML = `
            <article id="card" style="color: rgb(10, 20, 30); padding: 12px; pointer-events: none" onclick="steal()">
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
        expect(snapshot.html).toContain('pointer-events:none');
        expect(snapshot.html).not.toContain('onclick');
        expect(snapshot.html).not.toContain('onerror');
        expect(snapshot.html).not.toContain('javascript:');
        expect(snapshot.html).not.toContain('<script');
        expect(snapshot.html).toContain('http://localhost:3000/cover.png');
    });

    it('defers DOM capture until the browser is idle', async () => {
        document.body.innerHTML = '<article id="card"><span>Deferred snapshot</span></article>';
        const callbacks = [];
        window.requestIdleCallback = vi.fn(callback => {
            callbacks.push(callback);
            return 1;
        });

        let settled = false;
        const snapshotPromise = captureDomSnapshotWhenIdle(document.querySelector('#card'))
            .then(snapshot => {
                settled = true;
                return snapshot;
            });
        await Promise.resolve();

        expect(settled).toBe(false);
        expect(callbacks).toHaveLength(1);
        callbacks[0]();
        const snapshot = await snapshotPromise;
        expect(snapshot.html).toContain('Deferred snapshot');

        delete window.requestIdleCallback;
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

    it('uses the same normalized dimensions for noisy stored snapshots', () => {
        const source = createSnapshotDocument({
            version: 1,
            width: 359.99999,
            height: 12.5,
            html: '<section>Stored DOM</section>',
        });

        expect(source).toContain('width:360px;min-height:12.5px');
    });

    it('records the painted ancestor background behind a transparent saved element', () => {
        document.documentElement.style.backgroundColor = 'rgb(8, 10, 14)';
        document.body.innerHTML = `
            <section style="background-color: rgb(18, 21, 29); padding: 20px">
                <article id="transparent-card" style="background: transparent; color: white">White text</article>
            </section>
        `;

        const snapshot = captureDomSnapshot(document.querySelector('#transparent-card'));
        const source = createSnapshotDocument(snapshot);

        expect(snapshot.contextBackgroundColor).toBe('rgb(18, 21, 29)');
        expect(source).toContain('background:rgb(18, 21, 29)');
    });

    it('serializes running animation keyframes and timing into the snapshot document', () => {
        document.body.innerHTML = '<article id="card"><span class="dot">Animated</span></article>';
        const dot = document.querySelector('.dot');
        dot.getAnimations = () => [{
            playState: 'running',
            effect: {
                target: dot,
                getKeyframes: () => [
                    {computedOffset: 0, easing: 'linear', opacity: '0.2', transform: 'translateX(0px)'},
                    {computedOffset: 1, easing: 'linear', opacity: '1', transform: 'translateX(24px)'},
                ],
                getTiming: () => ({
                    duration: 600,
                    delay: 0,
                    iterations: Infinity,
                    direction: 'alternate',
                    fill: 'none',
                    easing: 'linear',
                }),
            },
        }];

        const snapshot = captureDomSnapshot(document.querySelector('#card'));
        const source = createSnapshotDocument(snapshot);

        expect(snapshot.html).toContain('data-libernote-animation-node="1"');
        expect(snapshot.animationCss).toContain('@keyframes libernote-snapshot-1-0');
        expect(snapshot.animationCss).toContain('animation-duration:600ms');
        expect(snapshot.animationCss).toContain('animation-iteration-count:infinite');
        expect(source).not.toContain('animation:none');
        expect(source).not.toContain('transition:none');
    });

    it('captures hover animation rules that target a child in the saved subtree', () => {
        document.head.innerHTML = `<style>
            @keyframes hover-pulse { from { opacity: .2; } to { opacity: 1; } }
            .card:hover .dot { animation: hover-pulse 600ms linear infinite alternate; }
            .card:hover .transition-dot { transform: translateX(24px); }
        </style>`;
        document.body.innerHTML = '<article class="card"><span class="dot">Hover animation</span><span class="transition-dot">Hover transition</span></article>';

        const snapshot = captureDomSnapshot(document.querySelector('.card'));
        const source = createSnapshotDocument(snapshot);

        expect(snapshot.interactionCss).toContain('@keyframes hover-pulse');
        expect(snapshot.interactionCss).toContain('.card:hover .dot');
        expect(snapshot.interactionCss).toContain('transform:translateX(24px)!important');
        expect(source).toContain(snapshot.interactionCss);
    });

    it('captures each descendant CSS animation when getAnimations is unavailable', () => {
        document.head.innerHTML = `<style>
            @keyframes child-slide { from { transform: translateX(0); } to { transform: translateX(24px); } }
            @keyframes nested-pulse { from { opacity: .2; } to { opacity: 1; } }
            .child {
                animation-name: child-slide;
                animation-duration: 2s;
                animation-timing-function: linear;
                animation-iteration-count: infinite;
            }
            .nested {
                animation-name: nested-pulse;
                animation-duration: 3s;
                animation-timing-function: ease-in-out;
                animation-iteration-count: infinite;
                animation-direction: alternate;
            }
        </style>`;
        document.body.innerHTML = `
            <article class="card">
                <span class="child">First animation</span>
                <section><strong class="nested">Nested animation</strong></section>
            </article>
        `;

        const snapshot = captureDomSnapshot(document.querySelector('.card'));
        const source = createSnapshotDocument(snapshot);

        expect(snapshot.html).toContain('animation-name:child-slide');
        expect(snapshot.html).toContain('animation-name:nested-pulse');
        expect(snapshot.interactionCss).toContain('@keyframes child-slide');
        expect(snapshot.interactionCss).toContain('@keyframes nested-pulse');
        expect(source).toContain(snapshot.interactionCss);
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
