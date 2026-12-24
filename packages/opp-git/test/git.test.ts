import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  ensureOppRepo,
  LocalGitProvider,
  parseRepoUrl,
  probeRepo,
  isValidBranchName,
  mergePapersFile,
  mergeReviewsFile,
  mergePublisherFile,
  OPP_PATHS,
} from '../src/index';
import { buildPublisher, emptySkeletonFiles, generateLocalKey } from '@opp/identity';
import { signFile, verifyFile, verifyPublisher, type PapersFile, type ReviewsFile } from '@opp/core';

const execFileP = promisify(execFile);
let dir: string;
let bare: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'opp-git-test-'));
  bare = path.join(dir, 'repo.git');
  await execFileP('git', ['init', '--bare', '--initial-branch=master', bare]);
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('仓库 URL 解析', () => {
  it('https / git@ / ssh 三种写法归一化到同一个 canonical', () => {
    const a = parseRepoUrl('https://github.com/Owner/Repo.git');
    const b = parseRepoUrl('git@github.com:Owner/Repo.git');
    const c = parseRepoUrl('ssh://git@github.com:22/Owner/Repo.git');
    expect(a.canonical).toBe('https://github.com/Owner/Repo');
    expect(b.canonical).toBe('https://github.com/Owner/Repo');
    expect(c.canonical).toBe('https://github.com/Owner/Repo');
    expect(a.host).toBe('github.com');
    expect(a.owner).toBe('Owner');
    expect(a.repo).toBe('Repo');
  });

  it('GitLab 子组：owner 含多段', () => {
    const r = parseRepoUrl('https://gitlab.com/group/sub/proj.git');
    expect(r.owner).toBe('group/sub');
    expect(r.repo).toBe('proj');
  });

  it('丢弃查询与片段', () => {
    const r = parseRepoUrl('https://github.com/a/b?x=1#y');
    expect(r.canonical).toBe('https://github.com/a/b');
  });

  it('拒绝：含凭据、javascript:、file:、空路径、空白', () => {
    expect(() => parseRepoUrl('https://user:pass@github.com/a/b')).toThrow();
    expect(() => parseRepoUrl('javascript:alert(1)')).toThrow();
    expect(() => parseRepoUrl('file:///etc/passwd')).toThrow();
    expect(() => parseRepoUrl('https://github.com/')).toThrow();
    expect(() => parseRepoUrl('https://github.com/a')).toThrow();
    expect(() => parseRepoUrl('https://github.com/a b')).toThrow();
    expect(() => parseRepoUrl('')).toThrow();
  });

  it('分支名校验', () => {
    expect(isValidBranchName('main')).toBe(true);
    expect(isValidBranchName('release/1.0')).toBe(true);
    expect(isValidBranchName('a..b')).toBe(false);
    expect(isValidBranchName('-x')).toBe(false);
    expect(isValidBranchName('a b')).toBe(false);
    expect(isValidBranchName('a'.repeat(101))).toBe(false);
  });
});

