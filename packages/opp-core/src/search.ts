/**
 * 论文流搜索公式：按字段做「且 / 或 / 非」筛选。
 *
 * 基础搜索项：
 *   · xxx / (xxx)   裸关键词：在标题、摘要、作者名、分类里找这个字符串（整体匹配，可含空格，不分大小写）
 *   · T(xxx)        标题含 xxx
 *   · D(xxx)        摘要含 xxx
 *   · A(xxx)        任一作者名含 xxx
 *   · C(xxx)        任一分类含 xxx
 *   · P c xxx       文章发布时间与 xxx 的比较：c 依次是 <、>、=、<=、>=、<>；
 *                   xxx 的格式为 (YY)?YY/(M)M/(D)D( hh:mm(:ss)?)?：四位或两位年、一两位月日，
 *                   可再带时分、也可带秒（没写的时、分、秒就是 0）；按本机本地时区理解，两位年按 20YY 计
 * 匹配口径：大小写不敏感的子串匹配（与 info-search 的关键词公式一致）；
 * 括号里的内容去掉首尾空白后原样参与匹配，裸关键词里连续的空白折叠成一个空格。
 *
 * 运算：
 *   A * B  且
 *   A + B  或
 *   !A     非
 *   ( … )  分组（改变优先级）；优先级 ! > * > +，同级左结合
 *
 * 例：`(A(LostAbaddon) * D(量子)) + (T(量子) * !D(黑洞))`、`Lost * (Abaddon + Tartarus)`、
 *     `(Wahaha Dada) * (P < 2026/12/31 12:30)`、`Alignment + LEAN`
 * `+` `*` `!` 与括号出现在哪里都当运算符（不要求两侧留空格）；因此带这些字符的普通词
 * （例如 `C++`）不能写进公式，报错会指出是哪个字符。
 * 公式写错会抛 SearchFormulaError（带错误码与位置），不静默返回空结果。
 */

export type SearchFormulaField = 'T' | 'D' | 'A' | 'C';

export interface SearchFormulaTermNode {
  type: 'term';
  field: SearchFormulaField;
  keyword: string;
}

/** 裸关键词（`xxx` 或 `(xxx)`）：在标题、摘要、作者名、分类里做子串匹配 */
export interface SearchFormulaKeywordNode {
  type: 'keyword';
  keyword: string;
}

export type SearchFormulaPublishOp = '<' | '>' | '=' | '<=' | '>=' | '<>';

/** 发布时间比较：`P < 2026/12/31 12:30` */
export interface SearchFormulaPublishNode {
  type: 'publish';
  op: SearchFormulaPublishOp;
  /** 折叠空白后的时间原文，如 `2026/12/31 12:30` */
  time: string;
  /** 该时间（按本机本地时区理解）的毫秒时间戳 */
  timestamp: number;
}

export interface SearchFormulaNotNode {
  type: 'not';
  expr: SearchFormulaNode;
}

export interface SearchFormulaAndNode {
  type: 'and';
  left: SearchFormulaNode;
  right: SearchFormulaNode;
}

export interface SearchFormulaOrNode {
  type: 'or';
  left: SearchFormulaNode;
  right: SearchFormulaNode;
}

export type SearchFormulaNode =
  | SearchFormulaTermNode
  | SearchFormulaKeywordNode
  | SearchFormulaPublishNode
  | SearchFormulaNotNode
  | SearchFormulaAndNode
  | SearchFormulaOrNode;

export interface CompiledSearchFormula {
  /** 去掉首尾空白后的公式原文 */
  formula: string;
  ast: SearchFormulaNode;
}

export type SearchFormulaErrorCode =
  | 'EMPTY'
  | 'TOO_LONG'
  | 'TOO_MANY_TERMS'
  | 'UNKNOWN_FIELD'
  | 'EXPECTED_OPEN'
  | 'EXPECTED_COMPARE'
  | 'INVALID_TIME'
  | 'UNCLOSED'
  | 'EMPTY_TERM'
  | 'UNEXPECTED'
  | 'MISSING_TERM'
  | 'TRAILING';

export type SearchFormulaErrorDetail = Record<string, string | number>;

