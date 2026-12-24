import { describe, expect, it } from 'vitest';
import {
  contentAssetPath,
  contentFormatFromFilename,
  isPaperContentPath,
  paperContentPath,
  validateEntry,
  validatePapersFile,
  type EntryContent,
} from '../src/index';
import { makeEntry } from './helpers';

const SHA = 'a'.repeat(64);

function codes(contents: EntryContent[]): string[] {
  return validateEntry(makeEntry({ contents })).map((e) => e.code);
}

describe('正文格式识别', () => {
  it('扩展名 → 格式：Markdown / PDF / Word / LaTeX / Lean', () => {
    expect(contentFormatFromFilename('paper.md')).toBe('markdown');
    expect(contentFormatFromFilename('PAPER.MARKDOWN')).toBe('markdown');
    expect(contentFormatFromFilename('paper.pdf')).toBe('pdf');
    expect(contentFormatFromFilename('paper.docx')).toBe('docx');
    expect(contentFormatFromFilename('main.tex')).toBe('latex');
    expect(contentFormatFromFilename('main.ltx')).toBe('latex');
    expect(contentFormatFromFilename('Main.lean')).toBe('lean');
    expect(contentFormatFromFilename('paper.doc')).toBeNull();
    expect(contentFormatFromFilename('paper.tex.bak')).toBeNull();
    expect(contentFormatFromFilename('noext')).toBeNull();
  });

  it('附件路径：.opp/assets/<sha 前 16 位>/<净化文件名>', () => {
    expect(contentAssetPath(SHA, '论文 终稿.pdf')).toBe(`.opp/assets/${SHA.slice(0, 16)}/file.pdf`);
    // 净化后只剩 ASCII 字符、不允许路径分隔
    expect(contentAssetPath(SHA, '../../etc/passwd')).toBe(`.opp/assets/${SHA.slice(0, 16)}/passwd`);
    expect(contentAssetPath(SHA, 'a b.lean')).toBe(`.opp/assets/${SHA.slice(0, 16)}/a_b.lean`);
    expect(contentAssetPath(SHA, 'paper.pdf')).toBe(`.opp/assets/${SHA.slice(0, 16)}/paper.pdf`);
  });

  it('正文文件路径：papers/<entry_id>/<原文件名>（保留原文件名，重名加序号）', () => {
    const id = 'e_01JGF0K2V7AAAAAAAAAAAAAAAA';
    expect(paperContentPath(id, 'paper.md')).toBe(`papers/${id}/paper.md`);
    expect(paperContentPath(id, '论文 终稿.pdf')).toBe(`papers/${id}/论文_终稿.pdf`);
    expect(paperContentPath(id, '../../etc/passwd')).toBe(`papers/${id}/passwd`);
    expect(paperContentPath(id, 'main.tex', 2)).toBe(`papers/${id}/main-2.tex`);
    expect(isPaperContentPath(`papers/${id}/paper.md`)).toBe(true);
    expect(isPaperContentPath('papers/e_x/../evil.md')).toBe(false);
    expect(isPaperContentPath('papers/e_x/.hidden.md')).toBe(false);
    expect(isPaperContentPath(`.opp/assets/${SHA.slice(0, 16)}/paper.pdf`)).toBe(false);
  });
});

describe('正文 contents 校验', () => {
  it('内联文本：markdown / latex / lean 合法', () => {
    expect(codes([{ format: 'markdown', text: '# Hi', name: 'a.md' }])).toEqual([]);
    expect(codes([{ format: 'latex', text: '\\section{A}' }])).toEqual([]);
    expect(codes([{ format: 'lean', text: 'theorem t : True := trivial' }])).toEqual([]);
  });

  it('附件：pdf / docx 必须带 path + sha256 + size，且 path 前缀与 sha 前 16 位一致', () => {
    const pdf: EntryContent = { format: 'pdf', path: `.opp/assets/${SHA.slice(0, 16)}/paper.pdf`, sha256: SHA, size: 1024, name: 'paper.pdf' };
    expect(codes([pdf])).toEqual([]);
    expect(codes([{ ...pdf, sha256: undefined }])).toContain('CONTENT_SHA256');
    expect(codes([{ ...pdf, size: 0 }])).toContain('CONTENT_SIZE');
    expect(codes([{ ...pdf, path: `.opp/assets/${'b'.repeat(16)}/paper.pdf` }])).toContain('CONTENT_PATH');
    expect(codes([{ ...pdf, path: '../escape.pdf' }])).toContain('CONTENT_PATH');
  });

  it('PDF / Word 不接受内联文本；Markdown / LaTeX / Lean 必须是 text 或 path 二选一', () => {
    expect(codes([{ format: 'pdf', text: 'x' }])).toContain('CONTENT_TEXT');
    expect(codes([{ format: 'docx', text: 'x' }])).toContain('CONTENT_TEXT');
    expect(codes([{ format: 'markdown' }])).toContain('CONTENT_SOURCE');
    expect(codes([{ format: 'markdown', text: '', name: 'empty.md' }])).toContain('CONTENT_TEXT');
    expect(codes([{ format: 'latex', text: 'x', path: `.opp/assets/${SHA.slice(0, 16)}/a.tex`, sha256: SHA, size: 1 }])).toContain('CONTENT_SOURCE');
    // 文本类过大的也可以放附件
    expect(codes([{ format: 'latex', path: `.opp/assets/${SHA.slice(0, 16)}/main.tex`, sha256: SHA, size: 1024 }])).toEqual([]);
  });

  it('正文文件：五种格式都用 papers/<entry_id>/<文件名> + sha256 + size；不在自己条目目录下被拒', () => {
    const id = 'e_01JGF0K2V7AAAAAAAAAAAAAAAA';
    const p = (name: string, format: EntryContent['format']): EntryContent => ({ format, path: `papers/${id}/${name}`, sha256: SHA, size: 10, name });
    expect(codes([p('paper.md', 'markdown'), p('main.tex', 'latex'), p('Main.lean', 'lean'), p('paper.pdf', 'pdf'), p('paper.docx', 'docx')])).toEqual([]);
    expect(validateEntry(makeEntry({ contents: [{ format: 'markdown', path: 'papers/e_other/paper.md', sha256: SHA, size: 10 }] })).map((e) => e.code)).toContain('CONTENT_PATH');
    expect(codes([{ format: 'markdown', path: `papers/${id}/../x.md`, sha256: SHA, size: 10 }])).toContain('CONTENT_PATH');
    expect(codes([{ format: 'markdown', path: `papers/${id}/paper.md`, size: 10 }])).toContain('CONTENT_SHA256');
  });

  it('未知格式、超过份数上限被拒', () => {
    expect(codes([{ format: 'html' as never, text: 'x' }])).toContain('FIELD_TYPE');
    expect(codes(Array.from({ length: 11 }, () => ({ format: 'markdown' as const, text: 'x' })))).toContain('CONTENT_MAX');
  });

  it('老字段 body 不再被接受为正文（只有 contents 算）', () => {
    const e = makeEntry({ body: '# hi' } as never);
    // body 成了未知字段，不进校验也不报错；但正文应通过 contents 提供
    expect(validateEntry(e)).toEqual([]);
    const file = validatePapersFile({ schema: 'opp.papers/1.0.0', id: 'k_1234567890abcdef', issued_at: '2026-01-01T00:00:00Z', entries: [makeEntry({ contents: [{ format: 'markdown', text: '# hi' }] })] });
    expect(file.ok).toBe(true);
    expect(file.validEntries[0].contents?.[0].format).toBe('markdown');
  });
});
