import {afterEach, describe, expect, it, vi} from 'vitest';
import {decodeRepresentation, encodeRepresentation} from '../src/storage/schema';
import {BackupModule} from '../src/storage/BackupModule';

const existingGzipBase64 = 'H4sIAAAAAAAAE6tWSsnPDc5LLCjOyC9RsqpWKkstKs7Mz1OyMtRRyijJzVGyUrIpsHu6fdOT/XOfrp1ho19gp1Sro1SQmQyUUaoFAEkB2OtAAAAA';
const representation = {domSnapshot:{version:1, html:'<p>已保存</p>'}, pic:''};

afterEach(() => vi.unstubAllGlobals());

describe('storage gzip compatibility', () => {
    it('uses the async fallback when native compression streams are unavailable', async () => {
        vi.stubGlobal('CompressionStream', undefined);
        vi.stubGlobal('DecompressionStream', undefined);

        const record = await encodeRepresentation(representation);

        expect(record.encoding).toBe('gzip-base64');
        await expect(decodeRepresentation(record)).resolves.toEqual(representation);
    });

    it('uses the fallback when native stream constructors throw', async () => {
        class ThrowingStream {
            constructor() {
                throw new Error('native stream unavailable');
            }
        }
        vi.stubGlobal('CompressionStream', ThrowingStream);
        vi.stubGlobal('DecompressionStream', ThrowingStream);

        const record = await encodeRepresentation(representation);

        await expect(decodeRepresentation(record)).resolves.toEqual(representation);
    });

    it('round-trips a larger UTF-8 representation through the worker-free fallback', async () => {
        vi.stubGlobal('CompressionStream', undefined);
        vi.stubGlobal('DecompressionStream', undefined);
        const largeRepresentation = {domSnapshot:{version:1, html:'长文本🙂'.repeat(16 * 1024)}};

        const record = await encodeRepresentation(largeRepresentation);

        await expect(decodeRepresentation(record)).resolves.toEqual(largeRepresentation);
    });

    it('decodes an existing standard gzip-base64 representation fixture', async () => {
        vi.stubGlobal('CompressionStream', undefined);
        vi.stubGlobal('DecompressionStream', undefined);

        await expect(decodeRepresentation({version:1, encoding:'gzip-base64', data:existingGzipBase64}))
            .resolves.toEqual(representation);
    });

    it('writes and reads a compressed backup without native streams', async () => {
        vi.stubGlobal('CompressionStream', undefined);
        vi.stubGlobal('DecompressionStream', undefined);
        const envelope = {
            format:'libernote', version:2, exportedAt:'2026-08-18T00:00:00.000Z', appVersion:'test',
            sites:[{siteKey:'example.com', noteSets:[{sourceSetId:'default', name:'默认', sourceWasDefault:true, notes:[], assets:[]}]}],
        };
        const createEnvelope = vi.spyOn(BackupModule, 'createEnvelope').mockResolvedValue(envelope);

        const exported = await BackupModule.createExport();
        const bytes = new Uint8Array(await exported.blob.arrayBuffer());

        expect(bytes[0]).toBe(0x1f);
        expect(bytes[1]).toBe(0x8b);
        await expect(BackupModule.inspect(new Blob([bytes]))).resolves.toMatchObject({envelope});
        createEnvelope.mockRestore();
    });
});