describe('空仓库探测与初始化（本地 bare 仓库）', () => {
  it('空仓库：isEmpty=true，defaultBranch=master', async () => {
    const provider = new LocalGitProvider();
    const ref = provider.parseUrl(bare);
    const st = await probeRepo(provider, ref);
    expect(st.isEmpty).toBe(true);
    expect(st.defaultBranch).toBe('master');
    expect(st.hasOpp).toBe(false);
    expect(st.branches).toEqual([]);
  });

  it('ensureOppRepo：写入四个已签名骨架文件并提交，自检通过', async () => {
    const provider = new LocalGitProvider();
    const ref = provider.parseUrl(bare);
    const key = generateLocalKey();
    const publisher = buildPublisher(key, { displayName: 'LostAbaddon', now: '2026-12-24T12:00:00Z' });
    const res = await ensureOppRepo({ provider, ref, publisher, key, author: { name: 'Tester', email: 't@example.org' }, now: '2026-12-24T12:00:00Z' });
    expect(res.branch).toBe('master');
    expect(res.commit.sha).toMatch(/^[0-9a-f]{40}$/);
    expect(res.state.isEmpty).toBe(false);
    expect(res.state.hasOpp).toBe(true);
    expect(Object.values(res.state.oppFiles)).toEqual([true, true, true, true]);
    expect(res.state.publisherIds).toEqual([publisher.id]);

    // 文件内容可读且签名合法
    const head = 'master';
    for (const p of [OPP_PATHS.publisher, OPP_PATHS.papers, OPP_PATHS.reviews, OPP_PATHS.claims]) {
      const f = await provider.readFile(ref, head, p);
      expect(f, p).not.toBeNull();
    }
    const pubRead = JSON.parse(new TextDecoder().decode((await provider.readFile(ref, head, OPP_PATHS.publisher))!.bytes));
    expect(verifyPublisher(pubRead).status).toBe('signed');
    const papersRead = JSON.parse(new TextDecoder().decode((await provider.readFile(ref, head, OPP_PATHS.papers))!.bytes));
    expect(verifyFile(papersRead, pubRead).status).toBe('signed');
    expect(papersRead.entries).toEqual([]);
  });

  it('已非空的仓库再 ensureOppRepo → GIT.NOT_EMPTY', async () => {
    const provider = new LocalGitProvider();
    const ref = provider.parseUrl(bare);
    const key = generateLocalKey();
    const publisher = buildPublisher(key, { displayName: 'A', now: '2026-12-24T12:00:00Z' });
    await ensureOppRepo({ provider, ref, publisher, key });
    await expect(ensureOppRepo({ provider, ref, publisher, key })).rejects.toMatchObject({ code: 'GIT.NOT_EMPTY' });
  });

  it('提交：在 head 之上追加条目；旧 baseSha 提交冲突；历史取提交时间', async () => {
    const provider = new LocalGitProvider();
    const ref = provider.parseUrl(bare);
    const key = generateLocalKey();
    const publisher = buildPublisher(key, { displayName: 'A', now: '2026-12-24T12:00:00Z' });
    const init = await ensureOppRepo({ provider, ref, publisher, key, now: '2026-12-24T12:00:00Z' });
    const papersFile = JSON.parse(new TextDecoder().decode((await provider.readFile(ref, 'master', OPP_PATHS.papers))!.bytes)) as PapersFile;
    const next: PapersFile = signFile(
      {
        ...papersFile,
        issued_at: '2026-12-24T12:30:00Z',
        entries: [
          {
            entry_id: 'e_01JGF0K2V7AAAAAAAAAAAAAAAA',
            paper_id: 'arxiv:2401.01234',
            title: 'A Study',
            authors: [{ name: 'Zhang Wei', family: 'Zhang' }],
            published_at: '2026-12-20T00:00:00Z',
            publisher_role: 'author',
            categories: ['cs.IR'],
          },
        ],
      },
      key.privateKey,
      key.keyId,
    );
    const c2 = await provider.commit(ref, {
      branch: 'master',
      baseSha: init.commit.sha,
      files: [{ path: OPP_PATHS.papers, content: JSON.stringify(next) }],
      message: 'papers: add "A Study"',
      author: { name: 'Tester', email: 't@example.org' },
    });
    expect(c2.sha).not.toBe(init.commit.sha);
    const hist = await provider.history(ref, 'master', [OPP_PATHS.papers]);
    expect(hist.length).toBe(2);
    expect(hist[0].sha).toBe(c2.sha);
    expect(hist[0].message).toBe('papers: add "A Study"');
    expect(hist[0].date).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);

    // 用旧 baseSha 再提交 → 冲突
    await expect(
      provider.commit(ref, { branch: 'master', baseSha: init.commit.sha, files: [{ path: OPP_PATHS.papers, content: JSON.stringify(next) }], message: 'stale' }),
    ).rejects.toMatchObject({ code: 'GIT.CONFLICT' });

    // 祖先判定
    expect(await provider.isAncestor!(ref, init.commit.sha, c2.sha)).toBe(true);
    expect(await provider.isAncestor!(ref, c2.sha, init.commit.sha)).toBe(false);
  });

  it('listRefs / readTree 全部文件', async () => {
    const provider = new LocalGitProvider();
    const ref = provider.parseUrl(bare);
    const key = generateLocalKey();
    const publisher = buildPublisher(key, { displayName: 'A', now: '2026-12-24T12:00:00Z' });
    await ensureOppRepo({ provider, ref, publisher, key });
    const refs = await provider.listRefs(ref);
    expect(refs.branches).toEqual(['master']);
    expect(refs.defaultBranch).toBe('master');
    const tree = await provider.readTree(ref, 'master', '.opp');
    expect(tree.sort()).toEqual(['.opp/claims.json', '.opp/papers.json', '.opp/publisher.json', '.opp/reviews.json']);
  });
});

describe('合并策略', () => {
  it('papers：按 entry_id 合并，本地覆盖、远端独有保留', () => {
    const e = (id: string) => ({ entry_id: id, title: id } as never);
    const remote = { schema: 'opp.papers/1.0.0', id: 'k', issued_at: 'x', entries: [e('a'), e('b')] } as unknown as PapersFile;
    const local = { ...remote, entries: [e('b'), e('c')] } as PapersFile;
    const merged = mergePapersFile(remote, local);
    expect(merged.entries.map((x: { entry_id: string }) => x.entry_id)).toEqual(['a', 'b', 'c']);
  });

  it('reviews：按 review_id 合并', () => {
    const r = (id: string) => ({ review_id: id, paper_id: 'arxiv:1', created_at: '2026-01-01T00:00:00Z' });
    const remote = { schema: 'opp.reviews/1.0.0', id: 'k', issued_at: 'x', reviews: [r('1')] } as ReviewsFile;
    const local = { ...remote, reviews: [r('2')] } as ReviewsFile;
    expect(mergeReviewsFile(remote, local).reviews.map((x) => x.review_id)).toEqual(['1', '2']);
  });

  it('publisher：keys / rotations / revoked_keys 并集，id 不同则报错', () => {
    const p1 = buildPublisher(generateLocalKey(), { displayName: 'A', now: '2026-01-01T00:00:00Z' });
    const p2 = buildPublisher(generateLocalKey(), { displayName: 'B', now: '2026-01-01T00:00:00Z' });
    expect(() => mergePublisherFile(p1, p2)).toThrow();
    const merged = mergePublisherFile(p1, p1);
    expect(merged.keys.length).toBe(1);
  });
});
