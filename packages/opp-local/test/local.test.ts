import { describe, expect, it } from 'vitest';
import { parseUsername } from '@opp/core';
import { LocalEngine, LocalHttpError, MemoryStore } from '../src';
import { GitHubStub } from '../../../apps/web-server/test/github-stub';
import { buildPublisher, buildTakeoverFiles, emptySkeletonFiles, generateLocalKey } from '@opp/identity';
import { makePaperId, sha256Hex, signFile, type ClaimRecord, type ClaimsFile, type Entry, type PapersFile, type ReviewRecord, type ReviewsFile } from '@opp/core';

/** 测试里把 KDF 调小（实现默认 64 MiB / t=3 / p=1）。 */
const KDF = { m_kib: 256, t: 1, p: 1 };
const NOW = '2026-12-24T10:00:00Z';

const gh = new GitHubStub();

function makeEngine() {
  return new LocalEngine({ store: new MemoryStore(), fetchImpl: gh.fetch, kdf: KDF });
}

async function expectErr(p: Promise<unknown>, status: number, code: string) {
  let caught: unknown;
  try {
    await p;
  } catch (e) {
    caught = e;
  }
  expect(caught, 'expected LocalHttpError ' + code).toBeInstanceOf(LocalHttpError);
  expect((caught as LocalHttpError).status).toBe(status);
  expect((caught as LocalHttpError).code).toBe(code);
}

describe('本地档案（用户名 + 密码）', () => {
  it('parseUsername：修剪 / NFKC / 长度 / 字符集', () => {
    expect(parseUsername('  Alice ')).toEqual({ username: 'Alice', norm: 'alice' });
    expect(parseUsername('张三')).toEqual({ username: '张三', norm: '张三' });
    expect(parseUsername('alice_01.x-9')).toEqual({ username: 'alice_01.x-9', norm: 'alice_01.x-9' });
    expect(parseUsername('a')).toBeNull();
    expect(parseUsername('x'.repeat(33))).toBeNull();
    expect(parseUsername('has space')).toBeNull();
    expect(parseUsername('a@b.com')).toBeNull();
    expect(parseUsername('-leading')).toBeNull();
    expect(parseUsername(123)).toBeNull();
  });

  it('注册即建本机档案并登录；登出后要重新登录；错密码 401；重名 409', async () => {
    const eng = makeEngine();
    await expectErr(eng.handle('/api/v1/auth/session'), 401, 'AUTH.UNAUTHORIZED');

    const reg = await eng.handle<{ account: { id: string; username: string; email: string | null }; csrf: string }>('/api/v1/auth/register', {
      method: 'POST',
      body: { username: '  Alice ', password: 'Passw0rd!123' },
    });
    expect(reg.account.username).toBe('Alice');
    expect(reg.account.email).toBeNull();
    expect(reg.csrf).toBe('local');

    const s = await eng.handle<{ account: { username: string } }>('/api/v1/auth/session');
    expect(s.account.username).toBe('Alice');

    await eng.handle('/api/v1/auth/logout', { method: 'POST' });
    await expectErr(eng.handle('/api/v1/auth/session'), 401, 'AUTH.UNAUTHORIZED');

    await expectErr(eng.handle('/api/v1/auth/login', { method: 'POST', body: { username: 'alice', password: 'wrong-password' } }), 401, 'AUTH.BAD_CREDENTIALS');
    await expectErr(eng.handle('/api/v1/auth/login', { method: 'POST', body: { username: 'nobody', password: 'Passw0rd!123' } }), 401, 'AUTH.BAD_CREDENTIALS');

    // 登录不区分大小写
    const again = await eng.handle<{ account: { username: string } }>('/api/v1/auth/login', { method: 'POST', body: { username: 'ALICE', password: 'Passw0rd!123' } });
    expect(again.account.username).toBe('Alice');

    // 已存在用户名再注册：409（不在此刻换人登录）
    await expectErr(eng.handle('/api/v1/auth/register', { method: 'POST', body: { username: 'alice', password: 'Passw0rd!123' } }), 409, 'AUTH.USERNAME_TAKEN');

    // 本机档案没有邮箱：不能靠邮箱重置
    await expectErr(eng.handle('/api/v1/auth/password/forgot', { method: 'POST', body: { email: 'alice@example.org' } }), 400, 'AUTH.LOCAL_NO_RESET');

    await expectErr(eng.handle('/api/v1/auth/register', { method: 'POST', body: { username: 'bob', password: 'short' } }), 400, 'AUTH.WEAK_PASSWORD');
    await expectErr(eng.handle('/api/v1/auth/register', { method: 'POST', body: { username: 'not a name', password: 'Passw0rd!123' } }), 400, 'AUTH.BAD_USERNAME');
  });

  it('me 改名 / 导出 / 删除账号', async () => {
    const eng = makeEngine();
    await eng.handle('/api/v1/auth/register', { method: 'POST', body: { username: 'me', password: 'Passw0rd!123' } });
    const me = await eng.handle<{ account: { display_name: string } }>('/api/v1/me');
    expect(me.account.display_name).toBe('me');
    const patched = await eng.handle<{ account: { display_name: string; locale: string } }>('/api/v1/me', { method: 'PATCH', body: { display_name: 'Me Myself', locale: 'en' } });
    expect(patched.account.display_name).toBe('Me Myself');
    expect(patched.account.locale).toBe('en');

    const exp = await eng.handle<{ exported_at: string; account: { username: string } }>('/api/v1/me/export');
    expect(exp.account.username).toBe('me');
    expect(exp.exported_at).toBeTruthy();

    await eng.handle('/api/v1/me', { method: 'DELETE' });
    await expectErr(eng.handle('/api/v1/auth/session'), 401, 'AUTH.UNAUTHORIZED');
    await expectErr(eng.handle('/api/v1/auth/login', { method: 'POST', body: { username: 'me', password: 'Passw0rd!123' } }), 401, 'AUTH.BAD_CREDENTIALS');
    // 删后可重新注册同一用户名
    const re = await eng.handle<{ account: { username: string } }>('/api/v1/auth/register', { method: 'POST', body: { username: 'me', password: 'Passw0rd!123' } });
    expect(re.account.username).toBe('me');
  });
});

