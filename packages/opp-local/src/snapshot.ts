import type { AccountState } from './state';

/** 组装与网页后台 `/api/v1/snapshot` 同形的快照，交给 SPA 的 buildView 现算（docs 02 §7）。 */
export function buildSnapshot(state: AccountState, now: string) {
  return {
    cursor: 0,
    entries: state.entries.map((e) => ({
      repo_url: e.repo_url,
      entry_id: e.entry_id,
      publisher_id: e.publisher_id,
      paper_id: e.paper_id,
      d: e.d,
      g: e.g,
      f: e.f,
      anchor: e.anchor,
      flags: e.flags,
      status: e.status,
      sign_state: e.sign_state,
      removed: e.removed,
      json: e.json,
    })),
    reviews: state.reviews.map((r) => ({
      publisher_id: r.publisher_id,
      review_id: r.review_id,
      paper_id: r.paper_id,
      rating: r.rating,
      comment: r.comment,
      created_at: r.created_at,
      supersedes: r.supersedes,
      withdraws: r.withdraws,
      repo_url: r.repo_url,
      sign_state: r.sign_state,
    })),
    claims: state.claims.map((c) => ({
      publisher_id: c.publisher_id,
      record_id: c.record_id,
      kind: c.kind,
      paper_id: c.paper_id,
      json: c.json,
      sign_state: c.sign_state,
      repo_url: c.repo_url,
      created_at: c.created_at,
    })),
    publishers: state.publishers.map((p) => ({ repo_url: p.repo_url, id: p.id, json: p.json, flags: p.flags })),
    subscriptions: state.subscriptions.map((s) => ({ ...s })),
    blocks: state.blocks.map((b) => ({ ...b })),
    settings: { ...state.settings },
    my_ratings: state.my_ratings.map((m) => ({ ...m })),
    generated_at: now,
  };
}
