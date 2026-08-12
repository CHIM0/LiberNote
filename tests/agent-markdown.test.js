// @vitest-environment node
import {describe, expect, it} from 'vitest';
import {markdownToSafeHtml} from '../src/domain/agentMarkdown';

describe('markdownToSafeHtml without a DOM', () => {
    it('preserves supported formatting while escaping arbitrary HTML', () => {
        const html = markdownToSafeHtml('**Evidence** <script>alert(1)</script>');
        expect(html).toContain('<strong>Evidence</strong>');
        expect(html).toContain('&lt;script&gt;');
        expect(html).not.toContain('<script>');
    });
});
