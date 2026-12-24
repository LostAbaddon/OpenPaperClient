import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { parseUsername, type ParsedUsername } from '@opp/core';

export type Db = Database.Database;

const MAIN_SCHEMA = `
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  username TEXT,                        -- 登录用户名（显示保留大小写）
  username_norm TEXT,                   -- 唯一性比较键（小写）；唯一索引见 migrateAccounts
  email TEXT UNIQUE,
  email_verified_at TEXT,
  password_hash TEXT,
  display_name TEXT NOT NULL,
  locale TEXT NOT NULL DEFAULT 'zh-CN',
  theme TEXT NOT NULL DEFAULT 'system',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE TABLE IF NOT EXISTS oauth_identities (
  provider TEXT NOT NULL,
  provider_uid TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  email TEXT,
  profile_json TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (provider, provider_uid)
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ip_hash TEXT,
  ua TEXT,
  revoked_at TEXT
);
CREATE TABLE IF NOT EXISTS email_tokens (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS rate_limits (key TEXT PRIMARY KEY, window_start INTEGER NOT NULL, count INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS idempotency (account_id TEXT NOT NULL, key TEXT NOT NULL, status INTEGER, body TEXT, created_at TEXT NOT NULL, PRIMARY KEY (account_id, key));
CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL);
`;

const ACCOUNT_SCHEMA = `
CREATE TABLE IF NOT EXISTS git_connections (
  id TEXT PRIMARY KEY, provider TEXT NOT NULL, host TEXT, username TEXT,
  token_ciphertext BLOB NOT NULL, token_nonce BLOB NOT NULL, scopes TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS own_repos (
  id TEXT PRIMARY KEY, repo_url TEXT NOT NULL UNIQUE, provider TEXT, branch TEXT,
  git_connection_id TEXT, last_commit_sha TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY, repo_url TEXT NOT NULL UNIQUE,
  scope TEXT NOT NULL CHECK (scope IN ('papers','reviews','both')),
  weight REAL NOT NULL DEFAULT 1 CHECK (weight >= 0 AND weight <= 2),
  enabled INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL,
  last_fetch_at TEXT, last_commit_sha TEXT, last_error TEXT,
  pinned_id TEXT, known_keys_json TEXT, pinned_at TEXT
);
CREATE TABLE IF NOT EXISTS entries (
  repo_url TEXT NOT NULL, entry_id TEXT NOT NULL, publisher_id TEXT,
  paper_id TEXT NOT NULL, issued_at TEXT, d TEXT, g TEXT, f TEXT, anchor TEXT NOT NULL,
  flags_json TEXT, status TEXT, sign_state TEXT NOT NULL DEFAULT 'signed', json TEXT NOT NULL, first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL, removed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (repo_url, entry_id)
);
CREATE TABLE IF NOT EXISTS refs_state (repo_url TEXT PRIMARY KEY, head_sha TEXT, default_branch TEXT, updated_at TEXT);
CREATE TABLE IF NOT EXISTS reviews (
  publisher_id TEXT NOT NULL, review_id TEXT NOT NULL, paper_id TEXT NOT NULL,
  rating INTEGER, comment TEXT, created_at TEXT NOT NULL, supersedes TEXT, withdraws TEXT,
  repo_url TEXT NOT NULL, sign_state TEXT NOT NULL, raw_json TEXT NOT NULL,
  PRIMARY KEY (publisher_id, review_id)
);
CREATE TABLE IF NOT EXISTS claims (
  publisher_id TEXT NOT NULL, record_id TEXT NOT NULL, kind TEXT NOT NULL, paper_id TEXT,
  json TEXT NOT NULL, sign_state TEXT NOT NULL, repo_url TEXT NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY (publisher_id, record_id)
);
CREATE TABLE IF NOT EXISTS publishers (
  repo_url TEXT PRIMARY KEY, id TEXT NOT NULL, json TEXT NOT NULL, flags_json TEXT, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS identity_pins (repo_url TEXT PRIMARY KEY, pinned_id TEXT, known_keys_json TEXT, pinned_at TEXT);
CREATE TABLE IF NOT EXISTS blocks (id TEXT PRIMARY KEY, kind TEXT NOT NULL, key TEXT NOT NULL, label TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS snapshots (repo_url TEXT NOT NULL, path TEXT NOT NULL, sha256 TEXT NOT NULL, captured_at TEXT NOT NULL,
                        PRIMARY KEY (repo_url, path));
CREATE TABLE IF NOT EXISTS time_events (id INTEGER PRIMARY KEY AUTOINCREMENT, entry_id TEXT, kind TEXT, detail_json TEXT, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS fetch_log (id INTEGER PRIMARY KEY AUTOINCREMENT, repo_url TEXT, started_at TEXT, finished_at TEXT,
                        ok INTEGER, commit_sha TEXT, error_code TEXT);
CREATE TABLE IF NOT EXISTS changelog (seq INTEGER PRIMARY KEY AUTOINCREMENT, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL,
                        op TEXT NOT NULL, payload_json TEXT, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS fetch_errors (repo_url TEXT NOT NULL, path TEXT NOT NULL, sha256 TEXT, content TEXT, error_code TEXT, captured_at TEXT, PRIMARY KEY (repo_url, path));
CREATE TABLE IF NOT EXISTS my_ratings (paper_id TEXT PRIMARY KEY, review_id TEXT, rating INTEGER, comment TEXT, created_at TEXT, state TEXT);
CREATE TABLE IF NOT EXISTS assets (sha256 TEXT PRIMARY KEY, media_type TEXT NOT NULL, size INTEGER NOT NULL, bytes BLOB NOT NULL, fetched_at TEXT NOT NULL);
`;

