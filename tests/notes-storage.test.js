// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { NotesStorage } from '../src/storage/NotesStorage';
import { captureElementAnchor } from '../src/domain/elementAnchor';
import { captureRangeAnchor } from '../src/domain/rangeAnchor';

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

    it('repairs dangling page indexes while returning the remaining notes', async () => {
        items['example.com/article'] = {notelist: ['deleted-note', 'note-1']};
        items['note-1'] = {noteid: 'note-1', type: 'element'};

        await expect(NotesStorage.getCurPageNotes()).resolves.toEqual([
            {noteid: 'note-1', type: 'element'},
        ]);
        expect(items['example.com/article']).toEqual({notelist: ['note-1']});
    });

    it('validates an import before replacing existing data', async () => {
        items.existing = {noteid: 'existing'};

        expect(() => NotesStorage.importData({hostnamelist: 'invalid'})).toThrow('hostnamelist 格式错误');
        await expect(NotesStorage.exportData()).resolves.toEqual({existing: {noteid: 'existing'}});
    });

    it('persists anchors and DOM snapshots independently from screenshot generation', async () => {
        items['note-1'] = {noteid: 'note-1', type: 'element', pic: ''};
        const element = document.createElement('article');
        element.textContent = 'Saved';
        document.body.appendChild(element);
        const anchor = captureElementAnchor(element);
        const domSnapshot = {version: 1, width: 100, height: 50, html: '<article>Saved</article>'};

        await NotesStorage.changeNote('note-1', {anchor, domSnapshot});

        expect(items['note-1']).toMatchObject({anchor, domSnapshot, pic: ''});
    });

    it('stores new element notes without a legacy CSS selector field', async () => {
        const element = document.createElement('article');
        element.textContent = 'Current anchor';
        document.body.appendChild(element);
        const anchor = captureElementAnchor(element);

        await NotesStorage.addElementNote(element, '', 'element-1', 'blue', '', {
            anchor,
            mountState: 'mounted',
        });

        expect(items['element-1']).toMatchObject({type: 'element', anchor, mountState: 'mounted'});
        expect(items['element-1']).not.toHaveProperty('cssSelector');
    });

    it('ignores a late screenshot update after its note was deleted', async () => {
        await expect(NotesStorage.changeNote('deleted-note', {pic: 'late'})).resolves.toBeUndefined();
        expect(items).toEqual({});
    });

    it('returns every indexed note for the aggregation workspace', async () => {
        items.hostnamelist = ['example.com', 'docs.example.com'];
        items['example.com'] = {pathnamelist: ['/article', '/guide']};
        items['docs.example.com'] = {pathnamelist: ['/api']};
        items['example.com/article'] = {notelist: ['note-1']};
        items['example.com/guide'] = {notelist: ['missing-note', 'note-2']};
        items['docs.example.com/api'] = {notelist: ['note-3']};
        items['note-1'] = {noteid: 'note-1', type: 'element'};
        items['note-2'] = {noteid: 'note-2', type: 'range'};
        items['note-3'] = {noteid: 'note-3', type: 'element'};

        await expect(NotesStorage.getAllNotes()).resolves.toEqual([
            items['note-1'],
            items['note-2'],
            items['note-3'],
        ]);
        expect(items['example.com/guide'].notelist).toEqual(['note-2']);
    });

    it('persists aggregation metadata without changing the legacy note identity', async () => {
        items['note-1'] = {
            noteid: 'note-1',
            type: 'element',
            style: 'default',
            comment: 'Original',
        };

        await NotesStorage.changeNote('note-1', {
            title: 'State lifecycle',
            tags: ['React', '状态'],
            favorite: true,
            style: 'blue',
            comment: 'Edited',
        });

        expect(items['note-1']).toMatchObject({
            noteid: 'note-1',
            type: 'element',
            title: 'State lifecycle',
            tags: ['React', '状态'],
            favorite: true,
            style: 'blue',
            comment: 'Edited',
        });
        expect(new Date(items['note-1'].updatedAt).toString()).not.toBe('Invalid Date');
    });

    it('persists rich-text comments as strings without flattening', async () => {
        items['note-1'] = {
            noteid: 'note-1',
            type: 'element',
            comment: 'plain',
        };

        await NotesStorage.changeNote('note-1', {comment: '<p>重点 <strong>内容</strong></p>'});

        expect(items['note-1'].comment).toBe('<p>重点 <strong>内容</strong></p>');
        expect(new Date(items['note-1'].updatedAt).toString()).not.toBe('Invalid Date');
    });

    it('persists mount state without reordering notes through updatedAt', async () => {
        const updatedAt = '2026-08-01T10:00:00.000Z';
        items['note-1'] = {
            noteid: 'note-1',
            type: 'element',
            updatedAt,
        };

        await NotesStorage.setMountState('note-1', 'missing', 'text-not-found');

        expect(items['note-1'].mountState).toBe('missing');
        expect(items['note-1'].mountReason).toBe('text-not-found');
        expect(items['note-1'].mountCheckedAt).toBeDefined();
        expect(items['note-1'].updatedAt).toBe(updatedAt);
    });

    it('stores rangeAnchor and mount metadata on new range notes', async () => {
        const parent = document.createElement('p');
        const textNode = document.createTextNode('Selected');
        parent.appendChild(textNode);
        const range = {
            startContainer: textNode,
            startOffset: 0,
            endContainer: textNode,
            endOffset: 8,
            toString: () => textNode.data,
            setStart() {},
        };
        const rangeAnchor = captureRangeAnchor(range);

        await NotesStorage.addRangeNote(range, 'range-1', 'blue', '', {
            rangeAnchor,
            mountState: 'mounted',
        });

        expect(items['range-1']).toMatchObject({
            type: 'range',
            mountState: 'mounted',
            rangeAnchor,
            text: 'Selected',
        });
        expect(items['range-1']).not.toHaveProperty('startContainer');
        expect(items['range-1']).not.toHaveProperty('startOffset');
        expect(items['range-1']).not.toHaveProperty('endContainer');
        expect(items['range-1']).not.toHaveProperty('endOffset');
    });
});
