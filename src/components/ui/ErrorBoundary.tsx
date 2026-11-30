import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { performanceMonitor } from '../../lib/performanceMonitor';
import { getFriendlyErrorMessage, logDevError } from '../../lib/friendlyError';

interface State {
  hasError: boolean;
  message: string;
}

function getBoundaryLabels(): { title: string; reload: string } {
  const lang =
    (typeof document !== 'undefined' && document.documentElement?.lang) || 'sw';
  if (lang.toLowerCase().startsWith('sw')) {
    return {
      title: 'Ukurasa Unahitaji Kuwashwa Upya',
      reload: 'Fungua Tena Eneo la Kazi',
    };
  }
  return {
    title: 'Workspace Recovery Needed',
    reload: 'Reload Workspace',
  };
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    const message = getFriendlyErrorMessage(error);
    return { hasError: true, message };
  }

  componentDidCatch(error: Error) {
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
                this.setState({ hasError: false, message: '' });
                window.location.href = '/';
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
