export type BlockKind = 'publisher' | 'repo' | 'author' | 'rater' | 'paper';

export interface Block {
  id?: string;
  kind: BlockKind;
  key: string;
  label?: string;
  created_at?: string;
}

export interface BlockTarget {
  publishers?: string[];
  repos?: string[];
  authors?: string[];
  raters?: string[];
  papers?: string[];
}

/** 判断一个对象是否被屏蔽（五类：publisher / repo / author / rater / paper，paper 按别名集合匹配）。 */
export function isBlocked(target: BlockTarget, blocks: Block[]): boolean {
  for (const b of blocks) {
    if (b.kind === 'publisher' && (target.publishers ?? []).includes(b.key)) return true;
    if (b.kind === 'repo' && (target.repos ?? []).includes(b.key)) return true;
    if (b.kind === 'author' && (target.authors ?? []).includes(b.key)) return true;
    if (b.kind === 'rater' && (target.raters ?? []).includes(b.key)) return true;
    if (b.kind === 'paper' && (target.papers ?? []).includes(b.key)) return true;
  }
  return false;
}

/** 在查询输出前统一过滤，不改库（协议 §8.7）。 */
export function applyBlocks<T>(items: T[], blocks: Block[], extract: (item: T) => BlockTarget): T[] {
  if (!blocks.length) return items;
  return items.filter((it) => !isBlocked(extract(it), blocks));
}

/** 归一化仓库 URL 作为 repo 键：https://host/owner/repo（小写 host，去 .git 与尾部 /）。 */
export function normalizeRepoUrl(url: string): string {
  let s = (url ?? '').trim();
  s = s.replace(/^git@([^:]+):/, 'https://$1/');
  s = s.replace(/^ssh:\/\/git@/, 'https://');
  s = s.replace(/\.git$/i, '');
  s = s.replace(/\/+$/, '');
  const m = s.match(/^(https?:\/\/)([^/]+)(\/.*)$/i);
  if (m) return `${m[1].toLowerCase()}${m[2].toLowerCase()}${m[3]}`;
  return s;
}
