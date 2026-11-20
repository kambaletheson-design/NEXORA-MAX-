import React, { useEffect, useRef, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  BarChart3,
  Bell,
  Bot,
  Building2,
  ChevronDown,
  CreditCard,
  Globe,
  LayoutDashboard,
  LayoutGrid,
  LogOut,
  MessageCircle,
  Moon,
  Package,
  Plus,
  Receipt,
  ScanLine,
  Settings,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Sprout,
  Sun,
  TrendingUp,
  Truck,
  UserCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useAiAvailability } from '../../lib/aiConfig';
import { CurrencySelector } from '../ui/CurrencySelector';
import { NotificationCenter } from './NotificationCenter';
import {
  LANGUAGE_OPTIONS,
  type SupportedCurrency,
  type SupportedLanguage,
} from '../../types/domain';

export function AppShell({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation();
  const {
    isAdmin,
    profile,
    businesses,
    activeBusiness,
    switchBusiness,
    updateActiveBusinessSettings,
    theme,
    toggleTheme,
    language,
    changeLanguage,
    logout,
    foregroundPushToast,
    dismissForegroundPushToast,
  } = useAuth();
  const aiStatus = useAiAvailability();
  const [bizMenuOpen, setBizMenuOpen] = useState(false);
  const bizMenuRef = useRef<HTMLDivElement | null>(null);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    if (!bizMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (bizMenuRef.current && !bizMenuRef.current.contains(e.target as Node)) {
        setBizMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setBizMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [bizMenuOpen]);

  const navSections = [
    {
      id: 'business',
      label: t('more.categories.business'),
      items: [
        { to: '/dashboard', label: t('nav.dashboard'), icon: LayoutDashboard },
        { to: '/sales', label: t('nav.sales'), icon: Receipt },
        { to: '/inventory', label: t('nav.inventory'), icon: Package },
        { to: '/expenses', label: t('nav.expenses'), icon: Wallet },
        { to: '/partners', label: t('nav.partners'), icon: Users },
        { to: '/crm', label: language === 'sw' ? 'Wateja (CRM)' : 'Customers (CRM)', icon: UserCheck },
        { to: '/purchases', label: t('nav.purchases'), icon: ShoppingBag },
        { to: '/income', label: t('nav.income'), icon: TrendingUp },
        { to: '/reports', label: t('nav.reports'), icon: BarChart3 },
      ],
    },
    {
      id: 'agriculture',
      label: t('more.categories.agriculture'),
      items: [{ to: '/agriculture', label: t('nav.agriculture'), icon: Sprout }],
    },
    {
      id: 'logistics',
      label: t('more.categories.logistics'),
      items: [{ to: '/logistics', label: t('nav.logistics'), icon: Truck }],
    },
    {
      id: 'trade',
      label: t('more.categories.trade'),
      items: [
        { to: '/marketplace', label: t('nav.marketplace'), icon: ShoppingCart },
        { to: '/whatsapp', label: 'WhatsApp Business', icon: MessageCircle },
        { to: '/community', label: t('nav.community'), icon: Globe },
      ],
    },
    {
      id: 'intelligence',
      label: t('more.categories.intelligence'),
      items: [
        { to: '/ai', label: t('nav.ai'), icon: Bot },
        { to: '/scanner', label: language === 'sw' ? 'AI Stock Scanner' : 'AI Stock Scanner', icon: ScanLine },
        { to: '/notifications', label: t('nav.notifications'), icon: Bell },
        { to: '/security', label: t('guard.brand'), icon: ShieldCheck },
      ],
    },
  ];

  const utilityItems = [
    { to: '/more', label: t('bottomNav.more'), icon: LayoutGrid },
    { to: '/plans', label: t('nav.plans'), icon: CreditCard },
    { to: '/audit', label: t('nav.audit'), icon: ShieldCheck },
    { to: '/settings', label: t('nav.settings'), icon: Settings },
    ...(isAdmin ? [{ to: '/admin', label: t('nav.admin'), icon: ShieldCheck }] : []),
  ];

  const allItems = [...navSections.flatMap((s) => s.items), ...utilityItems];
  const currentNav = allItems.find((item) => location.pathname.startsWith(item.to));
  const currentTitle = currentNav?.label || t('nav.dashboard');

  const handleHeaderCurrencyChange = async (cur: SupportedCurrency) => {
    await updateActiveBusinessSettings({ currency: cur });
  };

  const handleHeaderLanguageChange = async (lang: SupportedLanguage) => {
    await changeLanguage(lang);
    if (activeBusiness) {
      await updateActiveBusinessSettings({ language: lang });
    }
  };

  const urlParams = new URLSearchParams(location.search);
  const partnersTab = urlParams.get('tab');
  const isCustomersActive =
    location.pathname.startsWith('/partners') &&
    partnersTab !== 'suppliers' &&
    partnersTab !== 'employees';

  const primaryBottomPaths = ['/dashboard', '/sales', '/inventory', '/expenses'];
  const isMoreActive =
    location.pathname.startsWith('/more') ||
    (!primaryBottomPaths.some((p) => location.pathname.startsWith(p)) && !isCustomersActive);

  const bottomNavItems = [
    {
      id: 'dashboard',
      label: t('bottomNav.dashboard'),
      to: '/dashboard',
      icon: LayoutDashboard,
      active: location.pathname.startsWith('/dashboard'),
    },
    {
      id: 'sales',
      label: t('bottomNav.sales'),
      to: '/sales',
      icon: Receipt,
      active: location.pathname.startsWith('/sales'),
    },
    {
      id: 'inventory',
      label: t('bottomNav.inventory'),
      to: '/inventory',
      icon: Package,
      active: location.pathname.startsWith('/inventory'),
    },
    {
      id: 'expenses',
      label: t('bottomNav.expenses'),
      to: '/expenses',
      icon: Wallet,
      active: location.pathname.startsWith('/expenses'),
    },
    {
      id: 'customers',
      label: t('bottomNav.customers'),
      to: '/partners?tab=customers',
      icon: Users,
      active: isCustomersActive,
    },
    {
      id: 'more',
      label: t('bottomNav.more'),
      to: '/more',
      icon: LayoutGrid,
      active: isMoreActive,
    },
  ];

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white dark:bg-slate-900 border-e border-slate-200 dark:border-slate-800">
      {/* Brand */}
      <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-md bg-slate-900 dark:bg-teal-600 text-white flex items-center justify-center font-display font-bold text-sm tracking-tight">
            N
          </div>
          <span className="font-display font-bold text-base tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
            NEXORA MAX
          </span>
        </div>
      </div>

      {/* Business Switcher */}
      {activeBusiness && (
        <div ref={bizMenuRef} className="p-3 border-b border-slate-200 dark:border-slate-800 relative">
          <button
            type="button"
            onClick={() => setBizMenuOpen((v) => !v)}
            aria-expanded={bizMenuOpen}
            className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-start hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                {activeBusiness.name}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {activeBusiness.currency} · {activeBusiness.timezone || 'UTC'}
              </div>
            </div>
            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
          </button>

          {bizMenuOpen && (
            <div className="absolute start-3 end-3 top-full mt-1 z-30 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-lg py-1">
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
                  <span className="truncate">{biz.name}</span>
                  <span className="font-mono text-[11px] text-slate-400 shrink-0 ms-2">
                    {biz.currency}
                  </span>
                </button>
              ))}
              <div className="border-t border-slate-200 dark:border-slate-800 mt-1 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setBizMenuOpen(false);
                    navigate('/onboarding');
                  }}
                  className="w-full px-3 py-2 text-start text-xs font-medium text-teal-700 dark:text-teal-400 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {t('common.newWorkspace')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Navigation Links */}
      <nav className="flex-1 overflow-y-auto p-3 space-y-5">
        {navSections.map((section) => (
          <div key={section.id} className="space-y-1">
            <div className="px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              {section.label}
            </div>
            {section.items.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={({ isActive }) =>
                    `flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                      isActive
                        ? 'bg-slate-900 text-white dark:bg-teal-600 dark:text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80 hover:text-slate-900 dark:hover:text-slate-100'
                    }`
                  }
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </NavLink>
              );
            })}
          </div>
        ))}

        <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1">
          {utilityItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-slate-900 text-white dark:bg-teal-600 dark:text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80 hover:text-slate-900 dark:hover:text-slate-100'
                  }`
                }
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </NavLink>
            );
          })}
        </div>
      </nav>

      {/* Account Footer */}
      <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2 shrink-0">
        {profile && (
          <div className="px-2 py-1">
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
          onClick={() => void logout()}
          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-red-600 dark:hover:text-red-400 transition-colors"
        >
          <LogOut className="w-4 h-4 shrink-0" />
          <span>{t('common.signOut')}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Contract: Compact mobile height (48px) + desktop height (64px) */}
        <header className="no-print h-12 lg:h-16 px-3 sm:px-6 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 sm:gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => navigate('/dashboard')}
              className="lg:hidden w-7 h-7 rounded-md bg-slate-900 dark:bg-teal-600 text-white flex items-center justify-center font-display font-bold text-xs shrink-0"
              aria-label={t('nav.dashboard')}
            >
              N
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <Building2 className="w-4 h-4 text-slate-400 hidden sm:block shrink-0" />
              <span className="text-slate-500 dark:text-slate-400 hidden sm:inline truncate max-w-[160px]">
                {activeBusiness?.name || 'NEXORA MAX'}
              </span>
              <span className="text-slate-300 dark:text-slate-700 hidden sm:inline">/</span>
              <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                {currentTitle}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {activeBusiness && (
              <CurrencySelector
                compact
                align="end"
                value={activeBusiness.currency}
                onChange={handleHeaderCurrencyChange}
                ariaLabel={t('onboarding.currency')}
                searchPlaceholder={t('settings.searchCurrency')}
              />
            )}

            <div className="relative inline-flex items-center">
              <Globe className="w-3.5 h-3.5 text-slate-500 absolute start-2 pointer-events-none" />
              <select
                aria-label={t('common.language')}
                value={language}
                onChange={(e) => void handleHeaderLanguageChange(e.target.value as SupportedLanguage)}
                className="ps-7 pe-2 min-h-[38px] max-w-[88px] sm:max-w-none rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                {LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {opt.nativeName}
                  </option>
                ))}
              </select>
            </div>

            {activeBusiness && <NotificationCenter />}

            <button
              type="button"
              onClick={toggleTheme}
              className="w-9 h-9 min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              aria-label={theme === 'dark' ? t('common.lightMode') : t('common.darkMode')}
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 pb-24 lg:pb-8 max-w-[1440px] w-full mx-auto min-w-0">
          {foregroundPushToast && (
            <div
              role="status"
              className="mb-4 p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-teal-500/50 dark:border-teal-500/40 shadow-sm flex items-start justify-between gap-3"
            >
              <button
                type="button"
                onClick={() => {
                  const target = foregroundPushToast.route || '/notifications';
                  dismissForegroundPushToast();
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
          {children}
        </main>
      </div>

      {/* Mobile & Tablet Fixed Bottom Navigation Bar */}
      <nav
        aria-label="Mobile Navigation"
        className="no-print lg:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 pb-safe"
      >
        <div className="grid grid-cols-6 items-center h-14 max-w-2xl mx-auto px-1">
          {bottomNavItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigate(item.to)}
                aria-current={item.active ? 'page' : undefined}
                className={`relative flex flex-col items-center justify-center min-h-[48px] px-1 rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                  item.active
                    ? 'text-teal-700 dark:text-teal-400'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {item.active && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0.5 w-6 h-0.5 rounded-full bg-teal-600 dark:bg-teal-400"
                  />
                )}
                <Icon className="w-5 h-5 shrink-0" />
                <span className="text-[10px] font-medium tracking-tight mt-0.5 truncate max-w-full">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