export class SearchFormulaError extends Error {
  code: SearchFormulaErrorCode;
  /** 出错的字符位置（从 1 开始，按公式原文计）；与具体位置无关的错误为 0 */
  at: number;
  detail: SearchFormulaErrorDetail;

  constructor(code: SearchFormulaErrorCode, at = 0, detail: SearchFormulaErrorDetail = {}) {
    super(`搜索公式有误（${code}${at > 0 ? ` @${at}` : ''}）`);
    this.name = 'SearchFormulaError';
    this.code = code;
    this.at = at;
    this.detail = detail;
  }
}

export const SEARCH_FORMULA_MAX_LENGTH = 2000;
export const SEARCH_FORMULA_MAX_TERMS = 200;

type Op = '+' | '*' | '!' | '(' | ')';

interface OpToken {
  type: 'op';
  value: Op;
  at: number;
}

interface TermToken {
  type: 'term';
  field: SearchFormulaField;
  keyword: string;
  at: number;
}

interface KeywordToken {
  type: 'keyword';
  keyword: string;
  at: number;
}

interface PublishToken {
  type: 'publish';
  op: SearchFormulaPublishOp;
  time: string;
  timestamp: number;
  at: number;
}

type Token = OpToken | TermToken | KeywordToken | PublishToken;

const isField = (word: string): word is SearchFormulaField =>
  word === 'T' || word === 'D' || word === 'A' || word === 'C';

const isAsciiLetter = (ch: string): boolean => (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z');

const isOperator = (ch: string): boolean => ch === '+' || ch === '*' || ch === '!' || ch === '(' || ch === ')';

const displayValue = (value: string): string => (value.length > 20 ? `${value.slice(0, 20)}…` : value);

const tokenText = (token: Token): string => {
  if (token.type === 'term') return `${token.field}(${token.keyword})`;
  if (token.type === 'keyword') return token.keyword;
  if (token.type === 'publish') return `P ${token.op} ${token.time}`;
  return token.value;
};

/** 整段文本是否被一对配对的括号括住（`(量子)` 是；`(a) (b)` 不是）。 */
const isWrappedInParens = (text: string): boolean => {
  if (text.length < 2 || text[0] !== '(' || text[text.length - 1] !== ')') return false;
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')') {
      depth--;
      if (depth === 0) return i === text.length - 1;
    }
  }
  return false;
};

/** `P` 后面的比较符；两字符的排在前面，先按长的匹配。 */
const COMPARE_OPS: SearchFormulaPublishOp[] = ['<=', '>=', '<>', '<', '>', '='];

const compareAt = (text: string, index: number): SearchFormulaPublishOp | null =>
  COMPARE_OPS.find((op) => text.startsWith(op, index)) ?? null;

/**
 * 一段输入是否按搜索公式处理：
 *   · 出现运算符 `+` / `*` / `!` → 公式（裸关键词也能参与运算，例如 `Alignment + LEAN`）
 *   · 出现 `X(…)` 这类字段项（单个英文字母紧跟括号）→ 公式
 *   · 出现 `P` 加比较符的发布时间项（例如 `P < 2026/12/31`）→ 公式
 *   · 整段被一对括号括住（`(xxx)` 这种基础项写法）→ 公式
 * 字段项与 `P` 项只认句首、空白、运算符或左括号之后的字母，免得把 `GPT (`、`3D (` 这种普通关键词当成公式；
 * `GPT (2024)` 这种不是整段括号的输入仍按普通关键词搜索。
 */
