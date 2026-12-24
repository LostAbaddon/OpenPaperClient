import { CONTENT_MAX_ITEMS, contentProblems } from './content';
import { validateOrcid } from './orcid';
import { isValidPaperId } from './paperid';
import { isRfc3339Utc } from './util';
import type {
  ClaimRecord,
  ClaimsFile,
  Entry,
  PapersFile,
  ReviewRecord,
  ReviewsFile,
  ValidationError,
  Version,
} from './types';

export interface PapersValidation {
  ok: boolean;
  errors: ValidationError[];
  validEntries: Entry[];
  rejected: { index: number; entry_id?: string; errors: ValidationError[] }[];
}

export interface ReviewsValidation {
  ok: boolean;
  errors: ValidationError[];
  validReviews: ReviewRecord[];
}

export interface ClaimsValidation {
  ok: boolean;
  errors: ValidationError[];
  validRecords: ClaimRecord[];
}

const VERSION_STAGES = new Set(['preprint', 'published', 'revised', 'other']);
const STATUSES = new Set(['active', 'retracted', 'withdrawn']);
const CLAIM_KINDS = new Set(['claim', 'revocation', 'dispute', 'affiliation']);
const DISPUTE_SUBJECTS = new Set(['unauthorized_publication', 'wrong_metadata', 'duplicate', 'false_claim', 'other']);
const PUBLISHER_ROLES = new Set(['author', 'representative', 'third_party']);
const ORCID_RE = /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/;

function err(list: ValidationError[], path: string, code: string, message?: string) {
  list.push({ path, code, message });
}

export function validateVersion(v: Version, path: string, errors: ValidationError[]): void {
  if (!v || typeof v !== 'object') {
    err(errors, path, 'FIELD_TYPE');
    return;
  }
  if (!VERSION_STAGES.has(v.stage as string)) err(errors, `${path}.stage`, 'VERSION_STAGE');
  const hasId = Boolean(v.doi || v.arxiv || v.url);
  if (!hasId) err(errors, path, 'VERSION_IDENT');
  if (v.published_at !== undefined && !isRfc3339Utc(v.published_at)) err(errors, `${path}.published_at`, 'TIME_FORMAT');
  if (v.doi !== undefined && typeof v.doi !== 'string') err(errors, `${path}.doi`, 'FIELD_TYPE');
  if (v.arxiv !== undefined && typeof v.arxiv !== 'string') err(errors, `${path}.arxiv`, 'FIELD_TYPE');
  if (v.url !== undefined && typeof v.url !== 'string') err(errors, `${path}.url`, 'FIELD_TYPE');
}

