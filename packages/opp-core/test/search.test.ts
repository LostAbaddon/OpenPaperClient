import { describe, expect, it } from 'vitest';
import {
  SEARCH_FORMULA_MAX_LENGTH,
  SEARCH_FORMULA_MAX_TERMS,
  SearchFormulaError,
  compileSearchFormula,
  filterBySearchFormula,
  keywordSearchText,
  looksLikeSearchFormula,
  matchesSearchFormula,
  matchesSearchKeyword,
  type SearchFormulaCandidate,
  type SearchFormulaErrorCode,
} from '../src/search';

interface Paper extends SearchFormulaCandidate {
  id: string;
}

interface PaperOpts {
  categories?: string[];
  declared_at?: string;
}

function paper(id: string, title: string, abstract: string, authors: string[], opts: PaperOpts = {}): Paper {
  return {
    id,
    title,
    abstract,
    authors: authors.map((name) => ({ name })),
    categories: opts.categories ?? [],
    declared_at: opts.declared_at,
  };
}

/** 本地时区的某时刻 → 与 PaperEntity.declared_at 同格式的 UTC RFC 3339 字符串 */
function localIso(year: number, month: number, day: number, hour = 0, minute = 0, second = 0): string {
  return new Date(year, month - 1, day, hour, minute, second).toISOString();
}

const PAPERS: Paper[] = [
  paper('p1', 'Quantum 量子导论', '量子力学与黑洞', ['LostAbaddon'], { categories: ['cs.IR'] }),
  paper('p2', 'Lost in Translation', '量子计算', ['LostAbaddon', 'Li Na'], { categories: ['cs.CL'] }),
  paper('p3', '黑洞与信息', '黑洞蒸发与量子纠缠', ['Zhang Wei'], { categories: ['cs.IR'] }),
  paper('p4', 'A Study of Nothing', ' Classical Mechanics ', ['Chen Yu'], { categories: ['cs.AI'] }),
];

function ids(list: Paper[]): string[] {
  return list.map((p) => p.id);
}

function errorOf(formula: string): SearchFormulaError {
  try {
    compileSearchFormula(formula);
  } catch (error) {
    expect(error).toBeInstanceOf(SearchFormulaError);
    return error as SearchFormulaError;
  }
  throw new Error(`公式「${formula}」应当报错`);
}

function codeOf(formula: string): SearchFormulaErrorCode {
  return errorOf(formula).code;
}

describe('搜索公式：基础搜索项', () => {
  it('T 匹配标题、D 匹配摘要、A 匹配任一作者名（大小写不敏感的子串匹配）', () => {
    expect(filterBySearchFormula(PAPERS, 'T(量子)').map((p) => p.id)).toEqual(['p1']);
    expect(filterBySearchFormula(PAPERS, 'D(量子)').map((p) => p.id)).toEqual(['p1', 'p2', 'p3']);
    expect(filterBySearchFormula(PAPERS, 'A(lostabaddon)').map((p) => p.id)).toEqual(['p1', 'p2']);
    expect(filterBySearchFormula(PAPERS, 'T(Lost)').map((p) => p.id)).toEqual(['p2']);
    expect(filterBySearchFormula(PAPERS, 'D(classical)').map((p) => p.id)).toEqual(['p4']);
  });

  it('括号里的首尾空白去掉，中间内容原样匹配', () => {
    expect(filterBySearchFormula(PAPERS, '  T( 量子导论 )  ').map((p) => p.id)).toEqual(['p1']);
    expect(filterBySearchFormula(PAPERS, 'D(量子 力学)')).toEqual([]);
  });

  it('作者按单个作者名匹配，不会把两位作者拼起来当成一个名字', () => {
    const authors = [paper('x', 'X', '', ['Zhang', 'Wei'])];
    expect(filterBySearchFormula(authors, 'A(Zhang Wei)')).toEqual([]);
    expect(filterBySearchFormula(authors, 'A(Zhang)').map((p) => p.id)).toEqual(['x']);
  });

  it('括号内容可以再带括号', () => {
    const list = [paper('a', 'Lost (2020) Review', '', [])];
    expect(filterBySearchFormula(list, 'T(Lost (2020))').map((p) => p.id)).toEqual(['a']);
  });

  it('字段缺失时按空串处理', () => {
    expect(matchesSearchFormula('D(量子)', { title: '量子' })).toBe(false);
    expect(matchesSearchFormula('!D(量子)', { title: '量子' })).toBe(true);
    expect(matchesSearchFormula('A(Lost)', { authors: [{ name: null }] })).toBe(false);
  });
});

