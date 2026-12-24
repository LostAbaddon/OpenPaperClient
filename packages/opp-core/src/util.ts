import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes, randomBytes as nobleRandomBytes } from '@noble/hashes/utils.js';

export function toHex(bytes: Uint8Array): string {
  return bytesToHex(bytes);
}

export function sha256Bytes(data: Uint8Array | string): Uint8Array {
  return sha256(typeof data === 'string' ? utf8ToBytes(data) : data);
}

export function sha256Hex(data: Uint8Array | string): string {
  return bytesToHex(sha256Bytes(data));
}

export function utf8(s: string): Uint8Array {
  return utf8ToBytes(s);
}

export function fromUtf8(b: Uint8Array): string {
  return new TextDecoder().decode(b);
}

const B64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function toBase64Url(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += B64URL_ALPHABET[(n >> 18) & 63] + B64URL_ALPHABET[(n >> 12) & 63] + B64URL_ALPHABET[(n >> 6) & 63] + B64URL_ALPHABET[n & 63];
  }
  const rest = bytes.length - i;
  if (rest === 1) {
    const n = bytes[i] << 16;
    out += B64URL_ALPHABET[(n >> 18) & 63] + B64URL_ALPHABET[(n >> 12) & 63];
  } else if (rest === 2) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8);
    out += B64URL_ALPHABET[(n >> 18) & 63] + B64URL_ALPHABET[(n >> 12) & 63] + B64URL_ALPHABET[(n >> 6) & 63];
  }
  return out;
}

export function fromBase64Url(s: string): Uint8Array {
  if (s.length === 0) return new Uint8Array(0);
  const clean = s.replace(/=+$/, '');
  const lookup = new Map<string, number>();
  for (let i = 0; i < B64URL_ALPHABET.length; i++) lookup.set(B64URL_ALPHABET[i], i);
  const out: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const ch of clean) {
    const v = lookup.get(ch);
    if (v === undefined) throw new Error('invalid base64url');
    buffer = (buffer << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >> bits) & 0xff);
    }
  }
  return new Uint8Array(out);
}

export const TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

export function isRfc3339Utc(s: unknown): s is string {
  if (typeof s !== 'string' || !TIME_RE.test(s)) return false;
  const t = Date.parse(s);
  if (Number.isNaN(t)) return false;
  // reject impossible dates such as 2026-02-30T00:00:00Z
  const d = new Date(s);
  return d.toISOString().slice(0, 19) + 'Z' === s;
}

export function nowUtc(d: Date = new Date()): string {
  return d.toISOString().slice(0, 19) + 'Z';
}

export function parseUtc(s: string): number {
  return Date.parse(s);
}

export function addHours(iso: string, hours: number): string {
  return nowUtc(new Date(Date.parse(iso) + hours * 3600_000));
}

export function daysBetween(a: string, b: string): number {
  return (Date.parse(a) - Date.parse(b)) / 86400_000;
}

export function ulid(now: number = Date.now(), rand: () => number = Math.random): string {
  const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  let t = now;
  let time = '';
  for (let i = 0; i < 10; i++) {
    time = CROCKFORD[t % 32] + time;
    t = Math.floor(t / 32);
  }
  let r = '';
  for (let i = 0; i < 16; i++) r += CROCKFORD[Math.floor(rand() * 32)];
  return time + r;
}

/** 归一化文本：NFKC → 小写 → 连续空白折成单个空格 → 去首尾空白 → 去句末标点（可连续）。 */
export function normalizeTitle(title: string): string {
  let t = title.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  t = t.replace(/[.。:：]+$/u, '').trim();
  return t;
}

/** 分类标签归一化：NFKC → 去首尾空白 → 合并连续空白 → 小写。保留原文用于显示。 */
export function normalizeCategory(label: string): string {
  return label.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
}

export function randomBytes(n: number): Uint8Array {
  return nobleRandomBytes(n);
}

/** 统一错误对象：{ code, message, details? }，code 用大写点分（如 GIT.PROBE_FORBIDDEN）。 */
export class OppError extends Error {
  code: string;
  details?: unknown;
  constructor(code: string, message?: string, details?: unknown) {
    super(message ?? code);
    this.code = code;
    this.details = details;
  }
}
