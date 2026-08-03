import { storage } from 'wxt/utils/storage';

export type StorageAdapter = {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T): Promise<void>;
  remove(key: string): Promise<void>;
  snapshot(): Promise<Record<string, unknown>>;
};

function localKey(key: string): `local:${string}` {
  return `local:${key}`;
}

export class WxtStorageAdapter implements StorageAdapter {
  get<T>(key: string): Promise<T | null> {
    return storage.getItem<T>(localKey(key));
  }

  set<T>(key: string, value: T): Promise<void> {
    return storage.setItem(localKey(key), value);
  }

  remove(key: string): Promise<void> {
    return storage.removeItem(localKey(key));
  }

  snapshot(): Promise<Record<string, unknown>> {
    return storage.snapshot('local');
  }
}

export class MemoryStorageAdapter implements StorageAdapter {
  readonly values = new Map<string, unknown>();

  async get<T>(key: string): Promise<T | null> {
    return (this.values.get(key) as T | undefined) ?? null;
  }

  async set<T>(key: string, value: T): Promise<void> {
    this.values.set(key, structuredClone(value));
  }

  async remove(key: string): Promise<void> {
    this.values.delete(key);
  }

  async snapshot(): Promise<Record<string, unknown>> {
    return Object.fromEntries(this.values.entries());
  }
}
