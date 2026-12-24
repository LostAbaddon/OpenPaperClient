import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { signFile, type PapersFile, type Entry } from '@opp/core';
import { buildPublisher, emptySkeletonFiles, generateLocalKey } from '@opp/identity';
import { buildApp } from '../src/app';
import type { ServerConfig } from '../src/config';
import { GitHubStub } from './github-stub';

let dir: string;
let gh: GitHubStub;
let realFetch: typeof fetch;
let app: FastifyInstance;
let cfg: ServerConfig;
const mails: { to: string; subject: string; text: string }[] = [];

const REPO = 'https://github.com/lostabaddon/mypapers.git';

function setCookies(res: { headers: Record<string, unknown> }): string[] {
  const c = res.headers['set-cookie'];
  if (!c) return [];
  return Array.isArray(c) ? (c as string[]) : [String(c)];
}

async function registerUser(username: string): Promise<{ cookie: string; csrf: string }> {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { username, password: 'password123' } });
  expect(r.statusCode).toBe(201);
  const cookies = setCookies(r);
  const sess = /op_session=([^;]+)/.exec(cookies.find((c) => c.startsWith('op_session='))!)![1];
  const csrf = /op_csrf=([^;]+)/.exec(cookies.find((c) => c.startsWith('op_csrf='))!)![1];
  return { cookie: `op_session=${sess}; op_csrf=${csrf}`, csrf };
}

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'opp-server-test-'));
  gh = new GitHubStub();
  realFetch = globalThis.fetch;
  globalThis.fetch = gh.fetch as unknown as typeof fetch;
  cfg = {
    port: 0,
    dataDir: dir,
    publicOrigin: 'http://localhost:8781',
    tokenEncKey: randomBytes(32),
    allowPrivateGitHosts: false,
    privateGitHosts: [],
    allowHttpGit: false,
    fetchTimeoutMs: 5000,
    fetchMaxBytes: 16 * 1024 * 1024,
    fetchIntervalHours: 6,
    mailFrom: 'no-reply@localhost',
    skipDnsCheck: true,
    ipRateLimitPerMinute: 100000,
    argon2: { m_kib: 1024, t: 1, p: 1 },
    now: () => new Date(),
    mailer: {
      async send(to, subject, text) {
        mails.push({ to, subject, text });
      },
    },
  };
  const built = buildApp(cfg);
  app = built.app;
  await app.ready();
});

afterAll(async () => {
  await app.close();
  globalThis.fetch = realFetch;
  await rm(dir, { recursive: true, force: true });
});

