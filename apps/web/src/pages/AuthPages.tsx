import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, ApiError, type SessionResponse } from '../lib/api';
import { useApp } from '../lib/state';
import { Spinner, Working } from '../components/ui';

export function LoginPage() {
  const { t, afterLogin } = useApp();
  const nav = useNavigate();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function switchMode(next: 'login' | 'register') {
    setMode(next);
    setError(null);
    setConfirm('');
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (mode === 'register' && password !== confirm) {
      setError(t('login.password.mismatch'));
      return;
    }
    setBusy(true);
    try {
      if (mode === 'login') {
        const res = await api<SessionResponse>('/api/v1/auth/login', { method: 'POST', body: { username, password } });
        await afterLogin(res);
        nav('/', { replace: true });
      } else {
        // 注册成功即登录（网页后台与四端本机档案都直接回会话）
        const res = await api<SessionResponse>('/api/v1/auth/register', { method: 'POST', body: { username, password } });
        await afterLogin(res);
        nav('/', { replace: true });
      }
    } catch (err) {
      const e2 = err as ApiError;
      if (e2.code === 'AUTH.USERNAME_TAKEN') setError(t('login.username.taken'));
      else if (e2.code === 'AUTH.BAD_USERNAME') setError(t('login.username.invalid'));
      else if (e2.code === 'AUTH.WEAK_PASSWORD') setError(t('login.password.rule'));
      else if (e2.code === 'AUTH.BAD_CREDENTIALS') setError(t('login.bad'));
      else if (e2.code === 'AUTH.LOCKED' || e2.code === 'AUTH.RATE_LIMITED') setError(t('error.AUTH.LOCKED'));
      else setError(e2.message || t('error.GENERIC'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="narrow">
      <div className="auth-hero">
        <h1>{mode === 'register' ? t('login.register') : t('login.title')}</h1>
        <p className="muted">{t('login.subtitle')}</p>
      </div>
      <form onSubmit={submit} className="card">
        <label className="field">
          <span>{t('login.username')}</span>
          <input
            className="input"
            type="text"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            minLength={2}
            maxLength={32}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </label>
        <label className="field">
          <span>{t('login.password')}</span>
          <input
            className="input"
            type="password"
            autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
            required
            minLength={8}
            maxLength={128}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {mode === 'register' && (
          <label className="field">
            <span>{t('login.password.confirm')}</span>
            <input
              className="input"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              maxLength={128}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          </label>
        )}
        {error && <div className="error-box">{error}</div>}
        <button className="btn primary" style={{ width: '100%' }} disabled={busy} aria-busy={busy}>
          {busy ? <Working /> : mode === 'register' ? t('login.register.submit') : t('login.submit')}
        </button>
        <div className="row" style={{ marginTop: 12, justifyContent: 'center' }}>
          <button type="button" className="btn ghost small" onClick={() => switchMode(mode === 'register' ? 'login' : 'register')}>
            {mode === 'register' ? t('login.submit') : t('login.register')}
          </button>
        </div>
      </form>
    </main>
  );
}

export function VerifyPage() {
  const [params] = useSearchParams();
  const { t, afterLogin } = useApp();
  const nav = useNavigate();
  const [state, setState] = useState<'working' | 'ok' | 'fail'>('working');
  useEffect(() => {
    (async () => {
      const token = params.get('token');
      if (!token) {
        setState('fail');
        return;
      }
      try {
        const res = await api<SessionResponse>('/api/v1/auth/verify', { method: 'POST', body: { token } });
        await afterLogin(res);
        setState('ok');
        setTimeout(() => nav('/', { replace: true }), 600);
      } catch {
        setState('fail');
      }
    })();
  }, []);
  return (
    <main className="narrow">
      <div className="card" style={{ textAlign: 'center' }}>
        <h1>{t('verify.title')}</h1>
        <div className="row" role="status" aria-busy={state === 'working'} style={{ justifyContent: 'center', gap: 8 }}>
          {state === 'working' && <Spinner size={16} />}
          <span>{state === 'working' ? t('common.working') : state === 'ok' ? t('verify.ok') : t('verify.fail')}</span>
        </div>
      </div>
    </main>
  );
}

export function ResetPage() {
  const [params] = useSearchParams();
  const { t, afterLogin } = useApp();
  const nav = useNavigate();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!params.get('token')) setError(t('verify.fail'));
  }, []);
  return (
    <main className="narrow">
      <form
        className="card"
        onSubmit={async (e) => {
          e.preventDefault();
          setError(null);
          setBusy(true);
          try {
            const res = await api<SessionResponse>('/api/v1/auth/password/reset', { method: 'POST', body: { token: params.get('token'), password } });
            await afterLogin(res);
            nav('/', { replace: true });
          } catch {
            setError(t('verify.fail'));
          } finally {
            setBusy(false);
          }
        }}
      >
        <h1>{t('reset.title')}</h1>
        <label className="field">
          <span>{t('login.password')}</span>
          <input className="input" type="password" minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        {error && <div className="error-box">{error}</div>}
        <button className="btn primary" style={{ width: '100%' }} disabled={busy} aria-busy={busy}>
          {busy ? <Working /> : t('reset.submit')}
        </button>
      </form>
    </main>
  );
}
