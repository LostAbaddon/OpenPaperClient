import { describe, expect, it } from 'vitest';
import {
  buildAliasSets,
  checkTofu,
  classifyClaims,
  evidenceVerifiable,
  signPayload,
  memberAuthPayload,
  type ClaimObservation,
  type IdentityPin,
  type PublisherFile,
  type PublisherKey,
} from '../src/index';
import { makeKey, makePublisher, toB64 } from './helpers';

describe('TOFU 密钥钉住', () => {
  it('首次见到 → 钉住 id 与全部 keys，无标记', () => {
    const { publisher } = makePublisher();
    const r = checkTofu(null, publisher, '2026-01-01T00:00:00Z');
    expect(r.identity_changed).toBe(false);
    expect(r.flags).toEqual([]);
    expect(r.pinned_id).toBe(publisher.id);
    expect(r.next_known_keys).toEqual([publisher.id]);
  });

  it('id 变了 → identity_changed', () => {
    const a = makePublisher();
    const b = makePublisher();
    const pin: IdentityPin = { repo_url: 'r', pinned_id: a.publisher.id, known_keys: [a.publisher.id], pinned_at: '2026-01-01T00:00:00Z' };
    const r = checkTofu(pin, b.publisher, '2026-02-01T00:00:00Z');
    expect(r.identity_changed).toBe(true);
    expect(r.flags).toContain('identity_changed');
  });

  it('新钥有有效双签 → key_rotated 并记入 known_keys', () => {
    const oldK = makeKey().key;
    const newK = makeKey().key;
    const at = '2026-02-01T00:00:00Z';
    const payload = { old_key_id: oldK.keyId, new_key_id: newK.keyId, at };
    const pub: PublisherFile = {
      schema: 'opp.publisher/1.0.0',
      id: oldK.keyId,
      kind: 'individual',
      display_name: 'X',
      issued_at: at,
      keys: [
        { key_id: oldK.keyId, alg: 'Ed25519', public_key: toB64(oldK.publicKey), valid_from: '2026-01-01T00:00:00Z', valid_until: null },
        { key_id: newK.keyId, alg: 'Ed25519', public_key: toB64(newK.publicKey), valid_from: at, valid_until: null },
      ],
      rotations: [
        {
          ...payload,
          sig_old: signPayload(payload, oldK.privateKey, oldK.keyId),
          sig_new: signPayload(payload, newK.privateKey, newK.keyId),
        },
      ],
      revoked_keys: [],
    };
    const pin: IdentityPin = { repo_url: 'r', pinned_id: oldK.keyId, known_keys: [oldK.keyId], pinned_at: '2026-01-01T00:00:00Z' };
    const r = checkTofu(pin, pub, at);
    expect(r.flags).toContain('key_rotated');
    expect(r.next_known_keys).toContain(newK.keyId);
    expect(r.next_known_keys).toContain(oldK.keyId);
  });

  it('新钥没有背书 → key_history_broken；旧钥消失 → key_history_broken', () => {
    const a = makePublisher();
    const b = makePublisher();
    const pin: IdentityPin = { repo_url: 'r', pinned_id: a.publisher.id, known_keys: [a.publisher.id], pinned_at: '2026-01-01T00:00:00Z' };
    // 同 id，多了一把无背书钥匙
    const extra = makeKey();
    const keyWithExtra: PublisherFile = {
      ...a.publisher,
      keys: [...a.publisher.keys, extra.pub],
    };
    const r = checkTofu(pin, keyWithExtra, '2026-02-01T00:00:00Z');
    expect(r.flags).toContain('key_history_broken');

    // 旧钥被删掉（只剩新钥匙，同 id 不可能，用 keys 清空 + 另一把伪造）
    const forged: PublisherFile = { ...a.publisher, keys: [b.publisher.keys[0]], id: a.publisher.id };
    const r2 = checkTofu(pin, forged, '2026-02-01T00:00:00Z');
    expect(r2.flags).toContain('key_history_broken');
  });

  it('机构成员：有效成员授权 → key_added_member', () => {
    const master = makeKey().key;
    const member = makeKey().key;
    const at = '2026-02-01T00:00:00Z';
    const fields = { key_id: member.keyId, name: 'Alice', role: 'publisher' as const, valid_from: at, valid_until: null };
    const authorized_by = signPayload(memberAuthPayload(fields), master.privateKey, master.keyId);
    const keys: PublisherKey[] = [
      { key_id: master.keyId, alg: 'Ed25519', public_key: toB64(master.publicKey), valid_from: '2026-01-01T00:00:00Z', valid_until: null },
      { key_id: member.keyId, alg: 'Ed25519', public_key: toB64(member.publicKey), valid_from: at, valid_until: null },
    ];
    const org: PublisherFile = {
      schema: 'opp.publisher/1.0.0',
      id: master.keyId,
      kind: 'organization',
      display_name: 'Lab',
      issued_at: at,
      keys,
      members: [{ ...fields, authorized_by }],
      rotations: [],
      revoked_keys: [],
    };
    const pin: IdentityPin = { repo_url: 'r', pinned_id: master.keyId, known_keys: [master.keyId], pinned_at: '2026-01-01T00:00:00Z' };
    const r = checkTofu(pin, org, at);
    expect(r.flags).toContain('key_added_member');
    expect(r.next_known_keys).toContain(member.keyId);
  });
});

