/**
 * 渲染前对 MarkUp 产出的 HTML 做白名单清理。
 *
 * MarkUp 会把原文里的 HTML 标签原样透传（实测 `<script>`、`<img onerror=…>`、`javascript:` 链接都能过），
 * 论文正文又来自任意发布者（GitHub 仓库里的 papers.json），所以 innerHTML 之前必须过一遍白名单：
 * 危险标签连内容一起丢掉，其余不认识的标签去壳留字，属性只留白名单里的，URL 只认 http / https / mailto。
 */

const DROP_WITH_CONTENT = new Set([
  'script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet',
  'form', 'input', 'button', 'textarea', 'select', 'option', 'optgroup',
  'link', 'meta', 'base', 'title', 'head', 'template', 'noscript',
  'svg', 'math', 'canvas', 'audio', 'video', 'source', 'track', 'dialog', 'slot', 'portal',
]);

const ALLOWED_TAGS = new Set([
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'br', 'hr', 'div', 'span',
  'strong', 'b', 'em', 'i', 'u', 's', 'del', 'ins', 'mark', 'small', 'sub', 'sup',
  'code', 'pre', 'kbd', 'samp', 'var', 'abbr', 'cite', 'q', 'wbr',
  'blockquote', 'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'colgroup', 'col',
  'figure', 'figcaption', 'img', 'details', 'summary', 'section', 'article', 'aside',
  'a', 'time',
]);

const GLOBAL_ATTRS = new Set(['class', 'title', 'lang', 'dir']);

const TAG_ATTRS: Record<string, Set<string>> = {
  a: new Set(['href', 'name', 'target', 'rel']),
  img: new Set(['src', 'alt', 'width', 'height']),
  td: new Set(['align', 'valign', 'colspan', 'rowspan', 'width', 'height']),
  th: new Set(['align', 'valign', 'colspan', 'rowspan', 'width', 'height', 'scope']),
  tr: new Set(['align', 'valign']),
  ol: new Set(['start', 'type', 'reversed']),
  ul: new Set(['type']),
  li: new Set(['value', 'data-state']),
  details: new Set(['open']),
  time: new Set(['datetime']),
  col: new Set(['span', 'width']),
  colgroup: new Set(['span']),
};

/** 只认绝对 http(s) / mailto / 页内锚点；`javascript:`、`data:`、协议相对的 `//evil` 一律拒 */
const SAFE_HREF = /^(https?:\/\/[^\s]+|mailto:[^\s]+|#[\w-]*)$/i;
const SAFE_SRC = /^https?:\/\/[^\s]+$/i;

function cleanClass(value: string): string {
  return value
    .split(/\s+/)
    .filter((c) => /^[A-Za-z0-9_-]+$/.test(c))
    .join(' ');
}

function sanitizeElement(el: Element, tag: string): void {
  const attrs = Array.from(el.attributes);
  for (const attr of attrs) {
    const name = attr.name.toLowerCase();
    const value = attr.value;
    let keep = GLOBAL_ATTRS.has(name) || (TAG_ATTRS[tag]?.has(name) ?? false);
    if (keep && (name === 'href' || name === 'src')) {
      const ok = name === 'href' ? SAFE_HREF : SAFE_SRC;
      if (!ok.test(value.trim())) keep = false;
    }
    if (keep && name === 'class') {
      const cleaned = cleanClass(value);
      if (cleaned) el.setAttribute('class', cleaned);
      else el.removeAttribute('class');
      continue;
    }
    if (!keep) el.removeAttribute(attr.name);
  }
  if (tag === 'a' && el.hasAttribute('href')) {
    el.setAttribute('target', '_blank');
    el.setAttribute('rel', 'noopener noreferrer nofollow');
  }
}

function sanitizeNode(parent: Node): void {
  for (const node of Array.from(parent.childNodes)) {
    if (node.nodeType === 3) continue; // 文本
    if (node.nodeType !== 1) {
      node.remove();
      continue;
    }
    const el = node as Element;
    const tag = el.tagName.toLowerCase();
    if (DROP_WITH_CONTENT.has(tag)) {
      el.remove();
      continue;
    }
    if (!ALLOWED_TAGS.has(tag)) {
      // 不认识的标签：先去壳留字，再继续清理它的子节点
      sanitizeNode(el);
      el.replaceWith(...Array.from(el.childNodes));
      continue;
    }
    sanitizeElement(el, tag);
    sanitizeNode(el);
  }
}

export function sanitizeHtml(html: string): string {
  if (typeof DOMParser === 'undefined') return '';
  const doc = new DOMParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, 'text/html');
  sanitizeNode(doc.body);
  return doc.body.innerHTML;
}
