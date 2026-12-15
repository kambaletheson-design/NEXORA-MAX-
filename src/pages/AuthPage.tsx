import { useEffect, useMemo, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  fetchSignInMethodsForEmail,
  getRedirectResult,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  updateProfile,
} from 'firebase/auth';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Globe,
  Lock,
  Mail,
  MapPin,
  Moon,
  Sun,
  Truck,
  User,
} from 'lucide-react';
import {
  auth,
  authPersistencePromise,
  googleProvider,
} from '../lib/firebase';
import { getFriendlyAuthErrorMessage } from '../lib/friendlyError';
import { useAuth } from '../contexts/AuthContext';
import { FEATURE_FLAGS, VISIBLE_SIGNUP_ROLES } from '../config/featureFlags';
import { upsertUserProfile } from '../services/firestoreService';
import { validatePasswordStrength } from '../../shared/securityHardening';
import {
  LANGUAGE_OPTIONS,
  USER_ROLES,
  type SupportedLanguage,
  type UserRole,
} from '../types/domain';
import authHeroImg from '../assets/images/nexora_auth_architecture_1794678215321.jpg';
import { NexoraLogoMark } from '../components/layout/NexoraLogo';

type AuthMode = 'signin' | 'signup' | 'reset';

interface AuthErrorState {
  message: string;
  code?: string;
  action?: 'signup' | 'signin' | 'reset';
  email?: string;
}

interface SignInFormValues {
  email: string;
  password: string;
}

interface SignUpFormValues {
  fullName: string;
  email: string;
  password: string;
  role: UserRole;
  language: SupportedLanguage;
}

interface ResetFormValues {
  email: string;
}

function mapFirebaseAuthError(
  err: unknown,
  _fallbackMessage: string,
  contextEmail?: string,
): AuthErrorState {
  const friendly = getFriendlyAuthErrorMessage(err);
  const code = friendly.code;
  if (code === 'auth/user-not-found' || code === 'auth/invalid-credential' || code === 'auth/invalid-login-credentials') {
    return {
      code,
      action: 'signup',
      email: contextEmail,
      message: friendly.message,
    };
  }
  if (code === 'auth/wrong-password') {
    return {
      code,
      action: 'reset',
      email: contextEmail,
      message: friendly.message,
    };
  }
  if (code === 'auth/email-already-in-use') {
    return {
      code,
      action: 'signin',
      email: contextEmail,
      message: friendly.message,
    };
  }
  return { code, message: friendly.message };
}

