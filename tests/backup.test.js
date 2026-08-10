import {describe, expect, it} from 'vitest';
import {validateBackup} from '../src/utils/backup';

const elementAnchor = {
    version: 2,
    page: {origin: 'https://example.com', pathname: '/guide', route: '/guide'},
    tagName: 'p',
    attributes: {},
    classes: [],
    text: 'LiberNote',
    cssPath: '#note',
    context: {prefix: '', suffix: ''},
    ancestors: [],
    siblings: {previous: null, next: null},
};

const endpoint = {
    containerAnchor: elementAnchor,
    boundaryType: 'text',
    nodeIndex: 0,
    nodeText: 'LiberNote',
    offset: 0,
};

const rangeAnchor = {
    version: 2,
    page: {origin: 'https://example.com', pathname: '/guide', route: '/guide'},
    text: 'LiberNote',
    quote: {exact: 'LiberNote', prefix: '', suffix: ''},
    start: endpoint,
    end: {...endpoint, offset: 9},
};

const validBackup = {
    hostnamelist: ['example.com'],
    'example.com': {pathnamelist: ['/guide']},
    'example.com/guide': {notelist: ['note-1']},
    'note-1': {
        noteid: 'note-1',
        type: 'range',
        hostname: 'example.com',
        pathname: '/guide',
        text: 'LiberNote',
        rangeAnchor,
    },
};

describe('validateBackup', () => {
    it('accepts a complete LiberNote backup', () => {
        expect(validateBackup(validBackup)).toBe(validBackup);
    });

    it('accepts an empty storage backup', () => {
        expect(validateBackup({})).toEqual({});
    });

    it('rejects a backup whose note record is missing', () => {
        const broken = {...validBackup};
        delete broken['note-1'];

        expect(() => validateBackup(broken)).toThrow('笔记 note-1 缺失或格式错误');
    });

    it('rejects unknown note types', () => {
        const broken = {
            ...validBackup,
            'note-1': {...validBackup['note-1'], type: 'unknown'},
        };

        expect(() => validateBackup(broken)).toThrow('笔记 note-1 的类型无效');
    });

    it('rejects a note with a non-string comment', () => {
        const broken = {
            ...validBackup,
            'note-1': {...validBackup['note-1'], comment: 42},
        };

        expect(() => validateBackup(broken)).toThrow('笔记 note-1 的 comment 格式错误');
    });

    it('accepts a note with a rich-text string comment', () => {
        const rich = {
            ...validBackup,
            'note-1': {...validBackup['note-1'], comment: '<p>Hi <strong>there</strong></p>'},
        };

        expect(validateBackup(rich)).toBe(rich);
    });

    it('accepts mount state and range anchor metadata', () => {
        const withMetadata = {
            ...validBackup,
            'note-1': {
                ...validBackup['note-1'],
                mountState: 'missing',
                mountReason: 'text-not-found',
                mountCheckedAt: '2026-08-09T00:00:00.000Z',
            },
        };

        expect(validateBackup(withMetadata)).toBe(withMetadata);
    });

    it('rejects a legacy range note without a v2 anchor', () => {
        const legacy = {
            ...validBackup,
            'note-1': {
                ...validBackup['note-1'],
                rangeAnchor: {version: 1, text: 'LiberNote'},
            },
        };

        expect(() => validateBackup(legacy)).toThrow('笔记 note-1 缺少受支持的文本锚点');
    });

    it('rejects a legacy element note without a v2 anchor', () => {
        const legacy = {
            ...validBackup,
            'note-1': {
                ...validBackup['note-1'],
                type: 'element',
                anchor: {version: 1, cssPath: '#note'},
            },
        };

        expect(() => validateBackup(legacy)).toThrow('笔记 note-1 缺少受支持的元素锚点');
    });
});
