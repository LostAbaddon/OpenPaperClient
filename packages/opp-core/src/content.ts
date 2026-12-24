import type { EntryContent, EntryContentFormat } from './types';

/** 正文格式的固定枚举（顺序即界面里的展示顺序）。 */
export const ENTRY_CONTENT_FORMATS: EntryContentFormat[] = ['markdown', 'pdf', 'docx', 'latex', 'lean'];

/** 单份内联正文的字符上限（约 200 KB 纯文本）。 */
export const CONTENT_TEXT_MAX_CHARS = 200000;
/** 单个条目的正文份数上限。 */
export const CONTENT_MAX_ITEMS = 10;
/** 单个附件字节上限（32 MB）。 */
export const ASSET_MAX_BYTES = 32 * 1024 * 1024;
/** sha256 十六进制（小写 64 位）。 */
export const SHA256_HEX_RE = /^[a-f0-9]{64}$/;
/** 旧版附件路径：`.opp/assets/<sha256 前 16 位>/<文件名>`（隐藏目录，只作历史条目读取兼容） */
export const ASSET_PATH_RE = /^\.opp\/assets\/([a-f0-9]{16})\/[A-Za-z0-9][A-Za-z0-9._-]*$/;
/** 正文在仓库里的可见路径：`papers/<entry_id>/<文件名>`（论文正文就是仓库里看得见的文件） */
export const PAPER_CONTENT_PATH_RE = /^papers\/([A-Za-z0-9._-]+)\/([^/\\\x00-\x1f\x7f]+)$/;

/** 判断仓库路径是不是论文正文文件（`papers/<entry_id>/<文件名>`）。 */
export function isPaperContentPath(path: string): boolean {
  const m = PAPER_CONTENT_PATH_RE.exec(path);
  if (!m) return false;
  const name = m[2];
  if (name === '.' || name === '..' || name.startsWith('.')) return false;
  if (name.length > 200) return false;
  return m[1] !== '.' && m[1] !== '..';
}

/**
 * 正文文件的仓库路径：`papers/<entry_id>/<原文件名>`。
 * 保留原文件名（含中文），只净化路径分隔符、控制字符与各平台不允许的字符；空名回退 `paper`。
 * `ordinal` > 0 时在扩展名前加 `-<ordinal>`（同一次发布里重名文件不互相覆盖）。
 */
