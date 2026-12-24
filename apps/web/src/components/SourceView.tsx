import type { ReactNode } from 'react';

/**
 * 源码正文查看（LaTeX 原文 / Lean 源码）：
 * 带行号的等宽代码视图，加一层很轻的关键词着色。只产出 React 元素，不放 HTML 字符串。
 */

const LEAN_KEYWORDS = new Set([
  'theorem', 'lemma', 'def', 'definition', 'example', 'instance', 'structure', 'inductive', 'class', 'abbrev', 'opaque', 'axiom',
  'namespace', 'section', 'end', 'open', 'import', 'variable', 'universe', 'universes', 'mutual', 'where', 'deriving', 'extends',
  'by', 'fun', 'let', 'in', 'match', 'with', 'if', 'then', 'else', 'do', 'have', 'show', 'from', 'calc', 'at', 'sorry', 'admit',
  'private', 'protected', 'noncomputable', 'partial', 'unsafe', 'macro', 'syntax', 'elab', 'notation', 'infix', 'prefix', 'postfix',
  'true', 'false', 'Type', 'Prop', 'Sort', 'sorry',
]);

const LEAN_RE = /(--.*$)|("(?:[^"\\]|\\.)*")|(\b\d+(?:\.\d+)?\b)|([A-Za-z_][A-Za-z0-9_']*)|(:=|=>|->|<-|<->|[→←↔∀∃λ⟨⟩≤≥≠∧∨¬])/g;
const LATEX_RE = /(%.*$)|(\\[A-Za-z@]+\*?)|(\$[^$]*\$)|([{}])|(\b\d+(?:\.\d+)?\b)/g;

function tokenize(line: string, re: RegExp, classify: (m: RegExpExecArray) => { cls?: string; text: string }): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    if (m.index > last) out.push(line.slice(last, m.index));
    const t = classify(m);
    out.push(
      t.cls ? (
        <span key={i++} className={t.cls}>
          {t.text}
        </span>
      ) : (
        t.text
      ),
    );
    last = m.index + m[0].length;
  }
  if (last < line.length) out.push(line.slice(last));
  return out;
}

function leanTokens(line: string): ReactNode[] {
  return tokenize(line, LEAN_RE, (m) => {
    if (m[1]) return { cls: 'tok-comment', text: m[1] };
    if (m[2]) return { cls: 'tok-str', text: m[2] };
    if (m[3]) return { cls: 'tok-num', text: m[3] };
    if (m[4]) return LEAN_KEYWORDS.has(m[4]) ? { cls: 'tok-kw', text: m[4] } : { text: m[4] };
    return { cls: 'tok-op', text: m[5] };
  });
}

function latexTokens(line: string): ReactNode[] {
  return tokenize(line, LATEX_RE, (m) => {
    if (m[1]) return { cls: 'tok-comment', text: m[1] };
    if (m[2]) return { cls: 'tok-cmd', text: m[2] };
    if (m[3]) return { cls: 'tok-math', text: m[3] };
    if (m[4]) return { cls: 'tok-brace', text: m[4] };
    return { cls: 'tok-num', text: m[5] };
  });
}

export function SourceView({ lang, source }: { lang: 'latex' | 'lean'; source: string }) {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  return (
    <div className="source-view" data-lang={lang}>
      {lines.map((line, i) => (
        <div className="sv-line" key={i}>
          <span className="sv-ln" aria-hidden="true">
            {i + 1}
          </span>
          <span className="sv-code">{lang === 'lean' ? leanTokens(line) : latexTokens(line)}</span>
        </div>
      ))}
    </div>
  );
}
