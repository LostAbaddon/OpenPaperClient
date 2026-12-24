import { describe, expect, it } from 'vitest';
import {
  authorsFromInput,
  buildClaimRecord,
  buildDisputeRecord,
  buildRevocationRecord,
  claimantMatchesAuthor,
  defaultEvidence,
  mergeClaims,
  parseAccountLines,
  parseAuthorsInput,
} from '../src/lib/claims';

describe('作者输入解析', () => {
  it('每行一位，可带 ORCID', () => {
    const a = parseAuthorsInput('Zhang Wei | 0000-0001-2345-6789\nLi Na');
    expect(a).toEqual([{ name: 'Zhang Wei', orcid: '0000-0001-2345-6789' }, { name: 'Li Na' }]);
  });

  it('ORCID 校验位不对时只取姓名', () => {
    expect(parseAuthorsInput('Zhang Wei | 0000-0001-2345-6780')).toEqual([{ name: 'Zhang Wei' }]);
  });

  it('兼容老的逗号写法（无竖线才按逗号拆）', () => {
    expect(parseAuthorsInput('Zhang Wei, Li Na')).toEqual([{ name: 'Zhang Wei' }, { name: 'Li Na' }]);
  });

  it('空行与分隔符被忽略', () => {
    expect(parseAuthorsInput('\n  \nA\n\nB ; C\n')).toEqual([{ name: 'A' }, { name: 'B' }, { name: 'C' }]);
  });

  it('authorsFromInput 产出 Entry.authors 结构', () => {
    expect(authorsFromInput('A | 0000-0001-2345-6789\nB')).toEqual([{ name: 'A', orcid: '0000-0001-2345-6789' }, { name: 'B' }]);
  });
});

describe('认领记录', () => {
  it('buildClaimRecord 带齐必填字段并可被签名', () => {
    const rec = buildClaimRecord({
      paperId: 'opp:sha256:abc',
      authorPosition: 1,
      claimantName: 'Zhang Wei',
      claimantOrcid: '0000-0001-2345-6789',
      now: '2026-12-24T10:00:00Z',
    });
    expect(rec.kind).toBe('claim');
    expect(rec.paper_id).toBe('opp:sha256:abc');
    expect(rec.author_position).toBe(1);
    expect(rec.claimant?.name).toBe('Zhang Wei');
    expect(rec.claimant?.orcid).toBe('0000-0001-2345-6789');
    expect(rec.evidence).toEqual([{ type: 'orcid_record', url: 'https://orcid.org/0000-0001-2345-6789' }]);
    expect(rec.created_at).toBe('2026-12-24T10:00:00Z');
    expect(rec.record_id).toMatch(/^c_/);
  });

  it('公开账号生成 account_file 证据', () => {
    const rec = buildClaimRecord({
      paperId: 'opp:sha256:abc',
      authorPosition: 2,
      claimantName: 'Li Na',
      claimantAccounts: [{ host: 'github.com', username: 'lina' }],
      now: '2026-12-24T10:00:00Z',
    });
    expect(rec.evidence).toEqual([{ type: 'account_file', url: 'https://github.com/lina', record_id: undefined }]);
  });

  it('defaultEvidence 保留 record_id', () => {
    expect(defaultEvidence({ accounts: [{ host: 'gitlab.com', username: 'x' }], recordId: 'c_1' })).toEqual([
      { type: 'account_file', url: 'https://gitlab.com/x', record_id: 'c_1' },
    ]);
  });

  it('claimantMatchesAuthor：ORCID 相同才匹配，账号同 host+username 也匹配', () => {
    const author = { name: 'Zhang Wei', orcid: '0000-0001-2345-6789', identities: [{ host: 'github.com', username: 'zw' }] };
    expect(claimantMatchesAuthor({ name: 'Zhang Wei', orcid: '0000-0001-2345-6789' }, author)).toBe(true);
    expect(claimantMatchesAuthor({ name: 'Zhang Wei', orcid: '0000-0002-1825-0097' }, author)).toBe(false);
    expect(claimantMatchesAuthor({ accounts: [{ host: 'GitHub.com', username: 'zw' }] }, author)).toBe(true);
    expect(claimantMatchesAuthor({ accounts: [{ host: 'github.com', username: 'other' }] }, author)).toBe(false);
  });
});

describe('异议与撤销', () => {
  it('buildDisputeRecord 截断超长说明并带 subject', () => {
    const rec = buildDisputeRecord({ paperId: 'opp:sha256:abc', subject: 'false_claim', statement: 'x'.repeat(2500), now: '2026-12-24T10:00:00Z' });
    expect(rec.kind).toBe('dispute');
    expect(rec.subject).toBe('false_claim');
    expect(rec.statement).toHaveLength(2000);
    expect(rec.record_id).toMatch(/^d_/);
  });

  it('buildRevocationRecord 指向 claim_id', () => {
    const rec = buildRevocationRecord('c_1', '2026-12-24T10:00:00Z');
    expect(rec).toMatchObject({ kind: 'revocation', claim_id: 'c_1', created_at: '2026-12-24T10:00:00Z' });
  });

  it('parseAccountLines 解析 host/username', () => {
    expect(parseAccountLines('github.com/yourname\nhttps://gitlab.com/a/b/\nnot-an-account')).toEqual([
      { host: 'github.com', username: 'yourname' },
      { host: 'gitlab.com', username: 'a/b' },
    ]);
  });
});

describe('claims.json 合并', () => {
  const rec1 = buildClaimRecord({ paperId: 'arxiv:2401.01234', authorPosition: 1, claimantName: 'A', claimantOrcid: '0000-0001-2345-6789', now: '2026-12-01T00:00:00Z' });

  it('远端为空时生成合法文件', () => {
    const f = mergeClaims(null, 'k_pub', [rec1], '2026-12-24T10:00:00Z');
    expect(f.schema).toBe('opp.claims/1.0.0');
    expect(f.id).toBe('k_pub');
    expect(f.issued_at).toBe('2026-12-24T10:00:00Z');
    expect(f.records.map((r) => r.record_id)).toEqual([rec1.record_id]);
  });

  it('保留远端记录并追加新记录，同 record_id 以新为准', () => {
    const remote = JSON.stringify({
      schema: 'opp.claims/1.0.0',
      id: 'k_pub',
      issued_at: '2026-12-01T00:00:00Z',
      records: [{ record_id: 'c_old', kind: 'dispute', paper_id: 'arxiv:2401.01234', subject: 'other', statement: 'old', created_at: '2026-12-01T00:00:00Z' }, rec1],
    });
    const recNew = buildDisputeRecord({ paperId: 'arxiv:2401.01234', subject: 'duplicate', statement: 'dup', now: '2026-12-24T10:00:00Z' });
    const f = mergeClaims(remote, 'k_pub', [recNew], '2026-12-24T10:00:00Z');
    expect(f.records.map((r) => r.record_id)).toEqual(['c_old', rec1.record_id, recNew.record_id]);
    expect(f.id).toBe('k_pub');
  });

  it('远端损坏时按空文件处理', () => {
    const f = mergeClaims('not json', 'k_pub', [rec1], '2026-12-24T10:00:00Z');
    expect(f.records).toHaveLength(1);
  });
});
