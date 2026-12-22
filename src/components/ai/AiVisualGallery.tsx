import { useState } from 'react';
import { ExternalLink, ImageOff, Info, Maximize2, Sparkles, X } from 'lucide-react';
import type { AiVisualAttachment } from '../../../shared/aiVisualTypes';

interface AiVisualGalleryProps {
  visuals: AiVisualAttachment[];
  language?: string;
}

function getVisualLabels(language?: string) {
  const base = (language || 'en').trim().toLowerCase().split(/[-_]/)[0];
  if (base === 'sw') {
    return {
      source: 'Chanzo',
      preview: 'Angalia picha kubwa',
      close: 'Funga picha',
      openSource: 'Fungua chanzo',
      unavailable: 'Picha haikupatikana',
      realPhoto: 'Picha halisi',
      aiGenerated: 'Imetengenezwa na AI',
      loading: 'Inapakia picha...',
    };
  }
  if (base === 'fr') {
    return {
      source: 'Source',
      preview: 'Agrandir l’image',
      close: 'Fermer',
      openSource: 'Voir la source',
      unavailable: 'Image indisponible',
      realPhoto: 'Photo réelle',
      aiGenerated: 'Générée par IA',
      loading: 'Chargement...',
    };
  }
  return {
    source: 'Source',
    preview: 'Preview image',
    close: 'Close preview',
    openSource: 'Open source',
    unavailable: 'Image unavailable',
    realPhoto: 'Real photo',
    aiGenerated: 'AI-generated',
    loading: 'Loading image...',
  };
}

function isSafeHttpUrl(raw?: string): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function isSafeDisplayImageUrl(raw: string | undefined, isAiGenerated: boolean): boolean {
  if (!raw) return false;
  if (isSafeHttpUrl(raw)) return true;
  if (
    isAiGenerated &&
    /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=\r\n]+$/.test(raw)
  ) {
    return true;
  }
  return false;
}

export function AiVisualNotice({ notice }: { notice?: string }) {
  if (!notice) return null;
  return (
    <div className="flex items-start gap-2 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
      <Info className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0 mt-0.5" aria-hidden="true" />
      <span>{notice}</span>
    </div>
  );
}

