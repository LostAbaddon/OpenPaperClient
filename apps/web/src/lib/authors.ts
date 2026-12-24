import type { PaperEntity, ViewResult } from './view';

/** 已认证作者位：author_position（从 1 起）→ 身份键与显示名。 */
export function verifiedKeyByPosition(entity: PaperEntity): Map<number, { key: string; name: string }> {
  const out = new Map<number, { key: string; name: string }>();
  for (const c of entity.claims) {
    if (c.grade !== 'verified') continue;
    const pos = c.record.author_position;
    if (typeof pos === 'number' && pos >= 1 && !out.has(pos)) {
      out.set(pos, { key: c.identity_key, name: c.record.claimant?.name ?? c.identity_key });
    }
  }
  return out;
}

/** 该作者（已认证身份键）的论文实体，顺序沿用当前视图（已按排序与屏蔽过滤）。 */
export function papersOfAuthor(view: ViewResult, key: string): PaperEntity[] {
  return view.papers.filter((p) => p.verified_author_keys.includes(key));
}

/** 该作者的显示名：取任一已认证认领里的 claimant.name，取不到退身份键。 */
export function authorNameOf(view: ViewResult, key: string): string {
  for (const p of view.papers) {
    for (const c of p.claims) {
      if (c.grade === 'verified' && c.identity_key === key && c.record.claimant?.name) return c.record.claimant.name;
    }
  }
  return key;
}