/** 单个条目校验（协议 §8.2 清单的 2–7 条）。返回该条目的错误列表。 */
export function validateEntry(e: Entry): ValidationError[] {
  const errors: ValidationError[] = [];
  if (!e || typeof e !== 'object') {
    err(errors, '', 'FIELD_TYPE');
    return errors;
  }
  if (typeof e.entry_id !== 'string' || !e.entry_id.trim()) err(errors, 'entry_id', 'FIELD_MISSING');
  if (typeof e.paper_id !== 'string' || !isValidPaperId(e.paper_id)) err(errors, 'paper_id', 'FIELD_TYPE');
  if (typeof e.title !== 'string' || !e.title.trim()) err(errors, 'title', 'FIELD_MISSING');
  if (!isRfc3339Utc(e.published_at)) err(errors, 'published_at', 'TIME_FORMAT');
  if (!PUBLISHER_ROLES.has(e.publisher_role)) err(errors, 'publisher_role', 'FIELD_TYPE');

  if (!Array.isArray(e.authors) || e.authors.length === 0) {
    err(errors, 'authors', 'FIELD_MISSING');
  } else {
    e.authors.forEach((a, i) => {
      if (!a || typeof a.name !== 'string' || !a.name.trim()) err(errors, `authors[${i}].name`, 'FIELD_MISSING');
      if (a?.orcid !== undefined) {
        if (typeof a.orcid !== 'string' || !ORCID_RE.test(a.orcid) || !validateOrcid(a.orcid)) {
          err(errors, `authors[${i}].orcid`, 'AUTHOR_ORCID');
        }
      }
      if (a?.ror !== undefined && (typeof a.ror !== 'string' || !/^https?:\/\//.test(a.ror))) {
        err(errors, `authors[${i}].ror`, 'ROR_URL');
      }
      if (a?.identities !== undefined) {
        if (!Array.isArray(a.identities)) err(errors, `authors[${i}].identities`, 'FIELD_TYPE');
        else
          a.identities.forEach((id, j) => {
            if (!id || typeof id.host !== 'string' || typeof id.username !== 'string') {
              err(errors, `authors[${i}].identities[${j}]`, 'FIELD_TYPE');
            }
          });
      }
    });
  }

  if (!Array.isArray(e.categories) || e.categories.length === 0) {
    err(errors, 'categories', 'CATEGORIES');
  } else {
    e.categories.forEach((c, i) => {
      if (typeof c !== 'string' || !c.trim()) err(errors, `categories[${i}]`, 'CATEGORIES');
    });
  }

  if (e.versions !== undefined) {
    if (!Array.isArray(e.versions)) err(errors, 'versions', 'FIELD_TYPE');
    else e.versions.forEach((v, i) => validateVersion(v, `versions[${i}]`, errors));
  }

  const status = e.status ?? 'active';
  if (!STATUSES.has(status)) err(errors, 'status', 'STATUS');
  if (status !== 'active') {
    if (!isRfc3339Utc(e.status_changed_at)) err(errors, 'status_changed_at', 'STATUS');
  }
  if (e.status_reason !== undefined && (typeof e.status_reason !== 'string' || e.status_reason.length > 1000)) {
    err(errors, 'status_reason', 'STATUS');
  }
  if (e.year !== undefined && (typeof e.year !== 'number' || !Number.isInteger(e.year))) err(errors, 'year', 'FIELD_TYPE');
  if (e.contents !== undefined) {
    if (!Array.isArray(e.contents)) err(errors, 'contents', 'FIELD_TYPE');
    else if (e.contents.length > CONTENT_MAX_ITEMS) err(errors, 'contents', 'CONTENT_MAX');
    else {
      e.contents.forEach((c, i) => {
        for (const p of contentProblems(c, e.entry_id)) err(errors, `contents[${i}]${p === 'FIELD_TYPE' ? '' : '.' + p}`, p === 'FIELD_TYPE' ? 'FIELD_TYPE' : 'CONTENT_' + p.toUpperCase());
      });
    }
  }
  if (e.identifiers !== undefined && (typeof e.identifiers !== 'object' || e.identifiers === null)) {
    err(errors, 'identifiers', 'FIELD_TYPE');
  }
  return errors;
}

export function validatePapersFile(file: PapersFile): PapersValidation {
  const errors: ValidationError[] = [];
  const validEntries: Entry[] = [];
  const rejected: { index: number; entry_id?: string; errors: ValidationError[] }[] = [];

  if (!file || typeof file !== 'object') {
    err(errors, '', 'SCHEMA');
    return { ok: false, errors, validEntries, rejected };
  }
  if (file.schema !== 'opp.papers/1.0.0') err(errors, 'schema', 'SCHEMA');
  if (typeof file.id !== 'string' || !file.id) err(errors, 'id', 'FIELD_MISSING');
  if (!isRfc3339Utc(file.issued_at)) err(errors, 'issued_at', 'TIME_FORMAT');
  if (!Array.isArray(file.entries)) {
    err(errors, 'entries', 'FIELD_MISSING');
    return { ok: false, errors, validEntries, rejected };
  }
  const seenEntryIds = new Set<string>();
  file.entries.forEach((e, i) => {
    const eErrors = validateEntry(e);
    if (e && typeof e.entry_id === 'string') {
      if (seenEntryIds.has(e.entry_id)) eErrors.push({ path: 'entry_id', code: 'ENTRY_ID_DUP' });
      seenEntryIds.add(e.entry_id);
    }
    if (eErrors.length) rejected.push({ index: i, entry_id: e?.entry_id, errors: eErrors });
    else validEntries.push(e);
  });
  for (const r of rejected) for (const e of r.errors) errors.push({ path: `entries[${r.index}].${e.path}`, code: e.code });
  const fileLevelOk = !errors.some((e) => !e.path.startsWith('entries['));
  return { ok: errors.length === 0, errors, validEntries, rejected };
}

export function validateReviewRecord(r: ReviewRecord, seenIds: Set<string>): ValidationError[] {
  const errors: ValidationError[] = [];
  if (!r || typeof r !== 'object') {
    err(errors, '', 'FIELD_TYPE');
    return errors;
  }
  if (typeof r.review_id !== 'string' || !r.review_id.trim()) err(errors, 'review_id', 'FIELD_MISSING');
  else if (seenIds.has(r.review_id)) err(errors, 'review_id', 'REVIEW_ID_DUP');
  if (!isValidPaperId(r.paper_id)) err(errors, 'paper_id', 'FIELD_TYPE');
  if (!isRfc3339Utc(r.created_at)) err(errors, 'created_at', 'TIME_FORMAT');
  if (r.rating !== undefined) {
    if (!Number.isInteger(r.rating) || r.rating < 0 || r.rating > 10) err(errors, 'rating', 'RATING_RANGE');
  }
  if (r.comment !== undefined) {
    if (typeof r.comment !== 'string' || r.comment.length > 4000) err(errors, 'comment', 'REVIEW_EMPTY');
  }
  if (!r.withdraws) {
    if (r.rating === undefined && (r.comment === undefined || !r.comment.trim())) {
      err(errors, '', 'REVIEW_EMPTY');
    }
  } else {
    if (r.rating !== undefined || r.comment !== undefined) err(errors, 'withdraws', 'FIELD_TYPE');
  }
  return errors;
}

export function validateReviewsFile(file: ReviewsFile): ReviewsValidation {
  const errors: ValidationError[] = [];
  const validReviews: ReviewRecord[] = [];
  if (!file || typeof file !== 'object') {
    err(errors, '', 'SCHEMA');
    return { ok: false, errors, validReviews };
  }
  if (file.schema !== 'opp.reviews/1.0.0') err(errors, 'schema', 'SCHEMA');
  if (typeof file.id !== 'string' || !file.id) err(errors, 'id', 'FIELD_MISSING');
  if (!isRfc3339Utc(file.issued_at)) err(errors, 'issued_at', 'TIME_FORMAT');
  if (!Array.isArray(file.reviews)) {
    err(errors, 'reviews', 'FIELD_MISSING');
    return { ok: false, errors, validReviews };
  }
  const seen = new Set<string>();
  file.reviews.forEach((r, i) => {
    const rErrors = validateReviewRecord(r, seen);
    if (r && typeof r.review_id === 'string') seen.add(r.review_id);
    if (rErrors.length) for (const e of rErrors) errors.push({ path: `reviews[${i}].${e.path}`, code: e.code });
    else validReviews.push(r);
  });
  return { ok: errors.length === 0, errors, validReviews };
}

export function validateClaimsFile(file: ClaimsFile, ctx: { issuerKind?: 'individual' | 'organization' } = {}): ClaimsValidation {
  const errors: ValidationError[] = [];
  const validRecords: ClaimRecord[] = [];
  if (!file || typeof file !== 'object') {
    err(errors, '', 'SCHEMA');
    return { ok: false, errors, validRecords };
  }
  if (file.schema !== 'opp.claims/1.0.0') err(errors, 'schema', 'SCHEMA');
  if (typeof file.id !== 'string' || !file.id) err(errors, 'id', 'FIELD_MISSING');
  if (!isRfc3339Utc(file.issued_at)) err(errors, 'issued_at', 'TIME_FORMAT');
  if (!Array.isArray(file.records)) {
    err(errors, 'records', 'FIELD_MISSING');
    return { ok: false, errors, validRecords };
  }
  const seen = new Set<string>();
  file.records.forEach((r, i) => {
    const rErrors: ValidationError[] = [];
    const p = `records[${i}]`;
    if (!r || typeof r !== 'object') {
      err(rErrors, '', 'FIELD_TYPE');
    } else {
      if (typeof r.record_id !== 'string' || !r.record_id.trim()) err(rErrors, 'record_id', 'FIELD_MISSING');
      else if (seen.has(r.record_id)) err(rErrors, 'record_id', 'FIELD_TYPE');
      else seen.add(r.record_id);
      if (!CLAIM_KINDS.has(r.kind)) err(rErrors, 'kind', 'CLAIM_KIND');
      if (!isRfc3339Utc(r.created_at)) err(rErrors, 'created_at', 'TIME_FORMAT');
      if (r.kind === 'claim') {
        if (!isValidPaperId(r.paper_id)) err(rErrors, 'paper_id', 'FIELD_MISSING');
        if (!r.claimant || typeof r.claimant !== 'object') err(rErrors, 'claimant', 'FIELD_MISSING');
        else if (r.claimant.orcid !== undefined && (typeof r.claimant.orcid !== 'string' || !validateOrcid(r.claimant.orcid))) {
          err(rErrors, 'claimant.orcid', 'AUTHOR_ORCID');
        }
        if (!Number.isInteger(r.author_position) || (r.author_position as number) < 1) err(rErrors, 'author_position', 'CLAIM_POSITION');
      } else if (r.kind === 'revocation') {
        if (typeof r.claim_id !== 'string' || !r.claim_id) err(rErrors, 'claim_id', 'FIELD_MISSING');
      } else if (r.kind === 'dispute') {
        if (!isValidPaperId(r.paper_id)) err(rErrors, 'paper_id', 'FIELD_MISSING');
        if (!DISPUTE_SUBJECTS.has(r.subject as string)) err(rErrors, 'subject', 'CLAIM_KIND');
        if (typeof r.statement !== 'string' || !r.statement.trim()) err(rErrors, 'statement', 'FIELD_MISSING');
      } else if (r.kind === 'affiliation') {
        if (!r.person || typeof r.person !== 'object' || (!r.person.orcid && !r.person.name && !(r.person.accounts ?? []).length)) {
          err(rErrors, 'person', 'FIELD_MISSING');
        }
        if (ctx.issuerKind !== 'organization') err(rErrors, 'kind', 'CLAIM_KIND');
      }
    }
    if (rErrors.length) for (const e of rErrors) errors.push({ path: `${p}.${e.path}`, code: e.code });
    else validRecords.push(r);
  });
  return { ok: errors.length === 0, errors, validRecords };
}
