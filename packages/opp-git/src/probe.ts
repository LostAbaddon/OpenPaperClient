import { OppError, type PublisherFile } from '@opp/core';
import { emptySkeletonFiles, type LocalKey } from '@opp/identity';
import { isValidBranchName, type RepoRef } from './url';
import { OPP_PATHS, type CommitResult, type GitProvider, type RepoState } from './types';

/** 仓库探测（docs 04 §4）：空仓库不再尝试读 .opp/（读文件会 404，属正常路径）。 */
export async function probeRepo(provider: GitProvider, ref: RepoRef): Promise<RepoState> {
  const custom = (provider as unknown as { probeState?: (r: RepoRef) => Promise<RepoState> }).probeState ?? provider.probe?.bind(provider);
  if (typeof custom === 'function') return custom.call(provider, ref);
  const refs = await provider.listRefs(ref);
  const isEmpty = refs.branches.length === 0 || !refs.headSha;
  const state: RepoState = {
    ref,
    defaultBranch: refs.defaultBranch,
    isEmpty,
    headSha: refs.headSha,
    branches: refs.branches,
    hasOpp: false,
    oppFiles: {
      'publisher.json': false,
      'papers.json': false,
      'reviews.json': false,
      'claims.json': false,
    },
    publisherIds: [],
    permissions: { read: true, write: 'unknown' },
  };
  if (isEmpty) return state;

  const refName = refs.defaultBranch ?? refs.headSha!;
  let tree: string[] = [];
  try {
    tree = await provider.readTree(ref, refName, '.opp');
  } catch {
    tree = [];
  }
  const names = new Set(tree.map((p) => p.replace(/^\.opp\//, '').replace(/\/.*$/, '')));
  // 目录 .opp 本身也会出现在 ls-tree 结果里（去掉末尾 /）
  tree = tree.map((p) => p.replace(/\/$/, ''));
  const has = (file: string) => tree.includes(`.opp/${file}`) || names.has(file);
  state.hasOpp = has('publisher.json') || has('papers.json') || has('reviews.json') || has('claims.json');
  state.oppFiles['publisher.json'] = has('publisher.json');
  state.oppFiles['papers.json'] = has('papers.json');
  state.oppFiles['reviews.json'] = has('reviews.json');
  state.oppFiles['claims.json'] = has('claims.json');

  if (state.oppFiles['publisher.json']) {
    try {
      const f = await provider.readFile(ref, refName, OPP_PATHS.publisher);
      if (f) {
        const parsed = JSON.parse(new TextDecoder().decode(f.bytes)) as PublisherFile;
        if (parsed && typeof parsed.id === 'string') state.publisherIds.push(parsed.id);
      }
    } catch {
      // 解析失败保留空列表，交给后续校验报错
    }
  }
  return state;
}

export function branchCandidates(state: RepoState): string[] {
  const out: string[] = [];
  if (state.defaultBranch && isValidBranchName(state.defaultBranch)) out.push(state.defaultBranch);
  for (const b of ['main', 'master']) if (!out.includes(b)) out.push(b);
  return out;
}

export interface EnsureOppRepoOptions {
  provider: GitProvider;
  ref: RepoRef;
  /** 本机身份：publisher.json 内容 + 签名器 */
  publisher: PublisherFile;
  key: LocalKey;
  /** 指定分支（缺省按 defaultBranch → main → master 依次尝试） */
  branch?: string;
  author?: { name: string; email: string };
  /** 是否附带根 README.md（默认不写，保持仓库干净） */
  writeReadme?: boolean;
  now?: string;
}

export interface EnsureOppRepoResult {
  commit: CommitResult;
  branch: string;
  state: RepoState;
}

/**
 * 空仓库初始化（docs 04 §5）：对任何 isEmpty === true 的仓库调用。
 * 四个已签名骨架文件在同一提交里一次写入；提交后自检。
 */
export async function ensureOppRepo(opts: EnsureOppRepoOptions): Promise<EnsureOppRepoResult> {
  const { provider, ref, publisher, key } = opts;
  const now = opts.now ?? new Date().toISOString().slice(0, 19) + 'Z';

  // 前置：确认此刻仍为空（防竞态）
  const before = await probeRepo(provider, ref);
  if (!before.isEmpty) {
    throw new OppError('GIT.NOT_EMPTY', '仓库已不是空仓库', before);
  }
  if (before.permissions.write === false) throw new OppError('GIT.FORBIDDEN_WRITE', '仓库可读但没有写权限');

  const candidates = opts.branch ? [opts.branch] : branchCandidates(before);
  const skeleton = emptySkeletonFiles(key, now);
  const files: { path: string; content: string }[] = [
    { path: OPP_PATHS.publisher, content: JSON.stringify(publisher, null, 2) + '\n' },
    { path: OPP_PATHS.papers, content: JSON.stringify(skeleton.papers, null, 2) + '\n' },
    { path: OPP_PATHS.reviews, content: JSON.stringify(skeleton.reviews, null, 2) + '\n' },
    { path: OPP_PATHS.claims, content: JSON.stringify(skeleton.claims, null, 2) + '\n' },
  ];
  if (opts.writeReadme) {
    files.push({
      path: 'README.md',
      content: `# ${publisher.display_name} · OPP\n\n本仓库按 OpenPaperProtocol 1.0.0 发布论文列表、评分与评论、作者认领。\n\n- \`.opp/publisher.json\` 发布人身份\n- \`.opp/papers.json\` 论文列表\n- \`.opp/reviews.json\` 评分与评论\n- \`.opp/claims.json\` 认领、异议、机构确认\n`,
    });
  }

  let lastErr: unknown = null;
  for (const branch of candidates) {
    if (!isValidBranchName(branch)) continue;
    try {
      const commit = await provider.commit(ref, {
        branch,
        baseSha: null,
        files,
        message: 'chore(opp): initialize OPP repository',
        author: opts.author,
      });
      const after = await probeRepo(provider, ref);
      const ok =
        !after.isEmpty &&
        after.hasOpp &&
        Object.values(after.oppFiles).every(Boolean) &&
        after.publisherIds.includes(publisher.id);
      if (!ok) throw new OppError('GIT.INIT_VERIFY_FAILED', '初始化后自检不通过', after);
      return { commit, branch, state: after };
    } catch (e) {
      lastErr = e;
      const err = e as OppError;
      if (err.code === 'GIT.CONFLICT') {
        // 分支已存在或并发：重新探测；若非空直接转入已有内容路径
        const re = await probeRepo(provider, ref);
        if (!re.isEmpty) throw new OppError('GIT.NOT_EMPTY', '仓库已不是空仓库', re);
        continue; // 换下一个候选分支
      }
      throw e;
    }
  }
  throw lastErr instanceof OppError ? lastErr : new OppError('GIT.INIT_VERIFY_FAILED', '初始化失败');
}
