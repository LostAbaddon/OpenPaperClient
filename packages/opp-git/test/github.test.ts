import { describe, expect, it } from 'vitest';
import { GitHubProvider, ensureOppRepo, probeRepo, type FetchLike } from '../src/index';
import { buildPublisher, generateLocalKey } from '@opp/identity';
import { signFile, verifyFile, verifyPublisher, type PapersFile } from '@opp/core';

/** 内存里的 GitHub REST API 替身（只实现适配器用到的那部分接口）。 */
class StubGitHub {
  blobs = new Map<string, string>();
  trees = new Map<string, Map<string, string>>();
  commits = new Map<string, { tree: string; parents: string[]; message: string; date: string }>();
  refs = new Map<string, string>();
  defaultBranch = 'master';
  private seq = 0;

  private sha(): string {
    this.seq += 1;
    return String(this.seq).padStart(40, 'a');
  }

  fetch: FetchLike = async (url, init) => {
    const method = init?.method ?? 'GET';
    const u = new URL(url);
    const p = u.pathname;
    const body = init?.body ? JSON.parse(init.body) : {};
    // GitHub 的 size 每小时才算一次，刚创建或刚提交过的仓库都还是 0：判空不能用它。
    const repo = { default_branch: this.defaultBranch, size: 0, permissions: { push: true } };
    const respond = (status: number, data: unknown) => ({
      status,
      ok: status >= 200 && status < 300,
      json: async () => data,
    });

    if (method === 'GET' && /^\/repos\/[^/]+\/[^/]+$/.test(p)) return respond(200, repo);
    if (method === 'GET' && p.endsWith('/git/refs/heads')) {
      if (this.refs.size === 0) return respond(409, { message: 'Git Repository is empty.' });
      return respond(200, [...this.refs.entries()].map(([b, s]) => ({ ref: `refs/heads/${b}`, object: { sha: s } })));
    }
    const contents = p.match(/^\/repos\/[^/]+\/[^/]+\/contents\/(.+)$/);
    if (method === 'PUT' && contents) {
      // Contents API：空仓库唯一能落首个提交的入口（Git Data API 在空仓库上一律 409）
      const path = decodeURIComponent(contents[1]);
      const branch = (body.branch as string | undefined) ?? this.defaultBranch;
      const cur = this.refs.get(branch);
      if (this.refs.size > 0 && !cur) return respond(404, { message: 'Branch not found' });
      const blobSha = this.sha();
      this.blobs.set(blobSha, body.content);
      const tree = new Map<string, string>();
      if (cur) for (const [k, v] of this.trees.get(this.commits.get(cur)!.tree)!) tree.set(k, v);
      tree.set(path, blobSha);
      const treeSha = this.sha();
      this.trees.set(treeSha, tree);
      const commitSha = this.sha();
      this.commits.set(commitSha, { tree: treeSha, parents: cur ? [cur] : [], message: String(body.message ?? ''), date: new Date().toISOString() });
      this.refs.set(branch, commitSha);
      return respond(201, { content: { path, sha: blobSha }, commit: { sha: commitSha, tree: { sha: treeSha } } });
    }
    if (method === 'GET' && contents) {
      const path = decodeURIComponent(contents[1]);
      const refName = u.searchParams.get('ref') ?? this.defaultBranch;
      const sha = this.refs.get(refName);
      if (!sha) return respond(404, { message: 'Not Found' });
      const tree = this.trees.get(this.commits.get(sha)!.tree)!;
      if (tree.has(path)) {
        return respond(200, { type: 'file', path, sha: tree.get(path), content: this.blobs.get(tree.get(path)!)!, encoding: 'base64' });
      }
      const prefix = path.endsWith('/') ? path : path + '/';
      const items = [...tree.keys()].filter((k) => k.startsWith(prefix));
      if (items.length) return respond(200, items.map((k) => ({ type: 'file', path: k })));
      return respond(404, { message: 'Not Found' });
    }
    // 与 GitHub 一致：空仓库（unborn HEAD）上 Git Data API 一律 409
    if (this.refs.size === 0 && method === 'POST' && /\/git\/(blobs|trees|commits|refs)$/.test(p)) {
      return respond(409, { message: 'Git Repository is empty.' });
    }
    if (method === 'POST' && p.endsWith('/git/blobs')) {
      const sha = this.sha();
      this.blobs.set(sha, body.content);
      return respond(201, { sha });
    }
    if (method === 'POST' && p.endsWith('/git/trees')) {
      const m = new Map<string, string>();
      if (body.base_tree) for (const [k, v] of this.trees.get(body.base_tree)!) m.set(k, v);
      for (const it of body.tree as { path: string; sha: string }[]) m.set(it.path, it.sha);
      const sha = this.sha();
      this.trees.set(sha, m);
      return respond(201, { sha });
    }
    if (method === 'POST' && p.endsWith('/git/commits')) {
      const sha = this.sha();
      this.commits.set(sha, { tree: body.tree, parents: body.parents ?? [], message: body.message, date: new Date().toISOString() });
      return respond(201, { sha });
    }
    if (method === 'POST' && p.endsWith('/git/refs')) {
      const branch = String(body.ref).replace('refs/heads/', '');
      if (this.refs.has(branch)) return respond(422, { message: 'Reference already exists' });
      this.refs.set(branch, body.sha);
      return respond(201, { ref: body.ref, object: { sha: body.sha } });
    }
    if (method === 'PATCH' && p.includes('/git/refs/heads/')) {
      const branch = decodeURIComponent(p.split('/git/refs/heads/')[1]);
      const cur = this.refs.get(branch);
      const next = body.sha as string;
      if (!cur) return respond(422, { message: 'Reference does not exist' });
      if (!this.commits.get(next)?.parents.includes(cur)) return respond(422, { message: 'cannot be fast-forwarded' });
      this.refs.set(branch, next);
      return respond(200, { object: { sha: next } });
    }
    if (method === 'GET' && /\/git\/commits\/[0-9a-f]+$/.test(p)) {
      const sha = p.split('/').pop()!;
      const c = this.commits.get(sha);
      if (!c) return respond(404, { message: 'Not Found' });
      return respond(200, { sha, tree: { sha: c.tree }, message: c.message, parents: c.parents.map((s) => ({ sha: s })) });
    }
    if (method === 'GET' && p.endsWith('/commits')) {
      const path = u.searchParams.get('path');
      const out: unknown[] = [];
      for (const [sha, c] of this.commits) {
        if (path) {
          const tree = this.trees.get(c.tree)!;
          // 该提交的树里有此文件（简化：只要树里有就算）
          if (!tree.has(path)) continue;
        }
        out.push({ sha, commit: { committer: { date: c.date }, message: c.message }, parents: c.parents.map((s) => ({ sha: s })) });
      }
      return respond(200, out);
    }
    return respond(404, { message: 'unhandled ' + method + ' ' + p });
  };
}

