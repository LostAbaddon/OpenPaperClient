/**
 * MarkUp 与 MathJax 的协作（移植自 ai-cli-bridge 的 `frontend/script/markup-mathjax-bridge.js`，同一套口径）。
 *
 * 为什么要取出公式：MarkUp 把 `$…$`、`\(…\)` 当普通文本，算式里的 `_` `*` `\\` 会被当成 Markdown 语法吃掉
 * （`x_1 * x_2` 变成斜体）。因此解析前把公式换成占位标记 `%MATHJAX:INLINE:n%` / `%MATHJAX:BLOCK:n%`，
 * MarkUp 解析完、清理完 HTML 之后再把公式原文（HTML 转义后）塞回去，最后交给 MathJax 排版。
 *
 * 代码里的 `$`、`\[` 是字面内容，一个字符都不能动 —— 先按围栏代码块 / 行内代码切开，只在非代码段上取公式。
 */

export type MathJaxMark = string;
/** 占位标记 → [公式原文, 是否块公式] */
export type MathJaxCaches = Record<MathJaxMark, [string, boolean]>;

/**
 * 围栏代码块的首行：三个及以上反引号或波浪线，后面只跟语言名
 * 判据与 MarkUp 的 analyzeLineStyle 对齐（frontend/vendor/markup.js），另允许行首缩进
 */
const FenceLine = /^[ \t\u3000]*(`{3,}|~{3,})\s*([\w\-.+=?~\\/]*)$/;
// 分隔线：MarkUp 里它优先于代码块（四个及以上波浪线是分隔线，不是围栏）
const SeparatorLine = /^[ \t\u3000]*(-{3,}|={3,}|~{4,}|\+{3,}|\*{3,}|\.{3,}|_{3,}|#{3,})\s*$/;
// 引用标记（可嵌套）：MarkUp 解析引用 / 列表时会去掉它们再重新解析里面的内容
const QuotePrefix = /^[ \t\u3000]*(?:>[ \t\u3000]*)*/;
const stripQuote = (line: string): string => line.replace(QuotePrefix, '');

interface CodeSegment {
  code: boolean;
  text: string;
}

/** 从 `text` 的 `from` 起找一个长度正好为 `length` 的反引号 run（行内代码的收尾），找不到给 -1 */
function findBacktickRun(text: string, from: number, length: number): number {
  let index = from;
  while (index < text.length) {
    if (text[index] !== '`') {
      index++;
      continue;
    }
    let end = index;
    while (text[end] === '`') end++;
    if (end - index === length) return index;
    index = end;
  }
  return -1;
}

/**
 * 把正文切成「代码片段」与「非代码片段」，顺序拼接回去与原文一字不差。
 * 代码有两处：围栏代码块（``` / ~~~）与行内代码（`…`）。
 */
