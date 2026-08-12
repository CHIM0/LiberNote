import {textSimilarity} from './textEvidence';

const IGNORED = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA', 'SELECT', 'OPTION']);
const BLOCK_TAGS = new Set([
    'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DD', 'DIV', 'DL', 'DT', 'FIELDSET', 'FIGCAPTION',
    'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HR', 'LI', 'MAIN',
    'NAV', 'OL', 'P', 'PRE', 'SECTION', 'TABLE', 'TBODY', 'TD', 'TFOOT', 'TH', 'THEAD', 'TR', 'UL',
]);
const PUNCTUATION = new Map([
    ['\u2018', "'"], ['\u2019', "'"], ['\u201a', "'"], ['\u201b', "'"],
    ['\u201c', '"'], ['\u201d', '"'], ['\u201e', '"'], ['\u201f', '"'],
    ['\u2010', '-'], ['\u2011', '-'], ['\u2012', '-'], ['\u2013', '-'], ['\u2014', '-'], ['\u2212', '-'],
]);
const FUZZY_FLOOR = 0.86;
const FUZZY_MARGIN = 0.08;
const normalizeText = value => String(value ?? '').replace(/\s+/g, ' ').trim();

function canonicalCharacter(character) {
    return Array.from(character.normalize('NFKC')).map(value => PUNCTUATION.get(value) ?? value).join('');
}

function canonicalText(value) {
    let result = '';
    let whitespace = true;
    for(const sourceCharacter of String(value ?? '').replace(/[\u200B-\u200D\uFEFF]/g, '')){
        for(const character of canonicalCharacter(sourceCharacter)){
            if(/\s/.test(character)){
                if(!whitespace) result += ' ';
                whitespace = true;
            }else{
                whitespace = false;
                result += character;
            }
        }
    }
    return result.trim();
}

