import {
  SearchFormulaError,
  compileSearchFormula,
  filterBySearchFormula,
  looksLikeSearchFormula,
  matchesSearchKeyword,
} from '@opp/core';
import type { PaperEntity } from './view';

export interface FeedSearchResult {
  /** 过滤后的论文（保持传入顺序） */
  papers: PaperEntity[];
  /** 按搜索公式解析时的错误；没在搜或公式合法时为 null */
  error: SearchFormulaError | null;
  /** 这次输入是否按搜索公式解析 */
  formula: boolean;
}

/**
 * 论文流搜索：输入里出现运算符 `+` / `*` / `!`、`T(…)` / `D(…)` / `A(…)` / `C(…)` 字段项、`P` 加比较符的
 * 发布时间项，或整段括号包住的 `(xxx)`，就按搜索公式筛选（语法见 @opp/core 的 search.ts）；
 * 公式里的裸关键词与普通关键词走同一套匹配（matchesSearchKeyword：标题、摘要、作者、分类）。
 * 都不出现时整段输入按普通关键词筛选（同样是这四个字段，大小写不敏感的子串）。
 * 公式写错时返回公式错误并把结果置空，由界面如实提示，不静默当成「没有结果」。
 */
export function filterFeedPapers(papers: PaperEntity[], query: string): FeedSearchResult {
  const text = query.trim();
  if (!text) return { papers, error: null, formula: false };
  if (looksLikeSearchFormula(text)) {
    try {
      const compiled = compileSearchFormula(text);
      return { papers: filterBySearchFormula(papers, compiled), error: null, formula: true };
    } catch (error) {
      if (error instanceof SearchFormulaError) return { papers: [], error, formula: true };
      throw error;
    }
  }
  return {
    papers: papers.filter((p) => matchesSearchKeyword(p, text)),
    error: null,
    formula: false,
  };
}