export function looksLikeSearchFormula(input: string): boolean {
  const text = String(input ?? '').trim();
  if (!text) return false;
  if (/[+*!]/.test(text)) return true;
  if (/(?:^|[\s+*!(])[A-Za-z]\s*\(/.test(text)) return true;
  if (/(?:^|[\s+*!(])P\s*(?:<=|>=|<>|<|>|=)/.test(text)) return true;
  return isWrappedInParens(text);
}

const leapYear = (year: number): boolean => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const daysInMonth = (year: number, month: number): number =>
  month === 2 && leapYear(year) ? 29 : MONTH_DAYS[month - 1];

/** (YY)?YY/(M)M/(D)D( hh:mm(:ss)?)? */
const PUBLISH_TIME_RE = /^(\d{2}|\d{4})\/(\d{1,2})\/(\d{1,2})(?: (\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/;

/**
 * 解析 `P` 后面的时间：年月日按 1–2 位、年按 4 位或 2 位（2 位按 20YY），可带 `hh:mm` 或 `hh:mm:ss`。
 * 时间按本机本地时区换算成时间戳；写法不对（格式、月份、日期、时分秒越界）抛 INVALID_TIME。
 */
const parsePublishTime = (raw: string, at: number): { time: string; timestamp: number } => {
  const text = raw.replace(/\s+/g, ' ').trim();
  const match = PUBLISH_TIME_RE.exec(text);
  if (!match) throw new SearchFormulaError('INVALID_TIME', at, { time: displayValue(text) });
  const year = match[1].length === 4 ? Number(match[1]) : 2000 + Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = match[4] === undefined ? 0 : Number(match[4]);
  const minute = match[5] === undefined ? 0 : Number(match[5]);
  const second = match[6] === undefined ? 0 : Number(match[6]);
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInMonth(year, month) ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    throw new SearchFormulaError('INVALID_TIME', at, { time: displayValue(text) });
  }
  const date = new Date(2000, 0, 1, hour, minute, second, 0);
  date.setFullYear(year, month - 1, day);
  return { time: text, timestamp: date.getTime() };
};

const tokenize = (text: string): Token[] => {
  const tokens: Token[] = [];
  let index = 0;
  while (index < text.length) {
    const ch = text[index];
    if (/\s/.test(ch)) {
      index++;
      continue;
    }
    if (isOperator(ch)) {
      tokens.push({ type: 'op', value: ch as Op, at: index + 1 });
      index++;
      continue;
    }
    if (isAsciiLetter(ch)) {
      let wordEnd = index;
      while (wordEnd < text.length && isAsciiLetter(text[wordEnd])) wordEnd++;
      const word = text.slice(index, wordEnd);
      if (word === 'P') {
        // P c xxx：比较符后面是时间，一直读到下一个运算符或括号为止（时间里可以有空格）
        let opAt = wordEnd;
        while (opAt < text.length && /\s/.test(text[opAt])) opAt++;
        const op = compareAt(text, opAt);
        if (!op) throw new SearchFormulaError('EXPECTED_COMPARE', index + 1);
        let timeStart = opAt + op.length;
        while (timeStart < text.length && /\s/.test(text[timeStart])) timeStart++;
        let timeEnd = timeStart;
        while (timeEnd < text.length && !isOperator(text[timeEnd])) timeEnd++;
        const rawTime = text.slice(timeStart, timeEnd).replace(/\s+/g, ' ').trim();
        if (!rawTime) throw new SearchFormulaError('INVALID_TIME', timeStart + 1, { time: '' });
        const parsed = parsePublishTime(rawTime, timeStart + 1);
        tokens.push({ type: 'publish', op, time: parsed.time, timestamp: parsed.timestamp, at: index + 1 });
        index = timeEnd;
        continue;
      }
      let paren = wordEnd;
      while (paren < text.length && /\s/.test(text[paren])) paren++;
      if (paren < text.length && text[paren] === '(') {
        if (!isField(word)) throw new SearchFormulaError('UNKNOWN_FIELD', index + 1, { field: word });
        // 括号里的内容按配对的右括号收（允许内容里再出现括号，例如 T(Lost (2020))）
        let depth = 0;
        let close = paren;
        for (; close < text.length; close++) {
          if (text[close] === '(') depth++;
          else if (text[close] === ')') {
            depth--;
            if (depth === 0) break;
          }
        }
        if (close >= text.length) throw new SearchFormulaError('UNCLOSED', paren + 1);
        const keyword = text.slice(paren + 1, close).trim();
        if (!keyword) throw new SearchFormulaError('EMPTY_TERM', index + 1, { field: word });
        tokens.push({ type: 'term', field: word, keyword, at: index + 1 });
        index = close + 1;
        continue;
      }
      if (isField(word)) throw new SearchFormulaError('EXPECTED_OPEN', index + 1, { field: word });
      // 不是字段名的英文单词：落到下面，按裸关键词处理
    }
    // 裸关键词：一直读到下一个运算符、括号或输入末尾（`Lost Abaddon` 算一个关键词）
    let end = index;
    while (end < text.length && !isOperator(text[end])) end++;
    const keyword = text.slice(index, end).replace(/\s+/g, ' ').trim();
    if (keyword) tokens.push({ type: 'keyword', keyword, at: index + 1 });
    index = end;
  }
  return tokens;
};

const parseTokens = (tokens: Token[], textLength: number): SearchFormulaNode => {
  let cursor = 0;
  const peek = (): Token | null => tokens[cursor] ?? null;
  const next = (): Token | null => tokens[cursor++] ?? null;
  const isOp = (token: Token | null, value: Op): boolean => !!token && token.type === 'op' && token.value === value;

  function parseFactor(): SearchFormulaNode {
    const token = peek();
    if (!token) throw new SearchFormulaError('MISSING_TERM', textLength + 1);
    if (token.type === 'term') {
      next();
      return { type: 'term', field: token.field, keyword: token.keyword };
    }
    if (token.type === 'keyword') {
      next();
      return { type: 'keyword', keyword: token.keyword };
    }
    if (token.type === 'publish') {
      next();
      return { type: 'publish', op: token.op, time: token.time, timestamp: token.timestamp };
    }
    if (token.value === '(') {
      next();
      const inner = parseOr();
      const closing = peek();
      if (!closing || closing.type !== 'op' || closing.value !== ')') {
        throw new SearchFormulaError('UNCLOSED', token.at);
      }
      next();
      return inner;
    }
    throw new SearchFormulaError('UNEXPECTED', token.at, { value: token.value });
  }

  function parseUnary(): SearchFormulaNode {
    if (isOp(peek(), '!')) {
      next();
      return { type: 'not', expr: parseUnary() };
    }
    return parseFactor();
  }

  function parseAnd(): SearchFormulaNode {
    let left = parseUnary();
    while (isOp(peek(), '*')) {
      next();
      const right = parseUnary();
      left = { type: 'and', left, right };
    }
    return left;
  }

  function parseOr(): SearchFormulaNode {
    let left = parseAnd();
    while (isOp(peek(), '+')) {
      next();
      const right = parseAnd();
      left = { type: 'or', left, right };
    }
    return left;
  }

  const ast = parseOr();
  const rest = peek();
  if (rest) throw new SearchFormulaError('TRAILING', rest.at, { value: displayValue(tokenText(rest)) });
  return ast;
};

/** 把公式编译一次（解析成语法树），同一份公式筛多篇论文时复用。 */
export function compileSearchFormula(formula: string): CompiledSearchFormula {
  const text = String(formula ?? '').trim();
  if (!text) throw new SearchFormulaError('EMPTY', 0);
  if (text.length > SEARCH_FORMULA_MAX_LENGTH) {
    throw new SearchFormulaError('TOO_LONG', 0, { n: text.length, max: SEARCH_FORMULA_MAX_LENGTH });
  }
  const tokens = tokenize(text);
  const termCount = tokens.reduce((count, token) => count + (token.type === 'op' ? 0 : 1), 0);
  if (termCount > SEARCH_FORMULA_MAX_TERMS) {
    throw new SearchFormulaError('TOO_MANY_TERMS', 0, { n: termCount, max: SEARCH_FORMULA_MAX_TERMS });
  }
  return { formula: text, ast: parseTokens(tokens, text.length) };
}

/** 参与搜索的论文形状（与 PaperEntity 的 title / abstract / authors / categories / declared_at 对应）。 */
export interface SearchFormulaCandidate {
  title?: string | null;
  abstract?: string | null;
  authors?: ReadonlyArray<string | { name?: string | null }> | null;
  categories?: ReadonlyArray<string> | null;
  /** 论文声明的发布时间（entry.published_at，RFC 3339 UTC）；`P` 项拿它来比较 */
  declared_at?: string | null;
}

const lowerText = (value: unknown): string => (typeof value === 'string' ? value.toLowerCase() : '');

const authorNamesOf = (authors: SearchFormulaCandidate['authors']): string[] => {
  if (!Array.isArray(authors)) return [];
  const names: string[] = [];
  for (const author of authors) {
    if (typeof author === 'string') names.push(author);
    else if (author && typeof author.name === 'string') names.push(author.name);
  }
  return names;
};

const categoriesOf = (categories: SearchFormulaCandidate['categories']): string[] =>
  Array.isArray(categories) ? categories.filter((category): category is string => typeof category === 'string') : [];

/**
 * 普通关键词搜索的匹配文本：标题、作者名、分类、摘要拼成一段并转小写。
 * 论文流的 `_searchText` 由它拼出（给 sort.ts 的 searchPapers 用）；
 * 搜索公式里的裸关键词（`xxx` / `(xxx)`）按字段逐个匹配，见 matchesSearchKeyword。
 */
export function keywordSearchText(candidate: SearchFormulaCandidate): string {
  return [
    lowerText(candidate.title),
    ...authorNamesOf(candidate.authors).map((name) => name.toLowerCase()),
    ...categoriesOf(candidate.categories).map((category) => category.toLowerCase()),
    lowerText(candidate.abstract),
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * 裸关键词（`xxx` / `(xxx)`）是否命中：标题、摘要、任一作者名、任一分类里包含这个字符串。
 * 字符串作为一个整体匹配（`(Lost Abaddon)` 要在一处连续出现），不跨字段拼接。
 */
export function matchesSearchKeyword(candidate: SearchFormulaCandidate, keyword: string): boolean {
  const needle = String(keyword ?? '').toLowerCase();
  if (!needle) return false;
  const c = candidate ?? {};
  return (
    lowerText(c.title).includes(needle) ||
    lowerText(c.abstract).includes(needle) ||
    authorNamesOf(c.authors).some((name) => name.toLowerCase().includes(needle)) ||
    categoriesOf(c.categories).some((category) => category.toLowerCase().includes(needle))
  );
}

const termMatches = (node: SearchFormulaTermNode, candidate: SearchFormulaCandidate): boolean => {
  const needle = node.keyword.toLowerCase();
  switch (node.field) {
    case 'T':
      return lowerText(candidate.title).includes(needle);
    case 'D':
      return lowerText(candidate.abstract).includes(needle);
    case 'A':
      return authorNamesOf(candidate.authors).some((name) => name.toLowerCase().includes(needle));
    case 'C':
      return categoriesOf(candidate.categories).some((category) => category.toLowerCase().includes(needle));
  }
};

const keywordMatches = (node: SearchFormulaKeywordNode, candidate: SearchFormulaCandidate): boolean =>
  matchesSearchKeyword(candidate, node.keyword);

const publishMatches = (node: SearchFormulaPublishNode, candidate: SearchFormulaCandidate): boolean => {
  const raw = candidate.declared_at;
  if (typeof raw !== 'string') return false;
  const time = Date.parse(raw);
  if (Number.isNaN(time)) return false;
  switch (node.op) {
    case '<':
      return time < node.timestamp;
    case '>':
      return time > node.timestamp;
    case '=':
      return time === node.timestamp;
    case '<=':
      return time <= node.timestamp;
    case '>=':
      return time >= node.timestamp;
    case '<>':
      return time !== node.timestamp;
  }
};

const evaluateNode = (node: SearchFormulaNode, candidate: SearchFormulaCandidate): boolean => {
  switch (node.type) {
    case 'term':
      return termMatches(node, candidate);
    case 'keyword':
      return keywordMatches(node, candidate);
    case 'publish':
      return publishMatches(node, candidate);
    case 'not':
      return !evaluateNode(node.expr, candidate);
    case 'and':
      return evaluateNode(node.left, candidate) && evaluateNode(node.right, candidate);
    case 'or':
      return evaluateNode(node.left, candidate) || evaluateNode(node.right, candidate);
  }
};

const compiledOf = (formula: string | CompiledSearchFormula): CompiledSearchFormula =>
  typeof formula === 'string' ? compileSearchFormula(formula) : formula;

/** 一篇论文是否匹配搜索公式。 */
export function matchesSearchFormula(formula: string | CompiledSearchFormula, candidate: SearchFormulaCandidate): boolean {
  return evaluateNode(compiledOf(formula).ast, candidate ?? {});
}

/** 按搜索公式筛论文，保持传入顺序。 */
export function filterBySearchFormula<T extends SearchFormulaCandidate>(
  papers: readonly T[],
  formula: string | CompiledSearchFormula,
): T[] {
  const compiled = compiledOf(formula);
  return papers.filter((paper) => evaluateNode(compiled.ast, paper ?? {}));
}
