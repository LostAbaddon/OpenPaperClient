import { describe, expect, it } from 'vitest';
import { deriveKeyId, verifyFile, verifyPublisher, toBase64Url, fromBase64Url } from '@opp/core';
import {
  approveDeviceRequest,
  authorizeMember,
  buildPublisher,
  createDeviceRequest,
  emptySkeletonFiles,
  generateLocalKey,
  openKeyBackup,
  revokeKey,
  sealKeyBackup,
  verifyDeviceRequest,
} from '../src/index';

const NOW = '2026-02-01T00:00:00Z';
const LOW_KDF = { m_kib: 1024, t: 1, p: 1 };

describe('身份生成与备份', () => {
  it('buildPublisher：id = keys[0].key_id，自签且可验', () => {
    const k = generateLocalKey();
    const pub = buildPublisher(k, { displayName: 'Alice', now: NOW });
    expect(pub.id).toBe(k.keyId);
    expect(pub.keys[0].key_id).toBe(k.keyId);
    expect(verifyPublisher(pub).status).toBe('signed');
    expect(deriveKeyId(fromBase64Url(pub.keys[0].public_key))).toBe(k.keyId);
  });

  it('.oppkey 加密导出与导入；错误口令失败', () => {
    const k = generateLocalKey();
    const backup = sealKeyBackup({ password: 'correct horse battery', publisherId: k.keyId, privateKey: k.privateKey, keyId: k.keyId, createdAt: NOW, kdf: LOW_KDF });
    expect(backup.schema).toBe('opp.keybackup/1.0.0');
    expect(backup.cipher).toBe('xchacha20poly1305');
    expect(backup.ciphertext).not.toContain(toBase64Url(k.privateKey));
    const opened = openKeyBackup(backup, 'correct horse battery');
    expect(opened.keys[0].key_id).toBe(k.keyId);
    expect(opened.keys[0].private_key).toBe(toBase64Url(k.privateKey));
    expect(() => openKeyBackup(backup, 'wrong')).toThrow('OPP.KEYBACKUP_BAD_PASSWORD');
  });

  it('空仓库骨架三文件：签名合法且 id 一致', () => {
    const k = generateLocalKey();
    const pub = buildPublisher(k, { displayName: 'A', now: NOW });
    const sk = emptySkeletonFiles(k, NOW);
    expect(verifyFile(sk.papers, pub).status).toBe('signed');
    expect(verifyFile(sk.reviews, pub).status).toBe('signed');
    expect(verifyFile(sk.claims, pub).status).toBe('signed');
    expect(sk.papers.entries).toEqual([]);
    expect(sk.reviews.reviews).toEqual([]);
    expect(sk.claims.records).toEqual([]);
  });
});

describe('设备授权', () => {
  it('请求 → 校验 → 批准 → 新钥可签，TOFU 视为 key_rotated 材料', () => {
    const oldKey = generateLocalKey();
    const newKey = generateLocalKey();
    const publisher = buildPublisher(oldKey, { displayName: 'Alice', now: NOW });
    const req = createDeviceRequest({ publisherId: publisher.id, oldKeyId: oldKey.keyId, newKey, deviceName: 'iPhone', at: '2026-03-01T00:00:00Z' });
    expect(verifyDeviceRequest(req, publisher).ok).toBe(true);
    const next = approveDeviceRequest({ req, publisher, signer: oldKey, now: '2026-03-01T00:00:00Z' });
    expect(next.keys.length).toBe(2);
    expect(next.rotations?.length).toBe(1);
    expect(verifyPublisher(next).status).toBe('signed');
    // 新钥签的文件被接受
    const file = emptySkeletonFiles(newKey, '2026-03-02T00:00:00Z');
    expect(verifyFile(file.papers, next).status).toBe('signed');
  });

  it('篡改请求（改 device_name / 换公钥）→ 校验失败', () => {
    const oldKey = generateLocalKey();
    const newKey = generateLocalKey();
    const other = generateLocalKey();
    const publisher = buildPublisher(oldKey, { displayName: 'Alice', now: NOW });
    const req = createDeviceRequest({ publisherId: publisher.id, oldKeyId: oldKey.keyId, newKey, deviceName: 'iPhone', at: '2026-03-01T00:00:00Z' });
    expect(verifyDeviceRequest({ ...req, new_key_id: other.keyId }, publisher).ok).toBe(false);
    expect(verifyDeviceRequest({ ...req, public_key: toBase64Url(other.publicKey) }, publisher).ok).toBe(false);
    expect(verifyDeviceRequest({ ...req, at: '2026-03-02T00:00:00Z' }, publisher).ok).toBe(false);
    expect(verifyDeviceRequest({ ...req, publisher_id: 'k_0000000000000000' }, publisher).ok).toBe(false);
  });

  it('撤销设备后该钥签的文件 → SIG_REVOKED', () => {
    const oldKey = generateLocalKey();
    const newKey = generateLocalKey();
    const publisher = buildPublisher(oldKey, { displayName: 'Alice', now: NOW });
    const req = createDeviceRequest({ publisherId: publisher.id, oldKeyId: oldKey.keyId, newKey, deviceName: 'iPhone', at: '2026-03-01T00:00:00Z' });
    let next = approveDeviceRequest({ req, publisher, signer: oldKey, now: '2026-03-01T00:00:00Z' });
    next = revokeKey({ publisher: next, signer: oldKey, keyId: newKey.keyId, reason: 'lost device', at: '2026-04-01T00:00:00Z', now: '2026-04-01T00:00:00Z' });
    expect(verifyPublisher(next).status).toBe('signed');
    const file = emptySkeletonFiles(newKey, '2026-04-02T00:00:00Z');
    expect(verifyFile(file.papers, next)).toMatchObject({ status: 'invalid', reasons: ['SIG_REVOKED'] });
  });
});

describe('机构成员', () => {
  it('主密钥授权成员后可签；成员名字被改则授权失效', () => {
    const master = generateLocalKey();
    const member = generateLocalKey();
    const publisher = buildPublisher(master, { displayName: 'Lab', kind: 'organization', now: NOW, organization: { ror: null, domains: ['lab.example.org'] } });
    const next = authorizeMember({ publisher, master, memberKeyId: member.keyId, memberPublicKey: member.publicKey, name: 'Bob', role: 'publisher', at: '2026-02-02T00:00:00Z', now: '2026-02-02T00:00:00Z' });
    expect(verifyPublisher(next).status).toBe('signed');
    const file = emptySkeletonFiles(member, '2026-02-03T00:00:00Z');
    expect(verifyFile(file.papers, next).status).toBe('signed');
    const tampered = { ...next, members: [{ ...next.members![0], name: 'Mallory' }] };
    expect(verifyFile(file.papers, tampered).reasons).toContain('MEMBER_UNAUTHORIZED');
  });
});
