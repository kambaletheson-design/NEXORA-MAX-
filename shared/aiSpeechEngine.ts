export type SpeechStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'completed' | 'error';

export type SpeechBaseLanguage = 'sw' | 'en' | 'fr' | string;

export interface SpeechChunk {
  index: number;
  text: string;
  paragraphBreakAfter: boolean;
  startCharOffset: number;
  endCharOffset: number;
}

export interface SpeechVoiceCandidate {
  name: string;
  lang: string;
  voiceURI: string;
  default?: boolean;
  localService?: boolean;
}

const SPEECH_LANG_MAP: Record<string, string> = {
  en: 'en-US',
  sw: 'sw-TZ',
  fr: 'fr-FR',
  ar: 'ar-SA',
  es: 'es-ES',
  pt: 'pt-BR',
  de: 'de-DE',
  zh: 'zh-CN',
  ja: 'ja-JP',
  hi: 'hi-IN',
  it: 'it-IT',
  ru: 'ru-RU',
  tr: 'tr-TR',
  id: 'id-ID',
  ko: 'ko-KR',
};

const FEMALE_VOICE_HINTS = [
  'female',
  'woman',
  'amani',
  'zuri',
  'rehema',
  'neema',
  'zawadi',
  'salma',
  'halima',
  'fatuma',
  'subira',
  'rafiki',
  'sw-ke-zuri',
  'sw-tz-rehema',
  'google kiswahili',
  'samantha',
  'aria',
  'jenny',
  'zira',
  'amelie',
  'celine',
  'denise',
  'audrey',
];

const PREFERRED_LOCALES_BY_BASE: Record<string, string[]> = {
  sw: ['sw-tz', 'sw-ke', 'sw-ug', 'sw'],
  fr: ['fr-fr', 'fr-ca', 'fr-be', 'fr-ch', 'fr'],
  en: ['en-us', 'en-gb', 'en-ke', 'en-tz', 'en-au', 'en'],
};

export function resolveSpeechLocale(language?: string | null): string {
  const base = (language || 'sw').trim().toLowerCase().split(/[-_]/)[0];
  return SPEECH_LANG_MAP[base] || 'sw-TZ';
}

export function getSpeechBaseLanguage(language?: string | null): string {
  return (language || 'sw').trim().toLowerCase().split(/[-_]/)[0] || 'sw';
}

export function getSpeechRateForLanguage(language?: string | null): number {
  const base = getSpeechBaseLanguage(language);
  if (base === 'sw') return 0.95;
  if (base === 'fr') return 0.97;
  return 0.98;
}

/**
 * Removes emojis, pictographs, variation selectors, ZWJ sequences, and
 * unsupported control/box-drawing symbols that can stall Android TTS engines.
 */
export function stripUnsupportedSpeechSymbols(text: string): string {
  let out = String(text || '');
  // Strip emoji / extended pictographs / regional indicators / skin tones / ZWJ
  try {
    out = out.replace(
      /[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}]/gu,
      ' ',
    );
  } catch {
    // Fallback for older JS engines without Unicode property escapes
    out = out.replace(/[\uD83C-\uDBFF\uDC00-\uDFFF]/g, ' ');
  }
  return out
    .replace(/[\u200D\uFE0E\uFE0F\u20E3]/g, '')
    .replace(/[\u2500-\u257F\u2580-\u259F\u2190-\u21FF\u2600-\u27BF]/g, ' ')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/[•●◦▪▸►✓✔✕✖✗✘→←↑↓★☆◆◇■□]/g, ' ');
}

/**
 * Converts structured Markdown (headings, bullets, numbered steps, tables,
 * links, inline formatting, code blocks) into clean, naturally punctuated
 * paragraphs ready for sequential speech playback.
 */
