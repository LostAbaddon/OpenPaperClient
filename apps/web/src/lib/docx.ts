/**
 * 极简 .docx 解析（只读文本）。
 * .docx 是 ZIP：解出 word/document.xml，读 <w:body> 里的段落、标题、列表、表格与粗体 / 斜体 / 上下标。
 * 输出纯结构（不是 HTML 字符串），由 React 渲染，不做样式还原、不显示图片。
 * 解压用浏览器内置的 DecompressionStream('deflate-raw')（Chrome 80+ / Safari 16.4+ / Firefox 113+ / Node 18+）。
 */

export interface DocxRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  sup?: boolean;
  sub?: boolean;
  code?: boolean;
}

export interface DocxParagraph {
  type: 'p';
  runs: DocxRun[];
  /** 标题级别 1–6 */
  heading?: number;
  /** 列表项 */
  list?: 'ul' | 'ol';
}

export interface DocxTable {
  type: 'table';
  rows: DocxParagraph[][][];
}

export type DocxBlock = DocxParagraph | DocxTable;

function readU16(b: Uint8Array, i: number): number {
  return b[i] | (b[i + 1] << 8);
}
function readU32(b: Uint8Array, i: number): number {
  return (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const buf = new Uint8Array(data.byteLength);
  buf.set(data);
  void writer.write(buf);
  void writer.close();
  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.length;
    }
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** 解 ZIP：按中央目录读各条目，压缩方法 0（存储）或 8（deflate）。 */
export async function unzip(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  // 找 EOCD（0x06054b50）：从末尾往前，最多 65557 字节
  let eocd = -1;
  const stop = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= stop; i--) {
    if (readU32(bytes, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('docx: not a zip');
  const count = readU16(bytes, eocd + 10);
  let at = readU32(bytes, eocd + 16);
  for (let n = 0; n < count; n++) {
    if (readU32(bytes, at) !== 0x02014b50) break;
    const method = readU16(bytes, at + 10);
    const compSize = readU32(bytes, at + 20);
    const nameLen = readU16(bytes, at + 28);
    const extraLen = readU16(bytes, at + 30);
    const commentLen = readU16(bytes, at + 32);
    const localAt = readU32(bytes, at + 42);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLen));
    at += 46 + nameLen + extraLen + commentLen;
    // 局部头：文件名与 extra 长度可能和中央目录不同，要按局部头读
    if (readU32(bytes, localAt) !== 0x04034b50) continue;
    const lNameLen = readU16(bytes, localAt + 26);
    const lExtraLen = readU16(bytes, localAt + 28);
    const dataAt = localAt + 30 + lNameLen + lExtraLen;
    const raw = bytes.subarray(dataAt, dataAt + compSize);
    try {
      if (method === 0) out.set(name, raw.slice());
      else if (method === 8) out.set(name, await inflateRaw(raw));
    } catch {
      /* 个别条目解不开就跳过 */
    }
  }
  return out;
}

function wVal(el: Element | null): string | null {
  if (!el) return null;
  return el.getAttribute('w:val') ?? el.getAttribute('val');
}

function wChild(el: Element | null, localName: string): Element | null {
  if (!el) return null;
  for (const c of Array.from(el.children)) if (c.localName === localName) return c;
  return null;
}

function onOff(el: Element | null): boolean {
  if (!el) return false;
  const v = wVal(el);
  return v !== '0' && v !== 'false' && v !== 'off';
}

function readRun(r: Element): DocxRun | null {
  let text = '';
  for (const c of Array.from(r.children)) {
    if (c.localName === 't') text += c.textContent ?? '';
    else if (c.localName === 'tab') text += '\t';
    else if (c.localName === 'br' || c.localName === 'cr') text += '\n';
    else if (c.localName === 'noBreakHyphen') text += '-';
  }
  if (!text) return null;
  const rPr = wChild(r, 'rPr');
  const run: DocxRun = { text };
  if (onOff(wChild(rPr, 'b'))) run.bold = true;
  if (onOff(wChild(rPr, 'i'))) run.italic = true;
  const u = wChild(rPr, 'u');
  if (u && wVal(u) !== 'none') run.underline = true;
  const va = wVal(wChild(rPr, 'vertAlign'));
  if (va === 'superscript') run.sup = true;
  else if (va === 'subscript') run.sub = true;
  const rStyle = wVal(wChild(rPr, 'rStyle'));
  if (rStyle && /code/i.test(rStyle)) run.code = true;
  return run;
}

function runsOf(p: Element): DocxRun[] {
  const runs: DocxRun[] = [];
  const visit = (el: Element) => {
    for (const ch of Array.from(el.children)) {
      const ln = ch.localName;
      if (ln === 'pPr' || ln === 'rPr') continue;
      if (ln === 'r') {
        const r = readRun(ch);
        if (r) runs.push(r);
        continue;
      }
      if (ln === 'tbl') continue; // 段落里不会嵌表，保险跳过
      visit(ch); // hyperlink / ins / sdt / smartTag 里包着的 run
    }
  };
  visit(p);
  return runs;
}

function headingLevel(p: Element, pStyle: string | null): number | undefined {
  const m = pStyle ? /^(?:Heading|heading|标题)\s*([1-6])$/.exec(pStyle) : null;
  if (m) return Number(m[1]);
  if (pStyle && /^Title$/i.test(pStyle)) return 1;
  const outline = wVal(wChild(wChild(p, 'pPr'), 'outlineLvl'));
  if (outline && /^\d+$/.test(outline)) {
    const lv = Number(outline) + 1;
    if (lv >= 1 && lv <= 6) return lv;
  }
  return undefined;
}

function readParagraph(p: Element): DocxParagraph {
  const pPr = wChild(p, 'pPr');
  const pStyle = wVal(wChild(pPr, 'pStyle'));
  const para: DocxParagraph = { type: 'p', runs: runsOf(p) };
  const h = headingLevel(p, pStyle);
  if (h) para.heading = h;
  const numPr = wChild(pPr, 'numPr');
  if (numPr) {
    const numId = wVal(wChild(numPr, 'numId'));
    if (numId !== '0') para.list = pStyle && /number/i.test(pStyle) ? 'ol' : 'ul';
  }
  return para;
}

function readCell(tc: Element): DocxParagraph[][] {
  // 单元格里可以有多段（这里按段落列表返回）；嵌套表格忽略
  const out: DocxParagraph[][] = [];
  const paras: DocxParagraph[] = [];
  for (const c of Array.from(tc.children)) {
    if (c.localName === 'p') paras.push(readParagraph(c));
  }
  out.push(paras);
  return out;
}

function readTable(tbl: Element): DocxTable {
  const rows: DocxParagraph[][][] = [];
  for (const tr of Array.from(tbl.children)) {
    if (tr.localName !== 'tr') continue;
    const cells: DocxParagraph[][] = [];
    for (const tc of Array.from(tr.children)) {
      if (tc.localName !== 'tc') continue;
      cells.push(...readCell(tc));
    }
    rows.push(cells);
  }
  return { type: 'table', rows };
}

/** 解析 word/document.xml（DOMParser 的 XML 文档）。 */
export function parseDocumentXml(xml: string): DocxBlock[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('docx: bad xml');
  const root = doc.documentElement;
  const body = root.localName === 'body' ? root : wChild(root, 'body') ?? root;
  const blocks: DocxBlock[] = [];
  for (const el of Array.from(body.children)) {
    if (el.localName === 'p') {
      const para = readParagraph(el);
      if (para.runs.length || para.heading || para.list) blocks.push(para);
    } else if (el.localName === 'tbl') {
      blocks.push(readTable(el));
    }
  }
  return blocks;
}

/** 读整个 .docx 字节得到文本结构。 */
export async function parseDocx(bytes: Uint8Array): Promise<DocxBlock[]> {
  const zip = await unzip(bytes);
  const doc = zip.get('word/document.xml');
  if (!doc) throw new Error('docx: word/document.xml not found');
  return parseDocumentXml(new TextDecoder().decode(doc));
}
