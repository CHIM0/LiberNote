const SNAPSHOT_VERSION = 1;
const SNAPSHOT_DIMENSION_EPSILON = 1e-4;
const MAX_SNAPSHOT_NODES = 1500;
const MAX_SNAPSHOT_HTML_LENGTH = 1_500_000;
const MAX_INTERACTION_CSS_LENGTH = 250_000;
const URL_ATTRIBUTES = ['src', 'href', 'poster', 'action', 'formaction', 'xlink:href'];
const BLOCKED_ELEMENTS = 'script,iframe,frame,frameset,object,embed,portal,base,meta,link,style';
const UNSUPPORTED_ELEMENTS = 'canvas,video,iframe,frame,object,embed,portal';
const SNAPSHOT_EXCLUDED_ELEMENTS = '[data-libernote-marker="true"]';
const CAPTURED_STYLE_PROPERTIES = [
    'display', 'visibility', 'opacity', 'pointer-events', 'position', 'inset', 'top', 'right', 'bottom', 'left', 'z-index',
    'box-sizing', 'width', 'height', 'min-width', 'min-height', 'max-width', 'max-height',
    'margin', 'margin-block', 'margin-inline', 'padding', 'padding-block', 'padding-inline',
    'border', 'border-width', 'border-style', 'border-color', 'border-radius', 'outline', 'outline-offset',
    'overflow', 'overflow-x', 'overflow-y', 'clip', 'clip-path',
    'float', 'clear', 'columns', 'column-gap', 'column-rule',
    'flex', 'flex-flow', 'flex-grow', 'flex-shrink', 'flex-basis', 'order',
    'align-content', 'align-items', 'align-self', 'justify-content', 'justify-items', 'justify-self', 'gap',
    'grid', 'grid-area', 'grid-template', 'grid-template-areas', 'grid-template-columns', 'grid-template-rows',
    'grid-column', 'grid-row', 'grid-auto-flow', 'grid-auto-columns', 'grid-auto-rows',
    'table-layout', 'border-collapse', 'border-spacing', 'caption-side', 'empty-cells',
    'color', 'background', 'background-color', 'background-image', 'background-position', 'background-size',
    'background-repeat', 'background-origin', 'background-clip', 'box-shadow',
    'font', 'font-family', 'font-size', 'font-style', 'font-weight', 'font-stretch', 'font-variant',
    'line-height', 'letter-spacing', 'word-spacing', 'white-space', 'tab-size',
    'text-align', 'text-align-last', 'text-indent', 'text-transform', 'text-overflow', 'text-shadow',
    'text-decoration', 'text-decoration-color', 'text-decoration-line', 'text-decoration-style',
    'word-break', 'overflow-wrap', 'hyphens', 'vertical-align', 'direction', 'writing-mode',
    'list-style', 'list-style-position', 'list-style-type', 'list-style-image',
    'object-fit', 'object-position', 'image-rendering',
    'transform', 'transform-origin', 'transform-box', 'perspective', 'perspective-origin',
    'transition', 'transition-property', 'transition-duration', 'transition-delay', 'transition-timing-function',
    'filter', 'backdrop-filter', 'mix-blend-mode', 'isolation',
    'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap',
    'stroke-linejoin', 'stroke-dasharray', 'paint-order', 'shape-rendering',
    'content', 'quotes', 'counter-increment', 'counter-reset',
];
const CAPTURED_ANIMATION_STYLE_PROPERTIES = [
    'animation-name', 'animation-duration', 'animation-delay', 'animation-iteration-count',
    'animation-direction', 'animation-fill-mode', 'animation-play-state', 'animation-timing-function',
    'animation-composition', 'animation-timeline', 'animation-range', 'animation-range-start', 'animation-range-end',
];
const INTERACTION_PSEUDO_PATTERN = /:(hover|active|focus-visible|focus-within|focus|checked|target|enabled|disabled|indeterminate|valid|invalid)\b/;
const INTERACTION_PSEUDO_GLOBAL_PATTERN = /:(hover|active|focus-visible|focus-within|focus|checked|target|enabled|disabled|indeterminate|valid|invalid)\b/g;

