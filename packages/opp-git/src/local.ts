import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile as fspWriteFile, rm, appendFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { OppError, nowUtc } from '@opp/core';
import { parseRepoUrl, isValidBranchName, type RepoRef } from './url';
import type { CommitInfo, CommitInput, CommitResult, GitProvider, RepoState } from './types';

const execFileP = promisify(execFile);

interface RunResult {
  stdout: string;
  stderr: string;
  code: number;
}

async function runGit(args: string[], opts: { env?: NodeJS.ProcessEnv; input?: string } = {}): Promise<RunResult> {
  try {
    const { stdout, stderr } = await execFileP('git', args, {
      env: { ...process.env, ...(opts.env ?? {}) },
      maxBuffer: 64 * 1024 * 1024,
      encoding: 'utf8',
    });
    return { stdout, stderr, code: 0 };
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string; code?: number };
    return { stdout: err.stdout ?? '', stderr: err.stderr ?? '', code: typeof err.code === 'number' ? err.code : 1 };
  }
}

async function runGitBuffer(args: string[]): Promise<{ bytes: Uint8Array | null; code: number; stderr: string }> {
  try {
    const { stdout } = await execFileP('git', args, { maxBuffer: 64 * 1024 * 1024, encoding: 'buffer' });
    return { bytes: new Uint8Array(stdout as unknown as Buffer), code: 0, stderr: '' };
  } catch (e) {
    const err = e as { stderr?: string; code?: number };
    return { bytes: null, code: typeof err.code === 'number' ? err.code : 1, stderr: String(err.stderr ?? '') };
  }
}

/**
 * 本地 Git 实现（git 命令行，参数数组、不经 shell）。
 * 用于桌面端兜底、测试夹具与联调；只接受本地仓库路径（bare 或普通仓库）。
 */
export class LocalGitProvider implements GitProvider {
  parseUrl(url: string): RepoRef {
    return parseRepoUrl(url);
  }

  private baseArgs(ref: RepoRef): string[] {
    if (ref.protocol !== 'local') {
      throw new OppError('GIT.LOCAL_ONLY', 'LocalGitProvider 只支持本地仓库路径');
    }
    return ['--git-dir', ref.locator];
  }

  async listRefs(ref: RepoRef): Promise<{ branches: string[]; defaultBranch: string | null; headSha: string | null }> {
    const base = this.baseArgs(ref);
    const r = await runGit([...base, 'for-each-ref', '--format=%(refname:short)%09%(objectname)', 'refs/heads']);
    const branches: { name: string; sha: string }[] = [];
    if (r.code === 0) {
      for (const line of r.stdout.split('\n')) {
        if (!line.trim()) continue;
        const [name, sha] = line.split('\t');
        if (name && sha) branches.push({ name, sha });
      }
    }
    let defaultBranch: string | null = null;
    const sym = await runGit([...base, 'symbolic-ref', '--short', 'HEAD']);
    if (sym.code === 0 && sym.stdout.trim()) defaultBranch = sym.stdout.trim();
    if (!defaultBranch && branches.length) defaultBranch = branches[0].name;
    const head = branches.find((b) => b.name === defaultBranch) ?? branches[0];
    return { branches: branches.map((b) => b.name), defaultBranch, headSha: head ? head.sha : null };
  }

  async readFile(ref: RepoRef, refName: string, p: string): Promise<{ bytes: Uint8Array; blobSha: string } | null> {
    const base = this.baseArgs(ref);
    const rev = await runGit([...base, 'rev-parse', `${refName}:${p}`]);
    if (rev.code !== 0) return null;
    const blobSha = rev.stdout.trim();
    const content = await runGitBuffer([...base, 'cat-file', 'blob', blobSha]);
    if (content.code !== 0 || !content.bytes) return null;
    return { bytes: content.bytes, blobSha };
  }

  async readTree(ref: RepoRef, refName: string, dir: string): Promise<string[]> {
    const base = this.baseArgs(ref);
    const r = await runGit([...base, 'ls-tree', '-r', '--name-only', refName, dir]);
    if (r.code !== 0) return [];
    return r.stdout.split('\n').map((s) => s.trim()).filter(Boolean);
  }

  async history(ref: RepoRef, refName: string, paths: string[]): Promise<CommitInfo[]> {
    const base = this.baseArgs(ref);
    const r = await runGit([...base, 'log', refName, '--format=%H%x09%ct%x09%P%x09%s', '--', ...paths]);
    if (r.code !== 0) return [];
    const out: CommitInfo[] = [];
    for (const line of r.stdout.split('\n')) {
      if (!line.trim()) continue;
      const [sha, ct, parents, subject] = line.split('\t');
      if (!sha || !ct) continue;
      out.push({
        sha,
        date: new Date(Number(ct) * 1000).toISOString().slice(0, 19) + 'Z',
        message: subject ?? '',
        parent: parents ? parents.split(' ')[0] : null,
      });
    }
    return out;
  }

