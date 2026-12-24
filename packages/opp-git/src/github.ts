import { OppError } from '@opp/core';
import { parseRepoUrl, type RepoRef } from './url';
import type { CommitInfo, CommitInput, CommitResult, GitProvider, RepoState } from './types';

export interface FetchLike {
  (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }): Promise<{
    status: number;
    ok?: boolean;
    json(): Promise<unknown>;
    text?(): Promise<string>;
  }>;
}

export interface GitHubProviderOptions {
  token?: string;
  fetchImpl?: FetchLike;
  userAgent?: string;
}

const GITHUB_API = 'https://api.github.com';

function b64encode(s: string | Uint8Array): string {
  const bytes = typeof s === 'string' ? new TextEncoder().encode(s) : s;
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function b64decode(s: string): Uint8Array {
  const bin = atob(s.replace(/\n/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** GitHub REST + Git Data API 适配器（网页端经后台代理、移动端原生 HTTP 使用）。 */
export class GitHubProvider implements GitProvider {
  private token?: string;
  private fetchImpl: FetchLike;
  private userAgent: string;

  constructor(opts: GitHubProviderOptions = {}) {
    this.token = opts.token;
    // 始终以普通函数调用（浏览器里把 window.fetch 挂到对象上再 obj.f() 会 Illegal invocation）
    const f = opts.fetchImpl;
    this.fetchImpl = f ? (url, init) => f(url, init) : (url, init) => (globalThis.fetch as unknown as FetchLike)(url, init);
    this.userAgent = opts.userAgent ?? 'OpenPaper/1.0.0';
  }

  parseUrl(url: string): RepoRef {
    return parseRepoUrl(url);
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    const h: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': this.userAgent,
      ...extra,
    };
    if (this.token) h.Authorization = `Bearer ${this.token}`;
    return h;
  }

  private async call(method: string, path: string, body?: unknown, allow: number[] = []): Promise<unknown> {
    const url = `${GITHUB_API}${path}`;
    let res;
    try {
      res = await this.fetchImpl(url, {
        method,
        headers: this.headers(body ? { 'Content-Type': 'application/json' } : {}),
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (e) {
      throw new OppError('GIT.NETWORK', '网络错误: ' + (e as Error).message);
    }
    if (res.status === 401) throw new OppError('GIT.TOKEN_EXPIRED', '令牌失效');
    if (res.status === 403) {
      const data = (await res.json().catch(() => ({}))) as { message?: string };
      if (/rate limit/i.test(data.message ?? '')) throw new OppError('GIT.RATE_LIMITED', '平台限流');
      throw new OppError('GIT.NO_ACCESS', '没有权限');
    }
    if (res.status === 404) throw new OppError('GIT.NOT_FOUND', '仓库不存在或无权限看到');
    if (res.status === 409) throw new OppError('GIT.EMPTY_OR_CONFLICT', '仓库为空或引用冲突');
    if (!res.ok && res.status >= 400 && !allow.includes(res.status)) {
      const data = await res.json().catch(() => ({}));
      throw new OppError('GIT.API_ERROR', `GitHub API ${res.status}: ${(data as { message?: string }).message ?? ''}`);
    }
    if (res.status === 204) return null;
    return res.json().catch(() => null);
  }

  private repoPath(ref: RepoRef): string {
    return `/repos/${ref.owner}/${ref.repo}`;
  }

  async listRefs(ref: RepoRef): Promise<{ branches: string[]; defaultBranch: string | null; headSha: string | null }> {
    const info = (await this.call('GET', this.repoPath(ref))) as { default_branch?: string };
    const defaultBranch = info?.default_branch ?? null;
    // 判空不能用仓库 size：GitHub 的 size 每小时才算一次，刚创建或刚提交过的仓库都还是 0。
    // 空仓库（unborn HEAD）上 git/refs/heads 回 409「Git Repository is empty.」，以此为准。
    let refs: { ref?: string; object?: { sha?: string } }[] = [];
    try {
      refs = ((await this.call('GET', `${this.repoPath(ref)}/git/refs/heads`)) as typeof refs) ?? [];
    } catch (e) {
      if ((e as OppError).code === 'GIT.EMPTY_OR_CONFLICT') return { branches: [], defaultBranch, headSha: null };
      throw e;
    }
    const branches = refs.map((r) => (r.ref ?? '').replace(/^refs\/heads\//, '')).filter(Boolean);
    const headRef = refs.find((r) => (r.ref ?? '') === `refs/heads/${defaultBranch}`) ?? refs[0];
    return { branches, defaultBranch, headSha: headRef?.object?.sha ?? null };
  }

  async readFile(ref: RepoRef, refName: string, p: string): Promise<{ bytes: Uint8Array; blobSha: string } | null> {
    try {
      const data = (await this.call('GET', `${this.repoPath(ref)}/contents/${encodeURI(p)}?ref=${encodeURIComponent(refName)}`)) as {
        content?: string;
        sha?: string;
        type?: string;
      } | null;
      if (!data || data.type === 'dir' || typeof data.content !== 'string') return null;
      return { bytes: b64decode(data.content), blobSha: data.sha ?? '' };
    } catch (e) {
      const code = (e as OppError).code;
      if (code === 'GIT.NOT_FOUND' || code === 'GIT.EMPTY_OR_CONFLICT') return null;
      throw e;
    }
  }

  async readTree(ref: RepoRef, refName: string, dir: string): Promise<string[]> {
    try {
      const data = (await this.call('GET', `${this.repoPath(ref)}/contents/${encodeURI(dir)}?ref=${encodeURIComponent(refName)}`)) as
        | { path?: string }[]
        | { path?: string }
        | null;
      if (!data) return [];
      if (Array.isArray(data)) return data.map((x) => x.path ?? '').filter(Boolean);
      return [data.path ?? dir];
    } catch (e) {
      const code = (e as OppError).code;
      if (code === 'GIT.NOT_FOUND' || code === 'GIT.EMPTY_OR_CONFLICT') return [];
      throw e;
    }
  }

  async history(ref: RepoRef, refName: string, paths: string[]): Promise<CommitInfo[]> {
    const out: CommitInfo[] = [];
    for (const p of paths) {
      const data = (await this.call('GET', `${this.repoPath(ref)}/commits?sha=${encodeURIComponent(refName)}&path=${encodeURIComponent(p)}&per_page=100`)) as
        | { sha: string; commit: { committer: { date: string }; message: string }; parents?: { sha: string }[] }[]
        | null;
      for (const c of data ?? []) {
        out.push({
          sha: c.sha,
          date: new Date(c.commit.committer.date).toISOString().slice(0, 19) + 'Z',
          message: (c.commit.message ?? '').split('\n')[0],
          parent: c.parents?.[0]?.sha ?? null,
        });
      }
    }
    out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    return out;
  }

  async isAncestor(ref: RepoRef, prevSha: string, headSha: string): Promise<boolean> {
    try {
      const data = (await this.call('GET', `${this.repoPath(ref)}/compare/${prevSha}...${headSha}`)) as { status?: string };
      return data?.status === 'ahead' || data?.status === 'identical';
    } catch {
      return true;
    }
  }

  async commit(ref: RepoRef, input: CommitInput): Promise<CommitResult> {
    if (!input.baseSha) return this.commitInitial(ref, input);
    const repo = this.repoPath(ref);
    const baseSha = input.baseSha;
    // 1. blobs
    const treeItems: { path: string; mode: string; type: string; sha: string }[] = [];
    for (const f of input.files) {
      const blob = (await this.call('POST', `${repo}/git/blobs`, {
        content: b64encode(f.content),
        encoding: 'base64',
      })) as { sha: string };
      treeItems.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha });
    }
    // 2. tree（base_tree 需要 tree sha：先由提交拿 tree）
    const treeBody: Record<string, unknown> = { tree: treeItems };
    const base = (await this.call('GET', `${repo}/git/commits/${baseSha}`)) as { tree?: { sha?: string } };
    if (base?.tree?.sha) treeBody.base_tree = base.tree.sha;
    const tree = (await this.call('POST', `${repo}/git/trees`, treeBody)) as { sha: string };
    // 3. commit
    const author = input.author ?? { name: 'OpenPaper', email: 'openpaper@localhost' };
    const commit = (await this.call('POST', `${repo}/git/commits`, {
      message: input.message,
      tree: tree.sha,
      parents: [baseSha],
      author: { name: author.name, email: author.email, date: new Date().toISOString() },
      committer: { name: author.name, email: author.email, date: new Date().toISOString() },
    })) as { sha: string };
    // 4. ref
    try {
      await this.call('PATCH', `${repo}/git/refs/heads/${input.branch}`, { sha: commit.sha, force: false });
    } catch (e) {
      const err = e as OppError;
      if (err.code === 'GIT.EMPTY_OR_CONFLICT' || /422|conflict/i.test(err.message)) throw new OppError('GIT.CONFLICT', '更新引用失败（远端已变化）');
      throw e;
    }
    return { sha: commit.sha, branch: input.branch, filesChanged: input.files.map((f) => f.path) };
  }

  /**
   * 空仓库的首次提交（baseSha 为 null）。
   * GitHub 对 unborn HEAD 的仓库在 Git Data API 上一律回 409「Git Repository is empty.」
   * （blobs / trees / commits / refs 都写不进去），必须先用 Contents API 写第一个文件把分支建出来；
   * 其余文件再走 Git Data API 追加到同一分支上。
   */
  private async commitInitial(ref: RepoRef, input: CommitInput): Promise<CommitResult> {
    const repo = this.repoPath(ref);
    const [first, ...rest] = input.files;
    if (!first) throw new OppError('GIT.BAD_INPUT', '没有要提交的文件');
    const put = (await this.call('PUT', `${repo}/contents/${encodeURI(first.path)}`, {
      message: input.message,
      content: b64encode(first.content),
      branch: input.branch,
      ...(input.author ? { author: input.author, committer: input.author } : {}),
    })) as { commit?: { sha?: string } } | null;
    const head = put?.commit?.sha;
    if (!head) throw new OppError('GIT.COMMIT_FAILED', 'GitHub 未返回首次提交的 SHA');
    if (!rest.length) return { sha: head, branch: input.branch, filesChanged: [first.path] };
    const next = await this.commit(ref, { ...input, baseSha: head, files: rest });
    return { sha: next.sha, branch: next.branch, filesChanged: input.files.map((f) => f.path) };
  }

  async probeState(ref: RepoRef): Promise<RepoState> {
    const info = (await this.call('GET', this.repoPath(ref))) as {
      default_branch?: string;
      permissions?: { push?: boolean; pull?: boolean };
    };
    const state: RepoState = {
      ref,
      defaultBranch: info?.default_branch ?? null,
      isEmpty: false,
      headSha: null,
      branches: [],
      hasOpp: false,
      oppFiles: { 'publisher.json': false, 'papers.json': false, 'reviews.json': false, 'claims.json': false },
      publisherIds: [],
      permissions: { read: true, write: info?.permissions?.push ?? 'unknown' },
    };
    const refs = await this.listRefs(ref);
    state.branches = refs.branches;
    state.headSha = refs.headSha;
    if (refs.defaultBranch) state.defaultBranch = refs.defaultBranch;
    if (refs.branches.length === 0 || !refs.headSha) {
      state.isEmpty = true;
      return state;
    }
    const refName = refs.defaultBranch ?? refs.headSha ?? 'HEAD';
    const tree = await this.readTree(ref, refName, '.opp');
    for (const f of Object.keys(state.oppFiles)) {
      state.oppFiles[f] = tree.includes(`.opp/${f}`);
    }
    state.hasOpp = Object.values(state.oppFiles).some(Boolean);
    if (state.oppFiles['publisher.json']) {
      try {
        const f = await this.readFile(ref, refName, '.opp/publisher.json');
        if (f) {
          const parsed = JSON.parse(new TextDecoder().decode(f.bytes));
          if (parsed && typeof parsed.id === 'string') state.publisherIds = [parsed.id];
        }
      } catch {
        /* ignore */
      }
    }
    return state;
  }
}