export function AuthPage() {
  const { t } = useTranslation();
  const { theme, toggleTheme, language, changeLanguage } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [mode, setMode] = useState<AuthMode>(() => {
    const param = searchParams.get('mode');
    if (param === 'signup') return 'signup';
    if (param === 'reset') return 'reset';
    return 'signin';
  });
  const [authError, setAuthError] = useState<AuthErrorState | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [showSignInPassword, setShowSignInPassword] = useState(false);
  const [showSignUpPassword, setShowSignUpPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [redirectPending, setRedirectPending] = useState(() =>
    typeof window !== 'undefined' &&
    window.sessionStorage.getItem('nexora_google_redirect_pending') === '1',
  );
  const [resetCooldownSec, setResetCooldownSec] = useState(0);

  const signInSchema = useMemo(
    () =>
      z.object({
        email: z.string().trim().email(t('auth.validEmail')),
        password: z.string().min(6, t('auth.minPassword')),
      }),
    [t],
  );

  const signUpSchema = useMemo(
    () =>
      z.object({
        fullName: z.string().trim().min(2, t('auth.fullNameMin')).max(100),
        email: z.string().trim().email(t('auth.validEmail')),
        password: z
          .string()
          .min(8, t('auth.minSignUpPassword'))
          .max(128)
          .refine((val) => validatePasswordStrength(val).valid, t('auth.passwordRules')),
        role: z.enum([
          'business_owner',
          'employee',
          'farmer',
          'buyer',
          'supplier',
          'driver',
          'logistics_manager',
        ]),
        language: z.enum([
          'en',
          'sw',
          'fr',
          'ar',
          'es',
          'pt',
          'de',
          'zh',
          'ja',
          'hi',
          'it',
          'ru',
          'tr',
          'id',
          'ko',
        ]),
      }),
    [t],
  );

  const resetSchema = useMemo(
    () =>
      z.object({
        email: z.string().trim().email(t('auth.validEmail')),
      }),
    [t],
  );

  useEffect(() => {
    const param = searchParams.get('mode');
    if (param === 'signup' || param === 'reset' || param === 'signin') {
      setMode((prev) => (prev === param ? prev : param));
    }
  }, [searchParams]);

  useEffect(() => {
    if (resetCooldownSec <= 0) return;
    const timer = window.setInterval(() => {
      setResetCooldownSec((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resetCooldownSec]);

  const signInForm = useForm<SignInFormValues>({
    resolver: zodResolver(signInSchema),
    defaultValues: { email: '', password: '' },
  });

  const signUpForm = useForm<SignUpFormValues>({
    resolver: zodResolver(signUpSchema),
    defaultValues: {
      fullName: '',
      email: '',
      password: '',
      role: 'business_owner',
      language,
    },
  });

  useEffect(() => {
    signUpForm.setValue('language', language);
  }, [language, signUpForm]);

  const resetForm = useForm<ResetFormValues>({
    resolver: zodResolver(resetSchema),
    defaultValues: { email: '' },
  });

  const switchMode = (nextMode: AuthMode, prefillEmail?: string) => {
    setAuthError(null);
    setAuthNotice(null);
    const activeEmail =
      prefillEmail ??
      (mode === 'signin'
        ? signInForm.getValues('email').trim()
        : mode === 'signup'
          ? signUpForm.getValues('email').trim()
          : resetForm.getValues('email').trim());
    if (activeEmail) {
      if (nextMode === 'signin') signInForm.setValue('email', activeEmail);
      if (nextMode === 'signup') signUpForm.setValue('email', activeEmail);
      if (nextMode === 'reset') resetForm.setValue('email', activeEmail);
    }
    setMode(nextMode);
    setSearchParams({ mode: nextMode }, { replace: true });
  };

  useEffect(() => {
    let active = true;
    void authPersistencePromise
      .then(() => getRedirectResult(auth))
      .catch((err) => {
        if (active && err) {
          setAuthError(mapFirebaseAuthError(err, t('common.errorOccurred')));
        }
      })
      .finally(() => {
        if (typeof window !== 'undefined') {
          window.sessionStorage.removeItem('nexora_google_redirect_pending');
        }
        if (active) {
          setRedirectPending(false);
        }
      });
    return () => {
      active = false;
    };
  }, [t]);

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setAuthNotice(null);
    setBusy(true);
    try {
      // Invoke signInWithPopup synchronously inside the click gesture so mobile browsers preserve popup activation
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      const isTopLevelWindow = typeof window !== 'undefined' && window.self === window.top;
      if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
        if (isTopLevelWindow) {
          try {
            if (typeof window !== 'undefined') {
              window.sessionStorage.setItem('nexora_google_redirect_pending', '1');
            }
            setRedirectPending(true);
            await signInWithRedirect(auth, googleProvider);
            return;
          } catch (redirectErr) {
            if (typeof window !== 'undefined') {
              window.sessionStorage.removeItem('nexora_google_redirect_pending');
            }
            setRedirectPending(false);
            setAuthError(mapFirebaseAuthError(redirectErr, t('common.errorOccurred')));
            return;
          }
        }
        setAuthError({
          code,
          message: t('auth.popupBlockedIframe'),
        });
        return;
      }
      setAuthError(mapFirebaseAuthError(err, t('common.errorOccurred')));
    } finally {
      setBusy(false);
    }
  };

  const handleSignIn = async (values: SignInFormValues) => {
    const email = values.email.trim().toLowerCase();
    setAuthError(null);
    setAuthNotice(null);
    setBusy(true);
    try {
      await authPersistencePromise;
      try {
        const methods = await fetchSignInMethodsForEmail(auth, email);
        if (methods.length > 0 && !methods.includes('password')) {
          if (methods.includes('google.com')) {
            setAuthError({
              code: 'auth/account-exists-with-different-credential',
              action: 'reset',
              email,
              message: t('auth.googleMethodOnly'),
            });
            return;
          }
          setAuthError({
            message: t('auth.otherMethodOnly', { methods: methods.join(', ') }),
          });
          return;
        }
      } catch {
        // Proceed with signInWithEmailAndPassword if method lookup is restricted by email enumeration protection
      }

      await signInWithEmailAndPassword(auth, email, values.password);
    } catch (err) {
      setAuthError(mapFirebaseAuthError(err, t('common.errorOccurred'), email));
    } finally {
      setBusy(false);
    }
  };

  const handleSignUp = async (values: SignUpFormValues) => {
    const email = values.email.trim().toLowerCase();
    const trimmedName = values.fullName.trim();
    setAuthError(null);
    setAuthNotice(null);
    setBusy(true);
    try {
      await authPersistencePromise;
      const chosenLang = values.language as SupportedLanguage;
      await changeLanguage(chosenLang);
      auth.languageCode = chosenLang;

      const cred = await createUserWithEmailAndPassword(auth, email, values.password);
      localStorage.setItem('nexora_pending_role', values.role);
      localStorage.setItem('nexora_pending_name', trimmedName);
      localStorage.setItem('nexora_pending_lang', chosenLang);

      try {
        await updateProfile(cred.user, { displayName: trimmedName });
      } catch {
        // Non-blocking; profile displayName is persisted to Firestore as well
      }

      try {
        await sendEmailVerification(cred.user);
        sessionStorage.setItem('nexora_verify_status', 'sent');
      } catch (verifyErr) {
        const verifyCode = (verifyErr as { code?: string })?.code || '';
        sessionStorage.setItem(
          'nexora_verify_status',
          verifyCode === 'auth/too-many-requests' ? 'rate_limited' : 'send_failed',
        );
      }

      if (cred.user.emailVerified) {
        await upsertUserProfile({
          uid: cred.user.uid,
          displayName: trimmedName,
          email: (cred.user.email || email).toLowerCase(),
          role: values.role as UserRole,
          language: chosenLang,
          isNewUser: true,
        });
        localStorage.removeItem('nexora_pending_role');
        localStorage.removeItem('nexora_pending_name');
        localStorage.removeItem('nexora_pending_lang');
      }
    } catch (err) {
      localStorage.removeItem('nexora_pending_role');
      localStorage.removeItem('nexora_pending_name');
      localStorage.removeItem('nexora_pending_lang');
      setAuthError(mapFirebaseAuthError(err, t('common.errorOccurred'), email));
    } finally {
      setBusy(false);
    }
  };

  const handlePasswordReset = async (values: ResetFormValues) => {
    if (resetCooldownSec > 0) return;
    const email = values.email.trim().toLowerCase();
    setAuthError(null);
    setAuthNotice(null);
    setBusy(true);
    try {
      auth.languageCode = language;
      await sendPasswordResetEmail(auth, email);
      setAuthNotice(t('auth.resetSent'));
      setResetCooldownSec(45);
    } catch (err) {
      setAuthError(mapFirebaseAuthError(err, t('common.errorOccurred'), email));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Architectural Editorial Column */}
      <div className="hidden lg:flex lg:col-span-5 xl:col-span-6 relative overflow-hidden bg-slate-900">
        <img
          src={authHeroImg}
          alt="NEXORA MAX global enterprise headquarters"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/45 to-slate-950/25" />

        <div className="relative z-10 flex flex-col justify-between p-10 xl:p-14 w-full text-white">
          <div className="flex items-center gap-3">
            <NexoraLogoMark className="w-9 h-9" />
            <span className="font-display font-bold text-lg tracking-tight">{t('brand')}</span>
          </div>

          <div className="max-w-lg space-y-4">
            <h1 className="text-3xl xl:text-4xl font-display font-bold tracking-tight leading-tight text-balance">
              {t('tagline')}
            </h1>
            <p className="text-sm xl:text-base text-slate-200 leading-relaxed">
              {t('mission')}
            </p>
            <div className="pt-4 border-t border-white/15 grid grid-cols-3 gap-4 text-xs text-slate-300">
              <div>
                <div className="font-semibold text-white">{t('sections.business')}</div>
                <div className="mt-0.5 text-slate-300">{t('nav.reports')}</div>
              </div>
              <div>
                <div className="font-semibold text-white">{t('sections.agriculture')}</div>
                <div className="mt-0.5 text-slate-300">
                  {FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE ? t('sections.logistics') : t('liveTracking.navLabel')}
                </div>
              </div>
              <div>
                <div className="font-semibold text-white">{t('nav.ai')}</div>
                <div className="mt-0.5 text-slate-300">{t('nav.marketplace')}</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Authentication Form Column */}
      <div className="lg:col-span-7 xl:col-span-6 flex flex-col justify-between p-6 sm:p-10 lg:p-14">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 lg:hidden">
            <NexoraLogoMark className="w-7 h-7" />
            <span className="font-display font-bold text-base text-[#101B35] dark:text-white">{t('brand')}</span>
          </div>
          <div className="ms-auto flex items-center gap-2">
            <Link
              to="/track"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-teal-700 dark:text-teal-400 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              {FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE ? (
                <Truck className="w-3.5 h-3.5" />
              ) : (
                <MapPin className="w-3.5 h-3.5" />
              )}
              <span>
                {FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE ? t('trackPublic.trackBtn') : t('liveTracking.navLabel')}
              </span>
            </Link>
            <div className="relative inline-flex items-center">
              <Globe className="w-3.5 h-3.5 text-slate-500 absolute start-2.5 pointer-events-none" />
              <select
                aria-label={t('common.language')}
                value={language}
                onChange={(e) => void changeLanguage(e.target.value as SupportedLanguage)}
                className="ps-8 pe-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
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
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              aria-label={theme === 'dark' ? t('common.lightMode') : t('common.darkMode')}
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Form Container */}
        <div className="w-full max-w-md mx-auto my-auto py-8">
          <div className="mb-6">
            <h2 className="text-2xl font-display font-bold tracking-tight">
              {mode === 'signin'
                ? t('auth.signInTitle')
                : mode === 'signup'
                  ? t('auth.signUpTitle')
                  : t('auth.resetTitle')}
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">{t('auth.subtitle')}</p>
          </div>

          {authError && (
            <div className="mb-5 p-3.5 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300 space-y-2">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p>{authError.message}</p>
                  {authError.code && (
                    <p className="font-mono text-[11px] opacity-80">{authError.code}</p>
                  )}
                </div>
              </div>
              {authError.action && (
                <div className="flex flex-wrap items-center gap-3 ps-6">
                  {authError.action === 'signup' && (
                    <>
                      <button
                        type="button"
                        onClick={() => switchMode('signup', authError.email)}
                        className="font-semibold underline hover:opacity-80"
                      >
                        {t('auth.signUpBtn')}
                      </button>
                      <button
                        type="button"
                        onClick={() => switchMode('reset', authError.email)}
                        className="font-semibold underline hover:opacity-80"
                      >
                        {t('auth.forgotPassword')}
                      </button>
                    </>
                  )}
                  {authError.action === 'signin' && (
                    <>
                      <button
                        type="button"
                        onClick={() => switchMode('signin', authError.email)}
                        className="font-semibold underline hover:opacity-80"
                      >
                        {t('auth.signInBtn')}
                      </button>
                      <button
                        type="button"
                        onClick={() => switchMode('reset', authError.email)}
                        className="font-semibold underline hover:opacity-80"
                      >
                        {t('auth.forgotPassword')}
                      </button>
                    </>
                  )}
                  {authError.action === 'reset' && (
                    <button
                      type="button"
                      onClick={() => switchMode('reset', authError.email)}
                      className="font-semibold underline hover:opacity-80"
                    >
                      {t('auth.resetTitle')}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {redirectPending && !authError && (
            <div className="mb-5 p-3.5 rounded-lg border border-teal-200 dark:border-teal-900/60 bg-teal-50 dark:bg-teal-950/40 text-xs text-teal-800 dark:text-teal-200">
              {t('auth.verifyingGoogle')}
            </div>
          )}

          {authNotice && (
            <div className="mb-5 p-3.5 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-700 dark:text-emerald-300 flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{authNotice}</span>
            </div>
          )}

          {mode !== 'reset' && (
            <>
              <button
                type="button"
                disabled={busy || redirectPending}
                onClick={() => void handleGoogleSignIn()}
                className="w-full min-h-[44px] flex items-center justify-center gap-3 px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-sm font-medium transition-colors disabled:opacity-50"
              >
                <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                  />
                </svg>
                <span>{t('auth.continueGoogle')}</span>
              </button>

              <div className="my-5 flex items-center gap-3">
                <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
                <span className="text-xs text-slate-400">{t('auth.orEmail')}</span>
                <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
              </div>
            </>
          )}

          {mode === 'signin' && (
            <form onSubmit={signInForm.handleSubmit(handleSignIn)} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  {t('auth.email')}
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    {...signInForm.register('email')}
                    className="w-full ps-9 pe-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                    placeholder="name@company.com"
                  />
                </div>
                {signInForm.formState.errors.email && (
                  <p className="text-xs text-red-600 mt-1">
                    {signInForm.formState.errors.email.message || t('common.errorOccurred')}
                  </p>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t('auth.password')}
                  </label>
                  <button
                    type="button"
                    onClick={() => switchMode('reset')}
                    className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline"
                  >
                    {t('auth.forgotPassword')}
                  </button>
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showSignInPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    {...signInForm.register('password')}
                    className="w-full ps-9 pe-10 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                    placeholder="••••••••"
                  />
                  <button
                    type="button"
                    onClick={() => setShowSignInPassword((v) => !v)}
                    aria-label={showSignInPassword ? t('auth.hidePassword') : t('auth.showPassword')}
                    className="absolute end-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    {showSignInPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {signInForm.formState.errors.password && (
                  <p className="text-xs text-red-600 mt-1">
                    {signInForm.formState.errors.password.message || t('common.errorOccurred')}
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={busy || redirectPending}
                className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-[#101B35] hover:bg-slate-800 dark:bg-[#079B87] dark:hover:bg-[#067F6F] text-white text-sm font-semibold transition-colors disabled:opacity-50"
              >
                {busy ? t('auth.signingIn') : t('auth.signInBtn')}
              </button>

              <p className="text-center text-xs text-slate-500 dark:text-slate-400 pt-2">
                {t('auth.noAccount')}{' '}
                <button
                  type="button"
                  onClick={() => switchMode('signup')}
                  className="font-semibold text-teal-700 dark:text-teal-400 hover:underline"
                >
                  {t('auth.signUpBtn')}
                </button>
              </p>
            </form>
          )}

          {mode === 'signup' && (
            <form onSubmit={signUpForm.handleSubmit(handleSignUp)} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  {t('auth.fullName')}
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    autoComplete="name"
                    {...signUpForm.register('fullName')}
                    className="w-full ps-9 pe-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                    placeholder="Amina Hassan"
                  />
                </div>
                {signUpForm.formState.errors.fullName && (
                  <p className="text-xs text-red-600 mt-1">
                    {signUpForm.formState.errors.fullName.message || t('common.errorOccurred')}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  {t('auth.email')}
                </label>
                <input
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  {...signUpForm.register('email')}
                  className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                  placeholder="name@company.com"
                />
                {signUpForm.formState.errors.email && (
                  <p className="text-xs text-red-600 mt-1">
                    {signUpForm.formState.errors.email.message || t('common.errorOccurred')}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  {t('auth.password')}
                </label>
                <div className="relative">
                  <input
                    type={showSignUpPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    {...signUpForm.register('password')}
                    className="w-full ps-3 pe-10 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                    placeholder="••••••••"
                  />
                  <button
                    type="button"
                    onClick={() => setShowSignUpPassword((v) => !v)}
                    aria-label={showSignUpPassword ? t('auth.hidePassword') : t('auth.showPassword')}
                    className="absolute end-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    {showSignUpPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {signUpForm.formState.errors.password && (
                  <p className="text-xs text-red-600 mt-1">
                    {signUpForm.formState.errors.password.message || t('common.errorOccurred')}
                  </p>
                )}
                {(() => {
                  const watchedPw = signUpForm.watch('password') || '';
                  if (!watchedPw) return null;
                  const strength = validatePasswordStrength(watchedPw);
                  const barColor =
                    strength.level === 'strong'
                      ? 'bg-emerald-500'
                      : strength.level === 'good'
                        ? 'bg-teal-500'
                        : strength.level === 'fair'
                          ? 'bg-amber-500'
                          : 'bg-rose-500';
                  return (
                    <div className="mt-2.5 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-600 dark:text-slate-300 font-medium">
                          {t('securityPrivacy.passwordStrengthLabel')}
                        </span>
                        <span className="font-semibold capitalize text-slate-800 dark:text-slate-100">
                          {t(`securityPrivacy.strength_${strength.level}`)}
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                        <div
                          className={`h-full transition-all duration-200 ${barColor}`}
                          style={{ width: `${strength.score}%` }}
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-1 text-[11px] text-slate-600 dark:text-slate-300">
                        <span className={strength.checks.minLength ? 'text-emerald-700 dark:text-emerald-400' : ''}>
                          {strength.checks.minLength ? '✓' : '○'} {t('securityPrivacy.pwRuleLength')}
                        </span>
                        <span className={strength.checks.hasUpper ? 'text-emerald-700 dark:text-emerald-400' : ''}>
                          {strength.checks.hasUpper ? '✓' : '○'} {t('securityPrivacy.pwRuleUpper')}
                        </span>
                        <span className={strength.checks.hasLower ? 'text-emerald-700 dark:text-emerald-400' : ''}>
                          {strength.checks.hasLower ? '✓' : '○'} {t('securityPrivacy.pwRuleLower')}
                        </span>
                        <span className={strength.checks.hasDigit ? 'text-emerald-700 dark:text-emerald-400' : ''}>
                          {strength.checks.hasDigit ? '✓' : '○'} {t('securityPrivacy.pwRuleDigit')}
                        </span>
                        <span className={strength.checks.hasSymbol ? 'text-emerald-700 dark:text-emerald-400' : ''}>
                          {strength.checks.hasSymbol ? '✓' : '○'} {t('securityPrivacy.pwRuleSymbol')}
                        </span>
                        <span className={strength.checks.notCommon ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                          {strength.checks.notCommon ? '✓' : '✕'} {t('securityPrivacy.pwRuleUnique')}
                        </span>
                      </div>
                    </div>
                  );
                })()}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {t('auth.role')}
                  </label>
                  <select
                    {...signUpForm.register('role')}
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                  >
                    {VISIBLE_SIGNUP_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {t(`roles.${r}`)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {t('auth.preferredLang')}
                  </label>
                  <select
                    {...signUpForm.register('language')}
                    onChange={(e) => {
                      const next = e.target.value as SupportedLanguage;
                      signUpForm.setValue('language', next);
                      void changeLanguage(next);
                    }}
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                  >
                    {LANGUAGE_OPTIONS.map((opt) => (
                      <option key={opt.code} value={opt.code}>
                        {opt.nativeName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <button
                type="submit"
                disabled={busy || redirectPending}
                className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-[#101B35] hover:bg-slate-800 dark:bg-[#079B87] dark:hover:bg-[#067F6F] text-white text-sm font-semibold transition-colors disabled:opacity-50"
              >
                {busy ? t('auth.creatingAccount') : t('auth.signUpBtn')}
              </button>

              <p className="text-center text-xs text-slate-500 dark:text-slate-400 pt-2">
                {t('auth.haveAccount')}{' '}
                <button
                  type="button"
                  onClick={() => switchMode('signin')}
                  className="font-semibold text-teal-700 dark:text-teal-400 hover:underline"
                >
                  {t('auth.signInBtn')}
                </button>
              </p>
            </form>
          )}

          {mode === 'reset' && (
            <form onSubmit={resetForm.handleSubmit(handlePasswordReset)} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  {t('auth.email')}
                </label>
                <input
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  {...resetForm.register('email')}
                  className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                  placeholder="name@company.com"
                />
                {resetForm.formState.errors.email && (
                  <p className="text-xs text-red-600 mt-1">
                    {resetForm.formState.errors.email.message || t('common.errorOccurred')}
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={busy || resetCooldownSec > 0}
                className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-[#101B35] hover:bg-slate-800 dark:bg-[#079B87] dark:hover:bg-[#067F6F] text-white text-sm font-semibold transition-colors disabled:opacity-50"
              >
                {busy
                  ? t('auth.sendingLink')
                  : resetCooldownSec > 0
                    ? `${t('auth.resetBtn')} (${resetCooldownSec}s)`
                    : t('auth.resetBtn')}
              </button>

              <p className="text-center text-xs text-slate-500 dark:text-slate-400 pt-2">
                <button
                  type="button"
                  onClick={() => switchMode('signin')}
                  className="font-semibold text-teal-700 dark:text-teal-400 hover:underline"
                >
                  {t('auth.backToSignIn')}
                </button>
              </p>
            </form>
          )}
        </div>

        <div className="text-xs text-slate-400 text-center lg:text-start">
          © {new Date().getFullYear()} {t('brand')} · {t('tagline')} ·{' '}
          <Link
            to="/privacy-policy"
            className="hover:text-[#079B87] hover:underline transition-colors"
          >
            {t('privacyPolicy.linkLabel')}
          </Link>
        </div>
      </div>
    </div>
  );
}
