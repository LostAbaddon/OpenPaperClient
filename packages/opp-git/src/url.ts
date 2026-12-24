import { OppError } from '@opp/core';

export interface RepoRef {
  host: string;
  owner: string;
  repo: string;
  /** 浏览器可访问的仓库主页 */
  webUrl: string;
  /** 去重键：https://host/owner/repo（host 小写，去 .git 与末尾 /） */
  canonical: string;
  /** 传给 git / API 的实际地址 */
  locator: string;
  protocol: 'https' | 'http' | 'ssh' | 'local';
}

const BAD_PROTOCOL = /^(javascript|file|data|vbscript|ftp):/i;

/**
 * 解析与规范化仓库 URL（docs 04 §2）。
 * 接受 https://host/owner/repo(.git)、git@host:owner/repo(.git)、ssh://git@host[:port]/owner/repo(.git)、http(s) 自建。
 * 拒绝：含用户名密码、javascript:/file: 等协议、空路径、查询参数与片段（丢弃）。
 */
export function parseRepoUrl(raw: string): RepoRef {
  if (typeof raw !== 'string') throw new OppError('GIT.URL_INVALID', '仓库地址为空');
  let s = raw.trim();
  if (!s) throw new OppError('GIT.URL_INVALID', '仓库地址为空');
  if (BAD_PROTOCOL.test(s)) throw new OppError('GIT.URL_INVALID', '不支持的协议');
  if (/\s/.test(s)) throw new OppError('GIT.URL_INVALID', '地址含空白');

  // 本地路径（仅测试 / 桌面端本地仓库）
  if (s.startsWith('/') || s.startsWith('./') || s.startsWith('~')) {
    const clean = s.replace(/\/+$/, '');
    const repo = clean.split('/').pop()!.replace(/\.git$/, '');
    return { host: 'local', owner: '', repo, webUrl: clean, canonical: clean, locator: clean, protocol: 'local' };
  }
  // file:// 一律拒绝（安全）
  if (/^file:/i.test(s)) throw new OppError('GIT.URL_INVALID', '不支持的协议');

  // scp 风格：git@host:owner/repo.git
  const scp = s.match(/^([^@/\s]+)@([^:/\s]+):(.+)$/);
  if (scp) {
    const [, user, host, pathPart] = scp;
    if (user !== 'git') throw new OppError('GIT.URL_INVALID', '不支持带用户凭据的地址');
    return buildRef(host, pathPart, 'ssh', s.replace(/\/+$/, ''), 'ssh');
  }

  let url: URL;
  try {
    url = new URL(s);
  } catch {
    throw new OppError('GIT.URL_INVALID', '地址格式不对');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:' && url.protocol !== 'ssh:') {
    throw new OppError('GIT.URL_INVALID', '不支持的协议');
  }
  if (url.password) throw new OppError('GIT.URL_INVALID', '地址里不允许带用户名或密码');
  if (url.username && !(url.protocol === 'ssh:' && url.username === 'git')) throw new OppError('GIT.URL_INVALID', '地址里不允许带用户名或密码');
  if (!url.pathname || url.pathname === '/') throw new OppError('GIT.URL_INVALID', '缺少 owner/repo 路径');
  const protocol = url.protocol === 'ssh:' ? 'ssh' : url.protocol === 'http:' ? 'http' : 'https';
  return buildRef(url.hostname, url.pathname, protocol, s, protocol);
}

function buildRef(host: string, pathPart: string, protocol: RepoRef['protocol'], locator: string, _kind: string): RepoRef {
  const segs = pathPart.replace(/^\/+/, '').split('/').filter(Boolean);
  if (segs.length < 2) throw new OppError('GIT.URL_INVALID', '路径需为 owner/repo');
  const repoRaw = segs[segs.length - 1].replace(/\.git$/, '');
  // 支持 GitLab 子组：owner 取前面全部段
  const owner = segs.slice(0, -1).join('/');
  if (!repoRaw || !owner) throw new OppError('GIT.URL_INVALID', '路径需为 owner/repo');
  const h = host.toLowerCase();
  const webUrl = `https://${h}/${owner}/${repoRaw}`;
  // locator：保留原协议（ssh 用原串，http 用原串去尾斜杠）
  const loc = protocol === 'ssh' ? locator.replace(/\/+$/, '') : `${protocol}://${h}/${owner}/${repoRaw}.git`;
  return { host: h, owner, repo: repoRaw, webUrl, canonical: webUrl, locator: loc, protocol };
}

/** 规范化仓库 URL（用于本地去重键 / blocks.repo 键）。 */
export function canonicalRepoUrl(raw: string): string {
  return parseRepoUrl(raw).canonical;
}

/** 校验分支名（Git 引用规则，最长 100 字符）。 */
export function isValidBranchName(name: string): boolean {
  if (typeof name !== 'string' || !name || name.length > 100) return false;
  if (name.startsWith('-') || name.startsWith('/') || name.endsWith('/') || name.endsWith('.')) return false;
  if (name.includes('..') || name.includes('//') || name.includes('@{')) return false;
  if (/[\x00-\x1f\x7f ~^:?*\[\\]/.test(name)) return false;
  const parts = name.split('/');
  for (const p of parts) {
    if (!p || p.startsWith('.') || p.endsWith('.lock')) return false;
  }
  return true;
}