export function formatTextForSpeech(raw: string): string {
  if (!raw) return '';
  let text = String(raw)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    // Remove server visual markers
    .replace(/\[\[VISUAL_QUERY:[^\]]*\]\]/gi, '\n')
    // Replace fenced code blocks with a clean pause so syntax isn't spelled out
    .replace(/```[\s\S]*?```/g, '\n')
    // Unwrap inline code and Markdown links
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    // Drop raw URLs so TTS does not spell out https://...
    .replace(/https?:\/\/\S+/gi, '')
    // Convert emphasis markers without breaking contractions or decimals
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1');

  const rawLines = text.split('\n');
  const spokenLines: string[] = [];
  let tableHeaders: string[] = [];

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      tableHeaders = [];
      if (spokenLines.length > 0 && spokenLines[spokenLines.length - 1] !== '') {
        spokenLines.push('');
      }
      continue;
    }

    // Skip horizontal rules & table separator lines
    if (/^[-*_]{3,}$/.test(trimmed)) continue;
    if (/^\|?[\s:|-]+\|$/.test(trimmed) && trimmed.includes('-')) continue;
    if (/^[\s:|-]{3,}$/.test(trimmed) && trimmed.includes('|')) continue;

    // Structured Markdown tables -> natural "Header: Value" speech order
    if (trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.includes('|')) {
      const cells = trimmed
        .slice(1, -1)
        .split('|')
        .map((c) => stripUnsupportedSpeechSymbols(c).replace(/\s+/g, ' ').trim())
        .filter(Boolean);
      if (cells.length === 0) continue;
      if (tableHeaders.length === 0) {
        tableHeaders = cells;
        // Read header row concisely only if more than 1 header
        spokenLines.push(ensureSentencePunctuation(cells.join(', ')));
      } else if (cells.length === tableHeaders.length && cells.length >= 2) {
        const pairs = cells.map((val, idx) =>
          tableHeaders[idx] ? `${tableHeaders[idx]}: ${val}` : val,
        );
        spokenLines.push(ensureSentencePunctuation(pairs.join(', ')));
      } else {
        spokenLines.push(ensureSentencePunctuation(cells.join(': ')));
      }
      continue;
    }

    tableHeaders = [];

    // Headings
    const headingMatch = trimmed.match(/^#{1,6}\s+(.+)$/);
    if (headingMatch) {
      const cleanHeading = stripUnsupportedSpeechSymbols(headingMatch[1])
        .replace(/[|*_~>#]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (cleanHeading) {
        if (spokenLines.length > 0 && spokenLines[spokenLines.length - 1] !== '') {
          spokenLines.push('');
        }
        spokenLines.push(ensureSentencePunctuation(cleanHeading));
        spokenLines.push('');
      }
      continue;
    }

    // Blockquotes & list items
    const cleanedLine = stripUnsupportedSpeechSymbols(
      trimmed
        .replace(/^>\s*/, '')
        .replace(/^[-*+•]\s+/, ''),
    )
      .replace(/\|/g, ', ')
      .replace(/[*_~>#]/g, ' ')
      .replace(/\s+,/g, ',')
      .replace(/,\s*,+/g, ',')
      .replace(/\s+/g, ' ')
      .trim();

    if (!cleanedLine) continue;

    // Ensure bullets / lines end cleanly with a natural pause
    const isListItem = /^[-*+•]\s+/.test(trimmed) || /^\d+[.)]\s+/.test(trimmed);
    spokenLines.push(isListItem ? ensureSentencePunctuation(cleanedLine) : cleanedLine);
  }

  // Collapse multiple blank lines, preserve paragraph breaks as "\n\n"
  const paragraphs: string[] = [];
  let current: string[] = [];
  for (const line of spokenLines) {
    if (!line) {
      if (current.length > 0) {
        paragraphs.push(ensureSentencePunctuation(current.join(' ').replace(/\s+/g, ' ').trim()));
        current = [];
      }
    } else {
      current.push(line);
    }
  }
  if (current.length > 0) {
    paragraphs.push(ensureSentencePunctuation(current.join(' ').replace(/\s+/g, ' ').trim()));
  }

  return paragraphs.filter(Boolean).join('\n\n').trim();
}

function ensureSentencePunctuation(text: string): string {
  const clean = text.trim();
  if (!clean) return '';
  if (/[.!?…:;]$/.test(clean)) return clean;
  return `${clean}.`;
}

/**
 * Splits text into sentence-level units without losing words or splitting
 * common abbreviations or decimal numbers (e.g. "12.5", "Dr.", "Mr.").
 */
function splitIntoSentences(paragraph: string): string[] {
  const clean = paragraph.replace(/\s+/g, ' ').trim();
  if (!clean) return [];

  const sentences: string[] = [];
  let start = 0;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (ch !== '.' && ch !== '!' && ch !== '?' && ch !== '…') continue;

    const next = clean[i + 1];
    // Decimal number like 12.5 or currency 1.500
    if (ch === '.' && /\d/.test(clean[i - 1] || '') && /\d/.test(next || '')) {
      continue;
    }
    // Ellipsis: wait for last dot
    if (ch === '.' && next === '.') continue;
    // Sentence boundary requires end-of-string or whitespace
    if (next !== undefined && !/\s/.test(next)) continue;

    const slice = clean.slice(start, i + 1).trim();
    if (slice) sentences.push(slice);
    start = i + 1;
    while (start < clean.length && /\s/.test(clean[start])) start += 1;
    i = start - 1;
  }

  const tail = clean.slice(start).trim();
  if (tail) sentences.push(tail);
  return sentences;
}

