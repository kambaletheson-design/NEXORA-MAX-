import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  BarChart3,
  Bell,
  Bot,
  Boxes,
  Briefcase,
  Building2,
  ChevronRight,
  Clock,
  Coins,
  CreditCard,
  FileBarChart,
  FileCheck,
  FileSpreadsheet,
  Globe,
  LogOut,
  MapPin,
  Package,
  Plus,
  Receipt,
  ScanLine,
  Search,
  Settings,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Sprout,
  Store,
  TrendingUp,
  Truck,
  UserCheck,
  Users,
  Wallet,
  Wheat,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useAiAvailability } from '../lib/aiConfig';

interface MoreItem {
  id: string;
  label: string;
  to: string;
  icon: React.ComponentType<{ className?: string }>;
}

interface MoreCategory {
  id: string;
  title: string;
  items: MoreItem[];
}

export function MorePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { profile, businesses, activeBusiness, switchBusiness, logout, language } = useAuth();
  const aiStatus = useAiAvailability();
  const [search, setSearch] = useState('');

  const categories: MoreCategory[] = useMemo(
    () => [
      {
        id: 'business',
        title: t('more.categories.business'),
        items: [
          { id: 'crm', label: language === 'sw' ? 'Wateja (CRM)' : 'Customers (CRM)', to: '/crm', icon: UserCheck },
          { id: 'purchases', label: t('more.items.purchases'), to: '/purchases', icon: ShoppingBag },
          { id: 'suppliers', label: t('more.items.suppliers'), to: '/partners?tab=suppliers', icon: Building2 },
          { id: 'employees', label: t('more.items.employees'), to: '/partners?tab=employees', icon: Users },
          { id: 'invoices', label: t('more.items.invoices'), to: '/sales?view=invoices', icon: Receipt },
          { id: 'receipts', label: t('more.items.receipts'), to: '/sales?view=receipts', icon: FileCheck },
          { id: 'income', label: t('more.items.income'), to: '/income', icon: TrendingUp },
          { id: 'financialReports', label: t('more.items.financialReports'), to: '/reports?section=pnl', icon: BarChart3 },
          { id: 'debtManagement', label: t('more.items.debtManagement'), to: '/reports?section=debts', icon: Wallet },
        ],
      },
      {
        id: 'agriculture',
        title: t('more.categories.agriculture'),
        items: [
          { id: 'farmManagement', label: t('more.items.farmManagement'), to: '/agriculture?tab=farms', icon: MapPin },
          { id: 'crops', label: t('more.items.crops'), to: '/agriculture?tab=crops', icon: Sprout },
          { id: 'harvests', label: t('more.items.harvests'), to: '/agriculture?tab=harvests', icon: Wheat },
          { id: 'agroInventory', label: t('more.items.agroInventory'), to: '/agriculture?tab=stock', icon: Boxes },
        ],
      },
      {
        id: 'logistics',
        title: t('more.categories.logistics'),
        items: [
          { id: 'nxDashboard', label: 'NEXORA TRACK', to: '/logistics?tab=dashboard', icon: Truck },
          { id: 'driverConsole', label: t('logistics.nx.openDriverConsole'), to: '/driver', icon: Truck },
          { id: 'shipments', label: t('more.items.shipments'), to: '/logistics?tab=shipments', icon: FileSpreadsheet },
          { id: 'qrScanner', label: t('logistics.nx.tabScanner'), to: '/logistics?tab=scanner', icon: ScanLine },
          { id: 'deliveries', label: t('more.items.deliveries'), to: '/logistics?tab=deliveries', icon: MapPin },
          { id: 'vehicles', label: t('more.items.vehicles'), to: '/logistics?tab=vehicles', icon: Truck },
          { id: 'drivers', label: t('more.items.drivers'), to: '/logistics?tab=drivers', icon: UserCheck },
          { id: 'cargo', label: t('more.items.cargo'), to: '/logistics?tab=shipments&view=cargo', icon: Package },
          { id: 'publicTrack', label: t('logistics.nx.publicPortalBtn'), to: '/track', icon: Globe },
        ],
      },
      {
        id: 'trade',
        title: t('more.categories.trade'),
        items: [
          { id: 'nexoraSocial', label: t('nav.social'), to: '/social', icon: Sparkles },
          { id: 'b2bMarketplace', label: t('more.items.b2bMarketplace'), to: '/marketplace?tab=listings', icon: Store },
          { id: 'community', label: t('more.items.community'), to: '/community', icon: Globe },
          { id: 'productListings', label: t('more.items.productListings'), to: '/marketplace?tab=listings', icon: ShoppingCart },
          { id: 'buyers', label: t('more.items.buyers'), to: '/marketplace?tab=buyers', icon: Briefcase },
          { id: 'orders', label: t('more.items.orders'), to: '/marketplace?tab=orders', icon: ShoppingBag },
        ],
      },
      {
        id: 'intelligence',
        title: t('more.categories.intelligence'),
        items: [
          { id: 'nexoraAi', label: t('more.items.nexoraAi'), to: '/ai', icon: Bot },
          { id: 'smartScan', label: t('nav.smartScan'), to: '/smart-scan', icon: ScanLine },
          { id: 'dailyNotifications', label: t('nav.notifications'), to: '/notifications', icon: Bell },
          { id: 'securityHub', label: t('guard.brand'), to: '/security', icon: ShieldCheck },
          { id: 'businessAnalytics', label: t('more.items.businessAnalytics'), to: '/dashboard', icon: BarChart3 },
          { id: 'aiReports', label: t('more.items.aiReports'), to: '/ai?section=reports', icon: FileBarChart },
        ],
      },
      {
        id: 'settings',
        title: t('more.categories.settings'),
        items: [
          { id: 'businessProfile', label: t('more.items.businessProfile'), to: '/settings?section=business', icon: Building2 },
          { id: 'currency', label: t('more.items.currency'), to: '/settings?section=currency', icon: Coins },
          { id: 'timezone', label: t('more.items.timezone'), to: '/settings?section=timezone', icon: Clock },
          { id: 'language', label: t('more.items.language'), to: '/settings?section=language', icon: Globe },
          { id: 'notifications', label: t('more.items.notifications'), to: '/settings?section=notifications', icon: Bell },
          { id: 'accountSettings', label: t('more.items.accountSettings'), to: '/settings?section=account', icon: Settings },
          { id: 'plansBilling', label: t('more.items.plansBilling'), to: '/plans', icon: CreditCard },
          { id: 'auditLog', label: t('more.items.auditLog'), to: '/audit', icon: ShieldCheck },
        ],
      },
    ],
    [t, aiStatus],
  );

  const filteredCategories = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return categories;
    return categories
      .map((cat) => ({
        ...cat,
        items: cat.items.filter(
          (item) =>
            item.label.toLowerCase().includes(q) || cat.title.toLowerCase().includes(q),
        ),
      }))
      .filter((cat) => cat.items.length > 0);
  }, [categories, search]);

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {t('more.title')}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            {t('more.subtitle')}
          </p>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('more.searchPlaceholder')}
            className="w-full ps-9 pe-3 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
          />
        </div>
      </div>

      {/* Workspace Quick Switcher */}
      {activeBusiness && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {t('common.switchBusiness')}
            </div>
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate mt-0.5">
              {activeBusiness.name} ·{' '}
              <span className="font-mono-tabular text-teal-700 dark:text-teal-400">
                {activeBusiness.currency}
              </span>{' '}
              · <span className="text-xs font-normal text-slate-500">{activeBusiness.timezone || 'UTC'}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {businesses.length > 1 && (
              <select
                aria-label={t('common.switchBusiness')}
                value={activeBusiness.id}
                onChange={(e) => void switchBusiness(e.target.value)}
                className="px-3 min-h-[44px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-medium"
              >
                {businesses.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.currency})
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={() => navigate('/onboarding')}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[44px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-teal-700 dark:text-teal-400 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              <Plus className="w-4 h-4" />
              {t('common.newWorkspace')}
            </button>
          </div>
        </div>
      )}

      {/* Categorized Navigation Grid */}
      {filteredCategories.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-sm text-slate-500">
          {t('common.noData')}
        </div>
      ) : (
        <div className="space-y-6">
          {filteredCategories.map((cat) => (
            <section key={cat.id} className="space-y-3">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 px-1">
                {cat.title}
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {cat.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => navigate(item.to)}
                      className="w-full min-h-[52px] px-4 py-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-teal-500/60 dark:hover:border-teal-500/60 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors flex items-center justify-between gap-3 text-start active:scale-[0.99]"
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <span className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 text-teal-700 dark:text-teal-400 flex items-center justify-center shrink-0">
                          <Icon className="w-4 h-4" />
                        </span>
                        <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {item.label}
                        </span>
                      </span>
                      <ChevronRight className="w-4 h-4 text-slate-400 shrink-0 rtl:rotate-180" />
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Account & Sign Out Footer */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        {profile && (
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              {profile.displayName}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {t(`roles.${profile.role}`)}
            </div>
          </div>
        )}
        <button
          type="button"
          onClick={() => void logout()}
          className="inline-flex items-center justify-center gap-2 px-4 min-h-[44px] rounded-lg border border-red-200 dark:border-red-900/60 text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
        >
          <LogOut className="w-4 h-4" />
          <span>{t('common.signOut')}</span>
        </button>
      </div>
    </div>
  );
}
