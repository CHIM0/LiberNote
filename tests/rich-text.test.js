// @vitest-environment jsdom
import {describe, expect, it} from 'vitest';
import {
    commentToPlainText,
    MAX_COMMENT_HTML_LENGTH,
    MAX_COMMENT_TEXT_LENGTH,
    sanitizeCommentHtml,
    sanitizeHref,
} from '../src/domain/richText';

describe('sanitizeCommentHtml', () => {
    it('keeps allowed formatting and safe links', () => {
        const html = '<p>Hello <strong>bold</strong> <em>italic</em> <a href="https://example.com/a?q=1">link</a></p>';
        const result = sanitizeCommentHtml(html);

        expect(result).toContain('<p>Hello');
        expect(result).toContain('<strong>bold</strong>');
        expect(result).toContain('<em>italic</em>');
        expect(result).toContain('<a href="https://example.com/a?q=1">link</a>');
    });

    it('removes scripts, event handlers, style and unsafe hrefs', () => {
        const html = '<p onclick="steal()" style="color:red">safe <script>alert(1)</script><b>bold</b>'
            + '<a href="javascript:bad()">bad</a><a href="data:text/html,x">data</a>'
            + '<a href="mailto:a@b.c">mail</a></p>';
        const result = sanitizeCommentHtml(html);

        expect(result).not.toContain('script');
        expect(result).not.toContain('onclick');
        expect(result).not.toContain('style=');
        expect(result).not.toContain('javascript:');
        expect(result).not.toContain('data:text/html');
        expect(result).toContain('href="mailto:a@b.c"');
        expect(result).toContain('<b>bold</b>');
    });

    it('unwraps disallowed containers while keeping their text', () => {
        const result = sanitizeCommentHtml('<div><span>text</span></div><img src="x">');

        expect(result).toContain('text');
        expect(result).not.toContain('<div');
        expect(result).not.toContain('<span');
        expect(result).not.toContain('<img');
    });

    it('truncates comments to the text limit', () => {
        const long = 'a'.repeat(MAX_COMMENT_TEXT_LENGTH + 500);
        const result = sanitizeCommentHtml(`<p>${long}</p>`);

        expect(commentToPlainText(result).length).toBeLessThanOrEqual(MAX_COMMENT_TEXT_LENGTH);
    });

    it('caps the serialized HTML length', () => {
        const many = Array.from({length: 6000}, (_, index) => `<p>段落${index}</p>`).join('');
        const result = sanitizeCommentHtml(many);

        expect(result.length).toBeLessThanOrEqual(MAX_COMMENT_HTML_LENGTH);
    });

    it('handles empty and non-string inputs', () => {
        expect(sanitizeCommentHtml('')).toBe('');
        expect(sanitizeCommentHtml(null)).toBe('');
        expect(sanitizeCommentHtml(undefined)).toBe('');
    });
});

describe('commentToPlainText', () => {
    it('extracts and collapses text', () => {
        expect(commentToPlainText('<p>Hello <strong>world</strong></p><p>next</p>')).toBe('Hello worldnext');
    });

    it('returns empty for empty comments', () => {
        expect(commentToPlainText('')).toBe('');
        expect(commentToPlainText(null)).toBe('');
        expect(commentToPlainText(undefined)).toBe('');
    });
});

describe('sanitizeHref', () => {
    it('allows http, https and mailto only', () => {
        expect(sanitizeHref('https://example.com')).toBe('https://example.com');
        expect(sanitizeHref('http://example.com')).toBe('http://example.com');
        expect(sanitizeHref('mailto:a@b.c')).toBe('mailto:a@b.c');
        expect(sanitizeHref('javascript:bad()')).toBeNull();
        expect(sanitizeHref('data:text/html,x')).toBeNull();
        expect(sanitizeHref('/relative')).toBeNull();
        expect(sanitizeHref('')).toBeNull();
    });
});
