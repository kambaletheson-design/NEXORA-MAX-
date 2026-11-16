import { useEffect, useState } from 'react';
import {
  getRedirectResult,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
} from 'firebase/auth';
import { Link, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  ArrowLeft,
  Eye,
  EyeOff,
  Globe,
  Lock,
  LogOut,
  Mail,
  Moon,
  ShieldAlert,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import {
  auth,
  authPersistencePromise,
  firebaseProjectInfo,
  googleProvider,
} from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { verifyAdminSessionServer } from '../services/adminService';
import { LANGUAGE_OPTIONS, type SupportedLanguage } from '../types/domain';

const adminLoginSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address.'),
  password: z.string().min(6, 'Password must be at least 6 characters.'),
});

type AdminLoginFormValues = z.infer<typeof adminLoginSchema>;

function mapAdminLoginError(err: unknown, fallback: string): string {
  const code = (err as { code?: string })?.code || '';
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/invalid-login-credentials') {
    return `Invalid administrator email or password (${code}).`;
  }
  if (code === 'auth/user-not-found') {
    return 'No administrator account exists for this email address (auth/user-not-found).';
  }
  if (code === 'auth/too-many-requests') {
    return 'Too many authentication attempts. Please wait a minute and try again (auth/too-many-requests).';
  }
  if (code === 'auth/user-disabled') {
    return 'This account has been disabled in Firebase Authentication (auth/user-disabled).';
  }
  if (code === 'auth/popup-closed-by-user') {
    return 'Google sign-in popup was closed before completing.';
  }
  if (code === 'auth/unauthorized-domain') {
    return `Domain "${window.location.hostname}" is not authorized in Firebase project "${firebaseProjectInfo.projectId}" (auth/unauthorized-domain).`;
  }
  if (code === 'auth/network-request-failed') {
    return 'Network error occurred while contacting Firebase Authentication.';
  }
  const msg = err instanceof Error ? err.message : fallback;
  return code ? `${msg} (${code})` : msg;
}

