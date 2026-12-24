import { useEffect, useState } from 'react';

/** 向导「已关闭」标记广播：关闭后路由立刻放行，不必等刷新。 */
const SKIP_EVENT = 'opp:onboarding-skip';

function skipKey(accountId: string): string {
  return 'openpaper:onboarding-skipped:' + accountId;
}

export function isOnboardingSkipped(accountId: string): boolean {
  try {
    return localStorage.getItem(skipKey(accountId)) === '1';
  } catch {
    return false;
  }
}

export function skipOnboarding(accountId: string): void {
  try {
    localStorage.setItem(skipKey(accountId), '1');
  } catch {
    /* 本地存储不可用时只影响持久化，本次仍关闭 */
  }
  window.dispatchEvent(new Event(SKIP_EVENT));
}

/** 按账号读「向导已关闭」标记；skipOnboarding 后立刻更新。 */
export function useOnboardingSkipped(accountId: string | undefined): boolean {
  const [skipped, setSkipped] = useState(() => (accountId ? isOnboardingSkipped(accountId) : false));

  useEffect(() => {
    const sync = () => setSkipped(accountId ? isOnboardingSkipped(accountId) : false);
    sync();
    window.addEventListener(SKIP_EVENT, sync);
    return () => window.removeEventListener(SKIP_EVENT, sync);
  }, [accountId]);

  return skipped;
}
