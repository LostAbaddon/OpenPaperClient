import { canonicalizeJson } from './canonical';
import { normalizeTitle, sha256Hex } from './util';
import type { Author, Entry } from './types';

export function normalizeDoi(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  let s = raw.trim();
  if (!s) return null;
  s = s.replace(/^https?:\/\/(dx\.)?doi\.org\//i, '');
  s = s.replace(/^doi:\s*/i, '');
  s = s.trim().toLowerCase();
  return s || null;
}

/** arXiv 编号：去掉版本号后缀 vN；旧式编号保留斜杠（cs/0601001）。 */
export function normalizeArxiv(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  let s = raw.trim();
  if (!s) return null;
  s = s.replace(/^https?:\/\/arxiv\.org\/(abs|pdf)\//i, '');
  s = s.replace(/^arxiv:\s*/i, '');
  s = s.replace(/\.pdf$/i, '');
  s = s.replace(/v\d+$/i, '');
  s = s.trim();
  return s || null;
}

/** 去掉 utm_* 查询参数与片段；其余保持原样。 */
export function normalizeWebUrl(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  let s = raw.trim();
  if (!s) return null;
  const hashAt = s.indexOf('#');
  if (hashAt >= 0) s = s.slice(0, hashAt);
  const qAt = s.indexOf('?');
  if (qAt >= 0) {
    const base = s.slice(0, qAt);
    const query = s.slice(qAt + 1);
    const kept = query.split('&').filter((p) => p && !/^utm_/i.test(p));
    s = kept.length ? `${base}?${kept.join('&')}` : base;
  }
  return s.trim() || null;
}

export function normalizeIdentifier(raw: string): { prefix: 'doi' | 'arxiv' | 'web'; id: string } | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return null;
  if (/^doi:/i.test(s) || /^https?:\/\/(dx\.)?doi\.org\//i.test(s)) {
    const d = normalizeDoi(s);
    return d ? { prefix: 'doi', id: `doi:${d}` } : null;
  }
  if (/^arxiv:/i.test(s) || /arxiv\.org\//i.test(s) || /^\d{4}\.\d{4,5}(v\d+)?$/i.test(s) || /^[a-z-]+(\.[A-Z]{2})?\/\d{7}(v\d+)?$/i.test(s)) {
    const a = normalizeArxiv(s);
    return a ? { prefix: 'arxiv', id: `arxiv:${a}` } : null;
  }
  if (/^https?:\/\//i.test(s)) {
    const u = normalizeWebUrl(s);
    return u ? { prefix: 'web', id: `web:${u}` } : null;
  }
  return null;
}

/** 作者姓氏：family；缺失取 name 的最后一个词；NFKC + 小写。 */
export function normalizedFamily(a: Author): string {
  const raw = (a.family ?? '').trim() || (a.name ?? '').trim().split(/\s+/).slice(-1)[0] || '';
  return raw.normalize('NFKC').toLowerCase().trim();
}

export function fingerprintInput(entry: Pick<Entry, 'authors' | 'title'> & { year?: number; published_at?: string }) {
  let year: number | null = typeof entry.year === 'number' ? entry.year : null;
  if (year === null && typeof entry.published_at === 'string' && /^\d{4}/.test(entry.published_at)) {
    year = Number(entry.published_at.slice(0, 4));
  }
  return {
    a: (entry.authors ?? []).map(normalizedFamily),
    t: normalizeTitle(entry.title ?? ''),
    y: year,
  };
}

export function fingerprint(entry: Pick<Entry, 'authors' | 'title'> & { year?: number; published_at?: string }): string {
  return sha256Hex(canonicalizeJson(fingerprintInput(entry)));
}

/** 按优先级 doi > arxiv > web > opp:sha256 取第一个可用的 paper_id。 */
export function makePaperId(entry: Entry): string {
  const ids = entry.identifiers ?? {};
  const doi = ids.doi ? normalizeDoi(ids.doi) : null;
  if (doi) return `doi:${doi}`;
  const arxiv = ids.arxiv ? normalizeArxiv(ids.arxiv) : null;
  if (arxiv) return `arxiv:${arxiv}`;
  const web = ids.url ? normalizeWebUrl(ids.url) : null;
  if (web) return `web:${web}`;
  return `opp:sha256:${fingerprint(entry)}`;
}

/** 一个条目的全部标识（自身 identifiers + versions[]），已规范化。 */
export function entryIdentifiers(entry: Entry): string[] {
  const out = new Set<string>();
  const ids = entry.identifiers ?? {};
  if (ids.doi) {
    const d = normalizeDoi(ids.doi);
    if (d) out.add(`doi:${d}`);
  }
  if (ids.arxiv) {
    const a = normalizeArxiv(ids.arxiv);
    if (a) out.add(`arxiv:${a}`);
  }
  if (ids.url) {
    const w = normalizeWebUrl(ids.url);
    if (w) out.add(`web:${w}`);
  }
  for (const v of entry.versions ?? []) {
    if (v.doi) {
      const d = normalizeDoi(v.doi);
      if (d) out.add(`doi:${d}`);
    }
    if (v.arxiv) {
      const a = normalizeArxiv(v.arxiv);
      if (a) out.add(`arxiv:${a}`);
    }
    if (v.url) {
      const w = normalizeWebUrl(v.url);
      if (w) out.add(`web:${w}`);
    }
  }
  return [...out];
}

export const PAPER_ID_RE = /^(doi:.+|arxiv:.+|web:.+|opp:sha256:[0-9a-f]{64})$/;

export function isValidPaperId(id: unknown): id is string {
  return typeof id === 'string' && PAPER_ID_RE.test(id) && /\S/.test(id.slice(id.indexOf(':') + 1));
}
