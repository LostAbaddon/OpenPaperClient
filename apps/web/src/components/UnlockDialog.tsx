import { useState } from 'react';
import { BottomSheet, Working } from './ui';
import { useApp } from '../lib/state';
import { unlockStoredKey } from '../lib/keys';

/**
 * 解锁弹层：只在「需要签名私钥的操作被点击、而私钥尚未解锁」时出现（docs 09 §3）。
 * 写操作按钮本身不因锁定而禁用，点下去才要求解锁。
 */
export function UnlockDialog() {
  const { t, unlockPrompt, finishUnlock, storedKeys, myRepo, toast } = useApp();
  const [passphrase, setPassphrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!unlockPrompt) return null;
  const target =
    storedKeys.find((k) => k.publisher_id === myRepo?.publisher_id) ?? storedKeys[storedKeys.length - 1] ?? null;

  async function submit() {
    if (!target || !passphrase) return;
    setBusy(true);
    setError(null);
    try {
      const uk = await unlockStoredKey(target, passphrase);
      setPassphrase('');
      toast(t('keys.unlock'));
      finishUnlock(uk);
    } catch {
      setError(t('keys.unlock.wrong'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <BottomSheet onClose={() => finishUnlock(null)} title={t('keys.unlock')}>
      <p className="faint">{t('keys.unlock.hint')}</p>
      {target ? (
        <label className="field">
          <span>{t('keys.passphrase')}</span>
          <input
            className="input"
            type="password"
            autoFocus
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void submit();
            }}
            placeholder="≥ 8"
            data-testid="unlock-passphrase"
          />
        </label>
      ) : (
        <p className="error-box">{t('keys.unlock.need')}</p>
      )}
      {error && <p className="error-box">{error}</p>}
      <div className="row end" style={{ marginTop: 12 }}>
        <button className="btn" onClick={() => finishUnlock(null)}>
          {t('common.cancel')}
        </button>
        <button
          className="btn primary"
          disabled={busy || !passphrase || !target}
          aria-busy={busy}
          onClick={submit}
          data-testid="unlock-submit"
        >
          {busy ? <Working /> : t('keys.unlock')}
        </button>
      </div>
    </BottomSheet>
  );
}
