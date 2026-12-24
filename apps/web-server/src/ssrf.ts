import { lookup } from 'node:dns/promises';
import net from 'node:net';
import { OppError } from '@opp/core';

function ipv4ToInt(ip: string): number {
  const parts = ip.split('.').map(Number);
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

/** 是否属于必须拒绝的地址：回环、私网、链路本地、组播、未指定、IPv4 映射 IPv6、云元数据。 */
export function isBlockedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const n = ipv4ToInt(ip);
    const inRange = (base: string, bits: number) => {
      const b = ipv4ToInt(base);
      const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
      return (n & mask) === (b & mask);
    };
    if (inRange('0.0.0.0', 8)) return true; // 未指定 / 本网络
    if (inRange('10.0.0.0', 8)) return true;
    if (inRange('127.0.0.0', 8)) return true;
    if (inRange('169.254.0.0', 16)) return true; // 链路本地 + 云元数据 169.254.169.254
    if (inRange('172.16.0.0', 12)) return true;
    if (inRange('192.168.0.0', 16)) return true;
    if (inRange('224.0.0.0', 4)) return true; // 组播
    if (inRange('240.0.0.0', 4)) return true; // 保留
    return false;
  }
  if (net.isIPv6(ip)) {
    const low = ip.toLowerCase();
    if (low === '::' || low === '::1') return true;
    if (low.startsWith('fe80') || low.startsWith('fc') || low.startsWith('fd')) return true;
    if (low.startsWith('ff')) return true;
    if (low.startsWith('::ffff:')) {
      const v4 = low.slice(7);
      if (net.isIPv4(v4)) return isBlockedIp(v4);
    }
    return false;
  }
  return true;
}

export interface SsrfConfig {
  allowHttpGit: boolean;
  allowPrivateGitHosts: boolean;
  privateGitHosts: string[];
  skipDnsCheck?: boolean;
}

/** 任何由用户输入的 repo_url 在服务端网络出口前都要过这组检查；不过就抛 GIT.URL_BLOCKED。 */
export async function assertRepoUrlAllowed(repoUrl: string, cfg: SsrfConfig): Promise<void> {
  let u: URL;
  try {
    u = new URL(repoUrl);
  } catch {
    throw new OppError('GIT.URL_INVALID', '地址格式不对');
  }
  if (u.username || u.password) throw new OppError('GIT.URL_INVALID', '地址里不允许带用户名或密码');
  if (u.protocol !== 'https:' && !(cfg.allowHttpGit && u.protocol === 'http:')) {
    throw new OppError('GIT.URL_BLOCKED', '只允许 https');
  }
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const allowPrivate = cfg.allowPrivateGitHosts && cfg.privateGitHosts.includes(host);

  const check = (ip: string) => {
    if (isBlockedIp(ip) && !allowPrivate) throw new OppError('GIT.URL_BLOCKED', '地址指向内网或保留地址');
  };

  if (net.isIP(host)) {
    check(host);
    return;
  }
  if (cfg.skipDnsCheck) return;
  let addrs: { address: string }[] = [];
  try {
    addrs = await lookup(host, { all: true });
  } catch {
    throw new OppError('GIT.NOT_FOUND', '域名解析失败');
  }
  for (const a of addrs) check(a.address);
}
