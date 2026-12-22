import crypto from 'node:crypto';
import type { AiVisualAttachment } from '../shared/aiVisualTypes.js';

const WIKIMEDIA_COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
const WIKI_SUMMARY_HOSTS: Record<string, string> = {
  sw: 'https://sw.wikipedia.org',
  fr: 'https://fr.wikipedia.org',
  en: 'https://en.wikipedia.org',
};

const BLOCKED_TITLE_PATTERNS =
  /\b(logo|icon|flag|coat of arms|emblem|seal|commons-logo|wikimedia|wikipedia|symbol|signature|stamp|banner|stub|disambiguation|diagram_blank)\b/i;

const ALLOWED_IMAGE_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const VISUAL_FETCH_TIMEOUT_MS = 3500;

function stripHtmlTags(input: string): string {
  return String(input || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function isSafeWikimediaImageUrl(urlStr?: string): boolean {
  if (!urlStr) return false;
  try {
    const parsed = new URL(urlStr);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname.toLowerCase() === 'upload.wikimedia.org'
    );
  } catch {
    return false;
  }
}

function makeVisualId(seed: string): string {
  return `vis_${crypto.createHash('sha256').update(seed).digest('hex').slice(0, 12)}`;
}

async function fetchJsonWithTimeout(url: string, timeoutMs: number): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'User-Agent': 'NEXORAMAX-AI/1.0 (https://nexoramax.app; educational visual lookup)',
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function buildSearchTerms(rawQuery: string): string {
  return rawQuery
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
}

/**
 * Looks up a single genuine, freely licensed educational image or photograph from
 * Wikimedia Commons / Wikipedia with real author and license attribution.
 * Never fabricates URLs or claims AI-generated imagery is real.
 */
export async function searchVerifiedVisuals(
  rawQuery: string,
  language?: string,
  maxItems = 2,
): Promise<AiVisualAttachment[]> {
  const query = buildSearchTerms(rawQuery);
  if (query.length < 2) return [];

  const results: AiVisualAttachment[] = [];
  const seenUrls = new Set<string>();

  // 1. Try Wikimedia Commons search for real photos & educational diagrams
  const commonsParams = new URLSearchParams({
    action: 'query',
    format: 'json',
    generator: 'search',
    gsrnamespace: '6',
    gsrlimit: '8',
    gsrsearch: `${query} filetype:bitmap`,
    prop: 'imageinfo',
    iiprop: 'url|size|mime|extmetadata',
    iiurlwidth: '960',
  });
  const commonsData = (await fetchJsonWithTimeout(
    `${WIKIMEDIA_COMMONS_API}?${commonsParams.toString()}`,
    VISUAL_FETCH_TIMEOUT_MS,
  )) as {
    query?: {
      pages?: Record<
        string,
        {
          title?: string;
          index?: number;
          imageinfo?: Array<{
            url?: string;
            thumburl?: string;
            descriptionurl?: string;
            width?: number;
            height?: number;
            mime?: string;
            extmetadata?: {
              Artist?: { value?: string };
              LicenseShortName?: { value?: string };
              ImageDescription?: { value?: string };
            };
          }>;
        }
      >;
    };
  } | null;

  const pages = Object.values(commonsData?.query?.pages || {}).sort(
    (a, b) => (a.index ?? 99) - (b.index ?? 99),
  );

  for (const page of pages) {
    if (results.length >= maxItems) break;
    const rawTitle = String(page.title || '').replace(/^File:/i, '').replace(/\.[a-z0-9]+$/i, '');
    const cleanTitle = rawTitle.replace(/_/g, ' ').trim();
    if (!cleanTitle || BLOCKED_TITLE_PATTERNS.test(cleanTitle)) continue;

    const info = page.imageinfo?.[0];
    if (!info) continue;
    if (!info.mime || !ALLOWED_IMAGE_MIME.has(info.mime.toLowerCase())) continue;
    if ((info.width ?? 0) < 320 || (info.height ?? 0) < 220) continue;

    const thumbUrl = info.thumburl || info.url || '';
    const fullUrl = info.url || thumbUrl;
    if (!isSafeWikimediaImageUrl(thumbUrl) || !isSafeWikimediaImageUrl(fullUrl)) continue;
    if (seenUrls.has(thumbUrl)) continue;

    const sourceUrl =
      info.descriptionurl && /^https:\/\/commons\.wikimedia\.org\//i.test(info.descriptionurl)
        ? info.descriptionurl
        : `https://commons.wikimedia.org/wiki/${encodeURIComponent(page.title || cleanTitle)}`;

    const artist = stripHtmlTags(info.extmetadata?.Artist?.value || '').slice(0, 90);
    const license = stripHtmlTags(info.extmetadata?.LicenseShortName?.value || '').slice(0, 48);
    const desc = stripHtmlTags(info.extmetadata?.ImageDescription?.value || '').slice(0, 140);
    const attributionParts = [
      artist || 'Wikimedia Commons contributor',
      license || undefined,
    ].filter(Boolean);

    seenUrls.add(thumbUrl);
    results.push({
      id: makeVisualId(fullUrl),
      title: cleanTitle.slice(0, 100),
      imageUrl: fullUrl,
      thumbnailUrl: thumbUrl,
      sourceUrl,
      sourceLabel: 'Wikimedia Commons',
      attribution: attributionParts.join(' · '),
      license: license || undefined,
      isAiGenerated: false,
      alt: desc || cleanTitle,
    });
  }

  if (results.length > 0) return results;

  // 2. Fallback: Wikipedia article summary thumbnail (localized host first, then English)
  const langKey = (language || 'en').trim().toLowerCase().slice(0, 2);
  const candidateHosts = Array.from(
    new Set([WIKI_SUMMARY_HOSTS[langKey] || WIKI_SUMMARY_HOSTS.en, WIKI_SUMMARY_HOSTS.en]),
  );

  for (const host of candidateHosts) {
    if (results.length >= maxItems) break;
    const summaryUrl = `${host}/api/rest_v1/page/summary/${encodeURIComponent(query.replace(/\s+/g, '_'))}`;
    const summary = (await fetchJsonWithTimeout(summaryUrl, VISUAL_FETCH_TIMEOUT_MS)) as {
      type?: string;
      title?: string;
      extract?: string;
      thumbnail?: { source?: string; width?: number; height?: number };
      originalimage?: { source?: string; width?: number; height?: number };
      content_urls?: { desktop?: { page?: string } };
    } | null;

    if (!summary || summary.type === 'disambiguation') continue;
    const thumbSrc = summary.thumbnail?.source || '';
    const fullSrc = summary.originalimage?.source || thumbSrc;
    if (!isSafeWikimediaImageUrl(thumbSrc) || !isSafeWikimediaImageUrl(fullSrc)) continue;
    if ((summary.thumbnail?.width ?? 0) < 220) continue;
    if (BLOCKED_TITLE_PATTERNS.test(summary.title || '')) continue;

    const pageUrl = summary.content_urls?.desktop?.page || `${host}/wiki/${encodeURIComponent(summary.title || query)}`;
    results.push({
      id: makeVisualId(fullSrc),
      title: String(summary.title || query).slice(0, 100),
      imageUrl: fullSrc,
      thumbnailUrl: thumbSrc,
      sourceUrl: pageUrl,
      sourceLabel: 'Wikipedia',
      attribution: `Wikipedia (${host.includes('sw.') ? 'SW' : host.includes('fr.') ? 'FR' : 'EN'}) · Creative Commons`,
      license: 'CC BY-SA',
      isAiGenerated: false,
      alt: String(summary.extract || summary.title || query).slice(0, 140),
    });
    break;
  }

  return results;
}
