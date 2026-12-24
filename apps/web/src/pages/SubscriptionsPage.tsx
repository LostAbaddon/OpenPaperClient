import { useState } from 'react';
import { AppBar, Badge, BottomSheet, EmptyState, Spinner, SwipeRow, Working } from '../components/ui';
import { useApp } from '../lib/state';
import { api, ApiError } from '../lib/api';
import type { RawSubscription } from '../lib/view';

export function SubscriptionsPage() {
  const { snapshot, t, toast, refresh, refreshSubscriptions, offline, lang } = useApp();
  const [addOpen, setAddOpen] = useState(false);
  const [repoUrl, setRepoUrl] = useState('');
  const [scope, setScope] = useState({ papers: true, reviews: true });
  const [weight, setWeight] = useState(1);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [importUrl, setImportUrl] = useState('');
  const [preview, setPreview] = useState<{ items: { repo_url: string; scope: string; weight: number }[]; signed: boolean } | null>(null);
  const [selected, setSelected] = useState<Record<string, boolean>>({});

  const subs: RawSubscription[] = snapshot?.subscriptions ?? [];

  const errMsg = (e: unknown) => {
    const err = e as ApiError;
    const key = 'error.' + (err?.code ?? 'GENERIC');
    const msg = t(key);
    return msg === key ? err?.message || t('error.GENERIC') : msg;
  };

  const scopeValue = scope.papers && scope.reviews ? 'both' : scope.papers ? 'papers' : scope.reviews ? 'reviews' : null;

  async function add() {
    if (!repoUrl.trim() || !scopeValue) return;
    setBusy('add');
    setError(null);
    try {
      await api('/api/v1/subscriptions', { method: 'POST', body: { repo_url: repoUrl.trim(), scope: scopeValue, weight } });
      setAddOpen(false);
      setRepoUrl('');
      await refresh();
      toast(t('toast.saved'));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  async function toggleSub(s: RawSubscription) {
    setBusy('sub:' + s.id);
    try {
      await api(`/api/v1/subscriptions/${s.id}`, { method: 'PATCH', body: { enabled: !s.enabled } });
      await refresh();
    } catch (e) {
      toast(errMsg(e));
    } finally {
      setBusy(null);
    }
  }
  async function remove(s: RawSubscription) {
    setBusy('sub:' + s.id);
    try {
      await api(`/api/v1/subscriptions/${s.id}`, { method: 'DELETE' });
      await refresh();
    } catch (e) {
      toast(errMsg(e));
    } finally {
      setBusy(null);
    }
  }
  async function refreshOne(s: RawSubscription) {
    setBusy('sub:' + s.id);
    try {
      await api(`/api/v1/subscriptions/${s.id}/refresh`, { method: 'POST' });
      await refresh();
      toast(t('toast.synced'));
    } catch (e) {
      toast(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  async function doPreview() {
    setError(null);
    setBusy('preview');
    try {
      const p = await api<{ items: { repo_url: string; scope: string; weight: number }[]; signed: boolean }>('/api/v1/subscriptions/import/preview', { method: 'POST', body: { repo_url: importUrl.trim() } });
      setPreview(p);
      setSelected(Object.fromEntries(p.items.map((i) => [i.repo_url, true])));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }
  async function applyImport() {
    const items = (preview?.items ?? []).filter((i) => selected[i.repo_url]);
    setBusy('apply');
    try {
      await api('/api/v1/subscriptions/import/apply', { method: 'POST', body: { repo_url: importUrl.trim(), items } });
      setPreview(null);
      setImportUrl('');
      await refresh();
      toast(t('toast.saved'));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <AppBar
        title={t('sub.title')}
        right={
          <>
            <button
              className="iconbtn"
              aria-label={t('sub.refreshAll')}
              aria-busy={busy === 'all'}
              disabled={offline || busy !== null}
              onClick={async () => {
                setBusy('all');
                try {
                  await refreshSubscriptions();
                } catch (e) {
                  toast(errMsg(e));
                } finally {
                  setBusy(null);
                }
              }}
            >
              {busy === 'all' ? (
                <Spinner size={18} />
              ) : (
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                  <path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5" />
                </svg>
              )}
            </button>
            <button className="iconbtn" aria-label={t('sub.add')} onClick={() => setAddOpen(true)}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                <path d="M12 5v14M5 12h14" />
              </svg>
            </button>
          </>
        }
      />
      <main className="app-main">
        {subs.length === 0 ? (
          <EmptyState
            title={t('sub.empty')}
            desc={t('sub.empty.desc')}
            cta={
              <button className="btn primary" onClick={() => setAddOpen(true)}>
                {t('sub.add')}
              </button>
            }
          />
        ) : (
          <div style={{ display: 'grid', gap: 12 }}>
            {subs.map((s) => (
              <SwipeRow
                key={s.id}
                actions={[
                  { label: s.enabled ? t('sub.pause') : t('sub.resume'), onClick: () => toggleSub(s), tone: 'secondary' },
                  { label: t('sub.delete'), onClick: () => remove(s), tone: 'danger' },
                ]}
              >
                <div className="card">
                  <div className="row">
                    <strong className="grow" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {s.repo_url.replace(/^https?:\/\//, '')}
                    </strong>
                    {!s.enabled && <Badge tone="muted">⏸</Badge>}
                    <Badge tone={s.scope === 'both' ? 'accent' : 'muted'}>{t('sub.scope.' + s.scope)}</Badge>
                  </div>
                  <div className="faint" style={{ marginTop: 4 }}>
                    ω {s.weight} · {t('sub.lastFetch')}: {s.last_fetch_at ? s.last_fetch_at.slice(0, 16).replace('T', ' ') : '—'}
                    {s.pinned_id ? ` · ${s.pinned_id}` : ''}
                  </div>
                  {s.last_error && <div className="faint" style={{ color: 'var(--warn)' }}>{t('sub.error')}: {s.last_error}</div>}
                  <div className="row" style={{ marginTop: 8 }}>
                    <button className="btn small" disabled={offline || busy !== null} aria-busy={busy === 'sub:' + s.id} onClick={() => refreshOne(s)}>
                      {busy === 'sub:' + s.id ? <Working /> : t('sub.refresh')}
                    </button>
                  </div>
                </div>
              </SwipeRow>
            ))}
          </div>
        )}

        <div className="card" style={{ marginTop: 20 }}>
          <h3 className="card-title">{t('sub.import')}</h3>
          <div className="row">
            <input className="input grow" placeholder="https://github.com/owner/repo.git" value={importUrl} onChange={(e) => setImportUrl(e.target.value)} />
            <button className="btn" disabled={!importUrl.trim() || busy !== null} aria-busy={busy === 'preview'} onClick={doPreview}>
              {busy === 'preview' ? <Working /> : t('sub.import.preview')}
            </button>
          </div>
          {preview && (
            <div style={{ marginTop: 12 }}>
              {preview.items.length === 0 ? (
                <p className="faint">{t('common.empty')}</p>
              ) : (
                <>
                  {preview.items.map((it) => (
                    <label key={it.repo_url} className="row" style={{ padding: '6px 0' }}>
                      <input type="checkbox" checked={!!selected[it.repo_url]} onChange={(e) => setSelected({ ...selected, [it.repo_url]: e.target.checked })} />
                      <span className="grow">{it.repo_url}</span>
                      <span className="faint">{it.scope}</span>
                    </label>
                  ))}
                  <button className="btn primary small" disabled={busy !== null} aria-busy={busy === 'apply'} onClick={applyImport}>
                    {busy === 'apply' ? <Working /> : t('sub.import.apply')}
                  </button>
                </>
              )}
            </div>
          )}
          {error && <div className="error-box">{error}</div>}
        </div>
      </main>

      {addOpen && (
        <BottomSheet onClose={() => setAddOpen(false)} title={t('sub.add')}>
          <label className="field">
            <span>{t('sub.repoUrl')}</span>
            <input className="input" placeholder="https://github.com/owner/repo.git" value={repoUrl} onChange={(e) => setRepoUrl(e.target.value)} autoFocus />
          </label>
          <div className="field">
            <span>{t('sub.scope')}</span>
            <div className="row" role="group" aria-label={t('sub.scope')}>
              <label className="row" style={{ gap: 6 }}>
                <input type="checkbox" checked={scope.papers} onChange={(e) => setScope({ ...scope, papers: e.target.checked })} />
                <span>{t('sub.scope.pickPapers')}</span>
              </label>
              <label className="row" style={{ gap: 6 }}>
                <input type="checkbox" checked={scope.reviews} onChange={(e) => setScope({ ...scope, reviews: e.target.checked })} />
                <span>{t('sub.scope.pickReviews')}</span>
              </label>
            </div>
          </div>
          <label className="field">
            <span>{t('sub.weight')}</span>
            <input className="input" type="number" min={0} max={2} step={0.1} value={weight} onChange={(e) => setWeight(Number(e.target.value))} />
          </label>
          {error && <div className="error-box">{error}</div>}
          <div className="row end">
            <button className="btn" onClick={() => setAddOpen(false)}>
              {t('common.cancel')}
            </button>
            <button className="btn primary" disabled={!!busy || !repoUrl.trim() || offline || !scopeValue} aria-busy={busy === 'add'} onClick={add}>
              {busy === 'add' ? <Working /> : t('sub.add')}
            </button>
          </div>
        </BottomSheet>
      )}
    </>
  );
}
