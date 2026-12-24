/** 端侧安全存储的统一接口：iOS/macOS Keychain、Android Keystore、Windows DPAPI、网页 IndexedDB（口令加密）。 */
export interface SecureKeyStore {
  put(key: string, value: Uint8Array): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  delete(key: string): Promise<void>;
}

/** 测试与开发用的内存实现。 */
export class MemoryKeyStore implements SecureKeyStore {
  private map = new Map<string, Uint8Array>();
  async put(key: string, value: Uint8Array): Promise<void> {
    this.map.set(key, new Uint8Array(value));
  }
  async get(key: string): Promise<Uint8Array | null> {
    const v = this.map.get(key);
    return v ? new Uint8Array(v) : null;
  }
  async delete(key: string): Promise<void> {
    this.map.delete(key);
  }
  keys(): string[] {
    return [...this.map.keys()];
  }
}
