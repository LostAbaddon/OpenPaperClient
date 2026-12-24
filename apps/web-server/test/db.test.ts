import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openMainDb } from '../src/db';

const LEGACY_ACCOUNTS = `CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE,
  email_verified_at TEXT,
  password_hash TEXT,
  display_name TEXT NOT NULL,
  locale TEXT NOT NULL DEFAULT 'zh-CN',
  theme TEXT NOT NULL DEFAULT 'system',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  deleted_at TEXT
)`;

describe('main.sqlite 迁移：存量账号补用户名', () => {
  it('老库没有 username 列 → 补列并按邮箱前缀回填（重名加序号、推不出退回 user、无邮箱也可用）', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'opp-db-test-'));
    const file = path.join(dir, 'main.sqlite');
    try {
      const legacy = new Database(file);
      legacy.exec(LEGACY_ACCOUNTS);
      const ins = legacy.prepare('INSERT INTO accounts (id, email, email_verified_at, password_hash, display_name, created_at) VALUES (?,?,?,?,?,?)');
      ins.run('a_1', 'lostabaddon@gmail.com', null, 'x', 'lostabaddon', '2026-12-24T07:45:00Z');
      ins.run('a_2', 'Alice@Example.org', null, 'x', 'Alice', '2026-12-24T08:00:00Z');
      ins.run('a_3', 'alice@example.net', null, 'x', 'alice', '2026-12-24T08:01:00Z');
      ins.run('a_4', '+++@example.org', null, 'x', 'plus', '2026-12-24T08:02:00Z');
      ins.run('a_5', null, null, null, 'wechat-user', '2026-12-24T08:03:00Z');
      legacy.close();

      const db = openMainDb(file);
      const cols = (db.prepare('PRAGMA table_info(accounts)').all() as { name: string }[]).map((c) => c.name);
      expect(cols).toContain('username');
      expect(cols).toContain('username_norm');
      const rows = db.prepare('SELECT id, username, username_norm FROM accounts ORDER BY id').all();
      expect(rows).toEqual([
        { id: 'a_1', username: 'lostabaddon', username_norm: 'lostabaddon' },
        { id: 'a_2', username: 'Alice', username_norm: 'alice' },
        { id: 'a_3', username: 'alice-2', username_norm: 'alice-2' },
        { id: 'a_4', username: 'user', username_norm: 'user' },
        { id: 'a_5', username: 'user-2', username_norm: 'user-2' },
      ]);
      db.close();

      // 再次打开是幂等的：不重复回填、不改已有用户名
      const again = openMainDb(file);
      expect(again.prepare('SELECT id, username FROM accounts ORDER BY id').all()).toEqual(
        rows.map((r) => ({ id: (r as { id: string }).id, username: (r as { username: string }).username })),
      );
      // 唯一索引生效：同 username_norm 插不进去
      const dup = again.prepare('INSERT INTO accounts (id, username, username_norm, display_name, created_at) VALUES (?,?,?,?,?)');
      expect(() => dup.run('a_6', 'ALICE', 'alice', 'dup', '2026-12-24T09:00:00Z')).toThrow();
      again.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
