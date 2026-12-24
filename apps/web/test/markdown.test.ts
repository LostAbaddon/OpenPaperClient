// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { Markdown } from '../src/components/Markdown';
import { renderMarkupDocument } from '../src/lib/markup';

// 生产里 markup.js 是 index.html 里的经典脚本（非严格模式，会隐式建全局变量）；
// 测试里用 new Function 以同样的非严格模式加载，效果与 <script src="/vendor/markup.js"> 一致。
function loadMarkUp(): void {
  const candidates = ['public/vendor/markup.js', 'apps/web/public/vendor/markup.js'].map((p) => resolve(process.cwd(), p));
  const file = candidates.find((p) => existsSync(p));
  if (!file) throw new Error(`找不到 vendor/markup.js（查找过：${candidates.join('、')}）`);
  new Function(readFileSync(file, 'utf8'))();
}

beforeAll(() => {
  if (!(globalThis as { MarkUp?: unknown }).MarkUp) loadMarkUp();
});

function html(source: string): string {
  return renderToString(createElement(Markdown, { source }) as never);
}

describe('Markdown 渲染（MarkUp）', () => {
  it('标题 / 段落 / 粗体 / 斜体 / 行内代码 / 列表 / 引用 / 代码块 / 链接', () => {
    const out = html(
      [
        '# Introduction',
        '',
        'We study **open papers** and *really* care about `code`.',
        '',
        '> quoted',
        '',
        '- one',
        '- two',
        '',
        '```ts',
        'const x = 1;',
        '```',
        '',
        '[site](https://example.org)',
        '',
      ].join('\n'),
    );
    expect(out).toContain('Introduction');
    expect(out).toContain('<h1>');
    expect(out).toContain('<strong>open papers</strong>');
    expect(out).toContain('<em>really</em>');
    expect(out).toContain('<code>code</code>');
    expect(out).toContain('<li><p>one</p></li>');
    expect(out).toContain('<blockquote class="quote">');
    expect(out).toContain('const x = 1;');
    expect(out).toContain('href="https://example.org"');
  });

  it('表格能解析（MarkUp 按非严格模式编写，ESM 严格模式下会在 total 处抛错）', () => {
    const out = html('| A | B |\n|:--|--:|\n| 1 | 2 |\n');
    expect(out).toContain('<table');
    expect(out).toContain('<th align="left">');
    expect(out).toContain('<td align="right">');
  });

  it('原文里的 script / iframe 连内容一起丢掉，事件属性与 javascript: 链接被清掉', () => {
    const out = html(
      [
        '<script>alert(1)</script>',
        '',
        '<img src="x" onerror="alert(2)">',
        '',
        '<a href="javascript:alert(3)">click</a>',
        '',
        '<iframe src="https://evil.example/"></iframe>',
        '',
      ].join('\n'),
    );
    expect(out).not.toMatch(/<script/i);
    expect(out).not.toContain('alert(1)');
    expect(out).not.toMatch(/onerror/i);
    expect(out).not.toMatch(/javascript:/i);
    expect(out).not.toMatch(/<iframe/i);
    expect(out).not.toMatch(/<img[^>]+src="x"/i);
    expect(out).toContain('click');
  });

  it('正常链接带 noopener，未知标签去壳留字', () => {
    const out = html('<span class="ok">保留</span> <blink>字</blink>\n\n[site](https://example.org)\n');
    expect(out).toContain('保留');
    expect(out).toContain('<span class="ok">保留</span>');
    expect(out).not.toMatch(/<blink/i);
    expect(out).toContain('字');
    expect(out).toContain('rel="noopener noreferrer nofollow"');
  });

  it('解析器没加载时退成转义纯文本，不把原始标签放出去', () => {
    const saved = (globalThis as { MarkUp?: unknown }).MarkUp;
    delete (globalThis as { MarkUp?: unknown }).MarkUp;
    try {
      const out = html('<b>x</b> & y\n\nsecond');
      expect(out).toContain('&lt;b&gt;x&lt;/b&gt;');
      expect(out).not.toMatch(/<b>x<\/b>/);
      expect(out).toContain('<p>second</p>');
    } finally {
      (globalThis as { MarkUp?: unknown }).MarkUp = saved;
    }
  });

  it('引用与列表只隔一个空行也各自独立（MarkUp 要两个空行才断块，解析前已补齐）', () => {
    const out = html('> quoted\n\n- one\n- two\n');
    expect(out).toContain('<blockquote class="quote"><p>quoted</p></blockquote>');
    expect(out).toContain('<li><p>one</p></li>');
    const quote = /<blockquote[^>]*>([\s\S]*?)<\/blockquote>/.exec(out);
    expect(quote?.[1]).not.toContain('<li>');

    const back = html('- one\n- two\n\n> quoted\n');
    expect(back).toContain('<blockquote class="quote"><p>quoted</p></blockquote>');
    expect(back).not.toMatch(/<li><p>quoted<\/p><\/li>/);
  });

  it('无序与有序列表相邻不合并，松散列表仍是同一个列表', () => {
    const two = html('- a\n- b\n\n1. x\n2. y\n');
    expect(two).toContain('<ul><li><p>a</p></li><li><p>b</p></li></ul><ol start="1">');
    expect(two).toContain('<li><p>x</p></li>');

    const loose = html('- a\n\n- b\n');
    expect(loose.match(/<ul>/g)?.length).toBe(1);
    expect(loose).toContain('<li><p>a</p></li>');
    expect(loose).toContain('<li><p>b</p></li>');
  });
});

