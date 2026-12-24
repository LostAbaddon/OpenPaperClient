import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { EmptyState, Icon } from '../components/ui';
import { PaperContent } from '../components/PaperBody';
import { contentFormatLabel } from '../lib/contents';
import { useApp } from '../lib/state';

/**
 * 论文阅读页：全屏独立页 /read/:paperId。
 * 五格式（Markdown / PDF / Word / LaTeX / Lean）一律在这里铺满整屏阅读；
 * 详情页只给入口与正文文件清单，不内嵌正文，没有任何例外。
 */
export function PaperReaderPage() {
  const { paperId } = useParams();
  const nav = useNavigate();
  const loc = useLocation();
  const [params] = useSearchParams();
  const { view, t } = useApp();
  const entity = useMemo(() => {
    if (!paperId) return null;
    return view.byId.get(paperId) ?? view.byPaperId.get(paperId) ?? null;
  }, [view, paperId]);
  const contents = entity?.contents ?? [];
  const asked = Number(params.get('c') ?? 0);
  const [index, setIndex] = useState(0);
  useEffect(() => {
    setIndex(Number.isInteger(asked) && asked > 0 && asked < contents.length ? asked : 0);
  }, [paperId, asked, contents.length]);

  if (!entity) {
    return (
      <div className="reader" data-testid="paper-reader">
        <header className="reader-bar glass">
          <div className="reader-row">
            <button className="iconbtn" aria-label={t('nav.back')} onClick={() => nav('/')}>
              <Icon name="back" />
            </button>
            <div className="reader-title">
              <strong>{t('app.name')}</strong>
            </div>
          </div>
        </header>
        <main className="reader-body reader-empty">
          <EmptyState title={t('common.empty')} />
        </main>
      </div>
    );
  }

  const idParam = encodeURIComponent(entity.entity_id);
  const current = contents[Math.min(index, Math.max(contents.length - 1, 0))];
  const missingBytes = !!current && (current.format === 'pdf' || current.format === 'docx') && !current.sha256;
  const back = () => (loc.key !== 'default' ? nav(-1) : nav(`/paper/${idParam}`));

  return (
    <div className="reader" data-testid="paper-reader">
      <header className="reader-bar glass">
        <div className="reader-row">
          <button className="iconbtn" aria-label={t('nav.back')} onClick={back} data-testid="reader-back">
            <Icon name="back" />
          </button>
          <div className="reader-title">
            <strong>{entity.title}</strong>
            <span className="faint">{entity.authors.map((a) => a.name).join(' · ')}</span>
          </div>
          <Link className="btn small" to={`/paper/${idParam}`} data-testid="reader-detail">
            {t('reader.detail')}
          </Link>
        </div>
        {contents.length > 1 && (
          <div className="reader-tabs" role="tablist" aria-label={t('paper.body')}>
            {contents.map((c, i) => (
              <button
                key={(c.sha256 ?? c.path ?? '') + ':' + i}
                role="tab"
                aria-selected={current === c}
                data-testid={`reader-tab-${i}`}
                onClick={() => setIndex(i)}
              >
                {contentFormatLabel(c.format)}
                {c.name ? ` · ${c.name}` : ''}
              </button>
            ))}
          </div>
        )}
      </header>
      <main
        className={`reader-body${current && !missingBytes ? ' reader-' + current.format : ' reader-empty'}`}
        data-testid="reader-body"
        data-format={current?.format ?? ''}
      >
        {!current ? (
          <EmptyState title={t('reader.empty')} />
        ) : missingBytes ? (
          <div className="error-box">{t('paper.body.assetError')}</div>
        ) : current.format === 'markdown' || current.format === 'docx' ? (
          <div className="reader-doc">
            <PaperContent content={current} />
          </div>
        ) : (
          <PaperContent content={current} />
        )}
      </main>
    </div>
  );
}
