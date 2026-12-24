import {
  generateKeyPair,
  signFile,
  type Entry,
  type PublisherFile,
  type PublisherKey,
  type Sig,
} from '../src/index';

export function makeKey(now = '2026-01-01T00:00:00Z', key = generateKeyPair()): { key: ReturnType<typeof generateKeyPair>; pub: PublisherKey } {
  return {
    key,
    pub: {
      key_id: key.keyId,
      alg: 'Ed25519',
      public_key: toB64(key.publicKey),
      valid_from: now,
      valid_until: null,
    },
  };
}

export function toB64(bytes: Uint8Array): string {
  // 本地助手：与 core 同一编码
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += A[(n >> 18) & 63] + A[(n >> 12) & 63] + A[(n >> 6) & 63] + A[n & 63];
  }
  const rest = bytes.length - i;
  if (rest === 1) {
    const n = bytes[i] << 16;
    out += A[(n >> 18) & 63] + A[(n >> 12) & 63];
  } else if (rest === 2) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8);
    out += A[(n >> 18) & 63] + A[(n >> 12) & 63] + A[(n >> 6) & 63];
  }
  return out;
}

export function makePublisher(overrides: Partial<PublisherFile> = {}): {
  publisher: PublisherFile;
  key: ReturnType<typeof generateKeyPair>;
} {
  const { key, pub } = makeKey();
  const base: PublisherFile = {
    schema: 'opp.publisher/1.0.0',
    id: key.keyId,
    kind: 'individual',
    display_name: 'Test Publisher',
    issued_at: '2026-01-01T00:00:00Z',
    keys: [pub],
    rotations: [],
    revoked_keys: [],
  };
  const signed = signFile({ ...base, ...overrides } as PublisherFile, key.privateKey, key.keyId);
  return { publisher: signed, key };
}

export function makeEntry(overrides: Partial<Entry> = {}): Entry {
  return {
    entry_id: 'e_01JGF0K2V7AAAAAAAAAAAAAAAA',
    paper_id: 'arxiv:2401.01234',
    title: 'A Study of Open Paper Aggregation',
    authors: [{ name: 'Zhang Wei', family: 'Zhang', given: 'Wei' }],
    published_at: '2026-01-10T00:00:00Z',
    publisher_role: 'author',
    categories: ['cs.IR'],
    ...overrides,
  };
}

export interface SignedFileShape {
  schema: string;
  id: string;
  issued_at: string;
  [k: string]: unknown;
  sig?: Sig;
}

export function signWith<T extends { sig?: Sig }>(file: T, key: ReturnType<typeof generateKeyPair>): T {
  return signFile(file, key.privateKey, key.keyId) as T;
}
