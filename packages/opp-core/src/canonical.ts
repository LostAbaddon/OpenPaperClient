import canonicalize from 'canonicalize';
import { utf8 } from './util';

/** RFC 8785 JCS 规范化：返回 UTF-8 字节。 */
export function canonicalizeJson(value: unknown): Uint8Array {
  const s = canonicalize(value);
  if (s === undefined) throw new Error('OPP.CANONICALIZE: value is not JSON-serializable');
  return utf8(s);
}

export function canonicalizeString(value: unknown): string {
  const s = canonicalize(value);
  if (s === undefined) throw new Error('OPP.CANONICALIZE: value is not JSON-serializable');
  return s;
}

/** 去掉顶层 sig 字段（文件签名范围 = 去掉顶层 sig 之后整个对象的 JCS 字节）。 */
export function withoutSig<T extends { sig?: unknown }>(file: T): Omit<T, 'sig'> {
  const copy: Record<string, unknown> = { ...(file as Record<string, unknown>) };
  delete copy.sig;
  return copy as Omit<T, 'sig'>;
}

export function sigPayloadBytes(file: { sig?: unknown }): Uint8Array {
  return canonicalizeJson(withoutSig(file));
}
