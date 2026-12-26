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
  Layers,
  LogOut,
  MapPin,
  MessageSquareHeart,
  Package,
  Plus,
  Receipt,
  Repeat,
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
import { FEATURE_FLAGS } from '../config/featureFlags';
import { useAiAvailability } from '../lib/aiConfig';
import { ModuleHeader } from '../components/ui/ModuleChrome';
import { getModuleTheme, type ModuleKey } from '../lib/moduleTheme';
import { BusinessAvatar } from '../components/business/BusinessAvatar';
import { BusinessSwitcherModal } from '../components/business/BusinessSwitcherModal';
import { CreateBusinessModal } from '../components/business/CreateBusinessModal';
import { MultiBusinessOverviewModal } from '../components/business/MultiBusinessOverviewModal';
import { NexoraConnectIcon } from '../components/messaging/NexoraConnectButton';
import { buildNexoraConnectUrl } from '../../shared/messagingEngine';
import {
  canAccessCompanyManagement,
  isCompanyWorkspace,
} from '../../shared/companyEngine';
import type { BusinessModulePermission } from '../types/domain';

interface MoreItem {
  id: string;
  label: string;
  to: string;
  icon: React.ComponentType<{ className?: string }>;
  module: ModuleKey;
  perm?: BusinessModulePermission;
  anyPerm?: BusinessModulePermission[];
  badgeCount?: number;
}

interface MoreCategory {
  id: string;
  title: string;
  items: MoreItem[];
}

