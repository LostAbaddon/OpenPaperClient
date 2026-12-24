import { localEngine } from './local';
import { beginActivity } from './activity';

export class ApiError extends Error {
  code: string;
  status: number;
  details?: unknown;
  constructor(code: string, message: string, status: number, details?: unknown) {
    super(message);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function getCookie(name: string): string {
  if (typeof document === 'undefined') return '';
  const m = document.cookie.match(new RegExp('(?:^|; )' + name.replace(/([.*+?^${}()|[\]\\])/g, '\\$1') + '=([^;]*)'));
  return m ? decodeURIComponent(m[1]) : '';
}

export function isOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
}

export interface ApiOptions {
  method?: string;
  body?: unknown;
  /** 离线时也允许（读取类） */
  offlineOk?: boolean;
  headers?: Record<string, string>;
}

/** 所有接口调用（网页后台与本机引擎同路）都计入全局活动，界面据此显示等待提示。 */
export async function api<T = unknown>(path: string, opts: ApiOptions = {}): Promise<T> {
  const end = beginActivity();
  try {
    return await apiInner<T>(path, opts);
  } finally {
    end();
  }
}

async function apiInner<T = unknown>(path: string, opts: ApiOptions = {}): Promise<T> {
  const method = (opts.method ?? 'GET').toUpperCase();
  // 四端壳：不连网页后台，所有 /api/v1/* 交给本机引擎（docs 02 §1、10 §2）
  const engine = localEngine();
  if (engine) {
    try {
      return await engine.handle<T>(path, { method, body: opts.body });
    } catch (e) {
      const le = e as { code?: string; message?: string; status?: number; details?: unknown };
      throw new ApiError(le?.code ?? 'LOCAL.ERROR', le?.message ?? 'local error', le?.status ?? 500, le?.details);
    }
  }
  const headers: Record<string, string> = { Accept: 'application/json', ...(opts.headers ?? {}) };
  let body: string | undefined;
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  if (method !== 'GET' && method !== 'HEAD') headers['X-CSRF-Token'] = getCookie('op_csrf') || '';
  if (!isOnline()) {
    throw new ApiError('SYNC.OFFLINE', '离线', 0);
  }
  let res: Response;
  try {
    res = await fetch(path, { method, headers, body, credentials: 'same-origin' });
  } catch (e) {
    throw new ApiError('SYNC.OFFLINE', (e as Error).message || '离线', 0);
  }
  if (res.status === 204) return undefined as T;
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const errObj = (data as { error?: { code?: string; message?: string; details?: unknown } })?.error;
    throw new ApiError(errObj?.code ?? 'HTTP_' + res.status, errObj?.message ?? res.statusText, res.status, errObj?.details);
  }
  return data as T;
}

export interface SessionAccount {
  id: string;
  username: string | null;
  email: string | null;
  email_verified_at: string | null;
  display_name: string;
  locale: string;
  theme: string;
  status: string;
  created_at: string;
}

export interface SessionResponse {
  account: SessionAccount;
  identities: { provider: string; provider_uid: string; email: string | null }[];
  csrf: string;
}