describe('认领评级', () => {
  const paper = { entry_id: 'e1', paper_id: 'arxiv:2401.01234', entry: { authors: [{ name: 'Wei Zhang', orcid: '0000-0001-2345-6789', identities: [{ host: 'github', username: 'zhangwei' }] }] } as never };
  const baseClaim = {
    record_id: 'c1',
    kind: 'claim' as const,
    paper_id: 'arxiv:2401.01234',
    claimant: { name: 'Wei Zhang', orcid: '0000-0001-2345-6789', accounts: [{ host: 'github', username: 'zhangwei' }] },
    author_position: 1,
    evidence: [{ type: 'orcid_record', url: 'https://orcid.org/0000-0001-2345-6789' }],
    created_at: '2026-02-01T00:00:00Z',
  };
  const obs = (record: unknown, sign_state: 'signed' | 'unsigned' = 'signed', publisher_id = 'pub1', repo_url = 'https://github.com/a/b'): ClaimObservation => ({
    publisher_id,
    repo_url,
    record: record as never,
    sign_state,
  });

  it('signed + 证据 + 人对得上 → verified', () => {
    const v = classifyClaims([obs(baseClaim)], [paper]);
    expect(v[0].grade).toBe('verified');
  });

  it('未签名 claim → unsigned_claim，不得 verified', () => {
    const v = classifyClaims([obs(baseClaim, 'unsigned')], [paper]);
    expect(v[0].grade).toBe('unsigned_claim');
  });

  it('签名但无证据 → self_asserted', () => {
    const v = classifyClaims([obs({ ...baseClaim, evidence: [] })], [paper]);
    expect(v[0].grade).toBe('self_asserted');
  });

  it('有验证证据但对不上 → claim_mismatch', () => {
    const v = classifyClaims([obs({ ...baseClaim, claimant: { orcid: '0000-0002-1825-0097' } })], [paper]);
    expect(v[0].grade).toBe('claim_mismatch');
  });

  it('author_position 越界 → claim_mismatch', () => {
    const v = classifyClaims([obs({ ...baseClaim, author_position: 2 })], [paper]);
    expect(v[0].grade).toBe('claim_mismatch');
  });

  it('没有观测到的条目 → claim_mismatch（无法核对）', () => {
    const v = classifyClaims([obs(baseClaim)], []);
    expect(v[0].grade).toBe('claim_mismatch');
  });

  it('两个不同身份认领同一位置 → conflict', () => {
    const other = {
      ...baseClaim,
      record_id: 'c2',
      claimant: { name: 'Other', accounts: [{ host: 'github', username: 'other' }] },
    };
    const v = classifyClaims([obs(baseClaim), obs(other, 'signed', 'pub2', 'https://github.com/c/d')], [paper]);
    expect(v.map((x) => x.grade)).toEqual(['conflict', 'conflict']);
  });

  it('revocation 撤销 claim → revoked', () => {
    const rev = { record_id: 'r1', kind: 'revocation', claim_id: 'c1', created_at: '2026-02-02T00:00:00Z' };
    const v = classifyClaims([obs(baseClaim), obs(rev)], [paper]);
    expect(v[0].grade).toBe('revoked');
  });

  it('账号 host + username 匹配也算对得上', () => {
    const v = classifyClaims([obs({ ...baseClaim, claimant: { accounts: [{ host: 'github', username: 'zhangwei' }] } })], [paper]);
    expect(v[0].grade).toBe('verified');
  });

  it('证据形式条件', () => {
    expect(evidenceVerifiable([{ type: 'orcid_record', url: 'https://orcid.org/0000-0001-2345-6789' }], baseClaim as never)).toBe(true);
    expect(evidenceVerifiable([{ type: 'account_file', url: 'https://github.com/zhangwei/claims/blob/main/c1.md' }], { ...baseClaim, record_id: 'c1' } as never)).toBe(true);
    expect(evidenceVerifiable([{ type: 'email_domain', domain: 'uni.edu' }], baseClaim as never)).toBe(true);
    expect(evidenceVerifiable([{ type: 'other' }], baseClaim as never)).toBe(false);
  });
});

