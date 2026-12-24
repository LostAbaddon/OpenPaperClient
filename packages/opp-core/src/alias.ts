import { entryIdentifiers } from './paperid';
import type { Entry, SignState } from './types';

export interface AliasEntryInput {
  paper_id: string;
  entry_id: string;
  repo_url: string;
  publisher_id: string;
  sign_state: SignState;
  entry: Pick<Entry, 'identifiers' | 'versions'>;
  /** 该条目的发布人是否就是这篇论文的已认证作者（由认领结果给出） */
  is_verified_author?: boolean;
}

export interface AliasConflict {
  ids: string[];
  dois: string[];
  arxivs: string[];
}

export interface AliasResult {
  /** 实体代表 id → 别名集合（升序） */
  sets: Map<string, string[]>;
  /** 任意 paper_id → 实体代表 id */
  entityOf: Map<string, string>;
  conflicts: AliasConflict[];
}

class UnionFind {
  parent = new Map<string, string>();
  find(x: string): string {
    if (!this.parent.has(x)) this.parent.set(x, x);
    let root = x;
    while (this.parent.get(root) !== root) root = this.parent.get(root)!;
    let cur = x;
    while (this.parent.get(cur) !== root) {
      const next = this.parent.get(cur)!;
      this.parent.set(cur, root);
      cur = next;
    }
    return root;
  }
  union(a: string, b: string): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
  }
}

/**
 * 别名并集（协议 §10.3）：
 * 只从 signed 条目的 identifiers 与 versions[] 收集标识做 union-find；
 * 同一集合出现多于 1 个 doi: 或 arxiv: → alias_conflict，撤销该集合合并；
 * 集合 > 1 且无任何桥接来源是已认证作者 → alias_unverified（仍合并）。
 */
export function buildAliasSets(entries: AliasEntryInput[]): AliasResult & { unverified: string[] } {
  const uf = new UnionFind();
  const bridgeAuthor = new Map<string, boolean>();

  for (const e of entries) {
    if (e.sign_state !== 'signed') continue;
    uf.find(e.paper_id);
    const ids = entryIdentifiers(e.entry as Entry);
    let bridges = false;
    for (const id of ids) {
      if (id === e.paper_id) continue;
      uf.union(e.paper_id, id);
      bridges = true;
    }
    if (bridges && e.is_verified_author) bridgeAuthor.set(e.paper_id, true);
  }

  // 收集所有出现过的 id（含仅通过版本声明的 id）
  const allIds = new Set<string>();
  const idsByRoot = new Map<string, Set<string>>();
  for (const key of [...uf.parent.keys()]) {
    const root = uf.find(key);
    const set = idsByRoot.get(root) ?? new Set<string>();
    set.add(key);
    idsByRoot.set(root, set);
    allIds.add(key);
  }
  // 单元素成员（没有任何桥接声明）也各有各的实体
  const sets = new Map<string, string[]>();
  const entityOf = new Map<string, string>();
  const conflicts: AliasConflict[] = [];

  // 处理冲突与未验证
  // 先计算每个 root 下所有桥接来源的 paper_id（条目自身 id）
  const rootOfPaper = new Map<string, string>();
  for (const e of entries) {
    if (e.sign_state !== 'signed') continue;
    rootOfPaper.set(e.paper_id, uf.find(e.paper_id));
  }
  const verifiedRoots = new Set<string>();
  for (const [pid, ok] of bridgeAuthor) {
    if (ok) verifiedRoots.add(uf.find(pid));
  }

  const conflictRoots = new Set<string>();
  for (const [root, set] of idsByRoot) {
    const ids = [...set].sort();
    const dois = ids.filter((id) => id.startsWith('doi:'));
    const arxivs = ids.filter((id) => id.startsWith('arxiv:'));
    if (dois.length > 1 || arxivs.length > 1) {
      conflictRoots.add(root);
      conflicts.push({ ids, dois, arxivs });
      for (const id of ids) {
        sets.set(id, [id]);
        entityOf.set(id, id);
      }
    }
  }
  const unverified: string[] = [];
  for (const [root, set] of idsByRoot) {
    if (conflictRoots.has(root)) continue;
    const ids = [...set].sort();
    const entityId = ids[0];
    sets.set(entityId, ids);
    for (const id of ids) entityOf.set(id, entityId);
    if (ids.length > 1 && !verifiedRoots.has(root)) unverified.push(entityId);
  }
  // 未在 parent 中出现的 paper_id（例如 unsigned 条目）也确保存在映射
  for (const e of entries) {
    if (!entityOf.has(e.paper_id)) {
      sets.set(e.paper_id, [e.paper_id]);
      entityOf.set(e.paper_id, e.paper_id);
    }
  }
  return { sets, entityOf, conflicts, unverified };
}

/** 给定实体代表 id 或任意成员 id，取该实体的全部 paper_id（升序）。 */
export function aliasSetFor(result: AliasResult, paperId: string): string[] {
  const entity = result.entityOf.get(paperId) ?? paperId;
  return result.sets.get(entity) ?? [paperId];
}
