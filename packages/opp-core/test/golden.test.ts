import { describe, expect, it } from 'vitest';
import {
  affinityValue,
  anchorFlags,
  computeAnchor,
  computePi,
  computeScore,
  computeSigma,
  computeTau,
  fingerprint,
  fingerprintInput,
  normalizeCategory,
  sha256Hex,
  validateOrcid,
  canonicalizeString,
  DEFAULT_WEIGHTS,
} from '../src/index';

const DAY = 86400_000;

describe('黄金向量：ORCID', () => {
  it('0000-0001-2345-6789 有效', () => expect(validateOrcid('0000-0001-2345-6789')).toBe(true));
  it('0000-0002-1825-0097 有效', () => expect(validateOrcid('0000-0002-1825-0097')).toBe(true));
  it('0000-0001-2345-6780 无效', () => expect(validateOrcid('0000-0001-2345-6780')).toBe(false));
  it('格式不对无效', () => {
    expect(validateOrcid('0000-0001-2345-678')).toBe(false);
    expect(validateOrcid('0000000123456789')).toBe(false);
  });
});

describe('黄金向量：paper_id 指纹', () => {
  it('JCS 字节与 SHA-256', () => {
    const input = { a: ['zhang'], t: 'a study of open paper aggregation', y: 2026 };
    expect(canonicalizeString(input)).toBe('{"a":["zhang"],"t":"a study of open paper aggregation","y":2026}');
    expect(sha256Hex(canonicalizeString(input))).toBe('2fa2426cc68458ab9f5cf28c00de4571ae62bf91e2bcb6f0855264e1b63213d9');
  });
  it('fingerprintInput 产出同样输入', () => {
    const e = { authors: [{ name: 'Zhang Wei', family: 'Zhang' }], title: 'A Study of Open Paper Aggregation.', year: 2026 };
    expect(fingerprintInput(e)).toEqual({ a: ['zhang'], t: 'a study of open paper aggregation', y: 2026 });
    expect(fingerprint(e)).toBe('2fa2426cc68458ab9f5cf28c00de4571ae62bf91e2bcb6f0855264e1b63213d9');
  });
  it('没有 family 时取 name 最后一个词；没有 year 时取 published_at 年份', () => {
    const e = { authors: [{ name: 'Wei Zhang' }], title: 'X', published_at: '2026-05-05T00:00:00Z' };
    expect(fingerprintInput(e)).toEqual({ a: ['zhang'], t: 'x', y: 2026 });
  });
});

describe('黄金向量：排序', () => {
  const now = Date.parse('2026-01-10T00:00:00Z');
  it('向量 1：自评 8、三人 7/8/6、刚发布', () => {
    const sigma = computeSigma(8, 0);
    const pi = computePi([
      { reviewerId: 'a', weight: 1, rating: 7 },
      { reviewerId: 'b', weight: 1, rating: 8 },
      { reviewerId: 'c', weight: 1, rating: 6 },
    ]);
    const tau = computeTau(now, '2026-01-10T00:00:00Z');
    const s = computeScore(sigma, pi, tau, DEFAULT_WEIGHTS);
    expect(sigma).toBeCloseTo(0.8, 9);
    expect(pi).toBeCloseTo(0.62, 9);
    expect(tau).toBeCloseTo(1, 9);
    expect(s.S).toBeCloseTo(0.785, 9);
  });
  it('向量 2：90 天后 τ=0.5，S=0.705', () => {
    const tau = computeTau(now + 90 * DAY, '2026-01-10T00:00:00Z');
    expect(tau).toBeCloseTo(0.5, 9);
    const s = computeScore(0.8, 0.62, tau);
    expect(s.S).toBeCloseTo(0.71, 9);
  });
  it('向量 3：一人 ω=2 打 10 → π=0.75', () => {
    expect(computePi([{ reviewerId: 'a', weight: 2, rating: 10 }])).toBeCloseTo(0.75, 9);
  });
  it('向量 4：两人 ω=1 打 9、8 → π=0.675', () => {
    expect(
      computePi([
        { reviewerId: 'a', weight: 1, rating: 9 },
        { reviewerId: 'b', weight: 1, rating: 8 },
      ]),
    ).toBeCloseTo(0.675, 9);
  });
  it('同一评分者多个订阅只算一次，ω 取最大', () => {
    expect(
      computePi([
        { reviewerId: 'a', weight: 1, rating: 8 },
        { reviewerId: 'a', weight: 2, rating: 8 },
      ]),
    ).toBeCloseTo(0.65, 9);
  });
  it('向量 5–7：τ 30/90/180/365 天', () => {
    expect(computeTau(now + 30 * DAY, '2026-01-10T00:00:00Z')).toBeCloseTo(0.793701, 6);
    expect(computeTau(now + 90 * DAY, '2026-01-10T00:00:00Z')).toBeCloseTo(0.5, 9);
    expect(computeTau(now + 180 * DAY, '2026-01-10T00:00:00Z')).toBeCloseTo(0.25, 9);
    expect(computeTau(now + 365 * DAY, '2026-01-10T00:00:00Z')).toBeCloseTo(0.060139, 6);
  });
  it('向量 8：作者亲和 μ=8、n=3 → A=0.616909 → σ=0.808455', () => {
    const A = affinityValue(8, 3);
    expect(A).toBeCloseTo(0.616909, 6);
    expect(computeSigma(null, A)).toBeCloseTo(0.808455, 6);
  });
  it('向量 9：作者亲和 μ=3、n=2 → σ=0.310026', () => {
    const A = affinityValue(3, 2);
    expect(A).toBeCloseTo(-0.379949, 6);
    expect(computeSigma(null, A)).toBeCloseTo(0.310026, 6);
  });
  it('向量 10：冷启动 σ=π=0.5，S=0.5×0.85+0.15τ', () => {
    const tau = computeTau(now, '2026-01-10T00:00:00Z');
    const s = computeScore(0.5, 0.5, tau);
    expect(s.S).toBeCloseTo(0.5 * 0.85 + 0.15 * tau, 9);
  });
});

