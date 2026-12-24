import { useEffect, useState } from 'react';
import { useApp } from '../lib/state';
import { fetchAsset } from '../lib/contents';

/** PDF 正文：取回附件字节 → blob URL → 浏览器内置 PDF 阅读器内嵌；另给新窗口打开与下载。 */
export function PdfView({ sha, name }: { sha: string; name?: string }) {
  const { t } = useApp();
  const [state, setState] = useState<{ url?: string; error?: boolean }>({});
  useEffect(() => {
    let alive = true;
    let url: string | undefined;
    setState({});
    fetchAsset(sha)
      .then(({ bytes }) => {
        if (!alive) return;
        url = URL.createObjectURL(new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], { type: 'application/pdf' }));
        setState({ url });
      })
      .catch(() => {
        if (alive) setState({ error: true });
      });
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [sha]);

  if (state.error) return <div className="error-box">{t('paper.body.assetError')}</div>;
  if (!state.url) return <div className="faint">{t('common.loading')}</div>;
  return (
    <div className="pdf-view">
      <iframe title={name ?? 'PDF'} src={state.url} />
      <div className="row" style={{ marginTop: 6 }}>
        <a href={state.url} target="_blank" rel="noreferrer noopener">
          {t('paper.body.open')} ↗
        </a>
        <a href={state.url} download={name ?? 'paper.pdf'}>
          {t('paper.body.download')}
        </a>
      </div>
    </div>
  );
}
