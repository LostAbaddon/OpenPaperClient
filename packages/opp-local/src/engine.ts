import {
  ASSET_MAX_BYTES,
  isAssetPath,
  isPaperContentPath,
  OppError,
  nowUtc,
  parseUsername,
  resolveEffectiveRating,
  sha256Hex,
  ulid,
  validateReviewsFile,
  validateWeights,
  verifyFile,
  verifyPublisher,
  type PublisherFile,
  type ReviewRecord,
  type ReviewsFile,
} from '@opp/core';
import { GitHubProvider, type FetchLike } from '@opp/git/github';
import { parseRepoUrl } from '@opp/git/url';
import { probeRepo } from '@opp/git/probe';
import { generateLocalKey, openKeyBackup, sealKeyBackup } from '@opp/identity';
import { localIngest } from './ingest';
import { buildSnapshot } from './snapshot';
import { emptyAccountState, type AccountState, type LocalProfile, type SubscriptionRow } from './state';
import type { LocalStore } from './store';

export class LocalHttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export interface LocalEngineOptions {
  store: LocalStore;
  fetchImpl?: FetchLike;
  now?: () => string;
  /** 本机档案口令校验的 KDF 参数（默认 Argon2id 64 MiB / t=3 / p=1；测试可调小） */
  kdf?: { m_kib: number; t: number; p: number };
}

const DEFAULT_KDF = { m_kib: 65536, t: 3, p: 1 };
const ALLOWED_COMMIT_PATH = /^\.opp\/(publisher|papers|reviews|claims|subscriptions)\.json$|^\.opp\/papers\.d\/[A-Za-z0-9._-]+\.json$|^\.opp\/assets\/[a-f0-9]{16}\/[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function validPassword(p: unknown): p is string {
  return typeof p === 'string' && p.length >= 8 && p.length <= 128;
}

function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  globalThis.crypto.getRandomValues(out);
  return out;
}

