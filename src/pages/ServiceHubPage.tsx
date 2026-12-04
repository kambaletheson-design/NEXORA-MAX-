import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight,
  Bot,
  Boxes,
  Building2,
  CheckCircle2,
  FileBarChart,
  LayoutDashboard,
  LogOut,
  MailCheck,
  MessageSquare,
  Moon,
  Package,
  QrCode,
  Search,
  ShieldCheck,
  ShoppingCart,
  Sun,
  Truck,
  Users,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { NexoraBrandLockup } from '../components/layout/NexoraLogo';
import { BusinessSwitcherModal } from '../components/business/BusinessSwitcherModal';
import { CreateBusinessModal } from '../components/business/CreateBusinessModal';
import { MultiBusinessOverviewModal } from '../components/business/MultiBusinessOverviewModal';
import { QrCodeLookupModal } from '../components/logistics/ShipmentQrTools';
import { buildTrackRoute, resolveBiasharaYanguRoute } from '../../shared/entryHub';
import { getFriendlyErrorMessage } from '../lib/friendlyError';
import type { BusinessInvite, SupportedLanguage } from '../types/domain';

const PRIMARY_LANGS: Array<{ code: SupportedLanguage; label: string }> = [
  { code: 'sw', label: 'SW' },
  { code: 'en', label: 'EN' },
  { code: 'fr', label: 'FR' },
];