describe('GitHubProvider（内存 REST 替身）', () => {
  it('空仓库 probe → isEmpty=true、defaultBranch=master、可写', async () => {
    const gh = new StubGitHub();
    const provider = new GitHubProvider({ token: 't', fetchImpl: gh.fetch });
    const ref = provider.parseUrl('https://github.com/LostAbaddon/MyPapers.git');
    const st = await probeRepo(provider, ref);
    expect(st.isEmpty).toBe(true);
    expect(st.defaultBranch).toBe('master');
    expect(st.permissions.write).toBe(true);
    expect(st.publisherIds).toEqual([]);
  });

  it('ensureOppRepo：空仓库首提交（Contents API 建首提交 → 其余文件经 Git Data 追加）并自检', async () => {
    const gh = new StubGitHub();
    const provider = new GitHubProvider({ token: 't', fetchImpl: gh.fetch });
    const ref = provider.parseUrl('https://github.com/LostAbaddon/MyPapers.git');
    const key = generateLocalKey();
    const publisher = buildPublisher(key, { displayName: 'LostAbaddon', now: '2026-12-24T12:00:00Z' });
    const res = await ensureOppRepo({ provider, ref, publisher, key, now: '2026-12-24T12:00:00Z', author: { name: 'LostAbaddon', email: 'a@b.c' } });
    expect(res.branch).toBe('master');
    expect(gh.refs.get('master')).toBe(res.commit.sha);
    expect(res.state.hasOpp).toBe(true);
    expect(res.state.publisherIds).toEqual([publisher.id]);
    // 读回的文件验签
    const f = await provider.readFile(ref, 'master', '.opp/publisher.json');
    const pub = JSON.parse(new TextDecoder().decode(f!.bytes));
    expect(verifyPublisher(pub).status).toBe('signed');
  });

  it('空仓库上 Git Data API 一律 409（GitHub 行为）；首提交走 Contents API，size 恒为 0 也不影响判空', async () => {
    const gh = new StubGitHub();
    const provider = new GitHubProvider({ token: 't', fetchImpl: gh.fetch });
    const ref = provider.parseUrl('https://github.com/a/empty');
    // 空仓库：GitHub 的 Git Data API（blobs/trees/commits/refs）一律 409，适配器对应 GIT.EMPTY_OR_CONFLICT
    const blob = await gh.fetch('https://api.github.com/repos/a/empty/git/blobs', { method: 'POST', body: JSON.stringify({ content: 'eA==', encoding: 'base64' }) });
    expect(blob.status).toBe(409);
    // 首提交（baseSha: null）由 Contents API 完成 → 成功
    const key = generateLocalKey();
    const publisher = buildPublisher(key, { displayName: 'E', now: '2026-12-24T12:00:00Z' });
    const res = await ensureOppRepo({ provider, ref, publisher, key, now: '2026-12-24T12:00:00Z' });
    expect(res.state.isEmpty).toBe(false);
    expect(res.state.oppFiles).toEqual({ 'publisher.json': true, 'papers.json': true, 'reviews.json': true, 'claims.json': true });
    // 替身仓库的 size 恒为 0（GitHub 的 size 每小时才算一次）：probe 仍报非空
    const st = await probeRepo(provider, ref);
    expect(st.isEmpty).toBe(false);
    expect(st.hasOpp).toBe(true);
  });

  it('已有内容后追加提交 + 旧 baseSha 冲突', async () => {
    const gh = new StubGitHub();
    const provider = new GitHubProvider({ token: 't', fetchImpl: gh.fetch });
    const ref = provider.parseUrl('https://github.com/a/b');
    const key = generateLocalKey();
    const publisher = buildPublisher(key, { displayName: 'A', now: '2026-12-24T12:00:00Z' });
    const init = await ensureOppRepo({ provider, ref, publisher, key, now: '2026-12-24T12:00:00Z' });
    const papers = JSON.parse(new TextDecoder().decode((await provider.readFile(ref, 'master', '.opp/papers.json'))!.bytes)) as PapersFile;
    const next = signFile({ ...papers, issued_at: '2026-12-24T12:10:00Z', entries: [] }, key.privateKey, key.keyId);
    const c2 = await provider.commit(ref, { branch: 'master', baseSha: init.commit.sha, files: [{ path: '.opp/papers.json', content: JSON.stringify(next) }], message: 'papers: update' });
    expect(gh.refs.get('master')).toBe(c2.sha);
    await expect(
      provider.commit(ref, { branch: 'master', baseSha: init.commit.sha, files: [{ path: '.opp/papers.json', content: JSON.stringify(next) }], message: 'stale' }),
    ).rejects.toMatchObject({ code: 'GIT.CONFLICT' });
    const hist = await provider.history(ref, 'master', ['.opp/papers.json']);
    expect(hist.length).toBeGreaterThanOrEqual(2);
  });
});
