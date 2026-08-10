import {describe, expect, it} from 'vitest';
import {
    NOTE_NAVIGATION_KEY,
    NOTE_NAVIGATION_TTL,
    consumeNoteNavigation,
    queueNoteNavigation,
} from '../src/domain/noteNavigation';

function memoryStorage(initial = {}) {
    const values = {...initial};
    return {
        values,
        get(key, callback) {
            callback({[key]:values[key]});
        },
        set(patch, callback) {
            Object.assign(values, patch);
            callback();
        },
    };
}

describe('note navigation queue', () => {
    it('queues and consumes the target note for the matching page', async () => {
        const storageArea = memoryStorage();
        const note = {noteid:'note-1', hostname:'example.com', pathname:'/guide'};

        await expect(queueNoteNavigation(note, {storageArea, now:1000})).resolves.toBe(true);
        await expect(consumeNoteNavigation({hostname:'example.com', pathname:'/guide'}, {
            storageArea,
            now:1100,
        })).resolves.toMatchObject(note);
        expect(storageArea.values[NOTE_NAVIGATION_KEY]).toEqual([]);
    });

    it('keeps navigation requests for other pages in the queue', async () => {
        const storageArea = memoryStorage();
        await queueNoteNavigation({noteid:'guide', hostname:'example.com', pathname:'/guide'}, {storageArea, now:1000});
        await queueNoteNavigation({noteid:'api', hostname:'example.com', pathname:'/api'}, {storageArea, now:1001});

        const consumed = await consumeNoteNavigation({hostname:'example.com', pathname:'/guide'}, {
            storageArea,
            now:1100,
        });

        expect(consumed.noteid).toBe('guide');
        expect(storageArea.values[NOTE_NAVIGATION_KEY]).toMatchObject([{noteid:'api'}]);
    });

    it('drops expired requests instead of navigating much later', async () => {
        const storageArea = memoryStorage({
            [NOTE_NAVIGATION_KEY]: [{
                noteid:'expired',
                hostname:'example.com',
                pathname:'/guide',
                createdAt:1000,
            }],
        });

        const consumed = await consumeNoteNavigation({hostname:'example.com', pathname:'/guide'}, {
            storageArea,
            now:1000 + NOTE_NAVIGATION_TTL + 1,
        });

        expect(consumed).toBeNull();
        expect(storageArea.values[NOTE_NAVIGATION_KEY]).toEqual([]);
    });

    it('fails closed when session storage is unavailable', async () => {
        await expect(queueNoteNavigation({
            noteid:'note-1',
            hostname:'example.com',
            pathname:'/guide',
        }, {storageArea:null})).resolves.toBe(false);
        await expect(consumeNoteNavigation({
            hostname:'example.com',
            pathname:'/guide',
        }, {storageArea:null})).resolves.toBeNull();
    });
});
