import { describe, expect, it } from 'vitest';
import { buildView, relativeTime, formatDate, formatScore, type SnapshotLike } from '../src/lib/view';
import { authorNameOf, papersOfAuthor, verifiedKeyByPosition } from '../src/lib/authors';

const NOW = Date.parse('2026-06-01T00:00:00Z');

function entry(over: Partial<Record<string, unknown>> = {}) {
  return {
    entry_id: 'e1',
    paper_id: 'arxiv:2401.01234',
    publisher_id: 'k_pub1',
    repo_url: 'https://github.com/a/b',
    d: '2026-05-01T00:00:00Z',
    g: '2026-05-01T00:00:00Z',
    f: '2026-05-01T00:00:00Z',
    anchor: '2026-05-01T00:00:00Z',
    flags: [],
    status: 'active',
    sign_state: 'signed',
    removed: false,
    json: {
      entry_id: 'e1',
      paper_id: 'arxiv:2401.01234',
      title: 'A Study',
      authors: [{ name: 'Zhang Wei', family: 'Zhang', orcid: '0000-0001-2345-6789' }],
      published_at: '2026-05-01T00:00:00Z',
      publisher_role: 'author' as const,
      categories: ['cs.IR'],
    },
    ...over,
  };
}

function snap(over: Partial<SnapshotLike> = {}): SnapshotLike {
  return {
    cursor: 1,
    entries: [entry() as never],
    reviews: [],
    claims: [],
    publishers: [{ repo_url: 'https://github.com/a/b', id: 'k_pub1', json: { display_name: 'Alice' } as never, flags: [] }],
    subscriptions: [],
    blocks: [],
    settings: {},
    my_ratings: [],
    ...over,
  };
}

