import * as ed from '@noble/ed25519';
import { sha512 } from '@noble/hashes/sha2.js';
import { canonicalizeJson, withoutSig } from './canonical';
import { fromBase64Url, isRfc3339Utc, sha256Bytes, toBase64Url, utf8 } from './util';
import type {
  Member,
  PublisherFile,
  PublisherKey,
  RevokedKey,
  Rotation,
  Sig,
  VerifyResult,
} from './types';

// 让 Ed25519 走同步 API（RFC 8032 标准形，context 为空）
(ed.hashes as { sha512?: typeof sha512 }).sha512 = sha512;

export interface KeyPair {
  privateKey: Uint8Array;
  publicKey: Uint8Array;
  keyId: string;
}

export function getPublicKey(privateKey: Uint8Array): Uint8Array {
  return ed.getPublicKey(privateKey);
}

export function generateKeyPair(): KeyPair {
  const privateKey = ed.utils.randomSecretKey();
  const publicKey = ed.getPublicKey(privateKey);
  return { privateKey, publicKey, keyId: deriveKeyId(publicKey) };
}

/** key_id = "k_" + base64url(SHA-256(32 字节公钥)).slice(0, 16) */
export function deriveKeyId(publicKey: Uint8Array): string {
  return 'k_' + toBase64Url(sha256Bytes(publicKey)).slice(0, 16);
}

export function signBytes(message: Uint8Array, privateKey: Uint8Array): Uint8Array {
  return ed.sign(message, privateKey);
}

export function verifyBytes(signature: Uint8Array, message: Uint8Array, publicKey: Uint8Array): boolean {
  try {
    return ed.verify(signature, message, publicKey);
  } catch {
    return false;
  }
}

/** 对给定 payload 的 JCS 字节签名（payload 原样，不做去 sig 处理）。 */
export function signPayload(payload: unknown, privateKey: Uint8Array, keyId: string): Sig {
  const value = signBytes(canonicalizeJson(payload), privateKey);
  return { alg: 'Ed25519', key_id: keyId, value: toBase64Url(value) };
}

/** 对文件签名：去掉顶层 sig 后整个对象的 JCS 字节。返回带 sig 的新对象。 */
export function signFile<T extends object>(file: T, privateKey: Uint8Array, keyId: string): T & { sig: Sig } {
  const payload = withoutSig(file as { sig?: unknown });
  const sig = signPayload(payload, privateKey, keyId);
  return { ...(file as object), sig } as T & { sig: Sig };
}

export function sigBytes(sig: Sig): Uint8Array {
  return fromBase64Url(sig.value);
}

export function keyPublicBytes(key: PublisherKey): Uint8Array {
  return fromBase64Url(key.public_key);
}

function checkSigShape(sig: unknown): sig is Sig {
  return (
    !!sig &&
    typeof sig === 'object' &&
    (sig as Sig).alg === 'Ed25519' &&
    typeof (sig as Sig).key_id === 'string' &&
    typeof (sig as Sig).value === 'string'
  );
}

/** 校验一条对 payload 的签名（用给定公钥）。 */
export function verifyPayloadSig(payload: unknown, sig: Sig, publicKey: Uint8Array): boolean {
  if (!checkSigShape(sig)) return false;
  try {
    return verifyBytes(sigBytes(sig), canonicalizeJson(payload), publicKey);
  } catch {
    return false;
  }
}

export function rotationPayload(rot: Pick<Rotation, 'old_key_id' | 'new_key_id' | 'at'>) {
  return { old_key_id: rot.old_key_id, new_key_id: rot.new_key_id, at: rot.at };
}

/** 一条轮换记录是否有效：旧钥、新钥都对 {old_key_id,new_key_id,at} 的 JCS 字节签了名，且两把钥匙都在 keys[]。 */
export function isValidRotation(rot: Rotation, keys: PublisherKey[]): boolean {
  const oldKey = keys.find((k) => k.key_id === rot.old_key_id);
  const newKey = keys.find((k) => k.key_id === rot.new_key_id);
  if (!oldKey || !newKey) return false;
  const payload = rotationPayload(rot);
  const okOld = rot.sig_old?.key_id === rot.old_key_id && verifyPayloadSig(payload, rot.sig_old, keyPublicBytes(oldKey));
  const okNew = rot.sig_new?.key_id === rot.new_key_id && verifyPayloadSig(payload, rot.sig_new, keyPublicBytes(newKey));
  return okOld && okNew;
}

export function memberAuthPayload(m: Pick<Member, 'key_id' | 'name' | 'role' | 'valid_from' | 'valid_until'>) {
  return { key_id: m.key_id, name: m.name, role: m.role, valid_from: m.valid_from, valid_until: m.valid_until };
}

/** 成员授权是否有效：authorized_by 是主密钥（keys[0]）对成员字段 JCS 字节的签名，且成员钥匙在 keys[] 中。 */
export function isValidMember(m: Member, masterKey: PublisherKey | undefined): boolean {
  if (!masterKey) return false;
  if (!checkSigShape(m.authorized_by)) return false;
  if (m.authorized_by.key_id !== masterKey.key_id) return false;
  return verifyPayloadSig(memberAuthPayload(m), m.authorized_by, keyPublicBytes(masterKey));
}