describe('别名并集', () => {
  const mk = (paper_id: string, over: Record<string, unknown> = {}) => ({
    paper_id,
    entry_id: `e_${paper_id}`,
    repo_url: 'https://github.com/a/b',
    publisher_id: 'pub1',
    sign_state: 'signed' as const,
    entry: {},
    ...over,
  });

  it('同一 versions[] 里的 DOI 与 arXiv 合并为一个实体', () => {
    const r = buildAliasSets([
      mk('arxiv:2401.01234', {
        entry: { versions: [{ stage: 'preprint', arxiv: '2401.01234' }, { stage: 'published', doi: '10.1000/xyz' }] },
        is_verified_author: true,
      }),
    ]);
    const set = r.sets.get('arxiv:2401.01234')!;
    expect(set).toEqual(['arxiv:2401.01234', 'doi:10.1000/xyz']);
    expect(r.entityOf.get('doi:10.1000/xyz')).toBe('arxiv:2401.01234');
    expect(r.unverified).not.toContain('arxiv:2401.01234');
  });

  it('两个不同 DOI → alias_conflict，不合并', () => {
    const r = buildAliasSets([
      mk('arxiv:2401.01234', {
        entry: { versions: [{ stage: 'published', doi: '10.1000/aaa' }, { stage: 'published', doi: '10.1000/bbb' }] },
        is_verified_author: true,
      }),
    ]);
    expect(r.conflicts.length).toBe(1);
    expect(r.sets.get('arxiv:2401.01234')).toEqual(['arxiv:2401.01234']);
    expect(r.sets.get('doi:10.1000/aaa')).toEqual(['doi:10.1000/aaa']);
  });

  it('非已认证作者桥接 → alias_unverified（仍合并）', () => {
    const r = buildAliasSets([
      mk('arxiv:2401.01234', {
        entry: { versions: [{ stage: 'published', doi: '10.1000/xyz' }] },
        is_verified_author: false,
      }),
    ]);
    expect(r.sets.get('arxiv:2401.01234')).toEqual(['arxiv:2401.01234', 'doi:10.1000/xyz']);
    expect(r.unverified).toContain('arxiv:2401.01234');
  });

  it('unsigned 条目的 versions[] 不引入别名', () => {
    const r = buildAliasSets([
      mk('arxiv:2401.01234', { sign_state: 'unsigned', entry: { versions: [{ stage: 'published', doi: '10.1000/xyz' }] } }),
    ]);
    expect(r.sets.get('arxiv:2401.01234')).toEqual(['arxiv:2401.01234']);
    expect(r.entityOf.has('doi:10.1000/xyz')).toBe(false);
  });

  it('两个条目各自声明同一 DOI → 合并', () => {
    const r = buildAliasSets([
      mk('arxiv:2401.01234', { entry: { versions: [{ stage: 'published', doi: '10.1000/xyz' }] }, is_verified_author: true }),
      mk('doi:10.1000/xyz', { entry: {}, is_verified_author: true }),
    ]);
    expect(r.sets.get('arxiv:2401.01234')).toEqual(['arxiv:2401.01234', 'doi:10.1000/xyz']);
  });
});
