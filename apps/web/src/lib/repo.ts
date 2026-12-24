import { api, ApiError } from './api';
import { nowUtc, signFile, ulid, makePaperId, type ClaimsFile, type ClaimRecord, type Entry, type PapersFile, type ReviewsFile, type ReviewRecord, type PublisherFile } from '@opp/core';
import { buildTakeoverFiles } from '@opp/identity';
import type { UnlockedKey } from './keys';
import type { OutboxOp, AppDb } from './db';
import { authorsFromInput, mergeClaims } from './claims';
import { packContents, type PickedContent } from './contents';

export interface MyRepo {
  repo_url: string;
  branch: string;
  publisher_id: string;
  publisher?: PublisherFile;
}

export interface ProbeState {
  defaultBranch: string | null;
  isEmpty: boolean;
  headSha: string | null;
  branches: string[];
  hasOpp: boolean;
  oppFiles: Record<string, boolean>;
  publisherIds: string[];
  permissions: { read: boolean; write: boolean | 'unknown' };
}

export function myRepoStorageKey(accountId: string): string {
  return 'openpaper:myrepo:' + accountId;
}

export function loadMyRepo(accountId: string): MyRepo | null {
  try {
    const s = localStorage.getItem(myRepoStorageKey(accountId));
    return s ? (JSON.parse(s) as MyRepo) : null;
  } catch {
    return null;
  }
}

export function saveMyRepo(accountId: string, repo: MyRepo | null): void {
  if (!repo) localStorage.removeItem(myRepoStorageKey(accountId));
  else localStorage.setItem(myRepoStorageKey(accountId), JSON.stringify(repo));
}

export async function probeRepo(repoUrl: string): Promise<ProbeState> {
  return api<ProbeState>('/api/v1/git/probe', { method: 'POST', body: { repo_url: repoUrl } });
}

export async function getHead(repoUrl: string): Promise<{ head_sha: string | null; branch: string | null }> {
  return api(`/api/v1/git/head?repo_url=${encodeURIComponent(repoUrl)}`);
}

export async function getFile(repoUrl: string, path: string): Promise<{ content: string; blob_sha: string } | null> {
  try {
    return await api(`/api/v1/git/file?repo_url=${encodeURIComponent(repoUrl)}&path=${encodeURIComponent(path)}`);
  } catch (e) {
    if ((e as ApiError).status === 404) return null;
    throw e;
  }
}

export interface InitParams {
  repoUrl: string;
  branch?: string;
  key: UnlockedKey;
  publisher: PublisherFile;
  now?: string;
}

/** 空仓库初始化：四个已签名骨架文件一次提交（docs 04 §5）。 */
export async function initRepo(p: InitParams): Promise<{ commit_sha: string; branch: string }> {
  const state = await probeRepo(p.repoUrl);
  if (!state.isEmpty) throw new ApiError('GIT.NOT_EMPTY', '仓库不是空的', 409);
  const now = p.now ?? nowUtc();
  const sk = (await import('./keys')).skeletonPayload(p.key, p.publisher, now);
  const branch = p.branch || state.defaultBranch || 'main';
  const res = await api<{ commit_sha: string; branch: string }>('/api/v1/git/commit', {
    method: 'POST',
    body: {
      repo_url: p.repoUrl,
      branch,
      base_sha: null,
      message: 'chore(opp): initialize OPP repository',
      files: [
        { path: '.opp/publisher.json', content: JSON.stringify(sk.publisher, null, 2) + '\n' },
        { path: '.opp/papers.json', content: JSON.stringify(sk.papers, null, 2) + '\n' },
        { path: '.opp/reviews.json', content: JSON.stringify(sk.reviews, null, 2) + '\n' },
        { path: '.opp/claims.json', content: JSON.stringify(sk.claims, null, 2) + '\n' },
      ],
    },
  });
  return res;
}

export interface TakeoverResult {
  branch: string;
  commit_sha: string;
  publisher: PublisherFile;
}

/**
 * 接管仓库：只要用户对该仓库有写权限（Git 令牌能提交），就可用本机身份接管，
 * 与 .opp/ 里原本的 publisher 是谁无关 —— 仓库控制权是唯一门槛。
 */
