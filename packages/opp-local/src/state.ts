import type { Entry, IdentityPin, OppKeyBackup, PublisherFile } from '@opp/core';

/** 四端本机档案（用户名 + 密码，见 docs 05 §6.6）：用户名只作档案名，不验证。 */
export interface LocalProfile {
  id: string;
  username: string;
  /** 唯一性与登录查找键（小写） */
  username_norm: string;
  display_name: string;
  locale: string;
  theme: string;
  created_at: string;
  /** 口令校验用：Argon2id + XChaCha20 加密的随机字节（能否解密判断密码对错） */
  sealed: OppKeyBackup;
}

export interface GitConnection {
  id: string;
  provider: string;
  host: string | null;
  username: string | null;
  token: string;
  created_at: string;
}

export interface OwnRepo {
  id: string;
  repo_url: string;
  provider: string;
  branch: string;
  last_commit_sha: string | null;
  created_at: string;
}

export interface SubscriptionRow {
  id: string;
  repo_url: string;
  scope: 'papers' | 'reviews' | 'both';
  weight: number;
  enabled: boolean;
  created_at: string;
  last_fetch_at: string | null;
  last_commit_sha: string | null;
  last_error: string | null;
  pinned_id: string | null;
  pinned_at: string | null;
}

export interface EntryRow {
  repo_url: string;
  entry_id: string;
  publisher_id: string;
  paper_id: string;
  d: string | null;
  g: string | null;
  f: string | null;
  anchor: string;
  flags: string[];
  status: string;
  sign_state: string;
  json: Entry;
  first_seen: string;
  last_seen: string;
  removed: boolean;
}

export interface ReviewRow {
  publisher_id: string;
  review_id: string;
  paper_id: string;
  rating: number | null;
  comment: string | null;
  created_at: string;
  supersedes: string | null;
  withdraws: string | null;
  repo_url: string;
  sign_state: string;
}

export interface ClaimRow {
  publisher_id: string;
  record_id: string;
  kind: string;
  paper_id: string | null;
  json: string;
  sign_state: string;
  repo_url: string;
  created_at: string;
}

export interface PublisherRow {
  repo_url: string;
  id: string;
  json: PublisherFile;
  flags: string[];
}

export interface MyRatingRow {
  paper_id: string;
  review_id: string | null;
  rating: number | null;
  comment: string | null;
  created_at: string;
  state: string;
}

export interface BlockRow {
  id: string;
  kind: string;
  key: string;
  label: string | null;
  created_at: string;
}

export interface RefState {
  head_sha: string | null;
  default_branch: string | null;
  updated_at: string;
}

/** 论文正文附件（PDF / Word 等），按 sha256 存，data 为 base64。 */
export interface AssetRow {
  sha256: string;
  media_type: string;
  size: number;
  data: string;
  fetched_at: string;
}

/** 一个本机账号的全部数据（对应网页后台的「每账号独立库」）。 */
export interface AccountState {
  git_connections: GitConnection[];
  own_repos: OwnRepo[];
  subscriptions: SubscriptionRow[];
  entries: EntryRow[];
  reviews: ReviewRow[];
  claims: ClaimRow[];
  publishers: PublisherRow[];
  pins: IdentityPin[];
  blocks: BlockRow[];
  settings: Record<string, unknown>;
  my_ratings: MyRatingRow[];
  refs: Record<string, RefState>;
  assets: AssetRow[];
}

export function emptyAccountState(): AccountState {
  return {
    git_connections: [],
    own_repos: [],
    subscriptions: [],
    entries: [],
    reviews: [],
    claims: [],
    publishers: [],
    pins: [],
    blocks: [],
    settings: {},
    my_ratings: [],
    refs: {},
    assets: [],
  };
}
