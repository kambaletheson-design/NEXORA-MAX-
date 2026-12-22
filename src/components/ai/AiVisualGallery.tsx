import { useState } from 'react';
import { ExternalLink, ImageOff, Maximize2, X } from 'lucide-react';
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
    };
  }
  if (base === 'fr') {
    return {
      source: 'Source',
      preview: 'Agrandir l’image',
      close: 'Fermer',
      openSource: 'Voir la source',
      unavailable: 'Image indisponible',
    };
  }
  return {
    source: 'Source',
    preview: 'Preview image',
    close: 'Close preview',
    openSource: 'Open source',
    unavailable: 'Image unavailable',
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

export function AiImageLightbox({
  src,
  alt,
  title,
  attribution,
  sourceUrl,
  sourceLabel,
  language,
  onClose,
}: {
  src: string;
  alt: string;
  title?: string;
  attribution?: string;
  sourceUrl?: string;
  sourceLabel?: string;
  language?: string;
  onClose: () => void;
}) {
  const labels = getVisualLabels(language);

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
            {(attribution || sourceLabel) && (
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {sourceLabel ? `${sourceLabel}` : ''}
                {sourceLabel && attribution ? ' · ' : ''}
                {attribution || ''}
              </p>
            )}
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
          <img
            src={src}
            alt={alt}
            referrerPolicy="no-referrer"
            className="max-w-full max-h-[75dvh] object-contain rounded-lg"
          />
        </div>
      </div>
    </div>
  );
}

export function AiVisualGallery({ visuals, language }: AiVisualGalleryProps) {
  const labels = getVisualLabels(language);
  const [failedIds, setFailedIds] = useState<Set<string>>(() => new Set());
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
          const failed = failedIds.has(item.id) || !isSafeHttpUrl(item.thumbnailUrl);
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
                  <img
                    src={item.thumbnailUrl}
                    alt={item.alt || item.title}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    onError={() =>
                      setFailedIds((prev) => {
                        const next = new Set(prev);
                        next.add(item.id);
                        return next;
                      })
                    }
                    className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                  />
                  <span
                    aria-hidden="true"
                    className="absolute bottom-2 end-2 w-8 h-8 rounded-lg bg-slate-950/70 text-white inline-flex items-center justify-center opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                  </span>
                </button>
              )}

              <figcaption className="px-3 py-2 space-y-0.5 text-[11px] leading-snug">
                <p className="font-medium text-slate-800 dark:text-slate-100 truncate">
                  {item.title}
                </p>
                <div className="flex items-center justify-between gap-2 text-slate-500 dark:text-slate-400">
                  <span className="truncate">
                    {labels.source}: {item.sourceLabel}
                    {item.license ? ` · ${item.license}` : ''}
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
            isSafeHttpUrl(activeVisual.imageUrl)
              ? activeVisual.imageUrl
              : activeVisual.thumbnailUrl
          }
          alt={activeVisual.alt || activeVisual.title}
          title={activeVisual.title}
          attribution={activeVisual.attribution}
          sourceUrl={activeVisual.sourceUrl}
          sourceLabel={activeVisual.sourceLabel}
          language={language}
          onClose={() => setActiveVisual(null)}
        />
      )}
    </>
  );
}
