import {MAX_COMMENT_HTML_LENGTH, MAX_COMMENT_TEXT_LENGTH, sanitizeCommentHtml} from './richText';

function escapeHtml(value) {
    return String(value ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
}

function markdownToSafeHtml(value) {
    const escaped = escapeHtml(String(value ?? '').slice(0, MAX_COMMENT_TEXT_LENGTH)).trim();
    if(!escaped) return '';
    const inline = escaped
        .replace(/`([^`\n]+)`/g, '<code>$1</code>')
        .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
        .replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
    const html = inline.split(/\n{2,}/).map(paragraph => `<p>${paragraph.replaceAll('\n', '<br>')}</p>`).join('');
    return typeof document === 'undefined' ? html.slice(0, MAX_COMMENT_HTML_LENGTH) : sanitizeCommentHtml(html);
}

export {escapeHtml, markdownToSafeHtml};
