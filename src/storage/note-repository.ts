import { createBackup, type BackupV1 } from '../domain/backup';
import {
  noteDraftSchema,
  notePatchSchema,
  noteSchema,
  type Note,
  type NoteDraft,
  type NoteFilter,
  type NotePatch,
} from '../domain/note';
import type { StorageAdapter } from './storage-adapter';

type RootV1 = {
  version: 1;
  generation: string;
  ids: string[];
};

export type NoteRepository = {
  list(filter?: NoteFilter): Promise<Note[]>;
  get(id: string): Promise<Note | null>;
  create(draft: NoteDraft): Promise<Note>;
  update(id: string, patch: NotePatch): Promise<Note>;
  delete(id: string): Promise<boolean>;
  replaceAll(notes: Note[]): Promise<void>;
  export(): Promise<BackupV1>;
};

export class RepositoryError extends Error {
  constructor(
    readonly code: 'NOT_FOUND' | 'INVALID_DATA' | 'STORAGE_ERROR',
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'RepositoryError';
  }
}

const rootKey = 'libernote/root';
const namespacePrefix = 'libernote/data/';

function noteKey(generation: string, id: string): string {
  return `${namespacePrefix}${generation}/notes/${id}`;
}

function isRoot(value: unknown): value is RootV1 {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<RootV1>;
  return (
    candidate.version === 1 &&
    typeof candidate.generation === 'string' &&
    Array.isArray(candidate.ids) &&
    candidate.ids.every((id) => typeof id === 'string')
  );
}

export class LocalNoteRepository implements NoteRepository {
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly storage: StorageAdapter,
    private readonly makeId: () => string = () => crypto.randomUUID(),
    private readonly now: () => Date = () => new Date(),
  ) {}

  initialize(): Promise<void> {
    return this.enqueue(async () => {
      const root = await this.readRoot();
      const expectedKeys = new Set(root.ids.map((id) => noteKey(root.generation, id)));
      const snapshot = await this.storage.snapshot();
      await Promise.allSettled(
        Object.keys(snapshot)
          .filter((key) => key.startsWith(namespacePrefix) && !expectedKeys.has(key))
          .map((key) => this.storage.remove(key)),
      );
    });
  }

  async list(filter: NoteFilter = {}): Promise<Note[]> {
    const root = await this.readRoot();
    const notes = await Promise.all(root.ids.map((id) => this.readNote(root.generation, id)));
    return notes
      .filter((note): note is Note => note !== null)
      .filter(
        (note) =>
          (filter.hostname === undefined || note.page.hostname === filter.hostname) &&
          (filter.pathname === undefined || note.page.pathname === filter.pathname),
      )
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  }

  async get(id: string): Promise<Note | null> {
    const root = await this.readRoot();
    return root.ids.includes(id) ? this.readNote(root.generation, id) : null;
  }

  create(draft: NoteDraft): Promise<Note> {
    return this.enqueue(async () => {
      const parsedDraft = noteDraftSchema.parse(draft);
      const root = await this.readRoot();
      const timestamp = this.now().toISOString();
      const note = noteSchema.parse({
        ...parsedDraft,
        id: this.makeId(),
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      await this.storage.set(noteKey(root.generation, note.id), note);
      await this.storage.set(rootKey, { ...root, ids: [...root.ids, note.id] } satisfies RootV1);
      return note;
    });
  }

  update(id: string, patch: NotePatch): Promise<Note> {
    return this.enqueue(async () => {
      const parsedPatch = notePatchSchema.parse(patch);
      const root = await this.readRoot();
      const existing = await this.readNote(root.generation, id);
      if (existing === null || !root.ids.includes(id)) {
        throw new RepositoryError('NOT_FOUND', `Note not found: ${id}`);
      }
      const note = noteSchema.parse({
        ...existing,
        ...parsedPatch,
        updatedAt: this.now().toISOString(),
      });
      await this.storage.set(noteKey(root.generation, id), note);
      return note;
    });
  }

  delete(id: string): Promise<boolean> {
    return this.enqueue(async () => {
      const root = await this.readRoot();
      if (!root.ids.includes(id)) return false;
      await this.storage.set(rootKey, {
        ...root,
        ids: root.ids.filter((candidate) => candidate !== id),
      } satisfies RootV1);
      await this.storage.remove(noteKey(root.generation, id));
      return true;
    });
  }

  replaceAll(notes: Note[]): Promise<void> {
    return this.enqueue(async () => {
      const parsedNotes = notes.map((note) => noteSchema.parse(note));
      const ids = parsedNotes.map((note) => note.id);
      if (new Set(ids).size !== ids.length) {
        throw new RepositoryError('INVALID_DATA', 'Backup contains duplicate note IDs');
      }

      const previousRoot = await this.readRoot();
      const generation = this.makeId();
      const stagedKeys: string[] = [];
      try {
        for (const note of parsedNotes) {
          const key = noteKey(generation, note.id);
          await this.storage.set(key, note);
          stagedKeys.push(key);
        }
        await this.storage.set(rootKey, { version: 1, generation, ids } satisfies RootV1);
      } catch (error) {
        await Promise.allSettled(stagedKeys.map((key) => this.storage.remove(key)));
        throw new RepositoryError('STORAGE_ERROR', 'Could not import backup', { cause: error });
      }
      await this.removeGeneration(previousRoot.generation);
    });
  }

  async export(): Promise<BackupV1> {
    return createBackup(await this.list(), this.now());
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.writeQueue.then(operation, operation);
    this.writeQueue = result.catch(() => undefined);
    return result;
  }

  private async readRoot(): Promise<RootV1> {
    const value = await this.storage.get<unknown>(rootKey);
    if (value === null) {
      const root = { version: 1, generation: this.makeId(), ids: [] } satisfies RootV1;
      await this.storage.set(rootKey, root);
      return root;
    }
    if (!isRoot(value)) {
      throw new RepositoryError('INVALID_DATA', 'LiberNote storage root is invalid');
    }
    return value;
  }

  private async readNote(generation: string, id: string): Promise<Note | null> {
    const value = await this.storage.get<unknown>(noteKey(generation, id));
    if (value === null) return null;
    const result = noteSchema.safeParse(value);
    return result.success ? result.data : null;
  }

  private async removeGeneration(generation: string): Promise<void> {
    const snapshot = await this.storage.snapshot();
    const prefix = `${namespacePrefix}${generation}/`;
    await Promise.allSettled(
      Object.keys(snapshot)
        .filter((key) => key.startsWith(prefix))
        .map((key) => this.storage.remove(key)),
    );
  }
}
