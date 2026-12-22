export type AiVisualSourceLabel =
  | 'Openverse'
  | 'Wikimedia Commons'
  | 'Wikipedia'
  | 'Pexels'
  | 'Unsplash'
  | 'NEXORA AI';

export type AiVisualStatus =
  | 'ok'
  | 'none'
  | 'unavailable'
  | 'generation_not_configured';

export interface AiVisualAttachment {
  id: string;
  title: string;
  imageUrl: string;
  thumbnailUrl: string;
  sourceUrl: string;
  sourceLabel: AiVisualSourceLabel;
  attribution: string;
  license?: string;
  isAiGenerated: boolean;
  alt: string;
}

export interface AiUserImageAttachment {
  data: string; // raw base64 without data: prefix
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif';
  name?: string;
  previewUrl?: string; // local object/data URL for rendering in UI only
}

export type AiMessageFeedback = 'up' | 'down' | null;

const VISUAL_TAG_REGEX = /\[\[VISUAL_QUERY:\s*([^\]]+?)\s*\]\]/gi;
const VISUAL_MARKER_PREFIX = '[[VISUAL_QUERY:';

/**
 * Extracts at most one clean visual search query emitted by the assistant and
 * returns the visible text with all [[VISUAL_QUERY: ...]] markers removed.
 */
export function extractAndStripVisualQuery(raw: string): {
  cleanText: string;
  visualQuery: string | null;
} {
  if (!raw) return { cleanText: '', visualQuery: null };
  let firstQuery: string | null = null;
  const stripped = raw.replace(VISUAL_TAG_REGEX, (_match, q: string) => {
    const candidate = String(q || '')
      .replace(/["'`<>]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 90);
    if (!firstQuery && candidate.length >= 2) {
      firstQuery = candidate;
    }
    return '';
  });

  // Also strip any dangling unclosed marker if stream ended abruptly
  const withoutUnclosed = stripped.replace(/\[\[VISUAL_QUERY:[^\]]*$/i, '');
  const cleanText = withoutUnclosed.replace(/\n{3,}/g, '\n\n').trim();
  return { cleanText, visualQuery: firstQuery };
}

/**
 * Safely truncates before a lone trailing UTF-16 high surrogate so streaming
 * deltas never split an emoji code point into a replacement character.
 */
export function dropTrailingLoneSurrogate(text: string): string {
  if (!text) return '';
  const last = text.charCodeAt(text.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) {
    return text.slice(0, -1);
  }
  return text;
}

/**
 * Strips any trailing incomplete [[VISUAL_QUERY: ... marker during live streaming
 * so users never see raw internal syntax flash inside the message bubble.
 */
export function sanitizeStreamingVisualMarker(partial: string): string {
  if (!partial) return '';
  let text = partial.replace(VISUAL_TAG_REGEX, '');
  const openIdx = text.lastIndexOf('[[');
  if (openIdx !== -1) {
    const tailUpper = text.slice(openIdx).toUpperCase();
    if (
      VISUAL_MARKER_PREFIX.startsWith(tailUpper) ||
      (tailUpper.startsWith(VISUAL_MARKER_PREFIX) && !tailUpper.includes(']]'))
    ) {
      text = text.slice(0, openIdx);
    }
  }
  return dropTrailingLoneSurrogate(text).trimEnd();
}

/**
 * Sanitizes rich Markdown chat output while intentionally preserving headings,
 * bold/italic, bullet lists, numbered lists, tables, code blocks, safe links,
 * and natural Unicode emojis.
 */
export function normalizeRichMarkdownForChat(raw: string): string {
  if (!raw) return '';
  const { cleanText } = extractAndStripVisualQuery(String(raw).replace(/\r\n/g, '\n'));
  // Remove potential raw HTML script/style tags as defense-in-depth (renderer never uses innerHTML)
  return cleanText
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const IMAGE_GEN_PATTERNS =
  /\b(generate|create|draw|design|render|make|paint)\s+(?:me\s+)?(?:an?\s+)?(?:ai\s+)?(?:image|picture|photo|illustration|artwork|poster|logo|diagram|drawing)\b|\b(nitengenezee|tengeneza|nichoree|chora|buni)\s+(?:picha|mchoro|kielelezo|nembo)\b|\b(g[eé]n[eè]re[rz]?|cr[eé]e[rz]?|dessine[rz]?)\s+(?:moi\s+)?(?:une?\s+)?(?:image|photo|illustration|dessin|logo|sch[eé]ma)\b/i;

const EXPLICIT_VISUAL_PATTERNS =
  /\b(show\s+(?:me\s+)?(?:an?\s+)?(?:image|picture|photo|diagram|illustration|visual|example)|picture\s+of|photo\s+of|image\s+of|diagram\s+of|illustration\s+of|what\s+does\s+.{2,40}\s+look\s+like)\b|\b(nionyeshe|onyesha|picha\s+ya|mchoro\s+wa|kielelezo\s+cha|inaonekanaje|linaonekanaje|wanaonekanaje)\b|\b(montre(?:-moi)?\s+(?:une?\s+)?(?:image|photo|illustration|sch[eé]ma)|photo\s+de|image\s+de|sch[eé]ma\s+de|à\s+quoi\s+ressemble)\b/i;

const PRIVATE_BUSINESS_DATA_ONLY =
  /\b(my\s+(?:sales|revenue|profit|expenses?|debts?|inventory|stock|customers?)|mauzo\s+yangu|faida\s+yangu|matumizi\s+yangu|madeni\s+yangu|stoo\s+yangu|mes\s+(?:ventes|d[eé]penses|dettes|stocks))\b/i;

export function detectVisualIntent(message: string): {
  requestsGeneratedImage: boolean;
  requestsVisual: boolean;
} {
  const text = String(message || '').trim();
  if (!text) return { requestsGeneratedImage: false, requestsVisual: false };
  const requestsGeneratedImage = IMAGE_GEN_PATTERNS.test(text);
  const explicitVisual = EXPLICIT_VISUAL_PATTERNS.test(text) || requestsGeneratedImage;
  const isPrivateOnly =
    PRIVATE_BUSINESS_DATA_ONLY.test(text) && !/\b(image|picture|photo|diagram|picha|mchoro|sch[eé]ma)\b/i.test(text);
  return {
    requestsGeneratedImage,
    requestsVisual: explicitVisual && !isPrivateOnly,
  };
}

export function extractFallbackVisualQuery(message: string): string | null {
  const cleaned = String(message || '')
    .replace(/\b(please|tafadhali|s'il vous pla[iî]t|naomba|can you|could you|unaweza)\b/gi, ' ')
    .replace(
      /\b(show\s+me|generate|create|draw|design|render|make|give\s+me|explain|with|and|a\s+brief|short|explanation|of|for|about|an?|the|real|ai|new|custom|photo|picture|image|diagram|illustration|visual|example|look\s+like|what\s+does)\b/gi,
      ' ',
    )
    .replace(
      /\b(nionyeshe|onyesha|nitengenezee|tengeneza|nichoree|chora|buni|picha|mchoro|kielelezo|maelezo|mafupi|na|ya|wa|cha|za|kuhusu|mfumo|mfano|ai)\b/gi,
      ' ',
    )
    .replace(
      /\b(montre-moi|montre|g[eé]n[eè]re[rz]?|cr[eé]e[rz]?|dessine[rz]?|une?|des?|du|de\s+la|image|photo|illustration|sch[eé]ma|avec|explication|exemple)\b/gi,
      ' ',
    )
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length < 3) return null;
  return cleaned.split(' ').slice(0, 5).join(' ').slice(0, 80);
}