export function ServiceHubPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    user,
    profile,
    isAdmin,
    businesses,
    activeBusiness,
    pendingBusinessInvites,
    messagingUnreadCount,
    acceptPendingInvite,
    language,
    changeLanguage,
    theme,
    toggleTheme,
    logout,
  } = useAuth();

  const [trackingInput, setTrackingInput] = useState('');
  const [trackError, setTrackError] = useState<string | null>(null);
  const [qrOpen, setQrOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [createBizOpen, setCreateBizOpen] = useState(false);
  const [overviewOpen, setOverviewOpen] = useState(false);
  const [acceptingInviteId, setAcceptingInviteId] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);

  const hasBusinesses = businesses.length > 0;
  const biasharaTarget = resolveBiasharaYanguRoute(businesses.length);
  const currentLangBase = (language || 'sw').split('-')[0].toLowerCase();

  const handleTrackSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const route = buildTrackRoute(trackingInput);
    if (!route) {
      setTrackError(t('trackPublic.invalidCodeFormat'));
      return;
    }
    setTrackError(null);
    navigate(route);
  };

  const handleAcceptInvite = async (invite: BusinessInvite) => {
    setInviteError(null);
    setAcceptingInviteId(invite.id);
    try {
      await acceptPendingInvite(invite);
      navigate('/dashboard');
    } catch (err) {
      setInviteError(getFriendlyErrorMessage(err));
    } finally {
      setAcceptingInviteId(null);
    }
  };

  const biasharaModules = [
    { label: t('nav.dashboard'), path: '/dashboard', icon: LayoutDashboard },
    { label: t('nav.sales'), path: '/sales', icon: ShoppingCart },
    { label: t('nav.inventory'), path: '/inventory', icon: Boxes },
    { label: t('nav.debts'), path: '/debts', icon: Wallet },
    { label: t('nav.expenses'), path: '/expenses', icon: Package },
    { label: t('nav.partners'), path: '/partners', icon: Users },
    { label: t('nav.reports'), path: '/reports', icon: FileBarChart },
    { label: t('nav.ai'), path: '/ai', icon: Bot },
  ];

  const displayName = profile?.displayName || user?.displayName || user?.email || '';

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Header */}
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 sticky top-0 z-30">
        <div
          aria-hidden="true"
          className="h-1 w-full bg-gradient-to-r from-[#101B35] via-[#079B87] to-[#F59E0B]"
        />
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <Link to="/hub" className="shrink-0">
            <NexoraBrandLockup />
          </Link>

          <div className="flex items-center gap-2 shrink-0">
            {/* Language Switcher: SW | EN | FR */}
            <div
              role="group"
              aria-label={t('common.language')}
              className="inline-flex items-center p-0.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            >
              {PRIMARY_LANGS.map((opt) => {
                const active = currentLangBase === opt.code;
                return (
                  <button
                    key={opt.code}
                    type="button"
                    onClick={() => void changeLanguage(opt.code)}
                    className={`px-2.5 min-h-[34px] rounded-md text-xs font-bold transition-colors ${
                      active
                        ? 'bg-[#079B87] text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={t('common.theme')}
              className="p-2 min-h-[38px] min-w-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 inline-flex items-center justify-center"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <Link
              to="/messages"
              aria-label={t('nav.messages')}
              className="relative inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-lg border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/40 hover:bg-teal-100/80 dark:hover:bg-teal-950/70 text-xs font-semibold text-[#066B5D] dark:text-teal-300"
            >
              <MessageSquare className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">{t('nav.messages')}</span>
              {messagingUnreadCount > 0 && (
                <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#079B87] text-white text-[10px] font-mono-tabular font-bold inline-flex items-center justify-center">
                  {messagingUnreadCount > 99 ? '99+' : messagingUnreadCount}
                </span>
              )}
            </Link>

            {isAdmin && (
              <Link
                to="/admin"
                className="hidden sm:inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-lg border border-teal-200 dark:border-teal-800 text-xs font-semibold text-[#066B5D] dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/40"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{t('nav.admin')}</span>
              </Link>
            )}

            <button
              type="button"
              onClick={() => void logout()}
              className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-lg border border-rose-200 dark:border-rose-900 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t('common.signOut')}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Hub Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-7">
        {/* Welcome Banner */}
        <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-6">
          <div className="space-y-1.5 max-w-2xl">
            <p className="text-xs font-mono uppercase tracking-[0.16em] text-[#066B5D] dark:text-teal-400 font-semibold">
              {t('serviceHub.eyebrow')}
            </p>
            <h1 className="text-2xl sm:text-3xl font-display font-bold tracking-tight text-[#101B35] dark:text-white">
              {t('serviceHub.welcomeHeading', { name: displayName })}
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {t('serviceHub.welcomeSubtitle')}
            </p>
          </div>

          {user?.email && (
            <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2 shrink-0">
              <CheckCircle2 className="w-4 h-4 text-[#079B87] shrink-0" />
              <span className="font-mono truncate max-w-[240px]">{user.email}</span>
            </div>
          )}
        </section>

        {/* Pending Team Invites if any */}
        {pendingBusinessInvites.length > 0 && (
          <div className="p-4 rounded-2xl bg-[#101B35] text-white border border-teal-500/40 space-y-3">
            <div className="flex items-center gap-2 text-xs font-bold text-teal-300">
              <MailCheck className="w-4 h-4 shrink-0" />
              <span>{t('multiBusiness.pendingInvitesBannerTitle')}</span>
            </div>
            {inviteError && (
              <p className="text-xs text-rose-300">{inviteError}</p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {pendingBusinessInvites.map((inv) => (
                <div
                  key={inv.id}
                  className="flex items-center justify-between gap-3 p-3 rounded-xl bg-white/10"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-display font-bold truncate">{inv.businessName}</div>
                    <div className="text-[11px] text-slate-300">
                      {inv.invitedByName} · {t(`multiBusiness.roles.${inv.role}`)}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={acceptingInviteId === inv.id}
                    onClick={() => void handleAcceptInvite(inv)}
                    className="px-3.5 min-h-[38px] rounded-lg bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold shrink-0 disabled:opacity-50"
                  >
                    {acceptingInviteId === inv.id ? '...' : t('multiBusiness.acceptInviteBtn')}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Two Main Service Cards */}
        <section
          aria-label={t('serviceHub.servicesAriaLabel')}
          className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch"
        >
          {/* SERVICE 1: BIASHARA YANGU */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden flex flex-col shadow-[0_1px_3px_rgba(16,27,53,0.04)]">
            <div
              aria-hidden="true"
              className="h-1.5 w-full bg-gradient-to-r from-[#101B35] via-[#079B87] to-teal-400"
            />
            <div className="p-6 sm:p-7 flex-1 flex flex-col justify-between gap-6">
              <div className="space-y-5">
                <div className="flex items-start justify-between gap-4">
                  <div className="w-12 h-12 rounded-xl bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 text-[#079B87] dark:text-teal-400 flex items-center justify-center shrink-0">
                    <LayoutDashboard className="w-6 h-6" />
                  </div>
                  <span className="text-[11px] font-mono font-semibold uppercase tracking-wider text-[#066B5D] dark:text-teal-400">
                    {hasBusinesses
                      ? t('serviceHub.savedBusinessesCount', { count: businesses.length })
                      : t('serviceHub.setupNeededLabel')}
                  </span>
                </div>

                <div className="space-y-1.5">
                  <h2 className="text-xl sm:text-2xl font-display font-bold tracking-tight text-[#101B35] dark:text-white">
                    {t('serviceHub.biasharaTitle')}
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    {t('serviceHub.biasharaDesc')}
                  </p>
                </div>

                {/* Existing Business Summary or First-Time Setup Cue */}
                {hasBusinesses ? (
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Building2 className="w-4 h-4 text-[#079B87] shrink-0" />
                      <div className="min-w-0">
                        <span className="text-[11px] text-slate-500 block">
                          {t('serviceHub.activeWorkspaceLabel')}
                        </span>
                        <span className="text-sm font-semibold truncate block">
                          {activeBusiness?.name || businesses[0]?.name}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSwitcherOpen(true)}
                        className="px-3 min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold"
                      >
                        {t('multiBusiness.switchBtn')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setCreateBizOpen(true)}
                        className="px-3 min-h-[34px] rounded-lg border border-teal-200 dark:border-teal-800 text-xs font-semibold text-[#066B5D] dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/40"
                      >
                        {t('multiBusiness.addNewBtn')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="p-3.5 rounded-xl bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-900 text-xs text-teal-900 dark:text-teal-200">
                    {t('serviceHub.newBusinessCue')}
                  </div>
                )}

                {/* Quick Module Shortcuts */}
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-2">
                    {t('serviceHub.includedToolsLabel')}
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {biasharaModules.map((mod) => {
                      const ModIcon = mod.icon;
                      return (
                        <button
                          key={mod.path}
                          type="button"
                          onClick={() => navigate(hasBusinesses ? mod.path : '/onboarding')}
                          className="px-2.5 py-2 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950 hover:border-[#079B87] dark:hover:border-teal-500 text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5 text-start transition-colors"
                        >
                          <ModIcon className="w-3.5 h-3.5 text-[#079B87] shrink-0" />
                          <span className="truncate">{mod.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => navigate(biasharaTarget)}
                className="w-full inline-flex items-center justify-center gap-2 px-6 min-h-[48px] rounded-xl bg-[#079B87] hover:bg-[#067F6F] text-white text-sm font-semibold transition-colors"
              >
                <span>
                  {hasBusinesses
                    ? t('serviceHub.openBiasharaBtn')
                    : t('serviceHub.setupBiasharaBtn')}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* SERVICE 2: FATILIA MZIGO */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden flex flex-col shadow-[0_1px_3px_rgba(16,27,53,0.04)]">
            <div
              aria-hidden="true"
              className="h-1.5 w-full bg-gradient-to-r from-[#101B35] via-[#F59E0B] to-amber-400"
            />
            <div className="p-6 sm:p-7 flex-1 flex flex-col justify-between gap-6">
              <div className="space-y-5">
                <div className="flex items-start justify-between gap-4">
                  <div className="w-12 h-12 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0">
                    <Truck className="w-6 h-6" />
                  </div>
                  <span className="text-[11px] font-mono font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                    NEXORA TRACK
                  </span>
                </div>

                <div className="space-y-1.5">
                  <h2 className="text-xl sm:text-2xl font-display font-bold tracking-tight text-[#101B35] dark:text-white">
                    {t('serviceHub.mzigoTitle')}
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    {t('serviceHub.mzigoDesc')}
                  </p>
                </div>

                {/* Inline Cargo Tracking Lookup */}
                <form onSubmit={handleTrackSubmit} className="space-y-2.5">
                  <label
                    htmlFor="hub-tracking-input"
                    className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500"
                  >
                    {t('serviceHub.trackInputLabel')}
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <div className="relative flex-1">
                      <Search className="w-4 h-4 text-slate-400 absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="hub-tracking-input"
                        type="text"
                        value={trackingInput}
                        onChange={(e) => {
                          setTrackingInput(e.target.value);
                          if (trackError) setTrackError(null);
                        }}
                        placeholder="NXR-2026-8K92PL"
                        className="w-full ps-10 pe-3 min-h-[46px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-[#F59E0B]"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setQrOpen(true)}
                      aria-label={t('trackPublic.scanQrBtn')}
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 min-h-[46px] rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 hover:bg-amber-100/70 text-amber-900 dark:text-amber-300 text-xs font-semibold shrink-0"
                    >
                      <QrCode className="w-4 h-4" />
                      <span>{t('trackPublic.scanQrBtn')}</span>
                    </button>
                    <button
                      type="submit"
                      className="inline-flex items-center justify-center gap-1.5 px-5 min-h-[46px] rounded-xl bg-[#F59E0B] hover:bg-[#D97706] text-[#101B35] text-sm font-bold shrink-0 transition-colors"
                    >
                      <span>{t('trackPublic.trackBtn')}</span>
                    </button>
                  </div>
                  {trackError && (
                    <p className="text-xs text-rose-600 dark:text-rose-400">{trackError}</p>
                  )}
                </form>

                {/* Verified Cargo Features Info */}
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1 text-xs text-slate-600 dark:text-slate-400">
                  <p className="font-semibold text-slate-800 dark:text-slate-200">
                    {t('serviceHub.transporterCardTitle')}
                  </p>
                  <p>{t('serviceHub.transporterCardDesc')}</p>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5">
                <button
                  type="button"
                  onClick={() => navigate('/driver')}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-5 min-h-[48px] rounded-xl bg-[#101B35] hover:bg-[#19284D] dark:bg-amber-500 dark:hover:bg-amber-400 text-white dark:text-[#101B35] text-sm font-semibold transition-colors"
                >
                  <Truck className="w-4 h-4" />
                  <span>{t('serviceHub.openTransporterBtn')}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
                <Link
                  to="/track"
                  className="inline-flex items-center justify-center gap-2 px-4 min-h-[48px] rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  <Package className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                  <span>{t('serviceHub.openPublicTrackBtn')}</span>
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      <QrCodeLookupModal
        isOpen={qrOpen}
        onClose={() => setQrOpen(false)}
        onCodeDetected={(code) => {
          setQrOpen(false);
          const route = buildTrackRoute(code);
          if (route) {
            navigate(route);
          } else {
            setTrackingInput(code);
            setTrackError(t('trackPublic.invalidCodeFormat'));
          }
        }}
      />

      <BusinessSwitcherModal
        open={switcherOpen}
        onClose={() => setSwitcherOpen(false)}
        onOpenCreate={() => setCreateBizOpen(true)}
        onOpenOverview={() => setOverviewOpen(true)}
      />

      <CreateBusinessModal
        open={createBizOpen}
        onClose={() => setCreateBizOpen(false)}
        onCreated={() => navigate('/dashboard')}
      />

      <MultiBusinessOverviewModal
        open={overviewOpen}
        onClose={() => setOverviewOpen(false)}
      />
    </div>
  );
}
