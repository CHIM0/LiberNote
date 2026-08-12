// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
    ElementAnchorService,
    captureElementAnchor,
    resolveElementAnchor,
} from '../src/domain/elementAnchor';

const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

describe('element anchor module', () => {
    it('ignores an in-SVG marker when building paths and sibling evidence', () => {
        document.body.innerHTML = `
            <main><svg data-testid="chart"><rect data-testid="target" width="20" height="20"></rect></svg></main>
        `;
        const target = document.querySelector('[data-testid="target"]');
        const before = captureElementAnchor(target);
        target.parentElement.insertAdjacentHTML('beforeend', '<g data-libernote-marker="true"><rect width="20" height="20"></rect></g>');
        const after = captureElementAnchor(target);

        expect(after.cssPath).toBe(before.cssPath);
        expect(after.siblings).toEqual(before.siblings);
    });

    it('relocates an element after its DOM path and classes change', () => {
        document.body.innerHTML = `
            <main><section class="old-shell"><article data-testid="lesson-card"><h2>Stable lesson</h2><p>Read this carefully.</p></article></section></main>
        `;
        const original = document.querySelector('article');
        const anchor = captureElementAnchor(original);
        expect(anchor.version).toBe(2);

        document.body.innerHTML = `
            <main><div class="new-layout"><aside></aside><section><article class="redesigned" data-testid="lesson-card"><h2>Stable lesson</h2><p>Read this carefully.</p></article></section></div></main>
        `;
        const relocated = document.querySelector('article');
        const result = resolveElementAnchor(anchor);

        expect(result.status).toBe('resolved');
        expect(result.element).toBe(relocated);
        expect(result.confidence).toBeGreaterThan(0.5);
    });

    it('rejects v1 anchors instead of attempting legacy restoration', () => {
        document.body.innerHTML = '<main><article id="legacy">Legacy note</article></main>';
        const anchor = {...captureElementAnchor(document.querySelector('article')), version: 1};

        expect(resolveElementAnchor(anchor)).toEqual({
            status: 'missing',
            reason: 'unsupported-anchor',
        });
    });

    it('does not guess when two text-only candidates are indistinguishable', () => {
        document.body.innerHTML = '<main><p>Repeated copy</p></main>';
        const original = document.querySelector('p');
        const anchor = captureElementAnchor(original);
        anchor.cssPath = '#removed-target';
        anchor.ancestors = [];
        anchor.siblings = {};

        document.body.innerHTML = '<main><p>Repeated copy</p><p>Repeated copy</p></main>';
        expect(resolveElementAnchor(anchor).status).toBe('ambiguous');
    });

    it('does not treat a repeated generic attribute as a unique identity', () => {
        document.body.innerHTML = '<main><button type="button">Repeat</button></main>';
        const anchor = captureElementAnchor(document.querySelector('button'));
        anchor.cssPath = '#removed-target';
        anchor.ancestors = [];
        anchor.siblings = {};

        document.body.innerHTML = '<main><button type="button">Repeat</button><button type="button">Repeat</button></main>';
        expect(resolveElementAnchor(anchor).status).toBe('ambiguous');
    });

    it('uses unique text and ancestry when no stable attribute survives', () => {
        document.body.innerHTML = '<main><section><div><p>Unique release explanation for the reader</p></div></section></main>';
        const anchor = captureElementAnchor(document.querySelector('p'));

        document.body.innerHTML = '<main><aside>Navigation</aside><article><header>Release</header><div><p class="new-class">Unique release explanation for the reader</p></div></article></main>';
        const result = resolveElementAnchor(anchor);

        expect(result.status).toBe('resolved');
        expect(result.element).toBe(document.querySelector('p'));
    });

    it('rejects a reused stable id when the element content changed completely', () => {
        document.body.innerHTML = `
            <main><article id="primary-card">Quarterly revenue increased after the international product launch.</article></main>
        `;
        const anchor = captureElementAnchor(document.querySelector('#primary-card'));

        document.body.innerHTML = `
            <main><article id="primary-card">Subscribe to celebrity news, sports scores, and daily prize alerts.</article></main>
        `;
        const result = resolveElementAnchor(anchor);

        expect(result).toMatchObject({status: 'missing', reason: 'content-mismatch'});
    });

    it('allows a stable element to change tag when its identity and content survive', () => {
        document.body.innerHTML = `
            <main><article id="primary-card">Stable release explanation for the reader.</article></main>
        `;
        const anchor = captureElementAnchor(document.querySelector('#primary-card'));

        document.body.innerHTML = `
            <main><section id="primary-card">Stable release explanation for the reader.</section></main>
        `;
        const result = resolveElementAnchor(anchor);

        expect(result.status).toBe('resolved');
        expect(result.element).toBe(document.querySelector('section'));
    });

    it('accepts an ordinary content revision when the original meaning remains recognizable', () => {
        document.body.innerHTML = `
            <main><article id="release-card">Version 2.4 improves offline notes and page restoration.</article></main>
        `;
        const anchor = captureElementAnchor(document.querySelector('#release-card'));

        document.body.innerHTML = `
            <main><article id="release-card">Version 2.5 improves offline notes, page restoration, and backup reliability.</article></main>
        `;
        const result = resolveElementAnchor(anchor);

        expect(result.status).toBe('resolved');
        expect(result.element).toBe(document.querySelector('#release-card'));
    });

    it('rejects a reused id when the same generic label moved into unrelated context', () => {
        document.body.innerHTML = `
            <main><section>Tax filing guidance <a id="details-link">Read more</a> before the deadline.</section></main>
        `;
        const anchor = captureElementAnchor(document.querySelector('#details-link'));

        document.body.innerHTML = `
            <main><section>Football transfers and match results <a id="details-link">Read more</a> after the final.</section></main>
        `;
        const result = resolveElementAnchor(anchor);

        expect(result).toMatchObject({status: 'missing', reason: 'context-mismatch'});
    });

    it('does not treat a generic role or button type as enough context for a short label', () => {
        document.body.innerHTML = `
            <main><section>Tax filing guidance <button id="details-button" type="button" role="button">Read more</button> before the deadline.</section></main>
        `;
        const anchor = captureElementAnchor(document.querySelector('#details-button'));

        document.body.innerHTML = `
            <main><section>Football transfers and match results <button id="details-button" type="button" role="button">Read more</button> after the final.</section></main>
        `;
        const result = resolveElementAnchor(anchor);

        expect(result).toMatchObject({status: 'missing', reason: 'context-mismatch'});
    });

    it('rejects a textless element when its saved media semantics disappeared', () => {
        document.body.innerHTML = `
            <main><img id="hero-media" src="/reports/revenue-chart.png" alt="Quarterly revenue chart"></main>
        `;
        const anchor = captureElementAnchor(document.querySelector('#hero-media'));

        document.body.innerHTML = `
            <main><img id="hero-media" src="/ads/holiday-prize.png" alt="Holiday prize advertisement"></main>
        `;
        const result = resolveElementAnchor(anchor);

        expect(result).toMatchObject({status: 'missing', reason: 'semantic-mismatch'});
    });

    it('keeps a textless control when a semantic label survives a layout change', () => {
        document.body.innerHTML = `
            <main><section><button id="download-action" aria-label="Download report"><svg></svg></button></section></main>
        `;
        const anchor = captureElementAnchor(document.querySelector('#download-action'));

        document.body.innerHTML = `
            <main><aside><button id="download-action" aria-label="Download report"><span></span></button></aside></main>
        `;
        const result = resolveElementAnchor(anchor);

        expect(result.status).toBe('resolved');
        expect(result.element).toBe(document.querySelector('#download-action'));
    });

    it('reports disappearance and resolves a semantically identical replacement', async () => {
        document.body.innerHTML = '<main><article data-testid="dynamic-card">Dynamic content</article></main>';
        const original = document.querySelector('article');
        const service = new ElementAnchorService({document, debounceMs: 5});
        const anchor = service.capture(original);
        const events = [];
        const stop = service.watch(anchor, result => events.push(result));

        original.remove();
        await wait(20);
        const replacement = document.createElement('article');
        replacement.dataset.testid = 'dynamic-card';
        replacement.textContent = 'Dynamic content';
        document.querySelector('main').prepend(replacement);
        await wait(20);

        expect(events.map(event => event.status)).toEqual(['resolved', 'missing', 'resolved']);
        expect(events.at(-1).element).toBe(replacement);
        stop();
        service.disconnect();
    });

    it('unmounts and remounts the same DOM node as its content drifts and returns', async () => {
        document.body.innerHTML = '<main><article id="live-card">Original release notes for offline storage.</article></main>';
        const element = document.querySelector('#live-card');
        const service = new ElementAnchorService({document, debounceMs: 5});
        const anchor = service.capture(element);
        const events = [];
        const stop = service.watch(anchor, result => events.push(result));
        try {
            element.textContent = 'Unrelated sports promotions and celebrity prize alerts.';
            await wait(20);
            element.textContent = 'Original release notes for offline storage.';
            await wait(20);

            expect(events.map(event => [event.status, event.reason ?? null])).toEqual([
                ['resolved', null],
                ['missing', 'content-mismatch'],
                ['resolved', null],
            ]);
        } finally {
            stop();
            service.disconnect();
        }
    });

    it('tracks pushState and replaceState route changes even before the DOM mutates', async () => {
        document.body.innerHTML = '<main><article data-testid="route-card">Route content</article></main>';
        history.replaceState({}, '', '/original');
        const service = new ElementAnchorService({document, debounceMs: 5});
        const anchor = service.capture(document.querySelector('article'));
        const statuses = [];
        const stop = service.watch(anchor, result => statuses.push(result.status));

        history.pushState({}, '', '/another-route');
        await wait(20);
        history.replaceState({}, '', '/original');
        await wait(20);

        expect(statuses).toEqual(['resolved', 'missing', 'resolved']);
        stop();
        service.disconnect();
    });

    it('keeps an anchor on the same stored page when search and hash state change', () => {
        document.body.innerHTML = '<main><article data-testid="route-card">Route content</article></main>';
        history.replaceState({}, '', '/reader?theme=light#chapter-one');
        const anchor = captureElementAnchor(document.querySelector('article'));

        history.replaceState({}, '', '/reader?theme=dark#chapter-two');

        const result = resolveElementAnchor(anchor);
        expect(result.status).toBe('resolved');
        expect(result.element).toBe(document.querySelector('article'));
    });
});