describe('搜索公式：运算与优先级', () => {
  it('需求示例：(A(LostAbaddon) * D(量子)) + (T(量子) * !D(黑洞))', () => {
    const formula = '(A(LostAbaddon) * D(量子)) + (T(量子) * !D(黑洞))';
    // p1：作者 LostAbaddon 且摘要含「量子」→ 命中（虽然摘要也有黑洞，但那是第二项的条件）
    // p2：作者 LostAbaddon 且摘要含「量子」→ 命中
    // p3：标题不含「量子」→ 不命中
    expect(filterBySearchFormula(PAPERS, formula).map((p) => p.id)).toEqual(['p1', 'p2']);
  });

  it('! 表示不含：T(量子) * !D(黑洞)', () => {
    const list = [
      paper('a', '量子 A', '无', []),
      paper('b', '量子 B', '黑洞', []),
      paper('c', '经典 C', '无', []),
    ];
    expect(filterBySearchFormula(list, 'T(量子) * !D(黑洞)').map((p) => p.id)).toEqual(['a']);
  });

  it('+ 是或、* 是且，* 优先级高于 +', () => {
    expect(filterBySearchFormula(PAPERS, 'T(量子) + D(量子)').map((p) => p.id)).toEqual(['p1', 'p2', 'p3']);
    expect(filterBySearchFormula(PAPERS, 'T(量子) * D(量子)').map((p) => p.id)).toEqual(['p1']);
    // T(量子) + (D(量子) * A(Zhang Wei))：p1 / p3（T 或 D*A）都命中，p2 不命中
    const plusAnd = filterBySearchFormula(PAPERS, 'T(量子) + D(量子) * A(Zhang Wei)');
    expect(ids(plusAnd)).toEqual(['p1', 'p3']);
    // (T(量子) + D(量子)) * A(Zhang Wei)：只有 p3
    const grouped = filterBySearchFormula(PAPERS, '(T(量子) + D(量子)) * A(Zhang Wei)');
    expect(ids(grouped)).toEqual(['p3']);
  });

  it('! 优先级高于 &&，且可以套在括号上', () => {
    expect(matchesSearchFormula('!T(量子) * D(量子)', { title: '无', abstract: '量子' })).toBe(true);
    expect(matchesSearchFormula('!(T(量子) + D(量子))', { title: '无', abstract: '无' })).toBe(true);
    expect(matchesSearchFormula('!(T(量子) + D(量子))', { title: '量子', abstract: '无' })).toBe(false);
    expect(matchesSearchFormula('!!T(量子)', { title: '量子' })).toBe(true);
  });

  it('支持任意空白与换行', () => {
    const formula = '(\n  A(LostAbaddon) * D(量子)\n) +\n(T(量子) * !D(黑洞))';
    expect(filterBySearchFormula(PAPERS, formula).map((p) => p.id)).toEqual(['p1', 'p2']);
  });

  it('筛完保持传入顺序', () => {
    const list = [
      paper('z', '量子 Z', '无', []),
      paper('a', '量子 A', '无', []),
    ];
    expect(filterBySearchFormula(list, 'T(量子)').map((p) => p.id)).toEqual(['z', 'a']);
  });

  it('matchesSearchFormula 可以接受已编译的公式', () => {
    const compiled = compileSearchFormula('T(量子)');
    expect(matchesSearchFormula(compiled, { title: '量子' })).toBe(true);
    expect(compiled.formula).toBe('T(量子)');
  });
});

