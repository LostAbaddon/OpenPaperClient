/** 构建时由 vite.config.ts 的 define 注入（apps/web/package.json 的 version、构建日期、OPP 协议版本）。 */
declare const __APP_VERSION__: string;
declare const __APP_BUILD__: string;
declare const __OPP_PROTOCOL__: string;

export type Platform = 'web' | 'macos' | 'windows' | 'linux' | 'ios' | 'android';

export interface SystemInfo {
  version: string;
  protocol: string;
  build: string;
  platform: Platform;
}

function injected(read: () => unknown, fallback: string): string {
  try {
    const v = read();
    return typeof v === 'string' && v.length > 0 ? v : fallback;
  } catch {
    return fallback;
  }
}

/**
 * 当前运行在哪一端：Capacitor 壳 → ios / android；Tauri 壳 → 按 UA 分 macos / windows / linux；
 * 其余（浏览器）算网页端。设置页页脚的「运行端」用它。
 */
export function detectPlatform(): Platform {
  if (typeof window === 'undefined') return 'web';
  const w = window as unknown as { Capacitor?: { getPlatform?: () => string }; __TAURI_INTERNALS__?: unknown };
  const cap = w.Capacitor?.getPlatform?.();
  if (cap === 'ios') return 'ios';
  if (cap === 'android') return 'android';
  if (w.__TAURI_INTERNALS__) {
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    if (/Mac/i.test(ua)) return 'macos';
    if (/Windows/i.test(ua)) return 'windows';
    return 'linux';
  }
  return 'web';
}

/** 设置页最下方那行系统信息：应用版本、OPP 协议版本、构建日期、运行端。 */
export function systemInfo(): SystemInfo {
  return {
    version: injected(() => __APP_VERSION__, '1.1.0'),
    protocol: injected(() => __OPP_PROTOCOL__, '1.0.0'),
    build: injected(() => __APP_BUILD__, ''),
    platform: detectPlatform(),
  };
}
