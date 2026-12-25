import {
  authorAffinity,
  buildAliasSets,
  classifyClaims,
  claimantIdentityKey,
  computeAuthorAffinities,
  computePi,
  computeScore,
  computeSigma,
  computeTau,
  resolveEffectiveRating,
  sortPapers,
  applyBlocks,
  isBlocked,
  keywordSearchText,
  normalizeCategory,
  type Author,
  type Block,
  type ClaimObservation,
  type ClaimView,
  type Entry,
  type EntryContent,
  type PublisherFile,
  type ReviewRecord,
  type SortMode,
  type Version,
} from '@opp/core';

export interface RawEntry {
  repo_url: string;
  entry_id: string;
  publisher_id: string;
  paper_id: string;
  d: string | null;
  g: string | null;
  f: string | null;
  anchor: string;
  flags: string[];
  status: string | null;
  sign_state: string;
  removed: boolean;
  json: Entry;
}
export interface RawReview {
  publisher_id: string;
  review_id: string;
  paper_id: string;
  rating: number | null;
  comment: string | null;
  created_at: string;
  supersedes: string | null;
  withdraws: string | null;
  repo_url: string;
  sign_state: string;
}
export interface RawClaim {
  publisher_id: string;
  record_id: string;
  kind: string;
  paper_id: string | null;
  json: string | ClaimRecordLike;
  sign_state: string;
  repo_url: string;
  created_at: string;
}
export interface ClaimRecordLike {
  record_id: string;
  kind: string;
  paper_id?: string;
  author_position?: number;
  claimant?: { name?: string; orcid?: string; accounts?: { host: string; username: string }[] };
  evidence?: unknown[];
  subject?: string;
  statement?: string;
  created_at: string;
  [k: string]: unknown;
}
export interface RawPublisher {
  repo_url: string;
  id: string;
  json: PublisherFile;
  flags: string[];
}
export interface RawSubscription {
  id: string;
  repo_url: string;
  scope: 'papers' | 'reviews' | 'both';
  weight: number;
  enabled: boolean;
  last_fetch_at?: string | null;
  last_commit_sha?: string | null;
  last_error?: string | null;
  pinned_id?: string | null;
}
export interface RawMyRating {
  paper_id: string;
  rating?: number | null;
  comment?: string | null;
  created_at?: string | null;
  state?: string | null;
  pending?: boolean;
}
export interface RawBlock {
  id?: string;
  kind: Block['kind'];
  key: string;
  label?: string | null;
}

export interface SnapshotLike {
  cursor: number;
  entries: RawEntry[];
  reviews: RawReview[];
  claims: RawClaim[];
  publishers: RawPublisher[];
  subscriptions: RawSubscription[];
  blocks: RawBlock[];
  settings: Record<string, unknown>;
  my_ratings: RawMyRating[];
  generated_at?: string;
}

export interface ViewOptions {
  now: number;
  alpha?: number;
  beta?: number;
  gamma?: number;
  halfLifeDays?: number;
  m?: number;
  mode?: SortMode;
  showInactive?: boolean;
  myPublisherId?: string | null;
  locale?: 'zh-CN' | 'en';
}

export interface SourceView {
  repo_url: string;
  entry_id: string;
  publisher_id: string;
  publisher_name: string;
  sign_state: string;
  anchor: string;
  flags: string[];
  status: string;
  removed: boolean;
  role: string;
  json: Entry;
}

export interface EntityClaim {
  record: ClaimRecordLike;
  publisher_id: string;
  grade: string;
  identity_key: string;
}

export interface PaperEntity {
  entity_id: string;
  alias_ids: string[];
  title: string;
  authors: Author[];
  primary: Entry;
  categories: string[];
  categoryLabel: string;
  categoryNorm: string;
  abstract: string;
  /** 正文（多份、多格式），取锚点最早那条 entry 的 contents；没有则空数组 */
  contents: EntryContent[];
  venue: string | null;
  year: number | null;
  anchor: string;
  declared_at: string;
  first_seen: string | undefined;
  flags: string[];
  status: 'active' | 'retracted' | 'withdrawn';
  entry_removed: boolean;
  sources: SourceView[];
  versions: Version[];
  claims: EntityClaim[];
  verified_author_keys: string[];
  verified_author_names: string[];
  disputed: boolean;
  sigma: number;
  pi: number;
  tau: number;
  S: number;
  myRating: number | null;
  myComment: string | null;
  pending: boolean;
  comments: { reviewer: string; text: string; created_at: string; mine: boolean }[];
  otherRatings: { reviewer: string; rating: number }[];
  unverified_alias: boolean;
  publisher_ids: string[];
  repo_urls: string[];
  _searchText: string;
}

export interface ViewResult {
  papers: PaperEntity[];
  byId: Map<string, PaperEntity>;
  byPaperId: Map<string, PaperEntity>;
}

