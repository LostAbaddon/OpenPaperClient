import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AppBar, Badge, EmptyState, PaperBadges, RatingSlider, Working } from '../components/ui';
import { ClaimDialog, DisputeDialog } from '../components/ClaimDialogs';
import { contentFormatLabel, formatBytes } from '../lib/contents';
import { useApp } from '../lib/state';
import { formatScore, relativeTime } from '../lib/view';
import { verifiedKeyByPosition } from '../lib/authors';
import { buildRevocationRecord } from '../lib/claims';
import { submitClaims } from '../lib/repo';

export function PaperPage() {
  const { paperId } = useParams();
  const nav = useNavigate();
  const { view, t, lang, now, rate, comment, withdraw, addBlock, toast, myRepo, refreshSubscriptions, requireUnlock } = useApp();
  const entity = useMemo(() => {
    if (!paperId) return null;
    return view.byId.get(paperId) ?? view.byPaperId.get(paperId) ?? null;
  }, [view, paperId]);
  const [text, setText] = useState('');
  const [claimPos, setClaimPos] = useState<number | null>(null);
  const [disputeOpen, setDisputeOpen] = useState(false);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [ratingBusy, setRatingBusy] = useState(false);
  const [withdrawBusy, setWithdrawBusy] = useState(false);
  const [commentBusy, setCommentBusy] = useState(false);
  const [blocking, setBlocking] = useState<string | null>(null);
  useEffect(() => {
    setText('');
    setClaimPos(null);
    setDisputeOpen(false);
  }, [paperId]);

  if (!entity) {
    return (
      <>
        <AppBar title={t('app.name')} back />
        <main className="app-main">
          <EmptyState title={t('common.empty')} desc="" />
        </main>
      </>
    );
  }

  const verifiedNames = new Set(entity.verified_author_names);
  const verifiedPos = verifiedKeyByPosition(entity);
  // 有没有接入仓库决定能不能写；私钥是否解锁不在这里判断——点按钮时再要求解锁
  const hasRepo = !!myRepo;

  const doRate = async (v: number) => {
    if (!hasRepo) {
      toast(t('me.repo.none'));
      return;
    }
    const k = await requireUnlock();
    if (!k) return;
    setRatingBusy(true);
    try {
      await rate(entity, v);
      toast(t('paper.rated', { v }));
    } finally {
      setRatingBusy(false);
    }
  };

  const doBlock = async (kind: string, k: string, label?: string) => {
    setBlocking(kind + ':' + k);
    try {
      await addBlock(kind, k, label);
      toast(t('toast.saved'));
    } catch {
      toast(t('error.GENERIC'));
    } finally {
      setBlocking(null);
    }
  };

  return (
    <>
      <AppBar title={entity.categoryLabel || t('app.name')} back />
      <main className="app-main">
        <div className="detail-layout">
          <div>
            <h1 className="detail-title">{entity.title}</h1>
            <div className="row" style={{ gap: 6 }}>
              {entity.authors.map((a, i) => {
                const v = verifiedPos.get(i + 1);
                const verified = !!v || verifiedNames.has(a.name);
                return (
                  <span key={i} className="row" style={{ gap: 4 }}>
                    {v ? (
                      <Link
                        className="chip"
                        to={`/author/${encodeURIComponent(v.key)}`}
                        style={{ fontWeight: 600, textDecoration: 'none' }}
                      >
                        {a.name}
                        <span style={{ color: 'var(--ok)', marginLeft: 4 }}>✓</span>
                      </Link>
                    ) : (
                      <span className="chip" style={{ fontWeight: verified ? 600 : 400 }}>
                        {a.name}
                        {verified && <span style={{ color: 'var(--ok)', marginLeft: 4 }}>✓</span>}
                      </span>
                    )}
                    {!verified && hasRepo && (
                      <button
                        className="btn ghost small"
                        onClick={async () => {
                          const k = await requireUnlock();
                          if (k) setClaimPos(i + 1);
                        }}
                        data-testid={`claim-btn-${i + 1}`}
                      >
                        {t('paper.claim')}
                      </button>
                    )}
                  </span>
                );
              })}
            </div>
            <div className="chips" style={{ marginTop: 8 }}>
              {entity.categories.map((c, i) => (
                <span key={c + i} className={`chip${i === 0 ? ' main' : ''}`}>
                  {c}
                </span>
              ))}
            </div>
            <PaperBadges paper={entity} />
            {entity.contents.length > 0 && (
              <div className="row" style={{ marginTop: 12 }}>
                <Link className="btn primary" to={`/read/${encodeURIComponent(entity.entity_id)}`} data-testid="read-paper-btn">
                  {t('paper.read')}
                </Link>
              </div>
            )}
            <div className="paper-meta" style={{ marginTop: 12 }}>
              <span>
                {t('common.anchor')}: {relativeTime(entity.anchor, now, lang)} ({entity.anchor.slice(0, 10)})
              </span>
              {entity.flags.includes('date_unverified') && entity.first_seen && <span>F: {entity.first_seen.slice(0, 10)}</span>}
            </div>

            {entity.abstract && (
              <section className="detail-section">
                <h2>{t('paper.abstract')}</h2>
                <div className="detail-body">{entity.abstract}</div>
              </section>
            )}

            {entity.contents.length > 0 && (
              <section className="detail-section">
                <h2>{t('paper.body')}</h2>
                <ul className="list-reset">
                  {entity.contents.map((c, i) => (
                    <li key={(c.sha256 ?? c.path ?? '') + ':' + i}>
                      <Link
                        className="list-item body-link"
                        to={`/read/${encodeURIComponent(entity.entity_id)}?c=${i}`}
                        data-testid={`body-link-${i}`}
                      >
                        <span className="chip main">{contentFormatLabel(c.format)}</span>
                        <span className="grow body-file-name">{c.name ?? `#${i + 1}`}</span>
                        {typeof c.size === 'number' && <span className="faint">{formatBytes(c.size)}</span>}
                        <span className="faint" aria-hidden="true">
                          ↗
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {entity.versions.length > 0 && (
              <section className="detail-section">
                <h2>{t('paper.versions')}</h2>
                {entity.versions.map((v, i) => (
                  <div key={i} className="kv">
                    <span className="k">{v.stage}</span>
                    <span className="mono">{[v.doi && `doi:${v.doi}`, v.arxiv && `arXiv:${v.arxiv}`, v.url, v.venue].filter(Boolean).join(' · ')}</span>
                  </div>
                ))}
              </section>
            )}

            <section className="detail-section">
              <h2>{t('paper.sources')}</h2>
              {entity.sources.map((s) => (
                <div key={s.repo_url + s.entry_id} className="source-item">
                  <div className="row">
                    <strong>{s.publisher_name}</strong>
                    {s.sign_state === 'signed' ? <Badge tone="ok">signed</Badge> : s.sign_state === 'unsigned' ? <Badge tone="warn">{t('paper.badge.unsigned')}</Badge> : <Badge tone="danger">invalid</Badge>}
                    {s.removed && <Badge tone="danger">{t('paper.badge.removed')}</Badge>}
                    {s.status !== 'active' && <Badge tone="danger">{s.status}</Badge>}
                  </div>
                  <div className="faint">
                    {s.repo_url.replace(/^https?:\/\//, '')} · {relativeTime(s.anchor, now, lang)} · {s.role}
                  </div>
                </div>
              ))}
            </section>

            <section className="detail-section">
              <h2>{t('paper.claims')}</h2>
              {entity.claims.length === 0 && <p className="faint">{t('common.empty')}</p>}
              {entity.claims.map((c) => (
                <div key={c.record.record_id} className="kv">
                  <span className="k">
                    {c.record.claimant?.name ?? c.identity_key}
                    {c.record.kind === 'dispute' ? ` · ${c.record.subject ?? ''}` : c.record.author_position ? ` · #${c.record.author_position}` : ''}
                  </span>
                  <span className="row" style={{ gap: 6 }}>
                    <Badge tone={c.grade === 'verified' ? 'ok' : c.grade === 'claim_mismatch' || c.grade === 'conflict' || c.grade === 'dispute' ? 'warn' : 'muted'}>
                      {c.grade === 'verified'
                        ? t('paper.author.verified')
                        : c.grade === 'dispute'
                          ? t('paper.author.disputed')
                          : c.grade === 'self_asserted'
                            ? t('paper.selfAsserted')
                            : c.grade === 'revoked'
                              ? t('paper.claim.revoked')
                              : t('paper.claimMismatch')}
                    </Badge>
                    {myRepo && c.publisher_id === myRepo.publisher_id && c.record.kind === 'claim' && c.grade !== 'revoked' && (
                      <button
                        className="btn ghost small"
                        disabled={revoking === c.record.record_id}
                        aria-busy={revoking === c.record.record_id}
                        onClick={async () => {
                          if (!myRepo) return;
                          const k = await requireUnlock();
                          if (!k) return;
                          setRevoking(c.record.record_id);
                          try {
                            await submitClaims(myRepo, k, [buildRevocationRecord(c.record.record_id)]);
                            toast(t('paper.claim.revoked'));
                            await refreshSubscriptions();
                          } catch {
                            toast(t('error.GENERIC'));
                          } finally {
                            setRevoking(null);
                          }
                        }}
                      >
                        {revoking === c.record.record_id ? <Working /> : t('paper.claim.revoke')}
                      </button>
                    )}
                  </span>
                </div>
              ))}
            </section>

            <section className="detail-section">
              <h2>{t('paper.rating')}</h2>
              <RatingSlider value={entity.myRating ?? 5} onChange={doRate} label={t('paper.rating')} />
              <div className="row">
                <button className="btn small" disabled={!hasRepo || ratingBusy} onClick={() => doRate(5)}>
                  5
                </button>
                <button className="btn small" disabled={!hasRepo || ratingBusy} onClick={() => doRate(8)}>
                  8
                </button>
                <button className="btn small" disabled={!hasRepo || ratingBusy} onClick={() => doRate(10)}>
                  10
                </button>
                {ratingBusy && <Working />}
                {(entity.myRating !== null || entity.myComment) && (
                  <button
                    className="btn small danger"
                    disabled={!hasRepo || withdrawBusy}
                    aria-busy={withdrawBusy}
                    onClick={async () => {
                      const k = await requireUnlock();
                      if (!k) return;
                      setWithdrawBusy(true);
                      try {
                        await withdraw(entity);
                        toast(t('toast.saved'));
                      } finally {
                        setWithdrawBusy(false);
                      }
                    }}
                  >
                    {withdrawBusy ? <Working /> : t('paper.withdraw')}
                  </button>
                )}
              </div>
              <h2 style={{ marginTop: 20 }}>{t('paper.comment')}</h2>
              <textarea
                className="input"
                maxLength={4000}
                placeholder={t('paper.comment.placeholder')}
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
              <div className="row end" style={{ marginTop: 8 }}>
                <span className="faint">{text.length} / 4000</span>
                <button
                  className="btn primary"
                  disabled={!hasRepo || !text.trim() || commentBusy}
                  aria-busy={commentBusy}
                  onClick={async () => {
                    const k = await requireUnlock();
                    if (!k) return;
                    setCommentBusy(true);
                    try {
                      await comment(entity, text);
                      setText('');
                      toast(t('toast.saved'));
                    } finally {
                      setCommentBusy(false);
                    }
                  }}
                >
                  {commentBusy ? <Working /> : t('paper.submit')}
                </button>
              </div>
              {!hasRepo && <p className="faint">{t('me.repo.none.desc')}</p>}
            </section>
          </div>

          <aside>
            <div className="card">
              <h3 className="card-title">{t('paper.breakdown')}</h3>
              <div className="kv">
                <span className="k">{t('paper.breakdown.sigma')}</span>
                <span className="mono">{formatScore(entity.sigma * 10)}</span>
              </div>
              <div className="kv">
                <span className="k">{t('paper.breakdown.pi')}</span>
                <span className="mono">{formatScore(entity.pi * 10)}</span>
              </div>
              <div className="kv">
                <span className="k">{t('paper.breakdown.tau')}</span>
                <span className="mono">{formatScore(entity.tau * 10)}</span>
              </div>
              <div className="kv" style={{ borderTop: '1px solid var(--line)', marginTop: 6, paddingTop: 8 }}>
                <span className="k">{t('feed.score')}</span>
                <strong className="mono">{formatScore(entity.S * 10)}</strong>
              </div>
            </div>

            <div className="card">
              <h3 className="card-title">{t('paper.comment')}</h3>
              {entity.comments.length === 0 ? (
                <p className="faint">{t('paper.none')}</p>
              ) : (
                entity.comments.map((c, i) => (
                  <div key={i} className="source-item">
                    <div className="row">
                      <strong>{c.mine ? t('me.title') : c.reviewer}</strong>
                      {c.mine && entity.pending && <Badge tone="warn">{t('common.pending')}</Badge>}
                      <span className="faint" style={{ marginLeft: 'auto' }}>
                        {c.created_at ? relativeTime(c.created_at, now, lang) : ''}
                      </span>
                    </div>
                    <div style={{ whiteSpace: 'pre-wrap' }}>{c.text}</div>
                  </div>
                ))
              )}
            </div>

            <div className="card">
              <h3 className="card-title">{t('me.blocks')}</h3>
              <div style={{ display: 'grid', gap: 8 }}>
                <button
                  className="btn small"
                  disabled={blocking !== null}
                  aria-busy={blocking === 'paper:' + entity.entity_id}
                  onClick={() => doBlock('paper', entity.entity_id, entity.title)}
                >
                  {blocking === 'paper:' + entity.entity_id ? <Working /> : t('paper.blockPaper')}
                </button>
                {entity.verified_author_keys.map((k) => (
                  <button
                    key={k}
                    className="btn small"
                    disabled={blocking !== null}
                    aria-busy={blocking === 'author:' + k}
                    onClick={() => doBlock('author', k, k)}
                  >
                    {blocking === 'author:' + k ? <Working /> : `${t('paper.blockAuthor')} · ${k}`}
                  </button>
                ))}
                {entity.publisher_ids.map((p) => (
                  <button
                    key={p}
                    className="btn small"
                    disabled={blocking !== null}
                    aria-busy={blocking === 'publisher:' + p}
                    onClick={() => doBlock('publisher', p)}
                  >
                    {blocking === 'publisher:' + p ? <Working /> : `${t('paper.blockPublisher')} · ${p.slice(0, 12)}`}
                  </button>
                ))}
              </div>
            </div>
            <div className="card">
              <button
                className="btn ghost small"
                onClick={async () => {
                  const k = await requireUnlock();
                  if (k) setDisputeOpen(true);
                }}
                disabled={!hasRepo}
                data-testid="dispute-btn"
              >
                {t('paper.dispute')}
              </button>
            </div>
            <div className="card">
              <button className="btn ghost small" onClick={() => nav('/')}>
                ← {t('nav.feed')}
              </button>
            </div>
          </aside>
        </div>
      </main>
      {claimPos !== null && entity.authors[claimPos - 1] && <ClaimDialog entity={entity} position={claimPos} author={entity.authors[claimPos - 1]} onClose={() => setClaimPos(null)} />}
      {disputeOpen && <DisputeDialog entity={entity} onClose={() => setDisputeOpen(false)} />}
    </>
  );
}
