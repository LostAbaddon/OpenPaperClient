import { describe, expect, it } from 'vitest';
import { keywordSearchText } from '@opp/core';
import { filterFeedPapers } from '../src/lib/feedSearch';
import type { PaperEntity } from '../src/lib/view';

function paper(
  id: string,
  title: string,
  abstract: string,
  authors: string[],
  categories: string[] = ['cs.IR'],
  declared_at?: string,
): PaperEntity {
  const p = {
    entity_id: id,
    title,
    abstract,
    authors: authors.map((name) => ({ name })),
    categories,
    declared_at,
  } as unknown as PaperEntity;
  p._searchText = keywordSearchText(p);
  return p;
}

/** 本地时区的某时刻 → 与 PaperEntity.declared_at 同格式的 UTC RFC 3339 字符串 */
function localIso(year: number, month: number, day: number, hour = 0, minute = 0, second = 0): string {
  return new Date(year, month - 1, day, hour, minute, second).toISOString();
}

const PAPERS = [
  paper('p1', 'Quantum 量子导论', '量子力学与黑洞', ['LostAbaddon'], ['cs.IR']),
  paper('p2', 'Lost in Translation', '量子计算', ['LostAbaddon', 'Li Na'], ['cs.CL']),
  paper('p3', '黑洞与信息', '黑洞蒸发与量子纠缠', ['Zhang Wei'], ['cs.IR']),
  paper('p4', 'GPT (2024) Survey', 'Classical Mechanics', ['Chen Yu'], ['cs.AI']),
];

function ids(query: string): string[] {
  return filterFeedPapers(PAPERS, query).papers.map((p) => p.entity_id);
}