describe('本机引擎全链路', () => {
  it('空仓库初始化 → 探测 → 订阅抓取 → 快照 → 评分 → 认领 → 屏蔽 → 设置', async () => {
    const eng = makeEngine();
    await eng.handle('/api/v1/auth/register', { method: 'POST', body: { username: 'flow', password: 'Passw0rd!123' } });
    await eng.handle('/api/v1/git/connections', { method: 'POST', body: { provider: 'github', token: 'tok-test' } });

    const conns = await eng.handle<{ connections: { id: string }[] }>('/api/v1/git/connections');
    expect(conns.connections).toHaveLength(1);
    // 连接列表不带 token
    expect(JSON.stringify(conns)).not.toContain('tok-test');

    const key = generateLocalKey();
    const publisher = buildPublisher(key, { displayName: 'Flow Publisher', now: NOW });
    const sk = emptySkeletonFiles(key, NOW);
    const repo = 'https://github.com/dev/local-flow.git';

    // 1. 空仓库探测
    const probe0 = await eng.handle<{ isEmpty: boolean; defaultBranch: string | null }>('/api/v1/git/probe', { method: 'POST', body: { repo_url: repo } });
    expect(probe0.isEmpty).toBe(true);
    expect(probe0.defaultBranch).toBe('master');

    // 2. 空仓库初始化：四个签名文件一次提交
    const init = await eng.handle<{ commit_sha: string; branch: string }>('/api/v1/git/commit', {
      method: 'POST',
      body: {
        repo_url: repo,
        branch: 'master',
        base_sha: null,
        message: 'chore(opp): initialize OPP repository',
        files: [
          { path: '.opp/publisher.json', content: JSON.stringify(publisher, null, 2) + '\n' },
          { path: '.opp/papers.json', content: JSON.stringify(sk.papers, null, 2) + '\n' },
          { path: '.opp/reviews.json', content: JSON.stringify(sk.reviews, null, 2) + '\n' },
          { path: '.opp/claims.json', content: JSON.stringify(sk.claims, null, 2) + '\n' },
        ],
      },
    });
    expect(init.commit_sha).toMatch(/^[0-9a-f]+$/);
    expect(init.branch).toBe('master');

    const probe1 = await eng.handle<{ isEmpty: boolean; hasOpp: boolean; publisherIds: string[] }>('/api/v1/git/probe', { method: 'POST', body: { repo_url: repo } });
    expect(probe1.isEmpty).toBe(false);
    expect(probe1.hasOpp).toBe(true);
    expect(probe1.publisherIds).toEqual([key.keyId]);

    // 3. 发布论文
    const entry: Entry = {
      entry_id: 'e_flow_1',
      paper_id: '',
      title: 'Local Engine Paper',
      authors: [{ name: 'Zhang Wei', orcid: '0000-0001-2345-6789' }],
      published_at: NOW,
      publisher_role: 'author',
      categories: ['cs.IR'],
    };
    entry.paper_id = makePaperId(entry);
    const papers: PapersFile = signFile({ schema: 'opp.papers/1.0.0', id: key.keyId, issued_at: NOW, entries: [entry] }, key.privateKey, key.keyId);
    await eng.handle('/api/v1/git/commit', {
      method: 'POST',
      body: { repo_url: repo, branch: 'master', base_sha: init.commit_sha, message: 'papers: add', files: [{ path: '.opp/papers.json', content: JSON.stringify(papers, null, 2) + '\n' }] },
    });

    // 4. 订阅 → 抓取 → 快照
    const sub = await eng.handle<{ subscription: { id: string }; ingest: { ok: boolean; changed?: boolean; entries?: number } }>('/api/v1/subscriptions', {
      method: 'POST',
      body: { repo_url: repo, scope: 'both' },
    });
    expect(sub.ingest.ok).toBe(true);
    expect(sub.ingest.changed).toBe(false); // 提交成功后已自动抓取过，同一个 commit 不再重复入库

    const snap = await eng.handle<{ entries: { paper_id: string; anchor: string; sign_state: string }[]; publishers: unknown[]; subscriptions: unknown[] }>('/api/v1/snapshot');
    expect(snap.entries).toHaveLength(1);
    expect(snap.entries[0].paper_id).toBe(entry.paper_id);
    expect(snap.entries[0].sign_state).toBe('signed');
    expect(snap.entries[0].anchor).toBeTruthy();
    expect(snap.publishers).toHaveLength(1);
    expect(snap.subscriptions).toHaveLength(1);

    // 5. 评分（reviews.json 提交；与 papers 分开）
    const review: ReviewRecord = { review_id: 'r_flow_1', paper_id: entry.paper_id, rating: 8, comment: 'solid', created_at: NOW };
    const reviews: ReviewsFile = signFile({ schema: 'opp.reviews/1.0.0', id: key.keyId, issued_at: NOW, reviews: [review] }, key.privateKey, key.keyId);
    const head1 = await eng.handle<{ head_sha: string }>('/api/v1/git/head?repo_url=' + encodeURIComponent(repo));
    await eng.handle('/api/v1/git/commit', {
      method: 'POST',
      body: { repo_url: repo, branch: 'master', base_sha: head1.head_sha, message: 'review: rate', files: [{ path: '.opp/reviews.json', content: JSON.stringify(reviews, null, 2) + '\n' }] },
    });
    const snap2 = await eng.handle<{ my_ratings: { paper_id: string; rating: number }[] }>('/api/v1/snapshot');
    expect(snap2.my_ratings).toHaveLength(1);
    expect(snap2.my_ratings[0]).toMatchObject({ paper_id: entry.paper_id, rating: 8 });

    // 6. 认领（claims.json）→ 刷新订阅 → 快照有认领
    const claim: ClaimRecord = {
      record_id: 'c_flow_1',
      kind: 'claim',
      paper_id: entry.paper_id,
      author_position: 1,
      claimant: { name: 'Zhang Wei', orcid: '0000-0001-2345-6789' },
      evidence: [{ type: 'orcid_record', url: 'https://orcid.org/0000-0001-2345-6789' }],
      created_at: NOW,
    };
    const claimsFile: ClaimsFile = signFile({ schema: 'opp.claims/1.0.0', id: key.keyId, issued_at: NOW, records: [claim] }, key.privateKey, key.keyId);
    const head2 = await eng.handle<{ head_sha: string }>('/api/v1/git/head?repo_url=' + encodeURIComponent(repo));
    await eng.handle('/api/v1/git/commit', {
      method: 'POST',
      body: { repo_url: repo, branch: 'master', base_sha: head2.head_sha, message: 'claims: claim', files: [{ path: '.opp/claims.json', content: JSON.stringify(claimsFile, null, 2) + '\n' }] },
    });
    const refreshed = await eng.handle<{ results: { ok: boolean; changed: boolean }[] }>('/api/v1/subscriptions/refresh', { method: 'POST' });
    expect(refreshed.results[0].ok).toBe(true);
    const snap3 = await eng.handle<{ claims: { record_id: string; sign_state: string }[] }>('/api/v1/snapshot');
    expect(snap3.claims.some((c) => c.record_id === 'c_flow_1' && c.sign_state === 'signed')).toBe(true);

    // 7. 屏蔽 / 解除屏蔽
    const block = await eng.handle<{ id: string }>('/api/v1/blocks', { method: 'POST', body: { kind: 'paper', key: entry.paper_id } });
    expect(block.id).toMatch(/^b_/);
    expect((await eng.handle<{ blocks: unknown[] }>('/api/v1/snapshot')).blocks).toHaveLength(1);
    await eng.handle('/api/v1/blocks/' + block.id, { method: 'DELETE' });
    expect((await eng.handle<{ blocks: unknown[] }>('/api/v1/snapshot')).blocks).toHaveLength(0);
    await expectErr(eng.handle('/api/v1/blocks', { method: 'POST', body: { kind: 'nope', key: 'x' } }), 400, 'BLOCK.BAD_INPUT');

    // 8. 设置：权重约束 α ≥ β + γ
    await expectErr(eng.handle('/api/v1/settings', { method: 'PATCH', body: { weights: { alpha: 0.1, beta: 0.5, gamma: 0.4 } } }), 422, 'SETTINGS.INVALID_WEIGHTS');
    await eng.handle('/api/v1/settings', { method: 'PATCH', body: { weights: { alpha: 0.6, beta: 0.25, gamma: 0.15 } } });
    const st = await eng.handle<{ weights: { alpha: number } }>('/api/v1/settings');
    expect(st.weights.alpha).toBe(0.6);

    // 9. 提交未签名文件被拒
    await expectErr(
      eng.handle('/api/v1/git/commit', {
        method: 'POST',
        body: { repo_url: repo, branch: 'master', base_sha: head1.head_sha, message: 'bad', files: [{ path: '.opp/papers.json', content: '{"schema":"opp.papers/1.0.0","id":"' + key.keyId + '","issued_at":"' + NOW + '","entries":[]}' }] },
      }),
      409,
      'GIT.CONFLICT',
    );
  }, 40000);
});

