import { useEffect, useState, type ReactNode } from 'react';
import type { EntryContent } from '@opp/core';
import { Markdown } from './Markdown';
import { SourceView } from './SourceView';
import { PdfView } from './PdfView';
import { DocxView } from './DocxView';
import { contentText } from '../lib/contents';
import { useApp } from '../lib/state';

/**
 * 单份正文的内容渲染（只在全屏阅读页 /read/:paperId 里使用，详情页不内嵌正文）：
 * Markdown → 渲染排版；LaTeX / Lean → 带行号源码；PDF → 内嵌阅读器；Word → 解析成段落表格。
 */
export function PaperContent({ content }: { content: EntryContent }) {
  switch (content.format) {
    case 'markdown':
      return <TextContent content={content} render={(text) => <Markdown source={text} />} />;
    case 'latex':
      return <TextContent content={content} render={(text) => <SourceView lang="latex" source={text} />} />;
    case 'lean':
      return <TextContent content={content} render={(text) => <SourceView lang="lean" source={text} />} />;
    case 'pdf':
      return content.sha256 ? <PdfView sha={content.sha256} name={content.name} /> : null;
    case 'docx':
      return content.sha256 ? <DocxView sha={content.sha256} name={content.name} /> : null;
    default:
      return null;
  }
}

function TextContent({ content, render }: { content: EntryContent; render: (text: string) => ReactNode }) {
  const { t } = useApp();
  const [text, setText] = useState<string | null>(typeof content.text === 'string' ? content.text : null);
  useEffect(() => {
    if (typeof content.text === 'string') {
      setText(content.text);
      return;
    }
    let alive = true;
    contentText(content)
      .then((x) => {
        if (alive) setText(x);
      })
      .catch(() => {
        if (alive) setText(null);
      });
    return () => {
      alive = false;
    };
  }, [content]);
  if (text === null) return <div className="faint">{t('common.loading')}</div>;
  return <div className="detail-body">{render(text)}</div>;
}
