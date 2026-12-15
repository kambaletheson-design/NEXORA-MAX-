import { useEffect, useState } from 'react';
import { sendEmailVerification } from 'firebase/auth';
import { useTranslation } from 'react-i18next';
import { AlertCircle, CheckCircle2, Globe, LogOut, MailCheck, RefreshCw } from 'lucide-react';
import { auth } from '../lib/firebase';
import { getFriendlyAuthErrorMessage } from '../lib/friendlyError';
import { useAuth } from '../contexts/AuthContext';
import { LANGUAGE_OPTIONS, type SupportedLanguage } from '../types/domain';

function mapVerifyError(err: unknown, _fallbackMessage: string): string {
  return getFriendlyAuthErrorMessage(err).message;
}

export function VerifyEmailPage() {
  const { t } = useTranslation();
  const { user, language, changeLanguage, refreshAuthUser, logout } = useAuth();
  const [notice, setNotice] = useState<string | null>(() => {
    const status = sessionStorage.getItem('nexora_verify_status');
    if (status === 'sent') {
      sessionStorage.removeItem('nexora_verify_status');
      return t('auth.verifySent');
    }
    return null;
  });
  const [error, setError] = useState<string | null>(() => {
    const status = sessionStorage.getItem('nexora_verify_status');
    if (status === 'rate_limited') {
      sessionStorage.removeItem('nexora_verify_status');
      return t('auth.verifyRateLimited');
    }
    if (status === 'send_failed') {
      sessionStorage.removeItem('nexora_verify_status');
      return t('auth.verifySendFailed');
    }
    return null;
  });
  const [busy, setBusy] = useState(false);
  const [resendCooldownSec, setResendCooldownSec] = useState(0);

  useEffect(() => {
    if (resendCooldownSec <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldownSec((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldownSec]);

  useEffect(() => {
    let active = true;
    const silentCheck = async () => {
      if (!active || document.visibilityState !== 'visible' || !auth.currentUser) return;
      try {
        await auth.currentUser.reload();
        if (active && auth.currentUser?.emailVerified) {
          await refreshAuthUser();
        }
      } catch {
        // Silent background check; user can still click manual verify button
      }
    };

    const onFocus = () => {
      void silentCheck();
    };
    const interval = window.setInterval(() => {
      void silentCheck();
    }, 6000);

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [refreshAuthUser]);

  const handleResend = async () => {
    if (resendCooldownSec > 0) return;
    const targetUser = auth.currentUser ?? user;
    if (!targetUser) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      auth.languageCode = language;
      await sendEmailVerification(targetUser);
      setNotice(t('auth.verifySent'));
      setResendCooldownSec(45);
    } catch (err) {
      setError(mapVerifyError(err, t('common.errorOccurred')));
    } finally {
      setBusy(false);
    }
  };

  const handleCheck = async () => {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const verified = await refreshAuthUser();
      if (!verified) {
        setError(t('auth.notVerifiedYet'));
      }
    } catch (err) {
      setError(mapVerifyError(err, t('common.errorOccurred')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
      <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 space-y-5">
        <div className="flex items-center justify-between gap-3">
          <div className="w-11 h-11 rounded-lg bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-400 flex items-center justify-center">
            <MailCheck className="w-6 h-6" />
          </div>
          <div className="relative inline-flex items-center">
            <Globe className="w-3.5 h-3.5 text-slate-500 absolute start-2.5 pointer-events-none" />
            <select
              aria-label={t('common.language')}
              value={language}
              onChange={(e) => void changeLanguage(e.target.value as SupportedLanguage)}
              className="ps-8 pe-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium"
            >
              {LANGUAGE_OPTIONS.map((opt) => (
                <option key={opt.code} value={opt.code}>
                  {opt.nativeName}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div>
          <h1 className="text-xl font-display font-bold text-slate-900 dark:text-slate-100">
            {t('auth.verifyTitle')}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-1.5 leading-relaxed">
            {t('auth.verifyBody')}
          </p>
          <p className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-2">
            {user?.email}
          </p>
        </div>

        {notice && (
          <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{notice}</span>
          </div>
        )}

        {error && (
          <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div className="space-y-2.5 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleCheck()}
            className="w-full min-h-[44px] flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-sm font-medium hover:bg-slate-800 dark:hover:bg-teal-700 transition-colors disabled:opacity-50"
          >
            <RefreshCw className="w-4 h-4" />
            <span>{t('auth.checkVerify')}</span>
          </button>

          <button
            type="button"
            disabled={busy || resendCooldownSec > 0}
            onClick={() => void handleResend()}
            className="w-full min-h-[44px] py-2.5 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
          >
            {resendCooldownSec > 0
              ? t('auth.resendCooldown', { seconds: resendCooldownSec })
              : t('auth.resendVerify')}
          </button>

          <button
            type="button"
            onClick={() => void logout()}
            className="w-full min-h-[44px] flex items-center justify-center gap-2 py-2 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{t('common.signOut')}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
