// @vitest-environment jsdom
import {afterEach, describe, expect, it, vi} from 'vitest';
import {triggerDownload} from '../src/main/download';

afterEach(() => vi.restoreAllMocks());

function handoffGlobals({onClick = () => {}, chrome = {}, navigator, File} = {}) {
    const anchor = {
        href:'', download:'', style:{}, click:vi.fn(onClick), remove:vi.fn(),
    };
    const url = {
        createObjectURL:vi.fn(() => 'blob:libernote'),
        revokeObjectURL:vi.fn(),
    };
    return {
        globals:{
            URL:url,
            File,
            navigator,
            chrome,
            document:{
                createElement:vi.fn(() => anchor),
                body:{appendChild:vi.fn()},
                documentElement:{appendChild:vi.fn()},
            },
        },
        anchor,
        url,
    };
}

function timers() {
    let cleanup;
    return {
        timers:{setTimeout:vi.fn(callback => { cleanup = callback; })},
        runCleanup:() => cleanup?.(),
    };
}

describe('export handoff', () => {
    it('uses Chrome downloads only when enabled and revokes after the handoff', async () => {
        let downloadDetails;
        const chrome = {
            downloads:{download(details, callback){ downloadDetails = details; callback(); }},
            runtime:{lastError:undefined},
        };
        const setup = handoffGlobals({chrome});
        const clock = timers();

        await expect(triggerDownload({blob:new Blob(['backup']), filename:'backup.libernote'}, {
            globals:setup.globals,
            timers:clock.timers,
            capabilities:{downloadsApi:true, isIOS:false},
        })).resolves.toMatchObject({method:'chrome'});
        expect(downloadDetails).toMatchObject({url:'blob:libernote', filename:'backup.libernote'});
        expect(setup.url.revokeObjectURL).not.toHaveBeenCalled();
        clock.runCleanup();
        expect(setup.url.revokeObjectURL).toHaveBeenCalledWith('blob:libernote');
    });

    it('shares a File on iOS when the browser accepts file sharing', async () => {
        const share = vi.fn(() => Promise.resolve());
        const navigator = {canShare:vi.fn(() => true), share};
        class File {}
        const setup = handoffGlobals({navigator, File});
        const clock = timers();

        await expect(triggerDownload({blob:new Blob(['backup']), filename:'backup.libernote'}, {
            globals:setup.globals,
            timers:clock.timers,
            capabilities:{downloadsApi:false, isIOS:true},
        })).resolves.toMatchObject({method:'share'});
        expect(navigator.canShare).toHaveBeenCalledWith({files:[expect.any(File)]});
        expect(share).toHaveBeenCalledWith({files:[expect.any(File)], title:'LiberNote 备份'});
        expect(setup.anchor.click).not.toHaveBeenCalled();
    });

    it('does not require an object URL when iOS sharing succeeds', async () => {
        const navigator = {canShare:vi.fn(() => true), share:vi.fn(() => Promise.resolve())};
        class File {}
        const setup = handoffGlobals({navigator, File});
        setup.url.createObjectURL.mockImplementation(() => { throw new Error('URL unavailable'); });

        await expect(triggerDownload({blob:new Blob(['backup']), filename:'backup.libernote'}, {
            globals:setup.globals,
            timers:timers().timers,
            capabilities:{downloadsApi:false, isIOS:true},
        })).resolves.toMatchObject({method:'share'});
        expect(setup.url.createObjectURL).not.toHaveBeenCalled();
    });

    it('falls back to an anchor when iOS sharing is unsupported', async () => {
        const navigator = {canShare:vi.fn(() => false), share:vi.fn()};
        class File {}
        const setup = handoffGlobals({navigator, File});
        const clock = timers();

        await expect(triggerDownload({blob:new Blob(['backup']), filename:'backup.libernote'}, {
            globals:setup.globals,
            timers:clock.timers,
            capabilities:{downloadsApi:false, isIOS:true},
        })).resolves.toMatchObject({method:'anchor'});
        expect(setup.anchor.click).toHaveBeenCalledOnce();
        expect(navigator.share).not.toHaveBeenCalled();
    });

    it('surfaces a cancelled iOS share instead of reporting success', async () => {
        const error = Object.assign(new Error('cancelled'), {name:'AbortError'});
        const navigator = {canShare:vi.fn(() => true), share:vi.fn(() => Promise.reject(error))};
        class File {}
        const setup = handoffGlobals({navigator, File});
        const clock = timers();

        await expect(triggerDownload({blob:new Blob(['backup']), filename:'backup.libernote'}, {
            globals:setup.globals,
            timers:clock.timers,
            capabilities:{downloadsApi:false, isIOS:true},
        })).rejects.toThrow('分享已取消');
        expect(setup.anchor.click).not.toHaveBeenCalled();
    });
});