describe('公式（MarkUp 与 MathJax 协作）', () => {
  it('行内 $…$ 与块 $$…$$ 原样保留在占位处，交给 MathJax 排版', () => {
    const out = html('设 $x^2 + y_1$ 为已知量。\n\n$$\\int_0^1 x\\,dx$$\n');
    expect(out).toContain('<span>$x^2 + y_1$</span>');
    expect(out).toContain('<p>$$\\int_0^1 x\\,dx$$</p>');
    expect(out).not.toContain('%MATHJAX');
  });

  it('\\(…\\) 与 \\[…\\] 也认，公式里的 < 被 HTML 转义', () => {
    const out = html('行内 \\(a<b\\) 与块 \\[c>d\\]\n');
    expect(out).toContain('<span>\\(a&lt;b\\)</span>');
    expect(out).toContain('\\[c&gt;d\\]');
  });

  it('公式里的下划线、星号不会被当成 Markdown 语法', () => {
    const out = html('$x_1 * x_2 + a_b$\n');
    expect(out).toContain('<span>$x_1 * x_2 + a_b$</span>');
    expect(out).not.toContain('<em>');
    expect(out).not.toContain('<strong>');
  });

  it('代码块与行内代码里的 $ 不当公式，也不触发 MathJax', () => {
    const doc = renderMarkupDocument('```tex\n$x_1$ 与 $$y$$\n```\n\n`$z$`\n');
    expect(doc.hasMath).toBe(false);
    expect(doc.html).toContain('$x_1$');
    expect(doc.html).toContain('$z$');
    expect(doc.html).not.toContain('%MATHJAX');
  });

  it('美元金额不当公式；有真公式时它被包进 MathJax 忽略容器', () => {
    const doc = renderMarkupDocument('价格 $5 与 $10，公式 $x+1$。\n');
    expect(doc.hasMath).toBe(true);
    expect(doc.html).toContain('<span>$x+1$</span>');
    expect(doc.html).toMatch(/<span class="mathjax_ignore tex2jax_ignore">[^<]*\$5[^<]*\$10[^<]*<\/span>/);
  });

  it('没有公式时 hasMath=false（不加载 MathJax）', () => {
    expect(renderMarkupDocument('# 标题\n\n正文 $233 元\n').hasMath).toBe(false);
    expect(renderMarkupDocument('只有文字。\n').hasMath).toBe(false);
  });

  it('表格单元格里的公式也保留', () => {
    const doc = renderMarkupDocument('| A | B |\n|:--|--:|\n| $x$ | 2 |\n');
    expect(doc.hasMath).toBe(true);
    expect(doc.html).toContain('<span>$x$</span>');
  });
});
