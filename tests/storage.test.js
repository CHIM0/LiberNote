import {beforeEach, describe, expect, it} from 'vitest';
import {get, getAll, remove, replaceAll, set} from '../src/chrome/storage';

let items;

beforeEach(() => {
    items = {};
    globalThis.chrome = {
        storage: {
            local: {
                get(key, callback) {
                    if (key === null) {
                        callback({...items});
                        return;
                    }
                    callback({[key]: items[key]});
                },
                set(values, callback) {
                    Object.assign(items, values);
                    callback();
                },
                remove(key, callback) {
                    delete items[key];
                    callback();
                },
                clear(callback) {
                    items = {};
                    callback();
                },
            },
        },
    };
});

describe('chrome storage adapter', () => {
    it('sets, reads, and removes a value', async () => {
        await set('note-1', {text: 'hello'});
        expect(await get('note-1')).toEqual({text: 'hello'});

        await remove('note-1');
        expect(await get('note-1')).toBeUndefined();
    });

    it('replaces the complete storage during import', async () => {
        await set('old-note', {text: 'old'});
        await replaceAll({hostnamelist: ['example.com']});

        expect(await getAll()).toEqual({hostnamelist: ['example.com']});
    });
});