describe('搜索公式：语法树与报错', () => {
  it('编译得到对应的语法树', () => {
    const compiled = compileSearchFormula('T(a) * !D(b) + A(c)');
    expect(compiled.ast).toEqual({
      type: 'or',
      left: {
        type: 'and',
        left: { type: 'term', field: 'T', keyword: 'a' },
        right: { type: 'not', expr: { type: 'term', field: 'D', keyword: 'b' } },
      },
      right: { type: 'term', field: 'A', keyword: 'c' },
    });
  });

  it('空公式报 EMPTY', () => {
    expect(codeOf('')).toBe('EMPTY');
    expect(codeOf('   \n ')).toBe('EMPTY');
  });

  it('字段名只能是 T / D / A / C（P 用于比较发布时间）', () => {
    const err = errorOf('F(cs.IR)');
    expect(err.code).toBe('UNKNOWN_FIELD');
    expect(err.detail.field).toBe('F');
    expect(err.at).toBe(1);
    expect(codeOf('t(量子)')).toBe('UNKNOWN_FIELD');
    expect(codeOf('Title(量子)')).toBe('UNKNOWN_FIELD');
  });

  it('字段后面缺左括号报 EXPECTED_OPEN', () => {
    const err = errorOf('T 量子');
    expect(err.code).toBe('EXPECTED_OPEN');
    expect(err.detail.field).toBe('T');
  });

  it('括号没有配对报 UNCLOSED', () => {
    const term = errorOf('T(量子');
    expect(term.code).toBe('UNCLOSED');
    expect(term.at).toBe(2);
    const group = errorOf('(T(量子) + D(物理)');
    expect(group.code).toBe('UNCLOSED');
    expect(group.at).toBe(1);
    expect(codeOf('T(a(b)')).toBe('UNCLOSED');
  });

  it('空的搜索项报 EMPTY_TERM', () => {
    const err = errorOf('T(   )');
    expect(err.code).toBe('EMPTY_TERM');
    expect(err.detail.field).toBe('T');
  });

  it('运算符放错位置 / 缺搜索项 / 多出内容都会报错', () => {
    expect(codeOf('* T(a)')).toBe('UNEXPECTED');
    expect(codeOf('T(a) +')).toBe('MISSING_TERM');
    expect(codeOf('!')).toBe('MISSING_TERM');
    expect(codeOf('T(a) D(b)')).toBe('TRAILING');
    expect(codeOf('T(a) + )')).toBe('UNEXPECTED');
    const trailing = errorOf('T(a) D(b)');
    expect(trailing.at).toBe(6);
    expect(trailing.detail.value).toBe('D(b)');
    // 两个搜索项之间没有运算符：`-` 不是运算符，被当成多出来的内容
    const dash = errorOf('T(a) - D(b)');
    expect(dash.code).toBe('TRAILING');
    expect(dash.at).toBe(6);
  });

  it('公式长度与搜索项数量有上限', () => {
    const long = `T(${'a'.repeat(SEARCH_FORMULA_MAX_LENGTH)})`;
    const longErr = errorOf(long);
    expect(longErr.code).toBe('TOO_LONG');
    expect(longErr.detail.max).toBe(SEARCH_FORMULA_MAX_LENGTH);

    const terms = Array.from({ length: SEARCH_FORMULA_MAX_TERMS + 1 }, () => 'T(a)').join(' + ');
    const manyErr = errorOf(terms);
    expect(manyErr.code).toBe('TOO_MANY_TERMS');
    expect(manyErr.detail.n).toBe(SEARCH_FORMULA_MAX_TERMS + 1);
    expect(manyErr.detail.max).toBe(SEARCH_FORMULA_MAX_TERMS);
  });

  it('looksLikeSearchFormula：带运算符、字段项或 (xxx) 的输入按公式处理', () => {
    expect(looksLikeSearchFormula('T(量子)')).toBe(true);
    expect(looksLikeSearchFormula('(A(LostAbaddon) * D(量子))')).toBe(true);
    expect(looksLikeSearchFormula('(T (量子))')).toBe(true);
    expect(looksLikeSearchFormula('C(cs.IR) + T(a)')).toBe(true);
    // 裸关键词用运算符连起来也是公式
    expect(looksLikeSearchFormula('Alignment + LEAN')).toBe(true);
    expect(looksLikeSearchFormula('Alignment+LEAN')).toBe(true);
    expect(looksLikeSearchFormula('量子 * !黑洞')).toBe(true);
    // (xxx) 这种基础项写法
    expect(looksLikeSearchFormula('(量子)')).toBe(true);
    expect(looksLikeSearchFormula('(量子 导论)')).toBe(true);
    expect(looksLikeSearchFormula(' ((量子)) ')).toBe(true);
    expect(looksLikeSearchFormula('Lost * (Abaddon + Tartarus)')).toBe(true);
    expect(looksLikeSearchFormula('量子')).toBe(false);
    expect(looksLikeSearchFormula('GPT (2024)')).toBe(false);
    // 字母前面紧挨着数字或别的字符（3D 打印、v2 版）不是公式
    expect(looksLikeSearchFormula('3D (2024)')).toBe(false);
    expect(looksLikeSearchFormula('v2 (beta)')).toBe(false);
    // 括号没有包住整段（(a) (b)）或后面还有内容（(量子) 导论）都不是 (xxx) 基础项
    expect(looksLikeSearchFormula('(a) (b)')).toBe(false);
    expect(looksLikeSearchFormula('(量子) 导论')).toBe(false);
    // P 加比较符的发布时间项
    expect(looksLikeSearchFormula('P < 2026/12/31')).toBe(true);
    expect(looksLikeSearchFormula('P<2026/12/31 12:30')).toBe(true);
    expect(looksLikeSearchFormula('(P < 2026/12/31 12:30)')).toBe(true);
    expect(looksLikeSearchFormula('Lost * (P <= 2026/12/31)')).toBe(true);
    // 缺比较符的 P、别的词里的 P 都不算公式
    expect(looksLikeSearchFormula('P 2026/12/31')).toBe(false);
    expect(looksLikeSearchFormula('GPT < 5')).toBe(false);
    expect(looksLikeSearchFormula('')).toBe(false);
  });
});

