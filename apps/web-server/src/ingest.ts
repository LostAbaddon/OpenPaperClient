import type Database from 'better-sqlite3';
import {
  anchorFlags,
  checkTofu,
  computeAnchor,
  contentMediaType,
  nowUtc,
  OppError,
  sha256Hex,
  validateClaimsFile,
  validatePapersFile,
  validateReviewsFile,
  verifyFile,
  verifyPublisher,
  type ClaimRecord,
  type ClaimsFile,
  type Entry,
  type IdentityPin,
  type PapersFile,
  type PublisherFile,
  type ReviewRecord,
  type ReviewsFile,
  type SignState,
} from '@opp/core';
import { GitHubProvider, parseRepoUrl, type CommitInfo, type RepoRef } from '@opp/git';
import type { ServerConfig } from './config';
import { assertRepoUrlAllowed } from './ssrf';

export interface IngestOptions {
  cfg: ServerConfig;
  db: Database.Database;
  repoUrl: string;
  token?: string;
  scope: 'papers' | 'reviews' | 'both';
  now?: string;
}

export interface IngestResult {
  ok: boolean;
  commitSha?: string;
  errorCode?: string;
  changed?: boolean;
  entries?: number;
  reviews?: number;
  claims?: number;
}

function dec(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

function tryJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function pushChange(db: Database.Database, entityType: string, entityId: string, op: string, payload: unknown, at: string): void {
  db.prepare('INSERT INTO changelog (entity_type, entity_id, op, payload_json, at) VALUES (?,?,?,?,?)').run(entityType, entityId, op, JSON.stringify(payload ?? null), at);
}

export function providerFor(cfg: ServerConfig, token?: string): GitHubProvider {
  return new GitHubProvider({ token, fetchImpl: globalThis.fetch as never });
}

/** 求引入条目的提交时间 G：沿 history 从旧到新，找第一个包含该 entry_id 的提交（docs 03 §7）。 */
export async function getEntryCommitTime(
  provider: GitHubProvider,
  ref: RepoRef,
  branch: string,
  entryId: string,
  history: CommitInfo[],
): Promise<string | null> {
  const commits = [...history].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  for (const c of commits) {
    try {
      const f = await provider.readFile(ref, c.sha, '.opp/papers.json');
      if (!f) continue;
      const parsed = tryJson(dec(f.bytes)) as PapersFile | null;
      if (parsed && Array.isArray(parsed.entries) && parsed.entries.some((e) => e.entry_id === entryId)) return c.date;
    } catch {
      /* 无法读取该提交内容时跳过 */
    }
  }
  return null;
}

export async function ingestRepo(opts: IngestOptions): Promise<IngestResult> {
  const { cfg, db, repoUrl, token, scope } = opts;
  const now = opts.now ?? nowUtc();
  const startedAt = now;
  const logFetch = (ok: boolean, commitSha: string | null, errorCode: string | null) => {
    db.prepare('INSERT INTO fetch_log (repo_url, started_at, finished_at, ok, commit_sha, error_code) VALUES (?,?,?,?,?,?)').run(
      repoUrl,
      startedAt,
      nowUtc(),
      ok ? 1 : 0,
      commitSha,
      errorCode,
    );
  };
  const fail = (code: string, message: string): IngestResult => {
    logFetch(false, null, code);
    db.prepare('UPDATE subscriptions SET last_fetch_at = ?, last_error = ? WHERE repo_url = ?').run(now, code, repoUrl);
    return { ok: false, errorCode: code };
  };

  let ref: RepoRef;
  try {
    ref = parseRepoUrl(repoUrl);
    await assertRepoUrlAllowed(repoUrl, cfg);
  } catch (e) {
    return fail((e as OppError).code ?? 'GIT.URL_INVALID', (e as Error).message);
  }

  const provider = providerFor(cfg, token);
  let state;
  try {
    state = await provider.probeState(ref);
  } catch (e) {
    return fail((e as OppError).code ?? 'GIT.NETWORK', (e as Error).message);
  }
  if (state.isEmpty) return fail('GIT.EMPTY', '仓库为空');

  const branch = state.defaultBranch ?? state.headSha!;
  const headSha = state.headSha!;
  const refsRow = db.prepare('SELECT head_sha FROM refs_state WHERE repo_url = ?').get(repoUrl) as { head_sha?: string } | undefined;
  const subRow = db.prepare('SELECT * FROM subscriptions WHERE repo_url = ?').get(repoUrl) as Record<string, unknown> | undefined;
  const lastSha = refsRow?.head_sha ?? (subRow?.last_commit_sha as string | undefined) ?? null;

  if (lastSha === headSha) {
    db.prepare('UPDATE subscriptions SET last_fetch_at = ?, last_error = NULL WHERE repo_url = ?').run(now, repoUrl);
    logFetch(true, headSha, null);
    return { ok: true, commitSha: headSha, changed: false };
  }

  // 历史改写检测
  let historyRewritten = false;
  if (lastSha) {
    try {
      historyRewritten = !(await provider.isAncestor(ref, lastSha, headSha));
    } catch {
      historyRewritten = false;
    }
  }

  // 1. publisher.json
  const pubFileRaw = await provider.readFile(ref, branch, '.opp/publisher.json').catch(() => null);
  if (!pubFileRaw) return fail('GIT.OPP_MALFORMED', '缺少 .opp/publisher.json');
  const pubFile = tryJson(dec(pubFileRaw.bytes)) as PublisherFile | null;
  if (!pubFile) return fail('GIT.OPP_MALFORMED', 'publisher.json 不是合法 JSON');
  const pubCheck = verifyPublisher(pubFile);
  if (pubCheck.status !== 'signed') {
    db.prepare('INSERT OR REPLACE INTO fetch_errors (repo_url, path, sha256, content, error_code, captured_at) VALUES (?,?,?,?,?,?)').run(
      repoUrl,
      '.opp/publisher.json',
      sha256Hex(pubFileRaw.bytes),
      dec(pubFileRaw.bytes).slice(0, 65536),
      pubCheck.reasons.join(',') || 'PUBLISHER_INVALID',
      now,
    );
    return fail('OPP.INVALID_PUBLISHER', 'publisher.json 校验失败: ' + pubCheck.reasons.join(','));
  }

  // 2. TOFU
  const pinRow = db.prepare('SELECT * FROM identity_pins WHERE repo_url = ?').get(repoUrl) as
    | { pinned_id: string; known_keys_json: string; pinned_at: string }
    | undefined;
  const pin: IdentityPin | null = pinRow ? { repo_url: repoUrl, pinned_id: pinRow.pinned_id, known_keys: JSON.parse(pinRow.known_keys_json), pinned_at: pinRow.pinned_at } : null;
  const tofu = checkTofu(pin, pubFile, now);
  if (!pin) {
    db.prepare('INSERT OR REPLACE INTO identity_pins (repo_url, pinned_id, known_keys_json, pinned_at) VALUES (?,?,?,?)').run(
      repoUrl,
      tofu.pinned_id,
      JSON.stringify(tofu.next_known_keys),
      now,
    );
  } else if (!tofu.identity_changed) {
    db.prepare('UPDATE identity_pins SET known_keys_json = ? WHERE repo_url = ?').run(JSON.stringify(tofu.next_known_keys), repoUrl);
  } else {
    // 身份被更换：按新身份记录新钉住，旧身份历史保留（条目仍在，但 publisher_id 不同）
    db.prepare('UPDATE identity_pins SET pinned_id = ?, known_keys_json = ?, pinned_at = ? WHERE repo_url = ?').run(
      tofu.pinned_id,
      JSON.stringify(tofu.next_known_keys),
      now,
      repoUrl,
    );
  }
  const tofuFlags = [...new Set([...(tofu.flags ?? []), ...(historyRewritten ? ['history_rewritten'] : [])])];
  db.prepare('INSERT INTO publishers (repo_url, id, json, flags_json, updated_at) VALUES (?,?,?,?,?) ON CONFLICT(repo_url) DO UPDATE SET id=excluded.id, json=excluded.json, flags_json=excluded.flags_json, updated_at=excluded.updated_at').run(
    repoUrl,
    pubFile.id,
    JSON.stringify(pubFile),
    JSON.stringify(tofuFlags),
    now,
  );

  let entryCount = 0;
  let reviewCount = 0;
  let claimCount = 0;

  // 3. papers（papers.json + papers.d/*.json）
  if (scope === 'papers' || scope === 'both') {
    const papersHistory = await provider.history(ref, branch, ['.opp/papers.json', '.opp/papers.d']).catch(() => [] as CommitInfo[]);
    interface Sourced {
      file: PapersFile;
      issued_at: string;
      sign: SignState;
    }
    const files: Sourced[] = [];
    const mainRaw = await provider.readFile(ref, branch, '.opp/papers.json').catch(() => null);
    if (mainRaw) {
      const parsed = tryJson(dec(mainRaw.bytes)) as PapersFile | null;
      if (parsed) {
        const v = verifyFile(parsed, pubFile);
        files.push({ file: parsed, issued_at: parsed.issued_at ?? '', sign: v.status === 'invalid' ? 'invalid' : v.status });
      }
    }
    let volumePaths = await provider.readTree(ref, branch, '.opp/papers.d').catch(() => [] as string[]);
    volumePaths = volumePaths.filter((p) => p.endsWith('.json'));
    for (const p of volumePaths) {
      const raw = await provider.readFile(ref, branch, p).catch(() => null);
      if (!raw) continue;
      const parsed = tryJson(dec(raw.bytes)) as PapersFile | null;
      if (!parsed) continue;
      const v = verifyFile(parsed, pubFile);
      files.push({ file: parsed, issued_at: parsed.issued_at ?? '', sign: v.status === 'invalid' ? 'invalid' : v.status });
    }

    // 合并：同 entry_id 取 issued_at 最新的一份，标 entry_duplicated
    const byEntry = new Map<string, { entry: Entry; sign: SignState; issued_at: string; duplicated: boolean }>();
    for (const f of files) {
      if (f.sign === 'invalid') continue;
      const val = validatePapersFile(f.file);
      if (f.file.schema !== 'opp.papers/1.0.0' || typeof f.file.id !== 'string') continue;
      for (const e of val.validEntries) {
        const cur = byEntry.get(e.entry_id);
        if (!cur) byEntry.set(e.entry_id, { entry: e, sign: f.sign, issued_at: f.issued_at, duplicated: false });
        else {
          const newerIsIncoming = f.issued_at >= cur.issued_at;
          byEntry.set(e.entry_id, {
            entry: newerIsIncoming ? e : cur.entry,
            sign: newerIsIncoming ? f.sign : cur.sign,
            issued_at: newerIsIncoming ? f.issued_at : cur.issued_at,
            duplicated: true,
          });
        }
      }
    }

    const seen = new Set<string>();
    for (const [entryId, info] of byEntry) {
      seen.add(entryId);
      const e = info.entry;
      const existing = db.prepare('SELECT * FROM entries WHERE repo_url = ? AND entry_id = ?').get(repoUrl, entryId) as Record<string, unknown> | undefined;
      const F = (existing?.f as string) ?? now;
      let G: string | null = (existing?.g as string) ?? null;
      if (!G) G = await getEntryCommitTime(provider, ref, branch, entryId, papersHistory);
      const Geff = G ?? F;
      const anchorPrev = (existing?.anchor as string) ?? null;
      const prevD = (existing?.d as string) ?? null;
      const D = e.published_at;
      const flags = new Set<string>(
        anchorFlags({ D, G: Geff, F, anchorPrev, firstObservation: !existing, prevD }),
      );
      if (G == null) flags.add('history_unavailable');
      if (info.duplicated) flags.add('entry_duplicated');
      if (historyRewritten) flags.add('history_rewritten');
      if (info.sign === 'unsigned') flags.add('unsigned');
      const anchor = computeAnchor({ D, G: Geff, F, anchorPrev })!;
      const status = e.status ?? 'active';

      if (existing && prevD !== D) {
        db.prepare('INSERT INTO time_events (entry_id, kind, detail_json, at) VALUES (?,?,?,?)').run(entryId, 'time_revised', JSON.stringify({ from: prevD, to: D }), now);
      }
      db.prepare(
        `INSERT INTO entries (repo_url, entry_id, publisher_id, paper_id, issued_at, d, g, f, anchor, flags_json, status, sign_state, json, first_seen, last_seen, removed)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0)
         ON CONFLICT(repo_url, entry_id) DO UPDATE SET publisher_id=excluded.publisher_id, paper_id=excluded.paper_id, issued_at=excluded.issued_at,
           d=excluded.d, g=excluded.g, f=excluded.f, anchor=excluded.anchor, flags_json=excluded.flags_json, status=excluded.status,
           sign_state=excluded.sign_state, json=excluded.json, last_seen=excluded.last_seen, removed=0`,
      ).run(repoUrl, entryId, pubFile.id, e.paper_id, null, D, G, F, anchor, JSON.stringify([...flags]), status, info.sign, JSON.stringify(e), F, now);
      if (!existing || JSON.stringify(existing.json) !== JSON.stringify(e)) {
        pushChange(db, 'entry', `${repoUrl}#${entryId}`, 'upsert', { repo_url: repoUrl, entry_id: entryId }, now);
      }
      entryCount++;
    }
    // 曾观测、现已消失的条目：保留 anchor，标 removed
    const known = db.prepare('SELECT entry_id, removed FROM entries WHERE repo_url = ?').all(repoUrl) as { entry_id: string; removed: number }[];
    for (const k of known) {
      if (!seen.has(k.entry_id) && !k.removed) {
        db.prepare('UPDATE entries SET removed = 1, last_seen = ? WHERE repo_url = ? AND entry_id = ?').run(now, repoUrl, k.entry_id);
        pushChange(db, 'entry', `${repoUrl}#${k.entry_id}`, 'remove', { repo_url: repoUrl, entry_id: k.entry_id }, now);
      }
    }

    // 正文附件（PDF / Word 等）：按 contents[] 里的 path 抓字节，验 sha256 后存 assets 表（按 sha256 去重）
    const assetRefs = new Map<string, { path: string; format: string }>();
    for (const [, info] of byEntry) {
      for (const c of info.entry.contents ?? []) {
        if (c.path && c.sha256 && !assetRefs.has(c.sha256)) assetRefs.set(c.sha256, { path: c.path, format: c.format });
      }
    }
    for (const [sha, a] of assetRefs) {
      const has = db.prepare('SELECT sha256 FROM assets WHERE sha256 = ?').get(sha);
      if (has) continue;
      try {
        const raw = await provider.readFile(ref, branch, a.path);
        if (!raw || sha256Hex(raw.bytes) !== sha) continue; // 取不到，或字节与签名里记的 sha256 不符 → 不存
        db.prepare('INSERT OR REPLACE INTO assets (sha256, media_type, size, bytes, fetched_at) VALUES (?,?,?,?,?)').run(
          sha,
          contentMediaType(a.format as never),
          raw.bytes.length,
          Buffer.from(raw.bytes),
          now,
        );
      } catch {
        /* 附件取不到不影响条目本身入库 */
      }
    }
  }

  // 4. reviews
  if (scope === 'reviews' || scope === 'both') {
    const raw = await provider.readFile(ref, branch, '.opp/reviews.json').catch(() => null);
    if (raw) {
      const parsed = tryJson(dec(raw.bytes)) as ReviewsFile | null;
      if (parsed) {
        const v = verifyFile(parsed, pubFile);
        if (v.status !== 'invalid') {
          const val = validateReviewsFile(parsed);
          const publisherId = parsed.id ?? pubFile.id;
          db.prepare('DELETE FROM reviews WHERE repo_url = ?').run(repoUrl);
          for (const r of val.validReviews) {
            db.prepare(
              `INSERT OR REPLACE INTO reviews (publisher_id, review_id, paper_id, rating, comment, created_at, supersedes, withdraws, repo_url, sign_state, raw_json)
               VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
            ).run(publisherId, r.review_id, r.paper_id, r.rating ?? null, r.comment ?? null, r.created_at, r.supersedes ?? null, r.withdraws ?? null, repoUrl, v.status, JSON.stringify(r));
            reviewCount++;
          }
          pushChange(db, 'reviews', repoUrl, 'replace', { repo_url: repoUrl }, now);
        } else {
          db.prepare('INSERT OR REPLACE INTO fetch_errors (repo_url, path, sha256, content, error_code, captured_at) VALUES (?,?,?,?,?,?)').run(
            repoUrl,
            '.opp/reviews.json',
            sha256Hex(raw.bytes),
            dec(raw.bytes).slice(0, 65536),
            'SIG_INVALID',
            now,
          );
        }
        db.prepare('INSERT OR REPLACE INTO snapshots (repo_url, path, sha256, captured_at) VALUES (?,?,?,?)').run(repoUrl, '.opp/reviews.json', sha256Hex(raw.bytes), now);
      }
    }
  }

  // 5. claims（papers 面随同读取）
  if (scope === 'papers' || scope === 'both') {
    const raw = await provider.readFile(ref, branch, '.opp/claims.json').catch(() => null);
    if (raw) {
      const parsed = tryJson(dec(raw.bytes)) as ClaimsFile | null;
      if (parsed) {
        const v = verifyFile(parsed, pubFile);
        if (v.status !== 'invalid') {
          const val = validateClaimsFile(parsed, { issuerKind: pubFile.kind ?? 'individual' });
          const publisherId = parsed.id ?? pubFile.id;
          db.prepare('DELETE FROM claims WHERE repo_url = ?').run(repoUrl);
          for (const r of val.validRecords as ClaimRecord[]) {
            db.prepare('INSERT OR REPLACE INTO claims (publisher_id, record_id, kind, paper_id, json, sign_state, repo_url, created_at) VALUES (?,?,?,?,?,?,?,?)').run(
              publisherId,
              r.record_id,
              r.kind,
              r.paper_id ?? null,
              JSON.stringify(r),
              v.status,
              repoUrl,
              r.created_at,
            );
            claimCount++;
          }
          pushChange(db, 'claims', repoUrl, 'replace', { repo_url: repoUrl }, now);
        }
        db.prepare('INSERT OR REPLACE INTO snapshots (repo_url, path, sha256, captured_at) VALUES (?,?,?,?)').run(repoUrl, '.opp/claims.json', sha256Hex(raw.bytes), now);
      }
    }
  }

  // 6. 快照与状态
  if (scope === 'papers' || scope === 'both') {
    const mainRaw = await provider.readFile(ref, branch, '.opp/papers.json').catch(() => null);
    if (mainRaw) db.prepare('INSERT OR REPLACE INTO snapshots (repo_url, path, sha256, captured_at) VALUES (?,?,?,?)').run(repoUrl, '.opp/papers.json', sha256Hex(mainRaw.bytes), now);
  }
  db.prepare('INSERT OR REPLACE INTO snapshots (repo_url, path, sha256, captured_at) VALUES (?,?,?,?)').run(repoUrl, '.opp/publisher.json', sha256Hex(pubFileRaw.bytes), now);
  db.prepare('INSERT OR REPLACE INTO refs_state (repo_url, head_sha, default_branch, updated_at) VALUES (?,?,?,?)').run(repoUrl, headSha, branch, now);
  db.prepare('UPDATE subscriptions SET last_fetch_at = ?, last_commit_sha = ?, last_error = NULL WHERE repo_url = ?').run(now, headSha, repoUrl);
  logFetch(true, headSha, null);
  return { ok: true, commitSha: headSha, changed: true, entries: entryCount, reviews: reviewCount, claims: claimCount };
}
