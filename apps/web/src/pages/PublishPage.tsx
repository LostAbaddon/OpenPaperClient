import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AppBar, Working } from '../components/ui';
import { useApp } from '../lib/state';
import { ApiError } from '../lib/api';
import { publishPaper } from '../lib/repo';
import { withActivity } from '../lib/activity';
import { CONTENT_MAX_ITEMS, nowUtc } from '@opp/core';
import { ContentError, contentFormatLabel, formatBytes, readPickedContent, type PickedContent } from '../lib/contents';

function useErrMsg() {
  const { t } = useApp();
  return (e: unknown) => {
    const err = e as ApiError;
    const key = 'error.' + (err?.code ?? 'GENERIC');
    const msg = t(key);
    return msg === key ? err?.message || t('error.GENERIC') : msg;
  };
}

export function PublishPage() {
  const { t, toast, myRepo, offline, refresh, requireUnlock } = useApp();
  const nav = useNavigate();
  const errMsg = useErrMsg();
  const [form, setForm] = useState({ title: '', abstract: '', authors: '', categories: '', identifier: '' });
  const [contents, setContents] = useState<PickedContent[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function addBodyFiles(list: FileList | null) {
    if (!list || list.length === 0) return;
    setError(null);
    try {
      const picked = await withActivity(async () => {
        const out: PickedContent[] = [];
        for (const f of Array.from(list)) out.push(await readPickedContent(f));
        return out;
      });
      setContents((prev) => {
        const next = [...prev, ...picked];
        if (next.length > CONTENT_MAX_ITEMS) {
          setError(t('me.body.error.tooMany', { n: CONTENT_MAX_ITEMS }));
          return next.slice(0, CONTENT_MAX_ITEMS);
        }
        return next;
      });
    } catch (e) {
      const ce = e as ContentError;
      const kind = ce?.problem ?? 'unsupported';
      setError(t('me.body.error.' + kind, { name: ce?.fileName ?? '' }));
    }
  }

  async function publish() {
    if (!myRepo) return;
    setError(null);
    if (contents.length === 0) {
      setError(t('me.body.required'));
      return;
    }
    setBusy('publish');
    try {
      const k = await requireUnlock();
      if (!k) return;
      await publishPaper(
        myRepo,
        k,
        {
          title: form.title,
          abstract: form.abstract,
          contents,
          authors: form.authors.split(/\n/).map((s) => s.trim()).filter(Boolean),
          categories: form.categories.split(',').map((s) => s.trim()).filter(Boolean),
          identifier: form.identifier,
        },
        nowUtc(),
      );
      setForm({ title: '', abstract: '', authors: '', categories: '', identifier: '' });
      setContents([]);
      toast(t('toast.saved'));
      await refresh();
      nav('/');
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <AppBar title={t('me.publish')} />
      <main className="app-main narrow wide">
        {!myRepo ? (
          <div className="card">
            <h3 className="card-title">{t('me.repo.none')}</h3>
            <p className="faint">{t('me.repo.none.desc')}</p>
            <Link className="btn primary" to="/me/repo">
              {t('me.repo')}
            </Link>
          </div>
        ) : (
          <div className="card">
            <h3 className="card-title">{t('me.newPaper')}</h3>
            {error && <div className="error-box" style={{ marginBottom: 8 }}>{error}</div>}
            <label className="field">
              <span>{t('me.titleField')}</span>
              <input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </label>
            <label className="field">
              <span>{t('me.authors')}</span>
              <textarea
                className="input"
                rows={2}
                value={form.authors}
                onChange={(e) => setForm({ ...form, authors: e.target.value })}
                placeholder={'Zhang Wei | 0000-0001-2345-6789\nLi Na'}
              />
            </label>
            <label className="field">
              <span>{t('me.categories')}</span>
              <input className="input" value={form.categories} onChange={(e) => setForm({ ...form, categories: e.target.value })} placeholder="cs.IR, cs.DL" />
            </label>
            <label className="field">
              <span>{t('me.paperIdField')}</span>
              <input className="input" value={form.identifier} onChange={(e) => setForm({ ...form, identifier: e.target.value })} placeholder="10.1000/xyz 或 2401.01234" />
            </label>
            <label className="field">
              <span>{t('me.abstractField')}</span>
              <textarea className="input" value={form.abstract} onChange={(e) => setForm({ ...form, abstract: e.target.value })} />
            </label>
            <div className="field">
              <span>{t('me.bodyField')}</span>
              <p className="faint" style={{ margin: '0 0 6px' }}>
                {t('me.bodyHint')}
              </p>
              {contents.length === 0 && (
                <div className="error-box" style={{ marginBottom: 6 }} data-testid="body-required">
                  {t('me.body.required')}
                </div>
              )}
              {contents.length > 0 && (
                <ul className="body-files">
                  {contents.map((c) => (
                    <li key={c.key} className="body-file">
                      <span className="chip main">{contentFormatLabel(c.format)}</span>
                      <span className="grow body-file-name">{c.name}</span>
                      <span className="faint">{c.text !== undefined ? t('me.body.chars', { n: c.text.length }) : formatBytes(c.bytes?.length ?? 0)}</span>
                      <button
                        type="button"
                        className="btn ghost small"
                        aria-label={t('me.bodyRemove')}
                        onClick={() => setContents((prev) => prev.filter((x) => x.key !== c.key))}
                      >
                        ✕
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <label className="btn small">
                {t('me.bodyAdd')}
                <input
                  type="file"
                  multiple
                  accept=".md,.markdown,.pdf,.docx,.tex,.ltx,.latex,.lean"
                  hidden
                  data-testid="body-file-input"
                  onChange={(e) => {
                    const files = e.target.files;
                    void addBodyFiles(files).then(() => {
                      e.target.value = '';
                    });
                  }}
                />
              </label>
            </div>
            <div className="row end">
              <button
                className="btn primary"
                disabled={!!busy || offline || !form.title.trim() || !form.authors.trim() || !form.categories.trim() || contents.length === 0}
                aria-busy={busy === 'publish'}
                data-testid="publish-btn"
                onClick={publish}
              >
                {busy === 'publish' ? <Working /> : t('me.submitPaper')}
              </button>
            </div>
          </div>
        )}
      </main>
    </>
  );
}
