// @vitest-environment jsdom
import {describe, expect, it} from 'vitest';
import {findQuoteRange} from '../src/domain/quoteRange';

describe('findQuoteRange', () => {
    it('finds a unique normalized quotation', () => {
        document.body.innerHTML = '<article>Alpha <strong>important</strong> evidence omega.</article>';
        const result = findQuoteRange(document, {quote:'important evidence'});
        expect(result.status).toBe('mounted');
        expect(result.range.toString().replace(/\s+/g, ' ')).toBe('important evidence');
    });

    it('uses surrounding context to disambiguate repeated text', () => {
        document.body.innerHTML = '<p>First shared quote end.</p><p>Second shared quote finish.</p>';
        const result = findQuoteRange(document, {quote:'shared quote', contextBefore:'Second', contextAfter:'finish'});
        expect(result.status).toBe('mounted');
        expect(result.range.startContainer.parentElement.textContent).toContain('Second');
    });

    it('refuses to guess when repeated text remains ambiguous', () => {
        document.body.innerHTML = '<p>shared quote</p><p>shared quote</p>';
        expect(findQuoteRange(document, {quote:'shared quote'})).toMatchObject({status:'ambiguous', reason:'text-multiple-matches'});
    });

    it('treats supplied context as evidence instead of silently ignoring a conflict', () => {
        document.body.innerHTML = '<p>The only exact quotation remains here.</p>';
        expect(findQuoteRange(document, {
            quote:'exact quotation', contextBefore:'Conflicting', contextAfter:'elsewhere',
        })).toMatchObject({status:'missing', reason:'text-context-mismatch'});
    });

    it('safely normalizes unicode punctuation, compatibility characters, and whitespace', () => {
        document.body.innerHTML = '<p>The “local‑first” design\u00a0keeps data here.</p>';
        const result = findQuoteRange(document, {quote:'The "local-first" design keeps data here.'});
        expect(result).toMatchObject({status:'mounted', matchKind:'normalized', confidence:1});
        expect(result.actualQuote).toContain('local‑first');
    });

    it('ignores hidden and LiberNote-owned text while keeping visible evidence', () => {
        document.body.innerHTML = `
            <p hidden>Repeated visible evidence</p>
            <p id="libernote-overlay">Repeated visible evidence</p>
            <p>Repeated visible evidence</p>
        `;
        expect(findQuoteRange(document, {quote:'Repeated visible evidence'})).toMatchObject({status:'mounted'});
    });

    it('does not construct a quotation across separate semantic blocks', () => {
        document.body.innerHTML = '<p>First block ending</p><p>second block beginning</p>';
        expect(findQuoteRange(document, {quote:'ending second'})).toMatchObject({status:'missing'});
    });

    it('returns fuzzy candidates for diagnosis but never mounts them', () => {
        document.body.innerHTML = '<p>Local browser bridges keep all private evidence on this device.</p>';
        const result = findQuoteRange(document, {quote:'Local browser bridges keep private evidence on this device.'});
        expect(result).toMatchObject({status:'candidate', reason:'fuzzy-text-match'});
        expect(result.candidates[0]).toMatchObject({matchKind:'fuzzy'});
    });

    it('rejects generated ellipses as non-contiguous evidence', () => {
        document.body.innerHTML = '<p>Evidence begins and contains omitted words before it ends.</p>';
        expect(findQuoteRange(document, {quote:'Evidence begins...it ends'})).toMatchObject({
            status:'missing', reason:'text-non-contiguous-quote',
        });
    });
});
