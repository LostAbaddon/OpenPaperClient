import {
  deriveKeyId,
  signPayload,
  signFile,
  verifyPayloadSig,
  fromBase64Url,
  toBase64Url,
  isValidMember,
  type DeviceRequest,
  type Member,
  type PublisherFile,
  type PublisherKey,
  type Rotation,
  type Sig,
} from '@opp/core';

export interface LocalKey {
  keyId: string;
  privateKey: Uint8Array;
  publicKey: Uint8Array;
}

/** 新设备生成授权请求文件（opp.devicerequest/1.0.0）。 */
export function createDeviceRequest(opts: {
  publisherId: string;
  oldKeyId: string;
  newKey: LocalKey;
  deviceName: string;
  at: string;
}): DeviceRequest {
  const payload = { old_key_id: opts.oldKeyId, new_key_id: opts.newKey.keyId, at: opts.at };
  const sig_new = signPayload(payload, opts.newKey.privateKey, opts.newKey.keyId);
  return {
    schema: 'opp.devicerequest/1.0.0',
    publisher_id: opts.publisherId,
    old_key_id: opts.oldKeyId,
    new_key_id: opts.newKey.keyId,
    public_key: toBase64Url(opts.newKey.publicKey),
    device_name: opts.deviceName,
    at: opts.at,
    sig_new,
  };
}

export interface DeviceRequestCheck {
  ok: boolean;
  reasons: string[];
}

/** 校验设备授权请求：key_id 与公钥对应、sig_new 有效、publisher_id 与 old_key_id 属于本机身份且未撤销。 */
export function verifyDeviceRequest(req: DeviceRequest, publisher: PublisherFile): DeviceRequestCheck {
  const reasons: string[] = [];
  if (req.schema !== 'opp.devicerequest/1.0.0') reasons.push('SCHEMA');
  if (req.publisher_id !== publisher.id) reasons.push('PUBLISHER_MISMATCH');
  let pubBytes: Uint8Array | null = null;
  try {
    pubBytes = fromBase64Url(req.public_key);
  } catch {
    reasons.push('PUBLIC_KEY_BAD');
  }
  if (pubBytes && deriveKeyId(pubBytes) !== req.new_key_id) reasons.push('KEY_ID_MISMATCH');
  if (pubBytes) {
    const payload = { old_key_id: req.old_key_id, new_key_id: req.new_key_id, at: req.at };
    const sigOk = req.sig_new?.key_id === req.new_key_id && verifyPayloadSig(payload, req.sig_new, pubBytes);
    if (!sigOk) reasons.push('SIG_NEW_BAD');
  }
  const oldKey = publisher.keys.find((k) => k.key_id === req.old_key_id);
  if (!oldKey) reasons.push('OLD_KEY_UNKNOWN');
  if (publisher.revoked_keys.some((r) => r.key_id === req.old_key_id)) reasons.push('OLD_KEY_REVOKED');
  return { ok: reasons.length === 0, reasons };
}

/** 旧设备批准请求：追加 rotations[] 与新公钥，重签 publisher.json。 */
export function approveDeviceRequest(opts: {
  req: DeviceRequest;
  publisher: PublisherFile;
  signer: LocalKey;
  now: string;
}): PublisherFile {
  const { req, publisher, signer, now } = opts;
  const check = verifyDeviceRequest(req, publisher);
  if (!check.ok) throw new Error('OPP.DEVICE_REQUEST_INVALID:' + check.reasons.join(','));
  if (publisher.revoked_keys.some((r) => r.key_id === req.old_key_id)) throw new Error('OPP.DEVICE_OLD_KEY_REVOKED');
  if (publisher.keys.some((k) => k.key_id === req.new_key_id)) throw new Error('OPP.DEVICE_KEY_EXISTS');
  const payload = { old_key_id: req.old_key_id, new_key_id: req.new_key_id, at: req.at };
  const sig_old = signPayload(payload, signer.privateKey, signer.keyId);
  const rotation: Rotation = {
    old_key_id: req.old_key_id,
    new_key_id: req.new_key_id,
    at: req.at,
    sig_old,
    sig_new: req.sig_new,
  };
  const newKey: PublisherKey = {
    key_id: req.new_key_id,
    alg: 'Ed25519',
    public_key: req.public_key,
    valid_from: req.at,
    valid_until: null,
  };
  const next: PublisherFile = {
    ...publisher,
    issued_at: now,
    keys: [...publisher.keys, newKey],
    rotations: [...(publisher.rotations ?? []), rotation],
  };
  delete (next as { sig?: Sig }).sig;
  return signFile(next, signer.privateKey, signer.keyId);
}

/** 机构：主密钥授权一名成员。 */
export function authorizeMember(opts: {
  publisher: PublisherFile;
  master: LocalKey;
  memberKeyId: string;
  memberPublicKey: Uint8Array;
  name: string;
  role: Member['role'];
  at: string;
  validUntil?: string | null;
  now: string;
}): PublisherFile {
  const fields = {
    key_id: opts.memberKeyId,
    name: opts.name,
    role: opts.role,
    valid_from: opts.at,
    valid_until: opts.validUntil ?? null,
  };
  const authorized_by = signPayload(fields, opts.master.privateKey, opts.master.keyId);
  const member: Member = { ...fields, authorized_by };
  const newKey: PublisherKey = {
    key_id: opts.memberKeyId,
    alg: 'Ed25519',
    public_key: toBase64Url(opts.memberPublicKey),
    valid_from: opts.at,
    valid_until: opts.validUntil ?? null,
  };
  const next: PublisherFile = {
    ...opts.publisher,
    issued_at: opts.now,
    keys: [...opts.publisher.keys.filter((k) => k.key_id !== opts.memberKeyId), newKey],
    members: [...(opts.publisher.members ?? []), member],
  };
  delete (next as { sig?: Sig }).sig;
  return signFile(next, opts.master.privateKey, opts.master.keyId);
}

/** 撤销某把密钥（写 revoked_keys[] 并用另一把有效密钥重签）。 */
export function revokeKey(opts: {
  publisher: PublisherFile;
  signer: LocalKey;
  keyId: string;
  reason: string;
  at: string;
  now: string;
}): PublisherFile {
  if (opts.keyId === opts.signer.keyId) throw new Error('OPP.REVOKE_SELF');
  if (!opts.publisher.keys.some((k) => k.key_id === opts.keyId)) throw new Error('OPP.REVOKE_UNKNOWN_KEY');
  const next: PublisherFile = {
    ...opts.publisher,
    issued_at: opts.now,
    revoked_keys: [...opts.publisher.revoked_keys.filter((r) => r.key_id !== opts.keyId), { key_id: opts.keyId, revoked_at: opts.at, reason: opts.reason }],
  };
  delete (next as { sig?: Sig }).sig;
  return signFile(next, opts.signer.privateKey, opts.signer.keyId);
}

export function isMemberKey(publisher: PublisherFile, keyId: string): boolean {
  const m = (publisher.members ?? []).find((x) => x.key_id === keyId);
  return !!m && isValidMember(m, publisher.keys[0]);
}
