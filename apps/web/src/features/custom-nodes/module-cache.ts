/**
 * Custom node modules kept in IndexedDB, keyed by SHA-256. A module never changes under its hash,
 * so entries never expire; every read is checked against its hash before use.
 */
import { MODULE_CACHE_DATABASE, MODULE_CACHE_STORE, MODULE_CACHE_VERSION } from "#/features/custom-nodes/constants";

export interface ModuleCache {
  get: (sha256: string) => Promise<Uint8Array | undefined>;
  put: (sha256: string, bytes: Uint8Array) => Promise<void>;
}

function settle<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.addEventListener("success", () => resolve(request.result));
    request.addEventListener("error", () => reject(request.error ?? new Error("IndexedDB failed.")));
  });
}

function openDatabase(factory: IDBFactory) {
  const request = factory.open(MODULE_CACHE_DATABASE, MODULE_CACHE_VERSION);
  request.addEventListener("upgradeneeded", () => {
    if (!request.result.objectStoreNames.contains(MODULE_CACHE_STORE)) {
      request.result.createObjectStore(MODULE_CACHE_STORE);
    }
  });
  return settle(request);
}

/**
 * The module cache in IndexedDB. Where IndexedDB is missing or refuses to open, as in some private
 * windows, reads miss and writes are dropped, so modules are downloaded each time instead.
 */
export function createIndexedDbModuleCache(factory: IDBFactory | null = globalThis.indexedDB ?? null): ModuleCache {
  let database: Promise<IDBDatabase | undefined> | undefined;
  const open = () => {
    database ??= factory ? openDatabase(factory).catch(() => undefined) : Promise.resolve(undefined);
    return database;
  };
  return {
    async get(sha256) {
      const db = await open();
      if (!db) return undefined;
      try {
        const value: unknown = await settle(
          db.transaction(MODULE_CACHE_STORE).objectStore(MODULE_CACHE_STORE).get(sha256),
        );
        return value instanceof Uint8Array ? value : undefined;
      } catch {
        return undefined;
      }
    },
    async put(sha256, bytes) {
      const db = await open();
      if (!db) return;
      try {
        const transaction = db.transaction(MODULE_CACHE_STORE, "readwrite");
        transaction.objectStore(MODULE_CACHE_STORE).put(bytes, sha256);
        await new Promise<void>((resolve, reject) => {
          transaction.addEventListener("complete", () => resolve());
          transaction.addEventListener("error", () => reject(transaction.error ?? new Error("IndexedDB failed.")));
          transaction.addEventListener("abort", () => reject(transaction.error ?? new Error("IndexedDB aborted.")));
        });
      } catch {
        // A full or blocked store only means the module is downloaded again next time.
      }
    },
  };
}
