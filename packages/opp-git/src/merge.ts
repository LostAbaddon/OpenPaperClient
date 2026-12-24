import type { ClaimsFile, PapersFile, PublisherFile, ReviewsFile, SubscriptionsFile } from '@opp/core';

/** 按 key 合并：远端条目保留，本地同名覆盖；远端独有保留；本地独有追加（docs 04 §6.2）。 */
export function mergeByKey<T>(remote: T[], local: T[], keyOf: (t: T) => string): T[] {
  const out: T[] = [];
  const localMap = new Map<string, T>();
  for (const l of local) localMap.set(keyOf(l), l);
  const seen = new Set<string>();
  for (const r of remote) {
    const k = keyOf(r);
    seen.add(k);
    out.push(localMap.get(k) ?? r);
  }
  for (const l of local) {
    const k = keyOf(l);
    if (!seen.has(k)) out.push(l);
  }
  return out;
}

export function mergePapersFile(remote: PapersFile, local: PapersFile): PapersFile {
  return { ...local, entries: mergeByKey(remote.entries ?? [], local.entries ?? [], (e) => e.entry_id) };
}

export function mergeReviewsFile(remote: ReviewsFile, local: ReviewsFile): ReviewsFile {
  return { ...local, reviews: mergeByKey(remote.reviews ?? [], local.reviews ?? [], (r) => r.review_id) };
}

export function mergeClaimsFile(remote: ClaimsFile, local: ClaimsFile): ClaimsFile {
  return { ...local, records: mergeByKey(remote.records ?? [], local.records ?? [], (r) => r.record_id) };
}

export function mergePublisherFile(remote: PublisherFile, local: PublisherFile): PublisherFile {
  if (remote.id !== local.id) throw new Error('GIT.OPP_OTHER_OWNER');
  const mergeUnique = <T>(a: T[], b: T[], keyOf: (t: T) => string): T[] => {
    const out = [...a];
    const seen = new Set(a.map(keyOf));
    for (const x of b) if (!seen.has(keyOf(x))) out.push(x);
    return out;
  };
  return {
    ...local,
    keys: mergeUnique(remote.keys ?? [], local.keys ?? [], (k) => k.key_id),
    members: mergeUnique(remote.members ?? [], local.members ?? [], (m) => m.key_id),
    rotations: mergeUnique(remote.rotations ?? [], local.rotations ?? [], (r) => `${r.old_key_id}->${r.new_key_id}`),
    revoked_keys: mergeUnique(remote.revoked_keys ?? [], local.revoked_keys ?? [], (r) => r.key_id),
  };
}

export function mergeSubscriptionsFile(remote: SubscriptionsFile, local: SubscriptionsFile): SubscriptionsFile {
  const key = (s: { repo_url: string }) => s.repo_url.replace(/\.git$/, '').replace(/\/+$/, '').toLowerCase();
  const out: SubscriptionsFile['subscriptions'] = [];
  const map = new Map<string, SubscriptionsFile['subscriptions'][number]>();
  for (const s of remote.subscriptions ?? []) map.set(key(s), { ...s });
  for (const s of local.subscriptions ?? []) {
    const k = key(s);
    const cur = map.get(k);
    if (cur) {
      const scope = cur.scope === s.scope ? cur.scope : 'both';
      map.set(k, { ...cur, scope, weight: Math.max(cur.weight ?? 0, s.weight ?? 0) });
    } else map.set(k, s);
  }
  out.push(...map.values());
  return { ...local, subscriptions: out };
}
