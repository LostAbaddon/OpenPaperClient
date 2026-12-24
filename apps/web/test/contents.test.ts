import { describe, expect, it } from 'vitest';
import { isPaperContentPath, sha256Hex } from '@opp/core';
import { packContents, type PickedContent } from '../src/lib/contents';

const ENTRY_ID = 'e_01JGF0K2V7AAAAAAAAAAAAAAAA';

describe('packContents：正文一律是仓库里的真实文件', () => {
  it('五种格式都产出 papers/<entry_id>/<文件名> + path/size/sha256，文本不再内联', () => {
    const md = '# 论文\n\n正文。\n';
    const mdBytes = new TextEncoder().encode(md);
    const pdfBytes = new Uint8Array([1, 2, 3, 4]);
    const picked: PickedContent[] = [
      { key: 'c1', format: 'markdown', name: '论文.md', text: md },
      { key: 'c2', format: 'pdf', name: '论文.pdf', bytes: pdfBytes, sha256: sha256Hex(pdfBytes) },
      { key: 'c3', format: 'markdown', name: '论文.md', text: md },
    ];
    const packed = packContents(picked, ENTRY_ID);
    expect(packed.contents.map((c) => c.path)).toEqual([`papers/${ENTRY_ID}/论文.md`, `papers/${ENTRY_ID}/论文.pdf`, `papers/${ENTRY_ID}/论文-2.md`]);
    expect(packed.contents.every((c) => c.text === undefined)).toBe(true);
    expect(packed.contents.every((c) => isPaperContentPath(c.path!))).toBe(true);
    expect(packed.contents[0].size).toBe(mdBytes.length);
    expect(packed.contents[0].sha256).toBe(sha256Hex(mdBytes));
    expect(packed.contents[1].sha256).toBe(sha256Hex(pdfBytes));
    // 文件：文本走 UTF-8 明文，二进制走 base64，路径与 contents 一致
    expect(packed.files[0]).toEqual({ path: `papers/${ENTRY_ID}/论文.md`, content: md });
    expect(packed.files[1].encoding).toBe('base64');
    expect(packed.files.map((f) => f.path)).toEqual(packed.contents.map((c) => c.path));
  });
});
