import { useMemo, useState } from 'react';
import { BottomSheet, Working } from './ui';
import { useApp } from '../lib/state';
import { ApiError } from '../lib/api';
import { submitClaims } from '../lib/repo';
import { buildClaimRecord, buildDisputeRecord, claimantMatchesAuthor, defaultEvidence, DISPUTE_SUBJECTS, parseAccountLines, type DisputeSubject } from '../lib/claims';
import type { PaperEntity } from '../lib/view';
import type { Author, Evidence } from '@opp/core';

function useErrMsg() {
  const { t } = useApp();
  return (e: unknown) => {
    const err = e as ApiError;
    const key = 'error.' + (err?.code ?? 'GENERIC');
    const msg = t(key);
    return msg === key ? err?.message || t('error.GENERIC') : msg;
  };
}

/** 认领作者位弹层（docs 09 §7.1）。 */
export function ClaimDialog({ entity, position, author, onClose }: { entity: PaperEntity; position: number; author: Author; onClose: () => void }) {
  const { t, myRepo, toast, refreshSubscriptions, requireUnlock } = useApp();
  const errMsg = useErrMsg();
  const [name, setName] = useState(author.name ?? '');
  const [orcid, setOrcid] = useState(author.orcid ?? '');
  const [accountsText, setAccountsText] = useState('');
  const [emailDomain, setEmailDomain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ack, setAck] = useState(false);

  const accounts = useMemo(() => parseAccountLines(accountsText), [accountsText]);
  const matches = useMemo(
    () => claimantMatchesAuthor({ name, orcid: orcid || undefined, accounts }, author),
    [name, orcid, accounts, author],
  );

  async function submit() {
    if (!myRepo) {
      setError(t('me.repo.none'));
      return;
    }
    const evidence: Evidence[] = defaultEvidence({ orcid: orcid.trim() || undefined, accounts });
    if (emailDomain.trim()) evidence.push({ type: 'email_domain', domain: emailDomain.trim().toLowerCase() });
    if (!evidence.length) {
      setError(t('paper.claim.orcid'));
      return;
    }
    if (!matches && !ack) {
      setAck(true);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const k = await requireUnlock();
      if (!k) {
        setError(t('keys.unlock.need'));
        return;
      }
      const rec = buildClaimRecord({
        paperId: entity.primary.paper_id,
        authorPosition: position,
        claimantName: name,
        claimantOrcid: orcid.trim() || undefined,
        claimantAccounts: accounts,
        evidence,
      });
      await submitClaims(myRepo, k, [rec]);
      toast(t('paper.claim.done'));
      await refreshSubscriptions();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <BottomSheet onClose={onClose} title={t('paper.claim.title')}>
      <p className="faint">{t('paper.claim.position', { n: position, name: author.name })}</p>
      <label className="field">
        <span>{t('paper.claim.claimant')}</span>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        <span>{t('paper.claim.orcid')}</span>
        <input className="input" value={orcid} onChange={(e) => setOrcid(e.target.value)} placeholder="0000-0001-2345-6789" />
      </label>
      <label className="field">
        <span>{t('paper.claim.accounts')}</span>
        <textarea className="input" value={accountsText} onChange={(e) => setAccountsText(e.target.value)} placeholder="github.com/yourname" />
      </label>
      <label className="field">
        <span>{t('paper.dispute.statement').split('（')[0]} · email domain</span>
        <input className="input" value={emailDomain} onChange={(e) => setEmailDomain(e.target.value)} placeholder="university.edu" />
      </label>
      {!matches && (
        <p className="error-box" role="alert">
          {t('paper.claim.mismatch')}
        </p>
      )}
      {error && <p className="error-box">{error}</p>}
      <div className="row end" style={{ marginTop: 12 }}>
        <button className="btn" onClick={onClose}>
          {t('common.cancel')}
        </button>
        <button className="btn primary" disabled={busy} aria-busy={busy} onClick={submit} data-testid="claim-submit">
          {busy ? <Working /> : ack && !matches ? t('common.confirm') : t('paper.claim.submit')}
        </button>
      </div>
    </BottomSheet>
  );
}

/** 异议弹层（docs 09 §7.2）。 */
export function DisputeDialog({ entity, onClose }: { entity: PaperEntity; onClose: () => void }) {
  const { t, myRepo, toast, refreshSubscriptions, requireUnlock } = useApp();
  const errMsg = useErrMsg();
  const [subject, setSubject] = useState<DisputeSubject>('wrong_metadata');
  const [statement, setStatement] = useState('');
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const claims = entity.claims.filter((c) => c.record.kind === 'claim');

  async function submit() {
    if (!myRepo) {
      setError(t('me.repo.none'));
      return;
    }
    if (!statement.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const k = await requireUnlock();
      if (!k) {
        setError(t('keys.unlock.need'));
        return;
      }
      const rec = buildDisputeRecord({
        paperId: entity.primary.paper_id,
        subject,
        statement,
        targetRecordId: subject === 'false_claim' && target ? target : undefined,
      });
      await submitClaims(myRepo, k, [rec]);
      toast(t('paper.dispute.done'));
      await refreshSubscriptions();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <BottomSheet onClose={onClose} title={t('paper.dispute.title')}>
      <label className="field">
        <span>{t('paper.dispute.subject')}</span>
        <select className="input" value={subject} onChange={(e) => setSubject(e.target.value as DisputeSubject)}>
          {DISPUTE_SUBJECTS.map((s) => (
            <option key={s} value={s}>
              {t('paper.dispute.' + s)}
            </option>
          ))}
        </select>
      </label>
      {subject === 'false_claim' && claims.length > 0 && (
        <label className="field">
          <span>{t('paper.dispute.target')}</span>
          <select className="input" value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">—</option>
            {claims.map((c) => (
              <option key={c.record.record_id} value={c.record.record_id}>
                {c.record.claimant?.name ?? c.identity_key} · #{c.record.author_position}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="field">
        <span>{t('paper.dispute.statement')}</span>
        <textarea className="input" maxLength={2000} value={statement} onChange={(e) => setStatement(e.target.value)} />
      </label>
      {error && <p className="error-box">{error}</p>}
      <div className="row end" style={{ marginTop: 12 }}>
        <button className="btn" onClick={onClose}>
          {t('common.cancel')}
        </button>
        <button className="btn primary" disabled={busy || !statement.trim()} aria-busy={busy} onClick={submit} data-testid="dispute-submit">
          {busy ? <Working /> : t('paper.dispute.submit')}
        </button>
      </div>
    </BottomSheet>
  );
}
