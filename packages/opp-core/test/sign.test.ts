import { describe, expect, it } from 'vitest';
import {
  deriveKeyId,
  generateKeyPair,
  isValidMember,
  isValidRotation,
  memberAuthPayload,
  rotationPayload,
  signFile,
  signPayload,
  verifyFile,
  verifyPublisher,
  type PublisherFile,
  type PublisherKey,
} from '../src/index';
import { makeKey, makePublisher, toB64 } from './helpers';

describe('key_id 与签名', () => {
  it('key_id = k_ + base64url(sha256(pub)).slice(0,16)，长 18', () => {
    const kp = generateKeyPair();
    expect(kp.keyId).toBe(deriveKeyId(kp.publicKey));
    expect(kp.keyId).toMatch(/^k_[A-Za-z0-9_-]{16}$/);
  });

  it('文件签名 → signed；改内容 → SIG_BAD', () => {
    const { publisher, key } = makePublisher();
    const file = { schema: 'opp.papers/1.0.0', id: publisher.id, issued_at: '2026-02-01T00:00:00Z', entries: [] as unknown[] };
    const signed = signFile(file, key.privateKey, key.keyId);
    const ok = verifyFile(signed, publisher);
    expect(ok.status).toBe('signed');
    expect(ok.keyId).toBe(key.keyId);
    const tampered = { ...signed, entries: [{ x: 1 }] };
    expect(verifyFile(tampered, publisher)).toMatchObject({ status: 'invalid', reasons: ['SIG_BAD'] });
  });

  it('无 sig → unsigned', () => {
    const { publisher } = makePublisher();
    expect(verifyFile({ issued_at: '2026-02-01T00:00:00Z' }, publisher).status).toBe('unsigned');
  });

  it('alg 非 Ed25519 → SIG_ALG；未知密钥 → SIG_UNKNOWN_KEY', () => {
    const { publisher } = makePublisher();
    const other = generateKeyPair();
    const base = { issued_at: '2026-02-01T00:00:00Z' };
    expect(verifyFile({ ...base, sig: { alg: 'RSA' as never, key_id: publisher.id, value: 'x' } }, publisher).reasons).toEqual(['SIG_ALG']);
    expect(verifyFile({ ...base, sig: { alg: 'Ed25519', key_id: other.keyId, value: 'x' } }, publisher).reasons).toEqual(['SIG_UNKNOWN_KEY']);
  });

  it('已撤销密钥 → SIG_REVOKED', () => {
    const { key, pub } = makeKey();
    const publisher: PublisherFile = {
      schema: 'opp.publisher/1.0.0',
      id: key.keyId,
      kind: 'individual',
      display_name: 'X',
      issued_at: '2026-01-01T00:00:00Z',
      keys: [pub],
      rotations: [],
      revoked_keys: [{ key_id: key.keyId, revoked_at: '2026-01-02T00:00:00Z', reason: 'test' }],
    };
    const signedPub = signFile(publisher, key.privateKey, key.keyId);
    const file = signFile({ issued_at: '2026-02-01T00:00:00Z', a: 1 }, key.privateKey, key.keyId);
    expect(verifyFile(file, signedPub).reasons).toEqual(['SIG_REVOKED']);
  });

  it('不在有效期 → OUTSIDE_VALIDITY', () => {
    const { key, pub } = makeKey();
    const pubWithEnd: PublisherKey = { ...pub, valid_until: '2026-01-15T00:00:00Z' };
    const publisher: PublisherFile = {
      schema: 'opp.publisher/1.0.0',
      id: key.keyId,
      kind: 'individual',
      display_name: 'X',
      issued_at: '2026-01-01T00:00:00Z',
      keys: [pubWithEnd],
      rotations: [],
      revoked_keys: [],
    };
    const signedPub = signFile(publisher, key.privateKey, key.keyId);
    const late = signFile({ issued_at: '2026-02-01T00:00:00Z', a: 1 }, key.privateKey, key.keyId);
    expect(verifyFile(late, signedPub).reasons).toEqual(['OUTSIDE_VALIDITY']);
    const ok = signFile({ issued_at: '2026-01-10T00:00:00Z', a: 1 }, key.privateKey, key.keyId);
    expect(verifyFile(ok, signedPub).status).toBe('signed');
  });
});