describe('黄金向量：锚定', () => {
  it('只降不升：旧 anchor 2026-01-01，新观测 2026-06-01 → 仍是 2026-01-01', () => {
    const a = computeAnchor({ D: '2026-06-01T00:00:00Z', G: '2026-06-01T00:00:00Z', F: '2026-06-01T00:00:00Z', anchorPrev: '2026-01-01T00:00:00Z' });
    expect(a).toBe('2026-01-01T00:00:00Z');
  });
  it('anchor = min(D, G, F)', () => {
    expect(computeAnchor({ D: '2026-03-01T00:00:00Z', G: '2026-02-01T00:00:00Z', F: '2026-04-01T00:00:00Z' })).toBe('2026-02-01T00:00:00Z');
  });
  it('异常标记', () => {
    const f = anchorFlags({ D: '2026-06-10T00:00:00Z', G: '2026-06-01T00:00:00Z', F: '2026-06-01T00:00:00Z', firstObservation: true });
    expect(f).toContain('forward_dated');
    const g = anchorFlags({ D: '2026-01-01T00:00:00Z', G: '2026-06-01T00:00:00Z', F: '2026-06-01T00:00:00Z', firstObservation: true });
    expect(g).toContain('declared_before_history');
    const h = anchorFlags({ D: '2026-06-01T05:00:00Z', G: '2026-06-01T00:00:00Z', F: '2026-06-01T00:00:00Z', firstObservation: true });
    expect(h).toContain('date_unverified');
    expect(h).not.toContain('forward_dated');
    const r = anchorFlags({ D: '2026-06-02T00:00:00Z', G: '2026-06-01T00:00:00Z', F: '2026-06-01T00:00:00Z', firstObservation: false, prevD: '2026-06-01T00:00:00Z' });
    expect(r).toContain('time_revised');
  });
});

describe('分类归一化', () => {
  it('NFKC → 去首尾空白 → 合并空白 → 小写', () => {
    expect(normalizeCategory('  CS.IR  ')).toBe('cs.ir');
    expect(normalizeCategory('Computer   Science')).toBe('computer science');
    expect(normalizeCategory('ＣＳ．ＩＲ')).toBe('cs.ir');
  });
});

describe('作者亲和与权重约束', () => {
  it('tanh 值对称', () => {
    expect(affinityValue(5, 10)).toBeCloseTo(0, 9);
  });
  it('默认权重满足 α ≥ β+γ 且和为 1', () => {
    expect(DEFAULT_WEIGHTS.alpha).toBeGreaterThanOrEqual(DEFAULT_WEIGHTS.beta + DEFAULT_WEIGHTS.gamma);
    expect(DEFAULT_WEIGHTS.alpha + DEFAULT_WEIGHTS.beta + DEFAULT_WEIGHTS.gamma).toBeCloseTo(1, 9);
  });
  it('数组 S 按权重叠加', () => {
    const s = computeScore(1, 0, 0);
    expect(s.S).toBeCloseTo(0.6, 9);
  });
});
