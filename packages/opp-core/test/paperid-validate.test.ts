import { describe, expect, it } from 'vitest';
import {
  makePaperId,
  normalizeArxiv,
  normalizeDoi,
  normalizeWebUrl,
  validatePapersFile,
  validateReviewsFile,
  validateClaimsFile,
  validateWeights,
  entryIdentifiers,
} from '../src/index';
import { makeEntry } from './helpers';

describe('paper_id 生成', () => {
  it('优先级 doi > arxiv > web > 指纹', () => {
    expect(makePaperId(makeEntry({ identifiers: { doi: 'https://doi.org/10.1000/ABC', arxiv: '2401.01234v2' } }))).toBe('doi:10.1000/abc');
    expect(makePaperId(makeEntry({ identifiers: { arxiv: 'arXiv:2401.01234v2' } }))).toBe('arxiv:2401.01234');
    expect(makePaperId(makeEntry({ identifiers: { url: 'https://example.org/paper?utm_source=x&id=1#sec' } }))).toBe('web:https://example.org/paper?id=1');
    const fp = makePaperId(makeEntry({ year: 2026 }));
    expect(fp).toMatch(/^opp:sha256:[0-9a-f]{64}$/);
  });

  it('DOI 规范化：去前缀、小写、去空白', () => {
    expect(normalizeDoi('  https://doi.org/10.1000/XYZ ')).toBe('10.1000/xyz');
    expect(normalizeDoi('doi:10.1000/XYZ')).toBe('10.1000/xyz');
  });

  it('arXiv 规范化：去版本号，旧式保留斜杠', () => {
    expect(normalizeArxiv('arXiv:2401.01234v2')).toBe('2401.01234');
    expect(normalizeArxiv('https://arxiv.org/abs/2401.01234v1')).toBe('2401.01234');
    expect(normalizeArxiv('https://arxiv.org/pdf/2401.01234.pdf')).toBe('2401.01234');
    expect(normalizeArxiv('cs/0601001v3')).toBe('cs/0601001');
  });

  it('web URL 去 utm_* 与片段', () => {
    expect(normalizeWebUrl('https://example.org/p?utm_medium=a&x=1&utm_source=b#frag')).toBe('https://example.org/p?x=1');
    expect(normalizeWebUrl('https://example.org/p?utm_medium=a')).toBe('https://example.org/p');
  });

  it('entryIdentifiers 包含自身 identifiers 与 versions[]', () => {
    const e = makeEntry({ identifiers: { arxiv: '2401.01234' }, versions: [{ stage: 'published', doi: '10.1000/xyz' }, { stage: 'other', url: 'https://example.org/x' }] });
    expect(entryIdentifiers(e)).toEqual(['arxiv:2401.01234', 'doi:10.1000/xyz', 'web:https://example.org/x']);
  });
});

