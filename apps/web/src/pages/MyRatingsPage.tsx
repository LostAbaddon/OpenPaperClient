import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppBar, Badge, EmptyState, Working } from '../components/ui';
import { useApp } from '../lib/state';
import { relativeTime } from '../lib/view';

/** 我的评分与评论（docs/09 §1 的「我的」入口之一）：列出我在各论文上留下的评分与评论。 */
export function MyRatingsPage() {
  const { view, t, lang, now, withdraw, myRepo, toast, requireUnlock } = useApp();
  const [busyId, setBusyId] = useState<string | null>(null);
  const canWrite = !!myRepo;
  const rated = useMemo(
    () => view.papers.filter((p) => p.myRating !== null || (p.myComment && p.myComment.length > 0)),
    [view],
  );

  return (
    <>
      <AppBar title={t('me.ratings')} back />
      <main className="app-main">
        {rated.length === 0 ? (
          <EmptyState title={t('me.ratings.empty')} desc={t('me.ratings.empty.desc')} />
        ) : (
          <div style={{ display: 'grid', gap: 12 }}>
            {rated.map((p) => (
              <div key={p.entity_id} className="card">
                <div className="row">
                  <Link to={`/paper/${encodeURIComponent(p.entity_id)}`} style={{ fontWeight: 600, textDecoration: 'none' }}>
                    {p.title}
                  </Link>
                  {p.pending && <Badge tone="warn">{t('common.pending')}</Badge>}
                  <span className="faint" style={{ marginLeft: 'auto' }}>
                    {relativeTime(p.anchor, now, lang)}
                  </span>
                </div>
                <div className="row" style={{ marginTop: 8 }}>
                  {p.myRating !== null && <Badge tone="accent">{p.myRating} / 10</Badge>}
                  {p.myRating !== null && canWrite && (
                    <button
                      className="btn small ghost"
                      disabled={busyId !== null}
                      aria-busy={busyId === p.entity_id}
                      onClick={async () => {
                        const k = await requireUnlock();
                        if (!k) return;
                        setBusyId(p.entity_id);
                        try {
                          await withdraw(p);
                          toast(t('toast.saved'));
                        } finally {
                          setBusyId(null);
                        }
                      }}
                    >
                      {busyId === p.entity_id ? <Working /> : t('paper.withdraw')}
                    </button>
                  )}
                </div>
                {p.myComment && <p style={{ whiteSpace: 'pre-wrap', margin: '8px 0 0' }}>{p.myComment}</p>}
              </div>
            ))}
          </div>
        )}
      </main>
    </>
  );
}
