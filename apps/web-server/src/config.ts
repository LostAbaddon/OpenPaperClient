import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

export interface Mailer {
  send(to: string, subject: string, text: string): Promise<void>;
}

export interface ArgonParams {
  m_kib: number;
  t: number;
  p: number;
}

export interface ServerConfig {
  port: number;
  dataDir: string;
  publicOrigin: string;
  /** 32 字节，加密 git_connections.token 用 */
  tokenEncKey: Buffer;
  allowPrivateGitHosts: boolean;
  privateGitHosts: string[];
  allowHttpGit: boolean;
  fetchTimeoutMs: number;
  fetchMaxBytes: number;
  fetchIntervalHours: number;
  mailFrom: string;
  smtpUrl?: string;
  googleClientId?: string;
  googleClientSecret?: string;
  wechatAppId?: string;
  wechatAppSecret?: string;
  wechatRedirectUri?: string;
  /** 测试用：跳过 DNS 解析（SSRF 检查只看字面量） */
  skipDnsCheck?: boolean;
  argon2: ArgonParams;
  now: () => Date;
  mailer?: Mailer;
  /** 测试时注入外部登录校验器 */
  verifyGoogleIdToken?: (idToken: string) => Promise<{ sub: string; email?: string; email_verified?: boolean; name?: string } | null>;
  /** 网页 SPA 构建产物目录（存在时由后台托管静态文件） */
  webDist?: string;
  /** 未认证接口的 IP 限流（次 / 分钟），默认 10 */
  ipRateLimitPerMinute?: number;
  logLevel?: string;
}

export const DEFAULT_ARGON: ArgonParams = { m_kib: 65536, t: 3, p: 1 };

function b64key(s?: string): Buffer {
  if (s) {
    try {
      const b = Buffer.from(s, 'base64');
      if (b.length === 32) return b;
    } catch {
      /* ignore */
    }
  }
  // 没有配置时的兜底：进程内随机密钥（重启即失效，已保存的令牌会解不开 → 界面报 GIT.TOKEN_UNREADABLE）。
  // 正式运行必须在 config.json 或 OP_TOKEN_ENC_KEY 里给固定值（见 index.ts 的启动警告）。
  return randomBytes(32);
}

/** config.json 可设置的全部键（与 ServerConfig 同名的 camelCase）；null 视为未设置 */
export interface ConfigFile {
  port?: number;
  dataDir?: string;
  publicOrigin?: string;
  tokenEncKey?: string;
  allowPrivateGitHosts?: boolean;
  privateGitHosts?: string[];
  allowHttpGit?: boolean;
  fetchTimeoutMs?: number;
  fetchMaxBytes?: number;
  fetchIntervalHours?: number;
  mailFrom?: string;
  smtpUrl?: string;
  googleClientId?: string;
  googleClientSecret?: string;
  wechatAppId?: string;
  wechatAppSecret?: string;
  wechatRedirectUri?: string;
  webDist?: string;
  logLevel?: string;
  ipRateLimitPerMinute?: number;
}

const CONFIG_KEY_KIND: Record<keyof ConfigFile, 'number' | 'string' | 'boolean' | 'string[]'> = {
  port: 'number',
  dataDir: 'string',
  publicOrigin: 'string',
  tokenEncKey: 'string',
  allowPrivateGitHosts: 'boolean',
  privateGitHosts: 'string[]',
  allowHttpGit: 'boolean',
  fetchTimeoutMs: 'number',
  fetchMaxBytes: 'number',
  fetchIntervalHours: 'number',
  mailFrom: 'string',
  smtpUrl: 'string',
  googleClientId: 'string',
  googleClientSecret: 'string',
  wechatAppId: 'string',
  wechatAppSecret: 'string',
  wechatRedirectUri: 'string',
  webDist: 'string',
  logLevel: 'string',
  ipRateLimitPerMinute: 'number',
};

export function parseConfigText(text: string, source = 'config.json'): ConfigFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new Error(`配置文件 ${source} 不是合法 JSON：${(e as Error).message}`);
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error(`配置文件 ${source} 顶层必须是 JSON 对象`);
  }
  const out: ConfigFile = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const kind = (CONFIG_KEY_KIND as Record<string, string>)[key];
    if (!kind) {
      throw new Error(`配置文件 ${source} 含未知键 "${key}"（可用键：${Object.keys(CONFIG_KEY_KIND).join('、')}）`);
    }
    if (value === null) continue; // null 视为未设置
    const ok =
      kind === 'number'
        ? typeof value === 'number' && Number.isFinite(value)
        : kind === 'boolean'
          ? typeof value === 'boolean'
          : kind === 'string'
            ? typeof value === 'string'
            : Array.isArray(value) && value.every((v) => typeof v === 'string');
    if (!ok) throw new Error(`配置文件 ${source} 的 "${key}" 应为 ${kind}，实际是 ${JSON.stringify(value)}`);
    (out as Record<string, unknown>)[key] = value;
  }
  if (typeof out.tokenEncKey === 'string') {
    const bytes = Buffer.from(out.tokenEncKey, 'base64').length;
    if (bytes !== 32) throw new Error(`配置文件 ${source} 的 "tokenEncKey" 必须是 32 字节的 base64（实际解码 ${bytes} 字节）`);
  }
  return out;
}

export function loadConfigFile(filePath: string): ConfigFile {
  return parseConfigText(readFileSync(filePath, 'utf8'), filePath);
}