describe('搜索公式：裸关键词', () => {
  it('裸关键词在标题、作者名、摘要里做子串匹配', () => {
    expect(ids(filterBySearchFormula(PAPERS, '量子'))).toEqual(['p1', 'p2', 'p3']);
    expect(ids(filterBySearchFormula(PAPERS, 'lostabaddon'))).toEqual(['p1', 'p2']);
    expect(ids(filterBySearchFormula(PAPERS, '黑洞'))).toEqual(['p1', 'p3']);
  });

  it('A + B 是两次关键词搜索的并集（回归：Alignment + LEAN 曾搜不到）', () => {
    const list = [
      paper('a', 'Alignment and preference learning', '', []),
      paper('b', 'LEAN formalization of algebra', '', []),
      paper('c', 'Unrelated work', '', []),
    ];
    expect(ids(filterBySearchFormula(list, 'Alignment'))).toEqual(['a']);
    expect(ids(filterBySearchFormula(list, 'LEAN'))).toEqual(['b']);
    expect(ids(filterBySearchFormula(list, 'Alignment + LEAN'))).toEqual(['a', 'b']);
    expect(ids(filterBySearchFormula(list, 'Alignment * LEAN'))).toEqual([]);
  });

  it('运算符两侧不要求空格：Alignment+LEAN 同样是并集', () => {
    const list = [paper('a', 'Alignment', '', []), paper('b', 'LEAN', '', [])];
    expect(ids(filterBySearchFormula(list, 'Alignment+LEAN'))).toEqual(['a', 'b']);
  });

  it('裸关键词可以和字段项混用，同样受 * 优先于 + 的约束', () => {
    expect(ids(filterBySearchFormula(PAPERS, 'T(量子) + 黑洞'))).toEqual(['p1', 'p3']);
    // T(量子) + 黑洞 * A(Zhang Wei)：T(量子) 命中 p1；黑洞 且 作者 Zhang Wei 命中 p3 → p1、p3
    expect(ids(filterBySearchFormula(PAPERS, 'T(量子) + 黑洞 * A(Zhang Wei)'))).toEqual(['p1', 'p3']);
    // (T(量子) + 黑洞) * A(Zhang Wei)：只剩 p3
    expect(ids(filterBySearchFormula(PAPERS, '(T(量子) + 黑洞) * A(Zhang Wei)'))).toEqual(['p3']);
  });

  it('! 可以否定裸关键词', () => {
    expect(ids(filterBySearchFormula(PAPERS, '!量子'))).toEqual(['p4']);
    expect(ids(filterBySearchFormula(PAPERS, '量子 * !黑洞'))).toEqual(['p2']);
  });

  it('带空格的裸关键词算一个关键词（首尾空白去掉、连续空白折叠成一个）', () => {
    expect(ids(filterBySearchFormula(PAPERS, 'Lost in Translation'))).toEqual(['p2']);
    expect(ids(filterBySearchFormula(PAPERS, 'lost   in'))).toEqual(['p2']);
  });

  it('裸关键词的语法树节点是 keyword', () => {
    expect(compileSearchFormula('量子 + T(a)').ast).toEqual({
      type: 'or',
      left: { type: 'keyword', keyword: '量子' },
      right: { type: 'term', field: 'T', keyword: 'a' },
    });
  });

  it('(xxx) 与 xxx 等价：括号里的裸关键词同样在标题、摘要、作者名里找', () => {
    expect(ids(filterBySearchFormula(PAPERS, '(量子)'))).toEqual(['p1', 'p2', 'p3']);
    expect(ids(filterBySearchFormula(PAPERS, '( 黑洞 )'))).toEqual(['p1', 'p3']);
    expect(ids(filterBySearchFormula(PAPERS, '!((黑洞))'))).toEqual(['p2', 'p4']);
    expect(ids(filterBySearchFormula(PAPERS, '(Lost) + (量子)'))).toEqual(['p1', 'p2', 'p3']);
    expect(compileSearchFormula('(量子)').ast).toEqual({ type: 'keyword', keyword: '量子' });
  });

  it('需求示例：Lost * (Abaddon + Tartarus)', () => {
    const list = [
      paper('a', 'Lost in Tartarus', '', []),
      paper('b', 'Abaddon rising', 'a lost dream', []),
      paper('c', 'Lost and found', '', ['Tartarus']),
      paper('d', 'Lost in Translation', '量子', ['Li Na']),
      paper('e', 'Abaddon rising', '', []),
    ];
    // a：标题里 Lost 与 Tartarus；b：摘要里 lost、标题里 Abaddon；c：标题里 Lost、作者里 Tartarus；
    // d：只有 Lost；e：只有 Abaddon → 取 a、b、c
    expect(ids(filterBySearchFormula(list, 'Lost * (Abaddon + Tartarus)'))).toEqual(['a', 'b', 'c']);
  });

  it('keywordSearchText 按标题、作者名、分类、摘要拼成小写文本', () => {
    expect(
      keywordSearchText({
        title: 'Quantum 量子导论',
        authors: [{ name: 'LostAbaddon' }],
        categories: ['cs.IR'],
        abstract: '量子力学',
      }),
    ).toBe('quantum 量子导论 lostabaddon cs.ir 量子力学');
    expect(keywordSearchText({})).toBe('');
  });

  it('裸关键词在标题、摘要、作者名、分类里找', () => {
    expect(ids(filterBySearchFormula(PAPERS, 'cs.ir'))).toEqual(['p1', 'p3']);
    expect(ids(filterBySearchFormula(PAPERS, '(cs.ir)'))).toEqual(['p1', 'p3']);
    expect(matchesSearchKeyword({ categories: ['cs.IR'] }, 'cs.i')).toBe(true);
    expect(matchesSearchKeyword({ authors: [{ name: 'Lost Abaddon' }] }, 'lost abaddon')).toBe(true);
    expect(matchesSearchKeyword({ title: 'x' }, '')).toBe(false);
  });

  it('带空格的字符串作为一个整体匹配，不跨字段拼接', () => {
    const list = [
      paper('a', 'Lost Abaddon', '', []),
      paper('b', 'Lost in Abaddon', '', []),
      paper('c', 'Lost', '', ['Abaddon']),
      paper('d', '', '', [], { categories: ['Lost Abaddon Studies'] }),
    ];
    expect(ids(filterBySearchFormula(list, '(Lost Abaddon)'))).toEqual(['a', 'd']);
    expect(ids(filterBySearchFormula(list, 'Lost Abaddon'))).toEqual(['a', 'd']);
    expect(ids(filterBySearchFormula(list, '(lost   abaddon)'))).toEqual(['a', 'd']);
  });
});

