import React, { useEffect, useRef, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  BarChart3,
  Bell,
  Bot,
  Boxes,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  Globe,
  Home,
  Layers,
  LayoutDashboard,
  LayoutGrid,
  LogOut,
  MailCheck,
  MapPin,
  Menu,
  Moon,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Receipt,
  Search,
  Settings,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Sprout,
  Sun,
  TrendingUp,
  Truck,
  UserCheck,
  Users,
  Wallet,
  WifiOff,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { FEATURE_FLAGS } from '../../config/featureFlags';
import { useOffline } from '../../contexts/OfflineContext';
import { CurrencySelector } from '../ui/CurrencySelector';
import { NotificationCenter } from './NotificationCenter';
import { GlobalSearchBar } from './GlobalSearchBar';
import { HeaderLanguageToggle } from './HeaderLanguageToggle';
import { ConnectionStatusBadge } from '../offline/ConnectionStatusBadge';
import { OfflineSyncDrawer } from '../offline/OfflineSyncDrawer';
import { FloatingAiChat } from '../ai/FloatingAiChat';
import { PWAInstallButton } from '../offline/PWAInstallButton';
import { NexoraBrandLockup } from './NexoraLogo';
import { NexoraConnectButton, NexoraConnectIcon } from '../messaging/NexoraConnectButton';
import { SocialUploadBanner } from '../social/SocialUploadBanner';
import { BusinessAvatar } from '../business/BusinessAvatar';
import { BusinessSwitcherModal } from '../business/BusinessSwitcherModal';
import { CreateBusinessModal } from '../business/CreateBusinessModal';
import { MultiBusinessOverviewModal } from '../business/MultiBusinessOverviewModal';
import { buildNexoraConnectUrl } from '../../../shared/messagingEngine';
import { canAccessCompanyManagement } from '../../../shared/companyEngine';
import { getModuleTheme, type ModuleKey } from '../../lib/moduleTheme';
import type {
  BusinessModulePermission,
  SupportedCurrency,
  SupportedLanguage,
} from '../../types/domain';

function getInitials(name: string | undefined): string {
  const clean = (name || '').trim();
  if (!clean) return 'NX';
  const parts = clean.split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase();
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation();
  const {
    user,
    isAdmin,
    profile,
    privateInfo,
    businesses,
    activeBusiness,
    activeBusinessRole,
    activeBusinessPermissions,
    canAccessModule,
    pendingBusinessInvites,
    acceptPendingInvite,
    switchBusiness,
    updateActiveBusinessSettings,
    theme,
    toggleTheme,
    language,
    changeLanguage,
    isOnline,
    idleWarningSecondsLeft,
    extendActiveSession,
    logout,
    foregroundPushToast,
    dismissForegroundPushToast,
    smartAlertEvaluation,
    unreadBusinessNotifCount,
    messagingUnreadCount,
    debtMetrics,
  } = useAuth();
  const {
    connectionState,
    setDrawerOpen,
    lastSyncMessage,
    clearLastSyncMessage,
    totalPendingCount,
  } = useOffline();

  const location = useLocation();
  const navigate = useNavigate();

  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('nexora_sidebar_collapsed') === '1';
  });
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [moreModulesOpen, setMoreModulesOpen] = useState(false);
  const [bizMenuOpen, setBizMenuOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [switcherModalOpen, setSwitcherModalOpen] = useState(false);
  const [createBizOpen, setCreateBizOpen] = useState(false);
  const [overviewModalOpen, setOverviewModalOpen] = useState(false);
  const [acceptingInviteId, setAcceptingInviteId] = useState<string | null>(null);

  const bizMenuRef = useRef<HTMLDivElement | null>(null);
  const profileMenuRef = useRef<HTMLDivElement | null>(null);

  const toggleDesktopCollapse = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('nexora_sidebar_collapsed', next ? '1' : '0');
      } catch {
        // Ignore storage error
      }
      return next;
    });
  };

  useEffect(() => {
    setMobileNavOpen(false);
    setMobileSearchOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (bizMenuRef.current && !bizMenuRef.current.contains(e.target as Node)) {
        setBizMenuOpen(false);
      }
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setBizMenuOpen(false);
        setProfileMenuOpen(false);
        setMobileNavOpen(false);
        setMobileSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, []);

  const searchParams = new URLSearchParams(location.search);
  const dashView = searchParams.get('view');
  const isActiveMobileChatThread =
    (location.pathname.startsWith('/messages') &&
      Boolean(searchParams.get('chat') || searchParams.get('group'))) ||
    (location.pathname === '/ai' && searchParams.get('tab') === 'chat');

  const primarySidebarItems: Array<{
    id: string;
    to: string;
    label: string;
    icon: typeof Home;
    module: ModuleKey;
    perm?: BusinessModulePermission;
    anyPerm?: BusinessModulePermission[];
    badgeCount?: number;
    badgeCritical?: boolean;
    isActive: boolean;
  }> = [
    {
      id: 'home',
      to: '/dashboard',
      label: t('homeFeed.nav.home'),
      icon: Home,
      module: 'dashboard',
      isActive: location.pathname === '/dashboard' && dashView !== 'analytics',
    },
    {
      id: 'analytics',
      to: '/dashboard?view=analytics',
      label: t('homeFeed.nav.businessDashboard'),
      icon: LayoutDashboard,
      module: 'dashboard',
      isActive: location.pathname === '/dashboard' && dashView === 'analytics',
    },
    {
      id: 'sales',
      to: '/sales',
      label: t('homeFeed.nav.sales'),
      icon: Receipt,
      module: 'sales',
      perm: 'sales',
      isActive: location.pathname.startsWith('/sales'),
    },
    {
      id: 'inventory',
      to: '/inventory',
      label: t('homeFeed.nav.inventory'),
      icon: Package,
      module: 'inventory',
      perm: 'inventory',
      isActive: location.pathname.startsWith('/inventory'),
    },
    {
      id: 'debts',
      to: '/debts',
      label: t('homeFeed.nav.debts'),
      icon: Wallet,
      module: 'debts',
      anyPerm: ['sales', 'finance', 'reports', 'customers'],
      badgeCount: debtMetrics.overdueCount > 0 ? debtMetrics.overdueCount : undefined,
      badgeCritical: debtMetrics.overdueCount > 0,
      isActive: location.pathname.startsWith('/debts'),
    },
    {
      id: 'ai',
      to: '/ai',
      label: t('homeFeed.nav.aiAssistant'),
      icon: Bot,
      module: 'ai',
      perm: 'ai',
      isActive: location.pathname.startsWith('/ai'),
    },
    ...(FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE
      ? [{
          id: 'track',
          to: '/logistics',
          label: t('homeFeed.nav.nexoraTrack'),
          icon: Truck,
          module: 'tracking' as ModuleKey,
          perm: 'logistics' as BusinessModulePermission,
          isActive: location.pathname.startsWith('/logistics'),
        }]
      : [{
          id: 'track',
          to: '/track',
          label: t('liveTracking.navLabel'),
          icon: MapPin,
          module: 'tracking' as ModuleKey,
          isActive: location.pathname.startsWith('/track'),
        }]),
    {
      id: 'messages',
      to: buildNexoraConnectUrl({ from: 'biashara' }),
      label: t('nexoraConnect.brandTitle'),
      icon: NexoraConnectIcon,
      module: 'messages',
      badgeCount: messagingUnreadCount > 0 ? messagingUnreadCount : undefined,
      isActive: location.pathname.startsWith('/messages'),
    },
    {
      id: 'customers',
      to: '/crm',
      label: t('homeFeed.nav.customers'),
      icon: UserCheck,
      module: 'customers',
      perm: 'customers',
      isActive: location.pathname.startsWith('/crm'),
    },
    ...(FEATURE_FLAGS.ENABLE_MARKETPLACE
      ? [{
          id: 'marketplace',
          to: '/marketplace',
          label: t('homeFeed.nav.marketplace'),
          icon: ShoppingCart,
          module: 'marketplace' as ModuleKey,
          perm: 'sales' as BusinessModulePermission,
          isActive: location.pathname.startsWith('/marketplace'),
        }]
      : []),
    ...(FEATURE_FLAGS.ENABLE_NEXORA_SOCIAL
      ? [{
          id: 'social',
          to: '/social',
          label: t('nav.social'),
          icon: Sparkles,
          module: 'social' as ModuleKey,
          isActive: location.pathname.startsWith('/social'),
        }]
      : []),
    {
      id: 'reports',
      to: '/reports',
      label: t('homeFeed.nav.reports'),
      icon: BarChart3,
      module: 'reports',
      perm: 'reports',
      isActive: location.pathname.startsWith('/reports'),
    },
    {
      id: 'alerts',
      to: '/alerts',
      label: t('smartAlerts.navTitle'),
      icon: Bell,
      module: 'reports',
      anyPerm: ['reports', 'sales', 'inventory', 'finance', 'logistics'],
      badgeCount:
        unreadBusinessNotifCount > 0
          ? unreadBusinessNotifCount
          : (smartAlertEvaluation?.countsBySeverity.critical || 0) +
            (smartAlertEvaluation?.countsBySeverity.warning || 0),
      badgeCritical: (smartAlertEvaluation?.countsBySeverity.critical || 0) > 0,
      isActive:
        location.pathname.startsWith('/alerts') ||
        location.pathname.startsWith('/notifications'),
    },
    ...(canAccessCompanyManagement({
      business: activeBusiness,
      role: activeBusinessRole,
      permissions: activeBusinessPermissions,
      isPlatformAdmin: isAdmin,
    })
      ? [{
          id: 'company',
          to: '/company',
          label: t('company.navLabel'),
          icon: Building2,
          module: 'settings' as ModuleKey,
          isActive: location.pathname.startsWith('/company'),
        }]
      : []),
    {
      id: 'settings',
      to: '/settings',
      label: t('homeFeed.nav.settings'),
      icon: Settings,
      module: 'settings',
      perm: 'settings',
      isActive: location.pathname.startsWith('/settings'),
    },
  ];

  const secondaryModules: Array<{
    to: string;
    label: string;
    icon: typeof Truck;
    module: ModuleKey;
    perm?: BusinessModulePermission;
  }> = [
    ...(FEATURE_FLAGS.ENABLE_TRANSPORTATION_MODULE
      ? [{ to: '/driver', label: t('logistics.nx.openDriverConsole'), icon: Truck, module: 'tracking' as ModuleKey, perm: 'logistics' as BusinessModulePermission }]
      : []),
    { to: '/purchases', label: t('nav.purchases'), icon: ShoppingBag, module: 'finance', perm: 'finance' },
    { to: '/income', label: t('nav.income'), icon: TrendingUp, module: 'finance', perm: 'finance' },
    { to: '/expenses', label: t('nav.expenses'), icon: Wallet, module: 'finance', perm: 'finance' },
    { to: '/partners', label: t('nav.partners'), icon: Users, module: 'customers', perm: 'customers' },
    ...(FEATURE_FLAGS.ENABLE_AGRICULTURE_MODULE
      ? [{ to: '/agriculture', label: t('nav.agriculture'), icon: Sprout, module: 'agriculture' as ModuleKey, perm: 'inventory' as BusinessModulePermission }]
      : []),
    ...(FEATURE_FLAGS.ENABLE_COMMUNITY
      ? [{ to: '/community', label: t('nav.community'), icon: Globe, module: 'social' as ModuleKey }]
      : []),
    { to: '/security', label: t('guard.brand'), icon: ShieldCheck, module: 'settings', perm: 'settings' },
    { to: '/plans', label: t('nav.plans'), icon: CreditCard, module: 'finance', perm: 'finance' },
    { to: '/audit', label: t('nav.audit'), icon: Boxes, module: 'reports', perm: 'reports' },
    ...(isAdmin
      ? [
          { to: '/hq', label: 'NEXORA HQ', icon: ShieldCheck, module: 'admin' as ModuleKey },
          { to: '/admin', label: t('nav.admin'), icon: ShieldCheck, module: 'admin' as ModuleKey },
        ]
      : []),
  ];

  const visiblePrimarySidebarItems = primarySidebarItems.filter((item) => {
    if (item.anyPerm && item.anyPerm.length > 0) {
      return item.anyPerm.some((p) => canAccessModule(p));
    }
    return !item.perm || canAccessModule(item.perm);
  });
  const visibleSecondaryModules = secondaryModules.filter(
    (item) => !item.perm || canAccessModule(item.perm),
  );

  const isSecondaryRouteActive = visibleSecondaryModules.some((m) =>
    location.pathname.startsWith(m.to),
  );

  const handleHeaderCurrencyChange = async (cur: SupportedCurrency) => {
    await updateActiveBusinessSettings({ currency: cur });
  };

  const handleHeaderLanguageChange = async (lang: SupportedLanguage) => {
    await changeLanguage(lang);
    if (activeBusiness) {
      await updateActiveBusinessSettings({ language: lang });
    }
  };

  const mobileBottomItems: Array<{
    id: string;
    label: string;
    to: string;
    icon: typeof Home;
    module: ModuleKey;
    perm?: BusinessModulePermission;
    active: boolean;
    badgeCount?: number;
  }> = [
    {
      id: 'home',
      label: 'Nyumbani',
      to: '/dashboard',
      icon: Home,
      module: 'dashboard',
      active: location.pathname === '/' || location.pathname.startsWith('/dashboard'),
    },
    {
      id: 'reports',
      label: 'Ripoti',
      to: '/reports',
      icon: BarChart3,
      module: 'reports',
      active: location.pathname.startsWith('/reports'),
    },
    {
      id: 'alerts',
      label: 'Notifications',
      to: '/alerts',
      icon: Bell,
      module: 'reports',
      badgeCount: unreadBusinessNotifCount > 0 ? unreadBusinessNotifCount : undefined,
      active:
        location.pathname.startsWith('/alerts') ||
        location.pathname.startsWith('/notifications'),
    },
    {
      id: 'settings',
      label: 'Mipangilio',
      to: '/settings',
      icon: Settings,
      module: 'settings',
      active: location.pathname.startsWith('/settings'),
    },
  ];

  const visibleMobileBottomItems = mobileBottomItems;
  const mobileGridClass = 'grid-cols-4';

  const renderSidebarInner = (compact: boolean) => (
    <div className="flex flex-col h-full bg-white dark:bg-slate-900 border-e border-slate-200 dark:border-slate-800 select-none">
      {/* Business Workspace Switcher */}
      {activeBusiness && compact && (
        <div className="p-2.5 border-b border-slate-200 dark:border-slate-800 flex justify-center">
          <button
            type="button"
            onClick={() => setSwitcherModalOpen(true)}
            title={activeBusiness.name}
            aria-label={t('multiBusiness.switchBtn')}
            className="rounded-xl hover:ring-2 hover:ring-[#079B87]/50 transition-all"
          >
            <BusinessAvatar
              name={activeBusiness.name}
              logoUrl={activeBusiness.logoUrl}
              size="sm"
            />
          </button>
        </div>
      )}

      {activeBusiness && !compact && (
        <div ref={bizMenuRef} className="p-3 border-b border-slate-200 dark:border-slate-800 relative">
          <button
            type="button"
            onClick={() => setBizMenuOpen((v) => !v)}
            aria-expanded={bizMenuOpen}
            className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-start hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <BusinessAvatar
                name={activeBusiness.name}
                logoUrl={activeBusiness.logoUrl}
                size="sm"
              />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {activeBusiness.name}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {activeBusiness.industry} · {activeBusiness.currency}
                </div>
              </div>
            </div>
            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
          </button>

          {bizMenuOpen && (
            <div className="absolute start-3 end-3 top-full mt-1 z-30 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg py-1">
              <div className="max-h-56 overflow-y-auto">
                {businesses.map((biz) => (
                  <button
                    key={biz.id}
                    type="button"
                    onClick={() => {
                      void switchBusiness(biz.id);
                      setBizMenuOpen(false);
                    }}
                    className={`w-full px-3 py-2 text-start text-xs flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-800 ${
                      biz.id === activeBusiness.id
                        ? 'font-semibold text-teal-700 dark:text-teal-400'
                        : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <span className="truncate flex items-center gap-2 min-w-0">
                      <BusinessAvatar name={biz.name} logoUrl={biz.logoUrl} size="xs" />
                      <span className="truncate">{biz.name}</span>
                      {biz.id === activeBusiness.id && <Check className="w-3.5 h-3.5 shrink-0" />}
                    </span>
                    <span className="font-mono text-[11px] text-slate-400 shrink-0 ms-2">
                      {biz.currency}
                    </span>
                  </button>
                ))}
              </div>
              <div className="border-t border-slate-200 dark:border-slate-800 mt-1 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setBizMenuOpen(false);
                    setSwitcherModalOpen(true);
                  }}
                  className="w-full px-3 py-2 text-start text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                >
                  <Layers className="w-3.5 h-3.5 text-[#079B87]" />
                  {t('multiBusiness.switchBtn')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBizMenuOpen(false);
                    setOverviewModalOpen(true);
                  }}
                  className="w-full px-3 py-2 text-start text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                >
                  <BarChart3 className="w-3.5 h-3.5 text-[#079B87]" />
                  {t('multiBusiness.overviewBtn')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBizMenuOpen(false);
                    setCreateBizOpen(true);
                  }}
                  className="w-full px-3 py-2 text-start text-xs font-semibold text-teal-700 dark:text-teal-400 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {t('multiBusiness.addNewBtn')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Navigation Links */}
      <nav aria-label="Main Navigation" className="flex-1 overflow-y-auto p-2.5 space-y-1">
        <button
          type="button"
          onClick={() => navigate('/hub')}
          title={compact ? t('serviceHub.menuLink') : undefined}
          className={`w-full flex items-center ${
            compact ? 'justify-center px-2' : 'gap-3 px-3'
          } min-h-[40px] rounded-xl text-xs font-semibold bg-slate-100/90 dark:bg-slate-800/80 text-[#101B35] dark:text-slate-100 hover:bg-teal-50 dark:hover:bg-teal-950/40 hover:text-[#079B87] dark:hover:text-teal-300 border border-slate-200/80 dark:border-slate-700/80 mb-2 transition-colors whitespace-nowrap`}
        >
          <LayoutGrid className="w-4 h-4 text-[#079B87] shrink-0" />
          {!compact && <span className="truncate flex-1 text-start">{t('serviceHub.menuLink')}</span>}
        </button>

        {visiblePrimarySidebarItems.map((item) => {
          const Icon = item.icon;
          const themeCfg = getModuleTheme(item.module);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => navigate(item.to)}
              title={compact ? item.label : undefined}
              aria-current={item.isActive ? 'page' : undefined}
              className={`w-full flex items-center ${
                compact ? 'justify-center px-2' : 'gap-3 px-3'
              } min-h-[42px] rounded-xl text-sm font-medium transition-all duration-150 whitespace-nowrap ${
                item.isActive
                  ? themeCfg.navActive
                  : 'text-slate-700 dark:text-slate-300 border border-transparent hover:bg-slate-100/90 dark:hover:bg-slate-800/80 hover:text-[#101B35] dark:hover:text-slate-100'
              }`}
            >
              <Icon
                className={`w-4.5 h-4.5 shrink-0 ${
                  item.isActive ? themeCfg.navIconActive : themeCfg.navIconIdle
                }`}
              />
              {!compact && (
                <>
                  <span className="truncate flex-1 text-start">{item.label}</span>
                  {typeof item.badgeCount === 'number' && item.badgeCount > 0 && (
                    <span
                      className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono-tabular font-bold shrink-0 ${
                        item.badgeCritical
                          ? 'bg-red-600 text-white'
                          : 'bg-orange-500 text-white'
                      }`}
                    >
                      {item.badgeCount > 99 ? '99+' : item.badgeCount}
                    </span>
                  )}
                </>
              )}
            </button>
          );
        })}

        {/* Expandable More Modules */}
        {visibleSecondaryModules.length > 0 && (
        <div className="pt-2 mt-2 border-t border-slate-200 dark:border-slate-800">
          {!compact && (
            <button
              type="button"
              onClick={() => setMoreModulesOpen((v) => !v)}
              aria-expanded={moreModulesOpen || isSecondaryRouteActive}
              className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors"
            >
              <span>{t('homeFeed.nav.moreOperations')}</span>
              {moreModulesOpen || isSecondaryRouteActive ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 rtl:rotate-180" />
              )}
            </button>
          )}

          {(moreModulesOpen || isSecondaryRouteActive || compact) && (
            <div className="mt-1 space-y-0.5">
              {visibleSecondaryModules.map((item) => {
                const Icon = item.icon;
                const themeCfg = getModuleTheme(item.module);
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    title={compact ? item.label : undefined}
                    className={({ isActive }) =>
                      `flex items-center ${
                        compact ? 'justify-center px-2' : 'gap-3 px-3'
                      } min-h-[38px] rounded-xl text-xs font-medium transition-all duration-150 whitespace-nowrap ${
                        isActive
                          ? themeCfg.navActive
                          : 'text-slate-600 dark:text-slate-400 border border-transparent hover:bg-slate-100/90 dark:hover:bg-slate-800/80 hover:text-[#101B35] dark:hover:text-slate-100'
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <Icon
                          className={`w-4 h-4 shrink-0 ${
                            isActive ? themeCfg.navIconActive : themeCfg.navIconIdle
                          }`}
                        />
                        {!compact && <span className="truncate">{item.label}</span>}
                      </>
                    )}
                  </NavLink>
                );
              })}
            </div>
          )}
        </div>
        )}
      </nav>

      {/* Collapse Toggle Footer on Desktop */}
      <div className="hidden lg:flex items-center justify-between p-2.5 border-t border-slate-200 dark:border-slate-800 shrink-0">
        {!compact && profile && (
          <div className="min-w-0 px-1">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
              {profile.displayName}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {t(`roles.${profile.role}`)}
            </div>
          </div>
        )}
        <button
          type="button"
          onClick={toggleDesktopCollapse}
          aria-label={compact ? t('common.sidebarExpand') : t('common.sidebarCollapse')}
          className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors ms-auto"
        >
          {compact ? (
            <PanelLeftOpen className="w-4 h-4" />
          ) : (
            <PanelLeftClose className="w-4 h-4" />
          )}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex flex-col overflow-x-clip bg-[#F1F5F9] dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Official Responsive NEXORA MAX Header */}
      <header className="no-print h-14 sm:h-[60px] lg:h-16 px-3.5 sm:px-5 lg:px-6 bg-white dark:bg-slate-900 border-b border-slate-100 dark:border-slate-800/90 flex items-center justify-between gap-2 sm:gap-4 sticky top-0 z-40 shadow-[0_2px_10px_rgba(16,27,53,0.04)]">
        {/* Left Zone: Brand Logo (mobile & desktop) + Desktop Search */}
        <div className="flex items-center gap-2 sm:gap-3 flex-1 min-w-0">
          <button
            type="button"
            onClick={() => navigate('/dashboard')}
            aria-label="NEXORA MAX"
            className="inline-flex items-center shrink-0 text-start rounded-xl px-0.5 py-1 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87]"
          >
            <NexoraBrandLockup />
          </button>

          <div className="hidden lg:block flex-1 max-w-md ms-2 lg:ms-3 min-w-0">
            <GlobalSearchBar />
          </div>
        </div>

        {/* Right Zone: Mobile = Notification Bell + Hamburger Menu | Desktop = Full Utility Bar */}
        <div className="flex items-center gap-2 shrink-0">
          {/* Desktop Controls: Currency + Connection + SW/EN/FR Language Selector + Dark Mode Toggle */}
          <div className="hidden lg:flex items-center gap-2">
            {activeBusiness && canAccessModule('settings') && (
              <CurrencySelector
                compact
                align="end"
                value={activeBusiness.currency}
                onChange={handleHeaderCurrencyChange}
                ariaLabel={t('onboarding.currency')}
                searchPlaceholder={t('settings.searchCurrency')}
              />
            )}

            <div className="hidden xl:flex items-center">
              <PWAInstallButton compact />
            </div>

            <div className="hidden lg:flex items-center">
              <ConnectionStatusBadge compact />
            </div>

            <HeaderLanguageToggle
              language={language}
              onSelect={(lang) => void handleHeaderLanguageChange(lang)}
              ariaLabel={t('common.language')}
            />
          </div>

          <span
            aria-hidden="true"
            className="hidden lg:block w-px h-5 bg-slate-200 dark:bg-slate-800 mx-0.5 shrink-0"
          />

          {/* Shared Actions: Dark Mode (Desktop), NEXORA CONNECT (Desktop), Notification Bell */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? t('common.lightMode') : t('common.darkMode')}
              className="hidden lg:flex w-10 h-10 items-center justify-center rounded-xl border border-slate-200/90 dark:border-slate-700/80 bg-slate-50/80 dark:bg-slate-800/60 text-[#101B35] dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87]"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <div className="hidden lg:flex">
              <NexoraConnectButton
                onClick={() => navigate(buildNexoraConnectUrl({ from: 'biashara' }))}
                unreadCount={messagingUnreadCount}
                active={location.pathname.startsWith('/messages')}
                ariaLabel={t('nexoraConnect.openAria')}
              />
            </div>

            {activeBusiness && <NotificationCenter />}

            {/* Mobile Hamburger Menu Button */}
            <button
              type="button"
              onClick={() => setMobileNavOpen((v) => !v)}
              aria-label="Toggle navigation menu"
              aria-expanded={mobileNavOpen}
              className="lg:hidden w-10 h-10 rounded-xl border border-slate-200/90 dark:border-slate-700/80 bg-white dark:bg-slate-800/80 flex items-center justify-center text-[#101B35] dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 shadow-[0_1px_2px_rgba(16,27,53,0.05)] transition-colors shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87]"
            >
              {mobileNavOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>

          <span
            aria-hidden="true"
            className="hidden lg:block w-px h-5 bg-slate-200 dark:bg-slate-800 mx-0.5 shrink-0"
          />

          {/* User Profile Avatar & Menu (Desktop) */}
          <div ref={profileMenuRef} className="relative shrink-0 hidden lg:block">
            <button
              type="button"
              onClick={() => setProfileMenuOpen((v) => !v)}
              aria-expanded={profileMenuOpen}
              aria-label={profile?.displayName || 'User menu'}
              className="relative flex items-center justify-center md:justify-start gap-2 w-8 h-8 min-[360px]:w-9 min-[360px]:h-9 md:w-auto md:h-10 md:ps-1.5 md:pe-2.5 rounded-xl border border-slate-200/90 dark:border-slate-700/80 bg-slate-50/80 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87]"
            >
              {profile?.photoUrl || user?.photoURL ? (
                <img
                  src={profile?.photoUrl || user?.photoURL || ''}
                  alt={profile?.displayName || 'User avatar'}
                  className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg object-cover shrink-0"
                />
              ) : (
                <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-[#101B35] text-[#079B87] dark:bg-[#079B87] dark:text-white text-[10px] sm:text-[11px] font-bold flex items-center justify-center shrink-0">
                  {getInitials(profile?.displayName)}
                </div>
              )}
              <span className="hidden xl:inline text-xs font-semibold text-slate-800 dark:text-slate-100 max-w-[110px] truncate">
                {profile?.displayName || t('common.account')}
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-slate-400 hidden md:block shrink-0 transition-transform ${
                  profileMenuOpen ? 'rotate-180' : ''
                }`}
              />
              {(!isOnline || totalPendingCount > 0 || connectionState === 'conflict' || connectionState === 'failed') && (
                <span
                  aria-hidden="true"
                  className={`md:hidden absolute -top-1 -end-1 w-2.5 h-2.5 rounded-full ring-2 ring-white dark:ring-slate-900 ${
                    connectionState === 'conflict' || connectionState === 'failed'
                      ? 'bg-rose-500'
                      : 'bg-amber-500'
                  }`}
                />
              )}
            </button>

            {profileMenuOpen && (
              <div className="absolute end-0 top-full mt-2 w-72 max-w-[calc(100vw-1rem)] z-50 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-xl py-2">
                <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2.5">
                  {profile?.photoUrl || user?.photoURL ? (
                    <img
                      src={profile?.photoUrl || user?.photoURL || ''}
                      alt={profile?.displayName || 'User avatar'}
                      className="w-9 h-9 rounded-xl object-cover shrink-0 border border-slate-200 dark:border-slate-700"
                    />
                  ) : (
                    <div className="w-9 h-9 rounded-xl bg-[#101B35] text-[#079B87] dark:bg-[#079B87] dark:text-white text-xs font-bold flex items-center justify-center shrink-0">
                      {getInitials(profile?.displayName)}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {profile?.displayName}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {privateInfo?.email || t(`roles.${profile?.role || 'business_owner'}`)}
                    </div>
                  </div>
                </div>

                {/* Mobile & Small Tablet Quick Preferences (Offline, Dark Mode, Currency, SW/EN/FR) */}
                <div className="md:hidden px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 space-y-2.5">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        setDrawerOpen(true);
                      }}
                      className={`flex-1 min-w-0 h-9 px-2.5 rounded-xl border text-xs font-semibold flex items-center justify-between gap-1.5 transition-colors ${
                        connectionState === 'conflict' || connectionState === 'failed'
                          ? 'border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200'
                          : !isOnline || totalPendingCount > 0
                            ? 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200'
                            : 'border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/80 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5 truncate">
                        {!isOnline ? (
                          <WifiOff className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span className="truncate">
                          {!isOnline
                            ? t('offline.statusOffline')
                            : totalPendingCount > 0
                              ? t('offline.statusPending', { count: totalPendingCount })
                              : t('offline.statusOnline')}
                        </span>
                      </span>
                      {totalPendingCount > 0 && (
                        <span className="font-mono-tabular text-[11px] font-bold shrink-0">
                          {totalPendingCount}
                        </span>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={toggleTheme}
                      aria-label={theme === 'dark' ? t('common.lightMode') : t('common.darkMode')}
                      className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 text-xs font-medium shrink-0"
                    >
                      {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                    </button>
                  </div>

                  <HeaderLanguageToggle
                    language={language}
                    onSelect={(lang) => void handleHeaderLanguageChange(lang)}
                    ariaLabel={t('common.language')}
                    fullWidth
                  />

                  {activeBusiness && canAccessModule('settings') && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        {t('onboarding.currency')}
                      </span>
                      <CurrencySelector
                        compact
                        align="end"
                        value={activeBusiness.currency}
                        onChange={handleHeaderCurrencyChange}
                        ariaLabel={t('onboarding.currency')}
                        searchPlaceholder={t('settings.searchCurrency')}
                      />
                    </div>
                  )}
                </div>

                <div className="py-1">
                  <button
                    type="button"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      navigate('/hub');
                    }}
                    className="w-full px-3.5 py-2 text-start text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2.5"
                  >
                    <LayoutGrid className="w-4 h-4 text-[#079B87]" />
                    <span>{t('serviceHub.menuLink')}</span>
                  </button>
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
                  <button
                    type="button"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      navigate('/plans');
                    }}
                    className="w-full px-3.5 py-2 text-start text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2.5"
                  >
                    <CreditCard className="w-4 h-4 text-slate-400" />
                    <span>{t('nav.plans')}</span>
                  </button>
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
      </header>

      {/* Expandable Mobile Global Search Bar */}
      {mobileSearchOpen && (
        <div className="no-print md:hidden px-3 py-2.5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 z-30">
          <GlobalSearchBar compactMobile onResultNavigate={() => setMobileSearchOpen(false)} />
        </div>
      )}

      {/* Body Layout: Left Sidebar + Fluid Main Content */}
      <div className="flex-1 flex min-w-0">
        {/* Desktop Left Sidebar */}
        <aside
          className={`hidden lg:block shrink-0 sticky lg:top-16 lg:h-[calc(100vh-4rem)] transition-all duration-150 ${
            sidebarCollapsed ? 'w-[72px]' : 'w-64'
          }`}
        >
          {renderSidebarInner(sidebarCollapsed)}
        </aside>

        {/* Mobile / Tablet Slide-Over Left Drawer */}
        {mobileNavOpen && (
          <div className="lg:hidden fixed inset-0 z-50 flex">
            <div
              className="fixed inset-0 bg-slate-950/50"
              onClick={() => setMobileNavOpen(false)}
              aria-hidden="true"
            />
            <div className="relative z-10 w-72 max-w-[85vw] h-full flex flex-col bg-white dark:bg-slate-900 shadow-2xl">
              <div className="h-14 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                <NexoraBrandLockup compact />
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(false)}
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
                  aria-label={t('common.close')}
                >
                  <ChevronLeft className="w-4 h-4 rtl:rotate-180" />
                </button>
              </div>
              <div className="flex-1 overflow-hidden">{renderSidebarInner(false)}</div>
            </div>
          </div>
        )}

        {/* Main Workspace Container */}
        <main
          className={`flex-1 max-w-[1440px] w-full mx-auto min-w-0 ${
            isActiveMobileChatThread
              ? 'p-0 sm:p-5 lg:p-6 pb-0 sm:pb-28 lg:pb-24'
              : 'p-3 sm:p-5 lg:p-6 pb-[calc(10rem+env(safe-area-inset-bottom,0px))] lg:pb-24'
          }`}
        >
          {!isOnline && (
            <div
              role="status"
              aria-live="polite"
              className="mb-4 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200"
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <WifiOff className="w-4 h-4 shrink-0 text-amber-700 dark:text-amber-300" />
                <div className="min-w-0 flex-1">
                  <span className="font-semibold">{t('offline.bannerTitle')}</span>{' '}
                  <span>{t('offline.bannerSubtitle')}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                className="px-3 min-h-[34px] rounded-lg bg-amber-900/10 dark:bg-amber-900/40 hover:bg-amber-900/20 font-semibold text-amber-950 dark:text-amber-100 whitespace-nowrap shrink-0"
              >
                {t('offline.viewQueueBtn')}
                {totalPendingCount > 0 ? ` (${totalPendingCount})` : ''}
              </button>
            </div>
          )}

          {lastSyncMessage && (
            <div
              role="status"
              aria-live="polite"
              className="mb-4 p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 flex items-center justify-between gap-3 text-xs text-emerald-900 dark:text-emerald-200"
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span className="font-medium truncate">{lastSyncMessage}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setDrawerOpen(true)}
                  className="px-2.5 py-1 rounded-md bg-emerald-900/10 dark:bg-emerald-900/40 font-semibold hover:bg-emerald-900/20 whitespace-nowrap"
                >
                  {t('offline.viewQueueBtn')}
                </button>
                <button
                  type="button"
                  onClick={clearLastSyncMessage}
                  aria-label={t('common.close')}
                  className="p-1 rounded-md text-emerald-700 dark:text-emerald-300 hover:bg-emerald-900/10"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {idleWarningSecondsLeft !== null && (
            <div
              role="alert"
              aria-live="assertive"
              className="mb-4 p-3.5 rounded-xl bg-slate-900 dark:bg-slate-800 text-white border border-teal-500/60 shadow-sm flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2.5 text-xs">
                <Clock className="w-4 h-4 text-teal-400 shrink-0" />
                <span>
                  {t('securityPrivacy.sessionExpiringWarning', {
                    seconds: idleWarningSecondsLeft,
                  })}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={extendActiveSession}
                  className="px-3.5 min-h-[38px] rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold transition-colors"
                >
                  {t('securityPrivacy.staySignedIn')}
                </button>
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="px-3 min-h-[38px] rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-medium transition-colors"
                >
                  {t('common.signOut')}
                </button>
              </div>
            </div>
          )}

          {foregroundPushToast && (
            <div
              role="status"
              className="mb-4 p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-teal-500/50 dark:border-teal-500/40 shadow-sm flex items-start justify-between gap-3"
            >
              <button
                type="button"
                onClick={() => {
                  const target = foregroundPushToast.route || '/notifications';
                  const targetBizId = foregroundPushToast.businessId;
                  dismissForegroundPushToast();
                  if (targetBizId && targetBizId !== activeBusiness?.id) {
                    void switchBusiness(targetBizId);
                  }
                  navigate(target);
                }}
                className="flex-1 flex items-start gap-3 text-start min-w-0"
              >
                <div className="w-8 h-8 rounded-lg bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 flex items-center justify-center shrink-0 text-teal-700 dark:text-teal-400">
                  <Bell className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {foregroundPushToast.title}
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 line-clamp-2">
                    {foregroundPushToast.body}
                  </div>
                </div>
              </button>
              <button
                type="button"
                onClick={dismissForegroundPushToast}
                aria-label={t('notificationCenter.dismiss')}
                className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
          {(FEATURE_FLAGS.ENABLE_NEXORA_SOCIAL || FEATURE_FLAGS.ENABLE_MARKETPLACE) && (
            <SocialUploadBanner />
          )}

          {pendingBusinessInvites.length > 0 && (
            <div className="mb-4 p-4 rounded-2xl bg-gradient-to-r from-[#101B35] via-slate-900 to-teal-950 text-white border border-teal-500/40 shadow-sm space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold text-teal-300">
                <MailCheck className="w-4 h-4 shrink-0" />
                <span>{t('multiBusiness.pendingInvitesBannerTitle')}</span>
              </div>
              <div className="space-y-2">
                {pendingBusinessInvites.map((inv) => (
                  <div
                    key={inv.id}
                    className="flex flex-wrap items-center justify-between gap-3 p-2.5 rounded-xl bg-white/10 border border-white/10"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-display font-bold truncate">
                        {inv.businessName}
                      </div>
                      <div className="text-[11px] text-slate-300 truncate">
                        {inv.invitedByName} · {t(`multiBusiness.roles.${inv.role}`)}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={acceptingInviteId === inv.id}
                      onClick={() => {
                        setAcceptingInviteId(inv.id);
                        void acceptPendingInvite(inv).finally(() => setAcceptingInviteId(null));
                      }}
                      className="px-3.5 min-h-[38px] rounded-xl bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold transition-colors disabled:opacity-50 shrink-0"
                    >
                      {acceptingInviteId === inv.id ? '...' : t('multiBusiness.acceptInviteBtn')}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {children}
        </main>
      </div>

      {/* Mobile Compact Bottom Navigation */}
      {!isActiveMobileChatThread && (
      <nav
        aria-label="Mobile Bottom Navigation"
        className="no-print lg:hidden fixed bottom-0 inset-x-0 z-40 bg-white dark:bg-slate-900 border-t border-slate-200/80 dark:border-slate-800 shadow-[0_-4px_20px_rgba(16,27,53,0.06)] pb-safe"
      >
        <div className={`grid ${mobileGridClass} items-center h-16 max-w-xl mx-auto px-1.5`}>
          {visibleMobileBottomItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigate(item.to)}
                aria-current={item.active ? 'page' : undefined}
                className={`relative flex flex-col items-center justify-center min-h-[52px] px-0.5 rounded-xl transition-all duration-150 active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] ${
                  item.active
                    ? 'text-[#2563EB] dark:text-blue-400 font-semibold'
                    : 'text-slate-500 dark:text-slate-400 hover:text-[#101B35] dark:hover:text-slate-200'
                }`}
              >
                <span
                  className={`relative flex items-center justify-center w-11 h-7 rounded-full transition-colors duration-150 ${
                    item.active ? 'bg-blue-50 dark:bg-blue-950/60' : ''
                  }`}
                >
                  <Icon className="w-5 h-5 shrink-0" />
                  {item.badgeCount && item.badgeCount > 0 && (
                    <span
                      aria-label={`${item.badgeCount} unread notifications`}
                      className="absolute -top-1 -end-1 min-w-[17px] h-[17px] px-1 rounded-full bg-red-600 text-white text-[10px] font-mono-tabular font-bold leading-[17px] text-center ring-2 ring-white dark:ring-slate-900"
                    >
                      {item.badgeCount > 99 ? '99+' : item.badgeCount}
                    </span>
                  )}
                </span>
                <span className="text-[11px] font-medium tracking-tight mt-0.5 truncate max-w-full">
                  {item.label}
                </span>
                {item.active && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-0.5 w-8 h-[3px] rounded-full bg-[#2563EB] dark:bg-blue-400"
                  />
                )}
              </button>
            );
          })}
        </div>
      </nav>
      )}

      {!isActiveMobileChatThread && !location.pathname.startsWith('/ai') && (
        <FloatingAiChat />
      )}

      <OfflineSyncDrawer />

      <BusinessSwitcherModal
        open={switcherModalOpen}
        onClose={() => setSwitcherModalOpen(false)}
        onOpenCreate={() => setCreateBizOpen(true)}
        onOpenOverview={() => setOverviewModalOpen(true)}
      />

      <CreateBusinessModal
        open={createBizOpen}
        onClose={() => setCreateBizOpen(false)}
      />

      <MultiBusinessOverviewModal
        open={overviewModalOpen}
        onClose={() => setOverviewModalOpen(false)}
      />
    </div>
  );
}
