import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AppBar, BottomSheet, EmptyState, Icon, PaperCard, Spinner, SwipeRow, Working } from '../components/ui';
import { useApp } from '../lib/state';
import { usePagedList } from '../lib/paging';
import { filterFeedPapers } from '../lib/feedSearch';
import { ApiError } from '../lib/api';
import type { PaperEntity } from '../lib/view';
import { validateWeights } from '@opp/core';

const MODES = ['standard', 'time_desc', 'time_asc', 'custom'] as const;

export function FeedPage() {
  const { view, t, query, setQuery, mode, setMode, offline, outbox, lang, setLang, toast, addBlock, saveWeights, snapshot, refreshSubscriptions } = useApp();
  const nav = useNavigate();
  const [sortOpen, setSortOpen] = useState(false);
  const [savingWeights, setSavingWeights] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [weights, setWeights] = useState(() => {
    const w = (snapshot?.settings?.weights as { alpha?: number; beta?: number; gamma?: number } | undefined) ?? {};
    return { alpha: w.alpha ?? 0.6, beta: w.beta ?? 0.25, gamma: w.gamma ?? 0.15 };
  });

  const search = useMemo(() => filterFeedPapers(view.papers, query), [view.papers, query]);
  const searchError = search.error
    ? t('feed.search.error.' + search.error.code, { at: search.error.at, ...search.error.detail })
    : null;

  // 论文流分页：一次 20 条，滑到末尾自动加载后续 20 条；搜索词或排序方式变了回到第一批
  const page = usePagedList(search.papers, `${query}\u0000${mode}`);

  // 强制刷新：让网页后台 / 本机引擎把全部订阅重新抓一遍，再拉最新快照（不是只读本机缓存）
  const forceRefresh = useCallback(
    async (manual: boolean) => {
      setRefreshing(true);
      try {
        await refreshSubscriptions();
        if (manual) toast(t('toast.synced'));
      } catch (e) {
        if (!manual) return;
        const err = e as ApiError;
        const key = 'error.' + (err?.code ?? 'GENERIC');
        const msg = t(key);
        toast(msg === key ? err?.message || t('error.GENERIC') : msg);
      } finally {
        setRefreshing(false);
      }
    },
    [refreshSubscriptions, t, toast],
  );

  // 进入论文流页面时强制更新一次（一次进入只跑一次；离线时跳过，恢复联网由全局监听处理）
  const entered = useRef(false);
  useEffect(() => {
    if (entered.current) return;
    entered.current = true;
    if (offline) return;
    void forceRefresh(false);
  }, [forceRefresh, offline]);

  const onSwipeRate = (p: PaperEntity) => nav(`/paper/${encodeURIComponent(p.entity_id)}`);
  const onSwipeBlock = async (p: PaperEntity) => {
    try {
      await addBlock('paper', p.entity_id, p.title);
      toast(t('toast.saved'));
    } catch {
      toast(t('error.GENERIC'));
    }
  };

  return (
    <>
      <AppBar
        title={t('feed.title')}
        right={
          <>
            <button
              className="iconbtn"
              aria-label={t('feed.refresh')}
              aria-busy={refreshing}
              disabled={offline || refreshing}
              onClick={() => void forceRefresh(true)}
            >
              {refreshing ? <Spinner size={18} /> : <Icon name="refresh" />}
            </button>
            <button className="iconbtn" aria-label={t('feed.sort')} onClick={() => setSortOpen(true)}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                <path d="M4 7h16M7 12h10M10 17h4" />
              </svg>
            </button>
          </>
        }
      />
      <main className="app-main">
        <div className="feed-wrap">
        {offline && (
          <div className="banner" style={{ marginBottom: 12, borderRadius: 12 }}>
            <span className="grow">{t('banner.offline')}</span>
            {outbox.length > 0 && <span>{t('banner.pending', { n: outbox.length })}</span>}
          </div>
        )}
        <input className="input searchbar" type="search" placeholder={t('feed.search')} value={query} onChange={(e) => setQuery(e.target.value)} aria-label={t('feed.search')} />
        <p className={searchError ? 'search-hint error' : 'search-hint'} role={searchError ? 'alert' : undefined}>
          {searchError ?? t('feed.search.hint')}
        </p>
        <div className="row" style={{ marginBottom: 8 }}>
          <div className="segmented" role="tablist" aria-label={t('feed.sort')}>
            {MODES.map((m) => (
              <button key={m} role="tab" aria-selected={mode === m} onClick={() => setMode(m)}>
                {t('feed.sort.' + m)}
              </button>
            ))}
          </div>
          <select className="input" style={{ width: 'auto', minHeight: 36 }} aria-label="lang" value={lang} onChange={(e) => setLang(e.target.value as 'zh-CN' | 'en')}>
            <option value="zh-CN">中文</option>
            <option value="en">English</option>
          </select>
        </div>

        {mode === 'custom' && (
          <div className="card tight" style={{ marginBottom: 12 }}>
            <div className="row">
              {(['alpha', 'beta', 'gamma'] as const).map((k) => (
                <label key={k} className="field" style={{ marginBottom: 0, flex: 1, minWidth: 96 }}>
                  <span>{t('settings.weights.' + k)}</span>
                  <input className="input" type="number" step="0.05" min="0" max="1" value={weights[k]} onChange={(e) => setWeights({ ...weights, [k]: Number(e.target.value) })} />
                </label>
              ))}
              <button
                className="btn primary small"
                disabled={savingWeights}
                aria-busy={savingWeights}
                onClick={async () => {
                  if (!validateWeights(weights)) {
                    toast(t('settings.weights.invalid'));
                    return;
                  }
                  setSavingWeights(true);
                  try {
                    await saveWeights(weights);
                    toast(t('toast.saved'));
                  } catch {
                    toast(t('error.GENERIC'));
                  } finally {
                    setSavingWeights(false);
                  }
                }}
              >
                {savingWeights ? <Working /> : t('settings.save')}
              </button>
            </div>
            <p className="faint" style={{ marginBottom: 0 }}>{t('settings.weights.hint')}</p>
          </div>
        )}

        {view.papers.length === 0 ? (
          <EmptyState title={t('feed.empty.title')} desc={t('feed.empty.desc')} cta={<button className="btn primary" onClick={() => nav('/subscriptions')}>{t('feed.empty.cta')}</button>} />
        ) : searchError ? null : search.papers.length === 0 ? (
          <p className="faint" style={{ textAlign: 'center', padding: 'var(--s8) 0' }}>{t('feed.search.empty')}</p>
        ) : (
          <ul className="feed-list">
            {page.shown.map((p) => (
              <li key={p.entity_id}>
                <SwipeRow
                  actions={[
                    { label: t('paper.rateNow'), onClick: () => onSwipeRate(p) },
                    { label: t('paper.blockPaper'), onClick: () => onSwipeBlock(p), tone: 'danger' },
                  ]}
                >
                  <PaperCard paper={p} />
                </SwipeRow>
              </li>
            ))}
          </ul>
        )}
        {page.hasMore && <div ref={page.sentinelRef} className="feed-sentinel" aria-hidden="true" />}
        </div>
      </main>

      {sortOpen && (
        <BottomSheet onClose={() => setSortOpen(false)} title={t('feed.sort')}>
          <div style={{ display: 'grid', gap: 8 }}>
            {MODES.map((m) => (
              <button
                key={m}
                className={`btn${mode === m ? ' primary' : ''}`}
                onClick={() => {
                  setMode(m);
                  setSortOpen(false);
                }}
              >
                {t('feed.sort.' + m)}
              </button>
            ))}
          </div>
        </BottomSheet>
      )}
    </>
  );
}