describe('本机引擎 · 论文正文是仓库里的真实文件', () => {
  it('发布把正文写入 papers/<entry_id>/<文件名>，条目只记 path/size/sha256，并能按 sha256 取回', async () => {
    const stub = new GitHubStub();
    const eng = new LocalEngine({ store: new MemoryStore(), fetchImpl: stub.fetch, kdf: KDF });
    await eng.handle('/api/v1/auth/register', { method: 'POST', body: { username: 'paperfile', password: 'Passw0rd!123' } });
    await eng.handle('/api/v1/git/connections', { method: 'POST', body: { provider: 'github', token: 'tok-test' } });

    const key = generateLocalKey();
    const publisher = buildPublisher(key, { displayName: 'Paper File Publisher', now: NOW });
    const sk = emptySkeletonFiles(key, NOW);
    const repo = 'https://github.com/dev/local-paper.git';

    const init = await eng.handle<{ commit_sha: string }>('/api/v1/git/commit', {
      method: 'POST',
      body: {
        repo_url: repo,
        branch: 'master',
        base_sha: null,
        message: 'chore(opp): initialize OPP repository',
        files: [
          { path: '.opp/publisher.json', content: JSON.stringify(publisher, null, 2) + '\n' },
          { path: '.opp/papers.json', content: JSON.stringify(sk.papers, null, 2) + '\n' },
          { path: '.opp/reviews.json', content: JSON.stringify(sk.reviews, null, 2) + '\n' },
          { path: '.opp/claims.json', content: JSON.stringify(sk.claims, null, 2) + '\n' },
        ],
      },
    });

    const entryId = 'e_local_paper';
    const mdText = '# 本地引擎论文\n\n正文写进仓库文件。\n';
    const mdBytes = new TextEncoder().encode(mdText);
    const mdSha = sha256Hex(mdBytes);
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a]);
    const pdfSha = sha256Hex(pdfBytes);

    const entry: Entry = {
      entry_id: entryId,
      paper_id: '',
      title: 'Local Paper File',
      authors: [{ name: 'Zhang Wei' }],
      published_at: NOW,
      publisher_role: 'author',
      categories: ['cs.IR'],
      contents: [
        { format: 'markdown', path: `papers/${entryId}/paper.md`, size: mdBytes.length, sha256: mdSha, name: 'paper.md' },
        { format: 'pdf', path: `papers/${entryId}/paper.pdf`, size: pdfBytes.length, sha256: pdfSha, name: 'paper.pdf' },
      ],
    };
    entry.paper_id = makePaperId(entry);
    const papers: PapersFile = signFile({ schema: 'opp.papers/1.0.0', id: key.keyId, issued_at: NOW, entries: [entry] }, key.privateKey, key.keyId);

    const add = await eng.handle<{ commit_sha: string }>('/api/v1/git/commit', {
      method: 'POST',
      body: {
        repo_url: repo,
        branch: 'master',
        base_sha: init.commit_sha,
        message: 'papers: add',
        files: [
          { path: '.opp/papers.json', content: JSON.stringify(papers, null, 2) + '\n' },
          { path: `papers/${entryId}/paper.md`, content: mdText },
          { path: `papers/${entryId}/paper.pdf`, content: Buffer.from(pdfBytes).toString('base64'), encoding: 'base64' },
        ],
      },
    });

    // 仓库树里真的有正文文件
    const tree = stub.trees.get(stub.commits.get(add.commit_sha)!.tree)!;
    expect(tree.has(`papers/${entryId}/paper.md`)).toBe(true);
    expect(tree.has(`papers/${entryId}/paper.pdf`)).toBe(true);
    expect(Buffer.from(stub.blobs.get(tree.get(`papers/${entryId}/paper.md`)!)!, 'base64').toString('utf8')).toBe(mdText);
    expect(Buffer.from(stub.blobs.get(tree.get(`papers/${entryId}/paper.pdf`)!)!, 'base64')).toEqual(Buffer.from(pdfBytes));

    // 快照里的条目带 path / size / sha256，没有内联 text
    const snap = await eng.handle<{ entries: { entry_id: string; json: { contents: { format: string; path: string; sha256: string; size: number; name?: string; text?: string }[] } }[] }>('/api/v1/snapshot');
    const row = snap.entries.find((e) => e.entry_id === entryId)!;
    expect(row.json.contents).toEqual([
      { format: 'markdown', path: `papers/${entryId}/paper.md`, size: mdBytes.length, sha256: mdSha, name: 'paper.md' },
      { format: 'pdf', path: `papers/${entryId}/paper.pdf`, size: pdfBytes.length, sha256: pdfSha, name: 'paper.pdf' },
    ]);
    expect(row.json.contents.every((c) => c.text === undefined)).toBe(true);

    // 正文按 sha256 取回（四端阅读用的 /api/v1/assets/<sha256>）
    const gotMd = await eng.handle<{ data: string }>('/api/v1/assets/' + mdSha);
    expect(Buffer.from(gotMd.data, 'base64').toString('utf8')).toBe(mdText);
    const gotPdf = await eng.handle<{ data: string }>('/api/v1/assets/' + pdfSha);
    expect(Buffer.from(gotPdf.data, 'base64')).toEqual(Buffer.from(pdfBytes));

    // 校验：正文文件未在 papers.json 里声明 → 400；sha256 与声明不符 → 400；白名单外路径 → 400
    const head = await eng.handle<{ head_sha: string }>('/api/v1/git/head?repo_url=' + encodeURIComponent(repo));
    await expectErr(
      eng.handle('/api/v1/git/commit', {
        method: 'POST',
        body: { repo_url: repo, branch: 'master', base_sha: head.head_sha, message: 'stray', files: [{ path: 'papers/e_stray/paper.md', content: '# 未声明\n' }] },
      }),
      400,
      'GIT.BAD_INPUT',
    );
    await expectErr(
      eng.handle('/api/v1/git/commit', {
        method: 'POST',
        body: {
          repo_url: repo,
          branch: 'master',
          base_sha: head.head_sha,
          message: 'tampered',
          files: [
            { path: '.opp/papers.json', content: JSON.stringify(papers, null, 2) + '\n' },
            { path: `papers/${entryId}/paper.md`, content: '# 被改过的正文\n' },
          ],
        },
      }),
      400,
      'GIT.BAD_INPUT',
    );
    await expectErr(
      eng.handle('/api/v1/git/commit', {
        method: 'POST',
        body: { repo_url: repo, branch: 'master', base_sha: head.head_sha, message: 'readme', files: [{ path: 'README.md', content: '# hi\n' }] },
      }),
      400,
      'GIT.PATH_NOT_ALLOWED',
    );
  }, 40000);
});

