import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Activity,
  ArrowLeft,
  BadgeDollarSign,
  Coins,
  Cpu,
  HeadphonesIcon,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  Moon,
  ShieldCheck,
  Sun,
  Truck,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { HeaderLanguageToggle } from '../layout/HeaderLanguageToggle';
import { CurrencySelector } from '../ui/CurrencySelector';
import { hasHqPermission, type HqPermission, type HqRole } from '../../../shared/hqRbacEngine';
import type { SupportedCurrency, SupportedLanguage } from '../../types/domain';

export type HqNavSection =
  | 'executive'
  | 'staff'
  | 'finance'
  | 'currency'
  | 'technology'
  | 'customer_success'
  | 'marketing'
  | 'operations'
  | 'security'
  | 'audit';

interface HqNavItem {
  id: HqNavSection;
  labelKey: string;
  fallback: string;
  icon: React.ComponentType<{ className?: string }>;
  requiredPerm: HqPermission;
}

const HQ_NAV_ITEMS: HqNavItem[] = [
  { id: 'executive', labelKey: 'hq.nav.executive', fallback: 'Executive Overview', icon: LayoutDashboard, requiredPerm: 'hq.overview.read' },
  { id: 'finance', labelKey: 'hq.nav.finance', fallback: 'Finance & Admin', icon: BadgeDollarSign, requiredPerm: 'hq.finance.read' },
  { id: 'currency', labelKey: 'hq.nav.currency', fallback: 'Currency & FX', icon: Coins, requiredPerm: 'hq.currency.read' },
  { id: 'staff', labelKey: 'hq.nav.staff', fallback: 'Staff & Roles', icon: Users, requiredPerm: 'hq.staff.read' },
  { id: 'technology', labelKey: 'hq.nav.technology', fallback: 'Technology & Engineering', icon: Cpu, requiredPerm: 'hq.technology.read' },
  { id: 'customer_success', labelKey: 'hq.nav.customer_success', fallback: 'Customer Success', icon: HeadphonesIcon, requiredPerm: 'hq.support.read' },
  { id: 'marketing', labelKey: 'hq.nav.marketing', fallback: 'Marketing & Growth', icon: Megaphone, requiredPerm: 'hq.marketing.read' },
  { id: 'operations', labelKey: 'hq.nav.operations', fallback: 'Operations & Logistics', icon: Truck, requiredPerm: 'hq.operations.read' },
  { id: 'security', labelKey: 'hq.nav.security', fallback: 'Security & Compliance', icon: ShieldCheck, requiredPerm: 'hq.security.read' },
  { id: 'audit', labelKey: 'hq.nav.audit', fallback: 'Audit Logs', icon: Activity, requiredPerm: 'hq.audit.read' },
];

interface HqLayoutProps {
  activeSection: HqNavSection;
  onSelectSection: (section: HqNavSection) => void;
  staffRole: HqRole;
  staffEmail: string;
  staffName: string;
  displayCurrency: SupportedCurrency;
  onChangeDisplayCurrency: (cur: SupportedCurrency) => void;
  children: ReactNode;
}

export function HqLayout({
  activeSection,
  onSelectSection,
  staffRole,
  staffEmail,
  staffName,
  displayCurrency,
  onChangeDisplayCurrency,
  children,
}: HqLayoutProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { language, changeLanguage, theme, toggleTheme, logout } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const visibleItems = HQ_NAV_ITEMS.filter((item) => hasHqPermission(staffRole, item.requiredPerm));
  const currentItem = HQ_NAV_ITEMS.find((i) => i.id === activeSection) || HQ_NAV_ITEMS[0];

  const handleLangChange = async (lang: SupportedLanguage) => {
    await changeLanguage(lang);
  };

  const SidebarContent = (
    <div className="flex flex-col h-full bg-[#0A1428] text-slate-200 border-e border-slate-800">
      {/* Brand Header */}
      <div className="px-5 h-16 flex items-center justify-between border-b border-slate-800/90 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-[#1E4B8E] border border-[#94A3B8]/40 text-white flex items-center justify-center font-bold text-sm shrink-0">
            NX
          </div>
          <div className="min-w-0 leading-tight">
            <div className="text-sm font-bold tracking-tight text-white truncate">
              NEXORA <span className="text-[#93C5FD]">HQ</span>
            </div>
            <div className="text-[11px] text-[#94A3B8] truncate">
              {t('hq.brandSubtitle', 'Internal Management')}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
          aria-label="Close menu"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {visibleItems.map((item) => {
          const Icon = item.icon;
          const active = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectSection(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors text-start ${
                active
                  ? 'bg-[#1E4B8E] text-white'
                  : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0 opacity-90" />
              <span className="truncate">{t(item.labelKey, item.fallback)}</span>
            </button>
          );
        })}
      </nav>

      {/* Footer Profile & Links */}
      <div className="p-3 border-t border-slate-800/90 space-y-2 shrink-0">
        <div className="px-3 py-2 rounded-lg bg-[#0F1E3A] border border-slate-700/70">
          <div className="text-xs font-semibold text-white truncate">{staffName}</div>
          <div className="text-[11px] text-[#93C5FD] truncate">
            {t(`hq.roles.${staffRole}`, staffRole.replace(/_/g, ' '))}
          </div>
          <div className="text-[10px] text-slate-400 truncate mt-0.5">{staffEmail}</div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => navigate('/hub')}
            className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg border border-slate-700 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span className="truncate">{t('hq.backToApp', 'App')}</span>
          </button>
          <button
            type="button"
            onClick={() => void logout()}
            className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg border border-rose-900/70 bg-rose-950/30 text-xs font-medium text-rose-300 hover:bg-rose-900/50 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="truncate">{t('common.signOut', 'Sign out')}</span>
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] dark:bg-[#060D1A] text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[256px] shrink-0 h-screen sticky top-0">
        {SidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-[1px]"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 w-[268px] max-w-[85vw] h-full shadow-2xl">
            {SidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 h-16 px-4 sm:px-6 bg-white/95 dark:bg-[#0A1428]/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0 flex items-center gap-2 text-sm">
              <span className="hidden sm:inline text-slate-400 font-medium whitespace-nowrap">
                NEXORA HQ
              </span>
              <span className="hidden sm:inline text-slate-300 dark:text-slate-700">/</span>
              <h1 className="font-bold text-[#0F1E3A] dark:text-white truncate">
                {t(currentItem.labelKey, currentItem.fallback)}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <CurrencySelector
              compact
              align="end"
              value={displayCurrency}
              onChange={(cur) => onChangeDisplayCurrency(cur)}
              ariaLabel={t('currency.displayCurrency', 'Display currency')}
              searchPlaceholder={t('currency.searchPlaceholder', 'Search currency...')}
              dataTestId="hq-currency-selector"
            />
            <HeaderLanguageToggle
              language={language}
              onSelect={(lang) => void handleLangChange(lang)}
              ariaLabel={t('common.language', 'Language')}
            />
            <button
              type="button"
              onClick={toggleTheme}
              className="h-9 w-9 sm:h-10 sm:w-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
              aria-label="Toggle theme"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        {/* Viewport */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
