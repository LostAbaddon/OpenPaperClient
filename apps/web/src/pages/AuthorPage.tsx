import { useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { AppBar, Badge, EmptyState, PaperCard, Working } from '../components/ui';
import { useApp } from '../lib/state';
import { usePagedList } from '../lib/paging';
import { authorNameOf, papersOfAuthor } from '../lib/authors';

/** 作者页（docs/09 §1、docs/11 §4 的无障碍条目）：已认证作者名下的论文与屏蔽入口。 */
export function AuthorPage() {
  const { authorKey } = useParams();
  const { view, t, addBlock, toast } = useApp();
  const [blocking, setBlocking] = useState(false);
  const key = useMemo(() => (authorKey ? decodeURIComponent(authorKey) : ''), [authorKey]);
  const papers = useMemo(() => papersOfAuthor(view, key), [view, key]);
  const name = useMemo(() => authorNameOf(view, key), [view, key]);
  const page = usePagedList(papers, key);

  return (
    <>
      <AppBar title={t('author.title')} back />
      <main className="app-main">
        <div className="card">
          <div className="row">
            <h2 style={{ margin: 0 }}>{name}</h2>
            <Badge tone="ok">{t('author.verified')}</Badge>
          </div>
          <div className="faint mono" style={{ marginTop: 4 }}>
            {t('author.identityKey')}: {key}
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <span className="faint">
              {t('author.papers')} · {papers.length}
            </span>
            <button
              className="btn small danger"
              style={{ marginLeft: 'auto' }}
              disabled={blocking}
              aria-busy={blocking}
              onClick={async () => {
                setBlocking(true);
                try {
                  await addBlock('author', key, name);
                  toast(t('toast.saved'));
                } catch {
                  toast(t('error.GENERIC'));
                } finally {
                  setBlocking(false);
                }
              }}
            >
              {blocking ? <Working /> : t('author.block')}
            </button>
          </div>
        </div>

        {papers.length === 0 ? (
          <EmptyState title={t('author.empty')} />
        ) : (
          <>
            <ul className="feed-list">
              {page.shown.map((p) => (
                <li key={p.entity_id}>
                  <PaperCard paper={p} />
                </li>
              ))}
            </ul>
            {page.hasMore && <div ref={page.sentinelRef} className="feed-sentinel" aria-hidden="true" />}
          </>
        )}
      </main>
    </>
  );
}
