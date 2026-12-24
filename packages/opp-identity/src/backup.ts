import { argon2id } from '@noble/hashes/argon2.js';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { randomBytes, fromBase64Url, toBase64Url, utf8, fromUtf8 } from '@opp/core';
import type { OppKeyBackup } from '@opp/core';

export interface KeyBackupPlain {
  keys: { key_id: string; alg: 'Ed25519'; private_key: string }[];
}

export interface KdfParams {
  m_kib: number;
  t: number;
  p: number;
}

export const DEFAULT_KDF: KdfParams = { m_kib: 65536, t: 3, p: 1 };

function aad(publisherId: string, schema: string): Uint8Array {
  return utf8(publisherId + schema);
}

export function deriveBackupKey(password: string, salt: Uint8Array, params: KdfParams = DEFAULT_KDF): Uint8Array {
  return argon2id(utf8(password), salt, { m: params.m_kib, t: params.t, p: params.p, dkLen: 32 });
}

export interface SealOptions {
  password: string;
  publisherId: string;
  privateKey: Uint8Array;
  keyId: string;
  repoUrls?: string[];
  createdAt: string;
  /** 测试时可调低 KDF 参数；生产固定为 DEFAULT_KDF */
  kdf?: KdfParams;
}

/** 生成 .oppkey（加密身份备份，opp.keybackup/1.0.0）。 */
export function sealKeyBackup(opts: SealOptions): OppKeyBackup {
  const kdf = opts.kdf ?? DEFAULT_KDF;
  const salt = randomBytes(16);
  const nonce = randomBytes(24);
  const key = deriveBackupKey(opts.password, salt, kdf);
  const plain: KeyBackupPlain = {
    keys: [{ key_id: opts.keyId, alg: 'Ed25519', private_key: toBase64Url(opts.privateKey) }],
  };
  const cipher = xchacha20poly1305(key, nonce, aad(opts.publisherId, 'opp.keybackup/1.0.0'));
  const ciphertext = cipher.encrypt(utf8(JSON.stringify(plain)));
  return {
    schema: 'opp.keybackup/1.0.0',
    publisher_id: opts.publisherId,
    repo_urls: opts.repoUrls ?? [],
    created_at: opts.createdAt,
    kdf: 'argon2id',
    kdf_params: { salt: toBase64Url(salt), ...kdf },
    cipher: 'xchacha20poly1305',
    nonce: toBase64Url(nonce),
    ciphertext: toBase64Url(ciphertext),
  };
}

export function openKeyBackup(backup: OppKeyBackup, password: string): KeyBackupPlain {
  if (backup.schema !== 'opp.keybackup/1.0.0') throw new Error('OPP.KEYBACKUP_SCHEMA');
  if (backup.kdf !== 'argon2id' || backup.cipher !== 'xchacha20poly1305') throw new Error('OPP.KEYBACKUP_ALGO');
  const salt = fromBase64Url(backup.kdf_params.salt);
  const nonce = fromBase64Url(backup.nonce);
  const key = deriveBackupKey(password, salt, {
    m_kib: backup.kdf_params.m_kib,
    t: backup.kdf_params.t,
    p: backup.kdf_params.p,
  });
  try {
    const cipher = xchacha20poly1305(key, nonce, aad(backup.publisher_id, backup.schema));
    const plain = cipher.decrypt(fromBase64Url(backup.ciphertext));
    const parsed = JSON.parse(fromUtf8(plain)) as KeyBackupPlain;
    if (!parsed || !Array.isArray(parsed.keys)) throw new Error('OPP.KEYBACKUP_FORMAT');
    return parsed;
  } catch {
    throw new Error('OPP.KEYBACKUP_BAD_PASSWORD');
  }
}
