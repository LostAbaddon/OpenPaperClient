import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { useApp } from '../lib/state';
import { fetchAsset } from '../lib/contents';
import { parseDocx, type DocxBlock, type DocxParagraph, type DocxRun } from '../lib/docx';

/** Word（.docx）正文：取回附件 → 解析 document.xml → 渲染为段落 / 标题 / 列表 / 表格。 */
export function DocxView({ sha, name }: { sha: string; name?: string }) {
  const { t } = useApp();
  const [state, setState] = useState<{ blocks?: DocxBlock[]; error?: 'asset' | 'parse' }>({});
  useEffect(() => {
    let alive = true;
    setState({});
    fetchAsset(sha)
      .then(({ bytes }) => parseDocx(bytes))
      .then((blocks) => {
        if (alive) setState({ blocks });
      })
      .catch((e: unknown) => {
        if (!alive) return;
        const isParse = (e as Error)?.message?.startsWith('docx');
        setState({ error: isParse ? 'parse' : 'asset' });
      });
    return () => {
      alive = false;
    };
  }, [sha]);

  if (state.error === 'parse') return <div className="error-box">{t('paper.body.docxError')}</div>;
  if (state.error) return <div className="error-box">{t('paper.body.assetError')}</div>;
  if (!state.blocks) return <div className="faint">{t('common.loading')}</div>;
  return (
    <div className="docx-view" aria-label={name}>
      <Blocks blocks={state.blocks} />
    </div>
  );
}

function Runs({ runs }: { runs: DocxRun[] }) {
  return (
    <>
      {runs.map((r, i) => {
        let node: ReactNode = r.text;
        if (r.code) node = <code>{node}</code>;
        if (r.bold) node = <strong>{node}</strong>;
        if (r.italic) node = <em>{node}</em>;
        if (r.underline) node = <u>{node}</u>;
        if (r.sup) node = <sup>{node}</sup>;
        if (r.sub) node = <sub>{node}</sub>;
        return <Fragment key={i}>{node}</Fragment>;
      })}
    </>
  );
}

function Blocks({ blocks }: { blocks: DocxBlock[] }) {
  const out: ReactNode[] = [];
  let i = 0;
  while (i < blocks.length) {
    const b = blocks[i];
    if (b.type === 'p') {
      if (b.list) {
        const items: ReactNode[] = [];
        let j = i;
        while (j < blocks.length) {
          const n = blocks[j];
          if (n.type !== 'p' || n.list !== b.list) break;
          items.push(
            <li key={j}>
              <Runs runs={n.runs} />
            </li>,
          );
          j++;
        }
        out.push(b.list === 'ol' ? <ol key={'l' + i}>{items}</ol> : <ul key={'l' + i}>{items}</ul>);
        i = j;
        continue;
      }
      if (b.heading) {
        const level = Math.min(b.heading + 2, 6) as 3 | 4 | 5 | 6;
        const Tag = `h${level}` as 'h3';
        out.push(
          <Tag key={i}>
            <Runs runs={b.runs} />
          </Tag>,
        );
      } else {
        out.push(
          <p key={i}>
            <Runs runs={b.runs} />
          </p>,
        );
      }
      i++;
      continue;
    }
    out.push(
      <table className="docx-table" key={i}>
        <tbody>
          {b.rows.map((row, ri) => (
            <tr key={ri}>
              {row.map((cell, ci) => (
                <td key={ci}>
                  {cell.map((p: DocxParagraph, pi) =>
                    p.heading ? (
                      <strong key={pi}>
                        <Runs runs={p.runs} />
                      </strong>
                    ) : (
                      <p key={pi}>
                        <Runs runs={p.runs} />
                      </p>
                    ),
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>,
    );
    i++;
  }
  return <>{out}</>;
}
