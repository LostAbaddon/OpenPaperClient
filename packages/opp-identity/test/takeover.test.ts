import { describe, expect, it } from 'vitest';
import { makePaperId, signFile, verifyFile, verifyPublisher, type ClaimRecord, type ClaimsFile, type Entry, type PapersFile, type ReviewRecord, type ReviewsFile } from '@opp/core';
import { buildPublisher, buildTakeoverFiles, generateLocalKey } from '../src/index';

const NOW = '2026-12-24T20:00:00Z';
const LATER = '2026-12-24T21:00:00Z';

describe('接管仓库（buildTakeoverFiles）', () => {
  it('用本机身份重签 .opp/ 四个文件：可验签、id 一致，已有内容原样保留', () => {
    const oldKey = generateLocalKey();
    const oldPublisher = buildPublisher(oldKey, { displayName: 'Old Publisher', now: NOW });
    const entry: Entry = {
      entry_id: 'e_old',
      paper_id: '',
      title: 'Old paper',
      authors: [{ name: 'A' }],
      published_at: NOW,
      publisher_role: 'author',
      categories: ['cs.AI'],
    };
    entry.paper_id = makePaperId(entry);
    const review: ReviewRecord = { review_id: 'r_1', paper_id: entry.paper_id, rating: 8, created_at: NOW };
    const claim: ClaimRecord = {
      record_id: 'c_1',
      kind: 'claim',
      paper_id: entry.paper_id,
      author_position: 1,
      claimant: { name: 'A' },
      evidence: [{ type: 'orcid_record', url: 'https://orcid.org/0000-0001-2345-6789' }],
      created_at: NOW,
    };
    const papers: PapersFile = signFile({ schema: 'opp.papers/1.0.0', id: oldKey.keyId, issued_at: NOW, entries: [entry] }, oldKey.privateKey, oldKey.keyId);
    const reviews: ReviewsFile = signFile({ schema: 'opp.reviews/1.0.0', id: oldKey.keyId, issued_at: NOW, reviews: [review] }, oldKey.privateKey, oldKey.keyId);
    const claims: ClaimsFile = signFile({ schema: 'opp.claims/1.0.0', id: oldKey.keyId, issued_at: NOW, records: [claim] }, oldKey.privateKey, oldKey.keyId);
    expect(oldPublisher.id).toBe(oldKey.keyId);

    const newKey = generateLocalKey();
    const out = buildTakeoverFiles(
      newKey,
      'New Publisher',
      { papers: JSON.stringify(papers), reviews: JSON.stringify(reviews), claims: JSON.stringify(claims) },
      LATER,
    );

    expect(out.publisher.id).toBe(newKey.keyId);
    expect(out.publisher.display_name).toBe('New Publisher');
    expect(verifyPublisher(out.publisher).status).toBe('signed');
    expect(out.files.map((f) => f.path)).toEqual(['.opp/publisher.json', '.opp/papers.json', '.opp/reviews.json', '.opp/claims.json']);

    for (const f of out.files.slice(1)) {
      const parsed = JSON.parse(f.content) as { id: string; issued_at: string };
      expect(parsed.id).toBe(newKey.keyId);
      expect(parsed.issued_at).toBe(LATER);
      expect(verifyFile(parsed as never, out.publisher).status).toBe('signed');
    }
    expect((JSON.parse(out.files[1].content) as PapersFile).entries).toEqual([entry]);
    expect((JSON.parse(out.files[2].content) as ReviewsFile).reviews).toEqual([review]);
    expect((JSON.parse(out.files[3].content) as ClaimsFile).records).toEqual([claim]);
    // 旧身份的签名不在新身份 keys[] 里 → 不再有效（身份已换）
    expect(verifyFile(papers, out.publisher).status).toBe('invalid');
  });

  it('远端文件缺失或坏掉时退到空骨架，仍然可验签', () => {
    const key = generateLocalKey();
    const out = buildTakeoverFiles(
      key,
      'P',
      { papers: '{bad json', reviews: null, claims: '{"schema":"wrong/1.0.0","id":"k_x","issued_at":"2026-01-01T00:00:00Z","records":[]}' },
      LATER,
    );
    const papers = JSON.parse(out.files[1].content) as PapersFile;
    const reviews = JSON.parse(out.files[2].content) as ReviewsFile;
    const claims = JSON.parse(out.files[3].content) as ClaimsFile;
    expect(papers.entries).toEqual([]);
    expect(reviews.reviews).toEqual([]);
    expect(claims.records).toEqual([]);
    for (const f of [papers, reviews, claims]) {
      expect(f.id).toBe(key.keyId);
      expect(verifyFile(f, out.publisher).status).toBe('signed');
    }
  });
});