function timeInRange(t: string, from: string, until: string | null): boolean {
  if (!isRfc3339Utc(t) || !isRfc3339Utc(from)) return false;
  if (t < from) return false;
  if (until !== null && until !== undefined) {
    if (!isRfc3339Utc(until) || t > until) return false;
  }
  return true;
}

/**
 * 文件验签（协议 §3.4）。
 * 顺序：无 sig → unsigned；alg；key_id 在 keys[]；未撤销；有效期；机构成员授权；JCS 验签。
 */
export function verifyFile(
  file: { sig?: Sig; issued_at?: string },
  publisher: PublisherFile,
  _opts: { now?: string } = {},
): VerifyResult {
  const sig = file.sig;
  if (!sig) return { status: 'unsigned', reasons: [] };
  if (sig.alg !== 'Ed25519') return { status: 'invalid', reasons: ['SIG_ALG'] };
  const key = publisher.keys?.find((k) => k.key_id === sig.key_id);
  if (!key) return { status: 'invalid', reasons: ['SIG_UNKNOWN_KEY'] };
  if ((publisher.revoked_keys ?? []).some((r: RevokedKey) => r.key_id === sig.key_id)) {
    return { status: 'invalid', reasons: ['SIG_REVOKED'] };
  }
  const issued = file.issued_at;
  if (typeof issued !== 'string' || !timeInRange(issued, key.valid_from, key.valid_until)) {
    return { status: 'invalid', reasons: ['OUTSIDE_VALIDITY'] };
  }
  if (publisher.kind === 'organization') {
    const master = publisher.keys?.[0];
    const isMaster = master && sig.key_id === master.key_id;
    const member = (publisher.members ?? []).find((m) => m.key_id === sig.key_id);
    const memberOk =
      !!member &&
      isValidMember(member, master) &&
      (member.valid_from <= issued && (member.valid_until === null || member.valid_until === undefined || issued <= member.valid_until));
    if (!isMaster && !memberOk) return { status: 'invalid', reasons: ['MEMBER_UNAUTHORIZED'] };
  }
  try {
    const bytes = canonicalizeJson(withoutSig(file));
    if (!verifyBytes(sigBytes(sig), bytes, keyPublicBytes(key))) {
      return { status: 'invalid', reasons: ['SIG_BAD'] };
    }
  } catch {
    return { status: 'invalid', reasons: ['SIG_BAD'] };
  }
  return { status: 'signed', reasons: [], keyId: sig.key_id };
}

export interface PublisherCheck extends VerifyResult {
  structure: string[];
  rotationsValid: boolean;
  membersValid: boolean;
}

/**
 * 校验 publisher.json 自身（协议 §4）：
 * schema、id === keys[0].key_id、keys 非空、自签有效、rotations 双签有效。
 */
export function verifyPublisher(publisher: PublisherFile): PublisherCheck {
  const structure: string[] = [];
  if (!publisher || publisher.schema !== 'opp.publisher/1.0.0') structure.push('PUBLISHER_SCHEMA');
  if (!Array.isArray(publisher?.keys) || publisher.keys.length === 0) structure.push('PUBLISHER_KEYS_EMPTY');
  else if (publisher.id !== publisher.keys[0].key_id) structure.push('PUBLISHER_ID_MISMATCH');
  const base = verifyFile(publisher, publisher);
  let rotationsValid = true;
  for (const rot of publisher.rotations ?? []) {
    if (!isValidRotation(rot, publisher.keys ?? [])) rotationsValid = false;
  }
  let membersValid = true;
  for (const m of publisher.members ?? []) {
    if (!isValidMember(m, publisher.keys?.[0])) membersValid = false;
  }
  const reasons = [...base.reasons];
  if (!rotationsValid) reasons.push('ROTATION_INVALID');
  if (!membersValid) reasons.push('MEMBER_AUTH_INVALID');
  if (base.status === 'unsigned') reasons.push('PUBLISHER_UNSIGNED');
  const ok = structure.length === 0 && base.status === 'signed' && rotationsValid && membersValid;
  return {
    status: ok ? 'signed' : structure.length ? 'invalid' : base.status === 'unsigned' ? 'unsigned' : 'invalid',
    reasons: [...new Set(reasons)],
    keyId: base.keyId,
    structure,
    rotationsValid,
    membersValid,
  };
}

/** 机构域名核验文件内容检查：{"publisher_ids": ["k_…"]} 含本 id 则 verified_org。 */
export function checkOrgVerificationDoc(doc: unknown, id: string): boolean {
  if (!doc || typeof doc !== 'object') return false;
  const ids = (doc as { publisher_ids?: unknown }).publisher_ids;
  return Array.isArray(ids) && ids.includes(id);
}

export function defaultOrgVerificationUrl(publisher: PublisherFile): string | null {
  const domains = publisher.organization?.domains ?? [];
  if (publisher.organization?.verification_url) return publisher.organization.verification_url;
  if (domains.length === 0) return null;
  return `https://${domains[0]}/.well-known/opp.json`;
}

/** 用字符串签名（内部小工具，便于测试向量）。 */
export function signString(text: string, privateKey: Uint8Array): string {
  return toBase64Url(signBytes(utf8(text), privateKey));
}
