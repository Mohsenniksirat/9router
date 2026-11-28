import React, { useMemo, useRef } from 'react';

export type HighlightLanguage =
  | 'typescript'
  | 'javascript'
  | 'json'
  | 'python'
  | 'html'
  | 'css'
  | 'yaml'
  | 'shell'
  | 'sql'
  | 'markdown'
  | 'text';

export interface LanguageInfo {
  id: HighlightLanguage;
  label: string;
}

export type TokenType =
  | 'plain'
  | 'comment'
  | 'string'
  | 'keyword'
  | 'number'
  | 'property'
  | 'tag'
  | 'boolean';

export interface SyntaxToken {
  type: TokenType;
  value: string;
}

export function detectCodeLanguage(pathOrName: string): LanguageInfo {
  const lower = pathOrName.toLowerCase();
  const idx = lower.lastIndexOf('.');
  const ext = idx > 0 ? lower.slice(idx + 1) : '';

  switch (ext) {
    case 'ts':
    case 'tsx':
      return { id: 'typescript', label: ext === 'tsx' ? 'TSX' : 'TypeScript' };
    case 'js':
    case 'jsx':
    case 'mjs':
    case 'cjs':
      return { id: 'javascript', label: ext === 'jsx' ? 'JSX' : 'JavaScript' };
    case 'json':
      return { id: 'json', label: 'JSON' };
    case 'py':
      return { id: 'python', label: 'Python' };
    case 'html':
    case 'htm':
    case 'xml':
    case 'svg':
      return { id: 'html', label: ext.toUpperCase() };
    case 'css':
    case 'scss':
      return { id: 'css', label: ext.toUpperCase() };
    case 'yml':
    case 'yaml':
    case 'toml':
      return { id: 'yaml', label: ext === 'toml' ? 'TOML' : 'YAML' };
    case 'sh':
    case 'bash':
    case 'zsh':
      return { id: 'shell', label: 'Shell' };
    case 'sql':
      return { id: 'sql', label: 'SQL' };
    case 'md':
    case 'mdx':
      return { id: 'markdown', label: 'Markdown' };
    default:
      return { id: 'text', label: 'Plain Text' };
  }
}

const JS_TS_KEYWORDS = new Set([
  'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'default',
  'delete', 'do', 'else', 'enum', 'export', 'extends', 'finally', 'for', 'from',
  'function', 'if', 'implements', 'import', 'in', 'instanceof', 'interface', 'let',
  'new', 'of', 'private', 'protected', 'public', 'readonly', 'return', 'static',
  'switch', 'this', 'throw', 'try', 'type', 'typeof', 'var', 'void', 'while', 'as',
]);

const PYTHON_KEYWORDS = new Set([
  'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del',
  'elif', 'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in',
  'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try', 'while',
  'with', 'yield',
]);

const SHELL_KEYWORDS = new Set([
  'if', 'then', 'else', 'elif', 'fi', 'for', 'do', 'done', 'while', 'case', 'esac',
  'in', 'function', 'export', 'local', 'return', 'exit', 'echo', 'set', 'unset',
]);

const SQL_KEYWORDS = new Set([
  'select', 'from', 'where', 'insert', 'into', 'values', 'update', 'set', 'delete',
  'create', 'table', 'alter', 'drop', 'join', 'left', 'right', 'inner', 'outer', 'on',
  'group', 'by', 'order', 'having', 'limit', 'offset', 'as', 'and', 'or', 'not', 'null',
  'primary', 'key', 'distinct', 'union', 'all', 'case', 'when', 'then', 'end',
]);

const BOOLEANS = new Set(['true', 'false', 'null', 'undefined', 'True', 'False', 'None']);

