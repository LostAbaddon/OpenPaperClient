import { describe, expect, it } from 'vitest';
import {
  applyBlocks,
  authorAffinity,
  computeAuthorAffinities,
  resolveEffectiveRating,
  sortPapers,
  type SortablePaper,
} from '../src/index';

describe('评分归并', () => {
  const alias = ['arxiv:2401.01234'];
  const r = (over: Partial<Parameters<typeof resolveEffectiveRating>[0][number]>) => ({
    reviewerId: 'u1',
    review_id: 'r1',
    paper_id: 'arxiv:2401.01234',
    created_at: '2026-01-02T00:00:00Z',
    ...over,
  });

  it('单条评分生效', () => {
    const res = resolveEffectiveRating([r({ rating: 8 })], alias);
    expect(res.rating).toEqual({ value: 8, created_at: '2026-01-02T00:00:00Z', review_id: 'r1' });
  });

  it('supersedes 链：取最新一条', () => {
    const res = resolveEffectiveRating(
      [r({ rating: 8, review_id: 'r1' }), r({ rating: 6, review_id: 'r2', supersedes: 'r1', created_at: '2026-01-03T00:00:00Z' })],
      alias,
    );
    expect(res.rating?.value).toBe(6);
  });

  it('withdraws 撤回后无评分', () => {
    const res = resolveEffectiveRating(
      [r({ rating: 8, review_id: 'r1' }), r({ review_id: 'r2', withdraws: 'r1', created_at: '2026-01-03T00:00:00Z' })],
      alias,
    );
    expect(res.rating).toBeNull();
  });

  it('comment-only 不产生评分', () => {
    const res = resolveEffectiveRating([r({ comment: 'nice paper' })], alias);
    expect(res.rating).toBeNull();
    expect(res.comment?.text).toBe('nice paper');
  });

  it('不同 alias 成员上的评分都归到同一实体，取最新', () => {
    const res = resolveEffectiveRating(
      [r({ paper_id: 'doi:10.1000/xyz', rating: 4, review_id: 'r1', created_at: '2026-01-02T00:00:00Z' }), r({ rating: 9, review_id: 'r2', created_at: '2026-01-05T00:00:00Z' })],
      ['arxiv:2401.01234', 'doi:10.1000/xyz'],
    );
    expect(res.rating?.value).toBe(9);
  });

  it('别名集合外的记录被忽略', () => {
    const res = resolveEffectiveRating([r({ paper_id: 'arxiv:9999.99999', rating: 9 })], alias);
    expect(res.rating).toBeNull();
  });
});

describe('作者亲和', () => {
  it('μ=8、n=3 → A=0.616909', () => {
    const stats = computeAuthorAffinities([
      { authorKeys: ['orcid:1'], rating: 8, paperId: 'a' },
      { authorKeys: ['orcid:1'], rating: 8, paperId: 'b' },
      { authorKeys: ['orcid:1'], rating: 8, paperId: 'c' },
    ]);
    expect(stats.get('orcid:1')!.mu).toBe(8);
    expect(stats.get('orcid:1')!.n).toBe(3);
    expect(stats.get('orcid:1')!.A).toBeCloseTo(0.616909, 6);
    expect(authorAffinity(['orcid:1'], stats)).toBeCloseTo(0.616909, 6);
  });

  it('排除当前论文本身', () => {
    const stats = computeAuthorAffinities(
      [
        { authorKeys: ['orcid:1'], rating: 10, paperId: 'self' },
        { authorKeys: ['orcid:1'], rating: 4, paperId: 'other' },
      ],
      'self',
    );
    expect(stats.get('orcid:1')!.mu).toBe(4);
    expect(stats.get('orcid:1')!.n).toBe(1);
  });

  it('多作者取均值；没有作者键为 0', () => {
    const stats = computeAuthorAffinities([
      { authorKeys: ['a'], rating: 10, paperId: 'x' },
      { authorKeys: ['b'], rating: 0, paperId: 'y' },
    ]);
    const v = authorAffinity(['a', 'b'], stats);
    expect(Math.abs(v)).toBeLessThan(1e-9);
    expect(authorAffinity([], stats)).toBe(0);
  });
});