describe('搜索公式：分类 C(xxx)', () => {
  it('C 匹配任一分类（大小写不敏感的子串）', () => {
    expect(ids(filterBySearchFormula(PAPERS, 'C(cs.IR)'))).toEqual(['p1', 'p3']);
    expect(ids(filterBySearchFormula(PAPERS, 'C(cs.ir)'))).toEqual(['p1', 'p3']);
    expect(ids(filterBySearchFormula(PAPERS, 'C(cs)'))).toEqual(['p1', 'p2', 'p3', 'p4']);
    expect(ids(filterBySearchFormula(PAPERS, 'C(quant-ph)'))).toEqual([]);
  });

  it('C 与其他项一起运算', () => {
    expect(ids(filterBySearchFormula(PAPERS, 'C(cs.IR) * T(量子)'))).toEqual(['p1']);
    expect(ids(filterBySearchFormula(PAPERS, 'C(cs.IR) + A(Zhang Wei)'))).toEqual(['p1', 'p3']);
    expect(ids(filterBySearchFormula(PAPERS, '!C(cs.IR)'))).toEqual(['p2', 'p4']);
  });

  it('没有分类的论文不匹配 C', () => {
    expect(matchesSearchFormula('C(cs.IR)', { title: 'x' })).toBe(false);
    expect(matchesSearchFormula('!C(cs.IR)', { title: 'x' })).toBe(true);
  });
});