/**
 * Splits an oversized sentence along clause boundaries (; , :) and finally
 * word boundaries so every chunk stays under `maxChars` with ZERO lost words.
 */
function splitLongSegment(segment: string, maxChars: number): string[] {
  const clean = segment.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const pieces: string[] = [];
  let remaining = clean;

  while (remaining.length > maxChars) {
    const window = remaining.slice(0, maxChars + 1);
    let cut = -1;

    // Prefer clause boundary (; : ,) past 35% of window
    const minPos = Math.floor(maxChars * 0.35);
    for (const sep of ['; ', ': ', ', ', ' - ']) {
      const idx = window.lastIndexOf(sep);
      if (idx >= minPos && idx > cut) {
        cut = idx + sep.trimEnd().length;
      }
    }

    // Fall back to word boundary
    if (cut < minPos) {
      cut = window.lastIndexOf(' ');
    }

    // Ultra-long single token without spaces
    if (cut <= 0) {
      cut = maxChars;
    }

    const head = remaining.slice(0, cut).trim();
    if (head) pieces.push(head);
    remaining = remaining.slice(cut).trim();
  }

  if (remaining) pieces.push(remaining);
  return pieces;
}

/**
 * Builds an ordered list of sequential TTS chunks covering 100% of the cleaned
 * AI response — NO truncation cap, NO lost words, NO repeated sentences.
 */
export function buildSpeechChunks(
  rawText: string,
  options?: { maxChunkChars?: number; targetChunkChars?: number },
): SpeechChunk[] {
  const maxChunkChars = Math.max(80, Math.min(240, options?.maxChunkChars ?? 170));
  const targetChunkChars = Math.max(60, Math.min(maxChunkChars, options?.targetChunkChars ?? 145));

  const formatted = formatTextForSpeech(rawText);
  if (!formatted) return [];

  const paragraphs = formatted
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const chunks: SpeechChunk[] = [];
  let offset = 0;

  for (let pIdx = 0; pIdx < paragraphs.length; pIdx += 1) {
    const para = paragraphs[pIdx];
    const sentences = splitIntoSentences(para);
    const segments: string[] = [];

    for (const s of sentences) {
      segments.push(...splitLongSegment(s, maxChunkChars));
    }

    let buffer = '';
    const flushBuffer = (paragraphBreakAfter: boolean) => {
      const text = buffer.trim();
      if (!text) return;
      const startCharOffset = offset;
      offset += text.length + 1;
      chunks.push({
        index: chunks.length,
        text,
        paragraphBreakAfter,
        startCharOffset,
        endCharOffset: startCharOffset + text.length,
      });
      buffer = '';
    };

    for (let sIdx = 0; sIdx < segments.length; sIdx += 1) {
      const seg = segments[sIdx];
      const candidate = buffer ? `${buffer} ${seg}` : seg;
      if (buffer && candidate.length > targetChunkChars) {
        flushBuffer(false);
        buffer = seg;
      } else {
        buffer = candidate;
      }
      if (buffer.length >= maxChunkChars) {
        flushBuffer(sIdx === segments.length - 1 && pIdx < paragraphs.length - 1);
      }
    }

    if (buffer) {
      flushBuffer(pIdx < paragraphs.length - 1);
    } else if (chunks.length > 0 && pIdx < paragraphs.length - 1) {
      chunks[chunks.length - 1].paragraphBreakAfter = true;
    }
  }

  return chunks;
}

