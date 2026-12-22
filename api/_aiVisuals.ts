import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import type { AiVisualAttachment, AiVisualStatus } from '../shared/aiVisualTypes.js';

const OPENVERSE_API = 'https://api.openverse.org/v1/images/';
const PEXELS_API = 'https://api.pexels.com/v1/search';
const UNSPLASH_API = 'https://api.unsplash.com/search/photos';
const WIKIMEDIA_COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
const WIKI_SUMMARY_HOSTS: Record<string, string> = {
  sw: 'https://sw.wikipedia.org',
  fr: 'https://fr.wikipedia.org',
  en: 'https://en.wikipedia.org',
};

const USER_AGENT = 'NEXORAMAX-AI/1.0 (https://nexoramax.app; contact@nexoramax.app)';

const ALLOWED_IMAGE_HOSTS: ReadonlySet<string> = new Set([
  'api.openverse.org',
  'upload.wikimedia.org',
  'thumb.wikimedia.org',
  'live.staticflickr.com',
  'images.unsplash.com',
  'images.pexels.com',
  'cdn.rawpixel.com',
  'images.rawpixel.com',
  'images-assets.nasa.gov',
]);

const ALLOWED_WIKIMEDIA_HOSTS: ReadonlySet<string> = new Set([
  'upload.wikimedia.org',
  'thumb.wikimedia.org',
]);

let openverseCooldownUntil = 0;

const BLOCKED_TITLE_PATTERNS =
  /\b(logo|icon|flag|coat of arms|emblem|seal|commons-logo|wikimedia|wikipedia|symbol|signature|stamp|banner|stub|disambiguation|diagram_blank|wireframe|template|mockup|clipart|vector|low poly|watermark|infographic_blank|qr code|placeholder)\b/i;

const ALLOWED_IMAGE_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const VISUAL_FETCH_TIMEOUT_MS = 4000;

export interface VerifiedVisualSearchResult {
  visuals: AiVisualAttachment[];
  status: Exclude<AiVisualStatus, 'generation_not_configured'>;
  providersTried: string[];
  hadProviderError: boolean;
}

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