describe('认证', () => {
  it('注册即登录（用户名 + 密码）→ 会话 → 登出 → 重新登录', async () => {
    const r1 = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { username: '  Alice ', password: 'password123' } });
    expect(r1.statusCode).toBe(201);
    expect(r1.json().account.username).toBe('Alice');
    expect(r1.json().account.email).toBeNull();
    const c1 = setCookies(r1);
    expect(c1.some((c) => c.startsWith('op_session='))).toBe(true);
    const cookie1 = c1.map((c) => c.split(';')[0]).join('; ');
    const csrf1 = /op_csrf=([^;]+)/.exec(c1.find((c) => c.startsWith('op_csrf='))!)![1];
    const s0 = await app.inject({ method: 'GET', url: '/api/v1/auth/session', headers: { cookie: cookie1 } });
    expect(s0.statusCode).toBe(200);
    expect(s0.json().account.username).toBe('Alice');
    // 登出
    const out = await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: { cookie: cookie1, 'x-csrf-token': csrf1 } });
    expect(out.statusCode).toBe(204);
    const after = await app.inject({ method: 'GET', url: '/api/v1/auth/session', headers: { cookie: cookie1 } });
    expect(after.statusCode).toBe(401);
    // 错误密码 401
    const bad = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'Alice', password: 'wrong-password' } });
    expect(bad.statusCode).toBe(401);
    expect(bad.json().error.code).toBe('AUTH.BAD_CREDENTIALS');
    // 用户名登录不区分大小写
    const r4 = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'alice', password: 'password123' } });
    expect(r4.statusCode).toBe(200);
    const cookies = setCookies(r4);
    const cookie = cookies.map((c) => c.split(';')[0]).join('; ');
    const s = await app.inject({ method: 'GET', url: '/api/v1/auth/session', headers: { cookie } });
    expect(s.statusCode).toBe(200);
    expect(s.json().account.username).toBe('Alice');
  });

  it('注册校验：用户名规则 / 弱密码 / 重名 409（大小写不敏感）', async () => {
    for (const bad of ['a', 'x'.repeat(33), 'has space', 'a@b.com', '-leading']) {
      const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { username: bad, password: 'password123' } });
      expect(r.statusCode, bad).toBe(400);
      expect(r.json().error.code, bad).toBe('AUTH.BAD_USERNAME');
    }
    const weak = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { username: 'weakling', password: 'short' } });
    expect(weak.statusCode).toBe(400);
    expect(weak.json().error.code).toBe('AUTH.WEAK_PASSWORD');
    const ok = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { username: 'zhang三', password: 'password123' } });
    expect(ok.statusCode).toBe(201);
    const dup = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { username: 'ZHANG三', password: 'password123' } });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.code).toBe('AUTH.USERNAME_TAKEN');
  });

  it('错误密码 5 次锁定 15 分钟', async () => {
    await registerUser('lockuser');
    for (let i = 0; i < 5; i++) {
      const r = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'lockuser', password: 'wrong-password' } });
      expect(r.statusCode).toBe(401);
    }
    const locked = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'lockuser', password: 'password123' } });
    expect(locked.statusCode).toBe(429);
    expect(locked.json().error.code).toBe('AUTH.LOCKED');
  });

  it('找回密码仍按邮箱走：未知邮箱也回 202', async () => {
    const b = await app.inject({ method: 'POST', url: '/api/v1/auth/password/forgot', payload: { email: 'nobody@example.org' } });
    expect(b.statusCode).toBe(202);
  });
});