/**
 * Computes conservative watchdog timeout (ms) for a single speech chunk so
 * legitimate slow speech never cuts off early while genuine Android Chrome
 * dropped-`onend` hangs still recover and continue seamlessly.
 */
export function estimateChunkTimeoutMs(chunkText: string, rate = 1): number {
  const safeRate = Math.max(0.6, Math.min(1.8, rate || 1));
  const charCount = Math.max(1, chunkText.length);
  // Generous ceiling (~220 ms/char adjusted by rate, min 12s, max 60s)
  return Math.max(12_000, Math.min(60_000, Math.round((charCount * 220) / safeRate) + 4_000));
}

/**
 * Scores available SpeechSynthesis voices for Swahili, English, French, or any
 * other configured language. Strongly prefers matching locale & language and
 * avoids picking an unrelated default voice when a language match exists.
 */
export function selectBestSpeechVoice<T extends SpeechVoiceCandidate>(
  voices: T[],
  language?: string | null,
): T | null {
  if (!Array.isArray(voices) || voices.length === 0) return null;

  const targetLocale = resolveSpeechLocale(language).toLowerCase().replace('_', '-');
  const base = getSpeechBaseLanguage(language);
  const preferredOrder = PREFERRED_LOCALES_BY_BASE[base] || [targetLocale, base];

  const hasFemaleHint = (v: T): boolean => {
    const hay = `${v.name} ${v.voiceURI}`.toLowerCase();
    return FEMALE_VOICE_HINTS.some((hint) => hay.includes(hint));
  };

  let best: T | null = null;
  let bestScore = -1;

  for (const v of voices) {
    const vLang = (v.lang || '').toLowerCase().replace('_', '-');
    const vName = (v.name || '').toLowerCase();
    let score = 0;

    if (vLang === targetLocale) {
      score += 120;
    } else if (preferredOrder.includes(vLang)) {
      score += 105 - preferredOrder.indexOf(vLang) * 5;
    } else if (vLang.startsWith(`${base}-`) || vLang === base) {
      score += 90;
    } else if (base === 'sw' && /kiswahili|swahili/.test(`${vName} ${vLang}`)) {
      score += 95;
    } else if (base === 'fr' && /french|français|francais/.test(`${vName} ${vLang}`)) {
      score += 85;
    } else if (base === 'en' && /english/.test(`${vName} ${vLang}`)) {
      score += 80;
    } else {
      // Do not falsely boost unrelated languages above a matching voice
      score += v.default ? 5 : 1;
    }

    if (score >= 80) {
      if (hasFemaleHint(v)) score += 12;
      if (/google|microsoft|natural|neural|enhanced|premium/.test(vName)) score += 8;
      // Local device voices are much more resilient offline on Android PWA
      if (v.localService) score += 6;
    }

    if (score > bestScore) {
      bestScore = score;
      best = v;
    }
  }

  // If no voice matched the requested language at all, return null so the
  // browser uses utterance.lang directly (e.g. Android TTS cloud/pack fallback)
  return bestScore >= 80 ? best : null;
}

export function getSpeechProgressPercent(chunkIndex: number, totalChunks: number, status: SpeechStatus): number {
  if (totalChunks <= 0) return 0;
  if (status === 'completed') return 100;
  if (status === 'idle') return 0;
  const completedRatio = Math.max(0, Math.min(totalChunks, chunkIndex)) / totalChunks;
  return Math.round(completedRatio * 100);
}