describe('轮换与多设备', () => {
  it('旧钥 + 新钥双签的 rotation 有效', () => {
    const oldK = generateKeyPair();
    const newK = generateKeyPair();
    const at = '2026-03-01T00:00:00Z';
    const payload = rotationPayload({ old_key_id: oldK.keyId, new_key_id: newK.keyId, at });
    const rot = {
      old_key_id: oldK.keyId,
      new_key_id: newK.keyId,
      at,
      sig_old: signPayload(payload, oldK.privateKey, oldK.keyId),
      sig_new: signPayload(payload, newK.privateKey, newK.keyId),
    };
    const keys: PublisherKey[] = [
      { key_id: oldK.keyId, alg: 'Ed25519', public_key: toB64(oldK.publicKey), valid_from: '2026-01-01T00:00:00Z', valid_until: null },
      { key_id: newK.keyId, alg: 'Ed25519', public_key: toB64(newK.publicKey), valid_from: at, valid_until: null },
    ];
    expect(isValidRotation(rot, keys)).toBe(true);
    // 伪造：缺 sig_new 或改 payload
    expect(isValidRotation({ ...rot, sig_new: { ...rot.sig_new, value: rot.sig_old.value } }, keys)).toBe(false);
    expect(isValidRotation({ ...rot, at: '2026-03-02T00:00:00Z' }, keys)).toBe(false);
    const publisher: PublisherFile = {
      schema: 'opp.publisher/1.0.0',
      id: oldK.keyId,
      kind: 'individual',
      display_name: 'X',
      issued_at: '2026-03-01T00:00:00Z',
      keys,
      rotations: [rot],
      revoked_keys: [],
    };
    const signedPub = signFile(publisher, oldK.privateKey, oldK.keyId);
    expect(verifyPublisher(signedPub).status).toBe('signed');
    // 用新钥签文件：signed
    const file = signFile({ issued_at: '2026-03-02T00:00:00Z', x: 1 }, newK.privateKey, newK.keyId);
    expect(verifyFile(file, signedPub).status).toBe('signed');
  });
});

describe('机构身份与成员授权', () => {
  function makeOrg() {
    const master = generateKeyPair();
    const member = generateKeyPair();
    const unauthorized = generateKeyPair();
    const at = '2026-01-05T00:00:00Z';
    const memberFields = { key_id: member.keyId, name: 'Alice', role: 'publisher' as const, valid_from: at, valid_until: null };
    const authorized_by = signPayload(memberAuthPayload(memberFields), master.privateKey, master.keyId);
    const publisher: PublisherFile = {
      schema: 'opp.publisher/1.0.0',
      id: master.keyId,
      kind: 'organization',
      display_name: 'Example Lab',
      organization: { ror: null, domains: ['lab.example.org'] },
      issued_at: at,
      keys: [
        { key_id: master.keyId, alg: 'Ed25519', public_key: toB64(master.publicKey), valid_from: at, valid_until: null },
        { key_id: member.keyId, alg: 'Ed25519', public_key: toB64(member.publicKey), valid_from: at, valid_until: null },
        { key_id: unauthorized.keyId, alg: 'Ed25519', public_key: toB64(unauthorized.publicKey), valid_from: at, valid_until: null },
      ],
      members: [{ ...memberFields, authorized_by }],
      rotations: [],
      revoked_keys: [],
    };
    return { publisher: signFile(publisher, master.privateKey, master.keyId), master, member, unauthorized };
  }

  it('主密钥可签；已授权成员可签；未授权成员 → MEMBER_UNAUTHORIZED', () => {
    const { publisher, master, member, unauthorized } = makeOrg();
    expect(verifyPublisher(publisher).status).toBe('signed');
    const byMaster = signFile({ issued_at: '2026-02-01T00:00:00Z', a: 1 }, master.privateKey, master.keyId);
    expect(verifyFile(byMaster, publisher).status).toBe('signed');
    const byMember = signFile({ issued_at: '2026-02-01T00:00:00Z', a: 1 }, member.privateKey, member.keyId);
    expect(verifyFile(byMember, publisher).status).toBe('signed');
    const byOther = signFile({ issued_at: '2026-02-01T00:00:00Z', a: 1 }, unauthorized.privateKey, unauthorized.keyId);
    expect(verifyFile(byOther, publisher)).toMatchObject({ status: 'invalid', reasons: ['MEMBER_UNAUTHORIZED'] });
    const m = publisher.members![0];
    expect(isValidMember(m, publisher.keys[0])).toBe(true);
  });

  it('篡改成员授权 → invalid publisher', () => {
    const { publisher } = makeOrg();
    const bad: PublisherFile = {
      ...publisher,
      members: [{ ...publisher.members![0], name: 'Mallory' }],
    };
    expect(verifyPublisher(bad).membersValid).toBe(false);
  });
});

describe('publisher.json 自检', () => {
  it('id ≠ keys[0].key_id → invalid', () => {
    const { publisher } = makePublisher();
    const bad = { ...publisher, id: 'k_0000000000000000' };
    const r = verifyPublisher(bad as PublisherFile);
    expect(r.status).toBe('invalid');
    expect(r.structure).toContain('PUBLISHER_ID_MISMATCH');
  });
  it('无签名 → unsigned', () => {
    const { publisher } = makePublisher();
    const { sig, ...unsigned } = publisher;
    expect(verifyPublisher(unsigned as PublisherFile).status).toBe('unsigned');
  });
  it('合法 publisher → signed 且无结构错误', () => {
    const { publisher } = makePublisher();
    const r = verifyPublisher(publisher);
    expect(r.status).toBe('signed');
    expect(r.structure).toEqual([]);
  });
});