/**
 * 决定读哪个 config.json：--config <path> > OP_CONFIG > <cwd>/config.json（存在才用）。
 * 显式指定（--config / OP_CONFIG）的文件不存在直接报错；默认位置不存在返回 null。
 */
export function resolveConfigPath(opts: { env?: NodeJS.ProcessEnv; cwd?: string; argv?: string[] } = {}): string | null {
  const env = opts.env ?? process.env;
  const cwd = opts.cwd ?? process.cwd();
  const argv = opts.argv ?? process.argv.slice(2);

  let fromArgv: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--config') {
      fromArgv = argv[i + 1];
      break;
    }
    if (argv[i].startsWith('--config=')) {
      fromArgv = argv[i].slice('--config='.length);
      break;
    }
  }
  if (fromArgv !== undefined) {
    if (!fromArgv) throw new Error('--config 后面缺少文件路径');
    const p = isAbsolute(fromArgv) ? fromArgv : resolve(cwd, fromArgv);
    if (!existsSync(p)) throw new Error(`--config 指定的配置文件不存在：${p}`);
    return p;
  }
  const fromEnv = env.OP_CONFIG;
  if (fromEnv) {
    const p = isAbsolute(fromEnv) ? fromEnv : resolve(cwd, fromEnv);
    if (!existsSync(p)) throw new Error(`OP_CONFIG 指定的配置文件不存在：${p}`);
    return p;
  }
  const def = join(cwd, 'config.json');
  return existsSync(def) ? def : null;
}

function envNumber(v: string | undefined): number | undefined {
  if (v === undefined || v.trim() === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function envBool(v: string | undefined): boolean | undefined {
  if (v === undefined || v === '') return undefined;
  return v === '1' || v.toLowerCase() === 'true';
}

/** 把开头的 `~` 展开为主目录（`~` 或 `~/…`）；相对路径仍按启动 cwd 解析 */
export function expandHome(p: string): string {
  if (p === '~') return homedir();
  if (p.startsWith('~/')) return join(homedir(), p.slice(2));
  return p;
}

/** 合并顺序：环境变量 > config.json > 代码默认值 */
export function mergeConfig(env: NodeJS.ProcessEnv, file: ConfigFile): ServerConfig {
  const port = envNumber(env.OP_PORT) ?? file.port ?? 8781;
  const dataDir = expandHome(env.OP_DATA_DIR ?? file.dataDir ?? './data');
  const webDistRaw = env.OP_WEB_DIST ?? file.webDist;
  const hostsRaw = env.OP_PRIVATE_GIT_HOSTS;
  const privateGitHosts = (hostsRaw !== undefined ? hostsRaw.split(',') : (file.privateGitHosts ?? []))
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return {
    port,
    dataDir,
    publicOrigin: (env.OP_PUBLIC_ORIGIN ?? file.publicOrigin ?? `http://localhost:${port}`).replace(/\/+$/, ''),
    tokenEncKey: b64key(env.OP_TOKEN_ENC_KEY ?? file.tokenEncKey),
    allowPrivateGitHosts: envBool(env.OP_ALLOW_PRIVATE_GIT_HOSTS) ?? file.allowPrivateGitHosts ?? false,
    privateGitHosts,
    allowHttpGit: envBool(env.OP_ALLOW_HTTP_GIT) ?? file.allowHttpGit ?? false,
    fetchTimeoutMs: envNumber(env.OP_FETCH_TIMEOUT_MS) ?? file.fetchTimeoutMs ?? 30000,
    fetchMaxBytes: envNumber(env.OP_FETCH_MAX_BYTES) ?? file.fetchMaxBytes ?? 16 * 1024 * 1024,
    fetchIntervalHours: envNumber(env.OP_FETCH_INTERVAL_HOURS) ?? file.fetchIntervalHours ?? 6,
    mailFrom: env.OP_MAIL_FROM ?? file.mailFrom ?? 'no-reply@localhost',
    smtpUrl: env.OP_SMTP_URL ?? file.smtpUrl,
    googleClientId: env.OP_GOOGLE_CLIENT_ID ?? file.googleClientId,
    googleClientSecret: env.OP_GOOGLE_CLIENT_SECRET ?? file.googleClientSecret,
    wechatAppId: env.OP_WECHAT_APP_ID ?? file.wechatAppId,
    wechatAppSecret: env.OP_WECHAT_APP_SECRET ?? file.wechatAppSecret,
    wechatRedirectUri: env.OP_WECHAT_REDIRECT_URI ?? file.wechatRedirectUri,
    webDist: webDistRaw === undefined ? undefined : expandHome(webDistRaw),
    argon2: DEFAULT_ARGON,
    now: () => new Date(),
    logLevel: env.OP_LOG_LEVEL ?? file.logLevel ?? 'info',
    ipRateLimitPerMinute: envNumber(env.OP_IP_RATE_LIMIT_PER_MINUTE) ?? file.ipRateLimitPerMinute,
  };
}

export interface LoadConfigOptions {
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  argv?: string[];
}

/** 正式入口：读 config.json（若有）并把环境变量盖上去 */
export function loadConfig(opts: LoadConfigOptions = {}): ServerConfig {
  const env = opts.env ?? process.env;
  const configPath = resolveConfigPath(opts);
  const file = configPath ? loadConfigFile(configPath) : {};
  return mergeConfig(env, file);
}

/** 只从环境变量构造（测试与无配置文件场景） */
export function loadConfigFromEnv(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  return mergeConfig(env, {});
}
