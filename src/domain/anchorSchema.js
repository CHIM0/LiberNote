const ELEMENT_ANCHOR_VERSION = 2;
const RANGE_ANCHOR_VERSION = 2;

function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isPageAnchor(page) {
    return page === null || (
        isRecord(page)
        && typeof page.origin === 'string'
        && typeof page.pathname === 'string'
        && typeof page.route === 'string'
    );
}

function isTextContext(context) {
    return context === null || (
        isRecord(context)
        && typeof context.prefix === 'string'
        && typeof context.suffix === 'string'
    );
}

function isSupportedElementAnchor(anchor) {
    return isRecord(anchor)
        && anchor.version === ELEMENT_ANCHOR_VERSION
        && isPageAnchor(anchor.page)
        && typeof anchor.tagName === 'string'
        && (anchor.id === undefined || typeof anchor.id === 'string')
        && isRecord(anchor.attributes)
        && Array.isArray(anchor.classes)
        && anchor.classes.every(value => typeof value === 'string')
        && (anchor.text === undefined || typeof anchor.text === 'string')
        && typeof anchor.cssPath === 'string'
        && isTextContext(anchor.context)
        && Array.isArray(anchor.ancestors)
        && isRecord(anchor.siblings);
}

function isRangeEndpoint(endpoint) {
    return isRecord(endpoint)
        && isSupportedElementAnchor(endpoint.containerAnchor)
        && ['text', 'element'].includes(endpoint.boundaryType)
        && Number.isInteger(endpoint.nodeIndex)
        && (endpoint.nodeText === null || typeof endpoint.nodeText === 'string')
        && Number.isInteger(endpoint.offset)
        && endpoint.offset >= 0;
}

function isSupportedRangeAnchor(anchor) {
    return isRecord(anchor)
        && anchor.version === RANGE_ANCHOR_VERSION
        && isPageAnchor(anchor.page)
        && typeof anchor.text === 'string'
        && isRecord(anchor.quote)
        && typeof anchor.quote.exact === 'string'
        && typeof anchor.quote.prefix === 'string'
        && typeof anchor.quote.suffix === 'string'
        && isRangeEndpoint(anchor.start)
        && isRangeEndpoint(anchor.end);
}

export {
    ELEMENT_ANCHOR_VERSION,
    RANGE_ANCHOR_VERSION,
    isSupportedElementAnchor,
    isSupportedRangeAnchor,
};
