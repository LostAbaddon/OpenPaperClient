import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import type Database from 'better-sqlite3';
import { createHmac } from 'node:crypto';
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import {
  ASSET_MAX_BYTES,
  checkTofu,
  deriveKeyId,
  fromBase64Url,
  isAssetPath,
  isPaperContentPath,
  nowUtc,
  OppError,
  parseUsername,
  toBase64Url,
  resolveEffectiveRating,
  validatePapersFile,
  validateReviewsFile,
  validateWeights,
  verifyFile,
  verifyPublisher,
  type IdentityPin,
  type PapersFile,
  type PublisherFile,
  type ReviewsFile,
  type SubscriptionsFile,
} from '@opp/core';
import { GitHubProvider, parseRepoUrl, probeRepo, type RepoState } from '@opp/git';
import type { ServerConfig } from './config';
import { AccountDbPool, openAccountDb, openMainDb, type Db } from './db';
import { decryptToken, encryptToken, hashPassword, normalizeEmail, randomToken, safeEqual, sha256Hex, tokenHash, validatePassword, verifyPassword } from './crypto';
import { assertRepoUrlAllowed } from './ssrf';
import { ingestRepo, providerFor, pushChange } from './ingest';

const COOKIE_SESSION = 'op_session';
const COOKIE_CSRF = 'op_csrf';
const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;

interface SessionInfo {
  accountId: string;
  sessionId: string;
  csrf: string;
}

export interface AppContext {
  cfg: ServerConfig;
  main: Db;
  pool: AccountDbPool;
  app: FastifyInstance;
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function slice(obj: unknown, keys: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of keys) out[k] = (obj as Record<string, unknown>)?.[k];
  return out;
}