describe('视图计算', () => {
  it('全库单一排序：S 降序（新文章 τ 大、S 大）', () => {
    const older = entry({
      entry_id: 'e2',
      paper_id: 'arxiv:2401.99999',
      anchor: '2025-01-01T00:00:00Z',
      d: '2025-01-01T00:00:00Z',
      json: { ...entry().json, entry_id: 'e2', paper_id: 'arxiv:2401.99999', title: 'Old', categories: ['cs.IR'] },
    });
    const view = buildView(snap({ entries: [entry() as never, older as never] }), { now: NOW });
    expect(view.papers.map((p) => p.title)).toEqual(['A Study', 'Old']);
    expect(view.papers[0].S).toBeGreaterThan(view.papers[1].S);
  });

  it('冷启动：无评分时 S = 0.5×0.85 + 0.15τ', () => {
    const view = buildView(snap(), { now: NOW });
    const p = view.papers[0];
    expect(p.sigma).toBeCloseTo(0.5, 9);
    expect(p.pi).toBeCloseTo(0.5, 9);
    const tau = p.tau;
    expect(p.S).toBeCloseTo(0.5 * 0.85 + 0.15 * tau, 9);
  });

  it('我的评分进 σ；订阅者的评分进 π（权重）', () => {
    const reviews = [
      { publisher_id: 'k_r1', review_id: 'r1', paper_id: 'arxiv:2401.01234', rating: 8, comment: null, created_at: '2026-05-02T00:00:00Z', supersedes: null, withdraws: null, repo_url: 'https://github.com/r/1', sign_state: 'signed' },
    ];
    const subs = [{ id: 's1', repo_url: 'https://github.com/r/1', scope: 'both' as const, weight: 2, enabled: true }];
    const view = buildView(snap({ reviews: reviews as never, subscriptions: subs as never, my_ratings: [{ paper_id: 'arxiv:2401.01234', rating: 7 }] as never }), { now: NOW });
    const p = view.papers[0];
    expect(p.sigma).toBeCloseTo(0.7, 9);
    // π = (2×8 + 2×5) / (2+2) / 10 = 0.65
    expect(p.pi).toBeCloseTo(0.65, 9);
    expect(p.myRating).toBe(7);
  });

  it('认领 verified 需要签名文件 + 证据 + 人对上（由 classifyClaims 决定）', () => {
    const claim = {
      publisher_id: 'k_pub1',
      record_id: 'c1',
      kind: 'claim',
      paper_id: 'arxiv:2401.01234',
      sign_state: 'signed',
      repo_url: 'https://github.com/a/b',
      created_at: '2026-05-02T00:00:00Z',
      json: JSON.stringify({
        record_id: 'c1',
        kind: 'claim',
        paper_id: 'arxiv:2401.01234',
        author_position: 1,
        claimant: { name: 'Zhang Wei', orcid: '0000-0001-2345-6789' },
        evidence: [{ type: 'orcid_record', url: 'https://orcid.org/0000-0001-2345-6789' }],
        created_at: '2026-05-02T00:00:00Z',
      }),
    };
    const view = buildView(snap({ claims: [claim] as never }), { now: NOW });
    const p = view.papers[0];
    expect(p.verified_author_keys).toEqual(['0000-0001-2345-6789']);
    expect(p.verified_author_names).toEqual(['Zhang Wei']);
    expect(p.claims[0].grade).toBe('verified');
  });

  it('未签名的 claim 不评 verified', () => {
    const claim = {
      publisher_id: 'k_pub1',
      record_id: 'c1',
      kind: 'claim',
      paper_id: 'arxiv:2401.01234',
      sign_state: 'unsigned',
      repo_url: 'https://github.com/a/b',
      created_at: '2026-05-02T00:00:00Z',
      json: {
        record_id: 'c1',
        kind: 'claim',
        paper_id: 'arxiv:2401.01234',
        author_position: 1,
        claimant: { orcid: '0000-0001-2345-6789' },
        evidence: [{ type: 'orcid_record', url: 'https://orcid.org/0000-0001-2345-6789' }],
        created_at: '2026-05-02T00:00:00Z',
      },
    };
    const view = buildView(snap({ claims: [claim] as never }), { now: NOW });
    expect(view.papers[0].claims[0].grade).toBe('unsigned_claim');
    expect(view.papers[0].verified_author_keys).toEqual([]);
  });

  it('本地屏蔽：按作者 / 论文 / 发布人过滤', () => {
    const entries = [entry() as never, entry({ entry_id: 'e2', paper_id: 'arxiv:2401.55555', anchor: '2026-05-20T00:00:00Z', d: '2026-05-20T00:00:00Z', json: { ...entry().json, entry_id: 'e2', paper_id: 'arxiv:2401.55555', title: 'Other', categories: ['cs.IR'] } })];
    const base = snap({ entries });
    expect(buildView(base, { now: NOW }).papers.length).toBe(2);
    const blockedPaper = buildView({ ...base, blocks: [{ kind: 'paper', key: 'arxiv:2401.01234' }] }, { now: NOW });
    expect(blockedPaper.papers.map((p) => p.title)).toEqual(['Other']);
    const blockedPub = buildView({ ...base, blocks: [{ kind: 'publisher', key: 'k_pub1' }] }, { now: NOW });
    expect(blockedPub.papers.length).toBe(0);
  });

  it('版本别名：同一 versions[] 的 DOI 与 arXiv 合并为一个实体', () => {
    const e = entry({
      json: {
        ...entry().json,
        identifiers: { arxiv: '2401.01234' },
        versions: [{ stage: 'preprint', arxiv: '2401.01234' }, { stage: 'published', doi: '10.1000/xyz' }],
      },
    });
    const view = buildView(snap({ entries: [e as never] }), { now: NOW });
    expect(view.papers.length).toBe(1);
    expect(view.papers[0].alias_ids).toEqual(['arxiv:2401.01234', 'doi:10.1000/xyz']);
    expect(view.papers[0].versions.length).toBe(2);
    expect(view.byPaperId.get('doi:10.1000/xyz')?.entity_id).toBe('arxiv:2401.01234');
  });

  it('纯时间视图按 anchor 降序；包含被撤稿 / 已移除开关生效', () => {
    const entries = [
      entry() as never,
      entry({ entry_id: 'e2', paper_id: 'arxiv:2401.55555', anchor: '2026-05-20T00:00:00Z', d: '2026-05-20T00:00:00Z', json: { ...entry().json, entry_id: 'e2', paper_id: 'arxiv:2401.55555', title: 'Newer', categories: ['cs.IR'] } }),
      entry({ entry_id: 'e3', paper_id: 'arxiv:2401.77777', status: 'retracted', anchor: '2026-05-25T00:00:00Z', json: { ...entry().json, entry_id: 'e3', paper_id: 'arxiv:2401.77777', title: 'Retracted', categories: ['cs.IR'] } }),
    ];
    const view = buildView(snap({ entries }), { now: NOW, mode: 'time_desc' });
    expect(view.papers.map((p) => p.title)).toEqual(['Newer', 'A Study']);
    const withInactive = buildView(snap({ entries }), { now: NOW, mode: 'time_desc', showInactive: true });
    expect(withInactive.papers.map((p) => p.title)).toContain('Retracted');
  });

  it('时间格式化与分数格式', () => {
    expect(relativeTime('2026-05-31T23:50:00Z', NOW, 'zh-CN')).toBe('刚刚');
    expect(relativeTime('2026-05-31T20:00:00Z', NOW, 'zh-CN')).toBe('4 小时前');
    expect(relativeTime('2026-05-20T00:00:00Z', NOW, 'en')).toBe('12d ago');
    expect(relativeTime('2025-01-01T00:00:00Z', NOW, 'zh-CN')).toBe('2025-01-01');
    expect(formatScore(0.785)).toBe('7.9');
  });

  it('绝对日期用 YYYY/MM/DD（月日补零）', () => {
    expect(formatDate(new Date(2026, 0, 5, 12, 0, 0).toISOString())).toBe('2026/01/05');
    expect(formatDate(new Date(2026, 11, 24, 12, 0, 0).toISOString())).toBe('2026/12/24');
    expect(formatDate('not-a-date')).toBe('not-a-date');
  });

  it('异议记录进详情列表并把论文标为有异议', () => {
    const dispute = {
      publisher_id: 'k_pub2',
      record_id: 'd1',
      kind: 'dispute',
      paper_id: 'arxiv:2401.01234',
      sign_state: 'signed',
      repo_url: 'https://github.com/a/b',
      created_at: '2026-05-02T00:00:00Z',
      json: {
        record_id: 'd1',
        kind: 'dispute',
        paper_id: 'arxiv:2401.01234',
        subject: 'wrong_metadata',
        statement: 'metadata wrong',
        claimant: { name: 'Bob' },
        created_at: '2026-05-02T00:00:00Z',
      },
    };
    const view = buildView(snap({ claims: [dispute] as never }), { now: NOW });
    const p = view.papers[0];
    expect(p.disputed).toBe(true);
    expect(p.claims.some((c) => c.record.kind === 'dispute' && c.grade === 'dispute' && c.record.subject === 'wrong_metadata')).toBe(true);
  });
});

