// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FeedPage } from '../src/pages/FeedPage';

const appMock = vi.hoisted(() => ({
  refreshSubscriptions: vi.fn(async () => {}),
  toast: vi.fn(),
  offline: false,
}));

beforeEach(() => {
  appMock.refreshSubscriptions.mockClear();
  appMock.toast.mockClear();
  appMock.offline = false;
});

vi.mock('../src/lib/state', async () => {
  const React = await import('react');
  const { translate } = await import('@opp/i18n');
  const paper = (id: string, title: string, abstract: string, names: string[]) => ({
    entity_id: id,
    alias_ids: [id],
    title,
    authors: names.map((name) => ({ name })),
    primary: {},
    categories: ['cs.IR'],
    categoryLabel: 'cs.IR',
    categoryNorm: 'cs.IR',
    abstract,
    contents: [],
    venue: null,
    year: null,
    anchor: '2026-01-01T00:00:00Z',
    declared_at: '2026-01-01T00:00:00Z',
    flags: [],
    status: 'active',
    entry_removed: false,
    sources: [],
    versions: [],
    claims: [],
    verified_author_keys: [],
    verified_author_names: [],
    disputed: false,
    sigma: 0.5,
    pi: 0.5,
    tau: 0,
    S: 0.5,
    myRating: null,
    myComment: null,
    pending: false,
    comments: [],
    otherRatings: [],
    unverified_alias: false,
    publisher_ids: [],
    repo_urls: [],
    _searchText: `${title} ${names.join(' ')} cs.IR ${abstract}`,
  });
  const papers = [
    paper('p1', 'Quantum 量子导论', '量子力学与黑洞', ['LostAbaddon']),
    paper('p2', 'Lost in Translation', '量子计算', ['LostAbaddon', 'Li Na']),
    paper('p3', '黑洞与信息', '黑洞蒸发与量子纠缠', ['Zhang Wei']),
  ];
  return {
    useApp: () => {
      const [query, setQuery] = React.useState('');
      return {
        view: { papers, byId: new Map(), byPaperId: new Map() },
        t: (key: string, params?: Record<string, string | number>) => translate('zh-CN', key, params),
        query,
        setQuery,
        mode: 'standard',
        setMode: () => {},
        offline: appMock.offline,
        outbox: [],
        lang: 'zh-CN',
        setLang: () => {},
        toast: appMock.toast,
        addBlock: async () => {},
        saveWeights: async () => {},
        snapshot: null,
        refreshSubscriptions: appMock.refreshSubscriptions,
      };
    },
  };
});

function renderFeed() {
  return render(createElement(MemoryRouter, null, createElement(FeedPage)));
}

describe('论文流页面：搜索公式', () => {
  afterEach(() => cleanup());

  it('输入公式实时筛选论文', () => {
    renderFeed();
    expect(screen.getByText('黑洞与信息')).toBeTruthy();
    expect(screen.getByRole('searchbox')).toBeTruthy();
    expect(screen.getByText(/公式里可混用 T\(标题\)/)).toBeTruthy();

    const input = screen.getByRole('searchbox');
    fireEvent.change(input, { target: { value: '(A(LostAbaddon) * D(量子)) + (T(量子) * !D(黑洞))' } });
    expect(screen.getByText('Quantum 量子导论')).toBeTruthy();
    expect(screen.getByText('Lost in Translation')).toBeTruthy();
    expect(screen.queryByText('黑洞与信息')).toBeNull();
  });

  it('公式写错时显示错误提示，不显示论文列表', () => {
    renderFeed();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'F(cs.IR)' } });
    expect(screen.getByRole('alert').textContent).toContain('不认识的字段「F」：只能用 T（标题）、D（摘要）、A（作者）、C（分类）');
    expect(screen.queryByText('Quantum 量子导论')).toBeNull();
  });

  it('不写公式时按关键词筛选；没有命中时给出提示', () => {
    renderFeed();
    const input = screen.getByRole('searchbox');
    fireEvent.change(input, { target: { value: '量子' } });
    expect(screen.getByText('Quantum 量子导论')).toBeTruthy();
    expect(screen.getByText('Lost in Translation')).toBeTruthy();
    expect(screen.getByText('黑洞与信息')).toBeTruthy();

    fireEvent.change(input, { target: { value: 'T(不存在的标题)' } });
    expect(screen.getByText('没有匹配的论文')).toBeTruthy();
  });

  it('裸关键词用 + 连接时按并集筛选（回归）', () => {
    renderFeed();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '黑洞 + Zhang' } });
    expect(screen.getByText('Quantum 量子导论')).toBeTruthy();
    expect(screen.getByText('黑洞与信息')).toBeTruthy();
    expect(screen.queryByText('Lost in Translation')).toBeNull();
  });

  it('分类 C(…) 与发布时间 P 也能筛', () => {
    renderFeed();
    const input = screen.getByRole('searchbox');
    fireEvent.change(input, { target: { value: 'C(cs.IR) * 黑洞' } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Quantum 量子导论')).toBeTruthy();
    expect(screen.getByText('黑洞与信息')).toBeTruthy();
    expect(screen.queryByText('Lost in Translation')).toBeNull();

    // 三篇的 declared_at 都是 2026-01-01T00:00:00Z，无论本地时区如何都晚于 2025/12/31 00:00
    fireEvent.change(input, { target: { value: 'P > 2025/12/31' } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Quantum 量子导论')).toBeTruthy();
    expect(screen.getByText('黑洞与信息')).toBeTruthy();
    expect(screen.getByText('Lost in Translation')).toBeTruthy();
  });
});

async function renderFeedAsync() {
  let r!: ReturnType<typeof render>;
  await act(async () => {
    r = render(createElement(MemoryRouter, null, createElement(FeedPage)));
  });
  return r;
}

describe('论文流页面：强制刷新', () => {
  afterEach(() => cleanup());

  it('进入论文流页面时自动强制更新一次，重渲染不会重复触发', async () => {
    const r = await renderFeedAsync();
    expect(appMock.refreshSubscriptions).toHaveBeenCalledTimes(1);

    await act(async () => {
      r.rerender(createElement(MemoryRouter, null, createElement(FeedPage)));
    });
    expect(appMock.refreshSubscriptions).toHaveBeenCalledTimes(1);
  });

  it('顶栏的强制刷新按钮只有图标、没有文字', async () => {
    await renderFeedAsync();
    const btn = screen.getByRole('button', { name: '强制刷新' });
    expect(btn.textContent).toBe('');
    expect(btn.querySelector('svg')).toBeTruthy();
  });

  it('点强制刷新按钮会再强制更新一次', async () => {
    await renderFeedAsync();
    const btn = screen.getByRole('button', { name: '强制刷新' }) as HTMLButtonElement;
    expect(btn.disabled).toBe(false);

    await act(async () => {
      fireEvent.click(btn);
    });
    expect(appMock.refreshSubscriptions).toHaveBeenCalledTimes(2);
    expect(appMock.toast).toHaveBeenCalledWith('已同步');
  });

  it('离线时进入页面不强制更新，按钮禁用', async () => {
    appMock.offline = true;
    await renderFeedAsync();
    expect(appMock.refreshSubscriptions).not.toHaveBeenCalled();
    expect((screen.getByRole('button', { name: '强制刷新' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

