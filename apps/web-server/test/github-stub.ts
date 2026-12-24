/**
 * 单元测试用的 GitHub REST API 替身：完全在内存里响应，不监听端口、不发网络请求。
 * 只实现 @opp/git 适配器用到的那部分接口（probe / 读文件 / 读提交历史 / Git Data 写入）。
 * 通过 fetchImpl 或 globalThis.fetch 注入，仅在测试进程里存在。
 */

interface Commit {
  tree: string;
  parents: string[];
  message: string;
  date: string;
}

interface StubResponse {
  status: number;
  ok: boolean;
  json(): Promise<unknown>;
}

export type StubFetch = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<StubResponse>;

export class GitHubStub {
  blobs = new Map<string, string>();
  trees = new Map<string, Map<string, string>>();
  commits = new Map<string, Commit>();
  refs = new Map<string, string>();
  defaultBranch = 'master';
  private seq = 0;

  private sha(): string {
    this.seq += 1;
    // 补齐到 40 位十六进制；不能用「末尾补零再截断」——0x10 与 0x100 会撞成同一个字符串
    return this.seq.toString(16).padStart(40, '0');
  }

  fetch: StubFetch = async (url, init) => {
    const method = init?.method ?? 'GET';
    const u = new URL(url);
    const p = u.pathname;
    const body = (init?.body ? JSON.parse(init.body) : {}) as Record<string, unknown>;
    const send = (status: number, data: unknown): StubResponse => ({
      status,
      ok: status >= 200 && status < 300,
      json: async () => data,
    });

    if (method === 'GET' && /^\/repos\/[^/]+\/[^/]+$/.test(p)) {
      // GitHub 的 size 每小时才算一次，刚创建或刚提交过的仓库都还是 0：判空不能用它。
      return send(200, { default_branch: this.defaultBranch, size: 0, permissions: { push: true, pull: true } });
    }
    if (method === 'GET' && p.endsWith('/git/refs/heads')) {
      if (this.refs.size === 0) return send(409, { message: 'Git Repository is empty.' });
      return send(200, [...this.refs.entries()].map(([b, s]) => ({ ref: `refs/heads/${b}`, object: { sha: s } })));
    }
    const contents = p.match(/^\/repos\/[^/]+\/[^/]+\/contents\/(.+)$/);
    if (method === 'PUT' && contents) {
      // Contents API：空仓库唯一能落首个提交的入口（Git Data API 在空仓库上一律 409）
      const path = decodeURIComponent(contents[1]);
      const branch = (body.branch as string | undefined) ?? this.defaultBranch;
      const cur = this.refs.get(branch);
      if (this.refs.size > 0 && !cur) return send(404, { message: 'Branch not found' });
      const blobSha = this.sha();
      this.blobs.set(blobSha, body.content as string);
      const tree = new Map<string, string>();
      if (cur) for (const [k, v] of this.trees.get(this.commits.get(cur)!.tree)!) tree.set(k, v);
      tree.set(path, blobSha);
      const treeSha = this.sha();
      this.trees.set(treeSha, tree);
      const commitSha = this.sha();
      this.commits.set(commitSha, { tree: treeSha, parents: cur ? [cur] : [], message: String(body.message ?? ''), date: new Date().toISOString() });
      this.refs.set(branch, commitSha);
      return send(201, { content: { path, sha: blobSha }, commit: { sha: commitSha, tree: { sha: treeSha } } });
    }
    if (method === 'GET' && contents) {
      const path = decodeURIComponent(contents[1]);
      const refName = u.searchParams.get('ref') ?? this.defaultBranch;
      const commitSha = this.refs.get(refName) ?? (this.commits.has(refName) ? refName : undefined);
      if (!commitSha) return send(404, { message: 'Not Found' });
      const tree = this.trees.get(this.commits.get(commitSha)!.tree)!;
      if (tree.has(path)) {
        return send(200, { type: 'file', path, sha: tree.get(path), content: this.blobs.get(tree.get(path)!)!, encoding: 'base64' });
      }
      const prefix = path.endsWith('/') ? path : path + '/';
      const items = [...tree.keys()].filter((k) => k.startsWith(prefix));
      if (items.length) return send(200, items.map((k) => ({ type: 'file', path: k })));
      return send(404, { message: 'Not Found' });
    }
    // 与 GitHub 一致：空仓库（unborn HEAD）上 Git Data API 一律 409
    if (this.refs.size === 0 && method === 'POST' && /\/git\/(blobs|trees|commits|refs)$/.test(p)) {
      return send(409, { message: 'Git Repository is empty.' });
    }
    if (method === 'POST' && p.endsWith('/git/blobs')) {
      const sha = this.sha();
      this.blobs.set(sha, body.content as string);
      return send(201, { sha });
    }
    if (method === 'POST' && p.endsWith('/git/trees')) {
      const m = new Map<string, string>();
      if (body.base_tree) {
        const base = this.trees.get(body.base_tree as string);
        if (!base) return send(422, { message: 'base_tree not found' });
        for (const [k, v] of base) m.set(k, v);
      }
      for (const it of body.tree as { path: string; sha: string }[]) m.set(it.path, it.sha);
      const sha = this.sha();
      this.trees.set(sha, m);
      return send(201, { sha });
    }
    if (method === 'POST' && p.endsWith('/git/commits')) {
      const sha = this.sha();
      this.commits.set(sha, {
        tree: body.tree as string,
        parents: (body.parents as string[] | undefined) ?? [],
        message: body.message as string,
        date: new Date().toISOString(),
      });
      return send(201, { sha });
    }
    if (method === 'GET' && /\/git\/commits\/[0-9a-f]+$/.test(p)) {
      const sha = p.split('/').pop()!;
      const c = this.commits.get(sha);
      if (!c) return send(404, { message: 'Not Found' });
      return send(200, { sha, tree: { sha: c.tree }, message: c.message, parents: c.parents.map((s) => ({ sha: s })) });
    }
    if (method === 'POST' && p.endsWith('/git/refs')) {
      const branch = String(body.ref).replace('refs/heads/', '');
      if (this.refs.has(branch)) return send(422, { message: 'Reference already exists' });
      this.refs.set(branch, body.sha as string);
      return send(201, { ref: body.ref, object: { sha: body.sha } });
    }
    if (method === 'PATCH' && p.includes('/git/refs/heads/')) {
      const branch = decodeURIComponent(p.split('/git/refs/heads/')[1]);
      const cur = this.refs.get(branch);
      const next = body.sha as string;
      if (!cur) return send(422, { message: 'Reference does not exist' });
      if (!this.commits.get(next)?.parents.includes(cur)) return send(422, { message: 'cannot be fast-forwarded' });
      this.refs.set(branch, next);
      return send(200, { object: { sha: next } });
    }
    if (method === 'GET' && p.endsWith('/commits')) {
      const path = u.searchParams.get('path');
      const out: unknown[] = [];
      for (const [sha, c] of this.commits) {
        if (path) {
          const tree = this.trees.get(c.tree)!;
          if (!tree.has(path)) continue;
        }
        out.push({ sha, commit: { committer: { date: c.date }, message: c.message }, parents: c.parents.map((s) => ({ sha: s })) });
      }
      return send(200, out);
    }
    return send(404, { message: 'unhandled ' + method + ' ' + p });
  };
}