export async function takeoverRepo(repoUrl: string, key: UnlockedKey, displayName: string, now: string = nowUtc()): Promise<TakeoverResult> {
  const st = await probeRepo(repoUrl);
  if (st.isEmpty) throw new ApiError('GIT.NOT_EMPTY', '仓库是空的，请直接初始化', 409);
  if (st.permissions.write === false) throw new ApiError('GIT.FORBIDDEN_WRITE', 'Git 令牌没有该仓库的写权限', 403);
  const branch = st.defaultBranch ?? 'main';
  const [papers, reviews, claims] = await Promise.all([getFile(repoUrl, '.opp/papers.json'), getFile(repoUrl, '.opp/reviews.json'), getFile(repoUrl, '.opp/claims.json')]);
  const { publisher, files } = buildTakeoverFiles(
    key,
    displayName,
    { papers: papers?.content ?? null, reviews: reviews?.content ?? null, claims: claims?.content ?? null },
    now,
  );
  const was = st.publisherIds.join(', ') || 'none';
  const res = await api<{ commit_sha: string }>('/api/v1/git/commit', {
    method: 'POST',
    body: {
      repo_url: repoUrl,
      branch,
      base_sha: st.headSha,
      message: `chore(opp): take over with local identity (was ${was})`,
      files,
    },
  });
  return { branch, commit_sha: res.commit_sha, publisher };
}

export interface CommitFileParams {
  repoUrl: string;
  branch: string;
  path: string;
  content: string;
  message: string;
}

export interface ExtraCommitFile {
  path: string;
  content: string;
  encoding?: 'base64';
}

/** 读远端最新 → 交给 merge 函数 → 签名 → 提交；冲突（409）最多重试 3 次。 */
export async function commitWithRetry<T>(
  repo: MyRepo,
  filePath: string,
  build: (remoteText: string | null) => { text: string; message: string } | null,
  sign: (text: string) => string,
  extraFiles: ExtraCommitFile[] = [],
): Promise<{ commit_sha: string; signedText: string } | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const head = await getHead(repo.repo_url);
    const headSha = head.head_sha;
    if (!headSha) throw new ApiError('GIT.CONFLICT', '仓库还没有初始提交', 409);
    const remote = await getFile(repo.repo_url, filePath);
    const built = build(remote ? remote.content : null);
    if (!built) return null;
    const signedText = sign(built.text);
    try {
      const res = await api<{ commit_sha: string }>('/api/v1/git/commit', {
        method: 'POST',
        body: {
          repo_url: repo.repo_url,
          branch: repo.branch || head.branch || 'main',
          base_sha: headSha,
          message: built.message,
          files: [...extraFiles, { path: filePath, content: signedText }],
        },
      });
      return { commit_sha: res.commit_sha, signedText };
    } catch (e) {
      const err = e as ApiError;
      if (err.status === 409) continue;
      throw e;
    }
  }
  throw new ApiError('GIT.CONFLICT', '提交冲突，重试 3 次仍失败', 409);
}

/** 组装 reviews.json 的合并：把 outbox 的记录并入远端 reviews[]（按 review_id 去重，本地优先）。 */
export function mergeOutboxIntoReviews(remoteText: string | null, ops: OutboxOp[], publisherId: string, now: string): ReviewsFile {
  let base: ReviewsFile = { schema: 'opp.reviews/1.0.0', id: publisherId, issued_at: now, reviews: [] };
  if (remoteText) {
    try {
      const parsed = JSON.parse(remoteText) as ReviewsFile;
      if (parsed && parsed.schema === 'opp.reviews/1.0.0' && Array.isArray(parsed.reviews)) base = parsed;
    } catch {
      /* 远端损坏时以空文件为底 */
    }
  }
  const byId = new Map<string, ReviewRecord>();
  for (const r of base.reviews) byId.set(r.review_id, r);
  for (const op of ops) {
    const p = op.payload;
    if (op.kind === 'review.upsert') {
      const rec: ReviewRecord = { review_id: p.review_id, paper_id: p.paper_id, created_at: p.created_at };
      if (typeof p.rating === 'number') rec.rating = p.rating;
      if (typeof p.comment === 'string' && p.comment.length) rec.comment = p.comment;
      if (p.supersedes) rec.supersedes = p.supersedes;
      byId.set(rec.review_id, rec);
    } else if (op.kind === 'review.withdraw') {
      const rec: ReviewRecord = { review_id: p.review_id, paper_id: p.paper_id, created_at: p.created_at, withdraws: p.withdraws ?? undefined };
      byId.set(rec.review_id, rec);
    }
  }
  return { ...base, id: publisherId, issued_at: now, reviews: [...byId.values()] };
}

/** 把 outbox 里的评分 / 评论同步到自己的仓库（07 §6）。 */
export async function syncOutboxToRepo(repo: MyRepo, key: UnlockedKey, db: AppDb, now: string = nowUtc()): Promise<{ synced: number; failed: number }> {
  const ops = await db.listOutbox();
  if (ops.length === 0) return { synced: 0, failed: 0 };
  let synced = 0;
  let failed = 0;
  // 同一仓库的多个 op 合并为一次提交
  try {
    const result = await commitWithRetry(
      repo,
      '.opp/reviews.json',
      (remoteText) => ({
        text: JSON.stringify(mergeOutboxIntoReviews(remoteText, ops, repo.publisher_id, now)),
        message: ops.length === 1 && ops[0].kind === 'review.upsert' && typeof ops[0].payload.rating === 'number' ? `review: rate ${ops[0].payload.paper_id} = ${ops[0].payload.rating}` : `review: ${ops.length} update(s)`,
      }),
      (text) => JSON.stringify(signFile(JSON.parse(text) as ReviewsFile, key.privateKey, key.keyId), null, 2) + '\n',
    );
    if (result) {
      for (const op of ops) await db.deleteOutbox(op.op_id);
      synced = ops.length;
    }
  } catch (e) {
    failed = ops.length;
    throw e;
  }
  return { synced, failed };
}

