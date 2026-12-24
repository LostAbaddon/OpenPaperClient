import { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AppProvider, useApp } from './lib/state';
import { GlobalBusy, SideRail, Spinner, TabBar, Toast } from './components/ui';
import { FeedPage } from './pages/FeedPage';
import { PaperPage } from './pages/PaperPage';
import { SubscriptionsPage } from './pages/SubscriptionsPage';
import { BlocksPage, KeysPage, MePage, MyRepoPage, SettingsPage } from './pages/MePages';
import { LoginPage, ResetPage, VerifyPage } from './pages/AuthPages';
import { OnboardingPage } from './pages/OnboardingPage';
import { AuthorPage } from './pages/AuthorPage';
import { MyRatingsPage } from './pages/MyRatingsPage';
import { PublishPage } from './pages/PublishPage';
import { PaperReaderPage } from './pages/PaperReaderPage';
import { useOnboardingSkipped } from './lib/onboarding';
import { UnlockDialog } from './components/UnlockDialog';

/**
 * 应用 Service Worker 更新（docs 07 §2）。
 * sw.js 安装时已调用 skipWaiting + clients.claim：新 worker 可能早已接管，`reg.waiting` 为 null、
 * controllerchange 也已经发生过——这种情况直接重载即可拿到新构建；仍在 waiting 时发消息并等接管。
 */
function applyUpdate(reg: ServiceWorkerRegistration | null) {
  if (!reg) return;
  let reloaded = false;
  const reload = () => {
    if (reloaded) return;
    reloaded = true;
    window.location.reload();
  };
  const waiting = reg.waiting;
  if (!waiting) {
    reload();
    return;
  }
  navigator.serviceWorker.addEventListener('controllerchange', reload, { once: true });
  waiting.postMessage({ type: 'SKIP_WAITING' });
  window.setTimeout(reload, 3000);
}

function Shell() {
  const { booting, session, myRepo, t, offline, outbox } = useApp();
  const loc = useLocation();
  const onboardingSkipped = useOnboardingSkipped(session?.account.id);
  const [updateReady, setUpdateReady] = useState<ServiceWorkerRegistration | null>(null);

  useEffect(() => {
    const onUpdate = (e: Event) => setUpdateReady((e as CustomEvent).detail as ServiceWorkerRegistration);
    window.addEventListener('opp:sw-update', onUpdate);
    return () => window.removeEventListener('opp:sw-update', onUpdate);
  }, []);

  if (booting) {
    return (
      <main className="narrow">
        <div className="row" role="status" aria-busy="true" style={{ justifyContent: 'center', gap: 10, paddingTop: 48 }}>
          <Spinner size={18} />
          <span className="faint">{t('common.loading')}</span>
        </div>
      </main>
    );
  }
  const publicPaths = ['/login', '/verify', '/reset'];
  const isPublic = publicPaths.includes(loc.pathname);
  if (!session && !isPublic) return <Navigate to="/login" replace />;
  if (session && isPublic && loc.pathname === '/login') return <Navigate to="/" replace />;

  const onboarding = !!session && !myRepo && !onboardingSkipped;
  const showChrome = !!session;
  const banner = offline ? t('banner.offline') : null;

  // 论文阅读页 /read/:paperId 是全屏独立页：不套侧栏 / 底栏 / 顶栏，由阅读页自己占满视口
  if (loc.pathname.startsWith('/read/') && !onboarding) {
    return (
      <>
        <Routes>
          <Route path="/read/:paperId" element={<PaperReaderPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        <GlobalBusy />
        <Toast />
        <UnlockDialog />
      </>
    );
  }

  return (
    <div className="app">
      {showChrome && <SideRail />}
      <div className="app-col">
        {updateReady && (
          <div className="banner warn" role="status">
            <span className="grow">{t('update.available')}</span>
            <button className="btn small" onClick={() => applyUpdate(updateReady)}>
              ↻
            </button>
          </div>
        )}
        {banner && !onboarding && (
          <div className="banner" role="status">
            <span className="grow">{banner}</span>
            {outbox.length > 0 && <span>{t('banner.pending', { n: outbox.length })}</span>}
          </div>
        )}
        {onboarding && !isPublic ? (
          <OnboardingPage />
        ) : (
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/verify" element={<VerifyPage />} />
            <Route path="/reset" element={<ResetPage />} />
            <Route path="/" element={<FeedPage />} />
            <Route path="/paper/:paperId" element={<PaperPage />} />
            <Route path="/p/:paperId" element={<PaperPage />} />
            <Route path="/author/:authorKey" element={<AuthorPage />} />
            <Route path="/me/ratings" element={<MyRatingsPage />} />
            <Route path="/subscriptions" element={<SubscriptionsPage />} />
            <Route path="/publish" element={<PublishPage />} />
            <Route path="/me" element={<MePage />} />
            <Route path="/me/repo" element={<MyRepoPage />} />
            <Route path="/me/keys" element={<KeysPage />} />
            <Route path="/me/blocks" element={<BlocksPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        )}
      </div>
      {showChrome && !onboarding && <TabBar />}
      <GlobalBusy />
      <Toast />
      <UnlockDialog />
    </div>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AppProvider>
        <Shell />
      </AppProvider>
    </BrowserRouter>
  );
}
