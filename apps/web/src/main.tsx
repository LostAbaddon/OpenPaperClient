import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';
import './markup.css';

createRoot(document.getElementById('root')!).render(<App />);

// Service Worker 只在生产构建注册（docs 07 §3）
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      const notify = (r: ServiceWorkerRegistration) => window.dispatchEvent(new CustomEvent('opp:sw-update', { detail: r }));
      if (reg.waiting) notify(reg);
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        nw?.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) notify(reg);
        });
      });
    } catch {
      /* 注册失败不影响在线使用 */
    }
  });
  // 请求持久化存储配额（被拒时降级，不阻塞）
  navigator.storage?.persist?.().catch(() => {});
}
