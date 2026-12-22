export interface AiVisualAttachment {
  id: string;
  title: string;
  imageUrl: string;
  thumbnailUrl: string;
  sourceUrl: string;
  sourceLabel: 'Wikimedia Commons' | 'Wikipedia';
  attribution: string;
  license?: string;
  isAiGenerated: false;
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
 * Strips any trailing incomplete [[VISUAL_QUERY: ... marker during live streaming
 * so users never see raw internal syntax flash inside the message bubble.
 */
const VISUAL_MARKER_PREFIX = '[[VISUAL_QUERY:';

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
  return text.trimEnd();
}

/**
 * Sanitizes rich Markdown chat output while intentionally preserving headings,
 * bold/italic, bullet lists, numbered lists, tables, code blocks, safe links,
 * and natural emojis.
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
