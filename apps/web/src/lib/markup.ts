import { sanitizeHtml } from './sanitize';
import { preprocessMathJaxAfterMarkup, preprocessMathJaxBeforeMarkup } from './mathjax-bridge';

/**
 * Markdown → HTML：用 MarkUp 解析器（LostAbaddon 的 MarkUp v1.2.0，`apps/web/public/vendor/markup.js`，经典脚本加载后挂在 `globalThis.MarkUp`）。
 *
 * 选项与 ai-cli-bridge 的对话正文一致：单节、不出目录、不出术语表与资源清单、不加作者与标题。
 * MarkUp 会透传原文里的 HTML，所以 parse 的结果先过 `sanitizeHtml` 才交给 innerHTML。
 * 公式（`$…$` / `$$…$$` / `\(…\)` / `\[…\]`）在解析前取出、清理后塞回（见 `mathjax-bridge.ts`），
 * 返回 `hasMath` 让组件据此按需加载 MathJax。
 * 解析器没加载（脚本缺失）或抛错时退成转义纯文本，不把异常冒到页面上。
 */

interface MarkUpApi {
  parse(text: string, config?: Record<string, unknown>): string;
}

const MARKUP_CONFIG = {
  toc: false,
  glossary: false,
  resources: false,
  showauthor: false,
  showtitle: false,
  singleSection: true,
};

const QUOTE_LINE = /^>[ \t\u3000]?/;
const UL_LINE = /^[-+*~][ \t\u3000]+/;
const OL_LINE = /^\d+\.[ \t\u3000]+/;

type BlockKind = 'quote' | 'ul' | 'ol' | 'other';

function blockKind(line: string): BlockKind {
  if (QUOTE_LINE.test(line)) return 'quote';
  if (OL_LINE.test(line)) return 'ol';
  if (UL_LINE.test(line)) return 'ul';
  return 'other';
}

/**
 * MarkUp 的块边界规则：引用 / 列表要**连续两个空行**才结束，只隔一个空行时后面的块会被吞进前一个块
 * （`> 引用` 后面跟列表 → 列表变成引用里的一段；无序列表后面跟有序列表 → 合成一个 `<ul>`）。
 * 这里在解析前把「只隔一个空行、两边是不同种类的裸块（引用 / 无序 / 有序）」补成两个空行，
 * 松散列表（同种块隔空行）与缩进内容（列表项里的嵌套）、代码围栏里的内容都不动。
 */
function separateBlocks(source: string): string {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const inFence: boolean[] = new Array(lines.length).fill(false);
  let fence: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*(`{3,}|~{3,})/.exec(lines[i]);
    if (fence) {
      inFence[i] = true;
      if (m && lines[i].trim().replace(/[`~]/g, '') === '') fence = null;
    } else if (m) {
      fence = m[1];
      inFence[i] = true;
    }
  }
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    out.push(lines[i]);
    if (lines[i].trim() !== '' || inFence[i]) continue;
    if (i === 0 || i + 1 >= lines.length) continue;
    if (lines[i - 1].trim() === '' || lines[i + 1].trim() === '') continue;
    if (inFence[i - 1] || inFence[i + 1]) continue;
    if (/^\s/.test(lines[i - 1]) || /^\s/.test(lines[i + 1])) continue;
    const before = blockKind(lines[i - 1]);
    const after = blockKind(lines[i + 1]);
    if (before !== after && before !== 'other' && after !== 'other') out.push('');
  }
  return out.join('\n');
}

function markupApi(): MarkUpApi | null {
  const api = (globalThis as { MarkUp?: MarkUpApi }).MarkUp;
  return api && typeof api.parse === 'function' ? api : null;
}

function escapeText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** 退路：转义后按空行分段、段内换行用 <br> */
function plainHtml(source: string): string {
  return source
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((para) => `<p>${escapeText(para).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

export interface RenderedMarkup {
  html: string;
  /** 正文里有没有公式（有才需要加载 MathJax 排版） */
  hasMath: boolean;
}

export function renderMarkupDocument(source: string): RenderedMarkup {
  const api = markupApi();
  if (!api) return { html: plainHtml(source), hasMath: false };
  const [markup, hasMath, caches] = preprocessMathJaxBeforeMarkup(source);
  let html = '';
  try {
    html = api.parse(separateBlocks(markup), MARKUP_CONFIG) || '';
  } catch {
    return { html: plainHtml(source), hasMath: false };
  }
  const safe = sanitizeHtml(html);
  return { html: hasMath ? preprocessMathJaxAfterMarkup(safe, caches) : safe, hasMath };
}
