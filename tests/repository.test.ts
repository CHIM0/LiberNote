import { describe, expect, it } from 'vitest';
import type { Note, NoteDraft } from '../src/domain/note';
import { LocalNoteRepository } from '../src/storage/note-repository';
import { MemoryStorageAdapter } from '../src/storage/storage-adapter';

const draft: NoteDraft = {
  page: { url: 'https://example.com/docs', hostname: 'example.com', pathname: '/docs' },
  anchor: { kind: 'element', selector: '#intro' },
  style: 'blue',
  comment: '',
};

function note(id: string): Note {
  return {
    ...draft,
    id,
    createdAt: '2026-08-03T00:00:00.000Z',
    updatedAt: '2026-08-03T00:00:00.000Z',
  };
}

describe('NoteRepository interface', () => {
  it('supports CRUD and filtered listing', async () => {
    const storage = new MemoryStorageAdapter();
    const ids = ['generation', 'note-1'];
    const repository = new LocalNoteRepository(
      storage,
      () => ids.shift() ?? 'fallback',
      () => new Date('2026-08-03T00:00:00.000Z'),
    );

    const created = await repository.create(draft);
    expect(created.id).toBe('note-1');
    expect(await repository.list({ hostname: 'example.com', pathname: '/docs' })).toEqual([
      created,
    ]);

    const updated = await repository.update(created.id, { comment: 'updated', style: 'green' });
    expect(updated).toMatchObject({ comment: 'updated', style: 'green' });
    expect(await repository.delete(created.id)).toBe(true);
    expect(await repository.get(created.id)).toBeNull();
  });

  it('switches imported generations only after all records are staged', async () => {
    class FailingStorage extends MemoryStorageAdapter {
      shouldFail = false;

      override async set<T>(key: string, value: T): Promise<void> {
        if (this.shouldFail && key.endsWith('/notes/new-2')) throw new Error('disk full');
        await super.set(key, value);
      }
    }

    const storage = new FailingStorage();
    storage.values.set('libernote/root', { version: 1, generation: 'old', ids: ['old-note'] });
    storage.values.set('libernote/data/old/notes/old-note', note('old-note'));
    const repository = new LocalNoteRepository(storage, () => 'new');
    storage.shouldFail = true;

    await expect(repository.replaceAll([note('new-1'), note('new-2')])).rejects.toThrow(
      'Could not import backup',
    );
    expect(await repository.list()).toEqual([note('old-note')]);
    expect(storage.values.has('libernote/data/new/notes/new-1')).toBe(false);
  });

  it('replaces a generation and removes its old records', async () => {
    const storage = new MemoryStorageAdapter();
    storage.values.set('libernote/root', { version: 1, generation: 'old', ids: ['old-note'] });
    storage.values.set('libernote/data/old/notes/old-note', note('old-note'));
    const repository = new LocalNoteRepository(storage, () => 'new');

    await repository.replaceAll([note('new-note')]);
    expect((await repository.list()).map((item) => item.id)).toEqual(['new-note']);
    expect(storage.values.has('libernote/data/old/notes/old-note')).toBe(false);
  });

  it('cleans orphaned and inactive generation records on initialization', async () => {
    const storage = new MemoryStorageAdapter();
    storage.values.set('libernote/root', { version: 1, generation: 'active', ids: ['kept'] });
    storage.values.set('libernote/data/active/notes/kept', note('kept'));
    storage.values.set('libernote/data/active/notes/orphan', note('orphan'));
    storage.values.set('libernote/data/old/notes/old', note('old'));
    const repository = new LocalNoteRepository(storage);

    await repository.initialize();
    expect(storage.values.has('libernote/data/active/notes/kept')).toBe(true);
    expect(storage.values.has('libernote/data/active/notes/orphan')).toBe(false);
    expect(storage.values.has('libernote/data/old/notes/old')).toBe(false);
  });
});