describe('Git 接入 → 空仓库初始化 → 订阅抓取 → 快照', () => {
  let alice: { cookie: string; csrf: string };
  let headSha: string;
  const key = generateLocalKey();
  const publisher = buildPublisher(key, { displayName: 'LostAbaddon', now: '2026-12-24T12:00:00Z' });
  const entry: Entry = {
    entry_id: 'e_01JGF0K2V7AAAAAAAAAAAAAAAA',
    paper_id: 'arxiv:2401.01234',
    title: 'A Study of Open Paper Aggregation',
    authors: [{ name: 'Zhang Wei', family: 'Zhang' }],
    published_at: '2026-12-01T00:00:00Z',
    publisher_role: 'author',
    categories: ['cs.IR'],
  };

  it('连接 Git 账号 → probe 空仓库 → 首提交（四个签名骨架文件）', async () => {
    alice = await registerUser('publisher');
    const conn = await app.inject({ method: 'POST', url: '/api/v1/git/connections', headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrf }, payload: { provider: 'github', token: 'ghp_test_token' } });
    expect(conn.statusCode).toBe(201);
    const probe = await app.inject({ method: 'POST', url: '/api/v1/git/probe', headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrf }, payload: { repo_url: REPO } });
    expect(probe.statusCode).toBe(200);
    expect(probe.json().isEmpty).toBe(true);
    expect(probe.json().defaultBranch).toBe('master');
    expect(probe.json().permissions.write).toBe(true);
    // 还没提交时订阅：仓库为空 → 失败但不崩
    const sk = emptySkeletonFiles(key, '2026-12-24T12:00:00Z');
    const commit = await app.inject({
      method: 'POST',
      url: '/api/v1/git/commit',
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrf },
      payload: {
        repo_url: REPO,
        branch: 'master',
        base_sha: null,
        message: 'chore(opp): initialize OPP repository',
        files: [
          { path: '.opp/publisher.json', content: JSON.stringify(publisher) },
          { path: '.opp/papers.json', content: JSON.stringify(sk.papers) },
          { path: '.opp/reviews.json', content: JSON.stringify(sk.reviews) },
          { path: '.opp/claims.json', content: JSON.stringify(sk.claims) },
        ],
      },
    });
    expect(commit.statusCode).toBe(200);
    headSha = commit.json().commit_sha;
    expect(gh.refs.get('master')).toBe(headSha);
  });

  it('未签名文件被拒（422）；base_sha 落后 409', async () => {
    const sk = emptySkeletonFiles(key, '2026-12-24T12:05:00Z');
    const unsigned = { ...sk.papers, sig: undefined };
    const r = await app.inject({
      method: 'POST',
      url: '/api/v1/git/commit',
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrf },
      payload: { repo_url: REPO, branch: 'master', base_sha: headSha, message: 'papers: bad', files: [{ path: '.opp/papers.json', content: JSON.stringify(unsigned) }] },
    });
    expect(r.statusCode).toBe(422);
    expect(r.json().error.code).toBe('OPP.VERIFY_FAILED');
    const stale = await app.inject({
      method: 'POST',
      url: '/api/v1/git/commit',
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrf },
      payload: { repo_url: REPO, branch: 'master', base_sha: '0'.repeat(40), message: 'papers: stale', files: [{ path: '.opp/papers.json', content: JSON.stringify(sk.papers) }] },
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.details.head_sha).toBe(headSha);
  });

  it('提交带条目的 papers.json → 订阅抓取 → 快照有条目与锚定', async () => {
    const sk = emptySkeletonFiles(key, '2026-12-24T12:10:00Z');
    const withEntry: PapersFile = signFile({ ...sk.papers, issued_at: '2026-12-24T12:10:00Z', entries: [entry] }, key.privateKey, key.keyId);
    const c2 = await app.inject({
      method: 'POST',
      url: '/api/v1/git/commit',
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrf },
      payload: { repo_url: REPO, branch: 'master', base_sha: headSha, message: 'papers: add "A Study of Open Paper Aggregation"', files: [{ path: '.opp/papers.json', content: JSON.stringify(withEntry) }] },
    });
    expect(c2.statusCode).toBe(200);
    headSha = c2.json().commit_sha;

    const sub = await app.inject({ method: 'POST', url: '/api/v1/subscriptions', headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrf }, payload: { repo_url: REPO, scope: 'both' } });
    expect(sub.statusCode).toBe(201);
    expect(sub.json().ingest.ok).toBe(true);
    expect(sub.json().ingest.changed).toBe(false); // 提交成功后已自动抓取过，同一个 commit 不再重复入库

    const snap = await app.inject({ method: 'GET', url: '/api/v1/snapshot', headers: { cookie: alice.cookie } });
    const body = snap.json();
    expect(body.entries.length).toBe(1);
    const e = body.entries[0];
    expect(e.paper_id).toBe('arxiv:2401.01234');
    expect(e.anchor).toBe('2026-12-01T00:00:00Z'); // D 早于 G/F → anchor = D
    expect(e.flags).toContain('declared_before_history');
    expect(e.sign_state).toBe('signed');
    expect(body.publishers.length).toBe(1);
    expect(body.publishers[0].id).toBe(publisher.id);
    expect(body.cursor).toBeGreaterThan(0);
  });

  it('修改 published_at → time_revised，anchor 只降不升', async () => {
    const sk = emptySkeletonFiles(key, '2026-12-24T12:20:00Z');
    const moved: PapersFile = signFile({ ...sk.papers, issued_at: '2026-12-24T12:20:00Z', entries: [{ ...entry, published_at: '2026-12-24T12:00:00Z' }] }, key.privateKey, key.keyId);
    const c3 = await app.inject({
      method: 'POST',
      url: '/api/v1/git/commit',
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrf },
      payload: { repo_url: REPO, branch: 'master', base_sha: headSha, message: 'papers: revise date', files: [{ path: '.opp/papers.json', content: JSON.stringify(moved) }] },
    });
    expect(c3.statusCode).toBe(200);
    headSha = c3.json().commit_sha;
    const subs = await app.inject({ method: 'GET', url: '/api/v1/subscriptions', headers: { cookie: alice.cookie } });
    const id = subs.json().subscriptions[0].id;
    const r = await app.inject({ method: 'POST', url: `/api/v1/subscriptions/${id}/refresh`, headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrf } });
    expect(r.json().ok).toBe(true);
    const snap = await app.inject({ method: 'GET', url: '/api/v1/snapshot', headers: { cookie: alice.cookie } });
    const e = snap.json().entries[0];
    expect(e.anchor).toBe('2026-12-01T00:00:00Z'); // 不前移
    expect(e.flags).toContain('time_revised');
    expect(e.d).toBe('2026-12-24T12:00:00Z');
  });

  it('sync 增量：按 since 返回 changelog', async () => {
    const snap = await app.inject({ method: 'GET', url: '/api/v1/snapshot', headers: { cookie: alice.cookie } });
    const cursor = snap.json().cursor;
    const s0 = await app.inject({ method: 'GET', url: '/api/v1/sync?since=' + cursor, headers: { cookie: alice.cookie } });
    expect(s0.json().changes.length).toBe(0);
    const sOld = await app.inject({ method: 'GET', url: '/api/v1/sync?since=0', headers: { cookie: alice.cookie } });
    expect(sOld.json().changes.length).toBeGreaterThan(0);
    expect(sOld.json().full_reload).toBe(false);
  });

  it('git head / file 接口', async () => {
    const h = await app.inject({ method: 'GET', url: '/api/v1/git/head?repo_url=' + encodeURIComponent(REPO), headers: { cookie: alice.cookie } });
    expect(h.statusCode).toBe(200);
    expect(h.json().head_sha).toBe(headSha);
    expect(h.json().branch).toBe('master');
    const f = await app.inject({ method: 'GET', url: '/api/v1/git/file?repo_url=' + encodeURIComponent(REPO) + '&path=.opp/publisher.json', headers: { cookie: alice.cookie } });
    expect(f.statusCode).toBe(200);
    expect(JSON.parse(f.json().content).id).toBe(publisher.id);
  });

  it('CSRF：缺 token 的写请求 403', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/v1/blocks', headers: { cookie: alice.cookie }, payload: { kind: 'author', key: '0000-0001-2345-6789' } });
    expect(r.statusCode).toBe(403);
    expect(r.json().error.code).toBe('AUTH.CSRF');
    const ok = await app.inject({ method: 'POST', url: '/api/v1/blocks', headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrf }, payload: { kind: 'author', key: '0000-0001-2345-6789' } });
    expect(ok.statusCode).toBe(201);
  });

  it('账号隔离：B 看不到 A 的订阅 / 论文 / 屏蔽', async () => {
    const bob = await registerUser('bob');
    const subs = await app.inject({ method: 'GET', url: '/api/v1/subscriptions', headers: { cookie: bob.cookie } });
    expect(subs.json().subscriptions.length).toBe(0);
    const snap = await app.inject({ method: 'GET', url: '/api/v1/snapshot', headers: { cookie: bob.cookie } });
    expect(snap.json().entries.length).toBe(0);
    const aSubs = (await app.inject({ method: 'GET', url: '/api/v1/subscriptions', headers: { cookie: alice.cookie } })).json().subscriptions;
    const del = await app.inject({ method: 'DELETE', url: `/api/v1/subscriptions/${aSubs[0].id}`, headers: { cookie: bob.cookie, 'x-csrf-token': bob.csrf } });
    expect(del.statusCode).toBe(404);
    const paper = await app.inject({ method: 'GET', url: '/api/v1/papers/' + encodeURIComponent('arxiv:2401.01234'), headers: { cookie: bob.cookie } });
    expect(paper.statusCode).toBe(404);
    // A 的屏蔽 B 看不到
    const blocks = await app.inject({ method: 'GET', url: '/api/v1/blocks', headers: { cookie: bob.cookie } });
    expect(blocks.json().blocks.length).toBe(0);
  });

  it('设置权重约束：α < β+γ 被拒', async () => {
    const bad = await app.inject({ method: 'PATCH', url: '/api/v1/settings', headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrf }, payload: { weights: { alpha: 0.4, beta: 0.35, gamma: 0.25 } } });
    expect(bad.statusCode).toBe(422);
    const ok = await app.inject({ method: 'PATCH', url: '/api/v1/settings', headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrf }, payload: { weights: { alpha: 0.6, beta: 0.25, gamma: 0.15 } } });
    expect(ok.statusCode).toBe(200);
  });

  it('正文附件（PDF）：.opp/assets/ 走 base64 提交，抓取后按 sha256 取回；sha 不符被拒', async () => {
    const pdfBytes = Buffer.from('%PDF-1.4\n% OpenPaper test body\n', 'utf8');
    const sha = createHash('sha256').update(pdfBytes).digest('hex');
    const assetPath = `.opp/assets/${sha.slice(0, 16)}/paper.pdf`;
    const assetEntry: Entry = {
      ...entry,
      entry_id: 'e_01JGF0K2V7BBBBBBBBBBBBBBBB',
      paper_id: 'arxiv:2401.05678',
      title: 'A Paper With a PDF Body',
      contents: [{ format: 'pdf', path: assetPath, size: pdfBytes.length, sha256: sha, name: 'paper.pdf' }],
    };
    const sk = emptySkeletonFiles(key, '2026-12-24T12:30:00Z');
    const withEntry: PapersFile = signFile({ ...sk.papers, issued_at: '2026-12-24T12:30:00Z', entries: [entry, assetEntry] }, key.privateKey, key.keyId);

    // 路径里的 sha 前缀与内容不符 → 400
    const badPath = `.opp/assets/${'0'.repeat(16)}/paper.pdf`;
    const bad = await app.inject({
      method: 'POST',
      url: '/api/v1/git/commit',
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrf },
      payload: {
        repo_url: REPO,
        branch: 'master',
        base_sha: headSha,
        message: 'papers: bad asset',
        files: [
          { path: badPath, content: pdfBytes.toString('base64'), encoding: 'base64' },
          { path: '.opp/papers.json', content: JSON.stringify(withEntry) },
        ],
      },
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('GIT.BAD_INPUT');

    const c = await app.inject({
      method: 'POST',
      url: '/api/v1/git/commit',
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrf },
      payload: {
        repo_url: REPO,
        branch: 'master',
        base_sha: headSha,
        message: 'papers: add "A Paper With a PDF Body"',
        files: [
          { path: assetPath, content: pdfBytes.toString('base64'), encoding: 'base64' },
          { path: '.opp/papers.json', content: JSON.stringify(withEntry) },
        ],
      },
    });
    expect(c.statusCode).toBe(200);
    headSha = c.json().commit_sha;

    // 抓取订阅 → 附件按 sha256 入库
    const subs = await app.inject({ method: 'GET', url: '/api/v1/subscriptions', headers: { cookie: alice.cookie } });
    const id = subs.json().subscriptions[0].id;
    const r = await app.inject({ method: 'POST', url: `/api/v1/subscriptions/${id}/refresh`, headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrf } });
    expect(r.json().ok).toBe(true);

    const a = await app.inject({ method: 'GET', url: '/api/v1/assets/' + sha, headers: { cookie: alice.cookie } });
    expect(a.statusCode).toBe(200);
    expect(a.json().media_type).toBe('application/pdf');
    expect(Buffer.from(a.json().data, 'base64').equals(pdfBytes)).toBe(true);

    const snap = await app.inject({ method: 'GET', url: '/api/v1/snapshot', headers: { cookie: alice.cookie } });
    const got = snap.json().entries.find((e: { entry_id: string }) => e.entry_id === assetEntry.entry_id);
    expect(got.json.contents[0].sha256).toBe(sha);

    // 没抓过的 sha → 404
    const missing = await app.inject({ method: 'GET', url: '/api/v1/assets/' + 'f'.repeat(64), headers: { cookie: alice.cookie } });
    expect(missing.statusCode).toBe(404);
  });

  it('正文文件（Markdown / LaTeX）：作为仓库里看得见的文件 papers/<entry_id>/<文件名> 提交，sha256 与 contents 不符被拒', async () => {
    const md = '# Hello\n\n这是正文文件。\n';
    const mdBytes = Buffer.from(md, 'utf8');
    const mdSha = createHash('sha256').update(mdBytes).digest('hex');
    const tex = '\\documentclass{article}\\begin{document}Hi\\end{document}\n';
    const texBytes = Buffer.from(tex, 'utf8');
    const texSha = createHash('sha256').update(texBytes).digest('hex');
    const paperEntryId = 'e_01JGF0K2V7CCCCCCCCCCCCCCCC';
    const paperEntry: Entry = {
      ...entry,
      entry_id: paperEntryId,
      paper_id: 'arxiv:2401.05679',
      title: 'A Paper With a Markdown Body',
      contents: [
        { format: 'markdown', path: `papers/${paperEntryId}/main.md`, size: mdBytes.length, sha256: mdSha, name: 'main.md' },
        { format: 'latex', path: `papers/${paperEntryId}/main.tex`, size: texBytes.length, sha256: texSha, name: 'main.tex' },
      ],
    };
    const sk = emptySkeletonFiles(key, '2026-12-24T13:00:00Z');
    const withEntry: PapersFile = signFile({ ...sk.papers, issued_at: '2026-12-24T13:00:00Z', entries: [entry, paperEntry] }, key.privateKey, key.keyId);

    // 正文内容与 contents 里记的 sha256 不符 → 400
    const tampered = await app.inject({
      method: 'POST',
      url: '/api/v1/git/commit',
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrf },
      payload: {
        repo_url: REPO,
        branch: 'master',
        base_sha: headSha,
        message: 'papers: tampered body',
        files: [
          { path: `papers/${paperEntryId}/main.md`, content: '# tampered\n' },
          { path: '.opp/papers.json', content: JSON.stringify(withEntry) },
        ],
      },
    });
    expect(tampered.statusCode).toBe(400);
    expect(tampered.json().error.code).toBe('GIT.BAD_INPUT');

    // 没在 papers.json 里声明的正文路径 → 400
    const undeclared = await app.inject({
      method: 'POST',
      url: '/api/v1/git/commit',
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrf },
      payload: {
        repo_url: REPO,
        branch: 'master',
        base_sha: headSha,
        message: 'papers: undeclared body',
        files: [
          { path: `papers/${paperEntryId}/notes.md`, content: '# notes\n' },
          { path: '.opp/papers.json', content: JSON.stringify(withEntry) },
        ],
      },
    });
    expect(undeclared.statusCode).toBe(400);
    expect(undeclared.json().error.code).toBe('GIT.BAD_INPUT');

    const c = await app.inject({
      method: 'POST',
      url: '/api/v1/git/commit',
      headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrf },
      payload: {
        repo_url: REPO,
        branch: 'master',
        base_sha: headSha,
        message: 'papers: add "A Paper With a Markdown Body"',
        files: [
          { path: `papers/${paperEntryId}/main.md`, content: md },
          { path: `papers/${paperEntryId}/main.tex`, content: tex },
          { path: '.opp/papers.json', content: JSON.stringify(withEntry) },
        ],
      },
    });
    expect(c.statusCode).toBe(200);
    headSha = c.json().commit_sha;

    // 文件确实落在仓库可见路径 papers/<entry_id>/<文件名>
    const rf = await app.inject({
      method: 'GET',
      url: `/api/v1/git/file?repo_url=${encodeURIComponent(REPO)}&path=${encodeURIComponent(`papers/${paperEntryId}/main.md`)}`,
      headers: { cookie: alice.cookie },
    });
    expect(rf.statusCode).toBe(200);
    expect(rf.json().content).toBe(md);

    // 提交后自动抓取：条目与正文按 sha256 入库，正文可取回
    const snap = await app.inject({ method: 'GET', url: '/api/v1/snapshot', headers: { cookie: alice.cookie } });
    expect(snap.json().entries.some((e: { entry_id: string }) => e.entry_id === paperEntryId)).toBe(true);
    const a = await app.inject({ method: 'GET', url: '/api/v1/assets/' + mdSha, headers: { cookie: alice.cookie } });
    expect(a.statusCode).toBe(200);
    expect(a.json().media_type).toContain('text/markdown');
    expect(Buffer.from(a.json().data, 'base64').toString('utf8')).toBe(md);
  });
});

