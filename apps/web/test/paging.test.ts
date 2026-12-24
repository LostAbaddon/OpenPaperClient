// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { FEED_PAGE_SIZE, nextVisible, usePagedList } from '../src/lib/paging';

function Harness({ items, resetKey = 'k' }: { items: string[]; resetKey?: string }) {
  const { shown, hasMore, sentinelRef } = usePagedList(items, resetKey);
  return createElement(
    'div',
    null,
    createElement(
      'ul',
      { 'data-testid': 'list' },
      shown.map((x) => createElement('li', { key: x }, x)),
    ),
    hasMore ? createElement('div', { 'data-testid': 'sentinel', ref: sentinelRef }) : null,
  );
}

let callbacks: IntersectionObserverCallback[] = [];
class FakeIO {
  root = null;
  rootMargin = '';
  thresholds: number[] = [];
  constructor(cb: IntersectionObserverCallback) {
    callbacks.push(cb);
  }
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}

function intersect() {
  const cb = callbacks.at(-1);
  if (!cb) throw new Error('没有观察到哨兵');
  act(() => cb([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver));
}

describe('论文流分页', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    callbacks = [];
  });

  it('下一批可见条数每次加 20，不超过总数', () => {
    expect(FEED_PAGE_SIZE).toBe(20);
    expect(nextVisible(20, 45)).toBe(40);
    expect(nextVisible(40, 45)).toBe(45);
    expect(nextVisible(20, 3)).toBe(20);
  });

  it('一次 20 条，哨兵滚入视口后再加载 20 条，加载完哨兵消失', () => {
    vi.stubGlobal('IntersectionObserver', FakeIO as unknown as typeof IntersectionObserver);
    const items = Array.from({ length: 45 }, (_, i) => `p${i}`);
    render(createElement(Harness, { items }));
    expect(screen.getByTestId('list').children.length).toBe(20);
    expect(screen.getByTestId('sentinel')).toBeTruthy();

    intersect();
    expect(screen.getByTestId('list').children.length).toBe(40);
    expect(screen.getByTestId('sentinel')).toBeTruthy();

    intersect();
    expect(screen.getByTestId('list').children.length).toBe(45);
    expect(screen.queryByTestId('sentinel')).toBeNull();
  });

  it('不到 20 条时不渲染哨兵', () => {
    vi.stubGlobal('IntersectionObserver', FakeIO as unknown as typeof IntersectionObserver);
    render(createElement(Harness, { items: ['a', 'b', 'c'] }));
    expect(screen.getByTestId('list').children.length).toBe(3);
    expect(screen.queryByTestId('sentinel')).toBeNull();
  });

  it('resetKey 变化（换搜索词 / 排序）回到第一批 20 条', () => {
    vi.stubGlobal('IntersectionObserver', FakeIO as unknown as typeof IntersectionObserver);
    const items = Array.from({ length: 45 }, (_, i) => `p${i}`);
    const { rerender } = render(createElement(Harness, { items, resetKey: 'a' }));
    intersect();
    expect(screen.getByTestId('list').children.length).toBe(40);
    rerender(createElement(Harness, { items, resetKey: 'b' }));
    expect(screen.getByTestId('list').children.length).toBe(20);
  });
});
