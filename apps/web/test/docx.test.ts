// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { parseDocx, parseDocumentXml } from '../src/lib/docx';

/** 最小 ZIP（单个 .docx 只需 word/document.xml）：deflate 压缩，不写 CRC（解析端不校验 CRC）。 */
function makeZip(files: { name: string; data: Buffer }[]): Uint8Array {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name);
    const comp = deflateRawSync(f.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(f.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    parts.push(local, name, comp);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(comp.length, 20);
    cd.writeUInt32LE(f.data.length, 24);
    cd.writeUInt16LE(name.length, 28);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, name);
    offset += 30 + name.length + comp.length;
  }
  const cdBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, cdBuf, eocd]));
}

const DOC_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Introduction</w:t></w:r></w:p>
    <w:p>
      <w:r><w:t xml:space="preserve">We prove </w:t></w:r>
      <w:r><w:rPr><w:b/></w:rPr><w:t>the main theorem</w:t></w:r>
      <w:r><w:t xml:space="preserve"> in </w:t></w:r>
      <w:r><w:rPr><w:i/></w:rPr><w:t>Lean</w:t></w:r>
      <w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:t>4</w:t></w:r>
    </w:p>
    <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>first item</w:t></w:r></w:p>
    <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>second item</w:t></w:r></w:p>
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:t>A1</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>B1</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
  </w:body>
</w:document>`;

describe('docx 解析', () => {
  it('段落 / 标题 / 粗体斜体上标 / 列表 / 表格', () => {
    const blocks = parseDocumentXml(DOC_XML);
    expect(blocks.length).toBe(5);
    // 标题
    expect(blocks[0]).toMatchObject({ type: 'p', heading: 1 });
    expect((blocks[0] as { runs: { text: string }[] }).runs[0].text).toBe('Introduction');
    // 混排 run
    const p = blocks[1] as { type: 'p'; runs: { text: string; bold?: boolean; italic?: boolean; sup?: boolean }[] };
    expect(p.runs.map((r) => r.text).join('')).toBe('We prove the main theorem in Lean4');
    expect(p.runs[1]).toMatchObject({ text: 'the main theorem', bold: true });
    expect(p.runs[3]).toMatchObject({ text: 'Lean', italic: true });
    expect(p.runs[4]).toMatchObject({ text: '4', sup: true });
    // 列表
    expect(blocks[2]).toMatchObject({ type: 'p', list: 'ul' });
    expect(blocks[3]).toMatchObject({ type: 'p', list: 'ul' });
    // 表格
    const tbl = blocks[4] as { type: 'table'; rows: { runs: { text: string }[] }[][][] };
    expect(tbl.type).toBe('table');
    expect(tbl.rows[0][0][0].runs[0].text).toBe('A1');
    expect(tbl.rows[0][1][0].runs[0].text).toBe('B1');
  });

  it('从 .docx 压缩包解出 word/document.xml 并解析（含 DecompressionStream）', async () => {
    const zip = makeZip([{ name: 'word/document.xml', data: Buffer.from(DOC_XML, 'utf8') }]);
    const blocks = await parseDocx(zip);
    expect(blocks.length).toBe(5);
    expect((blocks[0] as { heading?: number }).heading).toBe(1);
  });

  it('不是 zip / 缺 document.xml 时报错', async () => {
    await expect(parseDocx(new Uint8Array([1, 2, 3]))).rejects.toThrow();
    const zip = makeZip([{ name: 'other.txt', data: Buffer.from('x') }]);
    await expect(parseDocx(zip)).rejects.toThrow(/document\.xml/);
  });
});