/** 老库升级：`accounts` 补 `username` / `username_norm` 两列，并用邮箱前缀给存量账号补用户名。 */
function migrateAccounts(db: Db): void {
  const cols = new Set((db.prepare('PRAGMA table_info(accounts)').all() as { name: string }[]).map((c) => c.name));
  if (!cols.has('username')) db.exec('ALTER TABLE accounts ADD COLUMN username TEXT');
  if (!cols.has('username_norm')) db.exec('ALTER TABLE accounts ADD COLUMN username_norm TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_username_norm ON accounts(username_norm)');
  const legacy = db.prepare('SELECT id, email FROM accounts WHERE username_norm IS NULL ORDER BY created_at, id').all() as { id: string; email: string | null }[];
  if (!legacy.length) return;
  const taken = new Set((db.prepare('SELECT username_norm FROM accounts WHERE username_norm IS NOT NULL').all() as { username_norm: string }[]).map((r) => r.username_norm));
  const update = db.prepare('UPDATE accounts SET username = ?, username_norm = ? WHERE id = ?');
  for (const row of legacy) {
    const base = legacyUsername(row.email);
    let candidate = base;
    for (let n = 2; taken.has(candidate.norm); n++) candidate = parseUsername([...base.username].slice(0, 28).join('') + '-' + n)!;
    taken.add(candidate.norm);
    update.run(candidate.username, candidate.norm, row.id);
  }
}

/** 由邮箱前缀推一个合法用户名：只留字母 / 数字 / `_` `-` `.`；推不出来时退回 `user`。 */
function legacyUsername(email: string | null): ParsedUsername {
  const local = (email ?? '').split('@')[0] ?? '';
  const cleaned = [...local.normalize('NFKC').replace(/[^\p{L}\p{N}_.-]+/gu, '').replace(/^[^\p{L}\p{N}]+/u, '')].slice(0, 32).join('');
  return parseUsername(cleaned) ?? { username: 'user', norm: 'user' };
}

export function openMainDb(file: string): Db {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(MAIN_SCHEMA);
  migrateAccounts(db);
  return db;
}

export function openAccountDb(file: string): Db {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.exec(ACCOUNT_SCHEMA);
  try {
    db.prepare('UPDATE settings SET value = value WHERE 1=1').run();
  } catch {
    /* ignore */
  }
  return db;
}

export class AccountDbPool {
  private open = new Map<string, Db>();
  constructor(private dir: string) {}
  file(accountId: string): string {
    return path.join(this.dir, `${accountId}.sqlite`);
  }
  get(accountId: string): Db {
    let db = this.open.get(accountId);
    if (!db) {
      if (!/^[A-Za-z0-9_-]{6,64}$/.test(accountId)) throw new Error('bad account id');
      db = openAccountDb(this.file(accountId));
      this.open.set(accountId, db);
    }
    return db;
  }
  close(accountId: string): void {
    const db = this.open.get(accountId);
    if (db) {
      db.close();
      this.open.delete(accountId);
    }
  }
  closeAll(): void {
    for (const db of this.open.values()) db.close();
    this.open.clear();
  }
  all(): Db[] {
    return [...this.open.values()];
  }
}
