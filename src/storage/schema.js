const SCHEMA_VERSION = 2;
const SCHEMA_KEY = 'ln:schema-version';
const SITES_KEY = 'ln:sites';
const DEFAULT_SET_ID = 'default';
const DEFAULT_SET_NAME = '默认';

const encodePart = value => encodeURIComponent(String(value));
const decodePart = value => decodeURIComponent(value);
const normalizeSiteKey = value => String(value ?? '').trim().toLocaleLowerCase();

const setIndexKey = siteKey => `ln:set-index:${encodePart(normalizeSiteKey(siteKey))}`;
const setKey = ({siteKey, setId}) => `ln:set:${encodePart(normalizeSiteKey(siteKey))}:${encodePart(setId)}`;
const activeSetKey = siteKey => `ln:active-set:${encodePart(normalizeSiteKey(siteKey))}`;
const noteKey = ({siteKey, setId, noteId}) => `ln:note:${encodePart(siteKey)}:${encodePart(setId)}:${encodePart(noteId)}`;
const assetKey = ({siteKey, setId, noteId}) => `ln:asset:${encodePart(siteKey)}:${encodePart(setId)}:${encodePart(noteId)}`;
const pageIndexKey = ({siteKey, setId}, pathname) => `ln:page-index:${encodePart(siteKey)}:${encodePart(setId)}:${encodePart(pathname)}`;

function noteRef(note) {
    return {
        siteKey:normalizeSiteKey(note.siteKey ?? note.hostname),
        setId:String(note.setId ?? DEFAULT_SET_ID),
        noteId:String(note.noteId ?? note.noteid),
    };
}

function parseNoteKey(key) {
    const match = /^ln:note:([^:]+):([^:]+):(.+)$/.exec(key);
    if(!match) return null;
    return {siteKey:decodePart(match[1]), setId:decodePart(match[2]), noteId:decodePart(match[3])};
}

function splitRepresentation(note) {
    const summary = {...note};
    const representation = {};
    if('domSnapshot' in summary){
        representation.domSnapshot = summary.domSnapshot;
        delete summary.domSnapshot;
    }
    if('pic' in summary){
        representation.pic = summary.pic;
        delete summary.pic;
    }
    return {summary, representation};
}

function bytesToBase64(bytes) {
    if(typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
    let binary = '';
    for(let index = 0; index < bytes.length; index += 0x8000){
        binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
    }
    return btoa(binary);
}

function base64ToBytes(value) {
    if(typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(value, 'base64'));
    const binary = atob(value);
    return Uint8Array.from(binary, character => character.charCodeAt(0));
}

async function gzip(text) {
    if(typeof CompressionStream !== 'function' || typeof Blob.prototype.stream !== 'function') return null;
    const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function gunzip(bytes) {
    if(typeof DecompressionStream !== 'function' || typeof Blob.prototype.stream !== 'function') return null;
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(stream).text();
}

async function encodeRepresentation(representation) {
    if(!representation || Object.keys(representation).length === 0) return null;
    const json = JSON.stringify(representation);
    const compressed = await gzip(json);
    return compressed
        ? {version:1, encoding:'gzip-base64', data:bytesToBase64(compressed)}
        : {version:1, encoding:'json', data:representation};
}

async function decodeRepresentation(record) {
    if(!record) return {};
    if(record.encoding === 'json') return record.data ?? {};
    if(record.encoding === 'gzip-base64'){
        const text = await gunzip(base64ToBytes(record.data));
        if(text === null) throw new Error('当前浏览器无法解压笔记预览资源');
        return JSON.parse(text);
    }
    if(typeof record === 'object') return record;
    return {};
}

export {
    SCHEMA_VERSION,
    SCHEMA_KEY,
    SITES_KEY,
    DEFAULT_SET_ID,
    DEFAULT_SET_NAME,
    normalizeSiteKey,
    setIndexKey,
    setKey,
    activeSetKey,
    noteKey,
    assetKey,
    pageIndexKey,
    noteRef,
    parseNoteKey,
    splitRepresentation,
    encodeRepresentation,
    decodeRepresentation,
};