export function settingsOf(snapshot: SnapshotLike): { alpha: number; beta: number; gamma: number; halfLifeDays: number; m: number } {
  const w = (snapshot.settings?.weights as { alpha?: number; beta?: number; gamma?: number } | undefined) ?? {};
  return {
    alpha: typeof w.alpha === 'number' ? w.alpha : 0.6,
    beta: typeof w.beta === 'number' ? w.beta : 0.25,
    gamma: typeof w.gamma === 'number' ? w.gamma : 0.15,
    halfLifeDays: typeof snapshot.settings?.half_life_days === 'number' ? (snapshot.settings.half_life_days as number) : 90,
    m: typeof snapshot.settings?.m === 'number' ? (snapshot.settings.m as number) : 2,
  };
}

function publisherName(snapshot: SnapshotLike, publisherId: string): string {
  const p = snapshot.publishers.find((x) => x.id === publisherId);
  return p?.json?.display_name ?? publisherId.slice(0, 10);
}

function parseClaimJson(c: RawClaim): ClaimRecordLike {
  if (typeof c.json === 'string') {
    try {
      return JSON.parse(c.json) as ClaimRecordLike;
    } catch {
      return { record_id: c.record_id, kind: c.kind, created_at: c.created_at };
    }
  }
  return c.json;
}