export interface PublishPaperInput {
  title: string;
  abstract: string;
  /** 正文（必选，可多份、多格式：Markdown / PDF / Word / LaTeX / Lean） */
  contents: PickedContent[];
  /** 每项一位作者，可写作「姓名 | ORCID」 */
  authors: string[];
  categories: string[];
  identifier?: string;
}

/** 新建论文条目：正文作为真实文件 papers/<entry_id>/<文件名> 与 papers.json 同一次提交上传。 */
export async function publishPaper(repo: MyRepo, key: UnlockedKey, input: PublishPaperInput, now: string = nowUtc()): Promise<{ entry_id: string; commit_sha: string }> {
  if (!input.contents || input.contents.length === 0) throw new ApiError('OPP.BAD_INPUT', '论文必须有正文：至少一份正文文件', 400);
  const entryId = 'e_' + ulid();
  const idRaw = (input.identifier ?? '').trim();
  const identifiers: Entry['identifiers'] = {};
  if (/^10\./.test(idRaw) || /doi\.org/i.test(idRaw)) identifiers.doi = idRaw;
  else if (/arxiv/i.test(idRaw) || /^\d{4}\.\d{4,5}/.test(idRaw) || /^[a-z-]+\/\d{7}/.test(idRaw)) identifiers.arxiv = idRaw;
  else if (/^https?:\/\//.test(idRaw)) identifiers.url = idRaw;
  const packed = packContents(input.contents, entryId);
  const entry: Entry = {
    entry_id: entryId,
    paper_id: '',
    title: input.title.trim(),
    authors: authorsFromInput(input.authors.join('\n')),
    published_at: now,
    publisher_role: 'author',
    categories: input.categories.map((c) => c.trim()).filter(Boolean),
    abstract: input.abstract.trim() || undefined,
    contents: packed.contents,
    identifiers: Object.keys(identifiers).length ? identifiers : undefined,
    ...(now ? { year: Number(now.slice(0, 4)) } : {}),
  };
  entry.paper_id = makePaperId(entry);

  const result = await commitWithRetry(
    repo,
    '.opp/papers.json',
    (remoteText) => {
      let base: PapersFile = { schema: 'opp.papers/1.0.0', id: repo.publisher_id, issued_at: now, entries: [] };
      if (remoteText) {
        try {
          base = JSON.parse(remoteText) as PapersFile;
        } catch {
          /* ignore */
        }
      }
      const entries = [...(base.entries ?? []).filter((e) => e.entry_id !== entryId), entry];
      return { text: JSON.stringify({ ...base, id: repo.publisher_id, issued_at: now, entries }), message: `papers: add "${entry.title.slice(0, 50)}"` };
    },
    (text) => JSON.stringify(signFile(JSON.parse(text) as PapersFile, key.privateKey, key.keyId), null, 2) + '\n',
    packed.files,
  );
  if (!result) throw new ApiError('GIT.COMMIT_FAILED', '提交失败', 500);
  return { entry_id: entryId, commit_sha: result.commit_sha };
}

/** 认领 / 撤销 / 异议记录写入自己的 claims.json（docs 09 §7）。 */
export async function submitClaims(
  repo: MyRepo,
  key: UnlockedKey,
  records: ClaimRecord[],
  now: string = nowUtc(),
): Promise<{ commit_sha: string; signedText: string }> {
  if (!records.length) throw new ApiError('OPP.BAD_INPUT', '没有要提交的记录', 400);
  const first = records[0];
  const message =
    first.kind === 'claim'
      ? `claims: claim ${first.paper_id} #${first.author_position}`
      : first.kind === 'revocation'
        ? `claims: revoke ${first.claim_id}`
        : `claims: dispute ${first.subject}`;
  const result = await commitWithRetry(
    repo,
    '.opp/claims.json',
    (remoteText) => ({
      text: JSON.stringify(mergeClaims(remoteText, repo.publisher_id, records, now)),
      message: message.slice(0, 72),
    }),
    (text) => JSON.stringify(signFile(JSON.parse(text) as ClaimsFile, key.privateKey, key.keyId), null, 2) + '\n',
  );
  if (!result) throw new ApiError('GIT.COMMIT_FAILED', '提交失败', 500);
  return { commit_sha: result.commit_sha, signedText: result.signedText };
}

