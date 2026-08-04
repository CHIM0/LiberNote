// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
    ElementAnchorService,
    captureElementAnchor,
    resolveElementAnchor,
} from '../src/domain/elementAnchor';

const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

describe('element anchor module', () => {
    it('relocates an element after its DOM path and classes change', () => {
        document.body.innerHTML = `
            <main><section class="old-shell"><article data-testid="lesson-card"><h2>Stable lesson</h2><p>Read this carefully.</p></article></section></main>
        `;
        const original = document.querySelector('article');
        const anchor = captureElementAnchor(original);

        document.body.innerHTML = `
            <main><div class="new-layout"><aside></aside><section><article class="redesigned" data-testid="lesson-card"><h2>Stable lesson</h2><p>Read this carefully.</p></article></section></div></main>
        `;
        const relocated = document.querySelector('article');
        const result = resolveElementAnchor(anchor);

        expect(result.status).toBe('resolved');
        expect(result.element).toBe(relocated);
        expect(result.confidence).toBeGreaterThan(0.5);
    });

    it('does not guess when two text-only candidates are indistinguishable', () => {
        document.body.innerHTML = '<main><p>Repeated copy</p></main>';
        const original = document.querySelector('p');
        const anchor = captureElementAnchor(original);
        delete anchor.cssPath;
        anchor.ancestors = [];
        anchor.siblings = {};

        document.body.innerHTML = '<main><p>Repeated copy</p><p>Repeated copy</p></main>';
        expect(resolveElementAnchor(anchor).status).toBe('ambiguous');
    });

    it('does not treat a repeated generic attribute as a unique identity', () => {
        document.body.innerHTML = '<main><button type="button">Repeat</button></main>';
        const anchor = captureElementAnchor(document.querySelector('button'));
        delete anchor.cssPath;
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
