import { authorsMatch, nowUtc, ulid, validateOrcid, type Author, type ClaimRecord, type ClaimsFile, type Evidence } from '@opp/core';

/** 发布表单的作者输入：每行一位，写作「姓名 | ORCID」（ORCID 可省）。 */
export interface AuthorInput {
  name: string;
  orcid?: string;
}

/**
 * 解析作者输入：按行（也认 `;` / `；`）拆；每行可用 `|` 拆出 ORCID。
 * 老写法（整行用逗号分隔多位作者）仍兼容：一行里没 `|` 才按逗号拆。
 */
export function parseAuthorsInput(text: string): AuthorInput[] {
  const out: AuthorInput[] = [];
  for (const rawLine of text.split(/\r?\n|;|；/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const pieces = line.includes('|') ? [line] : line.split(/[,，]/);
    for (const piece of pieces) {
      const [namePart, orcidPart] = piece.split('|').map((s) => s.trim());
      const name = (namePart ?? '').trim();
      if (!name) continue;
      const orcid = orcidPart && validateOrcid(orcidPart) ? orcidPart : undefined;
      out.push(orcid ? { name, orcid } : { name });
    }
  }
  return out;
}

/** 作者输入 → 条目里的 authors[]（顺序即 author_position，从 1 起）。 */
export function authorsFromInput(text: string): Author[] {
  return parseAuthorsInput(text).map((a) => (a.orcid ? { name: a.name, orcid: a.orcid } : { name: a.name }));
}

export interface ClaimInput {
  /** 论文实体主条目的 paper_id */
  paperId: string;
  /** 认领的作者位，从 1 起 */
  authorPosition: number;
  claimantName: string;
  claimantOrcid?: string;
  claimantAccounts?: { host: string; username: string }[];
  evidence?: Evidence[];
  now?: string;
}

/** 由认领人资料生成默认证据（有 ORCID → orcid_record；有账号 → account_file）。 */
export function defaultEvidence(input: { orcid?: string; accounts?: { host: string; username: string }[]; recordId?: string }): Evidence[] {
  const out: Evidence[] = [];
  if (input.orcid) out.push({ type: 'orcid_record', url: `https://orcid.org/${input.orcid}` });
  for (const a of input.accounts ?? []) {
    if (!a.host || !a.username) continue;
    out.push({ type: 'account_file', url: `https://${a.host}/${a.username}`, record_id: input.recordId });
  }
  return out;
}

export function buildClaimRecord(i: ClaimInput): ClaimRecord {
  const now = i.now ?? nowUtc();
  const rec: ClaimRecord = {
    record_id: 'c_' + ulid(),
    kind: 'claim',
    paper_id: i.paperId,
    author_position: i.authorPosition,
    claimant: {
      name: i.claimantName.trim() || undefined,
      ...(i.claimantOrcid ? { orcid: i.claimantOrcid } : {}),
      ...(i.claimantAccounts?.length ? { accounts: i.claimantAccounts } : {}),
    },
    evidence: i.evidence ?? defaultEvidence({ orcid: i.claimantOrcid, accounts: i.claimantAccounts }),
    created_at: now,
  };
  return rec;
}

export const DISPUTE_SUBJECTS = ['unauthorized_publication', 'wrong_metadata', 'duplicate', 'false_claim', 'other'] as const;
export type DisputeSubject = (typeof DISPUTE_SUBJECTS)[number];

export interface DisputeInput {
  paperId: string;
  subject: DisputeSubject;
  statement: string;
  targetRecordId?: string;
  claimantName?: string;
  claimantOrcid?: string;
  now?: string;
}

export function buildDisputeRecord(i: DisputeInput): ClaimRecord {
  return {
    record_id: 'd_' + ulid(),
    kind: 'dispute',
    paper_id: i.paperId,
    subject: i.subject,
    statement: i.statement.trim().slice(0, 2000),
    ...(i.targetRecordId ? { target_record_id: i.targetRecordId } : {}),
    claimant: {
      ...(i.claimantName ? { name: i.claimantName } : {}),
      ...(i.claimantOrcid ? { orcid: i.claimantOrcid } : {}),
    },
    created_at: i.now ?? nowUtc(),
  };
}

export function buildRevocationRecord(claimId: string, now: string = nowUtc()): ClaimRecord {
  return { record_id: 'v_' + ulid(), kind: 'revocation', claim_id: claimId, created_at: now };
}

/** 把新记录并入远端 claims.json（按 record_id 去重，本地新记录覆盖同 id）。 */
export function mergeClaims(remoteText: string | null, publisherId: string, records: ClaimRecord[], now: string = nowUtc()): ClaimsFile {
  let base: ClaimsFile = { schema: 'opp.claims/1.0.0', id: publisherId, issued_at: now, records: [] };
  if (remoteText) {
    try {
      const parsed = JSON.parse(remoteText) as ClaimsFile;
      if (parsed && parsed.schema === 'opp.claims/1.0.0' && Array.isArray(parsed.records)) base = parsed;
    } catch {
      /* 远端损坏时以空文件为底 */
    }
  }
  const byId = new Map<string, ClaimRecord>();
  for (const r of base.records) byId.set(r.record_id, r);
  for (const r of records) byId.set(r.record_id, r);
  return { ...base, id: publisherId, issued_at: now, records: [...byId.values()] };
}

/** 提交前检查认领人与作者位是否对得上（对不上仍可提交，但会被评为 claim_mismatch）。 */
export function claimantMatchesAuthor(claimant: { name?: string; orcid?: string; accounts?: { host: string; username: string }[] }, author: Author | undefined): boolean {
  return authorsMatch(claimant, author);
}

/** 把一条 claim 记录对应的作者位（1 起）找出来；只对 kind === 'claim' 有意义。 */
export function claimPositionLabel(rec: ClaimRecord): string {
  return rec.author_position ? `#${rec.author_position}` : '';
}

/** 把「github.com/yourname」这类输入解析成 { host, username }（认领弹层用）。 */
export function parseAccountLines(text: string): { host: string; username: string }[] {
  const out: { host: string; username: string }[] = [];
  for (const raw of text.split(/\r?\n|,|，/)) {
    const line = raw.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
    if (!line) continue;
    const parts = line.split('/').filter(Boolean);
    if (parts.length < 2) continue;
    out.push({ host: parts[0].toLowerCase(), username: parts.slice(1).join('/') });
  }
  return out;
}
