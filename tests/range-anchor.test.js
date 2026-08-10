// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
    RangeAnchorService,
    captureRangeAnchor,
    resolveRangeAnchor,
} from '../src/domain/rangeAnchor';
import { ElementAnchorService } from '../src/domain/elementAnchor';

const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

function selectAll(element) {
    const range = document.createRange();
    const node = element.firstChild;
    range.setStart(node, 0);
    range.setEnd(node, node.data.length);
    return range;
}

describe('range anchor module', () => {
    it('relocates a text selection after DOM path and classes change', () => {
        document.body.innerHTML = `
            <main><section class="old-shell"><article data-testid="lesson-card"><h2>Stable lesson</h2><p>Read this carefully.</p></article></section></main>
        `;
        const anchor = captureRangeAnchor(selectAll(document.querySelector('p')));
        expect(anchor.version).toBe(2);

        document.body.innerHTML = `
            <main><div class="new-layout"><section><article class="redesigned" data-testid="lesson-card"><h2>Stable lesson</h2><p>Read this carefully.</p></article></section></div></main>
        `;

        const result = resolveRangeAnchor(anchor);
        expect(result.status).toBe('mounted');
        expect(result.range.toString()).toBe('Read this carefully.');
    });

    it('rejects v1 range anchors instead of attempting legacy restoration', () => {
        document.body.innerHTML = '<main><p>Legacy selection</p></main>';
        const anchor = {...captureRangeAnchor(selectAll(document.querySelector('p'))), version: 1};

        expect(resolveRangeAnchor(anchor)).toEqual({
            status: 'missing',
            reason: 'unsupported-anchor',
        });
    });

    it('finds the exact text again when it moves inside the same container', () => {
        document.body.innerHTML = '<main><p id="target">Alpha Beta Gamma</p></main>';
        const range = document.createRange();
        const node = document.querySelector('#target').firstChild;
        range.setStart(node, 6);
        range.setEnd(node, 10);
        const anchor = captureRangeAnchor(range);

        document.querySelector('#target').textContent = 'Gamma Beta Alpha';

        const result = resolveRangeAnchor(anchor);
        expect(result.status).toBe('mounted');
        expect(result.range.toString()).toBe('Beta');
    });

    it('does not attach a generic quote to unrelated surrounding content', () => {
        document.body.innerHTML = `
            <main><p id="tax-guide">Tax filing guidance: <span>Read more</span> before the annual deadline.</p></main>
        `;
        const anchor = captureRangeAnchor(selectAll(document.querySelector('span')));

        document.body.innerHTML = `
            <main><aside>Sports results and transfer rumors: <span>Read more</span> after the match.</aside></main>
        `;
        const result = resolveRangeAnchor(anchor);

        expect(result).toMatchObject({status: 'missing', reason: 'text-context-mismatch'});
    });

    it('does not let a stable container id override conflicting quote context', () => {
        document.body.innerHTML = `
            <main><p>Tax filing guidance: <span id="details-copy">Read more</span> before the annual deadline.</p></main>
        `;
        const anchor = captureRangeAnchor(selectAll(document.querySelector('#details-copy')));

        document.body.innerHTML = `
            <main><p>Sports results and transfer rumors: <span id="details-copy">Read more</span> after the match.</p></main>
        `;
        const result = resolveRangeAnchor(anchor);

        expect(result).toMatchObject({status: 'missing', reason: 'text-context-mismatch'});
    });

    it('relocates a partial quote when nearby wording survives a structural rewrite', () => {
        document.body.innerHTML = `
            <main><p>Deployment safety requires <span>small reversible changes</span> during each release.</p></main>
        `;
        const anchor = captureRangeAnchor(selectAll(document.querySelector('span')));

        document.body.innerHTML = `
            <main><article><div>Deployment safety requires <strong>small reversible changes</strong> during each release.</div></article></main>
        `;
        const result = resolveRangeAnchor(anchor);

        expect(result.status).toBe('mounted');
        expect(result.range.toString()).toBe('small reversible changes');
    });

    it('reconstructs a selection that spans multiple text nodes', () => {
        document.body.innerHTML = `
            <main><section class="old"><p><span>Hello </span><span>brave </span><span>world</span></p></section></main>
        `;
        const range = document.createRange();
        range.setStart(document.querySelector('span').firstChild, 0);
        range.setEnd(document.querySelectorAll('span')[2].firstChild, 5);
        const anchor = captureRangeAnchor(range);

        document.body.innerHTML = `
            <main><article class="new"><p><span>Hello </span><span>brave </span><span>world</span></p></article></main>
        `;

        const result = resolveRangeAnchor(anchor);
        expect(result.status).toBe('mounted');
        expect(result.range.toString()).toBe('Hello brave world');
    });

    it('directly restores element-container boundaries without guessing by page text', () => {
        document.body.innerHTML = `
            <main><p id="target"><span>Duplicate text</span></p><aside>Duplicate text</aside></main>
        `;
        const target = document.querySelector('#target');
        const range = document.createRange();
        range.selectNodeContents(target);
        const anchor = captureRangeAnchor(range);

        const result = resolveRangeAnchor(anchor);

        expect(result.status).toBe('mounted');
        expect(result.source).toBe('direct');
        expect(result.range.startContainer).toBe(target);
        expect(result.range.startOffset).toBe(0);
        expect(result.range.endContainer).toBe(target);
        expect(result.range.endOffset).toBe(1);
    });

    it('does not guess when the text appears multiple times', () => {
        document.body.innerHTML = '<main><p><span class="a">Dup</span><span class="b">Other</span></p></main>';
        const anchor = captureRangeAnchor(selectAll(document.querySelector('span')));

        document.body.innerHTML = '<main><div><span>Dup</span><span>Dup</span></div></main>';

        const result = resolveRangeAnchor(anchor);
        expect(result.status).toBe('ambiguous');
    });

    it('marks a selection missing when the text changed', () => {
        document.body.innerHTML = '<main><p id="target">Old text</p></main>';
        const anchor = captureRangeAnchor(selectAll(document.querySelector('#target')));

        document.querySelector('#target').textContent = 'New text';

        const result = resolveRangeAnchor(anchor);
        expect(result.status).toBe('missing');
        expect(result.reason).toBe('text-not-found');
    });

    it('does not resolve across a different pathname', () => {
        history.replaceState({}, '', '/original');
        document.body.innerHTML = '<main><p>Unique path text</p></main>';
        const anchor = captureRangeAnchor(selectAll(document.querySelector('p')));

        history.replaceState({}, '', '/another-route');

        const result = resolveRangeAnchor(anchor);
        expect(result.status).toBe('missing');
        expect(result.reason).toBe('different-page');
    });

    it('tracks mounted, missing, and mounted again while the DOM changes', async () => {
        history.replaceState({}, '', '/dynamic');
        document.body.innerHTML = `
            <main><article data-testid="dynamic-card"><p>Dynamic content</p></article></main>
        `;
        const anchor = captureRangeAnchor(selectAll(document.querySelector('p')));
        const service = new RangeAnchorService({document, debounceMs: 5});
        const statuses = [];
        const stop = service.watch(anchor, result => statuses.push(result.status));

        document.querySelector('main').innerHTML = '';
        await wait(20);
        document.querySelector('main').innerHTML = '<article data-testid="dynamic-card"><p>Dynamic content</p></article>';
        await wait(20);

        expect(statuses).toEqual(['mounted', 'missing', 'mounted']);
        stop();
        service.disconnect();
    });

    it('unmounts a generic quote when only its surrounding meaning changes', async () => {
        document.body.innerHTML = `
            <main><p><span>Tax filing guidance:</span> <strong id="live-quote">Read more</strong> <em>before the deadline.</em></p></main>
        `;
        const service = new RangeAnchorService({document, debounceMs: 5});
        const anchor = captureRangeAnchor(selectAll(document.querySelector('#live-quote')));
        const events = [];
        const stop = service.watch(anchor, result => events.push(result));
        try {
            document.querySelector('p > span').textContent = 'Sports results and rumors:';
            document.querySelector('p > em').textContent = 'after the match.';
            await wait(20);
            document.querySelector('p > span').textContent = 'Tax filing guidance:';
            document.querySelector('p > em').textContent = 'before the deadline.';
            await wait(20);

            expect(events.map(event => [event.status, event.reason ?? null])).toEqual([
                ['mounted', null],
                ['missing', 'text-context-mismatch'],
                ['mounted', null],
            ]);
        } finally {
            stop();
            service.disconnect();
        }
    });

    it('does not notify again when an unrelated mutation leaves the range unchanged', async () => {
        document.body.innerHTML = '<main><p>Stable selection</p></main>';
        const anchor = captureRangeAnchor(selectAll(document.querySelector('p')));
        const service = new RangeAnchorService({document, debounceMs: 5});
        const results = [];
        const stop = service.watch(anchor, result => results.push(result));
        try {
            const extensionStyle = document.createElement('style');
            extensionStyle.dataset.libernoteSnapshotExclude = '';
            extensionStyle.textContent = 'body::after { content: ""; }';
            document.head.appendChild(extensionStyle);
            await wait(20);

            expect(results).toHaveLength(1);
        } finally {
            stop();
            service.disconnect();
        }
    });

    it('keeps range navigation active after the element service stops watching', async () => {
        history.replaceState({}, '', '/original');
        document.body.innerHTML = '<main><article>Element</article><p>Range text</p></main>';
        const elementService = new ElementAnchorService({document, debounceMs: 5});
        const rangeService = new RangeAnchorService({document, debounceMs: 5});
        const stopElement = elementService.watch(
            elementService.capture(document.querySelector('article')),
            () => {},
        );
        const statuses = [];
        const stopRange = rangeService.watch(
            captureRangeAnchor(selectAll(document.querySelector('p'))),
            result => statuses.push(result.status),
        );

        try {
            stopElement();
            history.pushState({}, '', '/another-route');
            await wait(20);

            expect(statuses).toEqual(['mounted', 'missing']);
        } finally {
            stopRange();
            elementService.disconnect();
            rangeService.disconnect();
        }
    });
});