describe('排序（只按评分与发布时间）', () => {
  const p = (over: Partial<SortablePaper>): SortablePaper => ({
    entity_id: 'arxiv:1',
    title: 't',
    categories: ['cs.IR'],
    anchor: '2026-01-01T00:00:00Z',
    sigma: 0.5,
    pi: 0.5,
    tau: 0.5,
    S: 0.5,
    ...over,
  });

  it('分类不参与排序：全库单一列表，同分同时间才用 paper_id 裁决', () => {
    const out = sortPapers(
      [
        p({ entity_id: 'a', categories: ['test'], anchor: '2026-12-24T12:36:00Z' }),
        p({ entity_id: 'b', categories: ['common'], anchor: '2026-12-24T12:00:00Z' }),
        p({ entity_id: 'c', categories: ['cs.AI'], anchor: '2026-12-24T12:54:00Z' }),
      ],
      { mode: 'standard' },
    );
    expect(out.map((x) => x.entity_id)).toEqual(['c', 'a', 'b']);
  });

  it('S 降序 → anchor 更晚在前 → paper_id 升序', () => {
    const out = sortPapers(
      [
        p({ entity_id: 'b', S: 0.8, anchor: '2026-01-01T00:00:00Z' }),
        p({ entity_id: 'a', S: 0.8, anchor: '2026-01-01T00:00:00Z' }),
        p({ entity_id: 'c', S: 0.8, anchor: '2026-02-01T00:00:00Z' }),
        p({ entity_id: 'd', S: 0.9, anchor: '2025-01-01T00:00:00Z' }),
      ],
      { mode: 'standard' },
    );
    expect(out.map((x) => x.entity_id)).toEqual(['d', 'c', 'a', 'b']);
  });

  it('纯时间视图按 anchor 降序；时间正序按 anchor 升序（declared_before_history 用 F）', () => {
    const items = [p({ entity_id: 'a', anchor: '2026-01-01T00:00:00Z' }), p({ entity_id: 'b', anchor: '2026-03-01T00:00:00Z' })];
    expect(sortPapers(items, { mode: 'time_desc' }).map((x) => x.entity_id)).toEqual(['b', 'a']);
    expect(sortPapers(items, { mode: 'time_asc' }).map((x) => x.entity_id)).toEqual(['a', 'b']);
    const odd = p({ entity_id: 'c', anchor: '2000-01-01T00:00:00Z', flags: ['declared_before_history'], first_seen: '2026-05-01T00:00:00Z' });
    expect(sortPapers([...items, odd], { mode: 'time_asc' }).map((x) => x.entity_id)).toEqual(['a', 'b', 'c']);
  });

  it('默认过滤掉非 active 与 entry_removed；includeInactive 可显示', () => {
    const items = [p({ entity_id: 'a' }), p({ entity_id: 'b', status: 'retracted' }), p({ entity_id: 'c', entry_removed: true })];
    expect(sortPapers(items, { mode: 'standard' }).map((x) => x.entity_id)).toEqual(['a']);
    expect(sortPapers(items, { mode: 'standard', includeInactive: true }).length).toBe(3);
  });
});

describe('屏蔽', () => {
  it('五类屏蔽各自生效，paper 按别名匹配', () => {
    const blocks = [
      { kind: 'publisher' as const, key: 'k_bad' },
      { kind: 'repo' as const, key: 'https://github.com/x/y' },
      { kind: 'author' as const, key: '0000-0001-2345-6789' },
      { kind: 'rater' as const, key: 'k_rater' },
      { kind: 'paper' as const, key: 'doi:10.1000/xyz' },
    ];
    const items = [
      { id: 1, publishers: ['k_bad'] },
      { id: 2, repos: ['https://github.com/x/y'] },
      { id: 3, authors: ['0000-0001-2345-6789'] },
      { id: 4, raters: ['k_rater'] },
      { id: 5, papers: ['arxiv:2401.01234', 'doi:10.1000/xyz'] },
      { id: 6, publishers: ['k_good'] },
    ];
    const left = applyBlocks(items, blocks, (x) => x);
    expect(left.map((x) => x.id)).toEqual([6]);
  });
});