export function paperContentPath(entryId: string, filename: string, ordinal = 0): string {
  const base = filename.replace(/^.*[\\/]/, '');
  const m = /\.([A-Za-z0-9]+)$/.exec(base);
  const ext = m ? '.' + m[1].toLowerCase().slice(0, 8) : '';
  let stem = (m ? base.slice(0, base.length - m[0].length) : base)
    .replace(/[\x00-\x1f\x7f/\\:*?"<>|]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^\.+/, '')
    .trim();
  if (!stem) stem = 'paper';
  if (ordinal > 0) stem += '-' + ordinal;
  const chars = Array.from(stem);
  if (chars.length > 100) stem = chars.slice(0, 100).join('');
  return `papers/${entryId}/${stem}${ext}`;
}

/** 文本类格式（可作仓库正文文件；旧条目也可内联进 papers.json）。 */
export function isTextContentFormat(f: EntryContentFormat): boolean {
  return f === 'markdown' || f === 'latex' || f === 'lean';
}

/** 二进制格式（只能作附件放仓库）。 */
export function isBinaryContentFormat(f: EntryContentFormat): boolean {
  return f === 'pdf' || f === 'docx';
}

/**
 * 由文件名（扩展名）判定正文格式；不认识的扩展名回 null。
 * Markdown：.md / .markdown；PDF：.pdf；Word：.docx；LaTeX：.tex / .ltx / .latex；Lean：.lean。
 */
export function contentFormatFromFilename(filename: string): EntryContentFormat | null {
  const m = /\.([A-Za-z0-9]+)$/.exec(filename.trim());
  if (!m) return null;
  switch (m[1].toLowerCase()) {
    case 'md':
    case 'markdown':
      return 'markdown';
    case 'pdf':
      return 'pdf';
    case 'docx':
      return 'docx';
    case 'tex':
    case 'ltx':
    case 'latex':
      return 'latex';
    case 'lean':
      return 'lean';
    default:
      return null;
  }
}

/** 附件的仓库路径：`.opp/assets/<sha256 前 16 位>/<净化过的文件名>`。 */
export function contentAssetPath(sha256: string, filename: string): string {
  const base = filename.replace(/^.*[\\/]/, '');
  const m = /\.([A-Za-z0-9]+)$/.exec(base);
  const ext = m ? '.' + m[1].toLowerCase().slice(0, 8) : '';
  let stem = (m ? base.slice(0, base.length - m[0].length) : base).replace(/[^A-Za-z0-9._-]/g, '_').replace(/^[._-]+/, '').replace(/[._-]+$/, '');
  if (!stem) stem = 'file';
  if (stem.length + ext.length > 80) stem = stem.slice(0, 80 - ext.length).replace(/[._-]+$/, '') || 'file';
  return `.opp/assets/${sha256.slice(0, 16)}/${stem}${ext}`;
}

/** 附件的内容类型（取回接口的 Content-Type）。 */
export function contentMediaType(format: EntryContentFormat): string {
  switch (format) {
    case 'pdf':
      return 'application/pdf';
    case 'docx':
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    case 'markdown':
      return 'text/markdown; charset=utf-8';
    case 'latex':
      return 'text/x-latex; charset=utf-8';
    case 'lean':
      return 'text/plain; charset=utf-8';
  }
}

/** 判断仓库路径是不是附件（`.opp/assets/...`）；JSON 协议文件走签名校验，附件不走。 */
export function isAssetPath(path: string): boolean {
  return ASSET_PATH_RE.test(path);
}

/** 校验一份正文描述（代码写进 errors 列表）。传了 entryId 时还要求 path 落在该条目自己的目录下。 */
export function contentProblems(c: EntryContent, entryId?: string): string[] {
  const out: string[] = [];
  if (!c || typeof c !== 'object') return ['FIELD_TYPE'];
  if (!ENTRY_CONTENT_FORMATS.includes(c.format)) return ['FIELD_TYPE'];
  if (c.name !== undefined && (typeof c.name !== 'string' || c.name.length > 200)) out.push('name');
  if (isTextContentFormat(c.format)) {
    const modes = (c.text !== undefined ? 1 : 0) + (c.path !== undefined ? 1 : 0);
    if (modes !== 1) return [...out, 'source'];
    if (c.text !== undefined) {
      if (typeof c.text !== 'string' || c.text.length === 0 || c.text.length > CONTENT_TEXT_MAX_CHARS) out.push('text');
      if (c.sha256 !== undefined || c.size !== undefined) out.push('source');
      return out;
    }
  } else if (c.text !== undefined) {
    // 二进制格式不能带内联文本
    return [...out, 'text'];
  }
  // path 模式（所有格式都是仓库里的真实文件）：新路径 papers/<entry_id>/<文件名>；旧路径 .opp/assets/... 仅作读取兼容
  const isPaper = typeof c.path === 'string' && isPaperContentPath(c.path);
  if (typeof c.path !== 'string' || (!isPaper && !ASSET_PATH_RE.test(c.path))) out.push('path');
  if (typeof c.sha256 !== 'string' || !SHA256_HEX_RE.test(c.sha256)) out.push('sha256');
  if (typeof c.size !== 'number' || !Number.isInteger(c.size) || c.size <= 0 || c.size > ASSET_MAX_BYTES) out.push('size');
  if (typeof c.path === 'string') {
    const legacy = ASSET_PATH_RE.exec(c.path);
    if (legacy && typeof c.sha256 === 'string' && legacy[1] !== c.sha256.slice(0, 16)) out.push('path');
    const paper = PAPER_CONTENT_PATH_RE.exec(c.path);
    if (paper && entryId !== undefined && paper[1] !== entryId) out.push('path');
  }
  return out;
}