export function AdminLoginPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    user,
    emailVerified,
    isAdmin,
    adminReady,
    businesses,
    theme,
    toggleTheme,
    language,
    changeLanguage,
    logout,
  } = useAuth();

  const [busy, setBusy] = useState(false);
  const [checkingServer, setCheckingServer] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const form = useForm<AdminLoginFormValues>({
    resolver: zodResolver(adminLoginSchema),
    defaultValues: { email: '', password: '' },
  });

  // Handle Google Redirect flow if browser fell back to redirect
  useEffect(() => {
    let active = true;
    getRedirectResult(auth)
      .then((res) => {
        if (active && res?.user) {
          setCheckingServer(true);
        }
      })
      .catch((err) => {
        if (active) {
          setError(mapAdminLoginError(err, t('common.errorOccurred')));
        }
      });
    return () => {
      active = false;
    };
  }, [t]);

  // Verify admin authorization with backend when signed in
  useEffect(() => {
    let active = true;
    if (!user || !emailVerified || !adminReady) return;

    if (!isAdmin) {
      setCheckingServer(false);
      return;
    }

    setCheckingServer(true);
    void verifyAdminSessionServer()
      .then((check) => {
        if (!active) return;
        if (check.authorized) {
          navigate('/admin', { replace: true });
        } else {
          setError(check.error || t('admin.accessDeniedBody'));
        }
      })
      .finally(() => {
        if (active) setCheckingServer(false);
      });

    return () => {
      active = false;
    };
  }, [user, emailVerified, isAdmin, adminReady, navigate, t]);

  const handleEmailSignIn = async (values: AdminLoginFormValues) => {
    setError(null);
    setBusy(true);
    try {
      await authPersistencePromise;
      const cred = await signInWithEmailAndPassword(auth, values.email.trim(), values.password);
      await cred.user.getIdToken(true);
      const check = await verifyAdminSessionServer();
      if (!check.authorized) {
        setError(check.error || t('admin.accessDeniedBody'));
        return;
      }
      navigate('/admin', { replace: true });
    } catch (err) {
      setError(mapAdminLoginError(err, t('common.errorOccurred')));
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setBusy(true);
    try {
      await authPersistencePromise;
      try {
        const cred = await signInWithPopup(auth, googleProvider);
        await cred.user.getIdToken(true);
        const check = await verifyAdminSessionServer();
        if (!check.authorized) {
          setError(check.error || t('admin.accessDeniedBody'));
          return;
        }
        navigate('/admin', { replace: true });
      } catch (popupErr) {
        const code = (popupErr as { code?: string })?.code || '';
        if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
          await signInWithRedirect(auth, googleProvider);
          return;
        }
        throw popupErr;
      }
    } catch (err) {
      setError(mapAdminLoginError(err, t('common.errorOccurred')));
    } finally {
      setBusy(false);
    }
  };

  // Signed-in non-admin view
  if (user && emailVerified && adminReady && !isAdmin) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col justify-center items-center p-6">
        <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-7 space-y-5">
          <div className="w-11 h-11 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 flex items-center justify-center">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-display font-bold">{t('admin.accessDeniedTitle')}</h1>
            <p className="text-sm text-slate-600 dark:text-slate-300 mt-1.5 leading-relaxed">
              {t('admin.accessDeniedBody')}
            </p>
            <div className="mt-3 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-600 dark:text-slate-300">
              {user.email}
            </div>
          </div>

          <div className="space-y-2.5 pt-1">
            {businesses.length > 0 && (
              <button
                type="button"
                onClick={() => navigate('/dashboard')}
                className="w-full py-2.5 px-4 rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-sm font-medium hover:bg-slate-800 dark:hover:bg-teal-700 transition-colors"
              >
                {t('admin.returnWorkspace')}
              </button>
            )}
            <button
              type="button"
              onClick={() => void logout()}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              <LogOut className="w-4 h-4" />
              <span>{t('admin.switchAccount')}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Top Bar */}
      <header className="h-16 px-4 sm:px-8 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-md bg-slate-900 dark:bg-teal-600 text-white flex items-center justify-center font-display font-bold text-sm">
            N
          </div>
          <span className="font-display font-bold text-base tracking-tight">NEXORA MAX</span>
          <span className="text-slate-300 dark:text-slate-700">/</span>
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {t('admin.portalName')}
          </span>
        </div>

        <div className="flex items-center gap-2">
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

          <button
            type="button"
            onClick={toggleTheme}
            className="w-9 h-9 flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            aria-label={theme === 'dark' ? t('common.lightMode') : t('common.darkMode')}
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Main Auth Box */}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8 space-y-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-900 text-xs font-medium text-teal-700 dark:text-teal-300">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{t('admin.portalName')}</span>
            </div>
            <h1 className="text-2xl font-display font-bold tracking-tight">
              {t('admin.loginTitle')}
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
              {t('admin.loginSubtitle')}
            </p>
          </div>

          {checkingServer && (
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300">
              {t('admin.verifyingSession')}
            </div>
          )}

          {error && (
            <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="button"
            disabled={busy || checkingServer}
            onClick={() => void handleGoogleSignIn()}
            className="w-full flex items-center justify-center gap-2.5 py-2.5 px-4 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
              />
              <path
                fill="#34A853"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              />
              <path
                fill="#FBBC05"
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
              />
              <path
                fill="#EA4335"
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
              />
            </svg>
            <span>{t('admin.continueGoogle')}</span>
          </button>

          <div className="relative flex items-center justify-center">
            <span className="h-px w-full bg-slate-200 dark:bg-slate-800" />
            <span className="px-3 text-xs text-slate-400 bg-white dark:bg-slate-900 whitespace-nowrap">
              {t('auth.orEmail')}
            </span>
            <span className="h-px w-full bg-slate-200 dark:bg-slate-800" />
          </div>

          <form onSubmit={form.handleSubmit(handleEmailSignIn)} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {t('admin.signInEmail')}
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  autoComplete="email"
                  {...form.register('email')}
                  placeholder="admin@nexoramaxi.com"
                  className="w-full ps-9 pe-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>
              {form.formState.errors.email && (
                <p className="text-xs text-red-600 mt-1">{form.formState.errors.email.message}</p>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {t('admin.signInPassword')}
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  {...form.register('password')}
                  className="w-full ps-9 pe-10 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label="Toggle password visibility"
                  className="absolute end-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {form.formState.errors.password && (
                <p className="text-xs text-red-600 mt-1">{form.formState.errors.password.message}</p>
              )}
            </div>

            <button
              type="submit"
              disabled={busy || checkingServer}
              className="w-full py-2.5 px-4 rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-sm font-medium hover:bg-slate-800 dark:hover:bg-teal-700 transition-colors disabled:opacity-50"
            >
              {busy ? '...' : t('admin.signInBtn')}
            </button>
          </form>

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {t('admin.ownerOnlyNotice')}
            </p>
            <Link
              to="/auth"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{t('admin.backToApp')}</span>
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