describe('论文流搜索：公式与关键词', () => {
  it('空输入返回全部论文', () => {
    expect(ids('')).toEqual(['p1', 'p2', 'p3', 'p4']);
    expect(ids('   ')).toEqual(['p1', 'p2', 'p3', 'p4']);
  });

  it('按公式示例筛选：作者 + 摘要 或 标题 + 非摘要', () => {
    const query = '(A(LostAbaddon) * D(量子)) + (T(量子) * !D(黑洞))';
    const result = filterFeedPapers(PAPERS, query);
    expect(result.error).toBeNull();
    expect(result.formula).toBe(true);
    expect(result.papers.map((p) => p.entity_id)).toEqual(['p1', 'p2']);
  });

  it('公式筛选保持原有排序', () => {
    expect(ids('D(量子)')).toEqual(['p1', 'p2', 'p3']);
    expect(ids('T(Lost) * !D(黑洞)')).toEqual(['p2']);
  });

  it('不带字段的输入按关键词搜标题、摘要、作者、分类', () => {
    expect(ids('量子')).toEqual(['p1', 'p2', 'p3']);
    expect(ids('Zhang')).toEqual(['p3']);
    expect(ids('cs.ir')).toEqual(['p1', 'p3']);
    // 标题里带括号的普通关键词不会被误当成公式
    const gpt = filterFeedPapers(PAPERS, 'GPT (2024)');
    expect(gpt.error).toBeNull();
    expect(gpt.formula).toBe(false);
    expect(gpt.papers.map((p) => p.entity_id)).toEqual(['p4']);
    // 字母前紧挨着数字的（3D 打印）同样按关键词搜，不报公式错误
    const threeD = filterFeedPapers(PAPERS, '3D (2024)');
    expect(threeD.error).toBeNull();
    expect(threeD.formula).toBe(false);
  });

  it('(xxx) 是基础搜索项，按公式处理且与 xxx 等价', () => {
    const paren = filterFeedPapers(PAPERS, '(量子)');
    expect(paren.error).toBeNull();
    expect(paren.formula).toBe(true);
    expect(paren.papers.map((p) => p.entity_id)).toEqual(['p1', 'p2', 'p3']);
    // (xxx) 同样在标题、摘要、作者、分类里找
    expect(ids('(cs.IR)')).toEqual(['p1', 'p3']);
    expect(ids('(Zhang)')).toEqual(['p3']);
  });

  it('括号里的词组作为一个整体匹配', () => {
    expect(ids('(Lost in Translation)')).toEqual(['p2']);
    expect(ids('Lost in Translation')).toEqual(['p2']);
    expect(ids('(Lost Translation)')).toEqual([]);
  });

  it('C(xxx) 只按分类筛（大小写不敏感的子串）', () => {
    expect(ids('C(cs.IR)')).toEqual(['p1', 'p3']);
    expect(ids('C(cs.ir) * 量子')).toEqual(['p1', 'p3']);
    expect(ids('!C(cs.IR)')).toEqual(['p2', 'p4']);
  });

  it('发布时间 P：按声明发布时间比较', () => {
    const timed = [
      paper('a', 'Early paper', '', [], ['cs.IR'], localIso(2026, 12, 30, 8, 0, 0)),
      paper('b', 'Late paper', '', [], ['cs.IR'], localIso(2026, 12, 31, 18, 0, 0)),
    ];
    const tids = (q: string) => filterFeedPapers(timed, q).papers.map((p) => p.entity_id);
    expect(tids('P < 2026/12/31 12:30')).toEqual(['a']);
    expect(tids('P > 2026/12/31 12:30')).toEqual(['b']);
    expect(tids('P <> 2026/12/31 12:30')).toEqual(['a', 'b']);
    expect(tids('P = 26/12/31 18:00')).toEqual(['b']);
    expect(tids('(P < 2026/12/31 12:30) * Early')).toEqual(['a']);
    const ok = filterFeedPapers(timed, 'P < 2026/12/31 12:30');
    expect(ok.formula).toBe(true);
    expect(ok.error).toBeNull();
  });

  it('P 写错时报公式错误；缺比较符的 P 不算公式', () => {
    const bad = filterFeedPapers(PAPERS, 'P < 2026/2/30');
    expect(bad.error?.code).toBe('INVALID_TIME');
    expect(bad.papers).toEqual([]);
    const noOp = filterFeedPapers(PAPERS, 'P 2026/12/31');
    expect(noOp.error).toBeNull();
    expect(noOp.formula).toBe(false);
  });

  it('Lost * (Abaddon + Tartarus) 这种裸关键词与括号混合的写法', () => {
    expect(ids('Lost * (Translation + 黑洞)')).toEqual(['p1', 'p2']);
    expect(ids('(Lost) * (量子 + Zhang)')).toEqual(['p1', 'p2']);
  });

  it('字段名后面带空格的公式写法也能识别', () => {
    const result = filterFeedPapers(PAPERS, 'T (量子)');
    expect(result.error).toBeNull();
    expect(result.papers.map((p) => p.entity_id)).toEqual(['p1']);
  });

  it('公式写错时如实返回错误，不静默当成没有结果', () => {
    const unknown = filterFeedPapers(PAPERS, 'F(cs.IR)');
    expect(unknown.papers).toEqual([]);
    expect(unknown.error?.code).toBe('UNKNOWN_FIELD');
    expect(unknown.error?.detail.field).toBe('F');

    const unclosed = filterFeedPapers(PAPERS, 'T(量子');
    expect(unclosed.papers).toEqual([]);
    expect(unclosed.error?.code).toBe('UNCLOSED');
    expect(unclosed.error?.at).toBe(2);

    const trailing = filterFeedPapers(PAPERS, 'T(量子) D(物理)');
    expect(trailing.error?.code).toBe('TRAILING');
    expect(trailing.error?.at).toBe(7);
  });

  it('合法公式没有命中时返回空列表且没有错误', () => {
    const none = filterFeedPapers(PAPERS, 'T(不存在的标题)');
    expect(none.error).toBeNull();
    expect(none.papers).toEqual([]);
  });

  it('回归：两个关键词分别搜得到时，A + B 是两次搜索的并集', () => {
    expect(ids('Zhang')).toEqual(['p3']);
    expect(ids('Lost')).toEqual(['p1', 'p2']);
    const both = filterFeedPapers(PAPERS, 'Zhang + Lost');
    expect(both.error).toBeNull();
    expect(both.formula).toBe(true);
    expect(both.papers.map((p) => p.entity_id)).toEqual(['p1', 'p2', 'p3']);
  });

  it('A + B 的结果等于两次单独关键词搜索的并集', () => {
    for (const [a, b] of [
      ['量子', 'Quantum'],
      ['Zhang', 'Lost'],
      ['黑洞', 'Classical'],
    ]) {
      const union = new Set([...ids(a), ...ids(b)]);
      const got = ids(`${a} + ${b}`);
      expect(new Set(got)).toEqual(union);
      expect(got.length).toBe(union.size);
    }
  });

  it('裸关键词参与 * 且、! 非，也能和字段项混用', () => {
    expect(ids('量子 * 黑洞')).toEqual(['p1', 'p3']);
    expect(ids('量子 * !黑洞')).toEqual(['p2']);
    expect(ids('T(量子) + 黑洞')).toEqual(['p1', 'p3']);
    expect(ids('量子+Quantum')).toEqual(['p1', 'p2', 'p3']);
  });
});
