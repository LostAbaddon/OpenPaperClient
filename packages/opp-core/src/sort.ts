import { normalizeCategory } from './util';

export interface SortablePaper {
  entity_id: string;
  alias_ids?: string[];
  title: string;
  categories: string[];
  anchor: string;
  declared_at?: string;
  first_seen?: string;
  flags?: string[];
  status?: 'active' | 'retracted' | 'withdrawn';
  entry_removed?: boolean;
  sigma: number;
  pi: number;
  tau: number;
  S: number;
}

export type SortMode = 'standard' | 'time_desc' | 'time_asc' | 'custom';

export interface SortOptions {
  mode: SortMode;
  includeInactive?: boolean;
  /** 自定义模式下排序可换权重，但必须已满足约束（校验由调用方做） */
}

export function isPaperVisible(p: Pick<SortablePaper, 'status' | 'entry_removed'>): boolean {
  return (p.status ?? 'active') === 'active' && !p.entry_removed;
}

function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function timeAscKey(p: SortablePaper): string {
  // 时间正序：declared_before_history 的条目按 F 定位（协议 §9.4）
  if ((p.flags ?? []).includes('declared_before_history') && p.first_seen) return p.first_seen;
  return p.anchor;
}

/** 全库单一排序，按评分与发布时间（协议 §11.6）。 */
export function sortPapers<T extends SortablePaper>(papers: T[], opts: SortOptions): T[] {
  const visible = opts.includeInactive ? papers : papers.filter(isPaperVisible);
  const cmp = (a: T, b: T): number => {
    if (opts.mode === 'time_desc') {
      return -cmpStr(a.anchor, b.anchor) || cmpStr(a.entity_id, b.entity_id);
    }
    if (opts.mode === 'time_asc') {
      return cmpStr(timeAscKey(a), timeAscKey(b)) || cmpStr(a.entity_id, b.entity_id);
    }
    // standard / custom
    const dS = b.S - a.S;
    if (Math.abs(dS) > 1e-9) return dS;
    const dAnchor = -cmpStr(a.anchor, b.anchor); // anchor 更晚在前
    if (dAnchor !== 0) return dAnchor;
    return cmpStr(a.entity_id, b.entity_id);
  };
  return [...visible].sort(cmp);
}

/** 简单搜索：标题、作者名、分类、摘要。 */
export function searchPapers<T extends SortablePaper & { _searchText?: string }>(papers: T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return papers;
  return papers.filter((p) => {
    const text = p._searchText ?? `${p.title} ${(p.categories ?? []).join(' ')}`;
    return text.toLowerCase().includes(q);
  });
}