describe('作者页辅助', () => {
  const claim = {
    publisher_id: 'k_pub1',
    record_id: 'c1',
    kind: 'claim',
    paper_id: 'arxiv:2401.01234',
    sign_state: 'signed',
    repo_url: 'https://github.com/a/b',
    created_at: '2026-05-02T00:00:00Z',
    json: JSON.stringify({
      record_id: 'c1',
      kind: 'claim',
      paper_id: 'arxiv:2401.01234',
      author_position: 1,
      claimant: { name: 'Zhang Wei', orcid: '0000-0001-2345-6789' },
      evidence: [{ type: 'orcid_record', url: 'https://orcid.org/0000-0001-2345-6789' }],
      created_at: '2026-05-02T00:00:00Z',
    }),
  };
  const view = buildView(snap({ claims: [claim] as never }), { now: NOW });

  it('verifiedKeyByPosition 给出作者位到身份键的映射', () => {
    const p = view.papers[0];
    expect(verifiedKeyByPosition(p).get(1)).toEqual({ key: '0000-0001-2345-6789', name: 'Zhang Wei' });
    expect(verifiedKeyByPosition(p).get(2)).toBeUndefined();
  });

  it('papersOfAuthor 只返回该作者已认证的论文', () => {
    expect(papersOfAuthor(view, '0000-0001-2345-6789').map((p) => p.title)).toEqual(['A Study']);
    expect(papersOfAuthor(view, '0000-0000-0000-0000')).toEqual([]);
  });

  it('authorNameOf 取认领里的显示名，取不到退身份键', () => {
    expect(authorNameOf(view, '0000-0001-2345-6789')).toBe('Zhang Wei');
    expect(authorNameOf(view, 'nobody')).toBe('nobody');
  });
});