  async isAncestor(ref: RepoRef, prevSha: string, headSha: string): Promise<boolean> {
    const base = this.baseArgs(ref);
    const r = await runGit([...base, 'merge-base', '--is-ancestor', prevSha, headSha]);
    if (r.code === 0) return true;
    if (r.code === 1) return false;
    return true; // 无法判断时保守处理，不误报 history_rewritten
  }

  async commit(ref: RepoRef, input: CommitInput): Promise<CommitResult> {
    const base = this.baseArgs(ref);
    if (!isValidBranchName(input.branch)) throw new OppError('GIT.BRANCH_INVALID', '分支名不合法');
    const dir = await mkdtemp(path.join(tmpdir(), 'opp-git-'));
    const indexFile = path.join(dir, 'index');
    try {
      const authorName = input.author?.name ?? 'OpenPaper';
      const authorEmail = input.author?.email ?? 'openpaper@localhost';
      const now = nowUtc();
      const env: NodeJS.ProcessEnv = {
        GIT_INDEX_FILE: indexFile,
        GIT_AUTHOR_NAME: authorName,
        GIT_AUTHOR_EMAIL: authorEmail,
        GIT_AUTHOR_DATE: now,
        GIT_COMMITTER_NAME: authorName,
        GIT_COMMITTER_EMAIL: authorEmail,
        GIT_COMMITTER_DATE: now,
      };

      if (input.baseSha) {
        const rt = await runGit([...base, 'read-tree', input.baseSha], { env });
        if (rt.code !== 0) throw new OppError('GIT.CONFLICT', '基线提交不存在');
      } else {
        // 空仓库首次提交：分支必须尚不存在
        const exists = await runGit([...base, 'show-ref', '--verify', '--quiet', `refs/heads/${input.branch}`]);
        if (exists.code === 0) throw new OppError('GIT.CONFLICT', '分支已存在');
        const rt = await runGit([...base, 'read-tree', '--empty'], { env });
        if (rt.code !== 0) throw new OppError('GIT.CONFLICT', '无法创建空索引');
      }

      for (const f of input.files) {
        const tmp = path.join(dir, 'blob');
        await fspWriteFile(tmp, typeof f.content === 'string' ? Buffer.from(f.content, 'utf8') : Buffer.from(f.content));
        const hash = await runGit([...base, 'hash-object', '-w', '--no-filters', tmp], { env });
        if (hash.code !== 0) throw new OppError('GIT.COMMIT_FAILED', 'hash-object 失败: ' + hash.stderr.trim());
        const blobSha = hash.stdout.trim();
        const upd = await runGit([...base, 'update-index', '--add', '--cacheinfo', '100644', blobSha, f.path], { env });
        if (upd.code !== 0) throw new OppError('GIT.COMMIT_FAILED', 'update-index 失败: ' + upd.stderr.trim());
      }

      const wt = await runGit([...base, 'write-tree'], { env });
      if (wt.code !== 0) throw new OppError('GIT.COMMIT_FAILED', 'write-tree 失败: ' + wt.stderr.trim());
      const treeSha = wt.stdout.trim();

      const commitArgs = [...base, 'commit-tree', treeSha];
      if (input.baseSha) commitArgs.push('-p', input.baseSha);
      commitArgs.push('-m', input.message);
      const c = await runGit(commitArgs, { env });
      if (c.code !== 0) throw new OppError('GIT.COMMIT_FAILED', 'commit-tree 失败: ' + c.stderr.trim());
      const commitSha = c.stdout.trim();

      const refArgs = [...base, 'update-ref', `refs/heads/${input.branch}`, commitSha];
      if (input.baseSha) refArgs.push(input.baseSha);
      const u = await runGit(refArgs, { env });
      if (u.code !== 0) throw new OppError('GIT.CONFLICT', '更新引用失败（远端已变化）');
      return { sha: commitSha, branch: input.branch, filesChanged: input.files.map((f) => f.path) };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  /** 便利方法：直接读 HEAD 树里某文件（供测试） */
  async readHeadFile(ref: RepoRef, p: string): Promise<string | null> {
    const r = await this.readFile(ref, 'HEAD', p);
    return r ? new TextDecoder().decode(r.bytes) : null;
  }
}

export { runGit };
