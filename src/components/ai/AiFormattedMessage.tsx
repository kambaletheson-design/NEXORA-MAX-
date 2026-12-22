import { Fragment, useState, type ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';

interface AiFormattedMessageProps {
  text: string;
  isUser?: boolean;
  isStreaming?: boolean;
}

const FINANCIAL_TOKEN_REGEX =
  /(\b(?:TZS|USD|EUR|GBP|KES|UGX|RWF|ZAR|NGN|GHS|XOF|XAF|INR|CNY|JPY|SAR|AED|CAD|AUD)\s?-?\d[\d,]*(?:\.\d{1,2})?|(?:\$|€|£|¥)\s?-?\d[\d,]*(?:\.\d{1,2})?|[+-]\d+(?:\.\d+)?%)/gi;

function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function renderFinancialText(input: string, keyPrefix: string): ReactNode[] {
  const tokens = input.split(FINANCIAL_TOKEN_REGEX);
  return tokens.map((tok, tIdx) => {
    if (!tok) return null;
    const isFinancial = FINANCIAL_TOKEN_REGEX.test(tok);
    FINANCIAL_TOKEN_REGEX.lastIndex = 0;

    if (isFinancial) {
      const isPositivePct = /^\+\d/.test(tok) && tok.endsWith('%');
      const isNegativePct = /^-\d/.test(tok) && tok.endsWith('%');
      const toneClass = isPositivePct
        ? 'text-emerald-700 dark:text-emerald-400'
        : isNegativePct
          ? 'text-rose-700 dark:text-rose-400'
          : 'text-[#101B35] dark:text-white';
      return (
        <span
          key={`${keyPrefix}-f${tIdx}`}
          className={`font-mono tabular-nums font-semibold whitespace-nowrap ${toneClass}`}
        >
          {tok}
        </span>
      );
    }

    return <Fragment key={`${keyPrefix}-t${tIdx}`}>{tok}</Fragment>;
  });
}

function renderInlineMarkdown(input: string, keyPrefix: string): ReactNode[] {
  // Tokenize inline code, links, bold, italic, and strikethrough safely (zero dangerouslySetInnerHTML)
  const pattern =
    /(`[^`\n]+`|\[[^\]\n]+\]\((https?:\/\/[^\s)]+)\)|\*\*[^*\n]+\*\*|~~[^~\n]+~~|\*[^*\n]+\*)/g;
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let tokenIdx = 0;

  while ((match = pattern.exec(input)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(
        ...renderFinancialText(
          input.slice(lastIndex, match.index),
          `${keyPrefix}-p${tokenIdx}`,
        ),
      );
    }
    const token = match[0];

    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={`${keyPrefix}-c${tokenIdx}`}
          className="px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[#0f5c52] dark:text-teal-300 font-mono text-[0.88em] break-words"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('[') && match[2]) {
      const labelEnd = token.indexOf('](');
      const label = labelEnd > 1 ? token.slice(1, labelEnd) : match[2];
      const url = match[2];
      if (isSafeHttpUrl(url)) {
        nodes.push(
          <a
            key={`${keyPrefix}-a${tokenIdx}`}
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#079B87] dark:text-teal-400 underline underline-offset-2 hover:opacity-80 break-words"
          >
            {label}
          </a>,
        );
      } else {
        nodes.push(<Fragment key={`${keyPrefix}-txt${tokenIdx}`}>{label}</Fragment>);
      }
    } else if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      nodes.push(
        <strong
          key={`${keyPrefix}-b${tokenIdx}`}
          className="font-semibold text-[#101B35] dark:text-white"
        >
          {renderFinancialText(token.slice(2, -2), `${keyPrefix}-bi${tokenIdx}`)}
        </strong>,
      );
    } else if (token.startsWith('~~') && token.endsWith('~~') && token.length > 4) {
      nodes.push(
        <del key={`${keyPrefix}-s${tokenIdx}`} className="opacity-70">
          {renderFinancialText(token.slice(2, -2), `${keyPrefix}-si${tokenIdx}`)}
        </del>,
      );
    } else if (token.startsWith('*') && token.endsWith('*') && token.length > 2) {
      nodes.push(
        <em key={`${keyPrefix}-i${tokenIdx}`} className="italic">
          {renderFinancialText(token.slice(1, -1), `${keyPrefix}-ii${tokenIdx}`)}
        </em>,
      );
    } else {
      nodes.push(<Fragment key={`${keyPrefix}-r${tokenIdx}`}>{token}</Fragment>);
    }

    lastIndex = pattern.lastIndex;
    tokenIdx += 1;
  }

  if (lastIndex < input.length) {
    nodes.push(...renderFinancialText(input.slice(lastIndex), `${keyPrefix}-end`));
  }

  return nodes;
}

type Block =
  | { type: 'heading'; level: number; text: string }
  | { type: 'bullets'; items: string[] }
  | { type: 'numbered'; items: Array<{ num: string; text: string }> }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'code'; language: string; code: string }
  | { type: 'blockquote'; lines: string[] }
  | { type: 'hr' }
  | { type: 'paragraph'; text: string };

function isTableSeparatorLine(line: string): boolean {
  const cleaned = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  if (!cleaned.includes('-')) return false;
  const cells = cleaned.split('|').map((c) => c.trim());
  return cells.length >= 2 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

function parseMessageBlocks(raw: string): Block[] {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fenceMatch = /^```([a-zA-Z0-9_-]*)$/.exec(trimmed);
    if (fenceMatch) {
      const lang = fenceMatch[1] || '';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^```$/.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1; // skip closing ```
      blocks.push({ type: 'code', language: lang, code: codeLines.join('\n') });
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    // Markdown table
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparatorLine(lines[i + 1])
    ) {
      const headers = splitTableRow(trimmed);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length) {
        const rowLine = lines[i].trim();
        if (!rowLine || !rowLine.includes('|')) break;
        const cells = splitTableRow(rowLine);
        if (cells.length === 0) break;
        // Pad row length to match headers
        while (cells.length < headers.length) cells.push('');
        rows.push(cells.slice(0, headers.length));
        i += 1;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    // Markdown heading
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length,
        text: headingMatch[2].trim(),
      });
      i += 1;
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(trimmed)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push({ type: 'blockquote', lines: quoteLines });
      continue;
    }

    // Bullet list
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i += 1;
      }
      blocks.push({ type: 'bullets', items });
      continue;
    }

    // Numbered recommendation / tutorial list
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: Array<{ num: string; text: string }> = [];
      while (i < lines.length) {
        const m = /^(\d+)[.)]\s+(.+)$/.exec(lines[i].trim());
        if (!m) break;
        items.push({ num: m[1], text: m[2] });
        i += 1;
      }
      blocks.push({ type: 'numbered', items });
      continue;
    }

    // Standalone bold line (e.g. "**Key Recommendations**")
    const boldHeadingMatch = /^\*\*([^*]{2,72})\*\*:?$/.exec(trimmed);
    if (boldHeadingMatch && i + 1 < lines.length) {
      blocks.push({ type: 'heading', level: 3, text: boldHeadingMatch[1].trim() });
      i += 1;
      continue;
    }

    // Short standalone section label ending in ":" followed by list/table
    if (
      trimmed.length <= 58 &&
      trimmed.endsWith(':') &&
      !/\d/.test(trimmed.slice(0, 2)) &&
      i + 1 < lines.length &&
      (/^[-*•]\s+/.test(lines[i + 1].trim()) ||
        /^\d+[.)]\s+/.test(lines[i + 1].trim()) ||
        lines[i + 1].includes('|'))
    ) {
      blocks.push({ type: 'heading', level: 3, text: trimmed.slice(0, -1).trim() });
      i += 1;
      continue;
    }

    // Regular paragraph — merge consecutive plain lines
    const paraLines: string[] = [trimmed];
    i += 1;
    while (i < lines.length) {
      const next = lines[i].trim();
      if (
        !next ||
        /^```/.test(next) ||
        /^#{1,4}\s+/.test(next) ||
        /^>\s?/.test(next) ||
        /^[-*•]\s+/.test(next) ||
        /^\d+[.)]\s+/.test(next) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(next) ||
        (next.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push(next);
      i += 1;
    }
    blocks.push({ type: 'paragraph', text: paraLines.join(' ') });
  }

  return blocks;
}

function CodeBlockCard({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      // ignore clipboard fallback failure
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden bg-slate-950 text-slate-100">
      <div className="flex items-center justify-between px-3 py-1.5 bg-slate-900 border-b border-slate-800 text-[11px] text-slate-400">
        <span className="font-mono">{language || 'text'}</span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded hover:bg-slate-800 text-slate-300 transition-colors"
        >
          {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="p-3 overflow-x-auto text-xs font-mono leading-relaxed whitespace-pre">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function isNumericCell(cell: string): boolean {
  const trimmed = cell.trim();
  return /^([+-]?[\d,]+(?:\.\d+)?%?|(?:TZS|USD|EUR|GBP|KES|UGX|RWF|ZAR|NGN|GHS|XOF|XAF|\$|€|£|¥)\s?-?[\d,]+(?:\.\d{1,2})?)$/i.test(
    trimmed,
  );
}

export function AiFormattedMessage({
  text,
  isUser = false,
  isStreaming = false,
}: AiFormattedMessageProps) {
  if (isUser) {
    return (
      <p className="text-[14px] sm:text-[15px] leading-[1.55] whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
        {text}
      </p>
    );
  }

  const blocks = parseMessageBlocks(text);
  if (blocks.length === 0) {
    return (
      <p className="text-[14px] sm:text-[15px] leading-[1.65] break-words [overflow-wrap:anywhere]">
        {text}
        {isStreaming && (
          <span
            aria-hidden="true"
            className="inline-block w-2 h-4 ms-1 align-middle rounded-xs bg-[#079B87] animate-pulse motion-reduce:animate-none"
          />
        )}
      </p>
    );
  }

  return (
    <div className="space-y-3 text-[14px] sm:text-[15px] leading-[1.68] text-slate-800 dark:text-slate-100 break-words [overflow-wrap:anywhere]">
      {blocks.map((block, idx) => {
        const isLast = idx === blocks.length - 1;
        const caret =
          isStreaming && isLast ? (
            <span
              aria-hidden="true"
              className="inline-block w-2 h-4 ms-1 align-middle rounded-xs bg-[#079B87] animate-pulse motion-reduce:animate-none"
            />
          ) : null;

        if (block.type === 'heading') {
          const sizeCls =
            block.level === 1
              ? 'text-base sm:text-lg'
              : block.level === 2
                ? 'text-[15px] sm:text-base'
                : 'text-[13px] sm:text-[14px]';
          return (
            <h4
              key={`h-${idx}`}
              className={`${sizeCls} font-display font-bold tracking-tight text-[#101B35] dark:text-white pt-1 first:pt-0 text-balance`}
            >
              {renderInlineMarkdown(block.text, `h-${idx}`)}
              {caret}
            </h4>
          );
        }

        if (block.type === 'hr') {
          return (
            <hr
              key={`hr-${idx}`}
              className="border-t border-slate-200 dark:border-slate-800 my-2"
            />
          );
        }

        if (block.type === 'code') {
          return <CodeBlockCard key={`code-${idx}`} language={block.language} code={block.code} />;
        }

        if (block.type === 'blockquote') {
          return (
            <blockquote
              key={`q-${idx}`}
              className="rounded-xl border border-slate-200/85 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-3.5 py-2.5 text-[13px] sm:text-[14px] text-slate-700 dark:text-slate-300 space-y-1"
            >
              {block.lines.map((line, lIdx) => (
                <p key={`q-${idx}-${lIdx}`}>
                  {renderInlineMarkdown(line, `q-${idx}-${lIdx}`)}
                </p>
              ))}
              {caret}
            </blockquote>
          );
        }

        if (block.type === 'table') {
          return (
            <div
              key={`tbl-${idx}`}
              className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800"
            >
              <table className="w-full border-collapse text-xs sm:text-[13px]">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200 dark:border-slate-800">
                    {block.headers.map((header, hIdx) => {
                      const alignEnd =
                        block.rows.length > 0 &&
                        block.rows.every((r) => !r[hIdx] || isNumericCell(r[hIdx]));
                      return (
                        <th
                          key={`th-${idx}-${hIdx}`}
                          className={`px-3 py-2 font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap ${
                            alignEnd ? 'text-end' : 'text-start'
                          }`}
                        >
                          {renderInlineMarkdown(header, `th-${idx}-${hIdx}`)}
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {block.rows.map((row, rIdx) => (
                    <tr
                      key={`tr-${idx}-${rIdx}`}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      {row.map((cell, cIdx) => {
                        const numeric = isNumericCell(cell);
                        return (
                          <td
                            key={`td-${idx}-${rIdx}-${cIdx}`}
                            className={`px-3 py-2 text-slate-800 dark:text-slate-200 ${
                              numeric ? 'text-end font-mono tabular-nums whitespace-nowrap' : 'text-start'
                            }`}
                          >
                            {renderInlineMarkdown(cell, `td-${idx}-${rIdx}-${cIdx}`)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }

        if (block.type === 'bullets') {
          return (
            <ul key={`b-${idx}`} className="space-y-2 ps-1">
              {block.items.map((item, j) => (
                <li key={`b-${idx}-${j}`} className="flex items-start gap-2.5">
                  <span
                    aria-hidden="true"
                    className="mt-[0.62em] w-1.5 h-1.5 rounded-full bg-[#079B87] shrink-0"
                  />
                  <span className="min-w-0 flex-1">
                    {renderInlineMarkdown(item, `b-${idx}-${j}`)}
                    {j === block.items.length - 1 ? caret : null}
                  </span>
                </li>
              ))}
            </ul>
          );
        }

        if (block.type === 'numbered') {
          return (
            <ol key={`n-${idx}`} className="space-y-2.5 ps-0.5">
              {block.items.map((item, j) => (
                <li key={`n-${idx}-${j}`} className="flex items-start gap-2.5">
                  <span className="font-mono tabular-nums text-[12px] font-bold text-[#079B87] dark:text-teal-400 bg-[#079B87]/10 dark:bg-teal-400/10 rounded-md min-w-[24px] h-6 px-1.5 inline-flex items-center justify-center shrink-0 mt-0.5">
                    {item.num}
                  </span>
                  <span className="min-w-0 flex-1">
                    {renderInlineMarkdown(item.text, `n-${idx}-${j}`)}
                    {j === block.items.length - 1 ? caret : null}
                  </span>
                </li>
              ))}
            </ol>
          );
        }

        return (
          <p key={`p-${idx}`} className="leading-[1.68]">
            {renderInlineMarkdown(block.text, `p-${idx}`)}
            {caret}
          </p>
        );
      })}
    </div>
  );
}