function isSafeHttpsUrl(urlStr?: string): boolean {
  if (!urlStr) return false;
  try {
    const parsed = new URL(urlStr);
    return parsed.protocol === 'https:' && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

function isAllowedImageHost(urlStr?: string): boolean {
  if (!urlStr) return false;
  try {
    const parsed = new URL(urlStr);
    return (
      parsed.protocol === 'https:' &&
      ALLOWED_IMAGE_HOSTS.has(parsed.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

function isAllowedWikimediaHost(urlStr?: string): boolean {
  if (!urlStr) return false;
  try {
    const parsed = new URL(urlStr);
    return (
      parsed.protocol === 'https:' &&
      ALLOWED_WIKIMEDIA_HOSTS.has(parsed.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

function makeVisualId(seed: string): string {
  return `vis_${crypto.createHash('sha256').update(seed).digest('hex').slice(0, 12)}`;
}

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs: number,
  extraHeaders?: Record<string, string>,
): Promise<{ ok: boolean; status: number; data: unknown; failed: boolean }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
        ...(extraHeaders || {}),
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      return { ok: false, status: res.status, data: null, failed: res.status >= 500 || res.status === 429 };
    }
    const data = await res.json();
    return { ok: true, status: res.status, data, failed: false };
  } catch {
    return { ok: false, status: 0, data: null, failed: true };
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

async function searchOpenverse(query: string, maxItems: number): Promise<{ items: AiVisualAttachment[]; error: boolean }> {
  if (Date.now() < openverseCooldownUntil) {
    return { items: [], error: true };
  }
  const params = new URLSearchParams({
    q: query,
    page_size: String(Math.min(10, Math.max(4, maxItems * 4))),
    mature: 'false',
    size: 'medium,large',
  });
  const resp = await fetchJsonWithTimeout(
    `${OPENVERSE_API}?${params.toString()}`,
    VISUAL_FETCH_TIMEOUT_MS,
  );
  if (resp.status === 429) {
    // Pause anonymous Openverse calls for 30 minutes to avoid burning latency budget
    openverseCooldownUntil = Date.now() + 30 * 60 * 1000;
    return { items: [], error: true };
  }
  if (!resp.ok || !resp.data) return { items: [], error: resp.failed };

  const data = resp.data as {
    results?: Array<{
      id?: string;
      title?: string;
      url?: string;
      thumbnail?: string;
      foreign_landing_url?: string;
      creator?: string;
      license?: string;
      license_version?: string;
      provider?: string;
      source?: string;
      attribution?: string;
      width?: number;
      height?: number;
      mature?: boolean;
    }>;
  };

  const items: AiVisualAttachment[] = [];
  const seen = new Set<string>();
  const seenTitles = new Set<string>();

  for (const row of data.results || []) {
    if (items.length >= maxItems) break;
    if (row.mature) continue;
    const rawTitle = stripHtmlTags(row.title || '').slice(0, 100);
    if (!rawTitle || BLOCKED_TITLE_PATTERNS.test(rawTitle)) continue;
    const titleKey = rawTitle.toLowerCase();
    if (seenTitles.has(titleKey)) continue;
    if ((row.width ?? 0) > 0 && (row.width ?? 0) < 320) continue;
    if ((row.height ?? 0) > 0 && (row.height ?? 0) < 220) continue;

    // Prefer Openverse's own verified HTTPS thumbnail proxy for reliable mobile loading
    const thumbUrl = isAllowedImageHost(row.thumbnail) ? String(row.thumbnail) : '';
    const fullCandidate = isAllowedImageHost(row.url) ? String(row.url) : thumbUrl;
    const safeThumb = thumbUrl || fullCandidate;
    if (!safeThumb || seen.has(safeThumb)) continue;

    const sourceUrl = isSafeHttpsUrl(row.foreign_landing_url)
      ? String(row.foreign_landing_url)
      : `https://openverse.org/image/${encodeURIComponent(row.id || '')}`;

    const rawLicense = String(row.license || '').toUpperCase();
    const versionSuffix = row.license_version ? ` ${row.license_version}` : '';
    const licenseLabel = rawLicense
      ? rawLicense.startsWith('CC') || rawLicense === 'PDM'
        ? `${rawLicense}${versionSuffix}`
        : `CC ${rawLicense}${versionSuffix}`
      : undefined;
    const creator = stripHtmlTags(row.creator || '').slice(0, 70) || String(row.source || 'Openverse contributor');
    const attribution =
      stripHtmlTags(row.attribution || '').slice(0, 180) ||
      `${creator}${licenseLabel ? ` · ${licenseLabel}` : ''}`;

    seen.add(safeThumb);
    seenTitles.add(titleKey);
    items.push({
      id: makeVisualId(row.id || safeThumb),
      title: rawTitle,
      imageUrl: fullCandidate,
      thumbnailUrl: safeThumb,
      sourceUrl,
      sourceLabel: 'Openverse',
      attribution,
      license: licenseLabel,
      isAiGenerated: false,
      alt: rawTitle,
    });
  }

  return { items, error: false };
}

async function searchPexels(query: string, maxItems: number): Promise<{ items: AiVisualAttachment[]; error: boolean } | null> {
  const apiKey = process.env.PEXELS_API_KEY?.trim();
  if (!apiKey) return null;

  const params = new URLSearchParams({
    query,
    per_page: String(Math.min(6, maxItems * 2)),
  });
  const resp = await fetchJsonWithTimeout(
    `${PEXELS_API}?${params.toString()}`,
    VISUAL_FETCH_TIMEOUT_MS,
    { Authorization: apiKey },
  );
  if (!resp.ok || !resp.data) return { items: [], error: resp.failed };

  const data = resp.data as {
    photos?: Array<{
      id?: number;
      alt?: string;
      url?: string;
      photographer?: string;
      src?: { medium?: string; large?: string; large2x?: string };
    }>;
  };
  const items: AiVisualAttachment[] = [];
  for (const photo of data.photos || []) {
    if (items.length >= maxItems) break;
    const thumb = photo.src?.medium || photo.src?.large || '';
    const full = photo.src?.large2x || photo.src?.large || thumb;
    if (!isAllowedImageHost(thumb) || !isAllowedImageHost(full)) continue;
    const title = stripHtmlTags(photo.alt || query).slice(0, 100) || query;
    const sourceUrl = isSafeHttpsUrl(photo.url) ? String(photo.url) : 'https://www.pexels.com/';
    items.push({
      id: makeVisualId(`pexels_${photo.id || thumb}`),
      title,
      imageUrl: full,
      thumbnailUrl: thumb,
      sourceUrl,
      sourceLabel: 'Pexels',
      attribution: `Photo by ${stripHtmlTags(photo.photographer || 'Pexels contributor')} on Pexels`,
      license: 'Pexels License',
      isAiGenerated: false,
      alt: title,
    });
  }
  return { items, error: false };
}

async function searchUnsplash(query: string, maxItems: number): Promise<{ items: AiVisualAttachment[]; error: boolean } | null> {
  const accessKey = process.env.UNSPLASH_ACCESS_KEY?.trim();
  if (!accessKey) return null;

  const params = new URLSearchParams({
    query,
    per_page: String(Math.min(6, maxItems * 2)),
    content_filter: 'high',
  });
  const resp = await fetchJsonWithTimeout(
    `${UNSPLASH_API}?${params.toString()}`,
    VISUAL_FETCH_TIMEOUT_MS,
    { Authorization: `Client-ID ${accessKey}` },
  );
  if (!resp.ok || !resp.data) return { items: [], error: resp.failed };

  const data = resp.data as {
    results?: Array<{
      id?: string;
      alt_description?: string | null;
      description?: string | null;
      urls?: { small?: string; regular?: string };
      links?: { html?: string };
      user?: { name?: string };
    }>;
  };
  const items: AiVisualAttachment[] = [];
  for (const photo of data.results || []) {
    if (items.length >= maxItems) break;
    const thumb = photo.urls?.small || photo.urls?.regular || '';
    const full = photo.urls?.regular || thumb;
    if (!isAllowedImageHost(thumb) || !isAllowedImageHost(full)) continue;
    const title = stripHtmlTags(photo.alt_description || photo.description || query).slice(0, 100) || query;
    const sourceUrl = isSafeHttpsUrl(photo.links?.html) ? String(photo.links?.html) : 'https://unsplash.com/';
    items.push({
      id: makeVisualId(`unsplash_${photo.id || thumb}`),
      title,
      imageUrl: full,
      thumbnailUrl: thumb,
      sourceUrl,
      sourceLabel: 'Unsplash',
      attribution: `Photo by ${stripHtmlTags(photo.user?.name || 'Unsplash contributor')} on Unsplash`,
      license: 'Unsplash License',
      isAiGenerated: false,
      alt: title,
    });
  }
  return { items, error: false };
}

async function searchWikimediaCommons(query: string, maxItems: number): Promise<{ items: AiVisualAttachment[]; error: boolean }> {
  const commonsParams = new URLSearchParams({
    action: 'query',
    format: 'json',
    generator: 'search',
    gsrnamespace: '6',
    gsrlimit: '8',
    gsrsearch: query,
    prop: 'imageinfo',
    iiprop: 'url|size|mime|extmetadata',
    iiurlwidth: '960',
  });
  const resp = await fetchJsonWithTimeout(
    `${WIKIMEDIA_COMMONS_API}?${commonsParams.toString()}`,
    VISUAL_FETCH_TIMEOUT_MS,
  );
  if (!resp.ok || !resp.data) return { items: [], error: resp.failed };

  const commonsData = resp.data as {
    error?: { code?: string; info?: string };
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
  };

  // Wikimedia returns HTTP 200 with error.code === 'cirrussearch-too-busy-error' under load
  if (commonsData.error) {
    return { items: [], error: true };
  }

  const pages = Object.values(commonsData.query?.pages || {}).sort(
    (a, b) => (a.index ?? 99) - (b.index ?? 99),
  );

  const items: AiVisualAttachment[] = [];
  const seenUrls = new Set<string>();

  for (const page of pages) {
    if (items.length >= maxItems) break;
    const rawTitle = String(page.title || '').replace(/^File:/i, '').replace(/\.[a-z0-9]+$/i, '');
    const cleanTitle = rawTitle.replace(/_/g, ' ').trim();
    if (!cleanTitle || BLOCKED_TITLE_PATTERNS.test(cleanTitle)) continue;

    const info = page.imageinfo?.[0];
    if (!info) continue;
    if (!info.mime || !ALLOWED_IMAGE_MIME.has(info.mime.toLowerCase())) continue;
    if ((info.width ?? 0) < 320 || (info.height ?? 0) < 220) continue;

    const thumbUrl = info.thumburl || info.url || '';
    const fullUrl = info.url || thumbUrl;
    if (!isAllowedWikimediaHost(thumbUrl) || !isAllowedWikimediaHost(fullUrl)) continue;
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
    items.push({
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

  return { items, error: false };
}

async function searchWikipediaSummary(
  query: string,
  language?: string,
  maxItems = 2,
): Promise<{ items: AiVisualAttachment[]; error: boolean }> {
  const langKey = (language || 'en').trim().toLowerCase().slice(0, 2);
  const candidateHosts = Array.from(
    new Set([WIKI_SUMMARY_HOSTS[langKey] || WIKI_SUMMARY_HOSTS.en, WIKI_SUMMARY_HOSTS.en]),
  );

  const upperFirst = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
  const words = query.split(' ').filter(Boolean);
  const titleCandidates = Array.from(
    new Set(
      [
        upperFirst(query),
        words.length > 3 ? upperFirst(words.slice(0, 3).join(' ')) : '',
        words.length > 2 ? upperFirst(words.slice(0, 2).join(' ')) : '',
        words.length > 2 ? upperFirst(words.slice(-2).join(' ')) : '',
        words.length >= 2 && words[0].length >= 4 ? upperFirst(words[0]) : '',
      ].filter((s) => s.length >= 3),
    ),
  );

  let hadError = false;
  for (const host of candidateHosts) {
    for (const candidate of titleCandidates) {
      const slug = encodeURIComponent(candidate.replace(/\s+/g, '_'));
      const summaryUrl = `${host}/api/rest_v1/page/summary/${slug}`;
      const resp = await fetchJsonWithTimeout(summaryUrl, VISUAL_FETCH_TIMEOUT_MS);
      if (resp.failed) hadError = true;
      if (!resp.ok || !resp.data) continue;

      const summary = resp.data as {
        type?: string;
        title?: string;
        extract?: string;
        thumbnail?: { source?: string; width?: number; height?: number };
        originalimage?: { source?: string; width?: number; height?: number };
        content_urls?: { desktop?: { page?: string } };
      };
      if (!summary || summary.type === 'disambiguation') continue;
      const pageTitle = String(summary.title || candidate).slice(0, 100);
      const pageUrl =
        summary.content_urls?.desktop?.page ||
        `${host}/wiki/${encodeURIComponent(pageTitle.replace(/\s+/g, '_'))}`;
      const hostLabel = host.includes('sw.') ? 'SW' : host.includes('fr.') ? 'FR' : 'EN';

      const thumbSrc = summary.thumbnail?.source || '';
      const fullSrc = summary.originalimage?.source || thumbSrc;
      if (
        isAllowedWikimediaHost(thumbSrc) &&
        isAllowedWikimediaHost(fullSrc) &&
        (summary.thumbnail?.width ?? 0) >= 220 &&
        !BLOCKED_TITLE_PATTERNS.test(pageTitle)
      ) {
        return {
          items: [
            {
              id: makeVisualId(fullSrc),
              title: pageTitle,
              imageUrl: fullSrc,
              thumbnailUrl: thumbSrc,
              sourceUrl: pageUrl,
              sourceLabel: 'Wikipedia',
              attribution: `Wikipedia (${hostLabel}) · Creative Commons`,
              license: 'CC BY-SA',
              isAiGenerated: false,
              alt: String(summary.extract || pageTitle).slice(0, 140),
            },
          ],
          error: false,
        };
      }

      // Fallback to article media-list when summary has no lead thumbnail (e.g. Shipping_container)
      const mediaResp = await fetchJsonWithTimeout(
        `${host}/api/rest_v1/page/media-list/${encodeURIComponent(pageTitle.replace(/\s+/g, '_'))}`,
        VISUAL_FETCH_TIMEOUT_MS,
      );
      if (mediaResp.failed) hadError = true;
      if (!mediaResp.ok || !mediaResp.data) continue;

      const mediaData = mediaResp.data as {
        items?: Array<{
          type?: string;
          title?: string;
          caption?: { text?: string };
          srcset?: Array<{ src?: string; scale?: string }>;
        }>;
      };
      const picked: AiVisualAttachment[] = [];
      const seen = new Set<string>();
      for (const item of mediaData.items || []) {
        if (picked.length >= maxItems) break;
        if (item.type !== 'image' || !Array.isArray(item.srcset) || item.srcset.length === 0) continue;
        const cleanTitle = String(item.title || '')
          .replace(/^File:/i, '')
          .replace(/\.[a-z0-9]+$/i, '')
          .replace(/_/g, ' ')
          .trim();
        if (!cleanTitle || BLOCKED_TITLE_PATTERNS.test(cleanTitle)) continue;

        const firstSrcRaw = String(item.srcset[0]?.src || '');
        const lastSrcRaw = String(item.srcset[item.srcset.length - 1]?.src || firstSrcRaw);
        const normThumb = firstSrcRaw.startsWith('//') ? `https:${firstSrcRaw}` : firstSrcRaw;
        const normFull = lastSrcRaw.startsWith('//') ? `https:${lastSrcRaw}` : lastSrcRaw;
        if (/\.(svg|gif)(\?|$)/i.test(normThumb)) continue;
        if (!isAllowedWikimediaHost(normThumb) || !isAllowedWikimediaHost(normFull)) continue;
        if (seen.has(normThumb)) continue;

        seen.add(normThumb);
        const caption = stripHtmlTags(item.caption?.text || '').slice(0, 140);
        picked.push({
          id: makeVisualId(normFull),
          title: (caption || cleanTitle || pageTitle).slice(0, 100),
          imageUrl: normFull,
          thumbnailUrl: normThumb,
          sourceUrl: pageUrl,
          sourceLabel: 'Wikipedia',
          attribution: `Wikipedia (${hostLabel}) · Wikimedia Commons`,
          license: 'CC BY-SA',
          isAiGenerated: false,
          alt: caption || cleanTitle || pageTitle,
        });
      }
      if (picked.length > 0) {
        return { items: picked, error: false };
      }
    }
  }

  return { items: [], error: hadError };
}

/**
 * Multi-tier verified real photograph / illustration lookup with real creator
 * and license attribution. Returns structured status so the caller can honestly
 * tell users if image services are temporarily unavailable.
 */
export async function searchVerifiedVisualsDetailed(
  rawQuery: string,
  language?: string,
  maxItems = 2,
): Promise<VerifiedVisualSearchResult> {
  const query = buildSearchTerms(rawQuery);
  if (query.length < 2) {
    return { visuals: [], status: 'none', providersTried: [], hadProviderError: false };
  }

  const providersTried: string[] = [];
  let hadProviderError = false;

  // 1. Optional Pexels (when PEXELS_API_KEY is configured server-side)
  providersTried.push('pexels');
  const pexelsRes = await searchPexels(query, maxItems);
  if (pexelsRes) {
    if (pexelsRes.items.length > 0) {
      return { visuals: pexelsRes.items, status: 'ok', providersTried, hadProviderError };
    }
    if (pexelsRes.error) hadProviderError = true;
  }

  // 2. Optional Unsplash (when UNSPLASH_ACCESS_KEY is configured server-side)
  providersTried.push('unsplash');
  const unsplashRes = await searchUnsplash(query, maxItems);
  if (unsplashRes) {
    if (unsplashRes.items.length > 0) {
      return { visuals: unsplashRes.items, status: 'ok', providersTried, hadProviderError };
    }
    if (unsplashRes.error) hadProviderError = true;
  }

  // 3. Wikipedia REST API summary (fast, reliable, zero key, real CC-licensed photos on thumb/upload.wikimedia.org)
  providersTried.push('wikipedia');
  const wikiRes = await searchWikipediaSummary(query, language, maxItems);
  if (wikiRes.items.length > 0) {
    return { visuals: wikiRes.items, status: 'ok', providersTried, hadProviderError };
  }
  if (wikiRes.error) hadProviderError = true;

  // 4. Wikimedia Commons (explicitly handles cirrussearch-too-busy-error)
  providersTried.push('wikimedia_commons');
  const commonsRes = await searchWikimediaCommons(query, maxItems);
  if (commonsRes.items.length > 0) {
    return { visuals: commonsRes.items, status: 'ok', providersTried, hadProviderError };
  }
  if (commonsRes.error) hadProviderError = true;

  // 5. Openverse public API fallback (free, CC-licensed real photos; skips during 429 cooldown)
  providersTried.push('openverse');
  const openverseRes = await searchOpenverse(query, maxItems);
  if (openverseRes.items.length > 0) {
    return { visuals: openverseRes.items, status: 'ok', providersTried, hadProviderError };
  }
  if (openverseRes.error) hadProviderError = true;

  return {
    visuals: [],
    status: hadProviderError ? 'unavailable' : 'none',
    providersTried,
    hadProviderError,
  };
}

/**
 * Backwards-compatible helper returning only the verified attachments array.
 */
export async function searchVerifiedVisuals(
  rawQuery: string,
  language?: string,
  maxItems = 2,
): Promise<AiVisualAttachment[]> {
  const result = await searchVerifiedVisualsDetailed(rawQuery, language, maxItems);
  return result.visuals;
}

/**
 * Gated server-side Gemini image generation helper.
 * Requires explicit opt-in via ENABLE_GEMINI_IMAGE_GEN=true and a billing-enabled
 * GEMINI_API_KEY so free-tier deployments never hit unexpected paid-model errors.
 */
export async function tryGenerateAiImageWithGemini(
  prompt: string,
): Promise<
  | { ok: true; visual: AiVisualAttachment }
  | { ok: false; status: 'generation_not_configured' | 'unavailable' }
> {
  if (process.env.ENABLE_GEMINI_IMAGE_GEN !== 'true') {
    return { ok: false, status: 'generation_not_configured' };
  }
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return { ok: false, status: 'generation_not_configured' };
  }

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    const interaction = await ai.interactions.create({
      model: 'gemini-3.1-flash-lite-image',
      input: prompt.slice(0, 600),
      response_format: {
        type: 'image',
        aspect_ratio: '4:3',
      },
      store: false,
    });
    const img = interaction.output_image;
    const rawMime = (img?.mime_type || 'image/png').toLowerCase();
    const safeMime = ALLOWED_IMAGE_MIME.has(rawMime) ? rawMime : 'image/png';
    if (!img?.data) return { ok: false, status: 'unavailable' };

    const dataUrl = `data:${safeMime};base64,${img.data}`;
    const cleanPrompt = prompt.trim().slice(0, 90) || 'AI illustration';
    return {
      ok: true,
      visual: {
        id: makeVisualId(`ai_${cleanPrompt}_${Date.now()}`),
        title: cleanPrompt,
        imageUrl: dataUrl,
        thumbnailUrl: dataUrl,
        sourceUrl: '',
        sourceLabel: 'NEXORA AI',
        attribution: 'AI-generated illustration (NEXORA AI)',
        isAiGenerated: true,
        alt: cleanPrompt,
      },
    };
  } catch (err) {
    console.warn(
      '[NEXORA AI Image Gen] failed:',
      err instanceof Error ? err.message : 'unknown error',
    );
    return { ok: false, status: 'unavailable' };
  }
}

export function getVisualStatusNotice(
  status: Exclude<AiVisualStatus, 'ok' | 'none'>,
  language: string,
  hasReferencePhoto: boolean,
): string {
  const base = (language || 'en').trim().toLowerCase().split(/[-_]/)[0];
  if (status === 'generation_not_configured') {
    if (base === 'sw') {
      return hasReferencePhoto
        ? 'Uzalishaji wa picha mpya za AI haujawashwa kwenye seva hii. Badala yake, nimekuonyesha picha halisi ya marejeleo yenye chanzo.'
        : 'Uzalishaji wa picha mpya za AI haujawashwa kwenye seva hii (unahitaji huduma ya kulipia ya Gemini image generation). Jaribu kuuliza picha halisi ya marejeleo au pakia picha yako nichambue.';
    }
    if (base === 'fr') {
      return hasReferencePhoto
        ? 'La génération d’images IA n’est pas activée sur ce serveur. Voici une photo réelle de référence avec sa source.'
        : 'La génération d’images IA n’est pas activée sur ce serveur (nécessite une clé payante Gemini image generation). Vous pouvez demander une photo de référence ou envoyer votre image à analyser.';
    }
    return hasReferencePhoto
      ? 'AI image generation is not enabled on this server, so I attached a real reference photo with source attribution instead.'
      : 'AI image generation is not enabled on this server (it requires a paid Gemini image-generation key). You can ask for a real reference photo or upload an image for me to analyze.';
  }

  if (base === 'sw') {
    return 'Huduma ya kutafuta picha haipatikani kwa muda huu. Tafadhali jaribu tena baadaye.';
  }
  if (base === 'fr') {
    return 'Le service de recherche d’images est temporairement indisponible. Réessayez dans un instant.';
  }
  return 'Image lookup service is temporarily unavailable. Please try again shortly.';
}
