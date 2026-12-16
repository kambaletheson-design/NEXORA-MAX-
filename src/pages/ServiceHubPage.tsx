import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeftRight,
  ArrowRight,
  Bot,
  CheckCircle2,
  ChevronDown,
  Layers,
  LayoutDashboard,
  LogOut,
  MailCheck,
  MapPin,
  Moon,
  Navigation,
  Package,
  PackageCheck,
  Plus,
  QrCode,
  Search,
  Settings,
  ShieldCheck,
  Store,
  Sun,
  Truck,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { FEATURE_FLAGS } from '../config/featureFlags';
import { NexoraBrandLockup } from '../components/layout/NexoraLogo';
import { HeaderLanguageToggle } from '../components/layout/HeaderLanguageToggle';
import { NotificationCenter } from '../components/layout/NotificationCenter';
import {
  NexoraConnectButton,
  NexoraConnectIcon,
} from '../components/messaging/NexoraConnectButton';
import { BusinessAvatar } from '../components/business/BusinessAvatar';
import { BusinessSwitcherModal } from '../components/business/BusinessSwitcherModal';
import { CreateBusinessModal } from '../components/business/CreateBusinessModal';
import { MultiBusinessOverviewModal } from '../components/business/MultiBusinessOverviewModal';
import { QrCodeLookupModal } from '../components/logistics/ShipmentQrTools';
import { SajiliMzigoWizard } from '../components/logistics/SajiliMzigoWizard';
import { StatusBadge } from '../components/ui/ModuleChrome';
import {
  buildTrackRoute,
  resolveHubServiceRoute,
} from '../../shared/entryHub';
import { buildNexoraConnectUrl } from '../../shared/messagingEngine';
import { getFriendlyErrorMessage } from '../lib/friendlyError';
import type { BusinessInvite } from '../types/domain';

function getInitials(name: string | undefined): string {
  const clean = (name || '').trim();
  if (!clean) return 'NX';
  const parts = clean.split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase();
}

