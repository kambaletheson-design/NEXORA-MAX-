import { Fragment, type ReactNode } from 'react';

interface AiFormattedMessageProps {
  text: string;
  isUser?: boolean;
}

const FINANCIAL_TOKEN_REGEX =
  /(\b(?:TZS|USD|EUR|GBP|KES|UGX|RWF|ZAR|NGN|GHS|XOF|XAF|INR|CNY|JPY|SAR|AED|CAD|AUD)\s?-?\d[\d,]*(?:\.\d{1,2})?|(?:\$|€|£|¥)\s?-?\d[\d,]*(?:\.\d{1,2})?|[+-]\d+(?:\.\d+)?%)/gi;

function renderInlineEmphasis(input: string, keyPrefix: string): ReactNode[] {
  const boldParts = input.split(/(\*\*[^*]+\*\*)/g);
  const nodes: ReactNode[] = [];

  boldParts.forEach((part, bIdx) => {
    const isBold = part.startsWith('**') && part.endsWith('**') && part.length > 4;
    const content = isBold ? part.slice(2, -2) : part;
    const tokens = content.split(FINANCIAL_TOKEN_REGEX);

    const children = tokens.map((tok, tIdx) => {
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
            key={`${keyPrefix}-b${bIdx}-t${tIdx}`}
            className={`font-mono-tabular font-semibold whitespace-nowrap ${toneClass}`}
          >
            {tok}
          </span>
        );
      }

      return <Fragment key={`${keyPrefix}-b${bIdx}-t${tIdx}`}>{tok}</Fragment>;
    });

    if (isBold) {
      nodes.push(
        <strong key={`${keyPrefix}-b${bIdx}`} className="font-semibold text-[#101B35] dark:text-white">
          {children}
        </strong>,
      );
    } else {
      nodes.push(<Fragment key={`${keyPrefix}-b${bIdx}`}>{children}</Fragment>);
    }
  });

  return nodes;
}

type Block =
  | { type: 'heading'; text: string }
  | { type: 'bullets'; items: string[] }
  | { type: 'numbered'; items: Array<{ num: string; text: string }> }
  | { type: 'paragraph'; text: string };

function parseMessageBlocks(raw: string): Block[] {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (!trimmed) {
      i += 1;
      continue;
    }

    // Markdown heading
    const headingMatch = /^#{1,4}\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      blocks.push({ type: 'heading', text: headingMatch[1].trim() });
      i += 1;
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

    // Numbered recommendation list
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
    const boldHeadingMatch = /^\*\*([^*]{2,64})\*\*:?$/.exec(trimmed);
    if (boldHeadingMatch && i + 1 < lines.length) {
      blocks.push({ type: 'heading', text: boldHeadingMatch[1].trim() });
      i += 1;
      continue;
    }

    // Short standalone section label ending in ":" followed by list or content
    if (
      trimmed.length <= 58 &&
      trimmed.endsWith(':') &&
      !/\d/.test(trimmed.slice(0, 2)) &&
      i + 1 < lines.length
    ) {
      blocks.push({ type: 'heading', text: trimmed.slice(0, -1).trim() });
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
        /^#{1,4}\s+/.test(next) ||
        /^[-*•]\s+/.test(next) ||
        /^\d+[.)]\s+/.test(next)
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

export function AiFormattedMessage({ text, isUser = false }: AiFormattedMessageProps) {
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
      </p>
    );
  }

  return (
    <div className="space-y-3 text-[14px] sm:text-[15px] leading-[1.68] text-slate-800 dark:text-slate-100 break-words [overflow-wrap:anywhere]">
      {blocks.map((block, idx) => {
        if (block.type === 'heading') {
          return (
            <h4
              key={`h-${idx}`}
              className="text-[13px] sm:text-[14px] font-display font-bold tracking-tight text-[#101B35] dark:text-white pt-1 first:pt-0"
            >
              {renderInlineEmphasis(block.text, `h-${idx}`)}
            </h4>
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
                    {renderInlineEmphasis(item, `b-${idx}-${j}`)}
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
                  <span className="font-mono-tabular text-[12px] font-bold text-[#079B87] dark:text-teal-400 bg-[#079B87]/10 dark:bg-teal-400/10 rounded-md min-w-[24px] h-6 px-1.5 inline-flex items-center justify-center shrink-0 mt-0.5">
                    {item.num}
                  </span>
                  <span className="min-w-0 flex-1">
                    {renderInlineEmphasis(item.text, `n-${idx}-${j}`)}
                  </span>
                </li>
              ))}
            </ol>
          );
        }

        return (
          <p key={`p-${idx}`} className="leading-[1.68]">
            {renderInlineEmphasis(block.text, `p-${idx}`)}
          </p>
        );
      })}
    </div>
  );
}