describe('本机引擎 · 接管别的身份建的仓库', () => {
  it('换一把本机身份重签 .opp/ 提交被接受：仓库归新身份，原有论文仍在', async () => {
    const stub = new GitHubStub();
    const eng = new LocalEngine({ store: new MemoryStore(), fetchImpl: stub.fetch, kdf: KDF });
    await eng.handle('/api/v1/auth/register', { method: 'POST', body: { username: 'takeover', password: 'Passw0rd!123' } });
    await eng.handle('/api/v1/git/connections', { method: 'POST', body: { provider: 'github', token: 'tok-test' } });

    const oldKey = generateLocalKey();
    const oldPublisher = buildPublisher(oldKey, { displayName: 'Old Publisher', now: NOW });
    const sk = emptySkeletonFiles(oldKey, NOW);
    const repo = 'https://github.com/dev/local-takeover.git';

    const init = await eng.handle<{ commit_sha: string }>('/api/v1/git/commit', {
      method: 'POST',
      body: {
        repo_url: repo,
        branch: 'master',
        base_sha: null,
        message: 'chore(opp): initialize OPP repository',
        files: [
          { path: '.opp/publisher.json', content: JSON.stringify(oldPublisher, null, 2) + '\n' },
          { path: '.opp/papers.json', content: JSON.stringify(sk.papers, null, 2) + '\n' },
          { path: '.opp/reviews.json', content: JSON.stringify(sk.reviews, null, 2) + '\n' },
          { path: '.opp/claims.json', content: JSON.stringify(sk.claims, null, 2) + '\n' },
        ],
      },
    });

    // 旧身份先发一篇论文
    const entry: Entry = {
      entry_id: 'e_old_owner',
      paper_id: '',
      title: 'Before takeover',
      authors: [{ name: 'A' }],
      published_at: NOW,
      publisher_role: 'author',
      categories: ['cs.AI'],
    };
    entry.paper_id = makePaperId(entry);
    const papersOld: PapersFile = signFile({ schema: 'opp.papers/1.0.0', id: oldKey.keyId, issued_at: NOW, entries: [entry] }, oldKey.privateKey, oldKey.keyId);
    await eng.handle('/api/v1/git/commit', {
      method: 'POST',
      body: { repo_url: repo, branch: 'master', base_sha: init.commit_sha, message: 'papers: add', files: [{ path: '.opp/papers.json', content: JSON.stringify(papersOld, null, 2) + '\n' }] },
    });
    const before = await eng.handle<{ entries: { entry_id: string }[] }>('/api/v1/snapshot');
    expect(before.entries.map((e) => e.entry_id)).toContain('e_old_owner');

    // 另一把本机身份接管：重签四个文件，一次提交
    const newKey = generateLocalKey();
    const LATER = '2026-12-24T12:00:00Z';
    const take = buildTakeoverFiles(newKey, 'New Publisher', { papers: JSON.stringify(papersOld), reviews: JSON.stringify(sk.reviews), claims: JSON.stringify(sk.claims) }, LATER);
    const head = await eng.handle<{ head_sha: string }>('/api/v1/git/head?repo_url=' + encodeURIComponent(repo));
    const res = await eng.handle<{ commit_sha: string }>('/api/v1/git/commit', {
      method: 'POST',
      body: { repo_url: repo, branch: 'master', base_sha: head.head_sha, message: 'chore(opp): take over with local identity', files: take.files },
    });
    expect(res.commit_sha).toMatch(/^[0-9a-f]+$/);

    const probe = await eng.handle<{ hasOpp: boolean; publisherIds: string[] }>('/api/v1/git/probe', { method: 'POST', body: { repo_url: repo } });
    expect(probe.hasOpp).toBe(true);
    expect(probe.publisherIds).toEqual([newKey.keyId]);

    const after = await eng.handle<{ entries: { entry_id: string; publisher_id: string; sign_state: string }[] }>('/api/v1/snapshot');
    const row = after.entries.find((e) => e.entry_id === 'e_old_owner');
    expect(row).toBeTruthy();
    expect(row!.publisher_id).toBe(newKey.keyId);
    expect(row!.sign_state).toBe('signed');
  }, 40000);
});

