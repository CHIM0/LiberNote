// @vitest-environment jsdom
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

let items;

function installStorage(quota = 10 * 1024 * 1024) {
    items = {};
    globalThis.chrome = {
        runtime:{lastError:undefined},
        storage:{
            local:{
                QUOTA_BYTES:quota,
                get(_key, callback){ callback({...items}); },
                set(values, callback){ Object.assign(items, values); callback?.(); },
                remove(keys, callback){ for(const key of Array.isArray(keys) ? keys : [keys]) delete items[key]; callback?.(); },
                clear(callback){ items = {}; callback?.(); },
                getBytesInUse(_keys, callback){ callback(JSON.stringify(items).length); },
            },
        },
    };
}

async function loadStorageModule(isSafari) {
    vi.resetModules();
    vi.doMock('../src/platform/capabilities', () => ({isSafari}));
    return import('../src/storage/NotesStorage');
}

afterEach(() => {
    vi.doUnmock('../src/platform/capabilities');
    delete globalThis.chrome;
});

describe('TST-2 storage usage capability contract', () => {
    beforeEach(() => installStorage());

    it('reports unlimited Safari usage with null quota and ratio', async() => {
        const {NotesStorage} = await loadStorageModule(true);

        await expect(NotesStorage.getStorageUsage()).resolves.toEqual({
            usedBytes:2,
            quotaBytes:null,
            unlimited:true,
            ratio:null,
        });
    });

    it('keeps the Chrome quota and ratio calculation unchanged', async() => {
        const {NotesStorage} = await loadStorageModule(false);

        await expect(NotesStorage.getStorageUsage()).resolves.toEqual({
            usedBytes:2,
            quotaBytes:10 * 1024 * 1024,
            unlimited:false,
            ratio:2 / (10 * 1024 * 1024),
        });
    });

    it('rejects malformed gzip backup bytes instead of treating them as JSON', async() => {
        vi.resetModules();
        vi.doMock('../src/platform/capabilities', () => ({isSafari:false}));
        const {BackupModule} = await import('../src/storage/BackupModule');
        const malformed = {
            arrayBuffer:async() => Uint8Array.from([0x1f, 0x8b, 0x00, 0x01]),
        };

        await expect(BackupModule.inspect(malformed)).rejects.toThrow('无法解压');
    });
});
