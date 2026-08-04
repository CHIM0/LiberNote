const ANCHOR_VERSION = 1;
const MAX_TEXT_LENGTH = 500;
const MAX_TAG_CANDIDATES = 2500;
const STABLE_ATTRIBUTES = [
    'data-testid',
    'data-test',
    'data-cy',
    'data-id',
    'data-key',
    'aria-label',
    'name',
    'role',
    'title',
    'alt',
    'href',
    'src',
    'type',
];
const navigationChannels = new WeakMap();

function subscribeToNavigation(windowRef, listener) {
    let channel = navigationChannels.get(windowRef);
    if (!channel) {
        const listeners = new Set();
        const originalPushState = windowRef.history.pushState;
        const originalReplaceState = windowRef.history.replaceState;
        const notify = () => {
            for (const registered of listeners) registered();
        };
        windowRef.history.pushState = function (...args) {
            const result = originalPushState.apply(this, args);
            notify();
            return result;
        };
        windowRef.history.replaceState = function (...args) {
            const result = originalReplaceState.apply(this, args);
            notify();
            return result;
        };
        windowRef.addEventListener('popstate', notify);
        windowRef.addEventListener('hashchange', notify);
        channel = {
            listeners,
            restore() {
                windowRef.history.pushState = originalPushState;
                windowRef.history.replaceState = originalReplaceState;
                windowRef.removeEventListener('popstate', notify);
                windowRef.removeEventListener('hashchange', notify);
                navigationChannels.delete(windowRef);
            },
        };
        navigationChannels.set(windowRef, channel);
    }
    channel.listeners.add(listener);
    return () => {
        channel.listeners.delete(listener);
        if (channel.listeners.size === 0) channel.restore();
    };
}

function normalizeText(value) {
    return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT_LENGTH);
}

function isGeneratedToken(value) {
    if (!value || value.length > 80) return true;
    if (/^[0-9]+$/.test(value)) return true;
    if (/^[a-f0-9]{16,}$/i.test(value)) return true;
    if (/^[a-f0-9]{8}-[a-f0-9-]{27,}$/i.test(value)) return true;
    if (/^:.*:$/.test(value)) return true;
    const digits = (value.match(/[0-9]/g) ?? []).length;
    return value.length > 12 && digits / value.length > 0.35;
}

function stableId(element) {
    return element.id && !isGeneratedToken(element.id) ? element.id : null;
}

function stableClasses(element) {
    return Array.from(element.classList ?? [])
        .filter(value => !value.startsWith('libernote-') && !isGeneratedToken(value))
        .slice(0, 6);
}

function stableAttributes(element) {
    const result = {};
    for (const name of STABLE_ATTRIBUTES) {
        const value = element.getAttribute?.(name);
        if (value && !isGeneratedToken(value)) result[name] = value.slice(0, 300);
    }
    return result;
}

function signature(element, includeText = true) {
    if (!element || element.nodeType !== 1) return null;
    const result = {
        tagName: element.tagName.toLowerCase(),
        attributes: stableAttributes(element),
        classes: stableClasses(element),
    };
    const id = stableId(element);
    if (id) result.id = id;
    if (includeText) {
        const text = normalizeText(element.textContent);
        if (text) result.text = text;
    }
    return result;
}

function escapeIdentifier(value) {
    if (globalThis.CSS?.escape) return globalThis.CSS.escape(value);
    return String(value).replace(/[^a-zA-Z0-9_-]/g, character => `\\${character}`);
}

