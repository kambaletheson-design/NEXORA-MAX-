import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeft,
  Database,
  Lock,
  Mail,
  MapPin,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { NexoraLogoMark } from '../components/layout/NexoraLogo';
import { HeaderLanguageToggle } from '../components/layout/HeaderLanguageToggle';

const CONTACT_EMAIL = 'nexora.apphq@gmail.com';
const LAST_UPDATED_DATE = '2026-12-15';

export function PrivacyPolicyPage({ embedded = false }: { embedded?: boolean }) {
  const { t } = useTranslation();
  const { user, language, changeLanguage } = useAuth();
  const backTarget = user ? '/hub' : '/';

  const content = (
    <div className="space-y-6">
      {/* Document Heading */}
      <header className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        <div aria-hidden="true" className="h-1 w-full bg-gradient-to-r from-[#101B35] to-[#079B87]" />
        <div className="p-6 sm:p-8 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#079B87]">
            <ShieldCheck className="w-4 h-4" />
            <span>NEXORA MAX</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-display font-bold tracking-tight text-[#101B35] dark:text-white">
            {t('privacyPolicy.title')}
          </h1>
          <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-3xl">
            {t('privacyPolicy.intro')}
          </p>
          <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
            {t('privacyPolicy.lastUpdated')}: {LAST_UPDATED_DATE}
          </p>
        </div>
      </header>

      {/* 1. Information We Collect */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 space-y-5">
        <h2 className="text-lg sm:text-xl font-display font-bold text-[#101B35] dark:text-white">
          {t('privacyPolicy.sections.collectTitle')}
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          {t('privacyPolicy.sections.collectIntro')}
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 space-y-2">
            <div className="flex items-center gap-2 text-sm font-bold text-[#101B35] dark:text-white">
              <UserCheck className="w-4 h-4 text-[#079B87] shrink-0" />
              <h3>{t('privacyPolicy.items.personalTitle')}</h3>
            </div>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {t('privacyPolicy.items.personalBody')}
            </p>
          </div>

          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 space-y-2">
            <div className="flex items-center gap-2 text-sm font-bold text-[#101B35] dark:text-white">
              <Database className="w-4 h-4 text-[#079B87] shrink-0" />
              <h3>{t('privacyPolicy.items.businessTitle')}</h3>
            </div>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {t('privacyPolicy.items.businessBody')}
            </p>
          </div>

          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 space-y-2">
            <div className="flex items-center gap-2 text-sm font-bold text-[#101B35] dark:text-white">
              <MapPin className="w-4 h-4 text-[#079B87] shrink-0" />
              <h3>{t('privacyPolicy.items.locationTitle')}</h3>
            </div>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {t('privacyPolicy.items.locationBody')}
            </p>
          </div>

          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 space-y-2">
            <div className="flex items-center gap-2 text-sm font-bold text-[#101B35] dark:text-white">
              <Sparkles className="w-4 h-4 text-[#079B87] shrink-0" />
              <h3>{t('privacyPolicy.items.aiTitle')}</h3>
            </div>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {t('privacyPolicy.items.aiBody')}
            </p>
          </div>
        </div>
      </section>

      {/* 2. How We Use Data */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 space-y-4">
        <h2 className="text-lg sm:text-xl font-display font-bold text-[#101B35] dark:text-white">
          {t('privacyPolicy.sections.useTitle')}
        </h2>
        <ul className="space-y-2.5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed list-disc ps-5">
          <li>{t('privacyPolicy.useList.operations')}</li>
          <li>{t('privacyPolicy.useList.tracking')}</li>
          <li>{t('privacyPolicy.useList.ai')}</li>
          <li>{t('privacyPolicy.useList.notifications')}</li>
          <li>{t('privacyPolicy.useList.noSale')}</li>
        </ul>
      </section>

      {/* 3. Data Security */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 space-y-4">
        <div className="flex items-center gap-2">
          <Lock className="w-5 h-5 text-[#079B87] shrink-0" />
          <h2 className="text-lg sm:text-xl font-display font-bold text-[#101B35] dark:text-white">
            {t('privacyPolicy.sections.securityTitle')}
          </h2>
        </div>
        <ul className="space-y-2.5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed list-disc ps-5">
          <li>{t('privacyPolicy.securityList.encryption')}</li>
          <li>{t('privacyPolicy.securityList.accessControl')}</li>
          <li>{t('privacyPolicy.securityList.trackingPrivacy')}</li>
          <li>{t('privacyPolicy.securityList.backups')}</li>
        </ul>
      </section>

      {/* 4. Account Deletion */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 space-y-4">
        <div className="flex items-center gap-2">
          <Trash2 className="w-5 h-5 text-rose-600 shrink-0" />
          <h2 className="text-lg sm:text-xl font-display font-bold text-[#101B35] dark:text-white">
            {t('privacyPolicy.sections.deletionTitle')}
          </h2>
        </div>
        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          {t('privacyPolicy.deletion.intro')}
        </p>
        <ul className="space-y-2.5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed list-disc ps-5">
          <li>{t('privacyPolicy.deletion.inApp')}</li>
          <li>
            {t('privacyPolicy.deletion.byEmail')}{' '}
            <a
              href={`mailto:${CONTACT_EMAIL}?subject=Account%20Deletion%20Request`}
              className="font-semibold text-[#079B87] hover:underline"
            >
              {CONTACT_EMAIL}
            </a>
          </li>
          <li>{t('privacyPolicy.deletion.exportFirst')}</li>
        </ul>
      </section>

      {/* 5. Contact */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 space-y-3">
        <div className="flex items-center gap-2">
          <Mail className="w-5 h-5 text-[#079B87] shrink-0" />
          <h2 className="text-lg sm:text-xl font-display font-bold text-[#101B35] dark:text-white">
            {t('privacyPolicy.sections.contactTitle')}
          </h2>
        </div>
        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          {t('privacyPolicy.contactBody')}
        </p>
        <div>
          <a
            href={`mailto:${CONTACT_EMAIL}`}
            className="inline-flex items-center gap-2 px-4 min-h-[44px] rounded-xl bg-[#101B35] dark:bg-[#079B87] text-white text-sm font-semibold hover:opacity-90 transition-opacity"
          >
            <Mail className="w-4 h-4" />
            <span>{CONTACT_EMAIL}</span>
          </a>
        </div>
      </section>

      {!embedded && (
        <footer className="pt-2 pb-6 text-center text-xs text-slate-500 dark:text-slate-400">
          © {new Date().getFullYear()} NEXORA MAX ·{' '}
          <a href={`mailto:${CONTACT_EMAIL}`} className="hover:text-[#079B87] hover:underline">
            {CONTACT_EMAIL}
          </a>
        </footer>
      )}
    </div>
  );

  if (embedded) {
    return <div className="max-w-4xl space-y-6">{content}</div>;
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-[#101B35] dark:text-slate-100">
      <div className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              to={backTarget}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-[#079B87] shrink-0"
            >
              <ArrowLeft className="w-4 h-4 rtl:rotate-180" />
              <span className="hidden sm:inline">{t('privacyPolicy.backBtn')}</span>
            </Link>
            <div className="h-5 w-px bg-slate-200 dark:bg-slate-700 hidden sm:block" />
            <Link to={backTarget} className="flex items-center gap-2 min-w-0">
              <NexoraLogoMark className="w-7 h-7 rounded-lg shrink-0" />
              <span className="font-display font-extrabold text-sm tracking-tight truncate">
                NEXORA <span className="text-[#079B87]">MAX</span>
              </span>
            </Link>
          </div>
          <HeaderLanguageToggle
            language={language}
            onSelect={(code) => void changeLanguage(code)}
            ariaLabel={t('common.language')}
          />
        </div>
      </div>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-6 sm:py-10">{content}</main>
    </div>
  );
}
