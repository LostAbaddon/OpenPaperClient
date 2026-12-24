import { IdbStore, LocalEngine } from '@opp/local';

/** 是否运行在四端壳里（Tauri：__TAURI_INTERNALS__；Capacitor：Capacitor.isNativePlatform()）。 */
export function isNativeShell(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as { __TAURI_INTERNALS__?: unknown; Capacitor?: { isNativePlatform?: () => boolean } };
  return !!w.__TAURI_INTERNALS__ || !!w.Capacitor?.isNativePlatform?.();
}

/** 浏览器里强制使用本机引擎（联调 / 冒烟用：localStorage.setItem('openpaper:force-local','1')）。 */
export function isForcedLocal(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem('openpaper:force-local') === '1';
  } catch {
    return false;
  }
}

let engine: LocalEngine | null = null;

/**
 * 四端不连网页后台：SPA 里的 `/api/v1/*` 请求全部交给本机引擎（docs 02 §1、10 §2）。
 * 浏览器（没有壳）里返回 null，走原来的 HTTP 通道。
 */
export function localEngine(): LocalEngine | null {
  if (typeof window === 'undefined') return null;
  if (!isNativeShell() && !isForcedLocal()) return null;
  if (!engine) engine = new LocalEngine({ store: new IdbStore() });
  return engine;
}