/** 从快照派生论文实体并排序（docs 02 §4.1、03 §8–§12）。 */
export function buildView(snapshot: SnapshotLike, opts: ViewOptions): ViewResult {
  const entries = snapshot.entries ?? [];
  const claims: ClaimObservation[] = (snapshot.claims ?? []).map((c) => ({
    publisher_id: c.publisher_id,
    repo_url: c.repo_url,
    record: parseClaimJson(c) as never,
    sign_state: (c.sign_state as never) ?? 'signed',
  }));
  const entryRefs = entries.map((e) => ({ entry_id: e.entry_id, paper_id: e.paper_id, entry: e.json, publisher_id: e.publisher_id, repo_url: e.repo_url }));
  const claimViews: ClaimView[] = classifyClaims(claims, entryRefs as never);

  // 异议记录（kind = dispute）不进 classifyClaims 的评级，但要在详情里展示（协议 §7、应用 §9.5）
  const disputeViews: { record: ClaimRecordLike; publisher_id: string; identity_key: string }[] = [];
  for (const c of snapshot.claims ?? []) {
    const rec = parseClaimJson(c);
    if (rec.kind !== 'dispute') continue;
    disputeViews.push({
      record: rec,
      publisher_id: c.publisher_id,
      identity_key: claimantIdentityKey(rec.claimant as never, c.publisher_id),
    });
  }

  // 每篇 paper_id 的已认证发布人
  const verifiedByPaper = new Map<string, Set<string>>();
  for (const v of claimViews) {
    if (v.grade !== 'verified' || !v.record.paper_id) continue;
    const set = verifiedByPaper.get(v.record.paper_id) ?? new Set<string>();
    set.add(v.publisher_id);
    verifiedByPaper.set(v.record.paper_id, set);
  }

  const alias = buildAliasSets(
    entries.map((e) => ({
      paper_id: e.paper_id,
      entry_id: e.entry_id,
      repo_url: e.repo_url,
      publisher_id: e.publisher_id,
      sign_state: e.sign_state as never,
      entry: e.json,
      is_verified_author: verifiedByPaper.get(e.paper_id)?.has(e.publisher_id) ?? false,
    })),
  );

  const entityOf = (paperId: string): string => alias.entityOf.get(paperId) ?? paperId;
  const grouped = new Map<string, RawEntry[]>();
  for (const e of entries) {
    const ent = entityOf(e.paper_id);
    const arr = grouped.get(ent) ?? [];
    arr.push(e);
    grouped.set(ent, arr);
  }

  const blocks = (snapshot.blocks ?? []).map((b) => ({ ...b, label: b.label ?? undefined }));
  const blocksArg = blocks;
  const subs = snapshot.subscriptions ?? [];
  const myPublisherId = opts.myPublisherId ?? null;
  const myRatings = new Map((snapshot.my_ratings ?? []).map((r) => [r.paper_id, r]));

  // 我的评分样本（用于作者亲和）
  const entitiesRaw: PaperEntity[] = [];
  const byPaperId = new Map<string, PaperEntity>();

  for (const [entityId, list] of grouped) {
    const aliasIds = alias.sets.get(entityId) ?? [entityId];
    const sortedByAnchor = [...list].sort((a, b) => (a.anchor < b.anchor ? -1 : a.anchor > b.anchor ? 1 : 0));
    // 主条目：优先已认证作者发布，其次已签名，其次锚定最早
    const scoreEntry = (e: RawEntry) => {
      const verified = verifiedByPaper.get(e.paper_id)?.has(e.publisher_id) ?? false;
      return verified ? 0 : e.sign_state === 'signed' ? 1 : 2;
    };
    const primaryEntry = [...sortedByAnchor].sort((a, b) => scoreEntry(a) - scoreEntry(b) || (a.anchor < b.anchor ? -1 : 1))[0];
    const pj = primaryEntry.json;

    const activeOnes = list.filter((e) => !e.removed && (e.status ?? 'active') === 'active');
    const entryRemoved = list.every((e) => e.removed);
    let status: PaperEntity['status'] = 'active';
    if (activeOnes.length === 0) {
      const nonActive = list.find((e) => (e.status ?? 'active') !== 'active');
      status = (nonActive?.status as 'retracted' | 'withdrawn') ?? 'active';
    }

    const flags = new Set<string>();
    for (const e of list) for (const f of e.flags ?? []) flags.add(f);
    if (alias.conflicts.some((c) => c.ids.some((id) => aliasIds.includes(id)))) flags.add('alias_conflict');
    if (alias.unverified.includes(entityId)) flags.add('alias_unverified');

    const claimsForEntity = claimViews.filter((v) => v.record.paper_id && aliasIds.includes(v.record.paper_id));
    const disputesForEntity: EntityClaim[] = disputeViews
      .filter((d) => d.record.paper_id && aliasIds.includes(d.record.paper_id))
      .map((d) => ({ record: d.record, publisher_id: d.publisher_id, grade: 'dispute', identity_key: d.identity_key }));
    const verifiedViews = claimsForEntity.filter((v) => v.grade === 'verified');
    const verifiedAuthorKeys = [...new Set(verifiedViews.map((v) => v.identity_key))];
    const verifiedAuthorNames = [...new Set(verifiedViews.map((v) => v.record.claimant?.name ?? v.identity_key))];
    const disputed = disputesForEntity.length > 0 || list.some((e) => (e.flags ?? []).includes('claimed_conflict'));

    const versions: Version[] = [];
    for (const e of list) for (const v of e.json.versions ?? []) versions.push(v);

    const sources: SourceView[] = sortedByAnchor.map((e) => ({
      repo_url: e.repo_url,
      entry_id: e.entry_id,
      publisher_id: e.publisher_id,
      publisher_name: publisherName(snapshot, e.publisher_id),
      sign_state: e.sign_state,
      anchor: e.anchor,
      flags: e.flags ?? [],
      status: e.status ?? 'active',
      removed: e.removed,
      role: e.json.publisher_role,
      json: e.json,
    }));

    const my = aliasIds.map((id) => myRatings.get(id)).find(Boolean);
    const myRating = typeof my?.rating === 'number' ? my.rating : null;

    const entity: PaperEntity = {
      entity_id: entityId,
      alias_ids: aliasIds,
      title: pj.title,
      authors: pj.authors ?? [],
      primary: pj,
      categories: pj.categories ?? [],
      categoryLabel: (pj.categories ?? [''])[0] ?? '',
      categoryNorm: normalizeCategory((pj.categories ?? [''])[0] ?? ''),
      abstract: pj.abstract ?? '',
      contents: Array.isArray(pj.contents) ? pj.contents : [],
      venue: pj.venue ?? null,
      year: pj.year ?? null,
      anchor: sortedByAnchor[0].anchor,
      declared_at: pj.published_at,
      first_seen: list.map((e) => e.f).filter(Boolean).sort()[0] ?? undefined,
      flags: [...flags],
      status,
      entry_removed: entryRemoved,
      sources,
      versions,
      claims: [...claimsForEntity.map((v) => ({ record: v.record as ClaimRecordLike, publisher_id: v.publisher_id, grade: v.grade, identity_key: v.identity_key })), ...disputesForEntity],
      verified_author_keys: verifiedAuthorKeys,
      verified_author_names: verifiedAuthorNames,
      disputed,
      sigma: 0.5,
      pi: 0.5,
      tau: 0,
      S: 0,
      myRating,
      myComment: typeof my?.comment === 'string' ? my.comment : null,
      pending: !!my && (my as { pending?: boolean }).pending === true,
      comments: [],
      otherRatings: [],
      unverified_alias: alias.unverified.includes(entityId),
      publisher_ids: [...new Set(list.map((e) => e.publisher_id))],
      repo_urls: [...new Set(list.map((e) => e.repo_url))],
      _searchText: keywordSearchText({ title: pj.title, authors: pj.authors, categories: pj.categories, abstract: pj.abstract }),
    };
    entitiesRaw.push(entity);
    for (const id of aliasIds) byPaperId.set(id, entity);
  }

  // 依赖实体信息的评分计算
  const mySamples = entitiesRaw
    .filter((e) => e.myRating !== null)
    .map((e) => ({ authorKeys: e.verified_author_keys, rating: e.myRating as number, paperId: e.entity_id }));

  const subByRepo = new Map(subs.map((s) => [s.repo_url, s]));
  const reviewsByReviewer = new Map<string, RawReview[]>();
  for (const r of snapshot.reviews ?? []) {
    if (myPublisherId && r.publisher_id === myPublisherId) continue;
    if (r.sign_state === 'invalid') continue;
    const arr = reviewsByReviewer.get(r.publisher_id) ?? [];
    arr.push(r);
    reviewsByReviewer.set(r.publisher_id, arr);
  }

  for (const ent of entitiesRaw) {
    // 他人评分
    const ratings: { reviewerId: string; weight: number; rating: number }[] = [];
    const comments: PaperEntity['comments'] = [];
    for (const [reviewerId, list] of reviewsByReviewer) {
      const sub = list.map((r) => subByRepo.get(r.repo_url)).find(Boolean);
      if (!sub || !sub.enabled) continue;
      if (sub.scope !== 'reviews' && sub.scope !== 'both') continue;
      if (isBlocked({ raters: [reviewerId] }, blocksArg)) continue;
      if (isBlocked({ repos: [sub.repo_url] }, blocksArg)) continue;
      const eff = resolveEffectiveRating(
        list.map((r) => ({ reviewerId, review_id: r.review_id, paper_id: r.paper_id, rating: r.rating ?? undefined, comment: r.comment ?? undefined, created_at: r.created_at, supersedes: r.supersedes ?? undefined, withdraws: r.withdraws ?? undefined })),
        ent.alias_ids,
      );
      if (eff.rating) ratings.push({ reviewerId, weight: sub.weight, rating: eff.rating.value });
      if (eff.comment) comments.push({ reviewer: publisherName(snapshot, reviewerId), text: eff.comment.text, created_at: eff.comment.created_at, mine: false });
      if (eff.rating) ent.otherRatings.push({ reviewer: publisherName(snapshot, reviewerId), rating: eff.rating.value });
    }
    if (ent.myComment) comments.push({ reviewer: '我', text: ent.myComment, created_at: '', mine: true });
    comments.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    ent.comments = comments;
    const w = { alpha: opts.alpha ?? 0.6, beta: opts.beta ?? 0.25, gamma: opts.gamma ?? 0.15 };
    const m = opts.m ?? 2;
    const pi = computePi(ratings, m);
    const stats = computeAuthorAffinities(mySamples, ent.entity_id);
    const A = ent.verified_author_keys.length ? authorAffinity(ent.verified_author_keys, stats) : 0;
    const sigma = computeSigma(ent.myRating, A);
    const tau = computeTau(opts.now, ent.anchor, opts.halfLifeDays ?? 90);
    const sc = computeScore(sigma, pi, tau, w);
    ent.sigma = sc.sigma;
    ent.pi = sc.pi;
    ent.tau = sc.tau;
    ent.S = sc.S;
  }

  // 本地屏蔽（发布者 / 仓库 / 作者 / 论文）
  const visible = applyBlocks(entitiesRaw, blocksArg, (e) => ({
    publishers: e.publisher_ids,
    repos: e.repo_urls,
    authors: e.verified_author_keys,
    papers: e.alias_ids,
  }));

  const papers = sortPapers(visible, {
    mode: opts.mode ?? 'standard',
    includeInactive: !!opts.showInactive,
  });
  const byId = new Map<string, PaperEntity>();
  for (const p of entitiesRaw) byId.set(p.entity_id, p);
  return { papers, byId, byPaperId };
}

/** 相对时间：< 30 天显示「刚刚 / N 小时前 / N 天前」，否则 YYYY-MM-DD。 */
export function relativeTime(iso: string, now: number, lang: 'zh-CN' | 'en' = 'zh-CN'): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return iso;
  const diff = now - t;
  if (diff < 0) return new Date(t).toISOString().slice(0, 10);
  const hours = Math.floor(diff / 3600_000);
  if (hours < 1) return lang === 'zh-CN' ? '刚刚' : 'just now';
  const days = Math.floor(hours / 24);
  if (days < 30) {
    if (days < 1) return lang === 'zh-CN' ? `${hours} 小时前` : `${hours}h ago`;
    return lang === 'zh-CN' ? `${days} 天前` : `${days}d ago`;
  }
  return new Date(t).toISOString().slice(0, 10);
}

/** 绝对日期：YYYY/MM/DD（本地时区，月日补零）。 */
export function formatDate(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return iso;
  const d = new Date(t);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())}`;
}

export function formatScore(n: number): string {
  return (Math.round(n * 100) / 10).toFixed(1);
}