describe('SSRF 防护', () => {
  it('内网 / 元数据地址 / http 一律被拒', async () => {
    const alice = await registerUser('ssrf');
    for (const bad of ['https://127.0.0.1/x/y.git', 'https://169.254.169.254/latest', 'https://10.0.0.1/a/b', 'http://example.org/a/b']) {
      const r = await app.inject({ method: 'POST', url: '/api/v1/subscriptions', headers: { cookie: alice.cookie, 'x-csrf-token': alice.csrf }, payload: { repo_url: bad } });
      expect(r.statusCode, bad).toBe(400);
      expect(r.json().error.code, bad).toBe('GIT.URL_BLOCKED');
    }
  });
});

describe('令牌密文解不开（tokenEncKey 变过）', () => {
  it('明确报 GIT.TOKEN_UNREADABLE（不再假装没令牌去撞 401）；连接列表标 usable=false', async () => {
    const u = await registerUser('stale-token');
    const conn = await app.inject({
      method: 'POST',
      url: '/api/v1/git/connections',
      headers: { cookie: u.cookie, 'x-csrf-token': u.csrf },
      payload: { provider: 'github', token: 'ghp_old_token' },
    });
    expect(conn.statusCode).toBe(201);

    // 同一份数据目录、换一把 tokenEncKey 起新实例 = 服务端密钥被换过
    const rotated = buildApp({ ...cfg, tokenEncKey: randomBytes(32) });
    await rotated.app.ready();
    try {
      const list = await rotated.app.inject({ method: 'GET', url: '/api/v1/git/connections', headers: { cookie: u.cookie } });
      expect(list.statusCode).toBe(200);
      expect(list.json().connections).toHaveLength(1);
      expect(list.json().connections[0].usable).toBe(false);

      const probe = await rotated.app.inject({
        method: 'POST',
        url: '/api/v1/git/probe',
        headers: { cookie: u.cookie, 'x-csrf-token': u.csrf },
        payload: { repo_url: REPO },
      });
      expect(probe.statusCode).toBe(400);
      expect(probe.json().error.code).toBe('GIT.TOKEN_UNREADABLE');
    } finally {
      await rotated.app.close();
    }

    // 原实例（密钥没变）下列表仍是可用的
    const ok = await app.inject({ method: 'GET', url: '/api/v1/git/connections', headers: { cookie: u.cookie } });
    expect(ok.json().connections[0].usable).toBe(true);
  });
});