function escapeAttribute(value) {
    return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function createCssPath(element) {
    const documentRef = element.ownerDocument;
    const parts = [];
    let current = element;
    while (current && current.nodeType === 1 && current !== documentRef.documentElement) {
        const id = stableId(current);
        if (id) {
            parts.unshift(`#${escapeIdentifier(id)}`);
            break;
        }
        const testId = stableAttributes(current)['data-testid'];
        if (testId) {
            const selector = `[data-testid="${escapeAttribute(testId)}"]`;
            try {
                if (documentRef.querySelectorAll(selector).length === 1) {
                    parts.unshift(selector);
                    break;
                }
            } catch (_error) {
                // Fall through to structural positioning.
            }
        }
        const tagName = current.tagName.toLowerCase();
        const siblings = current.parentElement
            ? Array.from(current.parentElement.children).filter(child => child.tagName === current.tagName)
            : [];
        const position = siblings.indexOf(current) + 1;
        parts.unshift(siblings.length > 1 ? `${tagName}:nth-of-type(${position})` : tagName);
        current = current.parentElement;
    }
    return parts.join(' > ');
}

function currentPage(locationRef) {
    if (!locationRef) return null;
    return {
        origin: locationRef.origin ?? '',
        pathname: locationRef.pathname ?? '',
        route: `${locationRef.pathname ?? ''}${locationRef.search ?? ''}${locationRef.hash ?? ''}`,
    };
}

function captureElementAnchor(element, locationRef = element.ownerDocument.defaultView?.location) {
    if (!element || element.nodeType !== 1) throw new TypeError('只能为 DOM 元素创建锚点');
    const base = signature(element);
    const ancestors = [];
    let parent = element.parentElement;
    while (parent && ancestors.length < 5) {
        ancestors.push(signature(parent, false));
        parent = parent.parentElement;
    }
    return {
        version: ANCHOR_VERSION,
        page: currentPage(locationRef),
        ...base,
        cssPath: createCssPath(element),
        ancestors,
        siblings: {
            previous: signature(element.previousElementSibling),
            next: signature(element.nextElementSibling),
        },
    };
}

function textSimilarity(left, right) {
    if (!left || !right) return 0;
    if (left === right) return 1;
    if (left.includes(right) || right.includes(left)) {
        return Math.min(left.length, right.length) / Math.max(left.length, right.length);
    }
    const bigrams = value => {
        const result = new Map();
        for (let index = 0; index < value.length - 1; index++) {
            const gram = value.slice(index, index + 2);
            result.set(gram, (result.get(gram) ?? 0) + 1);
        }
        return result;
    };
    const a = bigrams(left);
    const b = bigrams(right);
    let overlap = 0;
    for (const [gram, count] of a) overlap += Math.min(count, b.get(gram) ?? 0);
    return (2 * overlap) / Math.max(1, left.length + right.length - 2);
}

function scoreSignature(expected, element, includeText = true) {
    if (!expected || !element || expected.tagName !== element.tagName.toLowerCase()) return -100;
    let score = 10;
    if (expected.id) score += element.id === expected.id ? 60 : -20;
    for (const [name, value] of Object.entries(expected.attributes ?? {})) {
        score += element.getAttribute(name) === value ? 18 : -5;
    }
    const classes = new Set(Array.from(element.classList ?? []));
    const expectedClasses = expected.classes ?? [];
    const matchingClasses = expectedClasses.filter(value => classes.has(value)).length;
    score += matchingClasses * 4;
    if (expectedClasses.length > 0 && matchingClasses === expectedClasses.length) score += 6;
    if (includeText && expected.text) {
        const actualText = normalizeText(element.textContent);
        const similarity = textSimilarity(expected.text, actualText);
        if (similarity === 1) score += 45;
        else score += similarity * 35;
    }
    return score;
}

function scoreCandidate(anchor, element, exactPathElement) {
    let score = scoreSignature(anchor, element);
    if (score < 0) return score;
    if (element === exactPathElement) score += 25;
    let parent = element.parentElement;
    for (let index = 0; index < (anchor.ancestors ?? []).length && parent; index++) {
        const ancestorScore = scoreSignature(anchor.ancestors[index], parent, false);
        if (ancestorScore > 0) score += Math.min(18, ancestorScore) / (index + 1);
        parent = parent.parentElement;
    }
    if (anchor.siblings?.previous && element.previousElementSibling) {
        score += Math.max(0, scoreSignature(anchor.siblings.previous, element.previousElementSibling)) * 0.2;
    }
    if (anchor.siblings?.next && element.nextElementSibling) {
        score += Math.max(0, scoreSignature(anchor.siblings.next, element.nextElementSibling)) * 0.2;
    }
    return score;
}

function safeQuery(documentRef, selector) {
    if (!selector) return null;
    try {
        return documentRef.querySelector(selector);
    } catch (_error) {
        return null;
    }
}

function collectCandidates(anchor, documentRef) {
    const candidates = new Set();
    const addSelector = selector => {
        try {
            for (const element of documentRef.querySelectorAll(selector)) candidates.add(element);
        } catch (_error) {
            // Invalid selectors are ignored; other signals can still resolve the anchor.
        }
    };
    if (anchor.id) addSelector(`#${escapeIdentifier(anchor.id)}`);
    for (const [name, value] of Object.entries(anchor.attributes ?? {})) {
        addSelector(`${anchor.tagName}[${name}="${escapeAttribute(value)}"]`);
    }
    const exactPathElement = safeQuery(documentRef, anchor.cssPath);
    if (exactPathElement) candidates.add(exactPathElement);
    const tagCandidates = Array.from(documentRef.getElementsByTagName(anchor.tagName));
    if (tagCandidates.length <= MAX_TAG_CANDIDATES) {
        for (const element of tagCandidates) candidates.add(element);
    } else if (anchor.text) {
        for (const element of tagCandidates) {
            if (textSimilarity(anchor.text, normalizeText(element.textContent)) > 0.25) candidates.add(element);
            if (candidates.size >= MAX_TAG_CANDIDATES) break;
        }
    }
    return {candidates: Array.from(candidates), exactPathElement};
}

function hasUniqueIdentity(anchor, element, documentRef) {
    if (anchor.id && element.id === anchor.id) {
        try {
            if (documentRef.querySelectorAll(`#${escapeIdentifier(anchor.id)}`).length === 1) return true;
        } catch (_error) {
            // Continue with stable data attributes.
        }
    }
    for (const name of ['data-testid', 'data-test', 'data-cy', 'data-id', 'data-key']) {
        const value = anchor.attributes?.[name];
        if (!value || element.getAttribute(name) !== value) continue;
        try {
            const selector = `${anchor.tagName}[${name}="${escapeAttribute(value)}"]`;
            if (documentRef.querySelectorAll(selector).length === 1) return true;
        } catch (_error) {
            // A malformed imported anchor should not become a confident match.
        }
    }
    return false;
}

function pageMatches(anchor, documentRef) {
    if (!anchor.page) return true;
    const page = currentPage(documentRef.defaultView?.location);
    const anchorPathname = anchor.page.pathname
        ?? String(anchor.page.route ?? '').split(/[?#]/, 1)[0];
    return anchor.page.origin === page?.origin && anchorPathname === page?.pathname;
}

function minimumScore(anchor) {
    if (anchor.id) return 70;
    if (Object.keys(anchor.attributes ?? {}).length > 0) return 55;
    if (anchor.text) return 48;
    return 70;
}

function resolveElementAnchor(anchor, documentRef = document) {
    if (!anchor || anchor.version !== ANCHOR_VERSION) {
        return {status: 'missing', reason: 'unsupported-anchor'};
    }
    if (!pageMatches(anchor, documentRef)) {
        return {status: 'missing', reason: 'different-page'};
    }
    const {candidates, exactPathElement} = collectCandidates(anchor, documentRef);
    const ranked = candidates
        .map(element => ({element, score: scoreCandidate(anchor, element, exactPathElement)}))
        .sort((left, right) => right.score - left.score);
    const best = ranked[0];
    if (!best || best.score < minimumScore(anchor)) {
        return {status: 'missing', reason: 'no-confident-match'};
    }
    const runnerUp = ranked[1];
    const hasStrongUniqueSignal = hasUniqueIdentity(anchor, best.element, documentRef);
    if (!hasStrongUniqueSignal && runnerUp && best.score - runnerUp.score < 8) {
        return {status: 'ambiguous', reason: 'multiple-similar-matches'};
    }
    return {
        status: 'resolved',
        element: best.element,
        confidence: Math.min(1, best.score / 130),
    };
}

class ElementAnchorService {
    constructor({document: documentRef = document, debounceMs = 60} = {}) {
        this.document = documentRef;
        this.debounceMs = debounceMs;
        this.registrations = new Set();
        this.observer = null;
        this.timer = null;
    }

    capture(element) {
        return captureElementAnchor(element, this.document.defaultView?.location);
    }

    resolve(anchor) {
        return resolveElementAnchor(anchor, this.document);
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
            || previous.element !== next.element;
        registration.result = next;
        if (changed) registration.listener(next, previous);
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

export {
    ElementAnchorService,
    captureElementAnchor,
    resolveElementAnchor,
};
