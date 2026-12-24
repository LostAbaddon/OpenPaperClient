/** OpenPaperProtocol 1.0.0 的数据类型（与协议字段一一对应）。 */

export type Base64Url = string;
export type Rfc3339Utc = string;
export type KeyId = string;
export type PaperId = string;

export interface Sig {
  alg: 'Ed25519';
  key_id: KeyId;
  value: Base64Url;
}

export interface PublisherKey {
  key_id: KeyId;
  alg: 'Ed25519';
  public_key: Base64Url;
  valid_from: Rfc3339Utc;
  valid_until: Rfc3339Utc | null;
}

export interface Member {
  key_id: KeyId;
  name: string;
  role: 'publisher' | 'rater' | 'both';
  valid_from: Rfc3339Utc;
  valid_until: Rfc3339Utc | null;
  authorized_by: Sig;
}

export interface Rotation {
  old_key_id: KeyId;
  new_key_id: KeyId;
  at: Rfc3339Utc;
  sig_old: Sig;
  sig_new: Sig;
}

export interface RevokedKey {
  key_id: KeyId;
  revoked_at: Rfc3339Utc;
  reason: string;
}

export interface PublisherFile {
  schema: 'opp.publisher/1.0.0';
  id: KeyId;
  kind?: 'individual' | 'organization';
  display_name: string;
  contact?: { url?: string | null; email?: string | null };
  organization?: { ror: string | null; domains: string[]; verification_url?: string };
  issued_at: Rfc3339Utc;
  keys: PublisherKey[];
  members?: Member[];
  rotations?: Rotation[];
  revoked_keys: RevokedKey[];
  sig?: Sig;
}

export interface AuthorIdentity {
  host: string;
  username: string;
  url?: string;
}

export interface Author {
  name: string;
  family?: string;
  given?: string;
  orcid?: string;
  affiliation?: string;
  ror?: string;
  identities?: AuthorIdentity[];
}

export interface Version {
  stage: 'preprint' | 'published' | 'revised' | 'other';
  doi?: string;
  arxiv?: string;
  url?: string;
  venue?: string;
  published_at?: Rfc3339Utc;
}

export interface EntryIdentifiers {
  doi?: string | null;
  arxiv?: string | null;
  url?: string | null;
  pdf?: string | null;
}

export interface EntryPublication {
  volume?: string;
  issue?: string;
  pages?: string;
  publisher?: string;
  issn?: string;
}

/** 正文格式：Markdown / PDF / Word（.docx）/ LaTeX 源码 / Lean 源码。 */
export type EntryContentFormat = 'markdown' | 'pdf' | 'docx' | 'latex' | 'lean';

/**
 * 一份正文，就是仓库里的一个真实文件：`path` = `papers/<entry_id>/<文件名>`，五种格式一视同仁。
 * `size` + `sha256` 必填（签名覆盖 sha256，文件被换即对不上）。
 * `text` 是历史内联写法（仅旧条目读取兼容，新发布不再产生）。
 */
export interface EntryContent {
  format: EntryContentFormat;
  /** 仓库内正文文件路径：`papers/<entry_id>/<文件名>`（历史条目也可能是 `.opp/assets/<sha256 前 16 位>/<文件名>`） */
  path?: string;
  /** 文件字节数（有 path 时必填） */
  size?: number;
  /** 文件 sha256（64 位小写 hex；有 path 时必填） */
  sha256?: string;
  /** 原文件名（显示 / 下载用） */
  name?: string;
  /** 历史内联文本（仅旧条目有，新发布不产生） */
  text?: string;
}

export interface Entry {
  entry_id: string;
  paper_id: PaperId;
  title: string;
  authors: Author[];
  published_at: Rfc3339Utc;
  publisher_role: 'author' | 'representative' | 'third_party';
  status?: 'active' | 'retracted' | 'withdrawn';
  status_changed_at?: Rfc3339Utc;
  status_reason?: string;
  identifiers?: EntryIdentifiers;
  versions?: Version[];
  venue?: string | null;
  year?: number;
  publication?: EntryPublication;
  license?: string;
  categories: string[];
  abstract?: string;
  /** 论文正文（可多份、可多种格式）；与 abstract 分开 */
  contents?: EntryContent[];
  note?: string;
}

export interface PapersFile {
  schema: 'opp.papers/1.0.0';
  id: KeyId;
  issued_at: Rfc3339Utc;
  entries: Entry[];
  sig?: Sig;
}

export interface ReviewRecord {
  review_id: string;
  paper_id: PaperId;
  rating?: number;
  comment?: string;
  created_at: Rfc3339Utc;
  supersedes?: string;
  withdraws?: string;
}

export interface ReviewsFile {
  schema: 'opp.reviews/1.0.0';
  id: KeyId;
  issued_at: Rfc3339Utc;
  reviews: ReviewRecord[];
  sig?: Sig;
}

export interface Claimant {
  name?: string;
  orcid?: string;
  accounts?: AuthorIdentity[];
}

export interface Evidence {
  type: string;
  url?: string;
  domain?: string;
  record_id?: string;
}

export interface ClaimRecord {
  record_id: string;
  kind: 'claim' | 'revocation' | 'dispute' | 'affiliation';
  paper_id?: PaperId;
  entry_id?: string;
  claimant?: Claimant;
  author_position?: number;
  claim_id?: string;
  evidence?: Evidence[];
  subject?: 'unauthorized_publication' | 'wrong_metadata' | 'duplicate' | 'false_claim' | 'other';
  statement?: string;
  target_record_id?: string;
  person?: { orcid?: string; name?: string; accounts?: AuthorIdentity[] };
  note?: string;
  created_at: Rfc3339Utc;
}

export interface ClaimsFile {
  schema: 'opp.claims/1.0.0';
  id: KeyId;
  issued_at: Rfc3339Utc;
  records: ClaimRecord[];
  sig?: Sig;
}

export interface SubscriptionsFile {
  schema: 'opp.subscriptions/1.0.0';
  id: KeyId;
  issued_at: Rfc3339Utc;
  subscriptions: { repo_url: string; scope: 'papers' | 'reviews' | 'both'; weight?: number; note?: string }[];
  sig?: Sig;
}

export interface DeviceRequest {
  schema: 'opp.devicerequest/1.0.0';
  publisher_id: KeyId;
  old_key_id: KeyId;
  new_key_id: KeyId;
  public_key: Base64Url;
  device_name: string;
  at: Rfc3339Utc;
  sig_new: Sig;
}

export interface OppKeyBackup {
  schema: 'opp.keybackup/1.0.0';
  publisher_id: KeyId;
  repo_urls: string[];
  created_at: Rfc3339Utc;
  kdf: 'argon2id';
  kdf_params: { salt: Base64Url; m_kib: number; t: number; p: number };
  cipher: 'xchacha20poly1305';
  nonce: Base64Url;
  ciphertext: Base64Url;
}

export type SignState = 'signed' | 'unsigned' | 'invalid';

export interface VerifyResult {
  status: SignState;
  reasons: string[];
  keyId?: KeyId;
}

export interface ValidationError {
  path: string;
  code: string;
  message?: string;
}

export interface ValidationResult {
  ok: boolean;
  errors: ValidationError[];
}

export interface IdentityPin {
  repo_url: string;
  pinned_id: KeyId;
  known_keys: KeyId[];
  pinned_at: Rfc3339Utc;
}

export interface TofuResult {
  flags: string[];
  next_known_keys: KeyId[];
  identity_changed: boolean;
  pinned_id: KeyId;
}