export function MorePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    profile,
    isAdmin,
    businesses,
    activeBusiness,
    isActiveBusinessOwner,
    activeBusinessRole,
    activeBusinessPermissions,
    canAccessModule,
    logout,
    language,
    messagingUnreadCount,
  } = useAuth();
  const aiStatus = useAiAvailability();
  const [search, setSearch] = useState('');
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [overviewOpen, setOverviewOpen] = useState(false);

  const showCompanyItem =
    canAccessCompanyManagement({
      business: activeBusiness,
      role: activeBusinessRole,
      permissions: activeBusinessPermissions,
      isPlatformAdmin: isAdmin,
    }) || (!isCompanyWorkspace(activeBusiness) && isActiveBusinessOwner);

  const categories: MoreCategory[] = useMemo(
    () => [
      {
        id: 'business',
        title: t('more.categories.business'),
        items: [
          ...(showCompanyItem
            ? [{ id: 'company', label: t('company.navLabel'), to: '/company', icon: Building2, module: 'settings' as ModuleKey }]
            : []),
          { id: 'crm', label: t('more.items.crm'), to: '/crm', icon: UserCheck, module: 'customers', perm: 'customers' },
          { id: 'purchases', label: t('more.items.purchases'), to: '/purchases', icon: ShoppingBag, module: 'finance', perm: 'finance' },
          { id: 'suppliers', label: t('more.items.suppliers'), to: '/partners?tab=suppliers', icon: Building2, module: 'customers', perm: 'customers' },
          { id: 'employees', label: t('more.items.employees'), to: '/partners?tab=employees', icon: Users, module: 'customers', perm: 'customers' },
          { id: 'invoices', label: t('more.items.invoices'), to: '/sales?view=invoices', icon: Receipt, module: 'sales', perm: 'sales' },
          { id: 'receipts', label: t('more.items.receipts'), to: '/sales?view=receipts', icon: FileCheck, module: 'sales', perm: 'sales' },
          { id: 'income', label: t('more.items.income'), to: '/income', icon: TrendingUp, module: 'finance', perm: 'finance' },
          { id: 'financialReports', label: t('more.items.financialReports'), to: '/reports?section=pnl', icon: BarChart3, module: 'reports', perm: 'reports' },
          { id: 'debtManagement', label: t('more.items.debtManagement'), to: '/debts', icon: Wallet, module: 'debts', anyPerm: ['sales', 'finance', 'reports', 'customers'] },
        ],
      },
      ...(FEATURE_FLAGS.ENABLE_AGRICULTURE_MODULE
        ? [
            {
              id: 'agriculture',
              title: t('more.categories.agriculture'),
              items: [
                { id: 'farmManagement', label: t('more.items.farmManagement'), to: '/agriculture?tab=farms', icon: MapPin, module: 'agriculture' as ModuleKey, perm: 'inventory' as const },
                { id: 'crops', label: t('more.items.crops'), to: '/agriculture?tab=crops', icon: Sprout, module: 'agriculture' as ModuleKey, perm: 'inventory' as const },
                { id: 'harvests', label: t('more.items.harvests'), to: '/agriculture?tab=harvests', icon: Wheat, module: 'agriculture' as ModuleKey, perm: 'inventory' as const },
                { id: 'agroInventory', label: t('more.items.agroInventory'), to: '/agriculture?tab=stock', icon: Boxes, module: 'agriculture' as ModuleKey, perm: 'inventory' as const },
              ],
            },
          ]
        : []),
      FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE ||
      FEATURE_FLAGS.ENABLE_DELIVERY_MODULE ||
      FEATURE_FLAGS.ENABLE_TRANSPORTATION_MODULE
        ? {
            id: 'logistics',
            title: t('more.categories.logistics'),
            items: [
              { id: 'nxDashboard', label: 'NEXORA TRACK', to: '/logistics?tab=dashboard', icon: Truck, module: 'tracking', perm: 'logistics' },
              ...(FEATURE_FLAGS.ENABLE_TRANSPORTATION_MODULE
                ? [{ id: 'driverConsole', label: t('logistics.nx.openDriverConsole'), to: '/driver', icon: Truck, module: 'tracking' as ModuleKey, perm: 'logistics' as const }]
                : []),
              { id: 'shipments', label: t('more.items.shipments'), to: '/logistics?tab=shipments', icon: FileSpreadsheet, module: 'tracking', perm: 'logistics' },
              { id: 'qrScanner', label: t('logistics.nx.tabScanner'), to: '/logistics?tab=scanner', icon: ScanLine, module: 'tracking', perm: 'logistics' },
              ...(FEATURE_FLAGS.ENABLE_DELIVERY_MODULE
                ? [{ id: 'deliveries', label: t('more.items.deliveries'), to: '/logistics?tab=deliveries', icon: MapPin, module: 'tracking' as ModuleKey, perm: 'logistics' as const }]
                : []),
              { id: 'vehicles', label: t('more.items.vehicles'), to: '/logistics?tab=vehicles', icon: Truck, module: 'tracking', perm: 'logistics' },
              ...(FEATURE_FLAGS.ENABLE_TRANSPORTATION_MODULE
                ? [{ id: 'drivers', label: t('more.items.drivers'), to: '/logistics?tab=drivers', icon: UserCheck, module: 'tracking' as ModuleKey, perm: 'logistics' as const }]
                : []),
              { id: 'cargo', label: t('more.items.cargo'), to: '/logistics?tab=shipments&view=cargo', icon: Package, module: 'tracking', perm: 'logistics' },
              { id: 'publicTrack', label: t('logistics.nx.publicPortalBtn'), to: '/track', icon: Globe, module: 'tracking' },
              { id: 'nearbyNav', label: t('nearby.navLabel'), to: '/nearby', icon: MapPin, module: 'tracking' },
            ],
          }
        : {
            id: 'liveTracking',
            title: t('liveTracking.moreCategoryTitle'),
            items: [
              { id: 'liveTrackingMap', label: t('liveTracking.moreOpenLabel'), to: '/track', icon: MapPin, module: 'tracking' },
              { id: 'nearbyNav', label: t('nearby.navLabel'), to: '/nearby', icon: MapPin, module: 'tracking' },
              { id: 'liveTrackingCreate', label: t('liveTracking.moreCreateLabel'), to: '/track?register=1', icon: Plus, module: 'tracking' },
            ],
          },
      {
        id: 'trade',
        title: FEATURE_FLAGS.ENABLE_MARKETPLACE || FEATURE_FLAGS.ENABLE_COMMUNITY || FEATURE_FLAGS.ENABLE_NEXORA_SOCIAL
          ? t('more.categories.trade')
          : t('nexoraConnect.brandTitle'),
        items: [
          {
            id: 'messages',
            label: t('nexoraConnect.brandTitle'),
            to: buildNexoraConnectUrl({ from: 'biashara' }),
            icon: NexoraConnectIcon,
            module: 'messages',
            badgeCount: messagingUnreadCount > 0 ? messagingUnreadCount : undefined,
          },
          ...(FEATURE_FLAGS.ENABLE_NEXORA_SOCIAL
            ? [{ id: 'nexoraSocial', label: t('nav.social'), to: '/social', icon: Sparkles, module: 'social' as const }]
            : []),
          ...(FEATURE_FLAGS.ENABLE_MARKETPLACE
            ? [
                { id: 'b2bMarketplace', label: t('more.items.b2bMarketplace'), to: '/marketplace?tab=listings', icon: Store, module: 'marketplace' as const, perm: 'sales' as const },
                { id: 'productListings', label: t('more.items.productListings'), to: '/marketplace?tab=listings', icon: ShoppingCart, module: 'marketplace' as const, perm: 'sales' as const },
                { id: 'buyers', label: t('more.items.buyers'), to: '/marketplace?tab=buyers', icon: Briefcase, module: 'marketplace' as const, perm: 'sales' as const },
                { id: 'orders', label: t('more.items.orders'), to: '/marketplace?tab=orders', icon: ShoppingBag, module: 'marketplace' as const, perm: 'sales' as const },
              ]
            : []),
          ...(FEATURE_FLAGS.ENABLE_COMMUNITY
            ? [{ id: 'community', label: t('more.items.community'), to: '/community', icon: Globe, module: 'social' as const }]
            : []),
        ],
      },
      {
        id: 'intelligence',
        title: t('more.categories.intelligence'),
        items: [
          { id: 'nexoraAi', label: t('more.items.nexoraAi'), to: '/ai', icon: Bot, module: 'ai', perm: 'ai' },
          { id: 'dailyNotifications', label: t('nav.notifications'), to: '/notifications', icon: Bell, module: 'reports', perm: 'reports' },
          { id: 'securityHub', label: t('guard.brand'), to: '/security', icon: ShieldCheck, module: 'settings', perm: 'settings' },
          { id: 'businessAnalytics', label: t('more.items.businessAnalytics'), to: '/dashboard', icon: BarChart3, module: 'dashboard' },
          { id: 'aiReports', label: t('more.items.aiReports'), to: '/ai?section=reports', icon: FileBarChart, module: 'ai', perm: 'ai' },
        ],
      },
      {
        id: 'settings',
        title: t('more.categories.settings'),
        items: [
          { id: 'businessProfile', label: t('more.items.businessProfile'), to: '/settings?section=business', icon: Building2, module: 'settings', perm: 'settings' },
          { id: 'currency', label: t('more.items.currency'), to: '/settings?section=currency', icon: Coins, module: 'settings', perm: 'settings' },
          { id: 'timezone', label: t('more.items.timezone'), to: '/settings?section=timezone', icon: Clock, module: 'settings', perm: 'settings' },
          { id: 'language', label: t('more.items.language'), to: '/settings?section=language', icon: Globe, module: 'settings', perm: 'settings' },
          { id: 'notifications', label: t('more.items.notifications'), to: '/settings?section=notifications', icon: Bell, module: 'settings', perm: 'settings' },
          { id: 'accountSettings', label: t('more.items.accountSettings'), to: '/settings?section=account', icon: Settings, module: 'settings', perm: 'settings' },
          { id: 'plansBilling', label: t('more.items.plansBilling'), to: '/plans', icon: CreditCard, module: 'finance', perm: 'finance' },
          { id: 'auditLog', label: t('more.items.auditLog'), to: '/audit', icon: ShieldCheck, module: 'reports', perm: 'reports' },
          { id: 'feedback', label: t('more.items.feedback'), to: '/feedback', icon: MessageSquareHeart, module: 'settings' },
          { id: 'privacyPolicy', label: t('more.items.privacyPolicy'), to: '/privacy-policy', icon: ShieldCheck, module: 'settings' },
        ],
      },
    ],
    [t, aiStatus, language, messagingUnreadCount],
  );

  const filteredCategories = useMemo(() => {
    const q = search.trim().toLowerCase();
    return categories
      .map((cat) => ({
        ...cat,
        items: cat.items.filter((item) => {
          if (item.anyPerm && !item.anyPerm.some((p) => canAccessModule(p))) return false;
          if (item.perm && !canAccessModule(item.perm)) return false;
          if (!q) return true;
          return item.label.toLowerCase().includes(q) || cat.title.toLowerCase().includes(q);
        }),
      }))
      .filter((cat) => cat.items.length > 0);
  }, [categories, search, canAccessModule]);

  return (
    <div className="space-y-6 max-w-5xl">
      <ModuleHeader
        module="settings"
        icon={Settings}
        title={t('more.title')}
        subtitle={t('more.subtitle')}
        actions={
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('more.searchPlaceholder')}
              className="w-full ps-9 pe-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-[#64748B]"
            />
          </div>
        }
      />

      {/* Workspace Quick Switcher */}
      {activeBusiness && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
          <div className="flex items-center gap-3 min-w-0">
            <BusinessAvatar
              name={activeBusiness.name}
              logoUrl={activeBusiness.logoUrl}
              size="md"
            />
            <div className="min-w-0">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {t('multiBusiness.currentBadge')} · {businesses.length} {t('multiBusiness.ownedLabel')}
              </div>
              <div className="text-sm font-display font-bold text-slate-900 dark:text-slate-100 truncate mt-0.5">
                {activeBusiness.name}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {activeBusiness.industry} ·{' '}
                <span className="font-mono-tabular text-[#079B87] dark:text-teal-400 font-semibold">
                  {activeBusiness.currency}
                </span>{' '}
                · {activeBusiness.timezone || 'Africa/Dar_es_Salaam'}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSwitcherOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[44px] rounded-xl bg-[#101B35] hover:bg-slate-800 dark:bg-[#079B87] dark:hover:bg-[#067F6F] text-white text-xs font-semibold transition-colors"
            >
              <Repeat className="w-3.5 h-3.5" />
              <span>{t('multiBusiness.switchBtn')}</span>
            </button>
            <button
              type="button"
              onClick={() => setOverviewOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              <Layers className="w-3.5 h-3.5 text-[#079B87]" />
              <span>{t('multiBusiness.overviewBtn')}</span>
            </button>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[44px] rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/30 text-xs font-semibold text-[#079B87] dark:text-teal-300 hover:bg-teal-100 dark:hover:bg-teal-900/40 transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>{t('multiBusiness.addNewBtn')}</span>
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
                  const itemTheme = getModuleTheme(item.module);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => navigate(item.to)}
                      className={`w-full min-h-[54px] px-4 py-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 nx-card-hover ${itemTheme.cardHoverBorder} transition-all flex items-center justify-between gap-3 text-start active:scale-[0.99]`}
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <span
                          className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${itemTheme.iconBoxClass}`}
                        >
                          <Icon className="w-4 h-4" />
                        </span>
                        <span className="text-sm font-medium text-[#101B35] dark:text-slate-100 truncate">
                          {item.label}
                        </span>
                      </span>
                      <span className="flex items-center gap-1.5 shrink-0">
                        {typeof item.badgeCount === 'number' && item.badgeCount > 0 && (
                          <span className="px-1.5 py-0.5 rounded-md bg-[#079B87] text-white text-[10px] font-mono-tabular font-bold">
                            {item.badgeCount > 99 ? '99+' : item.badgeCount}
                          </span>
                        )}
                        <ChevronRight className="w-4 h-4 text-slate-400 shrink-0 rtl:rotate-180" />
                      </span>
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
      <BusinessSwitcherModal
        open={switcherOpen}
        onClose={() => setSwitcherOpen(false)}
        onOpenCreate={() => setCreateOpen(true)}
        onOpenOverview={() => setOverviewOpen(true)}
      />

      <CreateBusinessModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
      />

      <MultiBusinessOverviewModal
        open={overviewOpen}
        onClose={() => setOverviewOpen(false)}
      />
    </div>
  );
}
