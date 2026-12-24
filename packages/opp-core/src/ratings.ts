export interface ReviewObservation {
  reviewerId: string;
  review_id: string;
  paper_id: string;
  rating?: number;
  comment?: string;
  created_at: string;
  supersedes?: string;
  withdraws?: string;
}

export interface EffectiveRating {
  rating: { value: number; created_at: string; review_id: string } | null;
  comment: { text: string; created_at: string; review_id: string } | null;
}

/**
 * 评分归并（协议 §6.5、§11.1、docs 03 §10）：
 * 1. 只看 paper_id ∈ aliasSet(p) 的记录；
 * 2. 按 (id, review_id) 去重（调用方按评论者分组传入，等价于同一 reviewerId 内去重）；
 * 3. excluded = 被任何 supersedes / withdraws 指向的 review_id；active = 其余；
 * 4. rating = active 中带 rating 的、created_at 最新的一条；comment 同理。
 */
export function resolveEffectiveRating(records: ReviewObservation[], aliasSet: string[]): EffectiveRating {
  const ids = new Set(aliasSet);
  const seen = new Set<string>();
  const deduped: ReviewObservation[] = [];
  for (const r of records) {
    const k = `${r.reviewerId}|${r.review_id}`;
    if (seen.has(k)) continue;
    seen.add(k);
    if (!ids.has(r.paper_id)) continue;
    if (r.rating === undefined && r.comment === undefined && !r.withdraws) continue;
    deduped.push(r);
  }
  const excluded = new Set<string>();
  for (const r of deduped) {
    if (r.supersedes) excluded.add(r.supersedes);
    if (r.withdraws) excluded.add(r.withdraws);
  }
  const active = deduped.filter((r) => !excluded.has(r.review_id));
  const latest = (pred: (r: ReviewObservation) => boolean): ReviewObservation | null => {
    const arr = active.filter(pred);
    if (!arr.length) return null;
    arr.sort((a, b) => (a.created_at === b.created_at ? (a.review_id < b.review_id ? -1 : 1) : a.created_at < b.created_at ? -1 : 1));
    return arr[arr.length - 1];
  };
  const ratingRec = latest((r) => typeof r.rating === 'number');
  const commentRec = latest((r) => typeof r.comment === 'string' && r.comment.length > 0);
  return {
    rating: ratingRec ? { value: ratingRec.rating as number, created_at: ratingRec.created_at, review_id: ratingRec.review_id } : null,
    comment: commentRec ? { text: commentRec.comment as string, created_at: commentRec.created_at, review_id: commentRec.review_id } : null,
  };
}

export interface SubscriberRating {
  reviewerId: string;
  weight: number;
  rating: number;
}

export const DEFAULT_M = 2;

/** π = [Σ ω_j·s_j + m·5] / [Σ ω_j + m] / 10；同一评分者多次出现取最大 ω。 */
export function computePi(ratings: SubscriberRating[], m: number = DEFAULT_M): number {
  const byReviewer = new Map<string, SubscriberRating>();
  for (const r of ratings) {
    const cur = byReviewer.get(r.reviewerId);
    if (!cur || r.weight > cur.weight) byReviewer.set(r.reviewerId, r);
  }
  let sumW = 0;
  let sumWS = 0;
  for (const r of byReviewer.values()) {
    const w = Math.max(0, Math.min(2, r.weight));
    sumW += w;
    sumWS += w * r.rating;
  }
  return (sumWS + m * 5) / (sumW + m) / 10;
}

export interface AuthorAffinitySample {
  authorKeys: string[];
  rating: number;
  /** 该评分对应哪篇论文（计算某篇论文的亲和时要排除其本身） */
  paperId?: string;
}

export interface AffinityStat {
  mu: number;
  n: number;
  A: number;
}

/** d = (μ−5)/5，c = n/(n+2)，A = tanh(2·d·c)。 */
export function affinityValue(mu: number, n: number): number {
  if (n <= 0) return 0;
  const d = (mu - 5) / 5;
  const c = n / (n + 2);
  return Math.tanh(2 * d * c);
}

/** 对每个作者键统计 μ、n、A（排除 excludePaperId 这篇）。 */
export function computeAuthorAffinities(samples: AuthorAffinitySample[], excludePaperId?: string): Map<string, AffinityStat> {
  const groups = new Map<string, number[]>();
  for (const s of samples) {
    if (excludePaperId && s.paperId === excludePaperId) continue;
    for (const k of s.authorKeys) {
      const arr = groups.get(k) ?? [];
      arr.push(s.rating);
      groups.set(k, arr);
    }
  }
  const out = new Map<string, AffinityStat>();
  for (const [k, arr] of groups) {
    const mu = arr.reduce((a, b) => a + b, 0) / arr.length;
    const n = arr.length;
    out.set(k, { mu, n, A: affinityValue(mu, n) });
  }
  return out;
}

/** A_U(p) = mean(A_U(a) over a(p))，没有作者键时为 0。 */
export function authorAffinity(authorKeys: string[], stats: Map<string, AffinityStat>): number {
  if (!authorKeys.length) return 0;
  let sum = 0;
  let cnt = 0;
  for (const k of authorKeys) {
    const s = stats.get(k);
    if (s) {
      sum += s.A;
      cnt += 1;
    }
  }
  if (cnt === 0) return 0;
  return sum / cnt;
}

export function computeSigma(myRating: number | null | undefined, A: number): number {
  if (typeof myRating === 'number') return myRating / 10;
  return 0.5 + 0.5 * A;
}

export const TAU_HALF_LIFE_DAYS = 90;

/** τ = 2^(−Δ天 / 90)，Δ天 = (now − anchor)。 */
export function computeTau(nowMs: number, anchorIso: string, halfLifeDays: number = TAU_HALF_LIFE_DAYS): number {
  const anchorMs = Date.parse(anchorIso);
  const deltaDays = (nowMs - anchorMs) / 86400_000;
  return Math.pow(2, -deltaDays / halfLifeDays);
}

export interface ScoreWeights {
  alpha: number;
  beta: number;
  gamma: number;
}

export const DEFAULT_WEIGHTS: ScoreWeights = { alpha: 0.6, beta: 0.25, gamma: 0.15 };

/** 约束：α ≥ β + γ，α + β + γ = 1，各 ≥ 0。 */
export function validateWeights(w: ScoreWeights): boolean {
  const eps = 1e-9;
  if (w.alpha < 0 || w.beta < 0 || w.gamma < 0) return false;
  if (Math.abs(w.alpha + w.beta + w.gamma - 1) > 1e-6) return false;
  return w.alpha + eps >= w.beta + w.gamma;
}

export interface ScoreBreakdown {
  sigma: number;
  pi: number;
  tau: number;
  S: number;
}

export function computeScore(
  sigma: number,
  pi: number,
  tau: number,
  w: ScoreWeights = DEFAULT_WEIGHTS,
): ScoreBreakdown {
  const S = w.alpha * sigma + w.beta * pi + w.gamma * tau;
  return { sigma, pi, tau, S };
}