function visibleTextNode(node, documentRef) {
    const element = node.parentElement;
    if(!element || element.closest('[hidden], [aria-hidden="true"], [id^="libernote-"], [class*="libernote-"]')) return false;
    if(element.closest('script, style, noscript, template, textarea, select, option')) return false;
    const view = documentRef.defaultView;
    if(!view?.getComputedStyle) return true;
    for(let current = element; current && current !== documentRef.body; current = current.parentElement){
        const style = view.getComputedStyle(current);
        if(style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
    }
    return true;
}

function textBlock(node, documentRef) {
    let current = node.parentElement;
    while(current && current !== documentRef.body){
        if(BLOCK_TAGS.has(current.tagName)) return current;
        current = current.parentElement;
    }
    return documentRef.body;
}

function appendNode(segment, node) {
    let whitespace = segment.text.length === 0 || segment.text.endsWith(' ');
    for(let offset = 0; offset < node.data.length; offset++){
        const sourceCharacter = node.data[offset];
        if(/[\u200B-\u200D\uFEFF]/.test(sourceCharacter)) continue;
        for(const character of canonicalCharacter(sourceCharacter)){
            if(/\s/.test(character)){
                if(!whitespace){
                    segment.text += ' ';
                    segment.positions.push({node, offset});
                }
                whitespace = true;
            }else{
                whitespace = false;
                segment.text += character;
                segment.positions.push({node, offset});
            }
        }
    }
}

function buildTextIndex(documentRef) {
    const segments = [];
    const walker = documentRef.createTreeWalker(documentRef.body, NodeFilter.SHOW_TEXT);
    let lastBlock = null;
    let segment = null;
    while(walker.nextNode()){
        const node = walker.currentNode;
        if(!node.parentElement || IGNORED.has(node.parentElement.tagName) || !visibleTextNode(node, documentRef)) continue;
        const block = textBlock(node, documentRef);
        if(!segment || block !== lastBlock){
            segment = {block, text:'', positions:[]};
            segments.push(segment);
            lastBlock = block;
        }
        appendNode(segment, node);
    }
    return segments.map(value => {
        if(value.text.endsWith(' ')){
            value.text = value.text.slice(0, -1);
            value.positions.pop();
        }
        return value;
    }).filter(value => value.text);
}

function rangeFor(documentRef, segment, match) {
    const startPosition = segment.positions[match.start];
    const endPosition = segment.positions[match.end - 1];
    if(!startPosition || !endPosition) return null;
    try {
        const range = documentRef.createRange();
        range.setStart(startPosition.node, startPosition.offset);
        range.setEnd(endPosition.node, endPosition.offset + 1);
        return range;
    } catch (_error) {
        return null;
    }
}

function exactMatches(segments, needle) {
    const matches = [];
    for(const segment of segments){
        let from = 0;
        while(true){
            const start = segment.text.indexOf(needle, from);
            if(start < 0) break;
            matches.push({segment, start, end:start + needle.length});
            from = start + 1;
        }
    }
    return matches;
}

function contextMatches(match, before, after) {
    const actualBefore = canonicalText(match.segment.text.slice(Math.max(0, match.start - before.length - 1), match.start));
    const actualAfter = canonicalText(match.segment.text.slice(match.end, match.end + after.length + 1));
    return (!before || actualBefore.endsWith(before)) && (!after || actualAfter.startsWith(after));
}

function candidateSummary(documentRef, match, confidence, matchKind) {
    const range = rangeFor(documentRef, match.segment, match);
    return {
        actualQuote:normalizeText(range?.toString() ?? match.segment.text.slice(match.start, match.end)),
        confidence:Number(confidence.toFixed(3)), matchKind,
        contextBefore:normalizeText(match.segment.text.slice(Math.max(0, match.start - 80), match.start)),
        contextAfter:normalizeText(match.segment.text.slice(match.end, match.end + 80)),
    };
}

function fuzzyMatches(segments, needle) {
    if(needle.length < 12 || /(?:\.\.\.|…)/.test(needle)) return [];
    const seedLength = Math.max(6, Math.min(24, Math.floor(needle.length / 4)));
    const seeds = [];
    for(let offset = 0; offset + seedLength <= needle.length; offset += seedLength){
        seeds.push({text:needle.slice(offset, offset + seedLength), offset});
    }
    const candidates = new Map();
    for(const segment of segments){
        for(const seed of seeds){
            let from = 0;
            while(true){
                const seedAt = segment.text.indexOf(seed.text, from);
                if(seedAt < 0) break;
                const expectedStart = seedAt - seed.offset;
                for(const lengthRatio of [0.9, 1, 1.1]){
                    const length = Math.max(1, Math.round(needle.length * lengthRatio));
                    for(const shift of [-2, 0, 2]){
                        const start = Math.max(0, expectedStart + shift);
                        const end = Math.min(segment.text.length, start + length);
                        if(end <= start) continue;
                        const key = `${segments.indexOf(segment)}:${start}:${end}`;
                        const value = segment.text.slice(start, end);
                        const confidence = textSimilarity(needle, value);
                        if(confidence >= FUZZY_FLOOR && confidence > (candidates.get(key)?.confidence ?? 0)){
                            candidates.set(key, {segment, start, end, confidence});
                        }
                    }
                }
                from = seedAt + 1;
            }
        }
    }
    const ranked = [...candidates.values()].sort((left, right) => right.confidence - left.confidence);
    const distinct = [];
    for(const candidate of ranked){
        const sameLocation = distinct.some(existing => {
            if(existing.segment !== candidate.segment) return false;
            const overlap = Math.max(0, Math.min(existing.end, candidate.end) - Math.max(existing.start, candidate.start));
            const shorter = Math.min(existing.end - existing.start, candidate.end - candidate.start);
            return shorter > 0 && overlap / shorter >= 0.7;
        });
        if(!sameLocation) distinct.push(candidate);
    }
    return distinct;
}

function findQuoteRange(documentRef, {quote, contextBefore = '', contextAfter = ''}) {
    const needle = canonicalText(quote);
    if(!needle) return {status:'missing', reason:'empty-quote'};
    if(/(?:\.\.\.|…)/.test(needle)) return {status:'missing', reason:'text-non-contiguous-quote'};
    const segments = buildTextIndex(documentRef);
    const matches = exactMatches(segments, needle);
    const before = canonicalText(contextBefore);
    const after = canonicalText(contextAfter);
    const hasContext = Boolean(before || after);
    const contextual = hasContext ? matches.filter(match => contextMatches(match, before, after)) : matches;
    if(hasContext && matches.length && !contextual.length){
        return {
            status:'missing', reason:'text-context-mismatch',
            candidates:matches.slice(0, 5).map(match => candidateSummary(documentRef, match, 1, 'context-conflict')),
        };
    }
    const candidates = hasContext ? contextual : matches;
    if(candidates.length > 1){
        return {
            status:'ambiguous', reason:'text-multiple-matches',
            candidates:candidates.slice(0, 5).map(match => candidateSummary(documentRef, match, 1, 'exact')),
        };
    }
    if(candidates.length === 1){
        const match = candidates[0];
        const range = rangeFor(documentRef, match.segment, match);
        if(!range) return {status:'missing', reason:'text-not-found'};
        const matchKind = normalizeText(range.toString()) === normalizeText(quote) ? 'exact' : 'normalized';
        return {status:'mounted', range, actualQuote:normalizeText(range.toString()), matchKind, confidence:1};
    }
    const fuzzy = fuzzyMatches(segments, needle);
    if(fuzzy.length){
        const top = fuzzy[0];
        const runnerUp = fuzzy[1];
        const unique = !runnerUp || top.confidence - runnerUp.confidence >= FUZZY_MARGIN;
        return {
            status:'candidate', reason:unique ? 'fuzzy-text-match' : 'fuzzy-multiple-matches',
            candidates:fuzzy.slice(0, 5).map(match => candidateSummary(documentRef, match, match.confidence, 'fuzzy')),
        };
    }
    return {status:'missing', reason:'text-not-found'};
}

export {buildTextIndex, canonicalText, findQuoteRange, normalizeText};