function normalizeSnapshotDimension(value) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return 1;
    const minimum = Math.max(1, numeric);
    const nearestInteger = Math.round(minimum);
    return Math.abs(minimum - nearestInteger) <= SNAPSHOT_DIMENSION_EPSILON
        ? nearestInteger
        : minimum;
}

function parseRgbColor(value) {
    const match = String(value ?? '').trim().match(/^rgba?\(([^)]+)\)$/i);
    if (!match) return null;
    const parts = match[1].split(/[\s,\/]+/).filter(Boolean);
    if (parts.length < 3) return null;
    const channel = part => part.endsWith('%')
        ? Math.max(0, Math.min(255, Number.parseFloat(part) * 2.55))
        : Math.max(0, Math.min(255, Number.parseFloat(part)));
    const color = {
        red: channel(parts[0]),
        green: channel(parts[1]),
        blue: channel(parts[2]),
        alpha: parts[3] === undefined ? 1 : Math.max(0, Math.min(1, Number.parseFloat(parts[3]))),
    };
    return Object.values(color).every(Number.isFinite) ? color : null;
}

function compositeColor(foreground, background) {
    const alpha = foreground.alpha + background.alpha * (1 - foreground.alpha);
    if (alpha <= 0) return {red:0, green:0, blue:0, alpha:0};
    const mix = channel => (
        foreground[channel] * foreground.alpha
        + background[channel] * background.alpha * (1 - foreground.alpha)
    ) / alpha;
    return {red:mix('red'), green:mix('green'), blue:mix('blue'), alpha};
}

function captureContextBackgroundColor(element, windowRef) {
    const darkCanvas = windowRef.matchMedia?.('(prefers-color-scheme: dark)').matches;
    let color = darkCanvas
        ? {red:18, green:18, blue:18, alpha:1}
        : {red:255, green:255, blue:255, alpha:1};
    const ancestors = [];
    for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) ancestors.push(ancestor);
    for (const ancestor of ancestors.reverse()) {
        const background = parseRgbColor(windowRef.getComputedStyle(ancestor).backgroundColor);
        if (background?.alpha > 0) color = compositeColor(background, color);
    }
    return `rgb(${Math.round(color.red)}, ${Math.round(color.green)}, ${Math.round(color.blue)})`;
}

function safeAbsoluteUrl(value, baseUrl) {
    if (!value || value.startsWith('#')) return value;
    try {
        const url = new URL(value, baseUrl);
        if (['http:', 'https:', 'data:'].includes(url.protocol)) return url.href;
    } catch (_error) {
        return null;
    }
    return null;
}

function copyRuntimeState(source, clone) {
    if (source instanceof source.ownerDocument.defaultView.HTMLInputElement) {
        clone.setAttribute('value', source.value);
        if (source.checked) clone.setAttribute('checked', '');
        else clone.removeAttribute('checked');
    } else if (source instanceof source.ownerDocument.defaultView.HTMLTextAreaElement) {
        clone.textContent = source.value;
    } else if (source instanceof source.ownerDocument.defaultView.HTMLOptionElement) {
        if (source.selected) clone.setAttribute('selected', '');
        else clone.removeAttribute('selected');
    } else if (source instanceof source.ownerDocument.defaultView.HTMLImageElement && source.currentSrc) {
        clone.setAttribute('src', source.currentSrc);
        clone.removeAttribute('srcset');
        clone.removeAttribute('sizes');
    }
}

function serializeComputedStyle(computed, includeAnimation = false) {
    const declarations = [];
    for (const property of CAPTURED_STYLE_PROPERTIES) {
        const value = computed.getPropertyValue(property);
        if (value) declarations.push(`${property}:${value}`);
    }
    if (includeAnimation) {
        for (const property of CAPTURED_ANIMATION_STYLE_PROPERTIES) {
            const value = computed.getPropertyValue(property);
            if (value) declarations.push(`${property}:${value}`);
        }
    }
    for (let index = 0; index < computed.length; index++) {
        const property = computed[index];
        if (property.startsWith('--')) declarations.push(`${property}:${computed.getPropertyValue(property)}`);
    }
    return declarations.join(';');
}

