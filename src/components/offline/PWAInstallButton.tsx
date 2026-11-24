import { Check, Download } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { usePWAInstall } from '../../hooks/usePWAInstall';

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation();
  const { canInstall, isInstalled, promptInstall } = usePWAInstall();

  if (isInstalled) {
    if (compact) return null;
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
        <Check className="w-3.5 h-3.5" />
        <span>{t('offline.pwaInstalled')}</span>
      </span>
    );
  }

  if (!canInstall) return null;

  return (
    <button
      type="button"
      onClick={() => void promptInstall()}
      className="inline-flex items-center gap-1.5 px-3 h-9 sm:h-10 rounded-xl border border-teal-600/30 bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300 hover:bg-teal-100 dark:hover:bg-teal-950/70 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
    >
      <Download className="w-3.5 h-3.5 shrink-0" />
      <span>{t('offline.installAppBtn')}</span>
    </button>
  );
}
