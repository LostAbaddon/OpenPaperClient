import { useEffect, useMemo, useRef } from 'react';
import { renderMarkupDocument } from '../lib/markup';
import { renderMathJaxForMarkUp } from '../lib/mathjax-bridge';

/**
 * 论文正文的 Markdown 渲染：MarkUp 解析器 → 白名单清理 → innerHTML →（有公式时）MathJax 排版。
 * 解析、清理与公式的取出 / 塞回在 `lib/markup.ts`、`lib/mathjax-bridge.ts`，样式在 `markup.css`（`.paper-markdown`）。
 * MathJax 只在正文里确实有公式时才加载（`vendor/mathjax/<版本>/tex-svg.js`）。
 */
export function Markdown({ source }: { source: string }) {
  const { html, hasMath } = useMemo(() => renderMarkupDocument(source), [source]);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!hasMath || !ref.current) return;
    void renderMathJaxForMarkUp(ref.current);
  }, [html, hasMath]);
  return <div ref={ref} className="paper-markdown" data-testid="markdown-body" dangerouslySetInnerHTML={{ __html: html }} />;
}
