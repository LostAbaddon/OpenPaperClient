/** 四端本机存储的最小键值接口（docs 10 §2 的本地表在实现里是一份 JSON 状态文档）。 */
export interface LocalStore {
  get<T = unknown>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
}

/** 内存实现（单元测试用）。 */
export class MemoryStore implements LocalStore {
  private m = new Map<string, unknown>();

  async get<T = unknown>(key: string): Promise<T | undefined> {
    const v = this.m.get(key);
    return v === undefined ? undefined : (structuredClone(v) as T);
  }

  async set(key: string, value: unknown): Promise<void> {
    this.m.set(key, structuredClone(value));
  }

  async del(key: string): Promise<void> {
    this.m.delete(key);
  }
}

/**
 * IndexedDB 实现：四端壳（Tauri WKWebView / WebView2、Capacitor Android WebView / WKWebView）与浏览器通用。
 * 库 `openpaper-local`，仓储 `kv`。
 */
export class IdbStore implements LocalStore {
  constructor(
    private dbName = 'openpaper-local',
    private storeName = 'kv',
  ) {}

  private open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(this.dbName, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(this.storeName)) req.result.createObjectStore(this.storeName);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  private run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    return this.open().then(
      (db) =>
        new Promise<T>((resolve, reject) => {
          const tx = db.transaction(this.storeName, mode);
          const req = fn(tx.objectStore(this.storeName));
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
          tx.oncomplete = () => db.close();
        }),
    );
  }

  async get<T = unknown>(key: string): Promise<T | undefined> {
    const v = await this.run('readonly', (s) => s.get(key));
    return v === undefined ? undefined : (v as T);
  }

  async set(key: string, value: unknown): Promise<void> {
    await this.run('readwrite', (s) => s.put(value, key));
  }

  async del(key: string): Promise<void> {
    await this.run('readwrite', (s) => s.delete(key));
  }
}