describe('搜索公式：发布时间 P', () => {
  const timed = [
    paper('before', 'Before', '', [], { declared_at: localIso(2026, 12, 31, 12, 29, 59) }),
    paper('equal', 'Equal', '', [], { declared_at: localIso(2026, 12, 31, 12, 30, 0) }),
    paper('after', 'After', '', [], { declared_at: localIso(2026, 12, 31, 12, 30, 1) }),
    paper('nodate', 'No date', '', []),
  ];
  const at = (formula: string) => ids(filterBySearchFormula(timed, formula));

  it('六个比较符依次是 <、>、=、<=、>=、<>', () => {
    expect(at('P < 2026/12/31 12:30')).toEqual(['before']);
    expect(at('P > 2026/12/31 12:30')).toEqual(['after']);
    expect(at('P = 2026/12/31 12:30')).toEqual(['equal']);
    expect(at('P <= 2026/12/31 12:30')).toEqual(['before', 'equal']);
    expect(at('P >= 2026/12/31 12:30')).toEqual(['equal', 'after']);
    expect(at('P <> 2026/12/31 12:30')).toEqual(['before', 'after']);
  });

  it('不写秒表示零秒；写了秒就精确到秒', () => {
    expect(at('P < 2026/12/31 12:30')).toEqual(at('P < 2026/12/31 12:30:00'));
    expect(at('P = 2026/12/31 12:30:00')).toEqual(['equal']);
    expect(at('P = 2026/12/31 12:30:01')).toEqual(['after']);
    expect(at('P < 2026/12/31 12:30:01')).toEqual(['before', 'equal']);
  });

  it('不写时间表示 00:00:00', () => {
    const list = [
      paper('prev', 'Previous day', '', [], { declared_at: localIso(2026, 12, 30, 23, 59, 59) }),
      paper('midnight', 'Midnight', '', [], { declared_at: localIso(2026, 12, 31, 0, 0, 0) }),
    ];
    expect(ids(filterBySearchFormula(list, 'P < 2026/12/31'))).toEqual(['prev']);
    expect(ids(filterBySearchFormula(list, 'P = 2026/12/31'))).toEqual(['midnight']);
  });

  it('两位年按 20YY，月日可以一位也可以两位', () => {
    expect(at('P = 26/12/31 12:30')).toEqual(['equal']);
    const list = [paper('a', 'A', '', [], { declared_at: localIso(2026, 1, 5, 0, 0, 0) })];
    expect(ids(filterBySearchFormula(list, 'P = 2026/1/5'))).toEqual(['a']);
    expect(ids(filterBySearchFormula(list, 'P = 26/01/05'))).toEqual(['a']);
  });

  it('写法可以紧凑，多处空白折叠成一个空格', () => {
    expect(at('P<2026/12/31 12:30')).toEqual(['before']);
    expect(at('P<=2026/12/31 12:30')).toEqual(['before', 'equal']);
    expect(at('P<>2026/12/31 12:30')).toEqual(['before', 'after']);
    expect(at('P   <   2026/12/31    12:30')).toEqual(['before']);
    expect(at('P = 2026/12/31 12:30')).toEqual(['equal']);
  });

  it('没有发布时间（或格式不对）的论文不匹配任何 P 项', () => {
    expect(matchesSearchFormula('P < 2027/1/1', { title: 'x' })).toBe(false);
    expect(matchesSearchFormula('P <> 2027/1/1', { title: 'x' })).toBe(false);
    expect(matchesSearchFormula('!P < 2027/1/1', { title: 'x' })).toBe(true);
    expect(matchesSearchFormula('P < 2027/1/1', { declared_at: 'not a date' })).toBe(false);
  });

  it('P 项可以和其它项一起运算；需求示例 (Wahaha Dada) * (P < 2026/12/31 12:30)', () => {
    const list = [
      paper('a', 'Wahaha Dada', '', [], { declared_at: localIso(2026, 12, 30, 8, 0, 0) }),
      paper('b', 'Wahaha Dada', '', [], { declared_at: localIso(2026, 12, 31, 18, 0, 0) }),
      paper('c', 'Other paper', '', [], { declared_at: localIso(2026, 12, 30, 8, 0, 0) }),
      paper('d', '', '', ['Wahaha Dada'], { declared_at: localIso(2026, 12, 30, 8, 0, 0) }),
    ];
    expect(ids(filterBySearchFormula(list, '(Wahaha Dada) * (P < 2026/12/31 12:30)'))).toEqual(['a', 'd']);
    expect(ids(filterBySearchFormula(list, 'Wahaha * (P > 2026/12/31 12:30)'))).toEqual(['b']);
    expect(ids(filterBySearchFormula(list, 'P < 2026/12/31 12:30 * !Wahaha'))).toEqual(['c']);
  });

  it('P 项的语法树节点是 publish', () => {
    expect(compileSearchFormula('P <= 2026/12/31 12:30').ast).toEqual({
      type: 'publish',
      op: '<=',
      time: '2026/12/31 12:30',
      timestamp: new Date(2026, 11, 31, 12, 30, 0).getTime(),
    });
  });

  it('P 的写法不对会报错', () => {
    expect(codeOf('P 2026/12/31')).toBe('EXPECTED_COMPARE');
    expect(codeOf('P(xxx)')).toBe('EXPECTED_COMPARE');
    expect(codeOf('P')).toBe('EXPECTED_COMPARE');
    expect(codeOf('P <')).toBe('INVALID_TIME');
    expect(codeOf('P < 2026-12-31')).toBe('INVALID_TIME');
    expect(codeOf('P < 2026/13/01')).toBe('INVALID_TIME');
    expect(codeOf('P < 2026/2/30')).toBe('INVALID_TIME');
    expect(codeOf('P < 26/2/29')).toBe('INVALID_TIME');
    expect(codeOf('P < 2026/12/31 24:00')).toBe('INVALID_TIME');
    expect(codeOf('P < 2026/12/31 12:60')).toBe('INVALID_TIME');
    expect(codeOf('P < 2026/12/31 12:30:60')).toBe('INVALID_TIME');
    expect(codeOf('P < 2026/12/31 12:30 45')).toBe('INVALID_TIME');
    const bad = errorOf('P < 2026/2/30');
    expect(bad.detail.time).toBe('2026/2/30');
    // 闰年的 2 月 29 日是合法日期
    expect(() => compileSearchFormula('P = 2024/2/29')).not.toThrow();
  });
});
