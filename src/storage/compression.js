import {gzipSync as fflateGzipSync, gunzipSync as fflateGunzipSync} from 'fflate';

function encodeUtf8(value) {
    if(typeof globalThis.TextEncoder === 'function') return new TextEncoder().encode(value);
    if(typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(value, 'utf8'));
    // Safari 16.4 provides TextEncoder, but retain a standards-compatible
    // fallback for extension test harnesses that do not expose it.
    const encoded = unescape(encodeURIComponent(value));
    return Uint8Array.from(encoded, character => character.charCodeAt(0));
}

function decodeUtf8(bytes) {
    if(typeof globalThis.TextDecoder === 'function') return new TextDecoder().decode(bytes);
    if(typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('utf8');
    let binary = '';
    for(let index = 0; index < bytes.length; index += 0x8000){
        binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
    }
    return decodeURIComponent(escape(binary));
}

function nativeStreamAvailable(Stream) {
    return typeof Stream === 'function'
        && typeof globalThis.Blob === 'function'
        && typeof globalThis.Blob.prototype?.stream === 'function'
        && typeof globalThis.Response === 'function';
}

async function nativeCompress(bytes) {
    if(!nativeStreamAvailable(globalThis.CompressionStream)) return null;
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function nativeDecompress(bytes) {
    if(!nativeStreamAvailable(globalThis.DecompressionStream)) return null;
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function fflateCompress(bytes) {
    // Safari extension pages and service workers do not consistently allow
    // fflate's Blob/Worker async path. Keep the public operation async while
    // using the worker-free primitive for reliable platform compatibility.
    return fflateGzipSync(bytes);
}

async function fflateDecompress(bytes) {
    return fflateGunzipSync(bytes);
}

/**
 * Compress UTF-8 text while keeping the gzip wire format stable. Native
 * streams are preferred, but Safari 16.4 may expose a stream constructor
 * that is absent or throws, so the worker-free fflate implementation is the
 * compatibility path for both cases.
 */
async function gzipText(text) {
    const bytes = encodeUtf8(text);
    try{
        const native = await nativeCompress(bytes);
        if(native) return native;
    }catch(_error){
        // Fall through to fflate when the native implementation is missing,
        // incomplete, or rejects while creating/consuming the stream.
    }
    return fflateCompress(bytes);
}

/** Decompress gzip bytes and decode the resulting UTF-8 text. */
async function gunzipText(bytes) {
    const output = await gunzipBytes(bytes);
    return decodeUtf8(output);
}

/** Compress UTF-8 bytes while preserving gzip output compatibility. */
async function gzipBytes(bytes) {
    const input = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    try{
        const native = await nativeCompress(input);
        if(native) return native;
    }catch(_error){
        // See gzipText: native stream failures must not make stored data
        // unreadable in Safari.
    }
    return fflateCompress(input);
}

/** Decompress gzip bytes, trying native streams before fflate. */
async function gunzipBytes(bytes) {
    const input = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    try{
        const native = await nativeDecompress(input);
        if(native) return native;
    }catch(_error){
        // Fall through to the async compatibility implementation.
    }
    return fflateDecompress(input);
}

export {
    encodeUtf8,
    decodeUtf8,
    gzipText,
    gunzipText,
    gzipBytes,
    gunzipBytes,
};