describe('校验清单', () => {
  it('合法的 papers 文件通过', () => {
    const r = validatePapersFile({
      schema: 'opp.papers/1.0.0',
      id: 'k_1234567890abcdef',
      issued_at: '2026-01-01T00:00:00Z',
      entries: [makeEntry()],
    });
    expect(r.ok).toBe(true);
    expect(r.validEntries.length).toBe(1);
  });

  it('坏条目被拒，不影响其它条目', () => {
    const bad = makeEntry({ entry_id: 'e2', categories: [] });
    const r = validatePapersFile({
      schema: 'opp.papers/1.0.0',
      id: 'k_1234567890abcdef',
      issued_at: '2026-01-01T00:00:00Z',
      entries: [makeEntry(), bad],
    });
    expect(r.ok).toBe(false);
    expect(r.validEntries.length).toBe(1);
    expect(r.rejected[0].entry_id).toBe('e2');
    expect(r.rejected[0].errors.some((e) => e.code === 'CATEGORIES')).toBe(true);
  });

  it('ORCID 校验位失败 → AUTHOR_ORCID', () => {
    const e = makeEntry({ authors: [{ name: 'X', orcid: '0000-0001-2345-6780' }] });
    const r = validatePapersFile({ schema: 'opp.papers/1.0.0', id: 'k_1', issued_at: '2026-01-01T00:00:00Z', entries: [e] });
    expect(r.errors.some((x) => x.code === 'AUTHOR_ORCID')).toBe(true);
  });

  it('versions[] 缺标识 → VERSION_IDENT；stage 非法 → VERSION_STAGE', () => {
    const e = makeEntry({ versions: [{ stage: 'published' as never }] });
    const r = validatePapersFile({ schema: 'opp.papers/1.0.0', id: 'k_1', issued_at: '2026-01-01T00:00:00Z', entries: [e] });
    expect(r.errors.map((x) => x.code)).toContain('VERSION_IDENT');
    const e2 = makeEntry({ versions: [{ stage: 'draft' as never, doi: '10.1/x' }] });
    const r2 = validatePapersFile({ schema: 'opp.papers/1.0.0', id: 'k_1', issued_at: '2026-01-01T00:00:00Z', entries: [e2] });
    expect(r2.errors.map((x) => x.code)).toContain('VERSION_STAGE');
  });

  it('status 非 active 必须有 status_changed_at', () => {
    const e = makeEntry({ status: 'retracted' });
    const r = validatePapersFile({ schema: 'opp.papers/1.0.0', id: 'k_1', issued_at: '2026-01-01T00:00:00Z', entries: [e] });
    expect(r.errors.map((x) => x.code)).toContain('STATUS');
  });

  it('时间格式必须 RFC3339 UTC', () => {
    const r = validatePapersFile({ schema: 'opp.papers/1.0.0', id: 'k_1', issued_at: '2026-01-01', entries: [] });
    expect(r.errors.map((x) => x.code)).toContain('TIME_FORMAT');
  });

  it('reviews：rating 0–10 整数、rating 或 comment 至少一项', () => {
    const ok = validateReviewsFile({
      schema: 'opp.reviews/1.0.0',
      id: 'k_1',
      issued_at: '2026-01-01T00:00:00Z',
      reviews: [
        { review_id: 'r1', paper_id: 'arxiv:2401.01234', rating: 8, created_at: '2026-01-01T00:00:00Z' },
        { review_id: 'r2', paper_id: 'arxiv:2401.01234', comment: 'good', created_at: '2026-01-01T00:00:00Z' },
        { review_id: 'r3', paper_id: 'arxiv:2401.01234', withdraws: 'r1', created_at: '2026-01-02T00:00:00Z' },
      ],
    });
    expect(ok.ok).toBe(true);
    const bad = validateReviewsFile({
      schema: 'opp.reviews/1.0.0',
      id: 'k_1',
      issued_at: '2026-01-01T00:00:00Z',
      reviews: [
        { review_id: 'r1', paper_id: 'arxiv:2401.01234', rating: 11, created_at: '2026-01-01T00:00:00Z' },
        { review_id: 'r2', paper_id: 'arxiv:2401.01234', created_at: '2026-01-01T00:00:00Z' },
        { review_id: 'r2', paper_id: 'arxiv:2401.01234', rating: 5, created_at: '2026-01-01T00:00:00Z' },
      ],
    });
    const codes = bad.errors.map((x) => x.code);
    expect(codes).toContain('RATING_RANGE');
    expect(codes).toContain('REVIEW_EMPTY');
    expect(codes).toContain('REVIEW_ID_DUP');
  });

  it('claims：kind / author_position / subject / affiliation 仅机构', () => {
    const r = validateClaimsFile(
      {
        schema: 'opp.claims/1.0.0',
        id: 'k_1',
        issued_at: '2026-01-01T00:00:00Z',
        records: [
          { record_id: 'c1', kind: 'claim', paper_id: 'arxiv:2401.01234', claimant: { name: 'A' }, author_position: 0, created_at: '2026-01-01T00:00:00Z' },
          { record_id: 'c2', kind: 'dispute', paper_id: 'arxiv:2401.01234', subject: 'bad' as never, statement: 'x', created_at: '2026-01-01T00:00:00Z' },
          { record_id: 'c3', kind: 'affiliation', person: { name: 'A' }, created_at: '2026-01-01T00:00:00Z' },
        ],
      },
      { issuerKind: 'individual' },
    );
    const codes = r.errors.map((x) => x.code);
    expect(codes).toContain('CLAIM_POSITION');
    expect(codes).toContain('CLAIM_KIND');
    expect(r.validRecords.length).toBe(0);
  });
});

describe('权重约束', () => {
  it('α ≥ β+γ 且和为 1', () => {
    expect(validateWeights({ alpha: 0.6, beta: 0.25, gamma: 0.15 })).toBe(true);
    expect(validateWeights({ alpha: 0.45, beta: 0.3, gamma: 0.25 })).toBe(false);
    expect(validateWeights({ alpha: 0.9, beta: 0.2, gamma: 0.1 })).toBe(false);
    expect(validateWeights({ alpha: 0.5, beta: 0.25, gamma: 0.25 })).toBe(true);
  });
});
