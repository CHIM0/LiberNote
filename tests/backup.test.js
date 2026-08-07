import {describe, expect, it} from 'vitest';
import {validateBackup} from '../src/utils/backup';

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
});
