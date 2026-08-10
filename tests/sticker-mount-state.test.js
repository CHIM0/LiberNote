// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Sticker } from '../src/content/sticker';
import { NotesStorage } from '../src/storage/NotesStorage';

function selectedTextRange() {
    document.body.innerHTML = '<main><p id="target">Selected text</p></main>';
    const node = document.querySelector('#target').firstChild;
    const range = document.createRange();
    range.setStart(node, 0);
    range.setEnd(node, node.data.length);
    return range;
}

afterEach(() => {
    vi.restoreAllMocks();
    document.head.querySelectorAll('[data-libernote-snapshot-exclude]').forEach(node => node.remove());
    document.body.innerHTML = '';
});

describe('Sticker mount-state persistence', () => {
    it('does not restore legacy notes that lack v2 anchors', async () => {
        vi.spyOn(NotesStorage, 'setMountState').mockResolvedValue();
        vi.spyOn(NotesStorage, 'getCurPageNotes').mockResolvedValue([
            {
                type: 'element',
                noteid: 'old-element',
                cssSelector: '#target',
                hostname: window.location.hostname,
                pathname: window.location.pathname,
            },
            {
                type: 'range',
                noteid: 'old-range',
                hostname: window.location.hostname,
                pathname: window.location.pathname,
                startContainer: {cssSelector: '#target', offset: 0},
                startOffset: 0,
                endContainer: {cssSelector: '#target', offset: 0},
                endOffset: 8,
            },
        ]);
        let ready;
        const restored = new Promise(resolve => { ready = resolve; });
        const sticker = new Sticker(() => ready());

        await restored;

        expect(sticker.computeMountSummary()).toMatchObject({
            ready: true,
            total: 2,
            mounted: 0,
            unmounted: 2,
        });
        expect(Array.from(sticker.mountStates.values()).map(item => item.reason))
            .toEqual(['unsupported-anchor', 'unsupported-anchor']);
        sticker.stopLayoutRefresh();
        sticker.anchorService.disconnect();
        sticker.rangeAnchorService.disconnect();
    });

    it('creates a mounted range note before its watcher persists status', () => {
        const calls = [];
        const range = selectedTextRange();
        vi.spyOn(NotesStorage, 'getCurPageNotes').mockResolvedValue([]);
        vi.spyOn(NotesStorage, 'addRangeNote').mockImplementation((_range, _id, _style, _comment, metadata) => {
            calls.push({type: 'create', mountState: metadata.mountState});
            return Promise.resolve();
        });
        vi.spyOn(NotesStorage, 'setMountState').mockImplementation(() => {
            calls.push({type: 'status'});
            return Promise.resolve();
        });
        const rangeAnchorService = {
            watch(_anchor, listener) {
                listener({status: 'mounted', range, confidence: 1, source: 'direct'});
                return () => {};
            },
            refresh() {},
            disconnect() {},
        };
        const sticker = new Sticker(() => {}, {rangeAnchorService});
        vi.spyOn(sticker, 'repaintRange').mockImplementation(() => {});

        sticker.stickRange(range);

        expect(calls).toEqual([
            {type: 'create', mountState: 'mounted'},
            {type: 'status'},
        ]);
        sticker.stopLayoutRefresh();
        sticker.anchorService.disconnect();
    });
});
