import { signFile, toBase64Url, type ClaimsFile, type PapersFile, type PublisherFile, type PublisherKey, type ReviewsFile, type Sig } from '@opp/core';
import type { LocalKey } from './device';

export interface NewIdentityOptions {
  displayName: string;
  kind?: 'individual' | 'organization';
  now: string;
  contact?: { url?: string | null; email?: string | null };
  organization?: { ror: string | null; domains: string[]; verification_url?: string };
}

/** 首次生成身份：publisher.json 的 keys[0] 是这把新钥，id = keys[0].key_id。 */
export function buildPublisher(key: LocalKey, opts: NewIdentityOptions): PublisherFile {
  const pub: PublisherKey = {
    key_id: key.keyId,
    alg: 'Ed25519',
    public_key: toBase64Url(key.publicKey),
    valid_from: opts.now,
    valid_until: null,
  };
  const base: PublisherFile = {
    schema: 'opp.publisher/1.0.0',
    id: key.keyId,
    kind: opts.kind ?? 'individual',
    display_name: opts.displayName,
    issued_at: opts.now,
    keys: [pub],
    rotations: [],
    revoked_keys: [],
  };
  if (opts.contact) base.contact = opts.contact;
  if (opts.organization) base.organization = opts.organization;
  return signFile(base, key.privateKey, key.keyId);
}

/** 修改显示名等可编辑字段（不改动 keys / rotations / revoked_keys），重签。 */
export function updatePublisher(publisher: PublisherFile, signer: LocalKey, patch: Partial<Pick<PublisherFile, 'display_name' | 'contact' | 'kind' | 'organization'>>, now: string): PublisherFile {
  const next: PublisherFile = { ...publisher, ...patch, issued_at: now };
  delete (next as { sig?: Sig }).sig;
  return signFile(next, signer.privateKey, signer.keyId);
}

/** 空仓库初始化用的三份空文件（papers / reviews / claims），由本机身份签名。 */
export function emptySkeletonFiles(key: LocalKey, issuedAt: string) {
  const id = key.keyId;
  const papers: PapersFile = signFile<PapersFile>({ schema: 'opp.papers/1.0.0', id, issued_at: issuedAt, entries: [] }, key.privateKey, key.keyId);
  const reviews: ReviewsFile = signFile<ReviewsFile>({ schema: 'opp.reviews/1.0.0', id, issued_at: issuedAt, reviews: [] }, key.privateKey, key.keyId);
  const claims: ClaimsFile = signFile<ClaimsFile>({ schema: 'opp.claims/1.0.0', id, issued_at: issuedAt, records: [] }, key.privateKey, key.keyId);
  return { papers, reviews, claims };
}
