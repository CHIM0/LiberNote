import { browser } from 'wxt/browser';
import { z } from 'zod';
import { backupSchema, type BackupV1 } from '../domain/backup';
import {
  noteDraftSchema,
  notePatchSchema,
  noteSchema,
  type Note,
  type NoteDraft,
  type NoteFilter,
  type NotePatch,
} from '../domain/note';
import { RepositoryError, type NoteRepository } from '../storage/note-repository';

const requestEnvelopeSchema = z
  .object({
    channel: z.literal('libernote'),
    command: z.enum([
      'notes.list',
      'notes.get',
      'notes.create',
      'notes.update',
      'notes.delete',
      'backup.export',
      'backup.import',
      'notebook.open',
    ]),
    payload: z.unknown(),
  })
  .strict();

const noteFilterSchema = z
  .object({ hostname: z.string().optional(), pathname: z.string().optional() })
  .strict();
const noteIdSchema = z.object({ id: z.string().min(1) }).strict();
const noteUpdateSchema = z.object({ id: z.string().min(1), patch: notePatchSchema }).strict();
const notebookOpenSchema = z.object({ route: z.string().startsWith('#/') }).strict();

export type RpcCommandMap = {
  'notes.list': { request: NoteFilter; response: Note[] };
  'notes.get': { request: { id: string }; response: Note | null };
  'notes.create': { request: NoteDraft; response: Note };
  'notes.update': { request: { id: string; patch: NotePatch }; response: Note };
  'notes.delete': { request: { id: string }; response: { deleted: boolean } };
  'backup.export': { request: null; response: BackupV1 };
  'backup.import': { request: unknown; response: { imported: number } };
  'notebook.open': { request: { route: string }; response: null };
};

export type RpcCommand = keyof RpcCommandMap;
export type RpcResponse<T> =
  { ok: true; data: T } | { ok: false; error: { code: string; message: string } };

export type ExtensionGateway = {
  openNotebook(route: string): Promise<void>;
};

export class WxtExtensionGateway implements ExtensionGateway {
  async openNotebook(route: string): Promise<void> {
    await browser.tabs.create({ url: browser.runtime.getURL(`/main.html${route}`), active: true });
  }
}

export async function callRpc<K extends RpcCommand>(
  command: K,
  payload: RpcCommandMap[K]['request'],
): Promise<RpcCommandMap[K]['response']> {
  const response = (await browser.runtime.sendMessage({
    channel: 'libernote',
    command,
    payload,
  })) as RpcResponse<RpcCommandMap[K]['response']> | undefined;

  if (response === undefined) throw new Error('LiberNote background is unavailable');
  if (!response.ok) throw new Error(response.error.message);
  return response.data;
}

export async function handleRpcRequest(
  input: unknown,
  repository: NoteRepository,
  gateway: ExtensionGateway,
): Promise<RpcResponse<unknown> | undefined> {
  const envelope = requestEnvelopeSchema.safeParse(input);
  if (!envelope.success) return undefined;

  try {
    const { command, payload } = envelope.data;
    switch (command) {
      case 'notes.list': {
        const parsed = noteFilterSchema.parse(payload);
        const filter: NoteFilter = {
          ...(parsed.hostname === undefined ? {} : { hostname: parsed.hostname }),
          ...(parsed.pathname === undefined ? {} : { pathname: parsed.pathname }),
        };
        return success(await repository.list(filter));
      }
      case 'notes.get':
        return success(await repository.get(noteIdSchema.parse(payload).id));
      case 'notes.create':
        return success(await repository.create(noteDraftSchema.parse(payload)));
      case 'notes.update': {
        const request = noteUpdateSchema.parse(payload);
        return success(await repository.update(request.id, request.patch));
      }
      case 'notes.delete':
        return success({ deleted: await repository.delete(noteIdSchema.parse(payload).id) });
      case 'backup.export':
        z.null().parse(payload);
        return success(await repository.export());
      case 'backup.import': {
        const backup = backupSchema.parse(payload);
        await repository.replaceAll(backup.notes);
        return success({ imported: backup.notes.length });
      }
      case 'notebook.open': {
        const request = notebookOpenSchema.parse(payload);
        await gateway.openNotebook(request.route);
        return success(null);
      }
    }
  } catch (error) {
    return failure(error);
  }
}

function success<T>(data: T): RpcResponse<T> {
  return { ok: true, data };
}

function failure(error: unknown): RpcResponse<never> {
  if (error instanceof RepositoryError) {
    return { ok: false, error: { code: error.code, message: error.message } };
  }
  if (error instanceof z.ZodError) {
    return { ok: false, error: { code: 'INVALID_REQUEST', message: z.prettifyError(error) } };
  }
  return {
    ok: false,
    error: {
      code: 'INTERNAL_ERROR',
      message: error instanceof Error ? error.message : 'Unknown LiberNote error',
    },
  };
}

export function isLiberNoteRequest(input: unknown): boolean {
  return requestEnvelopeSchema.safeParse(input).success;
}

export const rpcSchemas = { noteSchema, noteDraftSchema, notePatchSchema };
