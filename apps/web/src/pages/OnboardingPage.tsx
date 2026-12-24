import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { useApp } from '../lib/state';
import { createIdentity, unlockStoredKey } from '../lib/keys';
import { initRepo, probeRepo, takeoverRepo, type ProbeState } from '../lib/repo';
import { skipOnboarding } from '../lib/onboarding';
import { buildPublisher } from '@opp/identity';
import { nowUtc } from '@opp/core';
import { Working } from '../components/ui';

/** 首次启动向导：可随时关闭，之后在「我的 → 我的仓库」继续设置（docs 09 §3）。 */
export function OnboardingPage() {
  const { t, session, setMyRepo, setKey, storedKeys, reloadKeys, key, toast } = useApp();
  const nav = useNavigate();
  const [step, setStep] = useState(1);
  const [token, setToken] = useState('');
  const [repoUrl, setRepoUrl] = useState('');
  const [displayName, setDisplayName] = useState(session?.account.display_name ?? '');
  const [passphrase, setPassphrase] = useState('');
  const [probe, setProbe] = useState<ProbeState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const errMsg = (e: unknown) => {
    const err = e as ApiError;
    const k = 'error.' + (err?.code ?? 'GENERIC');
    const m = t(k);
    return m === k ? err?.message || t('error.GENERIC') : m;
  };

  async function saveToken() {
    setBusy(true);
    setError(null);
    try {
      await api('/api/v1/git/connections', { method: 'POST', body: { provider: 'github', token: token.trim() } });
      setStep(2);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function doProbe() {
    setBusy(true);
    setError(null);
    try {
      const st = await probeRepo(repoUrl.trim());
      setProbe(st);
      setStep(3);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function makeIdentity() {
    setBusy(true);
    setError(null);
    try {
      if (passphrase.length < 8) throw new Error('passphrase');
      const { key: k } = await createIdentity(displayName.trim() || 'OpenPaper', passphrase, nowUtc());
      setKey(k);
      await reloadKeys();
      setPassphrase('');
      setStep(4);
    } catch (e) {
      setError((e as Error).message === 'passphrase' ? t('settings.weights.invalid') : errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function unlock(k: { key_id: string; publisher_id: string; public_key: string; sealed: unknown; created_at: string }) {
    setBusy(true);
    setError(null);
    try {
      const uk = await unlockStoredKey(k, passphrase);
      setKey(uk);
      setPassphrase('');
      setStep(4);
    } catch {
      setError(t('keys.passphrase'));
    } finally {
      setBusy(false);
    }
  }

  async function init() {
    if (!key || !probe) return;
    setBusy(true);
    setError(null);
    try {
      const publisher = buildPublisher(key, { displayName: displayName.trim() || 'OpenPaper', now: nowUtc() });
      const res = await initRepo({ repoUrl: repoUrl.trim(), key, publisher });
      setMyRepo({ repo_url: repoUrl.trim(), branch: res.branch, publisher_id: key.publisherId, publisher });
      toast(t('onboarding.init') + ' ✓');
      nav('/', { replace: true });
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function takeover() {
    if (!key || !probe) return;
    setMyRepo({ repo_url: repoUrl.trim(), branch: probe.defaultBranch ?? 'main', publisher_id: key.publisherId });
    nav('/', { replace: true });
  }

  /** 仓库的 .opp/ 是别的发布人身份：有写权限就用本机身份接管（重签 .opp/ 四个文件，已有内容保留）。 */
  async function takeOverOther() {
    if (!key || !probe) return;
    setBusy(true);
    setError(null);
    try {
      const res = await takeoverRepo(repoUrl.trim(), key, displayName.trim() || 'OpenPaper', nowUtc());
      setMyRepo({ repo_url: repoUrl.trim(), branch: res.branch, publisher_id: key.publisherId, publisher: res.publisher });
      toast(t('onboarding.takeover.done') + ' ✓');
      nav('/', { replace: true });
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function addOppFiles() {
    if (!key || !probe) return;
    setBusy(true);
    setError(null);
    try {
      const now = nowUtc();
      const publisher = buildPublisher(key, { displayName: displayName.trim() || 'OpenPaper', now });
      const sk = (await import('../lib/keys')).skeletonPayload(key, publisher, now);
      const branch = probe.defaultBranch ?? 'main';
      await api('/api/v1/git/commit', {
        method: 'POST',
        body: {
          repo_url: repoUrl.trim(),
          branch,
          base_sha: probe.headSha,
          message: 'chore(opp): add OPP files',
          files: [
            { path: '.opp/publisher.json', content: JSON.stringify(sk.publisher, null, 2) + '\n' },
            { path: '.opp/papers.json', content: JSON.stringify(sk.papers, null, 2) + '\n' },
            { path: '.opp/reviews.json', content: JSON.stringify(sk.reviews, null, 2) + '\n' },
            { path: '.opp/claims.json', content: JSON.stringify(sk.claims, null, 2) + '\n' },
          ],
        },
      });
      setMyRepo({ repo_url: repoUrl.trim(), branch, publisher_id: key.publisherId, publisher });
      nav('/', { replace: true });
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const steplabels = [t('onboarding.step2'), t('onboarding.step2'), t('onboarding.step3'), t('onboarding.step4')];

  return (
    <main className="narrow wide">
      <div className="row">
        <span className="faint grow">{t('onboarding.skip.hint')}</span>
        <button className="btn small" disabled={!session} onClick={() => session && skipOnboarding(session.account.id)}>
          {t('onboarding.skip')} ✕
        </button>
      </div>
      <div className="auth-hero">
        <h1>{t('onboarding.title')}</h1>
        <p className="muted">{steplabels[step]}</p>
      </div>
      <div className="steps" aria-hidden>
        {[1, 2, 3, 4].map((i) => (
          <span key={i} className={i <= step ? 'on' : ''} />
        ))}
      </div>

      {step === 1 && (
        <div className="card">
          <h3 className="card-title">{t('onboarding.step2')} · {t('onboarding.gitToken')}</h3>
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
          <button className="btn primary" disabled={busy || !token.trim()} aria-busy={busy} onClick={saveToken}>
            {busy ? <Working /> : t('onboarding.gitToken.save')}
          </button>
        </div>
      )}

      {step === 2 && (
        <div className="card">
          <h3 className="card-title">{t('onboarding.step2')} · {t('onboarding.repoUrl')}</h3>
          <label className="field">
            <span>{t('onboarding.repoUrl')}</span>
            <input className="input" placeholder="https://github.com/you/your-papers.git" value={repoUrl} onChange={(e) => setRepoUrl(e.target.value)} autoFocus />
          </label>
          <button className="btn primary" disabled={busy || !repoUrl.trim()} aria-busy={busy} onClick={doProbe}>
            {busy ? <Working /> : t('onboarding.probe')}
          </button>
          <p className="faint" style={{ marginTop: 8 }}>
            {t('onboarding.noRepo')}
          </p>
        </div>
      )}

      {step === 3 && (
        <div className="card">
          <h3 className="card-title">{t('onboarding.step3')}</h3>
          {probe && (
            <p className="faint">
              {probe.isEmpty ? `empty · ${probe.defaultBranch ?? 'main'}` : probe.hasOpp ? `OPP · ${probe.publisherIds.join(', ')}` : 'non-empty, no .opp/'}
            </p>
          )}
          {storedKeys.length > 0 && !key && (
            <>
              {storedKeys.map((k) => (
                <div key={k.key_id} className="row" style={{ marginBottom: 8 }}>
                  <span className="mono grow">{k.key_id}</span>
                  <button className="btn small" onClick={() => unlock(k)} disabled={!passphrase || busy} aria-busy={busy}>
                    {busy ? <Working /> : t('keys.unlock')}
                  </button>
                </div>
              ))}
              <label className="field">
                <span>{t('keys.passphrase')}</span>
                <input className="input" type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
              </label>
            </>
          )}
          {(storedKeys.length === 0 || key) && !key && (
            <>
              <label className="field">
                <span>{t('onboarding.displayName')}</span>
                <input className="input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
              </label>
              <label className="field">
                <span>{t('keys.passphrase')}</span>
                <input className="input" type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} placeholder="≥ 8" />
              </label>
              <button className="btn primary" onClick={makeIdentity} disabled={busy || !passphrase} aria-busy={busy}>
                {busy ? <Working /> : t('common.save')}
              </button>
            </>
          )}
          {key && <p className="faint">{key.publisherId}</p>}
        </div>
      )}

      {step === 4 && probe && key && (
        <div className="card">
          <h3 className="card-title">{t('onboarding.step4')}</h3>
          {probe.isEmpty ? (
            <>
              <p className="faint">{t('onboarding.init.desc')}</p>
              <button className="btn primary" disabled={busy} aria-busy={busy} onClick={init}>
                {busy ? <Working /> : t('onboarding.init')}
              </button>
            </>
          ) : probe.hasOpp ? (
            probe.publisherIds.includes(key.publisherId) ? (
              <button className="btn primary" onClick={takeover}>
                {t('common.confirm')}
              </button>
            ) : (
              <>
                <p className="faint">{t('onboarding.takeover.desc')}</p>
                <p className="faint mono">.opp/ · {probe.publisherIds.join(', ') || '—'}</p>
                <button className="btn primary" disabled={busy} aria-busy={busy} onClick={takeOverOther}>
                  {busy ? <Working /> : t('onboarding.takeover')}
                </button>
              </>
            )
          ) : (
            <button className="btn primary" disabled={busy} aria-busy={busy} onClick={addOppFiles}>
              {busy ? <Working /> : '.opp/'}
            </button>
          )}
        </div>
      )}

      {error && <div className="error-box">{error}</div>}
    </main>
  );
}
