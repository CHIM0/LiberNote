export const MAX_COMMENT_TEXT_LENGTH = 20000;
export const MAX_COMMENT_HTML_LENGTH = 100 * 1024;

const ALLOWED_TAGS = new Set([
    'P', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'S', 'DEL',
    'CODE', 'H2', 'H3', 'UL', 'OL', 'LI', 'A',
]);

// Tags whose entire subtree is dropped instead of being unwrapped.
const DROP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'IFRAME', 'FRAME', 'FRAMESET', 'OBJECT', 'EMBED',
    'PORTAL', 'BASE', 'META', 'LINK', 'FORM', 'INPUT', 'BUTTON', 'TEXTAREA',
    'SELECT', 'OPTION', 'VIDEO', 'AUDIO', 'CANVAS', 'IMG', 'PICTURE',
    'SOURCE', 'SVG', 'MATH', 'TEMPLATE', 'APPLET',
]);

const SAFE_URL_PATTERN = /^(https?:|mailto:)/i;

export function sanitizeHref(value) {
    const href = typeof value === 'string' ? value.trim() : '';
    return SAFE_URL_PATTERN.test(href) ? href : null;
}

function createCommentDocument(documentRef, html) {
    const doc = documentRef.implementation.createHTMLDocument('');
    doc.body.innerHTML = String(html ?? '');
    return doc;
}

function sanitizeNode(node) {
    for (const child of Array.from(node.childNodes)) {
        if (child.nodeType === 3) continue;
        if (child.nodeType !== 1) {
            child.parentNode.removeChild(child);
            continue;
        }
        const tagName = child.tagName.toUpperCase();
        if (DROP_TAGS.has(tagName)) {
            child.parentNode.removeChild(child);
            continue;
        }
        if (!ALLOWED_TAGS.has(tagName)) {
            sanitizeNode(child);
            child.replaceWith(...child.childNodes);
            continue;
        }
        if (tagName === 'A') {
            const allowed = ['href'];
            for (const attribute of Array.from(child.attributes)) {
                if (!allowed.includes(attribute.name.toLowerCase())) {
                    child.removeAttribute(attribute.name);
                }
            }
            const href = sanitizeHref(child.getAttribute('href'));
            if (href) child.setAttribute('href', href);
            else child.removeAttribute('href');
            if (child.parentElement?.tagName === 'A') {
                sanitizeNode(child);
                child.replaceWith(...child.childNodes);
                continue;
            }
        } else {
            for (const attribute of Array.from(child.attributes)) {
                child.removeAttribute(attribute.name);
            }
        }
        sanitizeNode(child);
    }
}

function collectTextNodes(root) {
    const nodes = [];
    for (const child of root.childNodes) {
        if (child.nodeType === 3) nodes.push(child);
        else if (child.nodeType === 1) nodes.push(...collectTextNodes(child));
    }
    return nodes;
}

function truncateCommentText(root, limit) {
    const textNodes = collectTextNodes(root);
    let remaining = limit;
    let truncated = false;
    for (const textNode of textNodes) {
        if (truncated) {
            textNode.parentNode.removeChild(textNode);
            continue;
        }
        if (textNode.data.length <= remaining) {
            remaining -= textNode.data.length;
            continue;
        }
        textNode.data = textNode.data.slice(0, remaining);
        truncated = true;
        remaining = 0;
    }
    return root;
}

export function sanitizeCommentHtml(html, {
    documentRef = typeof document !== 'undefined' ? document : null,
    maxText = MAX_COMMENT_TEXT_LENGTH,
    maxHtml = MAX_COMMENT_HTML_LENGTH,
} = {}) {
    if (!documentRef) return '';
    const doc = createCommentDocument(documentRef, html);
    sanitizeNode(doc.body);
    truncateCommentText(doc.body, maxText);
    let result = doc.body.innerHTML;
    if (result.length > maxHtml) {
        const text = doc.body.textContent;
        doc.body.innerHTML = '';
        doc.body.textContent = text.slice(0, maxText);
        result = doc.body.innerHTML;
    }
    return result;
}

export function commentToPlainText(html) {
    if (html === undefined || html === null) return '';
    if (typeof document === 'undefined') return String(html).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    const doc = createCommentDocument(document, html);
    return (doc.body.textContent ?? '').replace(/\s+/g, ' ').trim();
}
