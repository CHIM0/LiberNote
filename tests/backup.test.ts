import { describe, expect, it } from 'vitest';
import { createBackup, parseBackup } from '../src/domain/backup';
import type { Note } from '../src/domain/note';

const note: Note = {
  id: 'note-1',
  page: { url: 'https://example.com/docs', hostname: 'example.com', pathname: '/docs' },
  anchor: { kind: 'element', selector: '#intro' },
  style: 'blue',
  comment: 'hello',
  createdAt: '2026-08-03T00:00:00.000Z',
  updatedAt: '2026-08-03T00:00:00.000Z',
};

describe('backup interface', () => {
  it('creates and parses the current backup format', () => {
    const backup = createBackup([note], new Date('2026-08-03T01:00:00.000Z'));
    expect(parseBackup(backup)).toEqual(backup);
    expect(backup.version).toBe(1);
  });

  it('rejects legacy and duplicate data', () => {
    expect(() => parseBackup({ hostnamelist: ['example.com'] })).toThrow();
    expect(() =>
      parseBackup({
        format: 'libernote-backup',
        version: 1,
        exportedAt: '2026-08-03T01:00:00.000Z',
        notes: [note, note],
      }),
    ).toThrow(/Duplicate note id/);
  });
});
