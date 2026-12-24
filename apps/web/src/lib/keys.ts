import { openKeyBackup, sealKeyBackup, generateLocalKey, buildPublisher, emptySkeletonFiles } from '@opp/identity';
import { deriveKeyId, fromBase64Url, nowUtc, toBase64Url, type OppKeyBackup, type PublisherFile } from '@opp/core';
import { listKeys, putKey, type StoredKey } from './db';
import { withActivity } from './activity';

export interface UnlockedKey {
  keyId: string;
  publisherId: string;
  privateKey: Uint8Array;
  publicKey: Uint8Array;
}

/** 浏览器端 KDF 成本（与 .oppkey 相同：Argon2id 64 MiB / t=3 / p=1）。 */
export const BROWSER_KDF = { m_kib: 65536, t: 3, p: 1 };

export async function createIdentity(displayName: string, passphrase: string, now: string = nowUtc()): Promise<{ publisher: PublisherFile; key: UnlockedKey; stored: StoredKey }> {
  const kp = generateLocalKey();
  const publisher = buildPublisher(kp, { displayName, now });
  // Argon2id 是同步重计算（64 MiB），包进 withActivity：先画出「处理中…」再开始算
  const sealed = await withActivity(() =>
    sealKeyBackup({
      password: passphrase,
      publisherId: kp.keyId,
      privateKey: kp.privateKey,
      keyId: kp.keyId,
      createdAt: now,
      kdf: BROWSER_KDF,
    }),
  );
  const stored: StoredKey = {
    publisher_id: kp.keyId,
    key_id: kp.keyId,
    public_key: toBase64Url(kp.publicKey),
    sealed,
    display_name: displayName,
    created_at: now,
  };
  await putKey(stored);
  return { publisher, key: { keyId: kp.keyId, publisherId: kp.keyId, privateKey: kp.privateKey, publicKey: kp.publicKey }, stored };
}

export async function unlockStoredKey(stored: StoredKey, passphrase: string): Promise<UnlockedKey> {
  const backup = stored.sealed as OppKeyBackup;
  const plain = await withActivity(() => openKeyBackup(backup, passphrase));
  const item = plain.keys.find((k) => k.key_id === stored.key_id) ?? plain.keys[0];
  const privateKey = fromBase64Url(item.private_key);
  const publicKey = fromBase64Url(stored.public_key);
  if (deriveKeyId(publicKey) !== stored.key_id) throw new Error('OPP.KEY_ID_MISMATCH');
  return { keyId: stored.key_id, publisherId: stored.publisher_id, privateKey, publicKey };
}

export async function importOppkey(backup: OppKeyBackup, passphrase: string, displayName?: string): Promise<StoredKey> {
  const plain = await withActivity(() => openKeyBackup(backup, passphrase));
  const item = plain.keys[0];
  if (!item) throw new Error('OPP.KEYBACKUP_FORMAT');
  // 从备份里只拿到私钥；公钥由私钥推不出来（Ed25519 可推：用 core 的 getPublicKey）
  const { getPublicKey } = await import('@opp/core');
  const publicKey = getPublicKey(fromBase64Url(item.private_key));
  const keyId = deriveKeyId(publicKey);
  if (keyId !== item.key_id) throw new Error('OPP.KEY_ID_MISMATCH');
  const stored: StoredKey = {
    publisher_id: backup.publisher_id,
    key_id: item.key_id,
    public_key: toBase64Url(publicKey),
    sealed: backup,
    display_name: displayName,
    created_at: nowUtc(),
  };
  await putKey(stored);
  return stored;
}

export async function exportOppkey(key: UnlockedKey, passphrase: string, repoUrls: string[]): Promise<OppKeyBackup> {
  return withActivity(() =>
    sealKeyBackup({
      password: passphrase,
      publisherId: key.publisherId,
      privateKey: key.privateKey,
      keyId: key.keyId,
      repoUrls,
      createdAt: nowUtc(),
      kdf: BROWSER_KDF,
    }),
  );
}

export { listKeys };

/** 空仓库初始化用的四个文件内容（publisher + 三份空文件）。 */
export function skeletonPayload(key: UnlockedKey, publisher: PublisherFile, now: string) {
  const sk = emptySkeletonFiles({ keyId: key.keyId, privateKey: key.privateKey, publicKey: key.publicKey }, now);
  return {
    publisher,
    papers: sk.papers,
    reviews: sk.reviews,
    claims: sk.claims,
  };
}
