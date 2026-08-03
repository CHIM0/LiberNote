import { browser } from 'wxt/browser';
import { handleRpcRequest, isLiberNoteRequest, WxtExtensionGateway } from '../src/platform/rpc';
import { LocalNoteRepository } from '../src/storage/note-repository';
import { WxtStorageAdapter } from '../src/storage/storage-adapter';

export default defineBackground(async () => {
  const repository = new LocalNoteRepository(new WxtStorageAdapter());
  const gateway = new WxtExtensionGateway();
  await repository.initialize();

  browser.runtime.onMessage.addListener((message) => {
    if (!isLiberNoteRequest(message)) return undefined;
    return handleRpcRequest(message, repository, gateway);
  });
});
