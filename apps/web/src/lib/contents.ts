import {
  ASSET_MAX_BYTES,
  CONTENT_TEXT_MAX_CHARS,
  contentFormatFromFilename,
  isTextContentFormat,
  paperContentPath,
  sha256Hex,
  type EntryContent,
  type EntryContentFormat,
} from '@opp/core';
import { api } from './api';

/**
 * 论文正文的本地读取、打包与取回（五格式：Markdown / PDF / Word .docx / LaTeX 源码 / Lean 源码）。
 * 每份正文都是仓库里的真实文件 `papers/<entry_id>/<文件名>`，与 papers.json 同一次提交上传；
 * 条目里只记 path + size + sha256（签名覆盖 sha256）。取回统一走 /api/v1/assets/<sha256>。
 */

export interface PickedContent {
  /** 本地列表 key（同一文件可多次添加，不冲突） */
  key: string;
  format: EntryContentFormat;
  /** 原文件名 */
  name: string;
  /** 文本类：文件文本（发布时写入 papers/<entry_id>/<文件名>）；二进制为 undefined */
  text?: string;
  /** 二进制：原始字节 */
  bytes?: Uint8Array;
  /** 二进制：sha256（hex） */
  sha256?: string;
}

export type ContentProblem = 'unsupported' | 'too_long' | 'too_large' | 'empty';

export class ContentError extends Error {
  problem: ContentProblem;
  fileName: string;
  constructor(problem: ContentProblem, fileName: string) {
    super(problem + ': ' + fileName);
    this.problem = problem;
    this.fileName = fileName;
  }
}

let seq = 0;

/** 读取用户选中的一个正文文件：按扩展名判定格式；文本类读成字符串，二进制读成字节并算 sha256。 */
export async function readPickedContent(file: File): Promise<PickedContent> {
  const format = contentFormatFromFilename(file.name);
  if (!format) throw new ContentError('unsupported', file.name);
  const key = 'c' + ++seq;
  if (isTextContentFormat(format)) {
    const text = await file.text();
    if (!text.trim()) throw new ContentError('empty', file.name);
    if (text.length > CONTENT_TEXT_MAX_CHARS) throw new ContentError('too_long', file.name);
    return { key, format, name: file.name, text };
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length === 0) throw new ContentError('empty', file.name);
  if (bytes.length > ASSET_MAX_BYTES) throw new ContentError('too_large', file.name);
  return { key, format, name: file.name, bytes, sha256: sha256Hex(bytes) };
}

export interface PackedContents {
  /** 写进条目的 contents[] */
  contents: EntryContent[];
  /** 随同一次提交上传的正文文件（文本走 UTF-8 明文，二进制走 base64） */
  files: { path: string; content: string; encoding?: 'base64' }[];
}

/** 把读好的正文打包成条目字段与待上传文件：每份正文都是仓库里看得见的文件 papers/<entry_id>/<文件名>。 */
export function packContents(picked: PickedContent[], entryId: string): PackedContents {
  const contents: EntryContent[] = [];
  const files: PackedContents['files'] = [];
  const used = new Set<string>();
  for (const c of picked) {
    let path = paperContentPath(entryId, c.name);
    for (let n = 2; used.has(path); n++) path = paperContentPath(entryId, c.name, n);
    used.add(path);
    if (c.text !== undefined && isTextContentFormat(c.format)) {
      const bytes = new TextEncoder().encode(c.text);
      contents.push({ format: c.format, path, size: bytes.length, sha256: sha256Hex(bytes), name: c.name });
      files.push({ path, content: c.text });
    } else if (c.bytes && c.sha256) {
      contents.push({ format: c.format, path, size: c.bytes.length, sha256: c.sha256, name: c.name });
      files.push({ path, content: bytesToBase64(c.bytes), encoding: 'base64' });
    }
  }
  return { contents, files };
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(bin);
}

export function base64ToBytes(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** 附件取回（按 sha256 内存缓存，页面内不重复下载）。 */
const assetCache = new Map<string, { bytes: Uint8Array; mediaType: string }>();

export async function fetchAsset(sha256: string): Promise<{ bytes: Uint8Array; mediaType: string }> {
  const hit = assetCache.get(sha256);
  if (hit) return hit;
  const res = await api<{ sha256: string; media_type: string; size: number; data: string }>('/api/v1/assets/' + sha256);
  const got = { bytes: base64ToBytes(res.data), mediaType: res.media_type };
  assetCache.set(sha256, got);
  return got;
}

/** 文本类正文的文本：历史内联的直接用；其余按 sha256 取回仓库文件后解码。 */
export async function contentText(c: EntryContent): Promise<string> {
  if (typeof c.text === 'string') return c.text;
  if (c.sha256) {
    const a = await fetchAsset(c.sha256);
    return new TextDecoder().decode(a.bytes);
  }
  return '';
}

/** 格式的短标签（界面徽标用，语言无关）。 */
export function contentFormatLabel(f: EntryContentFormat): string {
  switch (f) {
    case 'markdown':
      return 'Markdown';
    case 'pdf':
      return 'PDF';
    case 'docx':
      return 'Word';
    case 'latex':
      return 'LaTeX';
    case 'lean':
      return 'Lean';
  }
}

/** 人类可读的字节数。 */
export function formatBytes(n: number): string {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1024 / 1024).toFixed(1) + ' MB';
}
