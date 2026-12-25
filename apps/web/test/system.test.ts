import { afterEach, describe, expect, it, vi } from 'vitest';
import { detectPlatform, systemInfo } from '../src/lib/system';

afterEach(() => {
  vi.unstubAllGlobals();
  delete (globalThis as { window?: unknown }).window;
});

function stubWindow(w: unknown): void {
  (globalThis as { window?: unknown }).window = w;
}

describe('lib/system', () => {
  it('没有壳时算网页端', () => {
    stubWindow({});
    expect(detectPlatform()).toBe('web');
  });

  it('Capacitor 壳分出 iOS 与 Android', () => {
    stubWindow({ Capacitor: { getPlatform: () => 'ios' } });
    expect(detectPlatform()).toBe('ios');
    stubWindow({ Capacitor: { getPlatform: () => 'android' } });
    expect(detectPlatform()).toBe('android');
  });

  it('Tauri 壳按 UA 分出 macOS / Windows / Linux', () => {
    stubWindow({ __TAURI_INTERNALS__: {} });
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' });
    expect(detectPlatform()).toBe('macos');
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' });
    expect(detectPlatform()).toBe('windows');
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' });
    expect(detectPlatform()).toBe('linux');
  });

  it('systemInfo 给出 1.1.0 版本与协议，构建日期是 YYYY/MM/DD 或空串', () => {
    stubWindow({});
    const info = systemInfo();
    expect(info.version).toBe('1.1.0');
    expect(info.protocol).toBe('1.0.0');
    expect(info.platform).toBe('web');
    expect(info.build === '' || /^\d{4}\/\d{2}\/\d{2}$/.test(info.build)).toBe(true);
  });
});