export function tokenizeCodeLine(line: string, lang: HighlightLanguage): SyntaxToken[] {
  if (!line) return [{ type: 'plain', value: '' }];

  if (lang === 'markdown') {
    if (/^\s*#{1,6}\s/.test(line)) {
      return [{ type: 'keyword', value: line }];
    }
    if (/^\s*(```|~~~)/.test(line)) {
      return [{ type: 'tag', value: line }];
    }
    if (/^\s*([-*+]|\d+\.)\s/.test(line)) {
      const m = line.match(/^(\s*(?:[-*+]|\d+\.)\s)(.*)$/);
      if (m) {
        return [
          { type: 'keyword', value: m[1] },
          { type: 'plain', value: m[2] },
        ];
      }
    }
    if (/^\s*>/.test(line)) {
      return [{ type: 'comment', value: line }];
    }
    return [{ type: 'plain', value: line }];
  }

  if (lang === 'yaml') {
    if (/^\s*#/.test(line)) return [{ type: 'comment', value: line }];
    const kv = line.match(/^(\s*-?\s*)([A-Za-z0-9_.-]+)(\s*:\s*)(.*)$/);
    if (kv) {
      const val = kv[4];
      const valType: TokenType =
        /^['"].*['"]$/.test(val)
          ? 'string'
          : /^(true|false|null|~)$/i.test(val)
            ? 'boolean'
            : /^-?\d+(\.\d+)?$/.test(val)
              ? 'number'
              : 'plain';
      return [
        { type: 'plain', value: kv[1] },
        { type: 'property', value: kv[2] },
        { type: 'plain', value: kv[3] },
        { type: valType, value: val },
      ];
    }
    return [{ type: 'plain', value: line }];
  }

  if (lang === 'html') {
    const tokens: SyntaxToken[] = [];
    const regex = /(<!--[\s\S]*?-->|<\/?[A-Za-z][A-Za-z0-9:-]*|\/?>|"[^"]*"|'[^']*'|[A-Za-z_:][A-Za-z0-9_.:-]*(?==))/g;
    let last = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(line)) !== null) {
      if (match.index > last) {
        tokens.push({ type: 'plain', value: line.slice(last, match.index) });
      }
      const val = match[0];
      let type: TokenType = 'plain';
      if (val.startsWith('<!--')) type = 'comment';
      else if (val.startsWith('<') || val === '>' || val === '/>') type = 'tag';
      else if (val.startsWith('"') || val.startsWith("'")) type = 'string';
      else type = 'property';
      tokens.push({ type, value: val });
      last = match.index + val.length;
    }
    if (last < line.length) {
      tokens.push({ type: 'plain', value: line.slice(last) });
    }
    return tokens;
  }

  if (lang === 'json') {
    const tokens: SyntaxToken[] = [];
    const regex = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
    let last = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(line)) !== null) {
      if (match.index > last) {
        tokens.push({ type: 'plain', value: line.slice(last, match.index) });
      }
      if (match[1]) {
        tokens.push({ type: match[2] ? 'property' : 'string', value: match[1] });
        if (match[2]) tokens.push({ type: 'plain', value: match[2] });
      } else if (match[3]) {
        tokens.push({ type: 'boolean', value: match[3] });
      } else {
        tokens.push({ type: 'number', value: match[0] });
      }
      last = match.index + match[0].length;
    }
    if (last < line.length) {
      tokens.push({ type: 'plain', value: line.slice(last) });
    }
    return tokens;
  }

  if (lang === 'css') {
    if (/^\s*\/\*/.test(line)) return [{ type: 'comment', value: line }];
    const tokens: SyntaxToken[] = [];
    const regex = /(\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|#[0-9a-fA-F]{3,8}\b|--?[a-zA-Z_][\w-]*(?=\s*:)|@[a-zA-Z-]+|\b\d+(?:\.\d+)?(?:px|rem|em|vh|vw|%|ms|s)?\b)/g;
    let last = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(line)) !== null) {
      if (match.index > last) {
        tokens.push({ type: 'plain', value: line.slice(last, match.index) });
      }
      const val = match[0];
      let type: TokenType = 'plain';
      if (val.startsWith('/*')) type = 'comment';
      else if (val.startsWith('"') || val.startsWith("'")) type = 'string';
      else if (val.startsWith('@')) type = 'keyword';
      else if (val.startsWith('#') || /^\d/.test(val)) type = 'number';
      else type = 'property';
      tokens.push({ type, value: val });
      last = match.index + val.length;
    }
    if (last < line.length) {
      tokens.push({ type: 'plain', value: line.slice(last) });
    }
    return tokens;
  }

  // Generic code languages: TS, JS, Python, Shell, SQL
  if (lang === 'text') {
    return [{ type: 'plain', value: line }];
  }

  const hashComments = lang === 'python' || lang === 'shell';
  const dashComments = lang === 'sql';
  const regex = hashComments
    ? /(#.*$|"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g
    : dashComments
      ? /(--.*$|'(?:''|[^'])*'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g
      : /(\/\/.*$|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][A-Za-z0-9_$]*\b)/g;

  const tokens: SyntaxToken[] = [];
  let last = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(line)) !== null) {
    if (match.index > last) {
      tokens.push({ type: 'plain', value: line.slice(last, match.index) });
    }
    const val = match[0];
    let type: TokenType = 'plain';

    if (
      (hashComments && val.startsWith('#')) ||
      (dashComments && val.startsWith('--')) ||
      (!hashComments && !dashComments && (val.startsWith('//') || val.startsWith('/*')))
    ) {
      type = 'comment';
    } else if (val.startsWith('"') || val.startsWith("'") || val.startsWith('`')) {
      type = 'string';
    } else if (/^\d/.test(val)) {
      type = 'number';
    } else if (BOOLEANS.has(val)) {
      type = 'boolean';
    } else if (
      (lang === 'typescript' || lang === 'javascript') &&
      JS_TS_KEYWORDS.has(val)
    ) {
      type = 'keyword';
    } else if (lang === 'python' && PYTHON_KEYWORDS.has(val)) {
      type = 'keyword';
    } else if (lang === 'shell' && SHELL_KEYWORDS.has(val)) {
      type = 'keyword';
    } else if (lang === 'sql' && SQL_KEYWORDS.has(val.toLowerCase())) {
      type = 'keyword';
    }

    tokens.push({ type, value: val });
    last = match.index + val.length;
  }

  if (last < line.length) {
    tokens.push({ type: 'plain', value: line.slice(last) });
  }

  return tokens;
}

export const TOKEN_CLASSES: Record<TokenType, string> = {
  plain: 'text-[var(--text-primary)]',
  comment: 'text-[var(--text-muted)] italic',
  string: 'text-emerald-700 dark:text-emerald-300',
  keyword: 'text-violet-700 dark:text-violet-300 font-semibold',
  number: 'text-amber-700 dark:text-amber-300',
  property: 'text-sky-700 dark:text-sky-300',
  tag: 'text-rose-700 dark:text-rose-300 font-medium',
  boolean: 'text-orange-700 dark:text-orange-300 font-medium',
};

interface CodeSyntaxHighlighterProps {
  code: string;
  filename: string;
  maxLines?: number;
}

export const CodeSyntaxHighlighter: React.FC<CodeSyntaxHighlighterProps> = ({
  code,
  filename,
  maxLines = 1500,
}) => {
  const { langInfo, highlightedLines, truncatedCount } = useMemo(() => {
    const info = detectCodeLanguage(filename);
    const allLines = code.split('\n');
    const visible = allLines.slice(0, maxLines);
    const tokenized = visible.map((line) => tokenizeCodeLine(line, info.id));
    return {
      langInfo: info,
      highlightedLines: tokenized,
      truncatedCount: Math.max(0, allLines.length - maxLines),
    };
  }, [code, filename, maxLines]);

  return (
    <div
      dir="ltr"
      data-language={langInfo.id}
      className="font-mono text-[12.5px] leading-6 select-text overflow-x-auto"
    >
      <table className="w-full border-collapse">
        <tbody>
          {highlightedLines.map((tokens, lineIdx) => (
            <tr key={lineIdx} className="hover:bg-[var(--bg-surface-tonal)]/50">
              <td className="w-11 pe-3 ps-2 text-end align-top select-none text-[11px] text-[var(--text-muted)] tabular-nums border-e border-[var(--border-hairline)]">
                {lineIdx + 1}
              </td>
              <td className="ps-3 pe-4 whitespace-pre break-normal">
                {tokens.length === 1 && tokens[0].value === '' ? (
                  '\u00A0'
                ) : (
                  tokens.map((tok, tokIdx) => (
                    <span key={tokIdx} className={TOKEN_CLASSES[tok.type]}>
                      {tok.value}
                    </span>
                  ))
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {truncatedCount > 0 && (
        <div className="px-4 py-2 text-xs text-[var(--text-muted)] border-t border-[var(--border-hairline)] bg-[var(--bg-surface-tonal)]/50">
          … {truncatedCount.toLocaleString()} more lines (open in editor to view full file)
        </div>
      )}
    </div>
  );
};

interface HighlightedCodeEditorProps {
  value: string;
  filename: string;
  onChange: (nextValue: string) => void;
  ariaLabel?: string;
}

/**
 * Editable monospace code editor with line numbers and live syntax highlighting.
 * Directly reuses `detectCodeLanguage`, `tokenizeCodeLine`, and `TOKEN_CLASSES`
 * from `CodeSyntaxHighlighter` with zero duplicated highlighter code.
 */
export const HighlightedCodeEditor: React.FC<HighlightedCodeEditorProps> = ({
  value,
  filename,
  onChange,
  ariaLabel,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const preRef = useRef<HTMLPreElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);

  const { langInfo, tokenizedLines } = useMemo(() => {
    const info = detectCodeLanguage(filename);
    const lines = value.split('\n');
    return {
      langInfo: info,
      tokenizedLines: lines.map((line) => tokenizeCodeLine(line, info.id)),
    };
  }, [value, filename]);

  const handleScroll = (e: React.UIEvent<HTMLTextAreaElement>) => {
    const { scrollTop, scrollLeft } = e.currentTarget;
    if (preRef.current) {
      preRef.current.scrollTop = scrollTop;
      preRef.current.scrollLeft = scrollLeft;
    }
    if (gutterRef.current) {
      gutterRef.current.scrollTop = scrollTop;
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const target = e.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const next = `${value.slice(0, start)}  ${value.slice(end)}`;
      onChange(next);
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.selectionStart = start + 2;
          textareaRef.current.selectionEnd = start + 2;
        }
      });
    }
  };

  return (
    <div
      dir="ltr"
      data-language={langInfo.id}
      className="flex-1 min-h-0 flex bg-[var(--bg-canvas)] overflow-hidden font-mono text-[13px] leading-6"
    >
      {/* Synchronized Line Numbers Gutter */}
      <div
        ref={gutterRef}
        aria-hidden="true"
        className="w-12 shrink-0 py-4 pe-2.5 ps-2 text-end select-none overflow-hidden border-e border-[var(--border-hairline)] bg-[var(--bg-surface)]/60 text-[11.5px] leading-6 text-[var(--text-muted)] tabular-nums"
      >
        {tokenizedLines.map((_, idx) => (
          <div key={idx} className="h-6">
            {idx + 1}
          </div>
        ))}
      </div>

      {/* Syntax-Highlighted Underlay + Native Editable Textarea Overlay */}
      <div className="relative flex-1 min-w-0 min-h-0 overflow-hidden">
        <pre
          ref={preRef}
          aria-hidden="true"
          className="absolute inset-0 m-0 p-4 overflow-hidden pointer-events-none font-mono text-[13px] leading-6 whitespace-pre break-normal"
        >
          {tokenizedLines.map((tokens, lineIdx) => (
            <div key={lineIdx} className="min-h-6">
              {tokens.length === 1 && tokens[0].value === '' ? (
                '\u00A0'
              ) : (
                tokens.map((tok, tokIdx) => (
                  <span key={tokIdx} className={TOKEN_CLASSES[tok.type]}>
                    {tok.value}
                  </span>
                ))
              )}
            </div>
          ))}
        </pre>

        <textarea
          ref={textareaRef}
          dir="ltr"
          aria-label={ariaLabel || filename}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onScroll={handleScroll}
          onKeyDown={handleKeyDown}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          wrap="off"
          className="relative z-10 w-full h-full m-0 p-4 bg-transparent text-transparent caret-[var(--text-primary)] selection:bg-[var(--accent)]/25 font-mono text-[13px] leading-6 whitespace-pre overflow-auto resize-none focus:outline-none"
        />
      </div>
    </div>
  );
};