export function AiImageLightbox({
  src,
  alt,
  title,
  attribution,
  sourceUrl,
  sourceLabel,
  isAiGenerated = false,
  language,
  onClose,
}: {
  src: string;
  alt: string;
  title?: string;
  attribution?: string;
  sourceUrl?: string;
  sourceLabel?: string;
  isAiGenerated?: boolean;
  language?: string;
  onClose: () => void;
}) {
  const labels = getVisualLabels(language);
  const safeSrc = isSafeDisplayImageUrl(src, isAiGenerated);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title || alt}
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-4xl max-h-[90dvh] flex flex-col bg-white dark:bg-slate-900 rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-700 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              {title || alt}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {isAiGenerated ? labels.aiGenerated : labels.realPhoto}
              {sourceLabel ? ` · ${sourceLabel}` : ''}
              {attribution ? ` · ${attribution}` : ''}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {sourceUrl && isSafeHttpUrl(sourceUrl) && (
              <a
                href={sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>{labels.openSource}</span>
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={labels.close}
              className="w-9 h-9 rounded-lg inline-flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 bg-slate-950 flex items-center justify-center p-2 sm:p-4 overflow-auto">
          {safeSrc ? (
            <img
              src={src}
              alt={alt}
              referrerPolicy="no-referrer"
              className="max-w-full max-h-[75dvh] object-contain rounded-lg"
            />
          ) : (
            <div className="flex flex-col items-center gap-2 text-slate-400 py-12">
              <ImageOff className="w-6 h-6" />
              <span className="text-xs">{labels.unavailable}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function AiVisualGallery({ visuals, language }: AiVisualGalleryProps) {
  const labels = getVisualLabels(language);
  const [failedIds, setFailedIds] = useState<Set<string>>(() => new Set());
  const [loadedIds, setLoadedIds] = useState<Set<string>>(() => new Set());
  const [activeVisual, setActiveVisual] = useState<AiVisualAttachment | null>(null);

  if (!visuals || visuals.length === 0) return null;

  return (
    <>
      <div
        className={`grid gap-2.5 pt-1 ${
          visuals.length === 1 ? 'grid-cols-1 max-w-md' : 'grid-cols-1 sm:grid-cols-2'
        }`}
      >
        {visuals.map((item) => {
          const validThumb = isSafeDisplayImageUrl(item.thumbnailUrl, item.isAiGenerated);
          const failed = failedIds.has(item.id) || !validThumb;
          const loaded = loadedIds.has(item.id);
          const safeSource = isSafeHttpUrl(item.sourceUrl) ? item.sourceUrl : null;

          return (
            <figure
              key={item.id}
              className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 overflow-hidden"
            >
              {failed ? (
                <div className="aspect-[16/10] w-full flex flex-col items-center justify-center gap-1.5 text-slate-400 dark:text-slate-500 p-4 text-center">
                  <ImageOff className="w-5 h-5" />
                  <span className="text-xs font-medium">{labels.unavailable}</span>
                  <span className="text-[11px] truncate max-w-full">{item.title}</span>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setActiveVisual(item)}
                  aria-label={`${labels.preview}: ${item.title}`}
                  className="group relative block w-full aspect-[16/10] bg-slate-100 dark:bg-slate-900 overflow-hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87]"
                >
                  {!loaded && (
                    <div
                      aria-hidden="true"
                      className="absolute inset-0 flex items-center justify-center bg-slate-200/70 dark:bg-slate-800/70 animate-pulse motion-reduce:animate-none"
                    >
                      <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        {labels.loading}
                      </span>
                    </div>
                  )}
                  <img
                    src={item.thumbnailUrl}
                    alt={item.alt || item.title}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    onLoad={() =>
                      setLoadedIds((prev) => {
                        const next = new Set(prev);
                        next.add(item.id);
                        return next;
                      })
                    }
                    onError={() =>
                      setFailedIds((prev) => {
                        const next = new Set(prev);
                        next.add(item.id);
                        return next;
                      })
                    }
                    className={`w-full h-full object-cover transition-all duration-200 group-hover:scale-[1.03] ${
                      loaded ? 'opacity-100' : 'opacity-0'
                    }`}
                  />
                  <span
                    aria-hidden="true"
                    className="absolute bottom-2 end-2 w-8 h-8 rounded-lg bg-slate-950/70 text-white inline-flex items-center justify-center opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                  </span>
                </button>
              )}

              <figcaption className="px-3 py-2 space-y-1 text-[11px] leading-snug">
                <p className="font-medium text-slate-800 dark:text-slate-100 truncate">
                  {item.title}
                </p>
                <div className="flex items-center justify-between gap-2 text-slate-500 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1 truncate">
                    {item.isAiGenerated && (
                      <Sparkles className="w-3 h-3 text-[#079B87] dark:text-teal-400 shrink-0" aria-hidden="true" />
                    )}
                    <span className="truncate">
                      {item.isAiGenerated ? labels.aiGenerated : labels.realPhoto}
                      {' · '}
                      {item.sourceLabel}
                      {item.license ? ` (${item.license})` : ''}
                    </span>
                  </span>
                  {safeSource && (
                    <a
                      href={safeSource}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[#079B87] dark:text-teal-400 hover:underline whitespace-nowrap shrink-0"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>{labels.openSource}</span>
                    </a>
                  )}
                </div>
              </figcaption>
            </figure>
          );
        })}
      </div>

      {activeVisual && (
        <AiImageLightbox
          src={
            isSafeDisplayImageUrl(activeVisual.imageUrl, activeVisual.isAiGenerated)
              ? activeVisual.imageUrl
              : activeVisual.thumbnailUrl
          }
          alt={activeVisual.alt || activeVisual.title}
          title={activeVisual.title}
          attribution={activeVisual.attribution}
          sourceUrl={activeVisual.sourceUrl}
          sourceLabel={activeVisual.sourceLabel}
          isAiGenerated={activeVisual.isAiGenerated}
          language={language}
          onClose={() => setActiveVisual(null)}
        />
      )}
    </>
  );
}
