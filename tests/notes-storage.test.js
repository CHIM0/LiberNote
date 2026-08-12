// @vitest-environment jsdom
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {NotesStorage} from '../src/storage/NotesStorage';
import {captureElementAnchor} from '../src/domain/elementAnchor';

let items;
let storageListeners;
const siteKey = 'localhost';

function emitChanges(values) {
    const changes = {};
    for(const [key, newValue] of Object.entries(values)) changes[key] = {oldValue:items[key], newValue};
    for(const listener of storageListeners) listener(changes, 'local');
}

beforeEach(() => {
    items = {};
    storageListeners = new Set();
    history.replaceState({}, '', '/article');
    globalThis.chrome = {
        runtime:{lastError:undefined},
        storage:{
            onChanged:{
                addListener(listener){ storageListeners.add(listener); },
                removeListener(listener){ storageListeners.delete(listener); },
            },
            local:{
                QUOTA_BYTES:10 * 1024 * 1024,
                get(key, callback){
                    if(key === null) callback({...items});
                    else callback({[key]:items[key]});
                },
                set(values, callback){
                    emitChanges(values);
                    Object.assign(items, values);
                    callback();
                },
                remove(keys, callback){
                    for(const key of Array.isArray(keys) ? keys : [keys]) delete items[key];
                    callback();
                },
                clear(callback){ items = {}; callback(); },
                getBytesInUse(_keys, callback){ callback(JSON.stringify(items).length); },
            },
        },
    };
});

function seedLegacy(notes = [{noteid:'note-1', type:'element', pathname:'/article', hostname:siteKey}]) {
    items.hostnamelist = [siteKey];
    items[siteKey] = {pathnamelist:['/article']};
    items[`${siteKey}/article`] = {notelist:notes.map(note => note.noteid)};
    for(const note of notes) items[note.noteid] = note;
}