function splitCodeSegments(content: string): CodeSegment[] {
  const segments: CodeSegment[] = [];
  const add = (text: string, code: boolean): void => {
    if (!text) return;
    const last = segments[segments.length - 1];
    if (last && last.code === code) last.text += text;
    else segments.push({ code, text });
  };
  const lines = content.split('\n');
  let fence: string | null = null;
  lines.forEach((line, index) => {
    // 行与行之间的换行跟着「这一行的开头」一起进片段，拼接回来才是原文
    const lead = index > 0 ? '\n' : '';
    const probe = stripQuote(line);
    const head = FenceLine.exec(probe);
    if (fence) {
      add(lead + line, true);
      if (head && head[1] === fence) fence = null;
      return;
    }
    // 分隔线优先于围栏（与 MarkUp 的 analyzeLineStyle 同一顺序）
    if (SeparatorLine.test(probe)) {
      add(lead + line, false);
      return;
    }
    if (head) {
      fence = head[1];
      add(lead + line, true);
      return;
    }
    // 行内代码：反引号 run 配对（长度要一致），配不上的按普通文本走
    let rest = lead + line;
    while (rest.length) {
      const open = /`+/.exec(rest);
      if (!open) {
        add(rest, false);
        break;
      }
      const run = open[0];
      const after = rest.slice(open.index + run.length);
      const closeAt = findBacktickRun(after, 0, run.length);
      if (closeAt < 0) {
        add(rest, false);
        break;
      }
      add(rest.slice(0, open.index), false);
      add(run + after.slice(0, closeAt) + run, true);
      rest = after.slice(closeAt + run.length);
    }
  });
  return segments;
}

/**
 * 把公式挖成占位标记（随后由 preprocessMathJaxAfterMarkup 塞回 HTML）。
 *
 * 块公式只把公式本身换成标记，**不补前后换行**：行首缩进与 `> ` 前缀原样留在标记前面，
 * 标记仍在公式原来所在的列表 / 引用上下文里，MarkUp 不会因为一个文章级空行结束列表。
 *
 * @returns [带占位标记的正文, 是否有公式, 占位标记 → 公式原文]
 */
export function preprocessMathJaxBeforeMarkup(content: string): [string, boolean, MathJaxCaches] {
  const caches: MathJaxCaches = {};
  let index = 0;
  let cached = false;

  const cacheMath = (equ: string, block: boolean): MathJaxMark => {
    cached = true;
    index++;
    const mark = `%MATHJAX:${block ? 'BLOCK' : 'INLINE'}:${index}%`;
    caches[mark] = [equ, block];
    return mark;
  };

  // `$...$` 行内公式：只认同一样内的成对写法，开 `$` 后不是空白、闭 `$` 前不是空白、闭 `$` 后不是数字
  //（Pandoc 的 tex_math_dollars 口径）——`$233`、`$1,234` 这类美元金额不会被当成公式
  const extractInlineDollarMath = (text: string): string => {
    let out = '';
    let at = 0;
    const escapedAt = (pos: number): boolean => {
      let count = 0;
      for (let i = pos - 1; i >= 0 && text[i] === '\\'; i--) count++;
      return count % 2 === 1;
    };
    while (at < text.length) {
      const ch = text[at];
      if (ch !== '$') {
        out += ch;
        at++;
        continue;
      }
      if (escapedAt(at)) {
        out += ch;
        at++;
        continue;
      }
      // 落单的 `$$`（成对的块公式上一步已经挖走）不再拆成行内公式
      if (text[at + 1] === '$') {
        out += '$$';
        at += 2;
        continue;
      }
      const next = text[at + 1];
      if (!next || next === '\n' || /\s/.test(next)) {
        out += ch;
        at++;
        continue;
      }
      let closeAt = -1;
      for (let j = at + 1; j < text.length; j++) {
        const cur = text[j];
        if (cur === '\n') break;
        if (cur !== '$' || escapedAt(j)) continue;
        if (text[j + 1] === '$') break;
        const before = text[j - 1];
        const after = text[j + 1];
        if (before && !/\s/.test(before) && !(after && /[0-9]/.test(after))) closeAt = j;
        break;
      }
      if (closeAt < 0) {
        out += ch;
        at++;
        continue;
      }
      out += cacheMath(text.slice(at, closeAt + 1), false);
      at = closeAt + 1;
    }
    return out;
  };

  const extract = (text: string): string => {
    text = text.replace(/\\\[[\w\W]+?\\\]/g, (equ) => cacheMath(equ, true));
    text = text.replace(/\$\$[\w\W]+?\$\$/g, (equ) => cacheMath(equ, true));
    text = text.replace(/\\\([\w\W]+?\\\)/g, (equ) => cacheMath(equ, false));
    return extractInlineDollarMath(text);
  };

  const markup = splitCodeSegments(content)
    .map((segment) => (segment.code ? segment.text : extract(segment.text)))
    .join('');
  return [markup, cached, caches];
}

/**
 * 公式原文要重新塞回 HTML 字符串（随后由 innerHTML 注入），因此必须先做 HTML 转义：
 * 公式里的 `<` 会被浏览器的 HTML 解析器当成标签开始，`&` 会被当成 HTML 实体。
 * 转义只影响 HTML 层面的解析，MathJax 读到的是实体解码后的文本内容，公式本身不变。
 */
function escapeMathHtml(content: string): string {
  return content.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** 从 `<` 处找一个 HTML 标签 / 注释的结束位置（引号里的 `>` 不算结束）；不是标签返回 -1 */
function htmlTagEndOf(text: string, start: number): number {
  if (text[start] !== '<') return -1;
  if (text.startsWith('<!--', start)) {
    const end = text.indexOf('-->', start + 4);
    return end < 0 ? -1 : end + 3;
  }
  const next = text[start + 1];
  if (!next || !/[a-zA-Z!/?]/.test(next)) return -1;
  let quote = '';
  for (let index = start + 1; index < text.length; index++) {
    const ch = text[index];
    if (quote) {
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '>') return index + 1;
    if (ch === '<') return -1;
  }
  return -1;
}

/**
 * 把文本里的字面 `$`（以及 MarkUp 的 `\$` 转义还原出的 `&#36;`）包进 MathJax 的忽略容器。
 *
 * 预处理放过了美元金额，但它们仍以普通 `$` 留在 HTML 文本里；只要这段正文还有别的真公式，
 * MathJax 会排版整个元素，它自己的 `$...$` 扫描不认空白 / 数字规则，会把同段里的两个 `$` 配成公式
 * （`$5 和 $10` 变成 `$5 和 $`）。包进 `mathjax_ignore` 后 MathJax 不再扫描它；真正的公式此时还是占位标记。
 */
function protectLiteralDollarsOf(text: string): string {
  return text
    .split(/(%MATHJAX:(?:INLINE|BLOCK):\d+%)/g)
    .map((part) => {
      if (!part) return '';
      if (/^%MATHJAX:(?:INLINE|BLOCK):\d+%$/.test(part)) return part;
      if (part.includes('$') || /&#(?:0*36|x0*24);/i.test(part)) {
        return '<span class="mathjax_ignore tex2jax_ignore">' + part + '</span>';
      }
      return part;
    })
    .join('');
}

function protectLiteralDollars(html: string): string {
  if (!html) return html;
  const lower = html.toLowerCase();
  // SVG / MathML 是外语内容，往里面塞 `<span>` 会破坏结构；整段跳过，交给 MathJax 的 skipHtmlTags 忽略
  const SkipTags = ['code', 'pre', 'script', 'style', 'textarea', 'svg', 'math'];
  let out = '';
  let index = 0;
  let skipUntil = '';
  while (index < html.length) {
    if (skipUntil) {
      const closeAt = lower.indexOf('</' + skipUntil, index);
      if (closeAt < 0) {
        out += html.slice(index);
        break;
      }
      out += html.slice(index, closeAt);
      index = closeAt;
      skipUntil = '';
      continue;
    }
    if (html[index] === '<') {
      const tagEnd = htmlTagEndOf(html, index);
      if (tagEnd > index) {
        const tag = html.slice(index, tagEnd);
        out += tag;
        const nameMatch = /^<\s*\/?\s*([a-zA-Z][a-zA-Z0-9:-]*)/.exec(tag);
        const tagName = nameMatch ? nameMatch[1].toLowerCase() : '';
        const closing = /^<\s*\//.test(tag);
        if (!closing && SkipTags.includes(tagName) && !/\/\s*>$/.test(tag)) skipUntil = tagName;
        index = tagEnd;
        continue;
      }
    }
    let next = index;
    while (next < html.length) {
      if (html[next] === '<' && htmlTagEndOf(html, next) > next) break;
      next++;
    }
    out += protectLiteralDollarsOf(html.slice(index, next));
    index = next;
  }
  return out;
}

/** 把占位标记换回公式原文（已做 HTML 转义），交给随后运行的 MathJax 排版 */
export function preprocessMathJaxAfterMarkup(html: string, caches: MathJaxCaches): string {
  let out = protectLiteralDollars(html);
  for (const mark of Object.keys(caches)) {
    const [equ, isBlock] = caches[mark];
    const safe = escapeMathHtml(equ);
    if (isBlock) {
      // 标记可能独占 MarkUp 生成的一个 <p>（文章级独占一行、列表 / 引用里的情况）：整段换成 <p>公式</p>，
      // 否则会变成 <p><p>公式</p></p>；与别的文字同处一段时只把标记位置换成 <p>公式</p>。
      const paragraph = `<p>${mark}</p>`;
      if (out.includes(paragraph)) out = out.split(paragraph).join(`<p>${safe}</p>`);
      else out = out.replace(mark, () => `<p>${safe}</p>`);
    } else {
      out = out.replace(mark, () => `<span>${safe}</span>`);
    }
  }
  return out;
}

// ============================================================
// MathJax 按需加载与排版（MathJax 4.1.3，本地目录 /vendor/mathjax/4.1.3）
// ============================================================

/** MathJax 版本目录：升级 MathJax 时换这里，同时换 `public/vendor/mathjax/<版本>/` 与 Web 服务的缓存头 */
const MATHJAX_VERSION = '4.1.3';
const vendorBase = (): string => new URL(`/vendor/mathjax/${MATHJAX_VERSION}`, window.location.href).href;
const LoadTimeout = 20000;

interface MathJaxGlobal {
  typesetPromise?: (elements?: Element[]) => Promise<void>;
  typesetClear?: (elements?: Element[]) => void;
  startup?: { promise?: Promise<unknown>; typeset?: boolean };
  loader?: { paths?: Record<string, string> };
  tex?: Record<string, unknown>;
  options?: Record<string, unknown>;
  svg?: Record<string, unknown>;
}

interface MathJaxWindow extends Window {
  MathJax?: MathJaxGlobal;
}

let mathJaxLoading: Promise<MathJaxGlobal> | null = null;

function configureMathJax(): MathJaxGlobal {
  const win = window as MathJaxWindow;
  const base = vendorBase();
  const current: MathJaxGlobal = win.MathJax && typeof win.MathJax === 'object' ? win.MathJax : {};
  current.loader = current.loader || {};
  current.loader.paths = {
    mathjax: base,
    sre: base + '/sre',
    mathmaps: base + '/sre/mathmaps',
    ...(current.loader.paths || {}),
  };
  current.tex = {
    inlineMath: [
      ['$', '$'],
      ['\\(', '\\)'],
    ],
    displayMath: [
      ['$$', '$$'],
      ['\\[', '\\]'],
    ],
    processEscapes: true,
    processEnvironments: true,
    ...(current.tex || {}),
  };
  current.options = {
    skipHtmlTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code', 'math', 'select', 'option', 'mjx-container', 'svg'],
    // 论文页不需要 MathJax 的语音 / 盲文 / 表达式浏览器；关掉后不再生成这些辅助内容
    enableEnrichment: false,
    enableSpeech: false,
    enableBraille: false,
    enableExplorer: false,
    // 4.x 的菜单设置会盖掉上面四个开关（menu.settings 的 enrich / speech / braille 默认是 true），
    // 不一起关掉的话它仍会去加载 sre/speech-worker.js（约 4.5 MB 的语音引擎）
    menuOptions: { settings: { enrich: false, speech: false, braille: false } },
    ...(current.options || {}),
  };
  current.svg = {
    fontCache: 'local',
    // 非拉丁 / 数学变体等字形按需加载；指向本地副本，避免 4.x 默认从 jsDelivr 取
    dynamicPrefix: base + '/font/svg/dynamic',
    ...(current.svg || {}),
  };
  current.startup = { typeset: false, ...(current.startup || {}) };
  win.MathJax = current;
  return current;
}

function ensureMathJax(): Promise<MathJaxGlobal> {
  const win = window as MathJaxWindow;
  if (win.MathJax?.typesetPromise) return Promise.resolve(win.MathJax);
  if (mathJaxLoading) return mathJaxLoading;
  mathJaxLoading = new Promise<MathJaxGlobal>((resolve, reject) => {
    configureMathJax();
    const fail = (error: unknown) => {
      mathJaxLoading = null;
      reject(error instanceof Error ? error : new Error(String(error)));
    };
    const timer = setTimeout(() => fail(new Error('MathJax 加载超时')), LoadTimeout);
    const finish = () => {
      clearTimeout(timer);
      // 组件加载后可能整体替换 window.MathJax，不能继续用脚本加载前抓到的那个对象
      const mathJax = win.MathJax;
      const ready = mathJax?.startup?.promise;
      const waiting = ready && typeof ready.then === 'function' ? ready : Promise.resolve();
      waiting
        .then(() => {
          if (typeof mathJax?.typesetPromise !== 'function') {
            fail(new Error('MathJax 已加载但没有可用的 typesetPromise'));
            return;
          }
          resolve(mathJax);
        })
        .catch(fail);
    };
    const src = vendorBase() + '/tex-svg.js';
    let script = document.querySelector('script[data-mathjax-vendor]');
    if (!script) {
      const element = document.createElement('script');
      element.src = src;
      element.async = true;
      element.dataset.mathjaxVendor = '1';
      document.head.appendChild(element);
      script = element;
    }
    if (win.MathJax?.typesetPromise) {
      finish();
      return;
    }
    script.addEventListener('load', finish, { once: true });
    script.addEventListener('error', () => fail(new Error('MathJax 脚本加载失败')), { once: true });
  });
  return mathJaxLoading;
}

/**
 * 渲染元素里的公式：只有正文里确实有公式时才会调用它，首次调用才加载 `vendor/mathjax/<版本>/tex-svg.js`。
 * 加载或排版失败只记 console，不抛给页面（公式显示成原文，正文照常可读）。
 */
export function renderMathJaxForMarkUp(element: Element): Promise<void> {
  return ensureMathJax()
    .then(async (mathJax) => {
      if (typeof mathJax.typesetClear === 'function') {
        try {
          mathJax.typesetClear([element]);
        } catch {
          // 没有旧排版时清不掉不是问题，继续排版
        }
      }
      await mathJax.typesetPromise?.([element]);
    })
    .catch((error: unknown) => {
      console.error('MathJax 排版失败：' + (error instanceof Error ? error.message : String(error)));
    });
}