export function ServiceHubPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    user,
    profile,
    privateInfo,
    isAdmin,
    businesses,
    activeBusiness,
    canAccessModule,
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
  const [sajiliOpen, setSajiliOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [createBizOpen, setCreateBizOpen] = useState(false);
  const [overviewOpen, setOverviewOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [acceptingInviteId, setAcceptingInviteId] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);

  const profileMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setProfileMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, []);

  const hasBusinesses = businesses.length > 0;
  const canLogistics = hasBusinesses ? canAccessModule('logistics') : true;

  const biasharaRoute = resolveHubServiceRoute({
    serviceId: 'biashara',
    businessesCount: businesses.length,
  });
  const logisticsRoute = resolveHubServiceRoute({
    serviceId: 'logistics',
    businessesCount: businesses.length,
    canAccessLogistics: canLogistics,
  });
  const deliveryRoute = resolveHubServiceRoute({
    serviceId: 'delivery',
    businessesCount: businesses.length,
    canAccessLogistics: canLogistics,
  });
  const marketplaceRoute = FEATURE_FLAGS.ENABLE_MARKETPLACE
    ? resolveHubServiceRoute({
        serviceId: 'marketplace',
        businessesCount: businesses.length,
      })
    : '/dashboard';
  const connectRoute = resolveHubServiceRoute({
    serviceId: 'connect',
    businessesCount: businesses.length,
  });
  const aiRoute = resolveHubServiceRoute({
    serviceId: 'ai',
    businessesCount: businesses.length,
  });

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

  const displayName = profile?.displayName || user?.displayName || user?.email || '';
  const accountEmail = privateInfo?.email || user?.email || '';
  const currentWorkspace = activeBusiness || businesses[0] || null;
  const workspaceStatus = currentWorkspace?.status || 'active';

  return (
    <div className="min-h-screen overflow-x-clip bg-[#F1F5F9] dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Official Standardized Responsive Header */}
      <header className="border-b border-slate-200/90 dark:border-slate-800/90 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md sticky top-0 z-40 shadow-[0_1px_2px_rgba(16,27,53,0.04)]">
        <div
          aria-hidden="true"
          className="h-1 w-full bg-gradient-to-r from-[#101B35] via-[#079B87] to-[#F59E0B]"
        />
        <div className="max-w-6xl mx-auto px-2.5 min-[360px]:px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2">
          <Link to="/hub" className="shrink-0 rounded-xl px-0.5 py-1 hover:bg-slate-100/80 dark:hover:bg-slate-800/60 transition-colors">
            <NexoraBrandLockup />
          </Link>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Desktop Language & Dark Mode */}
            <div className="hidden md:flex items-center gap-2">
              <HeaderLanguageToggle
                language={language}
                onSelect={(code) => void changeLanguage(code)}
                ariaLabel={t('common.language')}
              />

              <button
                type="button"
                onClick={toggleTheme}
                aria-label={theme === 'dark' ? t('common.lightMode') : t('common.darkMode')}
                className="w-10 h-10 rounded-xl border border-slate-200/90 dark:border-slate-700/80 bg-slate-50/80 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 text-[#101B35] dark:text-slate-200 inline-flex items-center justify-center transition-colors"
              >
                {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
            </div>

            {/* NEXORA CONNECT */}
            <NexoraConnectButton
              to={buildNexoraConnectUrl({ from: 'hub' })}
              unreadCount={messagingUnreadCount}
              compactOnMobile
              ariaLabel={t('nexoraConnect.openAria')}
            />

            {/* Notification Bell */}
            {activeBusiness && <NotificationCenter />}

            {/* User Profile Avatar & Menu */}
            <div ref={profileMenuRef} className="relative shrink-0">
              <button
                type="button"
                onClick={() => setProfileMenuOpen((v) => !v)}
                aria-expanded={profileMenuOpen}
                aria-label={displayName || 'Account menu'}
                className="flex items-center justify-center md:justify-start gap-2 w-8 h-8 min-[360px]:w-9 min-[360px]:h-9 md:w-auto md:h-10 md:ps-1.5 md:pe-2.5 rounded-xl border border-slate-200/90 dark:border-slate-700/80 bg-slate-50/80 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87]"
              >
                {profile?.photoUrl || user?.photoURL ? (
                  <img
                    src={profile?.photoUrl || user?.photoURL || ''}
                    alt={displayName || 'User avatar'}
                    className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg object-cover shrink-0"
                  />
                ) : (
                  <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-[#101B35] text-[#079B87] dark:bg-[#079B87] dark:text-white text-[10px] sm:text-[11px] font-bold flex items-center justify-center shrink-0">
                    {getInitials(displayName)}
                  </div>
                )}
                <span className="hidden xl:inline text-xs font-semibold text-slate-800 dark:text-slate-100 max-w-[120px] truncate">
                  {displayName}
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-slate-400 hidden md:block shrink-0 transition-transform ${
                    profileMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {profileMenuOpen && (
                <div className="absolute end-0 top-full mt-2 w-72 max-w-[calc(100vw-1rem)] z-50 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-xl py-2">
                  <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2.5">
                    {profile?.photoUrl || user?.photoURL ? (
                      <img
                        src={profile?.photoUrl || user?.photoURL || ''}
                        alt={displayName || 'User avatar'}
                        className="w-9 h-9 rounded-xl object-cover shrink-0 border border-slate-200 dark:border-slate-700"
                      />
                    ) : (
                      <div className="w-9 h-9 rounded-xl bg-[#101B35] text-[#079B87] dark:bg-[#079B87] dark:text-white text-xs font-bold flex items-center justify-center shrink-0">
                        {getInitials(displayName)}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {displayName}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {accountEmail || t(`roles.${profile?.role || 'business_owner'}`)}
                      </div>
                    </div>
                  </div>

                  {/* Mobile Language & Dark Mode Controls */}
                  <div className="md:hidden px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        {t('common.theme')}
                      </span>
                      <button
                        type="button"
                        onClick={toggleTheme}
                        aria-label={theme === 'dark' ? t('common.lightMode') : t('common.darkMode')}
                        className="h-8 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 text-xs font-medium"
                      >
                        {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                        <span>{theme === 'dark' ? t('common.lightMode') : t('common.darkMode')}</span>
                      </button>
                    </div>
                    <HeaderLanguageToggle
                      language={language}
                      onSelect={(code) => void changeLanguage(code)}
                      ariaLabel={t('common.language')}
                      fullWidth
                    />
                  </div>

                  <div className="py-1">
                    {hasBusinesses && canAccessModule('settings') && (
                      <button
                        type="button"
                        onClick={() => {
                          setProfileMenuOpen(false);
                          navigate('/settings');
                        }}
                        className="w-full px-3.5 py-2 text-start text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2.5"
                      >
                        <Settings className="w-4 h-4 text-slate-400" />
                        <span>{t('nav.settings')}</span>
                      </button>
                    )}
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => {
                          setProfileMenuOpen(false);
                          navigate('/admin');
                        }}
                        className="w-full px-3.5 py-2 text-start text-xs font-medium text-teal-700 dark:text-teal-400 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2.5"
                      >
                        <ShieldCheck className="w-4 h-4" />
                        <span>{t('nav.admin')}</span>
                      </button>
                    )}
                  </div>

                  <div className="pt-1 border-t border-slate-100 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        void logout();
                      }}
                      className="w-full px-3.5 py-2 text-start text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center gap-2.5"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>{t('common.signOut')}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Main Hub Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-3.5 sm:px-6 py-6 sm:py-9 space-y-6">
        {/* Welcome Banner + User Profile Information Card */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          <div className="lg:col-span-7 xl:col-span-8 bg-[#101B35] text-white border border-slate-800 rounded-2xl overflow-hidden shadow-[0_2px_8px_rgba(16,27,53,0.12)] flex flex-col justify-center">
            <div aria-hidden="true" className="h-1.5 w-full bg-gradient-to-r from-[#079B87] via-teal-400 to-[#F59E0B]" />
            <div className="p-5 sm:p-7 space-y-2.5">
              <p className="text-[11px] font-mono uppercase tracking-[0.18em] text-teal-300 font-semibold">
                {t('serviceHub.eyebrow')}
              </p>
              <h1 className="text-2xl sm:text-3xl font-display font-bold tracking-tight text-white">
                {t('serviceHub.portalTitle')}
              </h1>
              <p className="text-sm sm:text-base font-medium text-teal-200">
                {t('serviceHub.portalSubtitle')}
              </p>
              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed max-w-2xl pt-0.5">
                {t('serviceHub.welcomeHeading', { name: displayName })} — {t('serviceHub.welcomeSubtitle')}
              </p>
            </div>
          </div>

          {/* User Profile Information Card */}
          <div className="lg:col-span-5 xl:col-span-4 bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl p-5 shadow-[0_1px_3px_rgba(16,27,53,0.05)] flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {t('serviceHub.profileCardLabel')}
              </span>
              <StatusBadge tone="success">
                <CheckCircle2 className="w-3 h-3" />
                {t(`roles.${profile?.role || 'business_owner'}`)}
              </StatusBadge>
            </div>

            <div className="flex items-center gap-3 min-w-0">
              {profile?.photoUrl || user?.photoURL ? (
                <img
                  src={profile?.photoUrl || user?.photoURL || ''}
                  alt={displayName || 'User avatar'}
                  className="w-12 h-12 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                />
              ) : (
                <div className="w-12 h-12 rounded-xl bg-[#101B35] text-[#079B87] dark:bg-[#079B87] dark:text-white font-display font-bold text-base flex items-center justify-center shrink-0">
                  {getInitials(displayName)}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="text-sm sm:text-base font-display font-bold text-[#101B35] dark:text-white truncate">
                  {displayName}
                </div>
                {accountEmail && (
                  <div className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {accountEmail}
                  </div>
                )}
              </div>
            </div>

            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
              <span className="text-slate-500 dark:text-slate-400 font-medium">
                {hasBusinesses
                  ? t('serviceHub.savedBusinessesCount', { count: businesses.length })
                  : t('serviceHub.setupNeededLabel')}
              </span>
              {hasBusinesses && canAccessModule('settings') && (
                <button
                  type="button"
                  onClick={() => navigate('/settings')}
                  className="inline-flex items-center gap-1 font-semibold text-[#079B87] dark:text-teal-400 hover:underline"
                >
                  <Settings className="w-3.5 h-3.5" />
                  <span>{t('nav.settings')}</span>
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Dedicated Business Selection Card */}
        <section
          aria-label={t('serviceHub.businessSelectionTitle')}
          className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl p-4 sm:p-5 shadow-[0_1px_3px_rgba(16,27,53,0.05)] flex flex-col lg:flex-row lg:items-center justify-between gap-4"
        >
          {currentWorkspace ? (
            <>
              <div className="flex items-center gap-3.5 min-w-0">
                <BusinessAvatar
                  name={currentWorkspace.name}
                  logoUrl={currentWorkspace.logoUrl}
                  size="md"
                />
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#066B5D] dark:text-teal-400">
                    {t('serviceHub.businessSelectionTitle')} · {t('serviceHub.activeWorkspaceLabel')}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 mt-0.5">
                    <span className="text-base sm:text-lg font-display font-bold text-[#101B35] dark:text-white truncate">
                      {currentWorkspace.name}
                    </span>
                    <StatusBadge
                      tone={
                        workspaceStatus === 'active'
                          ? 'success'
                          : workspaceStatus === 'inactive'
                            ? 'warning'
                            : 'neutral'
                      }
                    >
                      {workspaceStatus === 'active'
                        ? t('multiBusiness.statusActive')
                        : workspaceStatus === 'inactive'
                          ? t('multiBusiness.statusInactive')
                          : t('multiBusiness.statusArchived')}
                    </StatusBadge>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      {currentWorkspace.industry}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono font-semibold text-[#079B87] dark:text-teal-400">
                      {currentWorkspace.currency}
                    </span>
                    {currentWorkspace.location && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 truncate">
                          <MapPin className="w-3 h-3 shrink-0" />
                          <span className="truncate">{currentWorkspace.location}</span>
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setSwitcherOpen(true)}
                  className="inline-flex items-center gap-1.5 px-4 min-h-[42px] rounded-xl bg-[#101B35] hover:bg-[#19284C] dark:bg-[#079B87] dark:hover:bg-[#067F6F] text-white text-xs font-semibold transition-colors"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
                  <span>{t('multiBusiness.switchBtn')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCreateBizOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 min-h-[42px] rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/30 text-xs font-semibold text-[#066B5D] dark:text-teal-300 hover:bg-teal-100/80 dark:hover:bg-teal-900/40 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span>{t('multiBusiness.addNewBtn')}</span>
                </button>
                {businesses.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setOverviewOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
                  >
                    <Layers className="w-3.5 h-3.5 text-[#079B87] shrink-0" />
                    <span>{t('multiBusiness.overviewBtn')}</span>
                  </button>
                )}
              </div>
            </>
          ) : (
            <div className="w-full flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#066B5D] dark:text-teal-400">
                  {t('serviceHub.businessSelectionTitle')}
                </div>
                <p className="text-sm font-medium text-[#101B35] dark:text-white">
                  {t('serviceHub.newBusinessCue')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('/onboarding')}
                className="inline-flex items-center justify-center gap-1.5 px-5 min-h-[44px] rounded-xl bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold shrink-0 transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>{t('serviceHub.setupBiasharaBtn')}</span>
              </button>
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
            {inviteError && <p className="text-xs text-rose-300">{inviteError}</p>}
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

        {/* All 7 Main NEXORA MAX Service Cards */}
        <section
          aria-label={t('serviceHub.servicesAriaLabel')}
          className="space-y-5"
        >
          {/* Row 1: Flagship Operations (BIASHARA YANGU & FATILIA MZIGO) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
            {/* 1. BIASHARA YANGU */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl overflow-hidden flex flex-col shadow-[0_1px_3px_rgba(16,27,53,0.05)] hover:shadow-md transition-shadow">
              <div aria-hidden="true" className="h-1.5 w-full bg-[#079B87]" />
              <div className="p-5 sm:p-6 flex-1 flex flex-col justify-between gap-5">
                <div className="space-y-3.5">
                  <div className="flex items-start justify-between gap-3">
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
                    <h2 className="text-xl font-display font-bold tracking-tight text-[#101B35] dark:text-white">
                      {t('serviceHub.biasharaTitle')}
                    </h2>
                    <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                      {t('serviceHub.biasharaDesc')}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => navigate(biasharaRoute)}
                  className="w-full inline-flex items-center justify-center gap-2 px-5 min-h-[46px] rounded-xl bg-[#079B87] hover:bg-[#067F6F] text-white text-sm font-semibold transition-colors shadow-xs"
                >
                  <span>
                    {hasBusinesses
                      ? t('serviceHub.openBiasharaBtn')
                      : t('serviceHub.setupBiasharaBtn')}
                  </span>
                  <ArrowRight className="w-4 h-4 rtl:rotate-180" />
                </button>
              </div>
            </div>

            {/* 2. FATILIA MZIGO */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl overflow-hidden flex flex-col shadow-[0_1px_3px_rgba(16,27,53,0.05)] hover:shadow-md transition-shadow">
              <div aria-hidden="true" className="h-1.5 w-full bg-[#F59E0B]" />
              <div className="p-5 sm:p-6 flex-1 flex flex-col justify-between gap-5">
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="w-12 h-12 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0">
                      <PackageCheck className="w-6 h-6" />
                    </div>
                    <span className="text-[11px] font-mono font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                      NEXORA TRACK
                    </span>
                  </div>

                  <div className="space-y-1.5">
                    <h2 className="text-xl font-display font-bold tracking-tight text-[#101B35] dark:text-white">
                      {FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE ? t('serviceHub.mzigoTitle') : t('liveTracking.hubTitle')}
                    </h2>
                    <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                      {FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE ? t('serviceHub.mzigoDesc') : t('liveTracking.hubDesc')}
                    </p>
                  </div>

                  <form onSubmit={handleTrackSubmit} className="space-y-2">
                    <label
                      htmlFor="hub-tracking-input"
                      className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400"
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
                          className="w-full ps-10 pe-3 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-[#F59E0B]"
                        />
                      </div>
                      <div className="flex gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setQrOpen(true)}
                          aria-label={t('trackPublic.scanQrBtn')}
                          className="inline-flex items-center justify-center gap-1.5 px-3 min-h-[44px] rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 hover:bg-amber-100/70 text-amber-900 dark:text-amber-300 text-xs font-semibold"
                        >
                          <QrCode className="w-4 h-4" />
                          <span>{t('trackPublic.scanQrBtn')}</span>
                        </button>
                        <button
                          type="submit"
                          className="inline-flex items-center justify-center gap-1.5 px-4 min-h-[44px] rounded-xl bg-[#F59E0B] hover:bg-[#D97706] text-[#101B35] text-sm font-bold transition-colors"
                        >
                          <span>{t('trackPublic.trackBtn')}</span>
                        </button>
                      </div>
                    </div>
                    {trackError && (
                      <p className="text-xs text-rose-600 dark:text-rose-400">{trackError}</p>
                    )}
                  </form>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <Link
                    to="/track"
                    className="flex-1 min-w-[140px] inline-flex items-center justify-center gap-2 px-4 min-h-[44px] rounded-xl bg-[#101B35] hover:bg-[#19284D] dark:bg-amber-500 dark:hover:bg-amber-400 text-white dark:text-[#101B35] text-sm font-semibold transition-colors"
                  >
                    <Package className="w-4 h-4" />
                    <span>
                      {FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE ? t('serviceHub.openPublicTrackBtn') : t('liveTracking.openPortalBtn')}
                    </span>
                    <ArrowRight className="w-4 h-4 rtl:rotate-180" />
                  </Link>
                  <button
                    type="button"
                    onClick={() => {
                      if (!user || !user.emailVerified) {
                        navigate('/auth');
                      } else {
                        setSajiliOpen(true);
                      }
                    }}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 min-h-[44px] rounded-xl bg-[#F59E0B] hover:bg-[#D97706] text-[#101B35] text-xs font-bold shrink-0 transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                    <span>
                      {FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE ? t('serviceHub.sajiliQuickBtn') : t('liveTracking.createIdBtn')}
                    </span>
                  </button>
                  {FEATURE_FLAGS.ENABLE_TRANSPORTATION_MODULE && (
                    <button
                      type="button"
                      onClick={() => navigate('/driver')}
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 shrink-0"
                    >
                      <Truck className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                      <span>{t('serviceHub.openTransporterBtn')}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Row 2: Logistics, Delivery, Marketplace, Connect, AI */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 items-stretch">
            {/* 3. NEXORA LOGISTICS (controlled by feature flag) */}
            {FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl overflow-hidden flex flex-col shadow-[0_1px_3px_rgba(16,27,53,0.05)] hover:shadow-md transition-shadow">
                <div aria-hidden="true" className="h-1.5 w-full bg-[#101B35]" />
                <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                  <div className="space-y-3">
                    <div className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[#101B35] dark:text-slate-100 flex items-center justify-center">
                      <Truck className="w-5 h-5" />
                    </div>
                    <div className="space-y-1">
                      <h2 className="text-lg font-display font-bold tracking-tight text-[#101B35] dark:text-white">
                        {t('serviceHub.logisticsTitle')}
                      </h2>
                      <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                        {t('serviceHub.logisticsDesc')}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate(logisticsRoute)}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 min-h-[42px] rounded-xl bg-[#101B35] hover:bg-[#19284C] text-white text-xs sm:text-sm font-semibold transition-colors"
                  >
                    <span>{t('serviceHub.openLogisticsBtn')}</span>
                    <ArrowRight className="w-4 h-4 rtl:rotate-180" />
                  </button>
                </div>
              </div>
            )}

            {/* 4. NEXORA DELIVERY (controlled by feature flag) */}
            {FEATURE_FLAGS.ENABLE_DELIVERY_MODULE && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl overflow-hidden flex flex-col shadow-[0_1px_3px_rgba(16,27,53,0.05)] hover:shadow-md transition-shadow">
                <div aria-hidden="true" className="h-1.5 w-full bg-orange-600" />
                <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                  <div className="space-y-3">
                    <div className="w-11 h-11 rounded-xl bg-orange-50 dark:bg-orange-950/50 border border-orange-200 dark:border-orange-800 text-orange-600 dark:text-orange-400 flex items-center justify-center">
                      <Navigation className="w-5 h-5" />
                    </div>
                    <div className="space-y-1">
                      <h2 className="text-lg font-display font-bold tracking-tight text-[#101B35] dark:text-white">
                        {t('serviceHub.deliveryTitle')}
                      </h2>
                      <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                        {t('serviceHub.deliveryDesc')}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate(deliveryRoute)}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 min-h-[42px] rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs sm:text-sm font-semibold transition-colors"
                  >
                    <span>{t('serviceHub.openDeliveryBtn')}</span>
                    <ArrowRight className="w-4 h-4 rtl:rotate-180" />
                  </button>
                </div>
              </div>
            )}

            {/* 5. NEXORA MARKETPLACE (hidden when feature flag is off; preserved for future rollout) */}
            {FEATURE_FLAGS.ENABLE_MARKETPLACE && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl overflow-hidden flex flex-col shadow-[0_1px_3px_rgba(16,27,53,0.05)] hover:shadow-md transition-shadow">
                <div aria-hidden="true" className="h-1.5 w-full bg-emerald-600" />
                <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                  <div className="space-y-3">
                    <div className="w-11 h-11 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 flex items-center justify-center">
                      <Store className="w-5 h-5" />
                    </div>
                    <div className="space-y-1">
                      <h2 className="text-lg font-display font-bold tracking-tight text-[#101B35] dark:text-white">
                        {t('serviceHub.marketplaceTitle')}
                      </h2>
                      <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                        {t('serviceHub.marketplaceDesc')}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate(marketplaceRoute)}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 min-h-[42px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold transition-colors"
                  >
                    <span>{t('serviceHub.openMarketplaceBtn')}</span>
                    <ArrowRight className="w-4 h-4 rtl:rotate-180" />
                  </button>
                </div>
              </div>
            )}

            {/* 6. NEXORA AI (Central Intelligence Engine) */}
            <div
              className={`${
                FEATURE_FLAGS.ENABLE_MARKETPLACE &&
                !(FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE || FEATURE_FLAGS.ENABLE_DELIVERY_MODULE)
                  ? 'md:col-span-2 lg:col-span-1'
                  : 'md:col-span-2 lg:col-span-2'
              } bg-white dark:bg-slate-900 border border-cyan-200/80 dark:border-cyan-900/60 rounded-2xl overflow-hidden flex flex-col shadow-[0_1px_4px_rgba(8,145,178,0.08)] hover:shadow-md transition-shadow`}
            >
              <div aria-hidden="true" className="h-1.5 w-full bg-gradient-to-r from-[#0891B2] to-[#079B87]" />
              <div className="p-5 sm:p-6 flex-1 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
                <div className="flex items-start gap-4">
                  <div className="w-12 h-12 rounded-xl bg-cyan-50 dark:bg-cyan-950/50 border border-cyan-200 dark:border-cyan-800 text-[#0891B2] dark:text-cyan-400 flex items-center justify-center shrink-0">
                    <Bot className="w-6 h-6" />
                  </div>
                  <div className="space-y-1.5">
                    <h2 className="text-xl font-display font-bold tracking-tight text-[#101B35] dark:text-white">
                      {t('serviceHub.aiTitle')}
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
                      {t('serviceHub.aiDesc')}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => navigate(aiRoute)}
                  className="px-5 min-h-[44px] shrink-0 inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#0891B2] to-[#079B87] hover:from-cyan-700 hover:to-[#067F6F] text-white text-xs sm:text-sm font-semibold transition-colors shadow-xs"
                >
                  <span>{t('serviceHub.openAiBtn')}</span>
                  <ArrowRight className="w-4 h-4 rtl:rotate-180" />
                </button>
              </div>
            </div>

            {/* 7. NEXORA CONNECT */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl overflow-hidden flex flex-col shadow-[0_1px_3px_rgba(16,27,53,0.05)] hover:shadow-md transition-shadow">
              <div aria-hidden="true" className="h-1.5 w-full bg-indigo-600" />
              <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="w-11 h-11 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                      <NexoraConnectIcon className="w-5 h-5" />
                    </div>
                    {messagingUnreadCount > 0 && (
                      <span className="px-2 py-0.5 rounded-md bg-indigo-600 text-white text-[11px] font-mono-tabular font-bold">
                        {messagingUnreadCount}
                      </span>
                    )}
                  </div>
                  <div className="space-y-1">
                    <h2 className="text-lg font-display font-bold tracking-tight text-[#101B35] dark:text-white">
                      {t('serviceHub.connectTitle')}
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                      {t('serviceHub.connectDesc')}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => navigate(connectRoute)}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 min-h-[42px] rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-semibold transition-colors"
                >
                  <span>{t('serviceHub.openConnectBtn')}</span>
                  <ArrowRight className="w-4 h-4 rtl:rotate-180" />
                </button>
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

      <SajiliMzigoWizard
        open={sajiliOpen}
        onClose={() => setSajiliOpen(false)}
        onCreated={(res) => {
          setSajiliOpen(false);
          navigate(`/track/${encodeURIComponent(res.trackingCode)}`);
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
