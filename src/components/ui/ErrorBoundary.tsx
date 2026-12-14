import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import i18n from '../../lib/i18n';
import { performanceMonitor } from '../../lib/performanceMonitor';
import { getFriendlyErrorMessage, logDevError } from '../../lib/friendlyError';
import { isChunkLoadError, triggerChunkReloadOnce } from '../../lib/lazyWithRetry';
import { tryParseSupportedLanguage, type SupportedLanguage } from '../../types/domain';

interface State {
  hasError: boolean;
  message: string;
  isChunkError: boolean;
}

const BOUNDARY_FALLBACKS: Record<SupportedLanguage, { title: string; reload: string }> = {
  en: { title: 'Workspace Recovery Needed', reload: 'Reload Workspace' },
  sw: { title: 'Ukurasa Unahitaji Kuwashwa Upya', reload: 'Fungua Tena Eneo la Kazi' },
  fr: { title: 'Récupération de l’espace requise', reload: 'Recharger l’espace de travail' },
  ar: { title: 'يلزم استعادة مساحة العمل', reload: 'إعادة تحميل مساحة العمل' },
  es: { title: 'Se necesita recuperar el espacio de trabajo', reload: 'Recargar espacio de trabajo' },
  pt: { title: 'Recuperação necessária', reload: 'Recarregar espaço de trabalho' },
  de: { title: 'Wiederherstellung erforderlich', reload: 'Arbeitsbereich neu laden' },
  zh: { title: '需要恢复工作区', reload: '重新加载工作区' },
  ja: { title: 'ワークスペースの復元が必要です', reload: 'ワークスペースを再読み込み' },
  hi: { title: 'वर्कस्पेस रिकवरी आवश्यक है', reload: 'वर्कस्पेस पुनः लोड करें' },
  it: { title: 'Ripristino spazio di lavoro necessario', reload: 'Ricarica spazio di lavoro' },
  ru: { title: 'Требуется восстановление рабочего пространства', reload: 'Перезагрузить рабочее пространство' },
  tr: { title: 'Çalışma Alanı Kurtarma Gerekli', reload: 'Çalışma Alanını Yenile' },
  id: { title: 'Pemulihan Ruang Kerja Diperlukan', reload: 'Muat Ulang Ruang Kerja' },
  ko: { title: '작업 공간 복구가 필요합니다', reload: '작업 공간 새로고침' },
};

function getResolvedLanguage(): SupportedLanguage {
  const docLang = typeof document !== 'undefined' ? document.documentElement?.lang : undefined;
  return tryParseSupportedLanguage(i18n.language || docLang) ?? 'en';
}

function getBoundaryLabels(): { title: string; reload: string } {
  const resolved = getResolvedLanguage();
  const fallback = BOUNDARY_FALLBACKS[resolved] || BOUNDARY_FALLBACKS.en;
  if (i18n.hasResourceBundle(resolved, 'translation')) {
    return {
      title: i18n.t('errors.boundaryTitle', { defaultValue: fallback.title }),
      reload: i18n.t('errors.boundaryReload', { defaultValue: fallback.reload }),
    };
  }
  return fallback;
}

function getChunkErrorMessage(): string {
  const lang = getResolvedLanguage();
  if (lang === 'sw') {
    return 'Ukurasa huu umesasishwa au muunganisho ulikatika kidogo. Tafadhali bonyeza kitufe hapa chini kuupakia upya.';
  }
  if (lang === 'fr') {
    return 'Cette page a été mise à jour ou la connexion a été interrompue. Cliquez ci-dessous pour la recharger.';
  }
  return 'This page was updated or temporarily interrupted while loading. Please reload to continue.';
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '', isChunkError: false };
  }

  static getDerivedStateFromError(error: Error): State {
    const chunkError = isChunkLoadError(error);
    const message = chunkError ? getChunkErrorMessage() : getFriendlyErrorMessage(error);
    return { hasError: true, message, isChunkError: chunkError };
  }

  componentDidCatch(error: Error) {
    if (isChunkLoadError(error)) {
      const online = typeof navigator === 'undefined' || navigator.onLine !== false;
      if (online && triggerChunkReloadOnce()) {
        return;
      }
    }
    logDevError('react_error_boundary', error);
    performanceMonitor.recordCrash('react_error_boundary', getFriendlyErrorMessage(error));
  }

  render() {
    if (this.state.hasError) {
      const labels = getBoundaryLabels();
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
          <div className="max-w-lg w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8">
            <div className="flex items-center gap-3 text-red-600 dark:text-red-400 mb-4">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                {labels.title}
              </h1>
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed mb-6 break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => {
                const isChunkError = this.state.isChunkError;
                this.setState({ hasError: false, message: '', isChunkError: false });
                if (isChunkError) {
                  window.location.reload();
                } else {
                  window.location.href = '/';
                }
              }}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-sm font-medium hover:bg-slate-800 dark:hover:bg-slate-200 transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
              {labels.reload}
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
