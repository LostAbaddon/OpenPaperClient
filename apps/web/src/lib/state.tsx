import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { translate, type Lang } from '@opp/i18n';
import { nowUtc, ulid, type SortMode } from '@opp/core';
import { api, ApiError, isOnline, type SessionResponse } from './api';
import { AppDb, deleteAccountDb, listKeys, type OutboxOp, type StoredKey } from './db';
import { buildView, settingsOf, type PaperEntity, type SnapshotLike, type ViewResult } from './view';
import { loadMyRepo, saveMyRepo, syncOutboxToRepo, type MyRepo } from './repo';
import type { UnlockedKey } from './keys';

export interface LocalRating {
  rating?: number | null;
  comment?: string | null;
  pending?: boolean;
  review_id?: string | null;
}

export interface AppContextValue {
  booting: boolean;
  session: SessionResponse | null;
  offline: boolean;
  snapshot: SnapshotLike | null;
  view: ViewResult;
  lang: Lang;
  theme: 'system' | 'light' | 'dark';
  mode: SortMode;
  showInactive: boolean;
  query: string;
  outbox: OutboxOp[];
  now: number;
  myRepo: MyRepo | null;
  storedKeys: StoredKey[];
  key: UnlockedKey | null;
  /** 解锁弹层是否打开（由 requireUnlock 触发）。 */
  unlockPrompt: boolean;
  /** 需要签名私钥的操作在点击时调用：已解锁直接返回私钥；未解锁则弹出解锁弹层并等用户输入通行口令。 */
  requireUnlock: () => Promise<UnlockedKey | null>;
  /** 解锁弹层结束时调用：传私钥＝解锁成功，传 null＝取消。 */
  finishUnlock: (k: UnlockedKey | null) => void;
  toastMsg: string | null;
  t: (key: string, params?: Record<string, string | number>) => string;
  setLang: (l: Lang) => void;
  setTheme: (th: 'system' | 'light' | 'dark') => void;
  setMode: (m: SortMode) => void;
  setShowInactive: (v: boolean) => void;
  setQuery: (q: string) => void;
  toast: (msg: string) => void;
  refresh: () => Promise<void>;
  afterLogin: (s: SessionResponse) => Promise<void>;
  logout: () => Promise<void>;
  setMyRepo: (r: MyRepo | null) => void;
  setKey: (k: UnlockedKey | null) => void;
  reloadKeys: () => Promise<void>;
  saveWeights: (w: { alpha: number; beta: number; gamma: number }) => Promise<void>;
  rate: (paper: PaperEntity, rating: number) => Promise<void>;
  comment: (paper: PaperEntity, text: string) => Promise<void>;
  withdraw: (paper: PaperEntity) => Promise<void>;
  syncNow: () => Promise<void>;
  addBlock: (kind: string, key: string, label?: string) => Promise<void>;
  removeBlock: (id: string) => Promise<void>;
  refreshSubscriptions: () => Promise<void>;
}

const Ctx = createContext<AppContextValue | null>(null);

const EMPTY_VIEW: ViewResult = { papers: [], byId: new Map(), byPaperId: new Map() };

