import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AppBar, Badge, EmptyState, Working } from '../components/ui';
import { useApp } from '../lib/state';
import { api, ApiError } from '../lib/api';
import {
  commitWithRetry,
  initRepo,
  loadMyRepo,
  probeRepo,
  saveMyRepo,
  takeoverRepo,
  type ProbeState,
} from '../lib/repo';
import { createIdentity, exportOppkey, importOppkey, unlockStoredKey } from '../lib/keys';
import { nowUtc, type OppKeyBackup } from '@opp/core';
import { systemInfo } from '../lib/system';

function useErrMsg() {
  const { t } = useApp();
  return (e: unknown) => {
    const err = e as ApiError;
    const key = 'error.' + (err?.code ?? 'GENERIC');
    const msg = t(key);
    return msg === key ? err?.message || t('error.GENERIC') : msg;
  };
}

export function MePage() {
  const { session, t, logout, toast, lang, setLang } = useApp();
  const nav = useNavigate();
  const [busyAction, setBusyAction] = useState<'export' | 'logout' | null>(null);
  if (!session) return null;
  const exportData = async () => {
    setBusyAction('export');
    try {
      const data = await api('/api/v1/me/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'openpaper-export.json';
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast(t('error.GENERIC'));
    } finally {
      setBusyAction(null);
    }
  };
  return (
    <>
      <AppBar title={t('me.title')} />
      <main className="app-main">
        <div className="card">
          <h3 className="card-title">{session.account.display_name}</h3>
          <div className="faint">{session.account.username ?? session.account.email ?? '—'}</div>
        </div>
        <div className="card">
          <div style={{ display: 'grid', gap: 8 }}>
            <Link className="btn" to="/me/repo" style={{ justifyContent: 'flex-start' }}>
              {t('me.repo')}
            </Link>
            <Link className="btn" to="/me/ratings" style={{ justifyContent: 'flex-start' }}>
              {t('me.ratings')}
            </Link>
            <Link className="btn" to="/me/keys" style={{ justifyContent: 'flex-start' }}>
              {t('me.keys')}
            </Link>
            <Link className="btn" to="/me/blocks" style={{ justifyContent: 'flex-start' }}>
              {t('me.blocks')}
            </Link>
            <Link className="btn" to="/settings" style={{ justifyContent: 'flex-start' }}>
              {t('me.settings')}
            </Link>
          </div>
        </div>
        <div className="card">
          <div className="row">
            <button className="btn small" disabled={busyAction !== null} aria-busy={busyAction === 'export'} onClick={exportData}>
              {busyAction === 'export' ? <Working /> : t('me.export')}
            </button>
            <button className="btn small" onClick={() => setLang(lang === 'zh-CN' ? 'en' : 'zh-CN')}>
              {lang === 'zh-CN' ? 'English' : '中文'}
            </button>
            <button
              className="btn small danger"
              disabled={busyAction !== null}
              aria-busy={busyAction === 'logout'}
              onClick={async () => {
                setBusyAction('logout');
                try {
                  await logout();
                  nav('/login');
                } finally {
                  setBusyAction(null);
                }
              }}
            >
              {busyAction === 'logout' ? <Working /> : t('me.logout')}
            </button>
          </div>
        </div>
      </main>
    </>
  );
}

export function MyRepoPage() {
  const { session, t, toast, myRepo, setMyRepo, key, setKey, storedKeys, reloadKeys, offline, refresh, requireUnlock } = useApp();
  const errMsg = useErrMsg();
  const [repoUrl, setRepoUrl] = useState(myRepo?.repo_url ?? '');
  const [token, setToken] = useState('');
  const [displayName, setDisplayName] = useState(session?.account.display_name ?? '');
  const [passphrase, setPassphrase] = useState('');
  const [probe, setProbe] = useState<ProbeState | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tokenState, setTokenState] = useState<'none' | 'ok' | 'stale'>('none');
  const [changing, setChanging] = useState(false);

  const lockedKeys = useMemo(() => storedKeys.filter((k) => !key || k.key_id !== key.keyId), [storedKeys, key]);

  useEffect(() => {
    let alive = true;
    api<{ connections: { id: string; usable: boolean }[] }>('/api/v1/git/connections')
      .then((r) => {
        if (!alive) return;
        setTokenState(r.connections.length === 0 ? 'none' : r.connections.some((c) => c.usable) ? 'ok' : 'stale');
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  async function saveToken() {
    setError(null);
    setBusy('token');
    try {
      await api('/api/v1/git/connections', { method: 'POST', body: { provider: 'github', token: token.trim() } });
      setToken('');
      setTokenState('ok');
      toast(t('toast.saved'));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  async function doProbe() {
    setBusy('probe');
    setError(null);
    try {
      // 令牌输入框里填了东西就随探测一起保存：否则「填令牌 → 填仓库 → 点探测」会拿库里的旧密文去探测
      if (token.trim()) {
        await api('/api/v1/git/connections', { method: 'POST', body: { provider: 'github', token: token.trim() } });
        setToken('');
        setTokenState('ok');
      }
      const st = await probeRepo(repoUrl.trim());
      setProbe(st);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  async function createKeyAndInit() {
    setError(null);
    if (!passphrase || passphrase.length < 8) {
      setError(t('settings.weights.invalid'));
      return;
    }
    setBusy('init');
    try {
      const { publisher, key: k } = await createIdentity(displayName.trim() || 'OpenPaper', passphrase, nowUtc());
      setKey(k);
      await reloadKeys();
      await doInit(k, publisher);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  async function doInit(k: typeof key, publisher: unknown) {
    if (!k) return;
    setBusy('init');
    setError(null);
    try {
      const res = await initRepo({ repoUrl: repoUrl.trim(), key: k, publisher: publisher as never });
      setMyRepo({ repo_url: repoUrl.trim(), branch: res.branch, publisher_id: k.publisherId });
      setChanging(false);
      toast(t('onboarding.init') + ' ✓');
      await refresh();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  async function unlock(k: { key_id: string; publisher_id: string; public_key: string; sealed: unknown; created_at: string }) {
    setError(null);
    if (!passphrase) {
      setError(t('keys.passphrase'));
      return;
    }
    setBusy('unlock');
    try {
      const uk = await unlockStoredKey(k, passphrase);
      setKey(uk);
      setPassphrase('');
      toast(t('keys.unlock'));
    } catch {
      setError(t('keys.passphrase'));
    } finally {
      setBusy(null);
    }
  }

  const headState = probe;
  /** 探测到的 .opp/ 发布人是否就是本机的某把钥匙（不是 → 有写权限时可接管）。 */
  const sameOwner = !!headState && headState.publisherIds.length > 0 && storedKeys.some((k) => headState.publisherIds.includes(k.publisher_id));

  return (
    <>
      <AppBar title={t('me.repo')} back />
      <main className="app-main narrow wide">
        {myRepo && tokenState !== 'stale' && !changing ? (
          <>
            <div className="card">
              <h3 className="card-title">{t('me.repo')}</h3>
              <div className="kv">
                <span className="k">{t('sub.repoUrl')}</span>
                <span className="mono">{myRepo.repo_url.replace(/^https?:\/\//, '')}</span>
              </div>
              <div className="kv">
                <span className="k">{t('onboarding.branch')}</span>
                <span className="mono">{myRepo.branch}</span>
              </div>
              <div className="kv">
                <span className="k">publisher</span>
                <span className="mono">{myRepo.publisher_id}</span>
              </div>
              <div className="row" style={{ marginTop: 8 }}>
                <Link className="btn primary" to="/publish" data-testid="publish-btn">
                  {t('me.publish')}
                </Link>
                <button
                  className="btn"
                  onClick={() => {
                    setRepoUrl('');
                    setProbe(null);
                    setError(null);
                    setChanging(true);
                  }}
                >
                  {t('me.repo.change')}
                </button>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="card">
              <h3 className="card-title">{t('onboarding.step2')}</h3>
              {changing && (
                <button className="btn small" onClick={() => setChanging(false)}>
                  {t('common.cancel')}
                </button>
              )}
              {tokenState === 'stale' && <div className="error-box">{t('onboarding.gitToken.stale')}</div>}
              <label className="field">
                <span>{t('onboarding.gitToken')}</span>
                <input className="input" type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder={t('onboarding.gitToken.placeholder')} />
              </label>
              <p className="faint" style={{ marginTop: 8 }}>
                {t('onboarding.gitToken.help')}{' '}
                <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">
                  {t('onboarding.gitToken.open')} ↗
                </a>
              </p>
              <button className="btn small" disabled={!token.trim() || !!busy} aria-busy={busy === 'token'} onClick={saveToken}>
                {busy === 'token' ? <Working /> : t('onboarding.gitToken.save')}
              </button>
              <label className="field" style={{ marginTop: 12 }}>
                <span>{t('onboarding.repoUrl')}</span>
                <input className="input" placeholder="https://github.com/you/your-papers.git" value={repoUrl} onChange={(e) => setRepoUrl(e.target.value)} />
              </label>
              <button className="btn" disabled={!repoUrl.trim() || !!busy} aria-busy={busy === 'probe'} onClick={doProbe}>
                {busy === 'probe' ? <Working /> : t('onboarding.probe')}
              </button>
              {headState && (
                <div style={{ marginTop: 12 }}>
                  {headState.isEmpty ? (
                    <Badge tone="accent">empty · {headState.defaultBranch ?? 'main'}</Badge>
                  ) : headState.hasOpp ? (
                    <Badge tone="ok">OPP · {headState.publisherIds.join(', ')}</Badge>
                  ) : (
                    <Badge tone="warn">non-empty, no .opp/</Badge>
                  )}
                </div>
              )}
            </div>

            {headState?.isEmpty && (
              <div className="card">
                <h3 className="card-title">{t('onboarding.step3')}</h3>
                <label className="field">
                  <span>{t('onboarding.displayName')}</span>
                  <input className="input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
                </label>
                <label className="field">
                  <span>{t('keys.passphrase')}</span>
                  <input className="input" type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} placeholder="≥ 8" />
                </label>
                <p className="faint">{t('onboarding.init.desc')}</p>
                <button className="btn primary" disabled={!!busy || !passphrase} aria-busy={busy === 'init'} onClick={createKeyAndInit}>
                  {busy === 'init' ? <Working /> : t('onboarding.init')}
                </button>
              </div>
            )}

            {headState && !headState.isEmpty && headState.hasOpp && (
              <div className="card">
                <h3 className="card-title">{t('onboarding.step3')}</h3>
                <p className="faint">
                  {t('keys.locked')}: {lockedKeys.length ? lockedKeys.length : 0}
                </p>
                {lockedKeys.map((k) => (
                  <div key={k.key_id} className="row" style={{ marginTop: 8 }}>
                    <span className="mono grow">{k.key_id}</span>
                    <input className="input" type="password" placeholder={t('keys.passphrase')} value={passphrase} onChange={(e) => setPassphrase(e.target.value)} style={{ width: 160 }} />
                    <button className="btn small" disabled={!!busy} aria-busy={busy === 'unlock'} onClick={() => unlock(k)}>
                      {busy === 'unlock' ? <Working /> : t('keys.unlock')}
                    </button>
                  </div>
                ))}
                {storedKeys.length === 0 && (
                  <p className="faint">
                    {t('keys.none')}{' '}
                    <Link to="/me/keys">{t('keys.title')}</Link>
                  </p>
                )}
                <button
                  className="btn primary"
                  style={{ marginTop: 8 }}
                  disabled={!!busy || storedKeys.length === 0}
                  aria-busy={busy === 'takeover'}
                  onClick={async () => {
                    const k = await requireUnlock();
                    if (!k) return;
                    setError(null);
                    if (!headState.publisherIds.includes(k.publisherId)) {
                      // .opp/ 是别的发布人身份：有写权限就用本机身份接管（重签 .opp/ 四个文件，已有内容保留）
                      setBusy('takeover');
                      try {
                        const res = await takeoverRepo(repoUrl.trim(), k, displayName.trim() || 'OpenPaper', nowUtc());
                        setMyRepo({ repo_url: repoUrl.trim(), branch: res.branch, publisher_id: k.publisherId, publisher: res.publisher });
                        setChanging(false);
                        toast(t('onboarding.takeover.done'));
                        await refresh();
                      } catch (e) {
                        setError(errMsg(e));
                      } finally {
                        setBusy(null);
                      }
                      return;
                    }
                    setMyRepo({ repo_url: repoUrl.trim(), branch: headState.defaultBranch ?? 'main', publisher_id: k.publisherId });
                    setChanging(false);
                    toast(t('toast.saved'));
                  }}
                >
                  {busy === 'takeover' ? <Working /> : sameOwner ? t('common.confirm') : t('onboarding.takeover')}
                </button>
                <p className="faint">OPP owner: {headState.publisherIds.join(', ') || '—'}</p>
                {!sameOwner && <p className="faint">{t('onboarding.takeover.desc')}</p>}
              </div>
            )}

            {headState && !headState.isEmpty && !headState.hasOpp && (
              <div className="card">
                <p className="faint">{t('onboarding.init.desc')}</p>
                <button
                  className="btn"
                  disabled={!!busy}
                  aria-busy={busy === 'opp'}
                  onClick={async () => {
                    const k = await requireUnlock();
                    if (!k) return;
                    setBusy('opp');
                    setError(null);
                    try {
                      const now = nowUtc();
                      const sk = (await import('../lib/keys')).skeletonPayload(k, (await import('@opp/identity')).buildPublisher(k, { displayName, now }), now);
                      const branch = headState.defaultBranch ?? 'main';
                      await api('/api/v1/git/commit', {
                        method: 'POST',
                        body: {
                          repo_url: repoUrl.trim(),
                          branch,
                          base_sha: headState.headSha,
                          message: 'chore(opp): add OPP files',
                          files: [
                            { path: '.opp/publisher.json', content: JSON.stringify(sk.publisher, null, 2) + '\n' },
                            { path: '.opp/papers.json', content: JSON.stringify(sk.papers, null, 2) + '\n' },
                            { path: '.opp/reviews.json', content: JSON.stringify(sk.reviews, null, 2) + '\n' },
                            { path: '.opp/claims.json', content: JSON.stringify(sk.claims, null, 2) + '\n' },
                          ],
                        },
                      });
                      setMyRepo({ repo_url: repoUrl.trim(), branch, publisher_id: k.publisherId });
                      setChanging(false);
                      await refresh();
                    } catch (e) {
                      setError(errMsg(e));
                    } finally {
                      setBusy(null);
                    }
                  }}
                >
                  {busy === 'opp' ? <Working /> : '.opp/'}
                </button>
              </div>
            )}
          </>
        )}
        {error && <div className="error-box">{error}</div>}
        <p className="faint" style={{ marginTop: 16 }}>
          {t('onboarding.noRepo')}
        </p>
      </main>
    </>
  );
}

export function KeysPage() {
  const { t, storedKeys, key, setKey, reloadKeys, toast, toastMsg } = useApp();
  const [displayName, setDisplayName] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [importText, setImportText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [unlockFor, setUnlockFor] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function create() {
    setError(null);
    if (!passphrase || passphrase.length < 8) {
      setError(t('settings.weights.invalid'));
      return;
    }
    setBusy('create');
    try {
      const { key: k } = await createIdentity(displayName.trim() || 'OpenPaper', passphrase, nowUtc());
      setKey(k);
      await reloadKeys();
      setPassphrase('');
      toast(t('toast.saved'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function doImport() {
    setError(null);
    setBusy('import');
    try {
      const backup = JSON.parse(importText) as OppKeyBackup;
      await importOppkey(backup, passphrase);
      await reloadKeys();
      setImportText('');
      setPassphrase('');
      toast(t('toast.saved'));
    } catch {
      setError(t('keys.passphrase'));
    } finally {
      setBusy(null);
    }
  }

  async function doExport() {
    if (!key) return;
    setError(null);
    setBusy('export');
    try {
      const backup = await exportOppkey(key, passphrase, []);
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `openpaper-${key.publisherId}.oppkey.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast(t('toast.saved'));
    } catch {
      setError(t('keys.passphrase'));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <AppBar title={t('keys.title')} back />
      <main className="app-main narrow wide">
        {key && (
          <div className="card">
            <h3 className="card-title">{t('keys.unlock')}</h3>
            <div className="kv">
              <span className="k">publisher</span>
              <span className="mono">{key.publisherId}</span>
            </div>
            <div className="kv">
              <span className="k">key</span>
              <span className="mono">{key.keyId}</span>
            </div>
            <div className="row" style={{ marginTop: 8 }}>
              <input className="input grow" type="password" placeholder={t('keys.passphrase')} value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
              <button className="btn small" disabled={!!busy} aria-busy={busy === 'export'} onClick={doExport}>
                {busy === 'export' ? <Working /> : t('keys.exportOppkey')}
              </button>
            </div>
          </div>
        )}

        <div className="card">
          <h3 className="card-title">{t('keys.title')}</h3>
          {storedKeys.length === 0 && <p className="faint">{t('common.empty')}</p>}
          {storedKeys.map((k) => (
            <div key={k.key_id} className="row" style={{ padding: '8px 0', borderTop: '1px solid var(--line)' }}>
              <span className="mono grow">{k.key_id}</span>
              {key?.keyId === k.key_id ? (
                <Badge tone="ok">unlocked</Badge>
              ) : (
                <>
                  {unlockFor === k.key_id ? (
                    <>
                      <input className="input" type="password" placeholder={t('keys.passphrase')} value={passphrase} onChange={(e) => setPassphrase(e.target.value)} style={{ width: 140 }} />
                      <button
                        className="btn small"
                        disabled={!!busy}
                        aria-busy={busy === 'unlock'}
                        onClick={async () => {
                          setError(null);
                          setBusy('unlock');
                          try {
                            const uk = await unlockStoredKey(k, passphrase);
                            setKey(uk);
                            setPassphrase('');
                            setUnlockFor(null);
                            toast(t('keys.unlock'));
                          } catch {
                            setError(t('keys.passphrase'));
                          } finally {
                            setBusy(null);
                          }
                        }}
                      >
                        {busy === 'unlock' ? <Working /> : t('keys.unlock')}
                      </button>
                    </>
                  ) : (
                    <button className="btn small" onClick={() => setUnlockFor(k.key_id)}>
                      {t('keys.unlock')}
                    </button>
                  )}
                </>
              )}
            </div>
          ))}
        </div>

        <div className="card">
          <h3 className="card-title">{t('onboarding.step3')}</h3>
          <label className="field">
            <span>{t('onboarding.displayName')}</span>
            <input className="input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
          </label>
          <label className="field">
            <span>{t('keys.passphrase')}</span>
            <input className="input" type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} placeholder="≥ 8" />
          </label>
          <button className="btn primary" disabled={!!busy} aria-busy={busy === 'create'} onClick={create}>
            {busy === 'create' ? <Working /> : t('common.save')}
          </button>
        </div>

        <div className="card">
          <h3 className="card-title">{t('keys.importOppkey')}</h3>
          <textarea className="input" placeholder="{ schema: 'opp.keybackup/1.0.0', ... }" value={importText} onChange={(e) => setImportText(e.target.value)} />
          <button className="btn" onClick={doImport} disabled={!importText.trim() || !passphrase || !!busy} aria-busy={busy === 'import'}>
            {busy === 'import' ? <Working /> : t('keys.importOppkey')}
          </button>
        </div>
        {error && <div className="error-box">{error}</div>}
        {toastMsg && <p className="faint">{toastMsg}</p>}
      </main>
    </>
  );
}

export function BlocksPage() {
  const { snapshot, t, removeBlock, toast } = useApp();
  const [busyId, setBusyId] = useState<string | null>(null);
  const blocks = snapshot?.blocks ?? [];
  return (
    <>
      <AppBar title={t('blocks.title')} back />
      <main className="app-main narrow wide">
        {blocks.length === 0 ? (
          <EmptyState title={t('blocks.empty')} />
        ) : (
          <div className="card">
            {blocks.map((b) => {
              const id = b.id as string;
              return (
                <div key={b.id ?? b.key} className="list-item">
                  <Badge tone="muted">{t('blocks.kind.' + b.kind)}</Badge>
                  <span className="grow mono" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {b.label || b.key}
                  </span>
                  <button
                    className="btn small"
                    disabled={busyId !== null}
                    aria-busy={busyId === id}
                    onClick={async () => {
                      setBusyId(id);
                      try {
                        await removeBlock(id);
                      } catch {
                        toast(t('error.GENERIC'));
                      } finally {
                        setBusyId(null);
                      }
                    }}
                  >
                    {busyId === id ? <Working /> : t('blocks.unblock')}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </main>
    </>
  );
}

export function SettingsPage() {
  const { t, theme, setTheme, lang, setLang, snapshot, saveWeights, toast } = useApp();
  const initial = (snapshot?.settings?.weights as { alpha?: number; beta?: number; gamma?: number } | undefined) ?? {};
  const [w, setW] = useState({ alpha: initial.alpha ?? 0.6, beta: initial.beta ?? 0.25, gamma: initial.gamma ?? 0.15 });
  const [busy, setBusy] = useState(false);
  const info = systemInfo();
  return (
    <>
      <AppBar title={t('settings.title')} back />
      <main className="app-main narrow wide">
        <div className="card">
          <h3 className="card-title">{t('settings.theme')}</h3>
          <div className="segmented" role="tablist">
            {(['system', 'light', 'dark'] as const).map((th) => (
              <button key={th} role="tab" aria-selected={theme === th} onClick={() => setTheme(th)}>
                {t('settings.theme.' + th)}
              </button>
            ))}
          </div>
        </div>
        <div className="card">
          <h3 className="card-title">{t('settings.language')}</h3>
          <div className="segmented">
            <button aria-selected={lang === 'zh-CN'} onClick={() => setLang('zh-CN')}>
              中文
            </button>
            <button aria-selected={lang === 'en'} onClick={() => setLang('en')}>
              English
            </button>
          </div>
        </div>
        <div className="card">
          <h3 className="card-title">{t('settings.weights')}</h3>
          <div className="row">
            {(['alpha', 'beta', 'gamma'] as const).map((k) => (
              <label key={k} className="field" style={{ flex: 1, minWidth: 96 }}>
                <span>{t('settings.weights.' + k)}</span>
                <input className="input" type="number" step="0.05" min="0" max="1" value={w[k]} onChange={(e) => setW({ ...w, [k]: Number(e.target.value) })} />
              </label>
            ))}
          </div>
          <p className="faint">{t('settings.weights.hint')}</p>
          <button
            className="btn primary"
            disabled={busy}
            aria-busy={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await saveWeights(w);
                toast(t('toast.saved'));
              } catch (e) {
                toast(t('settings.weights.invalid'));
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? <Working /> : t('settings.save')}
          </button>
        </div>
        <footer className="app-foot" data-testid="app-foot">
          {t('settings.about.line', {
            version: info.version,
            protocol: info.protocol,
            platform: t('platform.' + info.platform),
            build: info.build || '—',
          })}
        </footer>
      </main>
    </>
  );
}
