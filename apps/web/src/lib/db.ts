/** IndexedDB：每账号一个库 `openpaper:<account_id>`（07 §4）。 */

export interface OutboxOp {
  op_id: string;
  kind: 'review.upsert' | 'review.withdraw';
  payload: {
    review_id: string;
    paper_id: string;
    rating?: number | null;
    comment?: string | null;
    created_at: string;
    supersedes?: string | null;
    withdraws?: string | null;
  };
  created_at: string;
  state: 'pending' | 'failed';
  retries: number;
  error: string | null;
}

export interface StoredSnapshot {
  cursor: number;
  entries: unknown[];
  reviews: unknown[];
  claims: unknown[];
  publishers: unknown[];
  subscriptions: unknown[];
  blocks: unknown[];
  settings: Record<string, unknown>;
  my_ratings: unknown[];
  generated_at: string;
}

const DB_VERSION = 1;

function openDb(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      if (!db.objectStoreNames.contains('outbox')) db.createObjectStore('outbox', { keyPath: 'op_id' });
      if (!db.objectStoreNames.contains('failures')) db.createObjectStore('failures', { keyPath: 'op_id' });
      if (!db.objectStoreNames.contains('my_ratings')) db.createObjectStore('my_ratings', { keyPath: 'paper_id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx<T>(db: IDBDatabase, store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function dbName(accountId: string): string {
  return 'openpaper:' + accountId;
}

export class AppDb {
  private db: IDBDatabase | null = null;
  constructor(public accountId: string) {}

  async open(): Promise<void> {
    if (!this.db) this.db = await openDb(dbName(this.accountId));
  }
  private get d(): IDBDatabase {
    if (!this.db) throw new Error('DB_NOT_OPEN');
    return this.db;
  }

  async getMeta<T>(key: string): Promise<T | undefined> {
    await this.open();
    return tx<T | undefined>(this.d, 'meta', 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>);
  }
  async setMeta(key: string, value: unknown): Promise<void> {
    await this.open();
    await tx(this.d, 'meta', 'readwrite', (s) => s.put(value, key));
  }

  async getSnapshot(): Promise<StoredSnapshot | null> {
    return (await this.getMeta<StoredSnapshot>('snapshot')) ?? null;
  }
  async saveSnapshot(snap: StoredSnapshot): Promise<void> {
    await this.setMeta('snapshot', snap);
    await this.setMeta('last_sync_at', new Date().toISOString());
  }

  async listOutbox(): Promise<OutboxOp[]> {
    await this.open();
    const all = await tx<OutboxOp[]>(this.d, 'outbox', 'readonly', (s) => s.getAll() as IDBRequest<OutboxOp[]>);
    return (all ?? []).sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0));
  }
  async putOutbox(op: OutboxOp): Promise<void> {
    await this.open();
    await tx(this.d, 'outbox', 'readwrite', (s) => s.put(op));
  }
  async deleteOutbox(opId: string): Promise<void> {
    await this.open();
    await tx(this.d, 'outbox', 'readwrite', (s) => s.delete(opId));
  }
  async addFailure(op: OutboxOp, error: string): Promise<void> {
    await this.open();
    await tx(this.d, 'failures', 'readwrite', (s) => s.put({ ...op, error }));
    await this.deleteOutbox(op.op_id);
  }
  async listFailures(): Promise<OutboxOp[]> {
    await this.open();
    const all = await tx<OutboxOp[]>(this.d, 'failures', 'readonly', (s) => s.getAll() as IDBRequest<OutboxOp[]>);
    return all ?? [];
  }
  async clearFailures(): Promise<void> {
    await this.open();
    await tx(this.d, 'failures', 'readwrite', (s) => s.clear());
  }

  async getMyRatings(): Promise<{ paper_id: string; rating?: number | null; comment?: string | null; pending?: boolean }[]> {
    await this.open();
    const all = await tx<{ paper_id: string; rating?: number | null; comment?: string | null; pending?: boolean }[]>(this.d, 'my_ratings', 'readonly', (s) => s.getAll() as never);
    return all ?? [];
  }
  async setMyRating(row: { paper_id: string; rating?: number | null; comment?: string | null; pending?: boolean }): Promise<void> {
    await this.open();
    await tx(this.d, 'my_ratings', 'readwrite', (s) => s.put(row));
  }

  close(): void {
    this.db?.close();
    this.db = null;
  }
}

/** 退出登录 / 切换账号：删除该账号的本地库（07 §4 按账号隔离）。 */
export async function deleteAccountDb(accountId: string): Promise<void> {
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(dbName(accountId));
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
}

/** 密钥库（浏览器内口令加密的私钥，不进后台）。 */
export interface StoredKey {
  publisher_id: string;
  key_id: string;
  public_key: string;
  /** OppKeyBackup（口令加密） */
  sealed: unknown;
  display_name?: string;
  created_at: string;
}

function openKeyDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('openpaper-keys', 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains('keys')) req.result.createObjectStore('keys', { keyPath: 'key_id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function listKeys(): Promise<StoredKey[]> {
  if (typeof indexedDB === 'undefined') return [];
  const db = await openKeyDb();
  return new Promise((resolve) => {
    const req = db.transaction('keys', 'readonly').objectStore('keys').getAll();
    req.onsuccess = () => resolve(req.result as StoredKey[]);
    req.onerror = () => resolve([]);
  });
}

export async function putKey(k: StoredKey): Promise<void> {
  const db = await openKeyDb();
  await new Promise<void>((resolve, reject) => {
    const t = db.transaction('keys', 'readwrite').objectStore('keys').put(k);
    t.onsuccess = () => resolve();
    t.onerror = () => reject(t.error);
  });
}
