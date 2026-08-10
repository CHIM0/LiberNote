import { captureElementAnchor, resolveElementAnchor } from './elementAnchor';
import { subscribeToNavigation } from './navigationChannel';
import { matchesTextContext } from './textEvidence';
import {
    RANGE_ANCHOR_VERSION,
    isSupportedRangeAnchor,
} from './anchorSchema';

const QUOTE_CONTEXT_RADIUS = 48;
const MIN_QUOTE_CONTEXT_LENGTH = 8;
const QUOTE_CONTEXT_SIMILARITY_FLOOR = 0.72;
const TRUSTED_DIRECT_CONFIDENCE = 0.72;
const IGNORED_TEXT_ANCESTORS = new Set([
    'SCRIPT',
    'STYLE',
    'NOSCRIPT',
    'TEMPLATE',
    'TEXTAREA',
    'SELECT',
    'OPTION',
]);

function normalizeText(value) {
    return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function currentPage(locationRef) {
    if (!locationRef) return null;
    return {
        origin: locationRef.origin ?? '',
        pathname: locationRef.pathname ?? '',
        route: `${locationRef.pathname ?? ''}${locationRef.search ?? ''}${locationRef.hash ?? ''}`,
    };
}

function pageMatches(anchor, documentRef) {
    if (!anchor.page) return true;
    const page = currentPage(documentRef.defaultView?.location);
    const anchorPathname = anchor.page.pathname
        ?? String(anchor.page.route ?? '').split(/[?#]/, 1)[0];
    return anchor.page.origin === page?.origin && anchorPathname === page?.pathname;
}

function childNodeIndex(parent, node) {
    if (!parent || !node) return -1;
    return Array.prototype.indexOf.call(parent.childNodes, node);
}

function captureEndpoint(node, offset, locationRef) {
    const isElementBoundary = node?.nodeType === 1;
    const container = isElementBoundary ? node : node?.parentElement;
    return {
        containerAnchor: container ? captureElementAnchor(container, locationRef) : null,
        boundaryType: isElementBoundary ? 'element' : 'text',
        nodeIndex: isElementBoundary ? -1 : childNodeIndex(container, node),
        nodeText: node?.nodeType === 3 ? normalizeText(node.data) : null,
        offset,
    };
}

function contextElementForRange(range) {
    const startElement = range.startContainer?.nodeType === 1
        ? range.startContainer
        : range.startContainer?.parentElement;
    const endNode = range.endContainer;
    let current = startElement;
    while (current && endNode && !current.contains(endNode)) current = current.parentElement;
    return current;
}

function quoteWithin(range, root) {
    const documentRef = range.startContainer.ownerDocument;
    try {
        const before = documentRef.createRange();
        before.selectNodeContents(root);
        before.setEnd(range.startContainer, range.startOffset);
        const after = documentRef.createRange();
        after.selectNodeContents(root);
        after.setStart(range.endContainer, range.endOffset);
        return {
            exact: normalizeText(range.toString()),
            prefix: normalizeText(before.toString()).slice(-QUOTE_CONTEXT_RADIUS),
            suffix: normalizeText(after.toString()).slice(0, QUOTE_CONTEXT_RADIUS),
        };
    } catch (_error) {
        return {exact: normalizeText(range.toString()), prefix: '', suffix: ''};
    }
}

function captureTextQuote(range) {
    let root = contextElementForRange(range);
    let quote = {exact: normalizeText(range.toString()), prefix: '', suffix: ''};
    for (let depth = 0; root && depth < 5; depth++) {
        quote = quoteWithin(range, root);
        if (quote.prefix.length >= MIN_QUOTE_CONTEXT_LENGTH
            || quote.suffix.length >= MIN_QUOTE_CONTEXT_LENGTH) {
            break;
        }
        root = root.parentElement;
    }
    return quote;
}

export function captureRangeAnchor(range, locationRef = range.startContainer.ownerDocument?.defaultView?.location) {
    if (!range || typeof range.setStart !== 'function') {
        throw new TypeError('只能为 Range 对象创建锚点');
    }
    return {
        version: RANGE_ANCHOR_VERSION,
        page: currentPage(locationRef),
        text: normalizeText(range.toString()),
        quote: captureTextQuote(range),
        start: captureEndpoint(range.startContainer, range.startOffset, locationRef),
        end: captureEndpoint(range.endContainer, range.endOffset, locationRef),
    };
}

function resolveContainer(containerAnchor, documentRef) {
    if (!containerAnchor) return {status: 'missing', reason: 'missing-container-anchor'};
    return resolveElementAnchor(containerAnchor, documentRef);
}

function endpointNode(container, endpoint) {
    if (!container || !endpoint) return null;
    if (endpoint.boundaryType === 'element') return container;
    if (endpoint.boundaryType !== 'text') return null;
    if (endpoint.nodeIndex < 0) return null;
    const node = container.childNodes[endpoint.nodeIndex];
    if (!node || node.nodeType !== 3) return null;
    if (endpoint.nodeText !== null && normalizeText(node.data) !== endpoint.nodeText) return null;
    return node;
}

function buildRangeFromDirectMatch(anchor, startContainer, endContainer, documentRef) {
    const startNode = endpointNode(startContainer, anchor.start);
    const endNode = endpointNode(endContainer, anchor.end);
    if (!startNode || !endNode) return null;
    try {
        const range = documentRef.createRange();
        range.setStart(startNode, anchor.start.offset);
        range.setEnd(endNode, anchor.end.offset);
        if (normalizeText(range.toString()) !== anchor.text) return null;
        return range;
    } catch (_error) {
        return null;
    }
}

function collectTextNodes(root) {
    const nodes = [];
    const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
        const node = walker.currentNode;
        const parent = node.parentElement;
        if (parent && IGNORED_TEXT_ANCESTORS.has(parent.tagName)) continue;
        nodes.push(node);
    }
    return nodes;
}

function buildNormalizedIndex(textNodes) {
    let normalized = '';
    const charMap = [];
    let inWhitespaceRun = false;
    for (const node of textNodes) {
        const data = node.data;
        for (let index = 0; index < data.length; index++) {
            const character = data[index];
            if (/\s/.test(character)) {
                if (!inWhitespaceRun) {
                    inWhitespaceRun = true;
                    normalized += ' ';
                    charMap.push({node, offset: index});
                }
            } else {
                inWhitespaceRun = false;
                normalized += character;
                charMap.push({node, offset: index});
            }
        }
    }
    return {normalized, charMap};
}

function quoteContextMatches(expectedQuote, actualQuote) {
    return matchesTextContext(expectedQuote, actualQuote, {
        minLength: MIN_QUOTE_CONTEXT_LENGTH,
        floor: QUOTE_CONTEXT_SIMILARITY_FLOOR,
    });
}

function directAnchorHasSubstantiveText(anchor) {
    if (anchor.text?.length >= 32) return true;
    return [anchor.start?.containerAnchor?.text, anchor.end?.containerAnchor?.text]
        .some(text => typeof text === 'string'
            && text !== anchor.text
            && text.length >= (anchor.text?.length ?? 0) + MIN_QUOTE_CONTEXT_LENGTH);
}

function quoteForNormalizedMatch(normalized, match) {
    return {
        exact: normalized.slice(match.start, match.end),
        prefix: normalizeText(normalized.slice(
            Math.max(0, match.start - QUOTE_CONTEXT_RADIUS),
            match.start,
        )),
        suffix: normalizeText(normalized.slice(
            match.end,
            match.end + QUOTE_CONTEXT_RADIUS,
        )),
    };
}

function textMatches(anchor, root) {
    if (!anchor.text) return {status: 'missing', reason: 'text-not-found'};
    const textNodes = collectTextNodes(root);
    const {normalized, charMap} = buildNormalizedIndex(textNodes);
    const matches = [];
    let from = 0;
    while (true) {
        const start = normalized.indexOf(anchor.text, from);
        if (start === -1) break;
        matches.push({start, end: start + anchor.text.length});
        from = start + 1;
    }
    if (matches.length === 0) return {status: 'missing', reason: 'text-not-found'};
    const contextualMatches = matches.filter(match => quoteContextMatches(
        anchor.quote,
        quoteForNormalizedMatch(normalized, match),
    ));
    if (contextualMatches.length === 0) {
        return {status: 'missing', reason: 'text-context-mismatch'};
    }
    if (contextualMatches.length > 1) {
        return {status: 'ambiguous', reason: 'text-multiple-matches'};
    }
    const match = contextualMatches[0];
    const startChar = charMap[match.start];
    const endChar = charMap[match.end - 1];
    if (!startChar || !endChar) return {status: 'missing', reason: 'text-not-found'};
    try {
        const range = root.ownerDocument.createRange();
        range.setStart(startChar.node, startChar.offset);
        range.setEnd(endChar.node, endChar.offset + 1);
        return {status: 'mounted', range, confidence: 1, source: 'text-search'};
    } catch (_error) {
        return {status: 'missing', reason: 'text-not-found'};
    }
}

export function resolveRangeAnchor(anchor, documentRef = document) {
    if (!isSupportedRangeAnchor(anchor)) {
        return {status: 'missing', reason: 'unsupported-anchor'};
    }
    if (!pageMatches(anchor, documentRef)) {
        return {status: 'missing', reason: 'different-page'};
    }

    const startResolution = resolveContainer(anchor.start?.containerAnchor, documentRef);
    const endResolution = resolveContainer(anchor.end?.containerAnchor, documentRef);
    if (startResolution.status === 'resolved' && endResolution.status === 'resolved') {
        const range = buildRangeFromDirectMatch(
            anchor,
            startResolution.element,
            endResolution.element,
            documentRef,
        );
        const confidence = Math.min(startResolution.confidence, endResolution.confidence);
        if (range && ((confidence >= TRUSTED_DIRECT_CONFIDENCE
            && directAnchorHasSubstantiveText(anchor))
            || quoteContextMatches(anchor.quote, captureTextQuote(range)))) {
            return {status: 'mounted', range, confidence, source: 'direct'};
        }
    }

    return textMatches(anchor, documentRef.body ?? documentRef.documentElement);
}

export class RangeAnchorService {
    constructor({document: documentRef = document, debounceMs = 60} = {}) {
        this.document = documentRef;
        this.debounceMs = debounceMs;
        this.registrations = new Set();
        this.observer = null;
        this.timer = null;
    }

    watch(anchor, listener) {
        const registration = {anchor, listener, result: null};
        this.registrations.add(registration);
        this.ensureObserver();
        this.evaluate(registration);
        return () => {
            this.registrations.delete(registration);
            if (this.registrations.size === 0) this.disconnectObserver();
        };
    }

    refresh() {
        for (const registration of this.registrations) this.evaluate(registration);
    }

    evaluate(registration) {
        const next = this.resolve(registration.anchor);
        const previous = registration.result;
        const changed = !previous
            || previous.status !== next.status
            || previous.reason !== next.reason
            || !rangesEqual(previous.range, next.range);
        registration.result = next;
        if (changed) registration.listener(next, previous);
    }

    resolve(anchor) {
        return resolveRangeAnchor(anchor, this.document);
    }

    scheduleRefresh() {
        const windowRef = this.document.defaultView;
        if (this.timer) windowRef.clearTimeout(this.timer);
        this.timer = windowRef.setTimeout(() => {
            this.timer = null;
            this.refresh();
        }, this.debounceMs);
    }

    ensureObserver() {
        if (this.observer || !this.document.documentElement) return;
        const windowRef = this.document.defaultView;
        this.observer = new windowRef.MutationObserver(() => this.scheduleRefresh());
        this.observer.observe(this.document.documentElement, {
            childList: true,
            subtree: true,
            attributes: true,
            characterData: true,
        });
        this.routeListener = () => this.scheduleRefresh();
        this.stopNavigation = subscribeToNavigation(windowRef, this.routeListener);
    }

    disconnectObserver() {
        const windowRef = this.document.defaultView;
        if (this.observer) this.observer.disconnect();
        if (this.stopNavigation) this.stopNavigation();
        if (this.timer) windowRef.clearTimeout(this.timer);
        this.observer = null;
        this.routeListener = null;
        this.stopNavigation = null;
        this.timer = null;
    }

    disconnect() {
        this.registrations.clear();
        this.disconnectObserver();
    }
}

function rangesEqual(left, right) {
    if (!left || !right) return left === right;
    return left.startContainer === right.startContainer
        && left.startOffset === right.startOffset
        && left.endContainer === right.endContainer
        && left.endOffset === right.endOffset;
}