function base64ToBytes(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * 四端本机引擎：不依赖网页后台，把 SPA 用到的 /api/v1/* 语义在本地实现
 * （本地档案、Git 直连、本机抓取、快照、屏蔽、设置）。
 */
export class LocalEngine {
  private store: LocalStore;
  private fetchImpl?: FetchLike;
  private now: () => string;
  private kdf: { m_kib: number; t: number; p: number };

  constructor(opts: LocalEngineOptions) {
    this.store = opts.store;
    this.fetchImpl = opts.fetchImpl;
    this.now = opts.now ?? (() => nowUtc());
    this.kdf = opts.kdf ?? DEFAULT_KDF;
  }

  // ---------- 存储辅助 ----------

  private async accountState(accountId?: string): Promise<AccountState> {
    const id = accountId ?? (await this.activeProfile()).id;
    const stored = await this.store.get<AccountState>('acct:' + id);
    // 老档案可能缺后加的字段（如 assets）：按空档案补默认值
    return stored ? { ...emptyAccountState(), ...stored } : emptyAccountState();
  }

  private async saveAccount(state: AccountState): Promise<void> {
    const id = (await this.store.get<string>('session'))!;
    await this.store.set('acct:' + id, state);
  }

  private async activeProfile(): Promise<LocalProfile> {
    const id = await this.store.get<string>('session');
    if (!id) throw new LocalHttpError(401, 'AUTH.UNAUTHORIZED', '未登录');
    const p = await this.store.get<LocalProfile>('profile:' + id);
    if (!p) throw new LocalHttpError(401, 'AUTH.UNAUTHORIZED', '未登录');
    return p;
  }

  private accountView(p: LocalProfile) {
    return {
      account: {
        id: p.id,
        username: p.username,
        email: null,
        email_verified_at: null,
        display_name: p.display_name,
        locale: p.locale,
        theme: p.theme,
        status: 'active',
        created_at: p.created_at,
      },
      identities: [{ provider: 'local', provider_uid: p.username, email: null }],
    };
  }

  private sessionView(p: LocalProfile) {
    return { ...this.accountView(p), csrf: 'local' };
  }

  private providerFor(state: AccountState, repoUrl?: string): GitHubProvider {
    let host: string | undefined;
    try {
      host = repoUrl ? parseRepoUrl(repoUrl).host : undefined;
    } catch {
      host = undefined;
    }
    const rows = [...state.git_connections].reverse();
    const pick = rows.find((r) => !host || !r.host || r.host === host) ?? rows[0];
    return new GitHubProvider({ token: pick?.token, fetchImpl: this.fetchImpl });
  }

  // ---------- 路由 ----------

  async handle<T = unknown>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
    const u = new URL(path, 'http://local.test');
    const method = (opts.method ?? 'GET').toUpperCase();
    const p = u.pathname.replace(/^\/api\/v1\//, '');
    const body = (opts.body ?? {}) as Record<string, any>;
    try {
      return (await this.dispatch(method, p, u.searchParams, body)) as T;
    } catch (e) {
      if (e instanceof LocalHttpError) throw e;
      if (e instanceof OppError) {
        throw new LocalHttpError(e.code === 'GIT.CONFLICT' ? 409 : 400, e.code, e.message, e.details);
      }
      throw new LocalHttpError(500, 'LOCAL.ERROR', (e as Error).message ?? 'local error');
    }
  }

  private async dispatch(method: string, p: string, q: URLSearchParams, body: Record<string, any>): Promise<unknown> {
    // ---------- auth ----------
    if (method === 'POST' && p === 'auth/register') {
      const parsed = parseUsername(body.username);
      if (!parsed) throw new LocalHttpError(400, 'AUTH.BAD_USERNAME', '用户名格式不对');
      if (!validPassword(body.password)) throw new LocalHttpError(400, 'AUTH.WEAK_PASSWORD', '密码需 8–128 个字符');
      const existing = await this.store.get<string>('profileByUsername:' + parsed.norm);
      if (existing) throw new LocalHttpError(409, 'AUTH.USERNAME_TAKEN', '该用户名已被占用');
      const profile = await this.createProfile(parsed.username, parsed.norm, body.password);
      await this.store.set('session', profile.id);
      return this.sessionView(profile);
    }
    if (method === 'POST' && p === 'auth/login') {
      const raw = typeof body.username === 'string' ? body.username.trim().normalize('NFKC') : '';
      if (!raw || typeof body.password !== 'string') throw new LocalHttpError(400, 'AUTH.BAD_INPUT', '请输入用户名与密码');
      const id = await this.store.get<string>('profileByUsername:' + raw.toLowerCase());
      const profile = id ? await this.store.get<LocalProfile>('profile:' + id) : undefined;
      const ok = profile ? this.verifyPassword(profile, body.password) : false;
      if (!profile || !ok) throw new LocalHttpError(401, 'AUTH.BAD_CREDENTIALS', '用户名或密码不正确');
      await this.store.set('session', profile.id);
      return this.sessionView(profile);
    }
    if (method === 'POST' && p === 'auth/logout') {
      await this.store.del('session');
      return undefined;
    }
    if (method === 'GET' && p === 'auth/session') return this.sessionView(await this.activeProfile());
    if (method === 'POST' && p === 'auth/password/forgot') {
      throw new LocalHttpError(400, 'AUTH.LOCAL_NO_RESET', '四端本机档案没有邮箱：无法通过邮箱重置密码，请用 .oppkey 备份或旧设备授权恢复');
    }
    if (method === 'POST' && (p === 'auth/password/reset' || p === 'auth/verify')) {
      throw new LocalHttpError(400, 'AUTH.BAD_TOKEN', '本机档案没有邮箱令牌');
    }

    // 以下全部需要已登录
    const profile = await this.activeProfile();
    const accountId = profile.id;

    if (method === 'GET' && p === 'me') return this.accountView(profile);
    if (method === 'PATCH' && p === 'me') {
      const dn = typeof body.display_name === 'string' && body.display_name.trim() ? body.display_name.trim().slice(0, 80) : profile.display_name;
      const locale = body.locale === 'en' || body.locale === 'zh-CN' ? body.locale : profile.locale;
      const theme = body.theme === 'light' || body.theme === 'dark' || body.theme === 'system' ? body.theme : profile.theme;
      profile.display_name = dn;
      profile.locale = locale;
      profile.theme = theme;
      await this.store.set('profile:' + profile.id, profile);
      return this.accountView(profile);
    }
    if (method === 'GET' && p === 'me/export') {
      const state = await this.accountState(accountId);
      return {
        exported_at: this.now(),
        ...this.accountView(profile),
        subscriptions: state.subscriptions,
        blocks: state.blocks,
        settings: state.settings,
        my_ratings: state.my_ratings,
      };
    }
    if (method === 'DELETE' && p === 'me') {
      await this.store.del('acct:' + accountId);
      await this.store.del('profile:' + accountId);
      await this.store.del('profileByUsername:' + profile.username_norm);
      await this.store.del('session');
      return undefined;
    }

    // ---------- settings ----------
    if (method === 'GET' && p === 'settings') {
      const state = await this.accountState(accountId);
      return {
        weights: { alpha: 0.6, beta: 0.25, gamma: 0.15 },
        half_life_days: 90,
        m: 2,
        sort: 'standard',
        locale: profile.locale,
        theme: profile.theme,
        ...state.settings,
      };
    }
    if (method === 'PATCH' && p === 'settings') {
      const state = await this.accountState(accountId);
      if (body.weights) {
        const w = body.weights as { alpha: number; beta: number; gamma: number };
        if (!validateWeights(w)) throw new LocalHttpError(422, 'SETTINGS.INVALID_WEIGHTS', '权重必须满足 α ≥ β+γ 且和为 1');
      }
      for (const [k, v] of Object.entries(body)) state.settings[k] = v;
      await this.saveAccount(state);
      return { ok: true };
    }

    // ---------- blocks ----------
    if (method === 'GET' && p === 'blocks') {
      return { blocks: (await this.accountState(accountId)).blocks };
    }
    if (method === 'POST' && p === 'blocks') {
      if (!body.kind || !['publisher', 'repo', 'author', 'rater', 'paper'].includes(body.kind) || !body.key) {
        throw new LocalHttpError(400, 'BLOCK.BAD_INPUT', '缺少 kind 或 key');
      }
      const state = await this.accountState(accountId);
      const row = { id: 'b_' + ulid(), kind: body.kind as string, key: String(body.key), label: (body.label as string) ?? null, created_at: this.now() };
      state.blocks.push(row);
      await this.saveAccount(state);
      return row;
    }
    if (method === 'DELETE' && p.startsWith('blocks/')) {
      const id = decodeURIComponent(p.slice('blocks/'.length));
      const state = await this.accountState(accountId);
      const i = state.blocks.findIndex((b) => b.id === id);
      if (i < 0) throw new LocalHttpError(404, 'NOT_FOUND', '不存在');
      state.blocks.splice(i, 1);
      await this.saveAccount(state);
      return undefined;
    }

    // ---------- git ----------
    if (method === 'GET' && p === 'git/connections') {
      const state = await this.accountState(accountId);
      return { connections: state.git_connections.map(({ token: _t, ...rest }) => rest) };
    }
    if (method === 'POST' && p === 'git/connections') {
      if (!body.provider || !body.token) throw new LocalHttpError(400, 'GIT.BAD_INPUT', '缺少 provider 或 token');
      const state = await this.accountState(accountId);
      const row = {
        id: 'g_' + ulid(),
        provider: String(body.provider),
        host: (body.host as string) ?? null,
        username: (body.username as string) ?? null,
        token: String(body.token),
        created_at: this.now(),
      };
      state.git_connections.push(row);
      await this.saveAccount(state);
      const { token: _t, ...rest } = row;
      return rest;
    }
    if (method === 'DELETE' && p.startsWith('git/connections/')) {
      const id = decodeURIComponent(p.slice('git/connections/'.length));
      const state = await this.accountState(accountId);
      const i = state.git_connections.findIndex((c) => c.id === id);
      if (i < 0) throw new LocalHttpError(404, 'NOT_FOUND', '连接不存在');
      state.git_connections.splice(i, 1);
      await this.saveAccount(state);
      return undefined;
    }
    if (method === 'POST' && p === 'git/probe') {
      if (!body.repo_url) throw new LocalHttpError(400, 'GIT.URL_INVALID', '缺少 repo_url');
      const state = await this.accountState(accountId);
      const provider = this.providerFor(state, body.repo_url);
      const res = await probeRepo(provider, parseRepoUrl(String(body.repo_url)));
      const { ref: _ref, ...rest } = res as ReturnType<typeof probeRepo> extends Promise<infer R> ? R : never;
      return rest;
    }
    if (method === 'GET' && p === 'git/head') {
      const repoUrl = q.get('repo_url');
      if (!repoUrl) throw new LocalHttpError(400, 'GIT.BAD_INPUT', '缺少 repo_url');
      const provider = this.providerFor(await this.accountState(accountId), repoUrl);
      const refs = await provider.listRefs(parseRepoUrl(repoUrl));
      return { head_sha: refs.headSha, branch: refs.defaultBranch };
    }
    if (method === 'GET' && p === 'git/file') {
      const repoUrl = q.get('repo_url');
      const filePath = q.get('path');
      if (!repoUrl || !filePath) throw new LocalHttpError(400, 'GIT.BAD_INPUT', '缺少 repo_url 或 path');
      const provider = this.providerFor(await this.accountState(accountId), repoUrl);
      const ref = parseRepoUrl(repoUrl);
      const refs = await provider.listRefs(ref);
      const f = await provider.readFile(ref, refs.defaultBranch ?? refs.headSha ?? 'HEAD', filePath);
      if (!f) throw new LocalHttpError(404, 'GIT.NOT_FOUND', '文件不存在');
      return { content: new TextDecoder().decode(f.bytes), blob_sha: f.blobSha };
    }
    if (method === 'POST' && p === 'git/commit') return this.gitCommit(accountId, body);
    if (method === 'GET' && p.startsWith('assets/')) {
      const sha = decodeURIComponent(p.slice('assets/'.length));
      if (!/^[a-f0-9]{64}$/.test(sha)) throw new LocalHttpError(400, 'ASSET.BAD_ID', '附件编号不合法');
      const state = await this.accountState(accountId);
      const row = state.assets.find((a) => a.sha256 === sha);
      if (!row) throw new LocalHttpError(404, 'ASSET.NOT_FOUND', '附件不存在');
      return { sha256: row.sha256, media_type: row.media_type, size: row.size, data: row.data };
    }

    // ---------- subscriptions ----------
    if (method === 'GET' && p === 'subscriptions') {
      return { subscriptions: (await this.accountState(accountId)).subscriptions };
    }
    if (method === 'POST' && p === 'subscriptions') return this.createSubscription(accountId, body);
    if (method === 'PATCH' && p.startsWith('subscriptions/')) {
      const id = decodeURIComponent(p.slice('subscriptions/'.length));
      const state = await this.accountState(accountId);
      const row = state.subscriptions.find((s) => s.id === id);
      if (!row) throw new LocalHttpError(404, 'NOT_FOUND', '订阅不存在');
      if (body.scope && ['papers', 'reviews', 'both'].includes(body.scope)) row.scope = body.scope;
      if (typeof body.weight === 'number') row.weight = Math.max(0, Math.min(2, body.weight));
      if (typeof body.enabled === 'boolean') row.enabled = body.enabled;
      await this.saveAccount(state);
      return { subscription: row };
    }
    if (method === 'DELETE' && p.startsWith('subscriptions/')) {
      const id = decodeURIComponent(p.slice('subscriptions/'.length));
      const state = await this.accountState(accountId);
      const i = state.subscriptions.findIndex((s) => s.id === id);
      if (i < 0) throw new LocalHttpError(404, 'NOT_FOUND', '订阅不存在');
      state.subscriptions.splice(i, 1);
      await this.saveAccount(state);
      return undefined;
    }
    if (method === 'POST' && p === 'subscriptions/refresh') return this.refreshAll(accountId);
    if (method === 'POST' && /^subscriptions\/[^/]+\/refresh$/.test(p)) {
      const id = decodeURIComponent(p.split('/')[1]);
      const state = await this.accountState(accountId);
      const row = state.subscriptions.find((s) => s.id === id);
      if (!row) throw new LocalHttpError(404, 'NOT_FOUND', '订阅不存在');
      const res = await localIngest({ state, provider: this.providerFor(state, row.repo_url), repoUrl: row.repo_url, scope: row.scope, now: this.now() });
      await this.saveAccount(state);
      return { id, ...res };
    }
    if (method === 'POST' && p === 'subscriptions/import/preview') return this.importPreview(accountId, body);
    if (method === 'POST' && p === 'subscriptions/import/apply') return this.importApply(accountId, body);

    // ---------- snapshot ----------
    if (method === 'GET' && p === 'snapshot') {
      const state = await this.accountState(accountId);
      return buildSnapshot(state, this.now());
    }
    if (method === 'GET' && p === 'sync') {
      const state = await this.accountState(accountId);
      return { cursor: 0, full_reload: true, changes: [], snapshot: buildSnapshot(state, this.now()) };
    }
    if (method === 'GET' && p === 'healthz') return { ok: true };

    throw new LocalHttpError(404, 'NOT_FOUND', '本机引擎没有这个接口：' + method + ' ' + p);
  }

  // ---------- 账号 ----------

  private verifyPassword(profile: LocalProfile, password: string): boolean {
    try {
      openKeyBackup(profile.sealed, password);
      return true;
    } catch {
      return false;
    }
  }

  private async createProfile(username: string, usernameNorm: string, password: string): Promise<LocalProfile> {
    const now = this.now();
    const id = 'a_' + ulid();
    const kp = generateLocalKey();
    const sealed = sealKeyBackup({
      password,
      publisherId: id,
      privateKey: kp.privateKey,
      keyId: kp.keyId,
      createdAt: now,
      repoUrls: [],
      kdf: this.kdf,
    });
    const profile: LocalProfile = { id, username, username_norm: usernameNorm, display_name: username, locale: 'zh-CN', theme: 'system', created_at: now, sealed };
    await this.store.set('profile:' + id, profile);
    await this.store.set('profileByUsername:' + usernameNorm, id);
    await this.store.set('acct:' + id, emptyAccountState());
    return profile;
  }

  // ---------- Git 提交 ----------

  private async gitCommit(accountId: string, body: Record<string, any>) {
    if (!body.repo_url || !Array.isArray(body.files) || !body.files.length || !body.message) {
      throw new LocalHttpError(400, 'GIT.BAD_INPUT', '缺少参数');
    }
    const files = body.files as { path: string; content: string; encoding?: 'base64' }[];
    for (const f of files) if (!ALLOWED_COMMIT_PATH.test(f.path) && !isPaperContentPath(f.path)) throw new LocalHttpError(400, 'GIT.PATH_NOT_ALLOWED', '不允许提交该路径: ' + f.path);
    // 非 JSON 文件（正文 papers/<entry_id>/<文件名>、旧附件 .opp/assets/...）：不走 JSON 签名校验，但要校验大小与 sha256
    const assetBytes = new Map<string, Uint8Array>();
    for (const f of files) {
      if (isAssetPath(f.path)) {
        if (f.encoding !== 'base64' || typeof f.content !== 'string') throw new LocalHttpError(400, 'GIT.BAD_INPUT', '附件必须以 base64 提交: ' + f.path);
        const bytes = base64ToBytes(f.content);
        if (bytes.length === 0 || bytes.length > ASSET_MAX_BYTES) throw new LocalHttpError(400, 'GIT.BAD_INPUT', '附件大小超出限制: ' + f.path);
        const expect = /^\.opp\/assets\/([a-f0-9]{16})\//.exec(f.path)![1];
        if (sha256Hex(bytes).slice(0, 16) !== expect) throw new LocalHttpError(400, 'GIT.BAD_INPUT', '附件 sha256 与路径不符: ' + f.path);
        assetBytes.set(f.path, bytes);
      } else if (isPaperContentPath(f.path)) {
        if (typeof f.content !== 'string' || f.content.length === 0) throw new LocalHttpError(400, 'GIT.BAD_INPUT', '正文文件内容为空: ' + f.path);
        const bytes = f.encoding === 'base64' ? base64ToBytes(f.content) : new TextEncoder().encode(f.content);
        if (bytes.length === 0 || bytes.length > ASSET_MAX_BYTES) throw new LocalHttpError(400, 'GIT.BAD_INPUT', '正文文件大小超出限制: ' + f.path);
        assetBytes.set(f.path, bytes);
      }
    }
    // 正文文件必须与同一次提交里 papers.json 的 contents[] 声明一致（path + sha256）
    const papersInFiles = files.find((f) => f.path === '.opp/papers.json');
    const paperFiles = files.filter((f) => isPaperContentPath(f.path));
    if (paperFiles.length && !papersInFiles) throw new LocalHttpError(400, 'GIT.BAD_INPUT', '提交正文文件时须同时提交 papers.json');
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
        if (!want) throw new LocalHttpError(400, 'GIT.BAD_INPUT', '正文文件未在 papers.json 的 contents 中声明: ' + f.path);
        if (sha256Hex(assetBytes.get(f.path)!) !== want) throw new LocalHttpError(400, 'GIT.BAD_INPUT', '正文文件 sha256 与 contents 记录不符: ' + f.path);
      }
    }
    const state = await this.accountState(accountId);
    const provider = this.providerFor(state, body.repo_url);
    const ref = parseRepoUrl(body.repo_url);
    const refs = await provider.listRefs(ref);
    const branch = (body.branch as string) ?? refs.defaultBranch ?? 'main';
    const headSha = refs.branches.includes(branch) ? refs.headSha : null;
    if (body.base_sha && headSha && body.base_sha !== headSha) throw new LocalHttpError(409, 'GIT.CONFLICT', '远端已变化');
    if (!body.base_sha && headSha) throw new LocalHttpError(409, 'GIT.CONFLICT', '仓库非空，需要 base_sha');

    let publisher: PublisherFile | null = null;
    const pubInFiles = files.find((f) => f.path === '.opp/publisher.json');
    if (pubInFiles) publisher = JSON.parse(pubInFiles.content) as PublisherFile;
    else {
      const cur = await provider.readFile(ref, branch, '.opp/publisher.json');
      if (cur) publisher = JSON.parse(new TextDecoder().decode(cur.bytes)) as PublisherFile;
    }
    if (!publisher) throw new LocalHttpError(422, 'OPP.VERIFY_FAILED', '缺少 publisher.json');
    const pubCheck = verifyPublisher(publisher);
    if (pubCheck.status !== 'signed') throw new LocalHttpError(422, 'OPP.VERIFY_FAILED', 'publisher.json 校验失败: ' + pubCheck.reasons.join(','));
    for (const f of files) {
      if (f.path === '.opp/publisher.json' || isAssetPath(f.path) || isPaperContentPath(f.path)) continue;
      const parsed = JSON.parse(f.content) as { id?: string };
      const v = verifyFile(parsed as never, publisher);
      if (v.status !== 'signed') throw new LocalHttpError(422, 'OPP.VERIFY_FAILED', `${f.path} 签名无效`);
      if (parsed.id !== publisher.id) throw new LocalHttpError(422, 'OPP.VERIFY_FAILED', `${f.path} 的 id 与 publisher.id 不一致`);
    }
    if (!body.base_sha) {
      const need = ['.opp/publisher.json', '.opp/papers.json', '.opp/reviews.json', '.opp/claims.json'];
      const have = new Set(files.map((f) => f.path));
      if (!need.every((x) => have.has(x))) throw new LocalHttpError(422, 'OPP.VERIFY_FAILED', '首次提交需包含 .opp/ 四个骨架文件');
    }
    const commit = await provider.commit(ref, {
      branch,
      baseSha: (body.base_sha as string | null) ?? null,
      files: files.map((f) => ({ path: f.path, content: assetBytes.get(f.path) ?? f.content })),
      message: String(body.message),
      author: { name: publisher.display_name || 'OpenPaper', email: 'openpaper@users.noreply.github.com' },
    });

    const existingRepo = state.own_repos.find((r) => r.repo_url === body.repo_url);
    if (!existingRepo) {
      state.own_repos.push({ id: 'r_' + ulid(), repo_url: body.repo_url, provider: 'github', branch, last_commit_sha: commit.sha, created_at: this.now() });
    } else {
      existingRepo.last_commit_sha = commit.sha;
      existingRepo.branch = branch;
    }

    // 自己仓库提交的 reviews.json：写入 reviews 与 my_ratings（与网页后台 commit 的行为一致）
    const revFile = files.find((f) => f.path === '.opp/reviews.json');
    if (revFile) {
      try {
        const parsed = JSON.parse(revFile.content) as ReviewsFile;
        const val = validateReviewsFile(parsed);
        state.reviews = state.reviews.filter((r) => r.repo_url !== body.repo_url);
        for (const r of val.validReviews) {
          state.reviews.push({
            publisher_id: parsed.id,
            review_id: r.review_id,
            paper_id: r.paper_id,
            rating: r.rating ?? null,
            comment: r.comment ?? null,
            created_at: r.created_at,
            supersedes: r.supersedes ?? null,
            withdraws: r.withdraws ?? null,
            repo_url: body.repo_url,
            sign_state: 'signed',
          });
        }
        const touched = [...new Set(val.validReviews.map((r) => r.paper_id))];
        for (const pid of touched) {
          const recs = val.validReviews
            .filter((r) => r.paper_id === pid)
            .map((r: ReviewRecord) => ({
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
          const row = {
            paper_id: pid,
            review_id: eff.rating?.review_id ?? null,
            rating: eff.rating?.value ?? null,
            comment: eff.comment?.text ?? null,
            created_at: eff.rating?.created_at ?? eff.comment?.created_at ?? this.now(),
            state: 'committed',
          };
          const i = state.my_ratings.findIndex((m) => m.paper_id === pid);
          if (i >= 0) state.my_ratings[i] = row;
          else state.my_ratings.push(row);
        }
      } catch {
        /* 已通过签名校验，这里失败不阻断提交结果 */
      }
    }
    // 发布即抓取：提交成功后立刻重新抓取该仓库（正文文件按 sha256 入 assets，条目与正文随即可见）
    try {
      const sub = state.subscriptions.find((x) => x.repo_url === body.repo_url && x.enabled);
      await localIngest({ state, provider, repoUrl: String(body.repo_url), scope: sub?.scope ?? 'papers', now: this.now() });
    } catch {
      /* 抓取失败不影响提交结果 */
    }
    await this.saveAccount(state);
    return { commit_sha: commit.sha, branch: commit.branch };
  }

  // ---------- 订阅 ----------

  private async createSubscription(accountId: string, body: Record<string, any>) {
    const scope = (body.scope ?? 'both') as SubscriptionRow['scope'];
    if (!['papers', 'reviews', 'both'].includes(scope)) throw new LocalHttpError(400, 'SUB.BAD_SCOPE', 'scope 只能是 papers / reviews / both');
    const weight = typeof body.weight === 'number' ? body.weight : 1;
    if (weight < 0 || weight > 2) throw new LocalHttpError(400, 'SUB.BAD_WEIGHT', '权重范围 0–2');
    if (!body.repo_url) throw new LocalHttpError(400, 'GIT.URL_INVALID', '缺少 repo_url');
    const ref = parseRepoUrl(body.repo_url);
    const state = await this.accountState(accountId);
    let row = state.subscriptions.find((s) => s.repo_url === body.repo_url);
    if (!row) {
      row = {
        id: 'sub_' + ulid(),
        repo_url: String(body.repo_url),
        scope,
        weight,
        enabled: true,
        created_at: this.now(),
        last_fetch_at: null,
        last_commit_sha: null,
        last_error: null,
        pinned_id: null,
        pinned_at: null,
      };
      state.subscriptions.push(row);
    }
    const provider = this.providerFor(state, body.repo_url);
    const ingest = await localIngest({ state, provider, repoUrl: String(body.repo_url), scope, now: this.now() });
    if (ingest.ok) {
      row.pinned_id = state.pins.find((x) => x.repo_url === body.repo_url)?.pinned_id ?? row.pinned_id;
      row.pinned_at = state.pins.find((x) => x.repo_url === body.repo_url)?.pinned_at ?? row.pinned_at;
    }
    await this.saveAccount(state);
    void ref;
    return { subscription: row, ingest };
  }

  private async refreshAll(accountId: string) {
    const state = await this.accountState(accountId);
    const results: unknown[] = [];
    for (const row of state.subscriptions.filter((s) => s.enabled)) {
      const res = await localIngest({ state, provider: this.providerFor(state, row.repo_url), repoUrl: row.repo_url, scope: row.scope, now: this.now() });
      results.push({ id: row.id, ...res });
    }
    await this.saveAccount(state);
    return { results };
  }

  private async importPreview(accountId: string, body: Record<string, any>) {
    if (!body.repo_url) throw new LocalHttpError(400, 'GIT.URL_INVALID', '缺少 repo_url');
    const state = await this.accountState(accountId);
    const provider = this.providerFor(state, body.repo_url);
    const ref = parseRepoUrl(body.repo_url);
    const refs = await provider.listRefs(ref);
    const refName = refs.defaultBranch ?? refs.headSha ?? 'HEAD';
    const f = await provider.readFile(ref, refName, '.opp/subscriptions.json');
    if (!f) return { items: [], signed: false };
    const parsed = JSON.parse(new TextDecoder().decode(f.bytes)) as { id?: string; subscriptions?: { repo_url: string; scope?: string; weight?: number; note?: string }[] };
    const pubRaw = await provider.readFile(ref, refName, '.opp/publisher.json');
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
        .map((s) => ({ repo_url: s.repo_url, scope: s.scope ?? 'both', weight: s.weight ?? 1, note: s.note })),
    };
  }

  private async importApply(accountId: string, body: Record<string, any>) {
    const state = await this.accountState(accountId);
    const added: string[] = [];
    for (const it of (body.items ?? []) as { repo_url: string; scope?: string; weight?: number }[]) {
      if (!it?.repo_url) continue;
      if (state.subscriptions.some((s) => s.repo_url === it.repo_url)) continue;
      const scope = it.scope && ['papers', 'reviews', 'both'].includes(it.scope) ? (it.scope as SubscriptionRow['scope']) : 'both';
      const weight = typeof it.weight === 'number' ? Math.max(0, Math.min(2, it.weight)) : 1;
      state.subscriptions.push({
        id: 'sub_' + ulid(),
        repo_url: it.repo_url,
        scope,
        weight,
        enabled: true,
        created_at: this.now(),
        last_fetch_at: null,
        last_commit_sha: null,
        last_error: null,
        pinned_id: null,
        pinned_at: null,
      });
      added.push(it.repo_url);
    }
    await this.saveAccount(state);
    return { added };
  }
}