export function buildApp(cfg: ServerConfig): { app: FastifyInstance; ctx: AppContext } {
  const app = Fastify({ logger: false, bodyLimit: 1024 * 1024 });
  const main = openMainDb(`${cfg.dataDir}/main.sqlite`);
  const pool = new AccountDbPool(`${cfg.dataDir}/accounts`);
  const ctx: AppContext = { cfg, main, pool, app };

  const now = () => nowUtc(cfg.now());
  const err = (reply: FastifyReply, status: number, code: string, message: string, details?: unknown) =>
    reply.status(status).send({ error: { code, message, details: details ?? {} } });

  const mailer =
    cfg.mailer ??
    ({
      async send(to: string, subject: string, text: string) {
        // 未配置 SMTP 时把邮件打到服务端日志（本地开发可用日志里的验证 / 重置链接）
        console.log('[mail] to=' + to + ' subject=' + subject + '\n' + text);
      },
    } as { send(to: string, subject: string, text: string): Promise<void> });

  // ---------- 会话 ----------
  function readSession(req: FastifyRequest): SessionInfo | null {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[COOKIE_SESSION];
    if (!token) return null;
    const row = main.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(tokenHash(token)) as
      | { id: string; account_id: string; expires_at: string; revoked_at: string | null }
      | undefined;
    if (!row || row.revoked_at) return null;
    const t = now();
    if (row.expires_at <= t) return null;
    main.prepare('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?').run(t, new Date(cfg.now().getTime() + SESSION_TTL_MS).toISOString().slice(0, 19) + 'Z', row.id);
    return { accountId: row.account_id, sessionId: row.id, csrf: cookies[COOKIE_CSRF] ?? '' };
  }

  function checkOrigin(req: FastifyRequest): boolean {
    const origin = req.headers.origin;
    if (!origin) return true;
    try {
      return new URL(origin).origin === new URL(cfg.publicOrigin).origin;
    } catch {
      return false;
    }
  }

  function issueSession(reply: FastifyReply, accountId: string, req: FastifyRequest): string {
    const token = randomToken(32);
    const csrf = randomToken(24);
    const t = cfg.now();
    const expires = new Date(t.getTime() + SESSION_TTL_MS).toISOString().slice(0, 19) + 'Z';
    const id = 's_' + randomToken(12);
    main
      .prepare('INSERT INTO sessions (id, account_id, token_hash, created_at, last_seen_at, expires_at, ip_hash, ua) VALUES (?,?,?,?,?,?,?,?)')
      .run(id, accountId, tokenHash(token), nowUtc(t), nowUtc(t), expires, sha256Hex(String(req.ip ?? '')), String(req.headers['user-agent'] ?? '').slice(0, 200));
    const secure = cfg.publicOrigin.startsWith('https://') ? '; Secure' : '';
    reply.header('set-cookie', [
      `${COOKIE_SESSION}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000${secure}`,
      `${COOKIE_CSRF}=${csrf}; SameSite=Lax; Path=/; Max-Age=2592000${secure}`,
    ]);
    return csrf;
  }

  function requireAuth(req: FastifyRequest, reply: FastifyReply): SessionInfo | null {
    const s = readSession(req);
    if (!s) {
      err(reply, 401, 'AUTH.UNAUTHORIZED', '未登录');
      return null;
    }
    const method = req.method.toUpperCase();
    if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
      if (!checkOrigin(req)) {
        err(reply, 403, 'AUTH.CSRF', '来源不被允许');
        return null;
      }
      const header = String(req.headers['x-csrf-token'] ?? '');
      if (!s.csrf || !header || !safeEqual(header, s.csrf)) {
        err(reply, 403, 'AUTH.CSRF', 'CSRF 校验失败');
        return null;
      }
    }
    return s;
  }

  function accountDb(accountId: string): Db {
    return pool.get(accountId);
  }

  // ---------- 限流 ----------
  function rateLimit(key: string, windowMs: number, max: number): boolean {
    const t = cfg.now().getTime();
    const row = main.prepare('SELECT * FROM rate_limits WHERE key = ?').get(key) as { window_start: number; count: number } | undefined;
    if (!row || t - row.window_start > windowMs) {
      main.prepare('INSERT INTO rate_limits (key, window_start, count) VALUES (?,?,1) ON CONFLICT(key) DO UPDATE SET window_start=excluded.window_start, count=1').run(key, t);
      return true;
    }
    if (row.count >= max) return false;
    main.prepare('UPDATE rate_limits SET count = count + 1 WHERE key = ?').run(key);
    return true;
  }

  function resetRateLimit(key: string): void {
    main.prepare('DELETE FROM rate_limits WHERE key = ?').run(key);
  }

  function accountView(accountId: string) {
    const a = main.prepare('SELECT id, username, email, email_verified_at, display_name, locale, theme, status, created_at FROM accounts WHERE id = ?').get(accountId) as Record<string, unknown>;
    const identities = main.prepare('SELECT provider, provider_uid, email, created_at FROM oauth_identities WHERE account_id = ?').all(accountId);
    return { account: a, identities };
  }

  // ============================================================
  // 认证
  // ============================================================

  app.post('/api/v1/auth/register', async (req, reply) => {
    if (!checkOrigin(req)) return err(reply, 403, 'AUTH.CSRF', '来源不被允许');
    if (!rateLimit('ip:' + String(req.ip ?? ''), 60_000, cfg.ipRateLimitPerMinute ?? 10)) return err(reply, 429, 'AUTH.RATE_LIMITED', '尝试过于频繁，稍后再试');
    const body = (req.body ?? {}) as { username?: string; password?: string };
    const parsed = parseUsername(body.username);
    if (!parsed) return err(reply, 400, 'AUTH.BAD_USERNAME', '用户名需 2–32 个字符，以字母或数字开头，可用字母、数字、下划线、短横线、点');
    if (!validatePassword(body.password)) return err(reply, 400, 'AUTH.WEAK_PASSWORD', '密码需 8–128 个字符');
    const existing = main.prepare('SELECT id FROM accounts WHERE username_norm = ?').get(parsed.norm) as { id: string } | undefined;
    if (existing) return err(reply, 409, 'AUTH.USERNAME_TAKEN', '该用户名已被占用');
    const id = 'a_' + randomToken(12).replace(/[^A-Za-z0-9]/g, 'x');
    main
      .prepare('INSERT INTO accounts (id, username, username_norm, password_hash, display_name, created_at) VALUES (?,?,?,?,?,?)')
      .run(id, parsed.username, parsed.norm, hashPassword(body.password as string, cfg.argon2), parsed.username, now());
    const csrf = issueSession(reply, id, req);
    return reply.status(201).send({ ...accountView(id), csrf });
  });

  app.post('/api/v1/auth/verify', async (req, reply) => {
    const body = (req.body ?? {}) as { token?: string };
    if (!body.token) return err(reply, 400, 'AUTH.BAD_TOKEN', '缺少令牌');
    const row = main.prepare('SELECT * FROM email_tokens WHERE token_hash = ?').get(tokenHash(body.token)) as
      | { id: string; account_id: string; kind: string; email: string; expires_at: string; used_at: string | null }
      | undefined;
    if (!row || row.kind !== 'verify_email' || row.used_at || row.expires_at < now()) return err(reply, 400, 'AUTH.BAD_TOKEN', '令牌无效或已过期');
    main.prepare('UPDATE email_tokens SET used_at = ? WHERE id = ?').run(now(), row.id);
    main.prepare('UPDATE accounts SET email_verified_at = ? WHERE id = ?').run(now(), row.account_id);
    const csrf = issueSession(reply, row.account_id, req);
    return { ...accountView(row.account_id), csrf };
  });

  app.post('/api/v1/auth/resend-verification', async (req, reply) => {
    const body = (req.body ?? {}) as { email?: string };
    const email = normalizeEmail(body.email);
    if (email) {
      const acc = main.prepare('SELECT id, email_verified_at FROM accounts WHERE email = ?').get(email) as { id: string; email_verified_at: string | null } | undefined;
      if (acc && !acc.email_verified_at) {
        const token = randomToken(32);
        main
          .prepare('INSERT INTO email_tokens (id, account_id, kind, token_hash, email, expires_at, created_at) VALUES (?,?,?,?,?,?,?)')
          .run('t_' + randomToken(8), acc.id, 'verify_email', tokenHash(token), email, new Date(cfg.now().getTime() + 30 * 60_000).toISOString().slice(0, 19) + 'Z', now());
        await mailer.send(email, '验证你的 OpenPaper 邮箱', `打开链接完成验证（30 分钟内有效）：${cfg.publicOrigin}/verify?token=${token}`);
      }
    }
    return reply.status(202).send({ ok: true });
  });

  app.post('/api/v1/auth/login', async (req, reply) => {
    if (!checkOrigin(req)) return err(reply, 403, 'AUTH.CSRF', '来源不被允许');
    if (!rateLimit('ip:' + String(req.ip ?? ''), 60_000, cfg.ipRateLimitPerMinute ?? 10)) return err(reply, 429, 'AUTH.RATE_LIMITED', '尝试过于频繁，稍后再试');
    const body = (req.body ?? {}) as { username?: string; password?: string };
    const raw = typeof body.username === 'string' ? body.username.trim().normalize('NFKC') : '';
    if (!raw || typeof body.password !== 'string') return err(reply, 400, 'AUTH.BAD_INPUT', '请输入用户名与密码');
    const norm = raw.toLowerCase();
    const lockKey = 'login:' + norm;
    const lockRow = main.prepare('SELECT * FROM rate_limits WHERE key = ?').get(lockKey) as { window_start: number; count: number } | undefined;
    if (lockRow && lockRow.count >= 5 && cfg.now().getTime() - lockRow.window_start < 15 * 60_000) {
      return err(reply, 429, 'AUTH.LOCKED', '失败次数过多，15 分钟后再试');
    }
    const acc = main.prepare('SELECT * FROM accounts WHERE username_norm = ?').get(norm) as
      | { id: string; password_hash: string | null; status: string }
      | undefined;
    const ok = acc && acc.password_hash ? verifyPassword(body.password, acc.password_hash) : false;
    if (!acc || !ok) {
      rateLimit(lockKey, 15 * 60_000, 5);
      return err(reply, 401, 'AUTH.BAD_CREDENTIALS', '用户名或密码不正确');
    }
    if (acc.status !== 'active') return err(reply, 403, 'AUTH.SUSPENDED', '账号不可用');
    resetRateLimit(lockKey);
    const csrf = issueSession(reply, acc.id, req);
    return { ...accountView(acc.id), csrf };
  });

  app.post('/api/v1/auth/logout', async (req, reply) => {
    const s = readSession(req);
    if (s) {
      if (!checkOrigin(req) || String(req.headers['x-csrf-token'] ?? '') !== s.csrf) return err(reply, 403, 'AUTH.CSRF', 'CSRF 校验失败');
      main.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ?').run(now(), s.sessionId);
    }
    reply.header('set-cookie', [`${COOKIE_SESSION}=; HttpOnly; Path=/; Max-Age=0`, `${COOKIE_CSRF}=; Path=/; Max-Age=0`]);
    return reply.status(204).send();
  });

  app.get('/api/v1/auth/session', async (req, reply) => {
    const s = readSession(req);
    if (!s) return err(reply, 401, 'AUTH.UNAUTHORIZED', '未登录');
    return { ...accountView(s.accountId), csrf: s.csrf };
  });

  app.post('/api/v1/auth/password/forgot', async (req, reply) => {
    const body = (req.body ?? {}) as { email?: string };
    const email = normalizeEmail(body.email);
    if (email) {
      const acc = main.prepare('SELECT id FROM accounts WHERE email = ?').get(email) as { id: string } | undefined;
      if (acc) {
        const token = randomToken(32);
        main
          .prepare('INSERT INTO email_tokens (id, account_id, kind, token_hash, email, expires_at, created_at) VALUES (?,?,?,?,?,?,?)')
          .run('t_' + randomToken(8), acc.id, 'reset_password', tokenHash(token), email, new Date(cfg.now().getTime() + 30 * 60_000).toISOString().slice(0, 19) + 'Z', now());
        await mailer.send(email, '重置你的 OpenPaper 密码', `打开链接重置密码（30 分钟内有效）：${cfg.publicOrigin}/reset?token=${token}`);
      }
    }
    return reply.status(202).send({ ok: true });
  });

  app.post('/api/v1/auth/password/reset', async (req, reply) => {
    const body = (req.body ?? {}) as { token?: string; password?: string };
    if (!body.token || !validatePassword(body.password)) return err(reply, 400, 'AUTH.BAD_INPUT', '令牌或密码不合要求');
    const row = main.prepare('SELECT * FROM email_tokens WHERE token_hash = ?').get(tokenHash(body.token)) as
      | { id: string; account_id: string; kind: string; used_at: string | null; expires_at: string }
      | undefined;
    if (!row || row.kind !== 'reset_password' || row.used_at || row.expires_at < now()) return err(reply, 400, 'AUTH.BAD_TOKEN', '令牌无效或已过期');
    main.prepare('UPDATE email_tokens SET used_at = ? WHERE id = ?').run(now(), row.id);
    main.prepare('UPDATE accounts SET password_hash = ? WHERE id = ?').run(hashPassword(body.password as string, cfg.argon2), row.account_id);
    main.prepare('UPDATE sessions SET revoked_at = ? WHERE account_id = ? AND revoked_at IS NULL').run(now(), row.account_id);
    const csrf = issueSession(reply, row.account_id, req);
    return { ...accountView(row.account_id), csrf };
  });

  app.post('/api/v1/auth/password/change', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    const body = (req.body ?? {}) as { current?: string; password?: string };
    const acc = main.prepare('SELECT password_hash FROM accounts WHERE id = ?').get(s.accountId) as { password_hash: string | null };
    if (!acc?.password_hash || !verifyPassword(String(body.current ?? ''), acc.password_hash)) {
      return err(reply, 400, 'AUTH.BAD_CREDENTIALS', '当前密码不正确');
    }
    if (!validatePassword(body.password)) return err(reply, 400, 'AUTH.WEAK_PASSWORD', '密码需 8–128 个字符');
    main.prepare('UPDATE accounts SET password_hash = ? WHERE id = ?').run(hashPassword(body.password as string, cfg.argon2), s.accountId);
    main.prepare('UPDATE sessions SET revoked_at = ? WHERE account_id = ? AND id != ? AND revoked_at IS NULL').run(now(), s.accountId, s.sessionId);
    return { ok: true };
  });

  app.get('/api/v1/auth/sessions', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    const rows = main.prepare('SELECT id, created_at, last_seen_at, expires_at, ua, revoked_at FROM sessions WHERE account_id = ? ORDER BY last_seen_at DESC').all(s.accountId) as Record<string, unknown>[];
    return { sessions: rows.map((r) => ({ ...r, current: r.id === s.sessionId })) };
  });

  app.delete('/api/v1/auth/sessions/:id', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    const { id } = req.params as { id: string };
    const r = main.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ? AND account_id = ? AND revoked_at IS NULL').run(now(), id, s.accountId);
    if (r.changes === 0) return err(reply, 404, 'NOT_FOUND', '会话不存在');
    return reply.status(204).send();
  });

  app.post('/api/v1/auth/oauth/google', async (req, reply) => {
    if (!cfg.verifyGoogleIdToken) return err(reply, 501, 'AUTH.OAUTH_NOT_CONFIGURED', 'Google 登录未配置');
    const body = (req.body ?? {}) as { idToken?: string };
    const info = body.idToken ? await cfg.verifyGoogleIdToken(body.idToken) : null;
    if (!info) return err(reply, 401, 'AUTH.BAD_TOKEN', 'Google 令牌无效');
    const ident = main.prepare("SELECT account_id FROM oauth_identities WHERE provider = 'google' AND provider_uid = ?").get(info.sub) as { account_id: string } | undefined;
    let accountId = ident?.account_id;
    if (!accountId) {
      accountId = 'a_' + randomToken(12).replace(/[^A-Za-z0-9]/g, 'x');
      main.prepare('INSERT INTO accounts (id, email, email_verified_at, password_hash, display_name, created_at) VALUES (?,?,?,NULL,?,?)').run(
        accountId,
        info.email_verified && info.email ? info.email.toLowerCase() : null,
        info.email_verified ? now() : null,
        info.name ?? 'Google 用户',
        now(),
      );
      main.prepare("INSERT INTO oauth_identities (provider, provider_uid, account_id, email, profile_json, created_at) VALUES ('google',?,?,?,?,?)").run(info.sub, accountId, info.email ?? null, JSON.stringify(info), now());
    }
    const csrf = issueSession(reply, accountId, req);
    return { ...accountView(accountId), csrf };
  });

  app.get('/api/v1/auth/oauth/wechat/start', async (_req, reply) => {
    if (!cfg.wechatAppId || !cfg.wechatRedirectUri) return err(reply, 501, 'AUTH.OAUTH_NOT_CONFIGURED', '微信登录未配置');
    const state = randomToken(12);
    const url = `https://open.weixin.qq.com/connect/qrconnect?appid=${encodeURIComponent(cfg.wechatAppId)}&redirect_uri=${encodeURIComponent(cfg.wechatRedirectUri)}&response_type=code&scope=snsapi_login&state=${state}#wechat_redirect`;
    return reply.redirect(url);
  });

  app.get('/api/v1/auth/oauth/wechat/callback', async (_req, reply) => {
    if (!cfg.wechatAppId || !cfg.wechatAppSecret) return err(reply, 501, 'AUTH.OAUTH_NOT_CONFIGURED', '微信登录未配置');
    return err(reply, 501, 'AUTH.OAUTH_NOT_CONFIGURED', '微信登录需要真实开放平台凭据');
  });

  // ============================================================
  // 账号
  // ============================================================

  app.get('/api/v1/me', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    return accountView(s.accountId);
  });

  app.patch('/api/v1/me', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    const body = (req.body ?? {}) as { display_name?: string; locale?: string; theme?: string };
    const cur = main.prepare('SELECT display_name, locale, theme FROM accounts WHERE id = ?').get(s.accountId) as { display_name: string; locale: string; theme: string };
    const dn = typeof body.display_name === 'string' && body.display_name.trim() ? body.display_name.trim().slice(0, 80) : cur.display_name;
    const locale = body.locale === 'en' || body.locale === 'zh-CN' ? body.locale : cur.locale;
    const theme = body.theme === 'light' || body.theme === 'dark' || body.theme === 'system' ? body.theme : cur.theme;
    main.prepare('UPDATE accounts SET display_name = ?, locale = ?, theme = ? WHERE id = ?').run(dn, locale, theme, s.accountId);
    return accountView(s.accountId);
  });

  app.post('/api/v1/me/email', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    const body = (req.body ?? {}) as { email?: string; password?: string };
    const email = normalizeEmail(body.email);
    if (!email) return err(reply, 400, 'AUTH.BAD_EMAIL', '邮箱格式不对');
    if (!validatePassword(body.password)) return err(reply, 400, 'AUTH.WEAK_PASSWORD', '密码需 8–128 个字符');
    const other = main.prepare('SELECT id FROM accounts WHERE email = ? AND id != ?').get(email, s.accountId) as { id: string } | undefined;
    if (other) return err(reply, 409, 'AUTH.EMAIL_TAKEN', '该邮箱已属于另一个账号');
    main.prepare('UPDATE accounts SET email = ?, email_verified_at = NULL, password_hash = ? WHERE id = ?').run(email, hashPassword(body.password as string, cfg.argon2), s.accountId);
    const token = randomToken(32);
    main
      .prepare('INSERT INTO email_tokens (id, account_id, kind, token_hash, email, expires_at, created_at) VALUES (?,?,?,?,?,?,?)')
      .run('t_' + randomToken(8), s.accountId, 'verify_email', tokenHash(token), email, new Date(cfg.now().getTime() + 30 * 60_000).toISOString().slice(0, 19) + 'Z', now());
    await mailer.send(email, '验证你的 OpenPaper 邮箱', `打开链接完成验证（30 分钟内有效）：${cfg.publicOrigin}/verify?token=${token}`);
    return reply.status(202).send({ ok: true });
  });

  app.get('/api/v1/me/export', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    const view = accountView(s.accountId);
    const db = accountDb(s.accountId);
    const subs = db.prepare('SELECT * FROM subscriptions').all();
    const blocksRows = db.prepare('SELECT * FROM blocks').all();
    const settings = db.prepare('SELECT * FROM settings').all();
    const myRatings = db.prepare('SELECT * FROM my_ratings').all();
    return { exported_at: now(), ...view, subscriptions: subs, blocks: blocksRows, settings, my_ratings: myRatings };
  });

  app.delete('/api/v1/me', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    main.prepare('UPDATE sessions SET revoked_at = ? WHERE account_id = ?').run(now(), s.accountId);
    main.prepare('DELETE FROM oauth_identities WHERE account_id = ?').run(s.accountId);
    main.prepare('DELETE FROM email_tokens WHERE account_id = ?').run(s.accountId);
    main.prepare('DELETE FROM accounts WHERE id = ?').run(s.accountId);
    pool.close(s.accountId);
    const file = pool.file(s.accountId);
    for (const f of [file, file + '-wal', file + '-shm']) if (existsSync(f)) rmSync(f, { force: true });
    reply.header('set-cookie', [`${COOKIE_SESSION}=; HttpOnly; Path=/; Max-Age=0`, `${COOKIE_CSRF}=; Path=/; Max-Age=0`]);
    return reply.status(204).send();
  });

  // ============================================================
  // Git 接入
  // ============================================================

  const TOKEN_UNREADABLE_MSG = '已保存的令牌无法解密（服务端加密密钥已更换），请到「我的 → 我的仓库」重新填写令牌';

  function gitTokenState(accountId: string, host?: string): { token?: string; stale: boolean } {
    const db = accountDb(accountId);
    const rows = db.prepare('SELECT * FROM git_connections ORDER BY created_at DESC, rowid DESC').all() as { host?: string; token_ciphertext: Buffer; token_nonce: Buffer }[];
    const pick = rows.find((r) => !host || !r.host || r.host === host) ?? rows[0];
    if (!pick) return { stale: false };
    try {
      return { token: decryptToken(Buffer.from(pick.token_ciphertext), Buffer.from(pick.token_nonce), cfg.tokenEncKey), stale: false };
    } catch {
      // 密文在、却解不开：服务端换过 tokenEncKey，旧密文作废。必须显式报错，不能当成「没有令牌」静默发匿名请求（那会变成 401 令牌已过期）
      return { stale: true };
    }
  }

  function gitToken(accountId: string, host?: string): string | undefined {
    return gitTokenState(accountId, host).token;
  }

  function providerForAccount(accountId: string, repoUrl?: string): GitHubProvider {
    let host: string | undefined;
    try {
      host = repoUrl ? parseRepoUrl(repoUrl).host : undefined;
    } catch {
      host = undefined;
    }
    const st = gitTokenState(accountId, host);
    if (st.stale) throw new OppError('GIT.TOKEN_UNREADABLE', TOKEN_UNREADABLE_MSG);
    return providerFor(cfg, st.token);
  }

  app.get('/api/v1/git/connections', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    const rows = accountDb(s.accountId)
      .prepare('SELECT id, provider, host, username, scopes, created_at, token_ciphertext, token_nonce FROM git_connections')
      .all() as { token_ciphertext: Buffer; token_nonce: Buffer; [k: string]: unknown }[];
    const connections = rows.map(({ token_ciphertext, token_nonce, ...rest }) => {
      let usable = false;
      try {
        decryptToken(Buffer.from(token_ciphertext), Buffer.from(token_nonce), cfg.tokenEncKey);
        usable = true;
      } catch {
        usable = false;
      }
      return { ...rest, usable };
    });
    return { connections };
  });

  app.post('/api/v1/git/connections', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    const body = (req.body ?? {}) as { provider?: string; token?: string; host?: string; username?: string };
    if (!body.provider || !body.token) return err(reply, 400, 'GIT.BAD_INPUT', '缺少 provider 或 token');
    const { ciphertext, nonce } = encryptToken(body.token, cfg.tokenEncKey);
    const id = 'g_' + randomToken(8);
    accountDb(s.accountId)
      .prepare('INSERT INTO git_connections (id, provider, host, username, token_ciphertext, token_nonce, scopes, created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(id, body.provider, body.host ?? null, body.username ?? null, ciphertext, nonce, null, now());
    return reply.status(201).send({ id, provider: body.provider, host: body.host ?? null, username: body.username ?? null });
  });

  app.delete('/api/v1/git/connections/:id', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    const r = accountDb(s.accountId).prepare('DELETE FROM git_connections WHERE id = ?').run((req.params as { id: string }).id);
    if (r.changes === 0) return err(reply, 404, 'NOT_FOUND', '连接不存在');
    return reply.status(204).send();
  });

  app.post('/api/v1/git/probe', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    const body = (req.body ?? {}) as { repo_url?: string };
    try {
      if (!body.repo_url) throw new OppError('GIT.URL_INVALID', '缺少 repo_url');
      await assertRepoUrlAllowed(body.repo_url, cfg);
      const provider = providerForAccount(s.accountId, body.repo_url);
      const state: RepoState = await probeRepo(provider, parseRepoUrl(body.repo_url));
      return { ...state, ref: undefined };
    } catch (e) {
      const oe = e as OppError;
      return err(reply, 400, oe.code ?? 'GIT.PROBE_FAILED', oe.message);
    }
  });

  app.post('/api/v1/git/create-repo', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    const body = (req.body ?? {}) as { name?: string; private?: boolean };
    if (!body.name || !/^[A-Za-z0-9._-]+$/.test(body.name)) return err(reply, 400, 'GIT.BAD_INPUT', '仓库名不合法');
    const st = gitTokenState(s.accountId);
    if (st.stale) return err(reply, 400, 'GIT.TOKEN_UNREADABLE', TOKEN_UNREADABLE_MSG);
    const token = st.token;
    if (!token) return err(reply, 400, 'GIT.NO_CONNECTION', '先连接 Git 账号');
    const base = 'https://api.github.com';
    try {
      const res = await fetch(`${base}/user/repos`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/vnd.github+json' },
        body: JSON.stringify({ name: body.name, private: !!body.private, auto_init: false }),
      });
      if (!res.ok) return err(reply, 502, 'GIT.API_ERROR', 'GitHub 建库失败');
      const data = (await res.json()) as { full_name?: string; html_url?: string; default_branch?: string };
      return reply.status(201).send({ repo_url: `https://github.com/${data.full_name}.git`, web_url: data.html_url, default_branch: data.default_branch ?? 'main' });
    } catch (e) {
      return err(reply, 502, 'GIT.NETWORK', (e as Error).message);
    }
  });

  app.get('/api/v1/git/head', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    const q = req.query as { repo_url?: string };
    if (!q.repo_url) return err(reply, 400, 'GIT.BAD_INPUT', '缺少 repo_url');
    try {
      await assertRepoUrlAllowed(q.repo_url, cfg);
      const provider = providerForAccount(s.accountId, q.repo_url);
      const refs = await provider.listRefs(parseRepoUrl(q.repo_url));
      return { head_sha: refs.headSha, branch: refs.defaultBranch };
    } catch (e) {
      const oe = e as OppError;
      return err(reply, 400, oe.code ?? 'GIT.FAILED', oe.message);
    }
  });

  app.get('/api/v1/git/file', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    const q = req.query as { repo_url?: string; path?: string };
    if (!q.repo_url || !q.path) return err(reply, 400, 'GIT.BAD_INPUT', '缺少 repo_url 或 path');
    try {
      await assertRepoUrlAllowed(q.repo_url, cfg);
      const provider = providerForAccount(s.accountId, q.repo_url);
      const ref = parseRepoUrl(q.repo_url);
      const refs = await provider.listRefs(ref);
      const f = await provider.readFile(ref, refs.defaultBranch ?? refs.headSha ?? 'HEAD', q.path);
      if (!f) return err(reply, 404, 'GIT.NOT_FOUND', '文件不存在');
      return { content: new TextDecoder().decode(f.bytes), blob_sha: f.blobSha };
    } catch (e) {
      const oe = e as OppError;
      return err(reply, 400, oe.code ?? 'GIT.FAILED', oe.message);
    }
  });

  const ALLOWED_COMMIT_PATH = /^\.opp\/(publisher|papers|reviews|claims|subscriptions)\.json$|^\.opp\/papers\.d\/[A-Za-z0-9._-]+\.json$|^\.opp\/assets\/[a-f0-9]{16}\/[A-Za-z0-9][A-Za-z0-9._-]*$/;

  app.post('/api/v1/git/commit', { bodyLimit: 48 * 1024 * 1024 }, async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    const body = (req.body ?? {}) as {
      repo_url?: string;
      branch?: string;
      base_sha?: string | null;
      files?: { path: string; content: string; encoding?: 'base64' }[];
      message?: string;
    };
    try {
      if (!body.repo_url || !Array.isArray(body.files) || !body.files.length || !body.message) throw new OppError('GIT.BAD_INPUT', '缺少参数');
      await assertRepoUrlAllowed(body.repo_url, cfg);
      for (const f of body.files) {
        if (!ALLOWED_COMMIT_PATH.test(f.path) && !isPaperContentPath(f.path)) throw new OppError('GIT.PATH_NOT_ALLOWED', '不允许提交该路径: ' + f.path);
      }
      // 非 JSON 文件（正文 papers/<entry_id>/<文件名>、旧附件 .opp/assets/...）：不计 JSON 签名，但要校验大小与 sha256
      const assetBytes = new Map<string, Uint8Array>();
      for (const f of body.files) {
        if (isAssetPath(f.path)) {
          if (f.encoding !== 'base64' || typeof f.content !== 'string') throw new OppError('GIT.BAD_INPUT', '附件必须以 base64 提交: ' + f.path);
          const buf = Buffer.from(f.content, 'base64');
          if (buf.length === 0 || buf.length > ASSET_MAX_BYTES) throw new OppError('GIT.BAD_INPUT', '附件大小超出限制: ' + f.path);
          const expect = /^\.opp\/assets\/([a-f0-9]{16})\//.exec(f.path)![1];
          if (sha256Hex(buf).slice(0, 16) !== expect) throw new OppError('GIT.BAD_INPUT', '附件 sha256 与路径不符: ' + f.path);
          assetBytes.set(f.path, new Uint8Array(buf));
        } else if (isPaperContentPath(f.path)) {
          if (typeof f.content !== 'string' || f.content.length === 0) throw new OppError('GIT.BAD_INPUT', '正文文件内容为空: ' + f.path);
          const buf = f.encoding === 'base64' ? Buffer.from(f.content, 'base64') : Buffer.from(f.content, 'utf8');
          if (buf.length === 0 || buf.length > ASSET_MAX_BYTES) throw new OppError('GIT.BAD_INPUT', '正文文件大小超出限制: ' + f.path);
          assetBytes.set(f.path, new Uint8Array(buf));
        }
      }
      // 正文文件必须与同一次提交里 papers.json 的 contents[] 声明一致（path + sha256）
      const papersInFiles = body.files.find((f) => f.path === '.opp/papers.json');
      const paperFiles = body.files.filter((f) => isPaperContentPath(f.path));
      if (paperFiles.length && !papersInFiles) throw new OppError('GIT.BAD_INPUT', '提交正文文件时须同时提交 papers.json');
      if (papersInFiles && paperFiles.length) {
        const declared = new Map<string, string>();
        try {
          const parsed = JSON.parse(papersInFiles.content) as { entries?: { contents?: { path?: string; sha256?: string }[] }[] };
          for (const e of parsed.entries ?? []) for (const c of e.contents ?? []) if (c.path && c.sha256) declared.set(c.path, c.sha256);
        } catch {
          /* papers.json 损坏时由下面的签名校验报错 */
        }
        for (const f of paperFiles) {
          const want = declared.get(f.path);
          if (!want) throw new OppError('GIT.BAD_INPUT', '正文文件未在 papers.json 的 contents 中声明: ' + f.path);
          if (sha256Hex(Buffer.from(assetBytes.get(f.path)!)) !== want) throw new OppError('GIT.BAD_INPUT', '正文文件 sha256 与 contents 记录不符: ' + f.path);
        }
      }
      const provider = providerForAccount(s.accountId, body.repo_url);
      const ref = parseRepoUrl(body.repo_url);
      const refs = await provider.listRefs(ref);
      const branch = body.branch ?? refs.defaultBranch ?? 'main';
      const headSha = refs.branches.includes(branch) ? refs.headSha : null;
      // base_sha 落后 → 409
      if (body.base_sha && headSha && body.base_sha !== headSha) {
        return reply.status(409).send({ error: { code: 'GIT.CONFLICT', message: '远端已变化', details: { head_sha: headSha } } });
      }
      if (!body.base_sha && headSha) {
        return reply.status(409).send({ error: { code: 'GIT.CONFLICT', message: '仓库非空，需要 base_sha', details: { head_sha: headSha } } });
      }

      // 取当前 publisher.json（首提交在 files 里）
      let publisher: PublisherFile | null = null;
      const pubInFiles = body.files.find((f) => f.path === '.opp/publisher.json');
      if (pubInFiles) {
        publisher = JSON.parse(pubInFiles.content) as PublisherFile;
      } else {
        const cur = await provider.readFile(ref, branch, '.opp/publisher.json');
        if (cur) publisher = JSON.parse(new TextDecoder().decode(cur.bytes)) as PublisherFile;
      }
      if (!publisher) return err(reply, 422, 'OPP.VERIFY_FAILED', '缺少 publisher.json');
      const pubCheck = verifyPublisher(publisher);
      if (pubCheck.status !== 'signed') return err(reply, 422, 'OPP.VERIFY_FAILED', 'publisher.json 校验失败: ' + pubCheck.reasons.join(','));
      for (const f of body.files) {
        if (f.path === '.opp/publisher.json' || isAssetPath(f.path) || isPaperContentPath(f.path)) continue;
        const parsed = JSON.parse(f.content) as { id?: string; sig?: unknown; schema?: string };
        const v = verifyFile(parsed as never, publisher);
        if (v.status !== 'signed') return err(reply, 422, 'OPP.VERIFY_FAILED', `${f.path} 签名无效: ${v.reasons.join(',') || v.status}`);
        if (parsed.id !== publisher.id) return err(reply, 422, 'OPP.VERIFY_FAILED', `${f.path} 的 id 与 publisher.id 不一致`);
      }
      // 空仓库首提交必须带四个骨架文件
      if (!body.base_sha) {
        const need = ['.opp/publisher.json', '.opp/papers.json', '.opp/reviews.json', '.opp/claims.json'];
        const have = new Set(body.files.map((f) => f.path));
        if (!need.every((p) => have.has(p))) return err(reply, 422, 'OPP.VERIFY_FAILED', '首次提交需包含 .opp/ 四个骨架文件');
      }
      const commit = await provider.commit(ref, {
        branch,
        baseSha: body.base_sha ?? null,
        files: body.files.map((f) => ({ path: f.path, content: assetBytes.get(f.path) ?? f.content })),
        message: body.message,
        author: { name: publisher.display_name || 'OpenPaper', email: 'openpaper@users.noreply.github.com' },
      });
      const db = accountDb(s.accountId);
      const existing = db.prepare('SELECT id FROM own_repos WHERE repo_url = ?').get(body.repo_url) as { id: string } | undefined;
      if (!existing) {
        db.prepare('INSERT INTO own_repos (id, repo_url, provider, branch, git_connection_id, last_commit_sha, created_at) VALUES (?,?,?,?,?,?,?)').run(
          'r_' + randomToken(8),
          body.repo_url,
          'github',
          branch,
          null,
          commit.sha,
          now(),
        );
      } else {
        db.prepare('UPDATE own_repos SET last_commit_sha = ?, branch = ? WHERE repo_url = ?').run(commit.sha, branch, body.repo_url);
      }
      pushChange(db, 'repo', body.repo_url, 'commit', { commit_sha: commit.sha }, now());
      // 自己仓库提交的 reviews.json：写入 reviews 表，并更新 my_ratings（docs 06 §3.2 末段）
      const revFile = body.files.find((f) => f.path === '.opp/reviews.json');
      if (revFile) {
        try {
          const parsed = JSON.parse(revFile.content) as ReviewsFile;
          const val = validateReviewsFile(parsed);
          db.prepare('DELETE FROM reviews WHERE repo_url = ?').run(body.repo_url);
          for (const r of val.validReviews) {
            db.prepare(
              `INSERT OR REPLACE INTO reviews (publisher_id, review_id, paper_id, rating, comment, created_at, supersedes, withdraws, repo_url, sign_state, raw_json)
               VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
            ).run(parsed.id, r.review_id, r.paper_id, r.rating ?? null, r.comment ?? null, r.created_at, r.supersedes ?? null, r.withdraws ?? null, body.repo_url, 'signed', JSON.stringify(r));
          }
          const papersTouched = [...new Set(val.validReviews.map((r) => r.paper_id))];
          for (const pid of papersTouched) {
            const recs = val.validReviews.filter((r) => r.paper_id === pid).map((r) => ({
              reviewerId: parsed.id,
              review_id: r.review_id,
              paper_id: r.paper_id,
              rating: r.rating,
              comment: r.comment,
              created_at: r.created_at,
              supersedes: r.supersedes,
              withdraws: r.withdraws,
            }));
            const eff = resolveEffectiveRating(recs, [pid]);
            db.prepare(
              `INSERT INTO my_ratings (paper_id, review_id, rating, comment, created_at, state) VALUES (?,?,?,?,?,?)
               ON CONFLICT(paper_id) DO UPDATE SET review_id=excluded.review_id, rating=excluded.rating, comment=excluded.comment, created_at=excluded.created_at, state=excluded.state`,
            ).run(pid, eff.rating?.review_id ?? null, eff.rating?.value ?? null, eff.comment?.text ?? null, eff.rating?.created_at ?? eff.comment?.created_at ?? now(), 'committed');
          }
          pushChange(db, 'reviews', body.repo_url, 'replace', { repo_url: body.repo_url }, now());
        } catch {
          /* 已通过签名校验，这里失败不阻断提交结果 */
        }
      }
      // 发布即抓取：提交成功后立刻重新抓取该仓库（正文文件按 sha256 入 assets，条目与正文随即可见）
      try {
        const sub = db.prepare('SELECT scope FROM subscriptions WHERE repo_url = ?').get(body.repo_url) as { scope?: string } | undefined;
        await ingestRepo({ cfg, db, repoUrl: body.repo_url, token: gitToken(s.accountId, ref.host), scope: (sub?.scope as never) ?? 'papers', now: now() });
      } catch {
        /* 抓取失败不影响提交结果，后续刷新可补上 */
      }
      return { commit_sha: commit.sha, branch: commit.branch };
    } catch (e) {
      const oe = e as OppError;
      const status = oe.code === 'GIT.CONFLICT' ? 409 : oe.code === 'GIT.BAD_INPUT' ? 400 : 422;
      return err(reply, status, oe.code ?? 'GIT.COMMIT_FAILED', oe.message);
    }
  });

  // ============================================================
  // 订阅
  // ============================================================

  function subView(r: Record<string, unknown>) {
    return {
      id: r.id,
      repo_url: r.repo_url,
      scope: r.scope,
      weight: r.weight,
      enabled: !!r.enabled,
      created_at: r.created_at,
      last_fetch_at: r.last_fetch_at,
      last_commit_sha: r.last_commit_sha,
      last_error: r.last_error,
      pinned_id: r.pinned_id,
      pinned_at: r.pinned_at,
    };
  }

  // 论文正文附件（PDF / Word 等）：按 sha256 取回，base64 返回（本机引擎同形）
  app.get('/api/v1/assets/:sha256', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    const { sha256 } = req.params as { sha256: string };
    if (!/^[a-f0-9]{64}$/.test(sha256)) return err(reply, 400, 'ASSET.BAD_ID', '附件编号不合法');
    const db = accountDb(s.accountId);
    const row = db.prepare('SELECT sha256, media_type, size, bytes FROM assets WHERE sha256 = ?').get(sha256) as
      | { sha256: string; media_type: string; size: number; bytes: Buffer }
      | undefined;
    if (!row) return err(reply, 404, 'ASSET.NOT_FOUND', '附件不存在');
    reply.header('Cache-Control', 'private, max-age=31536000, immutable');
    return { sha256: row.sha256, media_type: row.media_type, size: row.size, data: row.bytes.toString('base64') };
  });

  app.get('/api/v1/subscriptions', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    const rows = accountDb(s.accountId).prepare('SELECT * FROM subscriptions ORDER BY created_at').all() as Record<string, unknown>[];
    return { subscriptions: rows.map(subView) };
  });

  app.post('/api/v1/subscriptions', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    const body = (req.body ?? {}) as { repo_url?: string; scope?: string; weight?: number };
    const scope = body.scope ?? 'both';
    if (!['papers', 'reviews', 'both'].includes(scope)) return err(reply, 400, 'SUB.BAD_SCOPE', 'scope 只能是 papers / reviews / both');
    const weight = typeof body.weight === 'number' ? body.weight : 1;
    if (weight < 0 || weight > 2) return err(reply, 400, 'SUB.BAD_WEIGHT', '权重范围 0–2');
    try {
      if (!body.repo_url) throw new OppError('GIT.URL_INVALID', '缺少 repo_url');
      await assertRepoUrlAllowed(body.repo_url, cfg);
      const ref = parseRepoUrl(body.repo_url);
      const db = accountDb(s.accountId);
      const existing = db.prepare('SELECT id FROM subscriptions WHERE repo_url = ?').get(body.repo_url) as { id: string } | undefined;
      let id = existing?.id;
      if (!id) {
        id = 'sub_' + randomToken(8);
        db.prepare('INSERT INTO subscriptions (id, repo_url, scope, weight, enabled, created_at) VALUES (?,?,?,?,1,?)').run(id, body.repo_url, scope, weight, now());
      }
      const result = await ingestRepo({ cfg, db, repoUrl: body.repo_url, token: gitToken(s.accountId, ref.host), scope: scope as never, now: now() });
      pushChange(db, 'subscription', id, 'upsert', { repo_url: body.repo_url }, now());
      const row = db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(id) as Record<string, unknown>;
      return reply.status(201).send({ subscription: subView(row), ingest: result });
    } catch (e) {
      const oe = e as OppError;
      return err(reply, 400, oe.code ?? 'SUB.FAILED', oe.message);
    }
  });

  app.patch('/api/v1/subscriptions/:id', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    const db = accountDb(s.accountId);
    const { id } = req.params as { id: string };
    const row = db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!row) return err(reply, 404, 'NOT_FOUND', '订阅不存在');
    const body = (req.body ?? {}) as { scope?: string; weight?: number; enabled?: boolean };
    const scope = body.scope && ['papers', 'reviews', 'both'].includes(body.scope) ? body.scope : row.scope;
    const weight = typeof body.weight === 'number' ? Math.max(0, Math.min(2, body.weight)) : row.weight;
    const enabled = typeof body.enabled === 'boolean' ? (body.enabled ? 1 : 0) : row.enabled;
    db.prepare('UPDATE subscriptions SET scope = ?, weight = ?, enabled = ? WHERE id = ?').run(scope, weight, enabled, id);
    pushChange(db, 'subscription', id, 'upsert', { repo_url: row.repo_url }, now());
    return { subscription: subView(db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(id) as Record<string, unknown>) };
  });

  app.delete('/api/v1/subscriptions/:id', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    const db = accountDb(s.accountId);
    const { id } = req.params as { id: string };
    const row = db.prepare('SELECT repo_url FROM subscriptions WHERE id = ?').get(id) as { repo_url: string } | undefined;
    if (!row) return err(reply, 404, 'NOT_FOUND', '订阅不存在');
    db.prepare('DELETE FROM subscriptions WHERE id = ?').run(id);
    pushChange(db, 'subscription', id, 'remove', { repo_url: row.repo_url }, now());
    return reply.status(204).send();
  });

  app.post('/api/v1/subscriptions/refresh', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    const db = accountDb(s.accountId);
    const rows = db.prepare('SELECT * FROM subscriptions WHERE enabled = 1').all() as Record<string, unknown>[];
    const results: unknown[] = [];
    for (const r of rows) {
      let host: string | undefined;
      try {
        host = parseRepoUrl(r.repo_url as string).host;
      } catch {
        host = undefined;
      }
      const res = await ingestRepo({ cfg, db, repoUrl: r.repo_url as string, token: gitToken(s.accountId, host), scope: r.scope as never, now: now() });
      results.push({ id: r.id, ...res });
    }
    return { results };
  });

  app.post('/api/v1/subscriptions/:id/refresh', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    const db = accountDb(s.accountId);
    const { id } = req.params as { id: string };
    const row = db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!row) return err(reply, 404, 'NOT_FOUND', '订阅不存在');
    let host: string | undefined;
    try {
      host = parseRepoUrl(row.repo_url as string).host;
    } catch {
      host = undefined;
    }
    const res = await ingestRepo({ cfg, db, repoUrl: row.repo_url as string, token: gitToken(s.accountId, host), scope: row.scope as never, now: now() });
    return { id, ...res };
  });

  async function readSubscriptionList(accountId: string, repoUrl: string) {
    await assertRepoUrlAllowed(repoUrl, cfg);
    const provider = providerForAccount(accountId, repoUrl);
    const ref = parseRepoUrl(repoUrl);
    const refs = await provider.listRefs(ref);
    const f = await provider.readFile(ref, refs.defaultBranch ?? refs.headSha ?? 'HEAD', '.opp/subscriptions.json');
    if (!f) return { items: [], signed: false };
    const parsed = JSON.parse(new TextDecoder().decode(f.bytes)) as SubscriptionsFile;
    const pubRaw = await provider.readFile(ref, refs.defaultBranch ?? refs.headSha ?? 'HEAD', '.opp/publisher.json');
    let signed = false;
    if (pubRaw) {
      const pub = JSON.parse(new TextDecoder().decode(pubRaw.bytes)) as PublisherFile;
      signed = verifyFile(parsed as never, pub).status === 'signed';
    }
    return {
      signed,
      publisher_id: parsed.id,
      items: (parsed.subscriptions ?? [])
        .filter((s) => s && typeof s.repo_url === 'string')
        .map((s) => ({ repo_url: s.repo_url, scope: s.scope, weight: s.weight ?? 1, note: s.note })),
    };
  }

  app.post('/api/v1/subscriptions/import/preview', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    const body = (req.body ?? {}) as { repo_url?: string };
    try {
      if (!body.repo_url) throw new OppError('GIT.URL_INVALID', '缺少 repo_url');
      return await readSubscriptionList(s.accountId, body.repo_url);
    } catch (e) {
      const oe = e as OppError;
      return err(reply, 400, oe.code ?? 'SUB.FAILED', oe.message);
    }
  });

  app.post('/api/v1/subscriptions/import/apply', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    const body = (req.body ?? {}) as { repo_url?: string; items?: { repo_url: string; scope?: string; weight?: number }[] };
    const db = accountDb(s.accountId);
    const added: string[] = [];
    for (const it of body.items ?? []) {
      try {
        await assertRepoUrlAllowed(it.repo_url, cfg);
      } catch {
        continue;
      }
      const exists = db.prepare('SELECT id FROM subscriptions WHERE repo_url = ?').get(it.repo_url);
      if (exists) continue;
      const id = 'sub_' + randomToken(8);
      const scope = it.scope && ['papers', 'reviews', 'both'].includes(it.scope) ? it.scope : 'both';
      const weight = typeof it.weight === 'number' ? Math.max(0, Math.min(2, it.weight)) : 1;
      db.prepare('INSERT INTO subscriptions (id, repo_url, scope, weight, enabled, created_at) VALUES (?,?,?,?,1,?)').run(id, it.repo_url, scope, weight, now());
      added.push(it.repo_url);
      pushChange(db, 'subscription', id, 'upsert', { repo_url: it.repo_url }, now());
    }
    return { added };
  });

  // ============================================================
  // 数据与同步
  // ============================================================

  function snapshotOf(accountId: string) {
    const db = accountDb(accountId);
    const entries = (db.prepare('SELECT * FROM entries').all() as Record<string, unknown>[]).map((r) => ({
      repo_url: r.repo_url,
      entry_id: r.entry_id,
      publisher_id: r.publisher_id,
      paper_id: r.paper_id,
      d: r.d,
      g: r.g,
      f: r.f,
      anchor: r.anchor,
      flags: JSON.parse((r.flags_json as string) ?? '[]'),
      status: r.status,
      sign_state: r.sign_state,
      removed: !!r.removed,
      json: JSON.parse(r.json as string),
    }));
    const reviews = (db.prepare('SELECT * FROM reviews').all() as Record<string, unknown>[]).map((r) => ({
      publisher_id: r.publisher_id,
      review_id: r.review_id,
      paper_id: r.paper_id,
      rating: r.rating,
      comment: r.comment,
      created_at: r.created_at,
      supersedes: r.supersedes,
      withdraws: r.withdraws,
      repo_url: r.repo_url,
      sign_state: r.sign_state,
    }));
    const claims = (db.prepare('SELECT * FROM claims').all() as Record<string, unknown>[]).map((r) => ({
      publisher_id: r.publisher_id,
      record_id: r.record_id,
      kind: r.kind,
      paper_id: r.paper_id,
      json: r.json,
      sign_state: r.sign_state,
      repo_url: r.repo_url,
      created_at: r.created_at,
    }));
    const publishers = (db.prepare('SELECT * FROM publishers').all() as Record<string, unknown>[]).map((r) => ({
      repo_url: r.repo_url,
      id: r.id,
      json: JSON.parse(r.json as string),
      flags: JSON.parse((r.flags_json as string) ?? '[]'),
    }));
    const subscriptions = (db.prepare('SELECT * FROM subscriptions ORDER BY created_at').all() as Record<string, unknown>[]).map(subView);
    const blocks = db.prepare('SELECT * FROM blocks').all();
    const settings: Record<string, unknown> = {};
    for (const r of db.prepare('SELECT * FROM settings').all() as { key: string; value: string }[]) {
      try {
        settings[r.key] = JSON.parse(r.value);
      } catch {
        settings[r.key] = r.value;
      }
    }
    const myRatings = db.prepare('SELECT * FROM my_ratings').all();
    const cursorRow = db.prepare('SELECT COALESCE(MAX(seq), 0) AS c FROM changelog').get() as { c: number };
    return { cursor: cursorRow.c, entries, reviews, claims, publishers, subscriptions, blocks, settings, my_ratings: myRatings, generated_at: now() };
  }

  app.get('/api/v1/snapshot', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    const snap = snapshotOf(s.accountId);
    reply.header('Cache-Control', 'no-store');
    return snap;
  });

  app.get('/api/v1/sync', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    const q = req.query as { since?: string };
    const since = Number(q.since ?? 0);
    const db = accountDb(s.accountId);
    const maxRow = db.prepare('SELECT COALESCE(MAX(seq), 0) AS c, COALESCE(MIN(seq), 0) AS m FROM changelog').get() as { c: number; m: number };
    if (!Number.isFinite(since) || since < 0) return err(reply, 400, 'SYNC.BAD_CURSOR', 'since 不合法');
    const full = since > maxRow.c;
    const changes = db.prepare('SELECT seq, entity_type, entity_id, op, payload_json, at FROM changelog WHERE seq > ? ORDER BY seq').all(since) as Record<string, unknown>[];
    reply.header('Cache-Control', 'no-store');
    return {
      cursor: maxRow.c,
      full_reload: full,
      changes: changes.map((c) => ({
        seq: c.seq,
        entity_type: c.entity_type,
        entity_id: c.entity_id,
        op: c.op,
        payload: c.payload_json ? JSON.parse(c.payload_json as string) : null,
        at: c.at,
      })),
    };
  });

  app.get('/api/v1/papers/:paperId', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    const db = accountDb(s.accountId);
    const { paperId } = req.params as { paperId: string };
    const rows = db.prepare('SELECT * FROM entries WHERE paper_id = ?').all(paperId) as Record<string, unknown>[];
    if (!rows.length) return err(reply, 404, 'NOT_FOUND', '论文不存在');
    const reviews = db.prepare('SELECT * FROM reviews WHERE paper_id = ?').all(paperId);
    const claims = db.prepare("SELECT * FROM claims WHERE paper_id = ? OR json LIKE ?").all(paperId, `%"paper_id":"${paperId}"%`);
    return { paper_id: paperId, entries: rows.map((r) => ({ ...r, flags: JSON.parse((r.flags_json as string) ?? '[]'), json: JSON.parse(r.json as string) })), reviews, claims };
  });

  app.get('/api/v1/authors/:authorKey', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    const db = accountDb(s.accountId);
    const key = decodeURIComponent((req.params as { authorKey: string }).authorKey);
    const claimRows = db.prepare("SELECT * FROM claims WHERE kind = 'claim'").all() as Record<string, unknown>[];
    const matched: Record<string, unknown>[] = [];
    for (const c of claimRows) {
      const rec = JSON.parse(c.json as string);
      const claimant = rec.claimant ?? {};
      const keys: string[] = [];
      if (claimant.orcid) keys.push(claimant.orcid);
      for (const a of claimant.accounts ?? []) keys.push(`${a.host}:${a.username}`);
      if (keys.includes(key)) matched.push(c);
    }
    const paperIds = [...new Set(matched.map((c) => c.paper_id as string).filter(Boolean))];
    const entries = paperIds.length ? (db.prepare(`SELECT * FROM entries WHERE paper_id IN (${paperIds.map(() => '?').join(',')})`).all(...paperIds) as Record<string, unknown>[]) : [];
    return { author_key: key, claims: matched, entries: entries.map((r) => ({ ...r, json: JSON.parse(r.json as string), flags: JSON.parse((r.flags_json as string) ?? '[]') })) };
  });

  app.get('/api/v1/reviews', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    const q = req.query as { paper_id?: string };
    const db = accountDb(s.accountId);
    const rows = q.paper_id ? db.prepare('SELECT * FROM reviews WHERE paper_id = ?').all(q.paper_id) : db.prepare('SELECT * FROM reviews').all();
    return { reviews: rows };
  });

  const sseClients = new Set<{ accountId: string; reply: FastifyReply; timer: NodeJS.Timeout }>();
  app.get('/api/v1/events', async (req, reply) => {
    const s = readSession(req);
    if (!s) return err(reply, 401, 'AUTH.UNAUTHORIZED', '未登录');
    reply.raw.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    const db = accountDb(s.accountId);
    const cursor = (db.prepare('SELECT COALESCE(MAX(seq), 0) AS c FROM changelog').get() as { c: number }).c;
    reply.raw.write(`event: change\ndata: ${JSON.stringify({ cursor })}\n\n`);
    const timer = setInterval(() => reply.raw.write(': ping\n\n'), 25000);
    const client = { accountId: s.accountId, reply, timer };
    sseClients.add(client);
    req.raw.on('close', () => {
      clearInterval(timer);
      sseClients.delete(client);
    });
  });

  app.get('/api/v1/settings', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    const db = accountDb(s.accountId);
    const out: Record<string, unknown> = { weights: { alpha: 0.6, beta: 0.25, gamma: 0.15 }, half_life_days: 90, m: 2, sort: 'standard', locale: 'zh-CN', theme: 'system' };
    for (const r of db.prepare('SELECT * FROM settings').all() as { key: string; value: string }[]) {
      try {
        out[r.key] = JSON.parse(r.value);
      } catch {
        out[r.key] = r.value;
      }
    }
    return out;
  });

  app.patch('/api/v1/settings', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const db = accountDb(s.accountId);
    if (body.weights) {
      const w = body.weights as { alpha: number; beta: number; gamma: number };
      if (!validateWeights(w)) return err(reply, 422, 'SETTINGS.INVALID_WEIGHTS', '权重必须满足 α ≥ β+γ 且和为 1');
    }
    for (const [k, v] of Object.entries(body)) {
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, JSON.stringify(v));
    }
    pushChange(db, 'settings', 'settings', 'upsert', {}, now());
    return { ok: true };
  });

  app.get('/api/v1/blocks', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    return { blocks: accountDb(s.accountId).prepare('SELECT * FROM blocks ORDER BY created_at').all() };
  });

  app.post('/api/v1/blocks', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    const body = (req.body ?? {}) as { kind?: string; key?: string; label?: string };
    if (!body.kind || !['publisher', 'repo', 'author', 'rater', 'paper'].includes(body.kind) || !body.key) return err(reply, 400, 'BLOCK.BAD_INPUT', '缺少 kind 或 key');
    const db = accountDb(s.accountId);
    const id = 'b_' + randomToken(8);
    db.prepare('INSERT INTO blocks (id, kind, key, label, created_at) VALUES (?,?,?,?,?)').run(id, body.kind, body.key, body.label ?? null, now());
    pushChange(db, 'blocks', id, 'upsert', { kind: body.kind, key: body.key }, now());
    return reply.status(201).send({ id, kind: body.kind, key: body.key, label: body.label ?? null });
  });

  app.delete('/api/v1/blocks/:id', async (req, reply) => {
    const s = requireAuth(req, reply);
    if (!s) return;
    const db = accountDb(s.accountId);
    const r = db.prepare('DELETE FROM blocks WHERE id = ?').run((req.params as { id: string }).id);
    if (r.changes === 0) return err(reply, 404, 'NOT_FOUND', '不存在');
    pushChange(db, 'blocks', (req.params as { id: string }).id, 'remove', {}, now());
    return reply.status(204).send();
  });

  // ============================================================
  // Webhook 与健康检查
  // ============================================================

  app.post('/api/v1/hooks/github/:hookId', async (req, reply) => {
    const { hookId } = req.params as { hookId: string };
    const parts = hookId.split('.');
    if (parts.length !== 3) return err(reply, 404, 'NOT_FOUND', 'hook 不存在');
    const [accountId, subId, sig] = parts;
    const expect = createHmac('sha256', cfg.tokenEncKey).update(`${accountId}.${subId}`).digest('base64url').slice(0, 16);
    if (!safeEqual(sig, expect)) return err(reply, 404, 'NOT_FOUND', 'hook 不存在');
    const db = pool.get(accountId);
    const row = db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(subId) as Record<string, unknown> | undefined;
    if (!row) return err(reply, 404, 'NOT_FOUND', '订阅不存在');
    let host: string | undefined;
    try {
      host = parseRepoUrl(row.repo_url as string).host;
    } catch {
      host = undefined;
    }
    await ingestRepo({ cfg, db, repoUrl: row.repo_url as string, token: gitToken(accountId, host), scope: row.scope as never, now: now() });
    return { ok: true };
  });

  app.get('/api/v1/healthz', async () => ({ ok: true }));

  // ============================================================
  // 网页 SPA 静态托管（存在构建产物时）
  // ============================================================
  if (cfg.webDist && existsSync(cfg.webDist)) {
    const dist = cfg.webDist;
    const mime: Record<string, string> = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.mjs': 'text/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.webmanifest': 'application/manifest+json',
      '.svg': 'image/svg+xml',
      '.png': 'image/png',
      '.ico': 'image/x-icon',
      '.woff2': 'font/woff2',
    };
    const sendFile = (reply: FastifyReply, rel: string) => {
      const full = `${dist}/${rel}`;
      if (!existsSync(full) || !statSync(full).isFile()) return reply.status(404).send('not found');
      const ext = rel.slice(rel.lastIndexOf('.'));
      reply.header('Content-Type', mime[ext] ?? 'application/octet-stream');
      // assets 带内容哈希、vendor/mathjax 带版本目录：都可长期缓存；升级 MathJax 换版本目录即换 URL
      if (rel.startsWith('assets/') || rel.startsWith('vendor/mathjax/')) reply.header('Cache-Control', 'public, max-age=31536000, immutable');
      else reply.header('Cache-Control', 'no-cache');
      return reply.send(readFileSync(full));
    };
    app.get('/', async (_req, reply) => sendFile(reply, 'index.html'));
    app.get('/assets/*', async (req, reply) => sendFile(reply, (req.params as { '*': string })['*'] ? 'assets/' + (req.params as { '*': string })['*'] : 'index.html'));
    app.get('/vendor/*', async (req, reply) => sendFile(reply, (req.params as { '*': string })['*'] ? 'vendor/' + (req.params as { '*': string })['*'] : 'index.html'));
    app.get('/sw.js', async (_req, reply) => sendFile(reply, 'sw.js'));
    app.get('/manifest.webmanifest', async (_req, reply) => sendFile(reply, 'manifest.webmanifest'));
    // 站点图标（favicon / apple-touch-icon / manifest 图标）都在 dist 根目录，逐个别名直出
    for (const asset of ['icon.svg', 'favicon-32.png', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'favicon.ico']) {
      app.get('/' + asset, async (_req, reply) => sendFile(reply, asset));
    }
    app.setNotFoundHandler((req, reply) => {
      // SPA 深链回退：论文页路径里带点（arxiv:2401.01234、doi:10.1000/xyz），不能按「有扩展名就是静态文件」一刀切
      const urlPath = req.url.split('?')[0];
      const staticFile = /^\/(assets\/|vendor\/|sw\.js$|manifest\.webmanifest$|icon\.svg$|icon-(192|512)\.png$|favicon-32\.png$|apple-touch-icon\.png$|favicon\.ico$|robots\.txt$)/.test(urlPath);
      if (req.method === 'GET' && !urlPath.startsWith('/api/') && !staticFile) return sendFile(reply, 'index.html');
      return reply.status(404).send({ error: { code: 'NOT_FOUND', message: '不存在' } });
    });
  }

  app.addHook('onClose', async () => {
    for (const c of sseClients) clearInterval(c.timer);
    sseClients.clear();
    pool.closeAll();
    main.close();
  });

  return { app, ctx };
}

export { COOKIE_CSRF, COOKIE_SESSION };