export function AppProvider({ children }: { children: ReactNode }) {
  const [booting, setBooting] = useState(true);
  const [session, setSession] = useState<SessionResponse | null>(null);
  const [snapshot, setSnapshot] = useState<SnapshotLike | null>(null);
  const [offline, setOffline] = useState(!isOnline());
  const [outbox, setOutbox] = useState<OutboxOp[]>([]);
  const [myRepo, setMyRepoState] = useState<MyRepo | null>(null);
  const [storedKeys, setStoredKeys] = useState<StoredKey[]>([]);
  const [key, setKeyState] = useState<UnlockedKey | null>(null);
  const [unlockPrompt, setUnlockPrompt] = useState(false);
  const keyRef = useRef<UnlockedKey | null>(null);
  const storedKeysRef = useRef<StoredKey[]>([]);
  const unlockWaiters = useRef<((k: UnlockedKey | null) => void)[]>([]);
  storedKeysRef.current = storedKeys;
  const [lang, setLangState] = useState<Lang>('zh-CN');
  const [theme, setThemeState] = useState<'system' | 'light' | 'dark'>('system');
  const [mode, setMode] = useState<SortMode>('standard');
  const [showInactive, setShowInactive] = useState(false);
  const [query, setQuery] = useState('');
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const [localRatings, setLocalRatings] = useState<Record<string, LocalRating>>({});
  const dbRef = useRef<AppDb | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const t = useCallback((k: string, params?: Record<string, string | number>) => translate(lang, k, params), [lang]);

  const toast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(null), 2400);
  }, []);

  // 主题 / 语言落到 <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', theme);
    root.setAttribute('lang', lang);
  }, [theme, lang]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const loadSnapshot = useCallback(async (accountId: string): Promise<SnapshotLike | null> => {
    const db = dbRef.current;
    try {
      const snap = await api<SnapshotLike>('/api/v1/snapshot');
      if (db) await db.saveSnapshot(snap as never);
      return snap;
    } catch (e) {
      if (isOnline() && (e as ApiError).status !== 0) {
        if ((e as ApiError).status === 401) return null;
      }
      const cached = db ? await db.getSnapshot() : null;
      return (cached as SnapshotLike | null) ?? null;
    }
  }, []);

  const afterLogin = useCallback(
    async (s: SessionResponse) => {
      setSession(s);
      setLangState((s.account.locale === 'en' ? 'en' : 'zh-CN') as Lang);
      setThemeState((s.account.theme as 'system' | 'light' | 'dark') || 'system');
      const db = new AppDb(s.account.id);
      await db.open();
      dbRef.current = db;
      const repo = loadMyRepo(s.account.id);
      setMyRepoState(repo);
      setStoredKeys(await listKeys());
      setOutbox(await db.listOutbox());
      const snap = await loadSnapshot(s.account.id);
      setSnapshot(snap);
    },
    [loadSnapshot],
  );

  useEffect(() => {
    (async () => {
      try {
        const s = await api<SessionResponse>('/api/v1/auth/session');
        await afterLogin(s);
      } catch {
        setSession(null);
      }
      setBooting(false);
    })();
  }, [afterLogin]);

  const refresh = useCallback(async () => {
    if (!session) return;
    const snap = await loadSnapshot(session.account.id);
    if (snap) setSnapshot(snap);
  }, [session, loadSnapshot]);

  const setMyRepo = useCallback(
    (r: MyRepo | null) => {
      setMyRepoState(r);
      if (session) saveMyRepo(session.account.id, r);
    },
    [session],
  );

  const reloadKeys = useCallback(async () => {
    setStoredKeys(await listKeys());
  }, []);

  const setKey = useCallback((k: UnlockedKey | null) => {
    keyRef.current = k;
    setKeyState(k);
  }, []);

  const requireUnlock = useCallback((): Promise<UnlockedKey | null> => {
    if (keyRef.current) return Promise.resolve(keyRef.current);
    if (storedKeysRef.current.length === 0) return Promise.resolve(null);
    setUnlockPrompt(true);
    return new Promise((resolve) => {
      unlockWaiters.current.push(resolve);
    });
  }, []);

  const finishUnlock = useCallback((k: UnlockedKey | null) => {
    setUnlockPrompt(false);
    if (k) {
      keyRef.current = k;
      setKeyState(k);
    }
    const waiters = unlockWaiters.current;
    unlockWaiters.current = [];
    for (const w of waiters) w(k);
  }, []);

  const syncNow = useCallback(async () => {
    const db = dbRef.current;
    const k = keyRef.current;
    if (!db || !myRepo || !k) return;
    try {
      const r = await syncOutboxToRepo(myRepo, k, db, nowUtc());
      if (r.synced > 0) {
        toast(translate(lang, 'sync.done', { n: r.synced }));
        setOutbox(await db.listOutbox());
        setLocalRatings((prev) => {
          const next: Record<string, LocalRating> = {};
          for (const [k, v] of Object.entries(prev)) next[k] = { ...v, pending: false };
          return next;
        });
        const snap = await loadSnapshot(session!.account.id);
        if (snap) setSnapshot(snap);
      }
    } catch {
      setOutbox(await db.listOutbox());
    }
  }, [myRepo, lang, toast, loadSnapshot, session]);

  // 在线状态变化
  useEffect(() => {
    const onOnline = () => {
      setOffline(false);
      void refresh().then(() => syncNow());
    };
    const onOffline = () => setOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [refresh, syncNow]);

  const logout = useCallback(async () => {
    try {
      await api('/api/v1/auth/logout', { method: 'POST' });
    } catch {
      /* 离线也允许本地退出 */
    }
    const id = session?.account.id;
    dbRef.current?.close();
    dbRef.current = null;
    if (id) await deleteAccountDb(id);
    setUnlockPrompt(false);
    unlockWaiters.current.splice(0).forEach((w) => w(null));
    setSession(null);
    setSnapshot(null);
    setOutbox([]);
    setKey(null);
    setMyRepoState(null);
    setLocalRatings({});
  }, [session]);

  const setLang = useCallback(
    (l: Lang) => {
      setLangState(l);
      if (session) void api('/api/v1/me', { method: 'PATCH', body: { locale: l } }).catch(() => {});
    },
    [session],
  );
  const setTheme = useCallback(
    (th: 'system' | 'light' | 'dark') => {
      setThemeState(th);
      if (session) void api('/api/v1/me', { method: 'PATCH', body: { theme: th } }).catch(() => {});
    },
    [session],
  );

  const saveWeights = useCallback(
    async (w: { alpha: number; beta: number; gamma: number }) => {
      await api('/api/v1/settings', { method: 'PATCH', body: { weights: w } });
      await refresh();
    },
    [refresh],
  );

  // ---------- 评分 / 评论（离线队列） ----------
  const pushReviewOp = useCallback(
    async (paper: PaperEntity, op: OutboxOp) => {
      const db = dbRef.current;
      if (!db) return;
      await db.putOutbox(op);
      setOutbox(await db.listOutbox());
      const cur: LocalRating = {
        rating: op.kind === 'review.withdraw' ? null : (op.payload.rating ?? localRatings[paper.entity_id]?.rating ?? null),
        comment: op.kind === 'review.withdraw' ? null : (op.payload.comment ?? localRatings[paper.entity_id]?.comment ?? null),
        pending: true,
        review_id: op.payload.review_id,
      };
      setLocalRatings((prev) => ({ ...prev, [paper.entity_id]: cur }));
      await db.setMyRating({ paper_id: paper.entity_id, rating: cur.rating, comment: cur.comment, pending: true });
      await syncNow();
    },
    [localRatings, syncNow],
  );

  const rate = useCallback(
    async (paper: PaperEntity, rating: number) => {
      if (!myRepo) {
        toast(t('me.repo.none'));
        return;
      }
      if (!Number.isInteger(rating) || rating < 0 || rating > 10) return;
      const k = await requireUnlock();
      if (!k) {
        toast(t('keys.unlock.need'));
        return;
      }
      const existing = outbox.find((o) => o.kind === 'review.upsert' && o.payload.paper_id === paper.entity_id);
      const op: OutboxOp = {
        op_id: 'o_' + ulid(),
        kind: 'review.upsert',
        payload: {
          review_id: existing?.payload.review_id ?? 'r_' + ulid(),
          paper_id: paper.entity_id,
          rating,
          comment: existing?.payload.comment ?? localRatings[paper.entity_id]?.comment ?? paper.myComment ?? null,
          created_at: nowUtc(),
          supersedes: existing?.payload.supersedes ?? null,
        },
        created_at: nowUtc(),
        state: 'pending',
        retries: 0,
        error: null,
      };
      if (existing) await dbRef.current?.deleteOutbox(existing.op_id);
      await pushReviewOp(paper, op);
    },
    [myRepo, outbox, localRatings, pushReviewOp, toast, t, requireUnlock],
  );

  const comment = useCallback(
    async (paper: PaperEntity, text: string) => {
      if (!myRepo) {
        toast(t('me.repo.none'));
        return;
      }
      const trimmed = text.trim().slice(0, 4000);
      if (!trimmed) return;
      const k = await requireUnlock();
      if (!k) {
        toast(t('keys.unlock.need'));
        return;
      }
      const existing = outbox.find((o) => o.kind === 'review.upsert' && o.payload.paper_id === paper.entity_id);
      const op: OutboxOp = {
        op_id: 'o_' + ulid(),
        kind: 'review.upsert',
        payload: {
          review_id: existing?.payload.review_id ?? 'r_' + ulid(),
          paper_id: paper.entity_id,
          rating: existing?.payload.rating ?? localRatings[paper.entity_id]?.rating ?? paper.myRating ?? null,
          comment: trimmed,
          created_at: nowUtc(),
          supersedes: existing?.payload.supersedes ?? null,
        },
        created_at: nowUtc(),
        state: 'pending',
        retries: 0,
        error: null,
      };
      if (existing) await dbRef.current?.deleteOutbox(existing.op_id);
      await pushReviewOp(paper, op);
    },
    [myRepo, outbox, localRatings, pushReviewOp, toast, t, requireUnlock],
  );

  const withdraw = useCallback(
    async (paper: PaperEntity) => {
      if (!myRepo) return;
      const k = await requireUnlock();
      if (!k) return;
      const target =
        outbox.find((o) => o.kind === 'review.upsert' && o.payload.paper_id === paper.entity_id)?.payload.review_id ??
        (localRatings[paper.entity_id]?.review_id as string | undefined) ??
        null;
      if (!target) return;
      for (const o of outbox.filter((x) => x.payload.paper_id === paper.entity_id)) await dbRef.current?.deleteOutbox(o.op_id);
      const op: OutboxOp = {
        op_id: 'o_' + ulid(),
        kind: 'review.withdraw',
        payload: { review_id: 'r_' + ulid(), paper_id: paper.entity_id, created_at: nowUtc(), withdraws: target },
        created_at: nowUtc(),
        state: 'pending',
        retries: 0,
        error: null,
      };
      await dbRef.current?.putOutbox(op);
      setOutbox(await dbRef.current!.listOutbox());
      setLocalRatings((prev) => ({ ...prev, [paper.entity_id]: { rating: null, comment: null, pending: true, review_id: op.payload.review_id } }));
      await syncNow();
    },
    [myRepo, outbox, localRatings, syncNow, requireUnlock],
  );

  const addBlock = useCallback(
    async (kind: string, k: string, label?: string) => {
      await api('/api/v1/blocks', { method: 'POST', body: { kind, key: k, label } });
      await refresh();
    },
    [refresh],
  );
  const removeBlock = useCallback(
    async (id: string) => {
      await api(`/api/v1/blocks/${id}`, { method: 'DELETE' });
      await refresh();
    },
    [refresh],
  );

  const refreshSubscriptions = useCallback(async () => {
    await api('/api/v1/subscriptions/refresh', { method: 'POST' });
    await refresh();
  }, [refresh]);

  // 合并本地 pending 到快照（离线时也能立刻看到自己的评分）
  const mergedSnapshot = useMemo<SnapshotLike | null>(() => {
    if (!snapshot) return null;
    const pendingPapers = new Set(outbox.map((o) => o.payload.paper_id));
    const base = snapshot.my_ratings ?? [];
    const map = new Map(base.map((r) => [r.paper_id, r]));
    for (const [pid, lr] of Object.entries(localRatings)) {
      map.set(pid, { paper_id: pid, rating: lr.rating ?? null, comment: lr.comment ?? null, pending: pendingPapers.has(pid) || !!lr.pending });
    }
    return { ...snapshot, my_ratings: [...map.values()] };
  }, [snapshot, localRatings, outbox]);

  const view = useMemo<ViewResult>(() => {
    if (!mergedSnapshot) return EMPTY_VIEW;
    const s = settingsOf(mergedSnapshot);
    return buildView(mergedSnapshot, {
      now,
      alpha: s.alpha,
      beta: s.beta,
      gamma: s.gamma,
      halfLifeDays: s.halfLifeDays,
      m: s.m,
      mode,
      showInactive,
      myPublisherId: myRepo?.publisher_id ?? storedKeys[0]?.publisher_id ?? null,
      locale: lang,
    });
  }, [mergedSnapshot, now, mode, showInactive, myRepo, storedKeys, lang]);

  const value: AppContextValue = {
    booting,
    session,
    offline,
    snapshot: mergedSnapshot,
    view,
    lang,
    theme,
    mode,
    showInactive,
    query,
    outbox,
    now,
    myRepo,
    storedKeys,
    key,
    unlockPrompt,
    requireUnlock,
    finishUnlock,
    toastMsg,
    t,
    setLang,
    setTheme,
    setMode,
    setShowInactive,
    setQuery,
    toast,
    refresh,
    afterLogin,
    logout,
    setMyRepo,
    setKey,
    reloadKeys,
    saveWeights,
    rate,
    comment,
    withdraw,
    syncNow,
    addBlock,
    removeBlock,
    refreshSubscriptions,
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppContextValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp must be used inside AppProvider');
  return v;
}
