import { useSyncExternalStore } from 'react';

/**
 * 全局「正在工作」计数（docs 08 §7）：
 * 所有等待都可能被感知的位置（api() 调用、Argon2id 密钥派生、导入导出等）都登记到这里，
 * 界面据此显示顶部的进度条与「处理中…」毛玻璃提示，四端共用同一套 web 前端。
 */
type Listener = () => void;

let count = 0;
const listeners = new Set<Listener>();

function emit() {
  for (const fn of listeners) fn();
}

export function subscribeActivity(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function activityCount(): number {
  return count;
}

/** 登记一项正在进行的工作；返回结束函数（可重复调用，只生效一次）。 */
export function beginActivity(): () => void {
  count += 1;
  emit();
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    count = Math.max(0, count - 1);
    emit();
  };
}

/** 让浏览器先把「正在工作」画出来，再执行可能阻塞主线程的同步计算（如 Argon2id）。 */
export function paintFirst(): Promise<void> {
  return new Promise<void>((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => setTimeout(resolve, 0));
    } else {
      setTimeout(resolve, 0);
    }
  });
}

/** 包一层：fn 执行期间计入全局活动，并在开始前先让界面画出等待提示。 */
export async function withActivity<T>(fn: () => T | Promise<T>): Promise<T> {
  const end = beginActivity();
  try {
    await paintFirst();
    return await fn();
  } finally {
    end();
  }
}

/** React 端读取当前活动数（>= 1 表示有活在跑）。 */
export function useActivityCount(): number {
  return useSyncExternalStore(subscribeActivity, activityCount, activityCount);
}
