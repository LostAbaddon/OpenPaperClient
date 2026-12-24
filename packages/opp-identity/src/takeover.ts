import { signFile, type ClaimsFile, type PapersFile, type PublisherFile, type ReviewsFile } from '@opp/core';
import type { LocalKey } from './device';
import { buildPublisher } from './publisher';

export interface TakeoverFile {
  path: string;
  content: string;
}

/**
 * 接管仓库：用本机身份重签 .opp/ 四个文件。
 * 远端 papers / reviews / claims 的已有内容（schema 对得上时）原样保留，只把 id 与 issued_at 换成本机身份后重签。
 * 仓库控制权（能提交）是唯一门槛，与 .opp/ 里原本的 publisher 是谁无关。
 */
export function buildTakeoverFiles(
  key: LocalKey,
  displayName: string,
  remote: { papers: string | null; reviews: string | null; claims: string | null },
  now: string,
): { publisher: PublisherFile; files: TakeoverFile[] } {
  const publisher = buildPublisher(key, { displayName: displayName || 'OpenPaper', now });
  const resign = <T extends object>(text: string | null, fallback: T): string => {
    let base: T = fallback;
    if (text) {
      try {
        const parsed = JSON.parse(text) as T & { schema?: string };
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.schema === (fallback as { schema?: string }).schema) base = parsed;
      } catch {
        /* 远端文件坏了：用空骨架 */
      }
    }
    const next = { ...(base as object), id: key.keyId, issued_at: now } as unknown as T;
    delete (next as { sig?: unknown }).sig;
    return JSON.stringify(signFile(next, key.privateKey, key.keyId), null, 2) + '\n';
  };
  const files: TakeoverFile[] = [
    { path: '.opp/publisher.json', content: JSON.stringify(publisher, null, 2) + '\n' },
    { path: '.opp/papers.json', content: resign<PapersFile>(remote.papers, { schema: 'opp.papers/1.0.0', id: key.keyId, issued_at: now, entries: [] }) },
    { path: '.opp/reviews.json', content: resign<ReviewsFile>(remote.reviews, { schema: 'opp.reviews/1.0.0', id: key.keyId, issued_at: now, reviews: [] }) },
    { path: '.opp/claims.json', content: resign<ClaimsFile>(remote.claims, { schema: 'opp.claims/1.0.0', id: key.keyId, issued_at: now, records: [] }) },
  ];
  return { publisher, files };
}
