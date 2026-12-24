import type { Author, ClaimRecord, Claimant, Entry, Evidence, SignState } from './types';

export type ClaimGrade = 'verified' | 'claim_mismatch' | 'self_asserted' | 'unsigned_claim' | 'conflict' | 'revoked';

export interface ClaimObservation {
  publisher_id: string;
  repo_url: string;
  record: ClaimRecord;
  sign_state: SignState;
}

export interface ObservedEntryRef {
  repo_url?: string;
  entry_id: string;
  publisher_id?: string;
  paper_id: string;
  entry: Entry;
}

export interface ClaimView {
  record: ClaimRecord;
  publisher_id: string;
  repo_url: string;
  grade: ClaimGrade;
  identity_key: string;
  reasons: string[];
}

export function claimantIdentityKey(claimant: Claimant | undefined, publisherId: string): string {
  if (claimant?.orcid) return claimant.orcid;
  const acc = claimant?.accounts?.[0];
  if (acc) return `${acc.host}:${acc.username}`;
  return `publisher:${publisherId}`;
}

export function authorsMatch(claimant: Claimant | undefined, author: Author | undefined): boolean {
  if (!claimant || !author) return false;
  if (claimant.orcid && author.orcid && claimant.orcid === author.orcid) return true;
  for (const acc of claimant.accounts ?? []) {
    for (const idn of author.identities ?? []) {
      if (String(acc.host).toLowerCase() === String(idn.host).toLowerCase() && acc.username === idn.username) return true;
    }
  }
  return false;
}

const ORCID_URL_RE = /orcid\.org\/\d{4}-\d{4}-\d{4}-\d{3}[\dX]/i;

/** 至少一条可外部核对的证据（协议 §7.3 ②）。 */
export function evidenceVerifiable(evidence: Evidence[] | undefined, claim: ClaimRecord, repoUrl?: string): boolean {
  for (const ev of evidence ?? []) {
    if (!ev || typeof ev !== 'object') continue;
    const url = (ev.url ?? '').toLowerCase();
    if (ev.type === 'orcid_record') {
      const orcid = claim.claimant?.orcid?.toLowerCase();
      if (ORCID_URL_RE.test(url) || (orcid && url.includes(`orcid.org/${orcid}`))) return true;
      if (url.includes('orcid.org/') && (url.includes((claim.record_id ?? '').toLowerCase()) || (repoUrl && url.includes(repoUrl.toLowerCase())))) return true;
    }
    if (ev.type === 'account_file') {
      const hostOk = /(^|\.|https?:\/\/)(github\.com|gitlab\.com|gitea\.com|codeberg\.org)/i.test(ev.url ?? '');
      const rid = (ev.record_id ?? claim.record_id ?? '').toLowerCase();
      if (hostOk && rid && url.includes(rid)) return true;
      if (hostOk && repoUrl && url.includes(repoUrl.toLowerCase())) return true;
    }
    if (ev.type === 'email_domain') {
      if (typeof ev.domain === 'string' && ev.domain.includes('.')) return true;
    }
  }
  return false;
}

/**
 * 认领评级（协议 §7.3）。
 * @param claims 全部观测到的 claims.json 记录
 * @param entries 观测到的条目（调用方应把别名集合内的条目一并传入）
 */
export function classifyClaims(claims: ClaimObservation[], entries: ObservedEntryRef[]): ClaimView[] {
  const views: ClaimView[] = [];
  const revocations = new Map<string, Set<string>>(); // claim record_id -> publishers
  for (const c of claims) {
    if (c.record.kind !== 'revocation' || !c.record.claim_id) continue;
    if (c.sign_state !== 'signed') continue;
    const set = revocations.get(c.record.claim_id) ?? new Set<string>();
    set.add(c.publisher_id);
    revocations.set(c.record.claim_id, set);
  }

  for (const c of claims) {
    if (c.record.kind !== 'claim') continue;
    const r = c.record;
    const identity = claimantIdentityKey(r.claimant, c.publisher_id);
    const reasons: string[] = [];
    let grade: ClaimGrade;

    const revokedBy = revocations.get(r.record_id);
    if (revokedBy && revokedBy.has(c.publisher_id)) {
      grade = 'revoked';
    } else if (c.sign_state === 'unsigned') {
      grade = 'unsigned_claim';
    } else if (c.sign_state === 'invalid') {
      // invalid 文件不会入库；防御性处理：不评为 verified
      grade = 'unsigned_claim';
      reasons.push('file_invalid');
    } else {
      const pos = r.author_position ?? 0;
      const candidates: Author[] = [];
      for (const e of entries) {
        if (e.paper_id !== r.paper_id) continue;
        const a = (e.entry.authors ?? [])[pos - 1];
        if (a) candidates.push(a);
      }
      const hasEvidence = evidenceVerifiable(r.evidence, r, c.repo_url);
      const matched = candidates.some((a) => authorsMatch(r.claimant, a));
      if (!hasEvidence) {
        grade = 'self_asserted';
      } else if (candidates.length === 0) {
        grade = 'claim_mismatch';
        reasons.push('no_matching_entry');
      } else if (!matched) {
        grade = 'claim_mismatch';
      } else {
        grade = 'verified';
      }
    }
    if (r.author_position) {
      // author_position 越界也归 claim_mismatch（在 candidates 为空分支已处理）
    }
    views.push({ record: r, publisher_id: c.publisher_id, repo_url: c.repo_url, grade, identity_key: identity, reasons });
  }

  // 冲突：同一 (paper_id, author_position) 被两个不同身份键认领
  const byPos = new Map<string, ClaimView[]>();
  for (const v of views) {
    if (v.grade === 'revoked') continue;
    const key = `${v.record.paper_id}#${v.record.author_position}`;
    const arr = byPos.get(key) ?? [];
    arr.push(v);
    byPos.set(key, arr);
  }
  for (const arr of byPos.values()) {
    const identities = new Set(arr.map((v) => v.identity_key));
    if (identities.size > 1) {
      for (const v of arr) {
        if (v.grade !== 'revoked' && v.grade !== 'unsigned_claim') {
          v.grade = 'conflict';
          v.reasons.push('multi_claim');
        }
      }
    }
  }
  return views;
}

export function isVerifiedView(v: ClaimView): boolean {
  return v.grade === 'verified';
}

/** 某论文实体（别名集合）的已认证作者身份键（ORCID 优先，否则账号 host:username）。 */
export function verifiedAuthorKeys(views: ClaimView[], aliasIds: string[]): string[] {
  const ids = new Set(aliasIds);
  const keys = new Set<string>();
  for (const v of views) {
    if (v.grade !== 'verified') continue;
    if (!v.record.paper_id || !ids.has(v.record.paper_id)) continue;
    keys.add(v.identity_key);
  }
  return [...keys];
}
