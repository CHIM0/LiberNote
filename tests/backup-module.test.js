// @vitest-environment jsdom
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {BackupModule} from '../src/storage/BackupModule';
import {NotesStorage} from '../src/storage/NotesStorage';

let items;

beforeEach(() => {
    items = {};
    globalThis.chrome = {
        runtime:{lastError:undefined, getManifest:() => ({version:'2.0.0'})},
        storage:{
            local:{
                QUOTA_BYTES:10 * 1024 * 1024,
                get(key, callback){
                    if(key === null) callback({...items});
                    else callback({[key]:items[key]});
                },
                set(values, callback){ Object.assign(items, values); callback(); },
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

async function seedTwoSets() {
    await NotesStorage.getActiveNoteSet('example.com');
    await NotesStorage.writeImportedNote({
        noteid:'default-note', type:'range', hostname:'example.com', pathname:'/guide', setId:'default', updatedAt:'2026-08-01T00:00:00.000Z',
    });
    const research = await NotesStorage.createNoteSet('example.com', '研究', {activate:false});
    await NotesStorage.writeImportedNote({
        noteid:'research-note', type:'element', hostname:'example.com', pathname:'/guide', setId:research.setId,
        updatedAt:'2026-08-02T00:00:00.000Z', domSnapshot:{version:1, width:10, height:10, html:'<b>R</b>'},
    });
    return research;
}

describe('BackupModule', () => {
    it('exports only selected sites and note sets without internal indexes', async () => {
        const research = await seedTwoSets();

        const envelope = await BackupModule.createEnvelope({setRefs:[{siteKey:'example.com', setId:research.setId}]});

        expect(envelope).toMatchObject({format:'libernote', version:2, appVersion:'2.0.0'});
        expect(envelope.sites).toHaveLength(1);
        expect(envelope.sites[0].noteSets).toHaveLength(1);
        expect(envelope.sites[0].noteSets[0]).toMatchObject({name:'研究', notes:[expect.objectContaining({noteid:'research-note'})]});
        expect(envelope.sites[0].noteSets[0].assets).toEqual([
            expect.objectContaining({noteId:'research-note', domSnapshot:expect.any(Object)}),
        ]);
        expect(JSON.stringify(envelope)).not.toContain('ln:page-index');
    });

    it('builds merge mappings for matching sets and new mappings otherwise', async () => {
        await NotesStorage.getActiveNoteSet('example.com');
        await NotesStorage.createNoteSet('example.com', '研究', {activate:false});
        const envelope = {
            format:'libernote', version:2, exportedAt:'2026-08-01T00:00:00.000Z', appVersion:'2',
            sites:[{siteKey:'example.com', noteSets:[
                {sourceSetId:'default', name:'默认备份', sourceWasDefault:true, notes:[], assets:[]},
                {sourceSetId:'research', name:'研究', sourceWasDefault:false, notes:[], assets:[]},
                {sourceSetId:'other', name:'外部资料', sourceWasDefault:false, notes:[], assets:[]},
            ]}],
        };

        const plan = await BackupModule.prepareImport(await BackupModule.inspect(envelope));

        expect(plan.mappings.map(item => [item.sourceSetId, item.mode, item.targetSetId])).toEqual([
            ['default','merge','default'],
            ['research','merge',expect.any(String)],
            ['other','new',null],
        ]);
    });

    it('merges by note id and keeps the newer local version', async () => {
        await NotesStorage.getActiveNoteSet('example.com');
        await NotesStorage.writeImportedNote({
            noteid:'same', type:'range', hostname:'example.com', pathname:'/guide', setId:'default',
            comment:'local', updatedAt:'2026-08-10T00:00:00.000Z',
        });
        const envelope = {
            format:'libernote', version:2, exportedAt:'2026-08-11T00:00:00.000Z', appVersion:'2',
            sites:[{siteKey:'example.com', noteSets:[{
                sourceSetId:'default', name:'默认笔记集', sourceWasDefault:true, assets:[], notes:[
                    {noteid:'same', type:'range', pathname:'/guide', comment:'older import', updatedAt:'2026-08-01T00:00:00.000Z'},
                    {noteid:'new', type:'range', pathname:'/guide', comment:'new import', updatedAt:'2026-08-11T00:00:00.000Z'},
                ],
            }]}],
        };
        const plan = await BackupModule.prepareImport(await BackupModule.inspect(envelope));

        const result = await BackupModule.applyImport(plan);

        expect(result).toMatchObject({added:1, skipped:1});
        await expect(NotesStorage.getNote({siteKey:'example.com', setId:'default', noteId:'same'})).resolves.toMatchObject({comment:'local'});
    });

    it('can replace one target set without changing sibling sets', async () => {
        const research = await seedTwoSets();
        const envelope = {
            format:'libernote', version:2, exportedAt:'2026-08-11T00:00:00.000Z', appVersion:'2',
            sites:[{siteKey:'example.com', noteSets:[{
                sourceSetId:'source', name:'来源', sourceWasDefault:false, assets:[], notes:[
                    {noteid:'replacement', type:'range', pathname:'/guide', updatedAt:'2026-08-11T00:00:00.000Z'},
                ],
            }]}],
        };
        const plan = await BackupModule.prepareImport(await BackupModule.inspect(envelope));
        plan.mappings[0] = {...plan.mappings[0], mode:'replace', targetSetId:research.setId, newName:null};

        await BackupModule.applyImport(plan);

        await expect(NotesStorage.getNotesForSet('example.com', research.setId)).resolves.toEqual([
            expect.objectContaining({noteid:'replacement'}),
        ]);
        await expect(NotesStorage.getNotesForSet('example.com', 'default')).resolves.toEqual([
            expect.objectContaining({noteid:'default-note'}),
        ]);
    });

    it('normalizes legacy backups into a virtual default note set', async () => {
        const legacy = {
            hostnamelist:['legacy.example'],
            'legacy.example':{pathnamelist:[]},
        };

        const inspection = await BackupModule.inspect(legacy);

        expect(inspection).toMatchObject({
            sites:[{siteKey:'legacy.example', noteSets:[{sourceSetId:'default', sourceWasDefault:true}]}],
            warnings:[expect.stringContaining('旧版备份')],
        });
    });

    it('suffixes a conflicting name when the user imports it as a new set', async () => {
        await NotesStorage.getActiveNoteSet('example.com');
        await NotesStorage.createNoteSet('example.com', '研究', {activate:false});
        const envelope = {
            format:'libernote', version:2, exportedAt:'2026-08-11T00:00:00.000Z', appVersion:'2',
            sites:[{siteKey:'example.com', noteSets:[{sourceSetId:'source', name:'研究', sourceWasDefault:false, notes:[], assets:[]}]}],
        };
        const plan = await BackupModule.prepareImport(await BackupModule.inspect(envelope));
        plan.mappings[0] = {...plan.mappings[0], mode:'new', targetSetId:null, newName:'研究'};

        const result = await BackupModule.applyImport(plan);

        expect(result.createdSets[0].name).toBe('研究（导入 2）');
    });

    it('rolls back every affected key when a batch write fails', async () => {
        await NotesStorage.getActiveNoteSet('example.com');
        const before = JSON.parse(JSON.stringify(items));
        const envelope = {
            format:'libernote', version:2, exportedAt:'2026-08-11T00:00:00.000Z', appVersion:'2',
            sites:[{siteKey:'example.com', noteSets:[{sourceSetId:'source', name:'导入', sourceWasDefault:false, assets:[], notes:[
                {noteid:'one', type:'range', pathname:'/guide'},
                {noteid:'two', type:'range', pathname:'/guide'},
            ]}]}],
        };
        const plan = await BackupModule.prepareImport(await BackupModule.inspect(envelope));
        const originalWrite = NotesStorage.writeImportedNote;
        let calls = 0;
        vi.spyOn(NotesStorage, 'writeImportedNote').mockImplementation(note => {
            calls += 1;
            if(calls === 2) throw new Error('simulated quota failure');
            return originalWrite.call(NotesStorage, note);
        });

        await expect(BackupModule.applyImport(plan)).rejects.toThrow('simulated quota failure');

        expect(items).toEqual(before);
        vi.restoreAllMocks();
    });
});