describe('NotesStorage note-set interface', () => {
    it('migrates legacy notes into the permanent default set', async () => {
        seedLegacy();

        await NotesStorage.ensureMigrated();

        const sets = await NotesStorage.listNoteSets(siteKey);
        expect(sets).toHaveLength(1);
        expect(sets[0]).toMatchObject({setId:'default', isDefault:true, name:'默认'});
        await expect(NotesStorage.getCurPageNotes({includeRepresentation:false})).resolves.toEqual([
            expect.objectContaining({noteid:'note-1', setId:'default', siteKey}),
        ]);
        expect(items.hostnamelist).toBeUndefined();
    });

    it('keeps migration idempotent', async () => {
        seedLegacy();
        await NotesStorage.ensureMigrated();
        const once = JSON.stringify(items);

        await NotesStorage.ensureMigrated();

        expect(JSON.stringify(items)).toBe(once);
    });

    it('creates, renames, switches, and synchronizes an empty note set', async () => {
        await NotesStorage.getActiveNoteSet(siteKey);
        const changes = [];
        const unsubscribe = NotesStorage.subscribeActiveNoteSet(siteKey, setId => changes.push(setId));

        const created = await NotesStorage.createNoteSet(siteKey, '研究');
        await NotesStorage.renameNoteSet(siteKey, created.setId, '研究资料');

        expect((await NotesStorage.getActiveNoteSet(siteKey)).setId).toBe(created.setId);
        expect((await NotesStorage.listNoteSets(siteKey)).find(item => item.setId === created.setId).name).toBe('研究资料');
        expect(changes).toContain(created.setId);
        unsubscribe();
    });

    it('enforces unique names and protects the default set', async () => {
        await NotesStorage.getActiveNoteSet(siteKey);
        await NotesStorage.createNoteSet(siteKey, 'Research');

        await expect(NotesStorage.createNoteSet(siteKey, ' research ')).rejects.toThrow('已存在');
        await expect(NotesStorage.createNoteSet(siteKey, '另一个默认集', {setId:'default'})).rejects.toThrow('ID 已存在');
        await expect(NotesStorage.deleteNoteSet(siteKey, 'default', {permanent:true})).rejects.toThrow('不能删除');
    });

    it('allows the same note id in independent sets through a composite reference', async () => {
        const secondary = await NotesStorage.createNoteSet(siteKey, '第二套');
        await NotesStorage.writeImportedNote({noteid:'same-id', type:'range', hostname:siteKey, pathname:'/article', setId:'default', text:'default'});
        await NotesStorage.writeImportedNote({noteid:'same-id', type:'range', hostname:siteKey, pathname:'/article', setId:secondary.setId, text:'secondary'});

        await expect(NotesStorage.getNote({siteKey, setId:'default', noteId:'same-id'})).resolves.toMatchObject({text:'default'});
        await expect(NotesStorage.getNote({siteKey, setId:secondary.setId, noteId:'same-id'})).resolves.toMatchObject({text:'secondary'});
    });

    it('returns active sets by default and all sets on request', async () => {
        await NotesStorage.getActiveNoteSet(siteKey);
        await NotesStorage.writeImportedNote({noteid:'default-note', type:'range', hostname:siteKey, pathname:'/article', setId:'default'});
        const secondary = await NotesStorage.createNoteSet(siteKey, '第二套');
        await NotesStorage.writeImportedNote({noteid:'second-note', type:'range', hostname:siteKey, pathname:'/article', setId:secondary.setId});

        await expect(NotesStorage.getAllNotes()).resolves.toEqual([
            expect.objectContaining({noteid:'second-note', setId:secondary.setId}),
        ]);
        await expect(NotesStorage.getAllNotes({scope:'all'})).resolves.toHaveLength(2);
    });

    it('keeps heavy representations outside note summaries and loads them lazily', async () => {
        const domSnapshot = {version:1, width:100, height:50, html:'<article>Saved</article>'};
        await NotesStorage.writeImportedNote({
            noteid:'asset-note', type:'element', hostname:siteKey, pathname:'/article', setId:'default', domSnapshot, pic:'',
        });

        await expect(NotesStorage.getNote({siteKey, setId:'default', noteId:'asset-note'}, {includeRepresentation:false}))
            .resolves.not.toHaveProperty('domSnapshot');
        await expect(NotesStorage.getNote({siteKey, setId:'default', noteId:'asset-note'}))
            .resolves.toMatchObject({domSnapshot, pic:''});
        expect(Object.keys(items).some(key => key.startsWith('ln:asset:'))).toBe(true);
    });

    it('updates a note through its full reference', async () => {
        await NotesStorage.writeImportedNote({
            noteid:'note-1', type:'element', hostname:siteKey, pathname:'/article', setId:'default', comment:'Original', style:'default',
        });

        await NotesStorage.changeNote({siteKey, setId:'default', noteId:'note-1'}, {comment:'Edited', favorite:true});

        await expect(NotesStorage.getNote({siteKey, setId:'default', noteId:'note-1'})).resolves.toMatchObject({comment:'Edited', favorite:true});
    });

    it('moves a note between sets without colliding with an existing note id', async () => {
        await NotesStorage.writeImportedNote({noteid:'shared', type:'range', hostname:siteKey, pathname:'/article', setId:'default', text:'target'});
        const secondary = await NotesStorage.createNoteSet(siteKey, '来源');
        await NotesStorage.writeImportedNote({noteid:'shared', type:'range', hostname:siteKey, pathname:'/article', setId:secondary.setId, text:'source'});

        const moved = await NotesStorage.moveNote({siteKey, setId:secondary.setId, noteId:'shared'}, 'default');

        expect(moved.noteid).not.toBe('shared');
        expect((await NotesStorage.getNotesForSet(siteKey, 'default')).map(note => note.text).sort()).toEqual(['source', 'target']);
        await expect(NotesStorage.getNote({siteKey, setId:secondary.setId, noteId:'shared'})).resolves.toBeUndefined();
    });

    it('creates new element notes in the active set', async () => {
        const active = await NotesStorage.createNoteSet(siteKey, '页面审阅');
        const element = document.createElement('article');
        element.textContent = 'Current anchor';
        document.body.appendChild(element);
        const anchor = captureElementAnchor(element);

        await NotesStorage.addElementNote(element, '', 'element-1', 'blue', '', {anchor, mountState:'mounted'});

        await expect(NotesStorage.getNote({siteKey, setId:active.setId, noteId:'element-1'})).resolves.toMatchObject({type:'element', anchor, mountState:'mounted'});
    });

    it('requires an explicit disposition before deleting a non-empty set', async () => {
        const secondary = await NotesStorage.createNoteSet(siteKey, '临时');
        await NotesStorage.writeImportedNote({noteid:'note-1', type:'range', hostname:siteKey, pathname:'/article', setId:secondary.setId});

        await expect(NotesStorage.deleteNoteSet(siteKey, secondary.setId)).rejects.toThrow('非空笔记集');
        await NotesStorage.deleteNoteSet(siteKey, secondary.setId, {moveToSetId:'default'});

        await expect(NotesStorage.getNote({siteKey, setId:'default', noteId:'note-1'})).resolves.toBeDefined();
        expect((await NotesStorage.getActiveNoteSet(siteKey)).setId).toBe('default');
    });

    it('moves every note when deleting a set even if the target already uses its note id', async () => {
        await NotesStorage.writeImportedNote({noteid:'shared', type:'range', hostname:siteKey, pathname:'/article', setId:'default', text:'target'});
        const secondary = await NotesStorage.createNoteSet(siteKey, '临时');
        await NotesStorage.writeImportedNote({noteid:'shared', type:'range', hostname:siteKey, pathname:'/article', setId:secondary.setId, text:'source'});

        await NotesStorage.deleteNoteSet(siteKey, secondary.setId, {moveToSetId:'default'});

        const moved = await NotesStorage.getNotesForSet(siteKey, 'default');
        expect(moved).toHaveLength(2);
        expect(moved.map(note => note.text).sort()).toEqual(['source', 'target']);
    });

    it('reports storage usage against the browser quota', async () => {
        await NotesStorage.getActiveNoteSet(siteKey);
        await expect(NotesStorage.getStorageUsage()).resolves.toMatchObject({quotaBytes:10 * 1024 * 1024});
    });

    it('does not recreate a site when a late update references a missing note', async () => {
        await expect(NotesStorage.changeNote('deleted-note', {pic:'late'})).resolves.toBeUndefined();
        expect(await NotesStorage.getSiteList()).toEqual([]);
    });
});
