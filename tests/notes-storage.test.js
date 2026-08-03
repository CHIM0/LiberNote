import { beforeEach, describe, expect, it } from 'vitest';
import { NotesStorage } from '../src/storage/NotesStorage';

let items;

beforeEach(() => {
    items = {};
    globalThis.window = {
        location: {
            hostname: 'example.com',
            pathname: '/article',
            href: 'https://example.com/article',
        },
    };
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

describe('NotesStorage interface', () => {
    it('hides missing legacy indexes behind empty lists', async () => {
        await expect(NotesStorage.getSiteList()).resolves.toEqual([]);
        await expect(NotesStorage.getPageList()).resolves.toEqual([]);
        await expect(NotesStorage.getNoteList()).resolves.toEqual([]);
    });

    it('reads page notes through the existing public interface', async () => {
        items['example.com/article'] = {notelist: ['note-1']};
        items['note-1'] = {noteid: 'note-1', type: 'element'};

        await expect(NotesStorage.getCurPageNotes()).resolves.toEqual([
            {noteid: 'note-1', type: 'element'},
        ]);
    });

    it('validates an import before replacing existing data', async () => {
        items.existing = {noteid: 'existing'};

        expect(() => NotesStorage.importData({hostnamelist: 'invalid'})).toThrow('hostnamelist 格式错误');
        await expect(NotesStorage.exportData()).resolves.toEqual({existing: {noteid: 'existing'}});
    });
});