function copyComputedStyle(clone, computed, includeAnimation) {
    clone.setAttribute('style', serializeComputedStyle(computed, includeAnimation));
}

function animationNames(value) {
    return String(value ?? '')
        .split(',')
        .map(name => name.trim().replace(/^['"]|['"]$/g, ''))
        .filter(name => name && name !== 'none');
}

function capturePseudoStyles(source, clone, windowRef, index) {
    if (windowRef.navigator?.userAgent?.includes('jsdom')) return [];
    const rules = [];
    for (const pseudo of ['::before', '::after']) {
        const computed = windowRef.getComputedStyle(source, pseudo);
        const content = computed.getPropertyValue('content');
        if (!content || content === 'none' || content === 'normal') continue;
        clone.setAttribute('data-libernote-snapshot-node', String(index));
        rules.push(`[data-libernote-snapshot-node="${index}"]${pseudo}{${serializeComputedStyle(computed)}}`);
    }
    return rules;
}

function cssPropertyName(property) {
    if (property.startsWith('--')) return property;
    return property.replace(/[A-Z]/g, character => `-${character.toLowerCase()}`);
}

function serializeAnimationFrame(frame) {
    const declarations = [];
    for (const [property, value] of Object.entries(frame)) {
        if (['offset', 'computedOffset', 'easing', 'composite'].includes(property)) continue;
        if (value !== undefined && value !== null) declarations.push(`${cssPropertyName(property)}:${value}`);
    }
    if (frame.easing && frame.easing !== 'linear') {
        declarations.push(`animation-timing-function:${frame.easing}`);
    }
    const offset = Number.isFinite(frame.computedOffset) ? frame.computedOffset : frame.offset;
    return `${Math.max(0, Math.min(1, Number(offset) || 0)) * 100}%{${declarations.join(';')}}`;
}

function milliseconds(value) {
    const number = Number(value);
    return `${Number.isFinite(number) ? number : 0}ms`;
}

function captureAnimationStyles(source, clone, nodeIndex) {
    if (typeof source.getAnimations !== 'function') return [];
    const animations = source.getAnimations().filter(animation => animation.effect?.target === source);
    const records = [];
    const keyframeRules = [];
    for (let animationIndex = 0; animationIndex < animations.length; animationIndex++) {
        const animation = animations[animationIndex];
        if (typeof animation.effect?.getKeyframes !== 'function' || typeof animation.effect?.getTiming !== 'function') continue;
        const frames = animation.effect.getKeyframes();
        if (frames.length === 0) continue;
        const timing = animation.effect.getTiming();
        const name = `libernote-snapshot-${nodeIndex}-${animationIndex}`;
        keyframeRules.push(`@keyframes ${name}{${frames.map(serializeAnimationFrame).join('')}}`);
        const pseudoElement = ['::before', '::after'].includes(animation.effect.pseudoElement)
            ? animation.effect.pseudoElement
            : '';
        records.push({name, timing, playState: animation.playState, pseudoElement});
    }
    if (records.length === 0) return [];
    clone.setAttribute('data-libernote-animation-node', String(nodeIndex));
    const recordsByTarget = new Map();
    for (const record of records) {
        const targetRecords = recordsByTarget.get(record.pseudoElement) ?? [];
        targetRecords.push(record);
        recordsByTarget.set(record.pseudoElement, targetRecords);
    }
    const animationRules = Array.from(recordsByTarget, ([pseudoElement, targetRecords]) => {
        const values = property => targetRecords.map(record => property(record)).join(',');
        const declarations = [
            `animation-name:${values(record => record.name)}`,
            `animation-duration:${values(record => milliseconds(record.timing.duration))}`,
            `animation-delay:${values(record => milliseconds(record.timing.delay))}`,
            `animation-iteration-count:${values(record => record.timing.iterations === Infinity ? 'infinite' : record.timing.iterations)}`,
            `animation-direction:${values(record => record.timing.direction ?? 'normal')}`,
            `animation-fill-mode:${values(record => record.timing.fill === 'auto' ? 'none' : record.timing.fill ?? 'none')}`,
            `animation-timing-function:${values(record => record.timing.easing ?? 'linear')}`,
            `animation-play-state:${values(record => record.playState === 'paused' ? 'paused' : 'running')}`,
        ];
        return `[data-libernote-animation-node="${nodeIndex}"]${pseudoElement}{${declarations.join(';')}}`;
    });
    return [
        ...keyframeRules,
        ...animationRules,
    ];
}

function readableRules(container) {
    try {
        return Array.from(container.cssRules ?? []);
    } catch (_error) {
        return [];
    }
}

function documentStyleSheets(documentRef) {
    return Array.from(new Set([
        ...Array.from(documentRef.styleSheets ?? []),
        ...Array.from(documentRef.adoptedStyleSheets ?? []),
    ]));
}

function isKeyframesRule(rule) {
    return rule.type === 7 || Boolean(rule.name && /^@(?:-webkit-)?keyframes\b/i.test(rule.cssText));
}

function collectKeyframes(rules, keyframes) {
    for (const rule of rules) {
        if (isKeyframesRule(rule) && rule.name) {
            keyframes.set(rule.name, rule.cssText);
            continue;
        }
        const nestedRules = readableRules(rule);
        if (nestedRules.length > 0) collectKeyframes(nestedRules, keyframes);
    }
}

function animationDeclarationNames(style) {
    const names = [];
    for (let index = 0; index < style.length; index++) {
        if (style[index].startsWith('animation')) names.push(style[index]);
    }
    return names;
}

function serializeInteractionStyleRule(rule) {
    const declarations = [];
    for (let index = 0; index < rule.style.length; index++) {
        const property = rule.style[index];
        const value = rule.style.getPropertyValue(property);
        if (value) declarations.push(`${property}:${value}!important`);
    }
    return `${rule.selectorText}{${declarations.join(';')}}`;
}

function selectorTargetsSubtree(selectorText, root) {
    for (const selector of selectorText.split(',')) {
        const neutralSelector = selector
            .replace(INTERACTION_PSEUDO_GLOBAL_PATTERN, '')
            .replace(/::(before|after)\b/g, '');
        try {
            const targets = root.ownerDocument.querySelectorAll(neutralSelector);
            if (Array.from(targets).some(target => target === root || root.contains(target))) return true;
        } catch (_error) {
            // Selectors with complex state expressions are ignored instead of broadening the snapshot CSS.
        }
    }
    return false;
}

function collectInteractionRules(rules, root, referencedKeyframes) {
    const captured = [];
    for (const rule of rules) {
        if (rule.selectorText && rule.style) {
            const animationProperties = animationDeclarationNames(rule.style);
            if (
                rule.style.length > 0
                && INTERACTION_PSEUDO_PATTERN.test(rule.selectorText)
                && selectorTargetsSubtree(rule.selectorText, root)
            ) {
                captured.push(serializeInteractionStyleRule(rule));
                if (animationProperties.length > 0) {
                    for (const name of String(rule.style.animationName ?? '').split(',')) {
                        const normalizedName = name.trim().replace(/^['"]|['"]$/g, '');
                        if (normalizedName && normalizedName !== 'none') referencedKeyframes.add(normalizedName);
                    }
                }
            }
            continue;
        }
        if (isKeyframesRule(rule)) continue;
        const nestedRules = readableRules(rule);
        if (nestedRules.length === 0) continue;
        const nestedCss = collectInteractionRules(nestedRules, root, referencedKeyframes);
        if (!nestedCss) continue;
        const openingBrace = rule.cssText.indexOf('{');
        captured.push(openingBrace >= 0 ? `${rule.cssText.slice(0, openingBrace + 1)}${nestedCss}}` : nestedCss);
    }
    return captured.join('');
}

function captureInteractionAnimationCss(root, activeAnimationNames = new Set()) {
    const styleSheets = documentStyleSheets(root.ownerDocument);
    const keyframes = new Map();
    for (const styleSheet of styleSheets) collectKeyframes(readableRules(styleSheet), keyframes);
    const referencedKeyframes = new Set(activeAnimationNames);
    const interactionRules = styleSheets
        .map(styleSheet => collectInteractionRules(readableRules(styleSheet), root, referencedKeyframes))
        .join('');
    for (const name of keyframes.keys()) {
        const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp(`(^|[^a-zA-Z0-9_-])${escapedName}([^a-zA-Z0-9_-]|$)`).test(interactionRules)) {
            referencedKeyframes.add(name);
        }
    }
    const keyframeRules = Array.from(referencedKeyframes)
        .map(name => keyframes.get(name) ?? '')
        .join('');
    return `${keyframeRules}${interactionRules}`.slice(0, MAX_INTERACTION_CSS_LENGTH);
}

function sanitizeClone(clone, baseUrl) {
    for (const blocked of Array.from(clone.querySelectorAll(BLOCKED_ELEMENTS))) blocked.remove();
    for (const marker of Array.from(clone.querySelectorAll(SNAPSHOT_EXCLUDED_ELEMENTS))) marker.remove();
    const elements = [clone, ...clone.querySelectorAll('*')];
    for (const element of elements) {
        for (const attribute of Array.from(element.attributes)) {
            const name = attribute.name.toLowerCase();
            if (name.startsWith('on') || ['srcdoc', 'nonce', 'integrity'].includes(name)) {
                element.removeAttribute(attribute.name);
            }
        }
        for (const name of URL_ATTRIBUTES) {
            if (!element.hasAttribute(name)) continue;
            const safeUrl = safeAbsoluteUrl(element.getAttribute(name), baseUrl);
            if (safeUrl) element.setAttribute(name, safeUrl);
            else element.removeAttribute(name);
        }
        if (element.hasAttribute('srcset')) {
            const srcset = element.getAttribute('srcset')
                .split(',')
                .map(candidate => {
                    const [url, descriptor] = candidate.trim().split(/\s+/, 2);
                    const safeUrl = safeAbsoluteUrl(url, baseUrl);
                    return safeUrl ? `${safeUrl}${descriptor ? ` ${descriptor}` : ''}` : null;
                })
                .filter(Boolean)
                .join(', ');
            if (srcset) element.setAttribute('srcset', srcset);
            else element.removeAttribute('srcset');
        }
        if (element.tagName === 'A') element.removeAttribute('target');
    }
}

function captureDomSnapshot(element, {maxNodes = MAX_SNAPSHOT_NODES} = {}) {
    if (!element || element.nodeType !== 1) throw new TypeError('只能保存 DOM 元素快照');
    const descendants = element.querySelectorAll('*');
    if (descendants.length + 1 > maxNodes) return null;
    if (element.matches(`${BLOCKED_ELEMENTS},${UNSUPPORTED_ELEMENTS}`) || element.querySelector(UNSUPPORTED_ELEMENTS)) return null;
    if ([element, ...descendants].some(node => node.shadowRoot)) return null;
    const documentRef = element.ownerDocument;
    const windowRef = documentRef.defaultView;
    const clone = element.cloneNode(true);
    const sources = [element, ...descendants];
    if (sources.some(node => node.scrollTop !== 0 || node.scrollLeft !== 0)) return null;
    const clones = [clone, ...clone.querySelectorAll('*')];
    const pseudoRules = [];
    const animationRules = [];
    const activeAnimationNames = new Set();
    for (let index = 0; index < sources.length; index++) {
        copyRuntimeState(sources[index], clones[index]);
        const computed = windowRef.getComputedStyle(sources[index]);
        const computedAnimationNames = animationNames(computed.getPropertyValue('animation-name'));
        const capturedAnimationRules = captureAnimationStyles(sources[index], clones[index], index);
        const requiresComputedAnimationFallback = computedAnimationNames.length > 0 && capturedAnimationRules.length === 0;
        copyComputedStyle(clones[index], computed, requiresComputedAnimationFallback);
        if (requiresComputedAnimationFallback) {
            for (const name of computedAnimationNames) activeAnimationNames.add(name);
        }
        pseudoRules.push(...capturePseudoStyles(sources[index], clones[index], windowRef, index));
        animationRules.push(...capturedAnimationRules);
    }
    const baseUrl = documentRef.location?.href ?? windowRef.location?.href ?? '';
    const interactionCss = captureInteractionAnimationCss(element, activeAnimationNames);
    const contextBackgroundColor = captureContextBackgroundColor(element, windowRef);
    sanitizeClone(clone, baseUrl);
    const html = clone.outerHTML;
    if (html.length > MAX_SNAPSHOT_HTML_LENGTH) return null;
    const rect = element.getBoundingClientRect();
    return {
        version: SNAPSHOT_VERSION,
        baseUrl,
        width: normalizeSnapshotDimension(rect.width || element.scrollWidth || 1),
        height: normalizeSnapshotDimension(rect.height || element.scrollHeight || 1),
        contextBackgroundColor,
        html,
        pseudoCss: pseudoRules.join(''),
        animationCss: animationRules.join(''),
        interactionCss,
    };
}

function captureDomSnapshotWhenIdle(element, options) {
    const windowRef = element?.ownerDocument?.defaultView;
    return new Promise((resolve, reject) => {
        const capture = () => {
            const excludedStyleSheets = Array.from(
                element?.ownerDocument?.querySelectorAll('style[data-libernote-snapshot-exclude]') ?? []
            )
                .map(style => style.sheet)
                .filter(Boolean)
                .map(sheet => ({sheet, disabled: sheet.disabled}));
            try {
                for (const {sheet} of excludedStyleSheets) sheet.disabled = true;
                resolve(captureDomSnapshot(element, options));
            } catch (error) {
                reject(error);
            } finally {
                for (const {sheet, disabled} of excludedStyleSheets) sheet.disabled = disabled;
            }
        };
        if (typeof windowRef?.requestIdleCallback === 'function') {
            windowRef.requestIdleCallback(capture, {timeout: 250});
        } else if (typeof windowRef?.setTimeout === 'function') {
            windowRef.setTimeout(capture, 0);
        } else {
            setTimeout(capture, 0);
        }
    });
}

function escapeHtmlAttribute(value) {
    return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function isValidDomSnapshot(snapshot) {
    return Boolean(
        snapshot
        && snapshot.version === SNAPSHOT_VERSION
        && typeof snapshot.html === 'string'
        && snapshot.html.length > 0
        && Number.isFinite(snapshot.width)
        && Number.isFinite(snapshot.height)
    );
}

function createSnapshotDocument(snapshot) {
    if (!isValidDomSnapshot(snapshot)) return null;
    const width = normalizeSnapshotDimension(snapshot.width);
    const height = normalizeSnapshotDimension(snapshot.height);
    const pseudoCss = String(snapshot.pseudoCss ?? '').replace(/<\//g, '<\\/');
    const animationCss = String(snapshot.animationCss ?? '').replace(/<\//g, '<\\/');
    const interactionCss = String(snapshot.interactionCss ?? '').replace(/<\//g, '<\\/');
    const contextBackgroundColor = /^rgb\(\d{1,3}, \d{1,3}, \d{1,3}\)$/.test(snapshot.contextBackgroundColor ?? '')
        ? snapshot.contextBackgroundColor
        : 'transparent';
    return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:"><base href="${escapeHtmlAttribute(snapshot.baseUrl ?? '')}"><style>html,body{margin:0;padding:0;width:${width}px;min-height:${height}px;overflow:hidden;background:${contextBackgroundColor}}*,*::before,*::after{caret-color:transparent!important}${pseudoCss}${animationCss}${interactionCss}</style></head><body>${snapshot.html}</body></html>`;
}

export {
    captureDomSnapshot,
    captureDomSnapshotWhenIdle,
    createSnapshotDocument,
    isValidDomSnapshot,
    normalizeSnapshotDimension,
};
