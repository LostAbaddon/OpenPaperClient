import {
  anchorFlags,
  checkTofu,
  computeAnchor,
  contentMediaType,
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
  type ReviewsFile,
  type SignState,
} from '@opp/core';
import { type GitHubProvider } from '@opp/git/github';
import { parseRepoUrl } from '@opp/git/url';
import { probeRepo } from '@opp/git/probe';
import { type CommitInfo } from '@opp/git/types';
import type { AccountState, ClaimRow, EntryRow, ReviewRow } from './state';

export interface LocalIngestOptions {
  state: AccountState;
  provider: GitHubProvider;
  repoUrl: string;
  scope: 'papers' | 'reviews' | 'both';
  now: string;
}

export interface LocalIngestResult {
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

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(bin);
}

/** 求引入条目的提交时间 G：沿 history 从旧到新，找第一个包含该 entry_id 的提交（docs 03 §7）。 */
export async function getEntryCommitTime(
  provider: GitHubProvider,
  ref: ReturnType<typeof parseRepoUrl>,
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

/** 本机抓取：与网页后台 ingestRepo 同一套规则（校验、TOFU、锚定、别名所需数据），写进本机账号状态。 */
export async function localIngest(opts: LocalIngestOptions): Promise<LocalIngestResult> {
  const { state, provider, repoUrl, scope, now } = opts;
  const sub = state.subscriptions.find((s) => s.repo_url === repoUrl);
  const fail = (code: string): LocalIngestResult => {
    if (sub) {
      sub.last_fetch_at = now;
      sub.last_error = code;
    }
    return { ok: false, errorCode: code };
  };

  let ref: ReturnType<typeof parseRepoUrl>;
  try {
    ref = parseRepoUrl(repoUrl);
  } catch (e) {
    return fail((e as OppError).code ?? 'GIT.URL_INVALID');
  }

  let probed;
  try {
    probed = await probeRepo(provider, ref);
  } catch (e) {
    return fail((e as OppError).code ?? 'GIT.NETWORK');
  }
  if (probed.isEmpty || !probed.headSha) return fail('GIT.EMPTY');

  const branch = probed.defaultBranch ?? probed.headSha;
  const headSha = probed.headSha;
  const lastSha = state.refs[repoUrl]?.head_sha ?? sub?.last_commit_sha ?? null;
  if (lastSha === headSha) {
    if (sub) {
      sub.last_fetch_at = now;
      sub.last_error = null;
    }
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
  if (!pubFileRaw) return fail('GIT.OPP_MALFORMED');
  const pubFile = tryJson(dec(pubFileRaw.bytes)) as PublisherFile | null;
  if (!pubFile) return fail('GIT.OPP_MALFORMED');
  const pubCheck = verifyPublisher(pubFile);
  if (pubCheck.status !== 'signed') return fail('OPP.INVALID_PUBLISHER');

  // 2. TOFU（协议 §3.5）
  const pin: IdentityPin | null = state.pins.find((p) => p.repo_url === repoUrl) ?? null;
  const tofu = checkTofu(pin, pubFile, now);
  if (!pin) {
    state.pins.push({ repo_url: repoUrl, pinned_id: tofu.pinned_id, known_keys: tofu.next_known_keys, pinned_at: now });
  } else if (!tofu.identity_changed) {
    pin.known_keys = tofu.next_known_keys;
  } else {
    pin.pinned_id = tofu.pinned_id;
    pin.known_keys = tofu.next_known_keys;
    pin.pinned_at = now;
  }
  const tofuFlags = [...new Set([...(tofu.flags ?? []), ...(historyRewritten ? ['history_rewritten'] : [])])];
  const pubRow = state.publishers.find((p) => p.repo_url === repoUrl);
  if (pubRow) {
    pubRow.id = pubFile.id;
    pubRow.json = pubFile;
    pubRow.flags = tofuFlags;
  } else {
    state.publishers.push({ repo_url: repoUrl, id: pubFile.id, json: pubFile, flags: tofuFlags });
  }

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
      const existing = state.entries.find((x) => x.repo_url === repoUrl && x.entry_id === entryId);
      const F = existing?.f ?? now;
      let G: string | null = existing?.g ?? null;
      if (!G) G = await getEntryCommitTime(provider, ref, entryId, papersHistory);
      const Geff = G ?? F;
      const anchorPrev = existing?.anchor ?? null;
      const prevD = existing?.d ?? null;
      const D = e.published_at;
      const flags = new Set<string>(anchorFlags({ D, G: Geff, F, anchorPrev, firstObservation: !existing, prevD }));
      if (G == null) flags.add('history_unavailable');
      if (info.duplicated) flags.add('entry_duplicated');
      if (historyRewritten) flags.add('history_rewritten');
      if (info.sign === 'unsigned') flags.add('unsigned');
      const anchor = computeAnchor({ D, G: Geff, F, anchorPrev })!;

      const row: EntryRow = {
        repo_url: repoUrl,
        entry_id: entryId,
        publisher_id: pubFile.id,
        paper_id: e.paper_id,
        d: D,
        g: G,
        f: F,
        anchor,
        flags: [...flags],
        status: e.status ?? 'active',
        sign_state: info.sign,
        json: e,
        first_seen: existing?.first_seen ?? F,
        last_seen: now,
        removed: false,
      };
      if (existing) state.entries[state.entries.indexOf(existing)] = row;
      else state.entries.push(row);
      entryCount++;
    }
    // 曾观测、现已消失的条目：保留 anchor，标 removed
    for (const x of state.entries) {
      if (x.repo_url === repoUrl && !seen.has(x.entry_id) && !x.removed) {
        x.removed = true;
        x.last_seen = now;
      }
    }

    // 正文附件（PDF / Word 等）：按 contents[] 里的 path 抓字节，验 sha256 后存 state.assets（按 sha256 去重）
    const assetRefs = new Map<string, { path: string; format: string }>();
    for (const [, info] of byEntry) {
      for (const c of info.entry.contents ?? []) {
        if (c.path && c.sha256 && !assetRefs.has(c.sha256)) assetRefs.set(c.sha256, { path: c.path, format: c.format });
      }
    }
    for (const [sha, a] of assetRefs) {
      if (state.assets.some((x) => x.sha256 === sha)) continue;
      try {
        const raw = await provider.readFile(ref, branch, a.path);
        if (!raw || sha256Hex(raw.bytes) !== sha) continue; // 取不到，或字节与签名里记的 sha256 不符 → 不存
        state.assets.push({
          sha256: sha,
          media_type: contentMediaType(a.format as never),
          size: raw.bytes.length,
          data: bytesToBase64(raw.bytes),
          fetched_at: now,
        });
      } catch {
        /* 附件取不到不影响条目入库 */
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
          state.reviews = state.reviews.filter((r) => r.repo_url !== repoUrl);
          for (const r of val.validReviews) {
            const row: ReviewRow = {
              publisher_id: publisherId,
              review_id: r.review_id,
              paper_id: r.paper_id,
              rating: r.rating ?? null,
              comment: r.comment ?? null,
              created_at: r.created_at,
              supersedes: r.supersedes ?? null,
              withdraws: r.withdraws ?? null,
              repo_url: repoUrl,
              sign_state: v.status,
            };
            state.reviews.push(row);
            reviewCount++;
          }
        }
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
          state.claims = state.claims.filter((c) => c.repo_url !== repoUrl);
          for (const r of val.validRecords as ClaimRecord[]) {
            const row: ClaimRow = {
              publisher_id: publisherId,
              record_id: r.record_id,
              kind: r.kind,
              paper_id: r.paper_id ?? null,
              json: JSON.stringify(r),
              sign_state: v.status,
              repo_url: repoUrl,
              created_at: r.created_at,
            };
            state.claims.push(row);
            claimCount++;
          }
        }
      }
    }
  }

  // 6. 快照与状态
  state.refs[repoUrl] = { head_sha: headSha, default_branch: branch, updated_at: now };
  if (sub) {
    sub.last_fetch_at = now;
    sub.last_commit_sha = headSha;
    sub.last_error = null;
  }
  return { ok: true, commitSha: headSha, changed: true, entries: entryCount, reviews: reviewCount, claims: claimCount };
}
