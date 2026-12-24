import type { RepoRef } from './url';

export interface RepoState {
  ref: RepoRef;
  defaultBranch: string | null;
  isEmpty: boolean;
  headSha: string | null;
  branches: string[];
  hasOpp: boolean;
  oppFiles: Record<string, boolean>;
  publisherIds: string[];
  permissions: { read: boolean; write: boolean | 'unknown' };
}

export interface CommitInput {
  branch: string;
  baseSha: string | null;
  files: { path: string; content: string | Uint8Array }[];
  message: string;
  author?: { name: string; email: string };
}

export interface CommitResult {
  sha: string;
  branch: string;
  filesChanged: string[];
}

export interface CommitInfo {
  sha: string;
  /** committer date，RFC3339 UTC */
  date: string;
  message: string;
  parent: string | null;
}

export interface GitProvider {
  parseUrl(url: string): RepoRef;
  probe?(ref: RepoRef): Promise<RepoState>;
  listRefs(ref: RepoRef): Promise<{ branches: string[]; defaultBranch: string | null; headSha: string | null }>;
  readFile(ref: RepoRef, refName: string, path: string): Promise<{ bytes: Uint8Array; blobSha: string } | null>;
  readTree(ref: RepoRef, refName: string, dir: string): Promise<string[]>;
  history(ref: RepoRef, refName: string, paths: string[]): Promise<CommitInfo[]>;
  commit(ref: RepoRef, input: CommitInput): Promise<CommitResult>;
  /** 判断 prevSha 是否本次 headSha 的祖先（检测历史改写）；不确定时返回 true */
  isAncestor?(ref: RepoRef, prevSha: string, headSha: string): Promise<boolean>;
}

export const OPP_PATHS = {
  publisher: '.opp/publisher.json',
  papers: '.opp/papers.json',
  reviews: '.opp/reviews.json',
  claims: '.opp/claims.json',
  subscriptions: '.opp/subscriptions.json',
  papersDir: '.opp/papers.d',
} as const;

/** 需要读取的协议文件列表（按订阅面）。 */
export function oppFilesForScope(scope: 'papers' | 'reviews' | 'both'): string[] {
  const common = [OPP_PATHS.publisher];
  if (scope === 'reviews') return [...common, OPP_PATHS.reviews];
  if (scope === 'papers') return [...common, OPP_PATHS.papers, OPP_PATHS.claims];
  return [...common, OPP_PATHS.papers, OPP_PATHS.reviews, OPP_PATHS.claims];
}
