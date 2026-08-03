import { describe, expect, it, vi } from 'vitest';
import { handleRpcRequest, type ExtensionGateway } from '../src/platform/rpc';
import { LocalNoteRepository } from '../src/storage/note-repository';
import { MemoryStorageAdapter } from '../src/storage/storage-adapter';

describe('RPC interface', () => {
  it('validates requests and maps repository results', async () => {
    const repository = new LocalNoteRepository(
      new MemoryStorageAdapter(),
      () => 'id',
      () => new Date('2026-08-03T00:00:00.000Z'),
    );
    const gateway: ExtensionGateway = { openNotebook: vi.fn() };
    const response = await handleRpcRequest(
      { channel: 'libernote', command: 'notes.list', payload: {} },
      repository,
      gateway,
    );
    expect(response).toEqual({ ok: true, data: [] });
  });

  it('returns structured errors for invalid payloads', async () => {
    const repository = new LocalNoteRepository(new MemoryStorageAdapter());
    const gateway: ExtensionGateway = { openNotebook: vi.fn() };
    const response = await handleRpcRequest(
      { channel: 'libernote', command: 'notes.get', payload: {} },
      repository,
      gateway,
    );
    expect(response).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST' } });
  });

  it('ignores unrelated extension messages', async () => {
    const repository = new LocalNoteRepository(new MemoryStorageAdapter());
    const gateway: ExtensionGateway = { openNotebook: vi.fn() };
    expect(await handleRpcRequest({ hello: 'world' }, repository, gateway)).toBeUndefined();
  });
});
