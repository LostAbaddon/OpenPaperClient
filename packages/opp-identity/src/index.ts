export * from './keystore';
export * from './backup';
export * from './device';
export * from './publisher';
export * from './takeover';

import { generateKeyPair } from '@opp/core';
import type { LocalKey } from './device';

export function generateLocalKey(): LocalKey {
  const kp = generateKeyPair();
  return { keyId: kp.keyId, privateKey: kp.privateKey, publicKey: kp.publicKey };
}
