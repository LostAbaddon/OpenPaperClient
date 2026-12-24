import { isValidMember, isValidRotation } from './keys';
import type { IdentityPin, PublisherFile, TofuResult } from './types';

/**
 * 密钥钉住 TOFU（协议 §3.5）。
 * pin 为 null 表示首次见到该仓库：直接钉住当前 id 与全部 keys。
 */
export function checkTofu(pin: IdentityPin | null, publisher: PublisherFile, now: string): TofuResult {
  const keyIds = (publisher.keys ?? []).map((k) => k.key_id);
  if (!pin) {
    return { flags: [], next_known_keys: keyIds, identity_changed: false, pinned_id: publisher.id };
  }
  if (publisher.id !== pin.pinned_id) {
    // 身份被更换：按新身份处理，旧身份的历史由调用方保留；用户确认前不把新身份当作原发布人。
    return { flags: ['identity_changed'], next_known_keys: keyIds, identity_changed: true, pinned_id: publisher.id };
  }
  const flags: string[] = [];
  const known = new Set(pin.known_keys);
  const current = new Set(keyIds);
  const validRotations = (publisher.rotations ?? []).filter((r) => isValidRotation(r, publisher.keys ?? []));
  const validMembers = (publisher.members ?? []).filter((m) => isValidMember(m, publisher.keys?.[0]));

  const nextKnown = new Set(known);
  for (const k of keyIds) {
    if (known.has(k)) continue;
    if (validRotations.some((r) => r.new_key_id === k)) {
      flags.push('key_rotated');
      nextKnown.add(k);
    } else if (validMembers.some((m) => m.key_id === k)) {
      flags.push('key_added_member');
      nextKnown.add(k);
    } else {
      flags.push('key_history_broken');
    }
  }
  for (const k of pin.known_keys) {
    if (!current.has(k)) flags.push('key_history_broken');
  }
  return {
    flags: [...new Set(flags)],
    next_known_keys: [...nextKnown],
    identity_changed: false,
    pinned_id: pin.pinned_id,
  };
}

export function makePin(repoUrl: string, publisher: PublisherFile, now: string): IdentityPin {
  return {
    repo_url: repoUrl,
    pinned_id: publisher.id,
    known_keys: (publisher.keys ?? []).map((k) => k.key_id),
    pinned_at: now,
  };
}
