import React, { useMemo, useRef } from 'react';

interface PascalCodeEditorProps {
  value: string;
  onChange: (next: string) => void;
  breakpoints: Set<number>;
  stoppedAtLine: number | null;
  onToggleBreakpoint?: (line: number) => void;
}

interface HighlightToken {
  text: string;
  className: string;
}

const KEYWORDS_RE =
  /\b(program|architecture|const|type|var|shared|procedure|function|begin|end|if|then|else|case|of|while|do|repeat|until|for|to|downto|forall|grouping|fork|join|port|with|array|record|channel|spinlock|integer|real|boolean|char|nil|true|false)\b/i;

const BUILTINS_RE =
  /\b(abs|sqr|odd|chr|ord|succ|pred|round|trunc|sin|cos|exp|ln|sqrt|arctan|eof|eoln|read|readln|write|writeln|new|dispose|lock|unlock|duration|seqtime|clock)\b/i;

const TOKEN_RE =
  /(\{[\s\S]*?\}|\(\*[\s\S]*?\*\)|\/\/[^\r\n]*|'(?:''|[^'])*'|%[A-Za-z][A-Za-z0-9]*|\b[0-9]+(?:\.[0-9]+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;

function highlightPascalLine(line: string): HighlightToken[] {
  if (line.length === 0) return [];
  const result: HighlightToken[] = [];
  let lastIndex = 0;
  TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TOKEN_RE.exec(line)) !== null) {
    if (match.index > lastIndex) {
      result.push({ text: line.slice(lastIndex, match.index), className: '' });
    }
    const token = match[0];
    let cls = '';
    if (token.startsWith('{') || token.startsWith('(*') || token.startsWith('//')) {
      cls = 'text-neutral-400 dark:text-neutral-500';
    } else if (token.startsWith("'")) {
      cls = 'text-emerald-600 dark:text-emerald-400';
    } else if (token.startsWith('%')) {
      cls = 'text-pink-600 dark:text-pink-400 font-medium';
    } else if (/^[0-9]/.test(token)) {
      cls = 'text-orange-600 dark:text-orange-400';
    } else if (KEYWORDS_RE.test(token)) {
      cls = 'text-purple-600 dark:text-purple-400 font-medium';
    } else if (BUILTINS_RE.test(token)) {
      cls = 'text-blue-600 dark:text-blue-400';
    }
    result.push({ text: token, className: cls });
    lastIndex = match.index + token.length;
  }
  if (lastIndex < line.length) {
    result.push({ text: line.slice(lastIndex), className: '' });
  }
  return result;
}

function tokenizeSource(source: string): HighlightToken[][] {
  // Handle multiline { ... } and (* ... *) comments across lines accurately
  const lines = source.split('\n');
  const out: HighlightToken[][] = [];
  let inBraceDepth = 0;
  let inParenComment = false;

  for (const line of lines) {
    if (inBraceDepth === 0 && !inParenComment && !line.includes('{') && !line.includes('(*')) {
      out.push(highlightPascalLine(line));
      continue;
    }

    const tokens: HighlightToken[] = [];
    let i = 0;
    let buf = '';

    const flushCode = () => {
      if (buf.length > 0) {
        tokens.push(...highlightPascalLine(buf));
        buf = '';
      }
    };

    while (i < line.length) {
      if (inBraceDepth > 0) {
        const start = i;
        while (i < line.length && inBraceDepth > 0) {
          if (line[i] === '{') inBraceDepth += 1;
          else if (line[i] === '}') inBraceDepth -= 1;
          i += 1;
        }
        tokens.push({
          text: line.slice(start, i),
          className: 'text-neutral-400 dark:text-neutral-500',
        });
        continue;
      }
      if (inParenComment) {
        const endIdx = line.indexOf('*)', i);
        if (endIdx === -1) {
          tokens.push({
            text: line.slice(i),
            className: 'text-neutral-400 dark:text-neutral-500',
          });
          i = line.length;
        } else {
          tokens.push({
            text: line.slice(i, endIdx + 2),
            className: 'text-neutral-400 dark:text-neutral-500',
          });
          inParenComment = false;
          i = endIdx + 2;
        }
        continue;
      }

      if (line[i] === "'") {
        // Skip string literal cleanly so braces inside strings don't start comments
        buf += line[i++];
        while (i < line.length) {
          buf += line[i];
          if (line[i] === "'") {
            i++;
            if (i < line.length && line[i] === "'") {
              buf += line[i++];
              continue;
            }
            break;
          }
          i++;
        }
        continue;
      }

      if (line[i] === '/' && line[i + 1] === '/') {
        flushCode();
        tokens.push({
          text: line.slice(i),
          className: 'text-neutral-400 dark:text-neutral-500',
        });
        i = line.length;
        continue;
      }

      if (line[i] === '{') {
        flushCode();
        inBraceDepth = 1;
        const start = i;
        i += 1;
        while (i < line.length && inBraceDepth > 0) {
          if (line[i] === '{') inBraceDepth += 1;
          else if (line[i] === '}') inBraceDepth -= 1;
          i += 1;
        }
        tokens.push({
          text: line.slice(start, i),
          className: 'text-neutral-400 dark:text-neutral-500',
        });
        continue;
      }

      if (line[i] === '(' && line[i + 1] === '*') {
        flushCode();
        const endIdx = line.indexOf('*)', i + 2);
        if (endIdx === -1) {
          inParenComment = true;
          tokens.push({
            text: line.slice(i),
            className: 'text-neutral-400 dark:text-neutral-500',
          });
          i = line.length;
        } else {
          tokens.push({
            text: line.slice(i, endIdx + 2),
            className: 'text-neutral-400 dark:text-neutral-500',
          });
          i = endIdx + 2;
        }
        continue;
      }

      buf += line[i++];
    }
    flushCode();
    out.push(tokens);
  }
  return out;
}

