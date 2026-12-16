import { useState } from 'react';
import { Check, Copy, ExternalLink, RefreshCw, ShieldAlert } from 'lucide-react';
import {
  copyChromeSiteSettingsUrl,
  getChromeSiteSettingsUrl,
} from '../../services/dailyNotificationService';

interface ChromeSiteSettingsButtonProps {
  origin?: string;
  compact?: boolean;
  onRecheck?: () => void;
}

/**
 * Rendered when Notification.permission is 'denied'.
 * Note: Android Chrome blocks web pages from directly navigating to chrome://settings
 * URLs or system intent settings activities. Tapping this button copies the exact
 * siteDetails URL for this origin and shows guided steps for Chrome & Android TWA.
 */
export function ChromeSiteSettingsButton({
  origin,
  compact = false,
  onRecheck,
}: ChromeSiteSettingsButtonProps) {
  const [guideOpen, setGuideOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const resolvedOrigin =
    origin?.trim() ||
    (typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://nexora-max-ebon.vercel.app');
  const settingsUrl = getChromeSiteSettingsUrl(resolvedOrigin);
  const hostLabel = (() => {
    try {
      return new URL(resolvedOrigin).host;
    } catch {
      return resolvedOrigin;
    }
  })();

  const handleOpenSettingsGuide = async () => {
    setGuideOpen(true);
    const result = await copyChromeSiteSettingsUrl(resolvedOrigin);
    if (result.copied) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 3000);
    }
  };

  const handleCopyOnly = async () => {
    const result = await copyChromeSiteSettingsUrl(resolvedOrigin);
    if (result.copied) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 3000);
    }
  };

  return (
    <div className={compact ? 'space-y-2 w-full' : 'space-y-2.5 w-full sm:w-auto'}>
      <button
        type="button"
        onClick={() => void handleOpenSettingsGuide()}
        className={
          compact
            ? 'inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold whitespace-nowrap transition-colors'
            : 'inline-flex items-center justify-center gap-2 px-4 min-h-[44px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-xs transition-colors whitespace-nowrap'
        }
      >
        <ExternalLink className={compact ? 'w-3.5 h-3.5 shrink-0' : 'w-4 h-4 shrink-0'} />
        <span>Ruhusu Arifa kwenye Chrome</span>
      </button>

      {guideOpen && (
        <div
          role="region"
          aria-label="Ruhusu Arifa kwenye Chrome"
          className="rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/80 dark:bg-rose-950/30 p-3 text-[11px] leading-relaxed text-slate-800 dark:text-slate-100 space-y-2 max-w-xl"
        >
          <div className="flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <div className="space-y-1 min-w-0">
              <p className="font-semibold text-rose-900 dark:text-rose-200">
                Chrome inazuia tovuti kufungua <code>chrome://</code> moja kwa moja.
              </p>
              <p className="text-slate-700 dark:text-slate-300">
                {copied
                  ? 'Kiungo cha mipangilio ya tovuti kimenakiliwa. Kibandike kwenye Chrome ili kuruhusu arifa:'
                  : 'Nakili kiungo hiki na ukibandike kwenye Chrome ili kuruhusu arifa:'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 rounded-lg border border-rose-200 dark:border-rose-800/80 bg-white dark:bg-slate-900 px-2.5 py-2">
            <code className="flex-1 min-w-0 truncate font-mono text-[10px] sm:text-[11px] text-slate-800 dark:text-slate-100 select-all">
              {settingsUrl}
            </code>
            <button
              type="button"
              onClick={() => void handleCopyOnly()}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-[10px] font-semibold shrink-0"
            >
              {copied ? (
                <>
                  <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                  <span>Imenakiliwa</span>
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" />
                  <span>Nakili</span>
                </>
              )}
            </button>
          </div>

          <ol className="list-decimal ps-4 space-y-1 text-slate-700 dark:text-slate-300">
            <li>
              Fungua <strong>Chrome</strong> &rarr; <strong>Settings</strong> &rarr;{' '}
              <strong>Site settings</strong> &rarr; <strong>Notifications</strong> &rarr; chagua{' '}
              <span className="font-mono font-semibold">{hostLabel}</span> &rarr;{' '}
              <strong>Allow</strong>.
            </li>
            <li>
              Kwa app ya Android (TWA): <strong>Settings</strong> &rarr; <strong>Apps</strong>{' '}
              &rarr; <strong>NEXORA MAX</strong> &rarr; <strong>Notifications</strong> &rarr;{' '}
              <strong>Allow</strong>.
            </li>
            <li>Rudi kwenye app hii ili mfumo utambue ruhusa mpya kiotomatiki.</li>
          </ol>

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            {onRecheck && (
              <button
                type="button"
                onClick={onRecheck}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#079B87] hover:bg-[#067F6F] text-white text-[11px] font-semibold"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Angalia Tena</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setGuideOpen(false)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-[11px] font-medium hover:bg-white/60 dark:hover:bg-slate-800"
            >
              Funga
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
