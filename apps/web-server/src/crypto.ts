import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { argon2id } from '@noble/hashes/argon2.js';
import type { ArgonParams } from './config';

export function sha256Hex(s: string | Buffer): string {
  return createHash('sha256').update(s).digest('hex');
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function tokenHash(token: string): string {
  return sha256Hex(token);
}

export function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

/** Argon2id 密码哈希：编码串 `argon2id$m=..,t=..,p=..$<salt b64url>$<hash b64url>`。 */
export function hashPassword(password: string, params: ArgonParams): string {
  const salt = randomBytes(16);
  const hash = argon2id(new TextEncoder().encode(password), salt, { m: params.m_kib, t: params.t, p: params.p, dkLen: 32 });
  return `argon2id$m=${params.m_kib},t=${params.t},p=${params.p}$${salt.toString('base64url')}$${Buffer.from(hash).toString('base64url')}`;
}

export function verifyPassword(password: string, encoded: string): boolean {
  try {
    const [algo, paramsStr, saltB64, hashB64] = encoded.split('$');
    if (algo !== 'argon2id') return false;
    const kv = Object.fromEntries(paramsStr.split(',').map((x) => x.split('=')));
    const salt = Buffer.from(saltB64, 'base64url');
    const expected = Buffer.from(hashB64, 'base64url');
    const got = argon2id(new TextEncoder().encode(password), salt, { m: Number(kv.m), t: Number(kv.t), p: Number(kv.p), dkLen: expected.length });
    return timingSafeEqual(Buffer.from(got), expected);
  } catch {
    return false;
  }
}

export function encryptToken(plain: string, key: Buffer): { ciphertext: Buffer; nonce: Buffer } {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { ciphertext: Buffer.concat([ct, tag]), nonce };
}

export function decryptToken(ciphertext: Buffer, nonce: Buffer, key: Buffer): string {
  const tag = ciphertext.subarray(ciphertext.length - 16);
  const ct = ciphertext.subarray(0, ciphertext.length - 16);
  const decipher = createDecipheriv('aes-256-gcm', key, nonce);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
}

/** 邮箱规范化：trim → NFKC → 小写；可判定检查（有 @、域名有点、总长 ≤ 254）。 */
export function normalizeEmail(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const s = input.trim().normalize('NFKC').toLowerCase();
  if (s.length > 254) return null;
  const m = s.match(/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/);
  return m ? s : null;
}

/** 密码规则：≥ 8、≤ 128。 */
export function validatePassword(pw: unknown): boolean {
  return typeof pw === 'string' && pw.length >= 8 && pw.length <= 128;
}