export const PascalCodeEditor: React.FC<PascalCodeEditorProps> = ({
  value,
  onChange,
  breakpoints,
  stoppedAtLine,
  onToggleBreakpoint,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const preRef = useRef<HTMLPreElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);

  const highlightedLines = useMemo(() => tokenizeSource(value), [value]);
  const lineCount = highlightedLines.length;
  const digits = Math.max(2, String(lineCount).length);
  const gutterWidth = digits * 8 + 26;

  const syncScroll = () => {
    const ta = textareaRef.current;
    if (!ta) return;
    if (preRef.current) {
      preRef.current.scrollTop = ta.scrollTop;
      preRef.current.scrollLeft = ta.scrollLeft;
    }
    if (gutterRef.current) {
      gutterRef.current.scrollTop = ta.scrollTop;
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const ta = e.currentTarget;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      const next = value.slice(0, start) + '  ' + value.slice(end);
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
    <div className="relative flex flex-1 min-h-0 bg-white dark:bg-neutral-950 overflow-hidden">
      {/* Line number gutter */}
      <div
        ref={gutterRef}
        style={{ width: gutterWidth }}
        className="shrink-0 overflow-hidden select-none border-r border-black/10 dark:border-white/10 bg-neutral-50/70 dark:bg-neutral-900/50 py-[9px] text-right font-mono text-[11px] leading-[20px] text-neutral-400 dark:text-neutral-500"
        aria-label="Line numbers"
      >
        {Array.from({ length: lineCount }, (_, idx) => {
          const lineNum = idx + 1;
          const hasBp = breakpoints.has(lineNum);
          const isStopped = stoppedAtLine === lineNum;
          return (
            <button
              key={lineNum}
              type="button"
              onClick={() => onToggleBreakpoint?.(lineNum)}
              aria-label={
                hasBp
                  ? `Remove breakpoint on line ${lineNum}`
                  : `Toggle breakpoint on line ${lineNum}`
              }
              title={
                onToggleBreakpoint
                  ? hasBp
                    ? `Remove breakpoint on line ${lineNum}`
                    : `Toggle breakpoint on line ${lineNum}`
                  : undefined
              }
              className={`w-full flex items-center justify-end gap-1.5 pr-2 pl-1.5 h-[20px] border-0 bg-transparent text-right ${
                onToggleBreakpoint ? 'cursor-pointer hover:bg-black/5 dark:hover:bg-white/5' : ''
              } ${isStopped ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 font-semibold' : ''}`}
            >
              {hasBp ? (
                <span className="inline-block w-2 h-2 rounded-full bg-[#F28F29] shrink-0" />
              ) : (
                <span className="inline-block w-2 h-2 shrink-0" />
              )}
              <span>{lineNum}</span>
            </button>
          );
        })}
      </div>

      {/* Editor surface with synchronized syntax-highlighted overlay */}
      <div className="relative flex-1 min-w-0 min-h-0 overflow-hidden">
        <pre
          ref={preRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 m-0 overflow-hidden whitespace-pre font-mono text-[13px] leading-[20px] px-[12px] py-[9px] text-neutral-900 dark:text-neutral-100"
        >
          {highlightedLines.map((tokens, idx) => {
            const lineNum = idx + 1;
            const isStopped = stoppedAtLine === lineNum;
            return (
              <div
                key={lineNum}
                className={`min-h-[20px] ${isStopped ? 'bg-amber-500/10 -mx-[12px] px-[12px]' : ''}`}
              >
                {tokens.length === 0 ? (
                  '\u200B'
                ) : (
                  tokens.map((tok, tIdx) =>
                    tok.className ? (
                      <span key={tIdx} className={tok.className}>
                        {tok.text}
                      </span>
                    ) : (
                      <React.Fragment key={tIdx}>{tok.text}</React.Fragment>
                    )
                  )
                )}
              </div>
            );
          })}
        </pre>

        <textarea
          ref={textareaRef}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onScroll={syncScroll}
          onKeyDown={handleKeyDown}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          wrap="off"
          aria-label="Pascal Source Editor"
          className="relative z-10 h-full w-full resize-none border-0 bg-transparent font-mono text-[13px] leading-[20px] px-[12px] py-[9px] text-transparent caret-[#2E6EFF] focus:outline-none selection:bg-[#2E6EFF]/20 select-text touch-pan-x touch-pan-y whitespace-pre overflow-auto"
        />
      </div>
    </div>
  );
};
