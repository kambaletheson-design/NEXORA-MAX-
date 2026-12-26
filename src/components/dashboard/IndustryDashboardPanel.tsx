import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CreditCard,
  Factory,
  GitBranch,
  Info,
  Package,
  Receipt,
  ScanLine,
  ShoppingBag,
  ShoppingCart,
  SlidersHorizontal,
  Sprout,
  TrendingUp,
  Truck,
  Users,
  Wallet,
  Briefcase,
} from 'lucide-react';
import {
  computeIndustryDashboardMetrics,
  type IndustryDashboardKind,
} from '../../../shared/industryDashboards';
import { isCompanyWorkspace } from '../../../shared/companyEngine';
import {
  subscribeBusinessBranches,
  subscribeCompanyDepartments,
} from '../../services/companyService';
import { subscribeBusinessTeam } from '../../services/businessMemberService';
import { MoneyText } from '../ui/MoneyText';
import type {
  Business,
  CompanyBranch,
  CompanyDepartment,
  Crop,
  Customer,
  DebtRecord,
  Driver,
  Employee,
  Expense,
  Farm,
  Harvest,
  Income,
  Product,
  Purchase,
  Sale,
  Shipment,
  Supplier,
  SupportedCurrency,
  Vehicle,
} from '../../types/domain';
import type { DashboardShortcutId } from '../../lib/dashboardPreferences';

interface IndustryDashboardPanelProps {
  business: Business;
  todayBizDate: string;
  sales: Sale[];
  expenses: Expense[];
  incomes: Income[];
  products: Product[];
  debts: DebtRecord[];
  purchases: Purchase[];
  customers: Customer[];
  suppliers: Supplier[];
  employees: Employee[];
  shipments: Shipment[];
  drivers: Driver[];
  vehicles: Vehicle[];
  farms: Farm[];
  crops: Crop[];
  harvests: Harvest[];
  fmtMoney: (amount: number, txCurrency?: SupportedCurrency) => string;
  fmtNum: (value: number) => string;
  fmtDate: (isoDate: string) => string;
  canAccessCompany: boolean;
  onOpenCustomize: () => void;
  onOpenSmartScanner: () => void;
  shortcuts: readonly DashboardShortcutId[];
  shortcutRoutes: Record<DashboardShortcutId, { route: string; allowed: boolean }>;
}

const KIND_ICON: Record<IndustryDashboardKind, typeof Building2> = {
  retail: ShoppingBag,
  supermarket: ShoppingCart,
  restaurant: Receipt,
  transport: Truck,
  company: Building2,
  services: Briefcase,
  manufacturing: Factory,
  agriculture: Sprout,
  wholesale: Package,
};

interface StatTileProps {
  label: string;
  value: string;
  isMoney?: boolean;
  detail?: string;
  tone?: 'default' | 'positive' | 'warning' | 'danger';
  onClick?: () => void;
}

function SteelStatTile({
  label,
  value,
  isMoney = false,
  detail,
  tone = 'default',
  onClick,
}: StatTileProps) {
  const valueTone =
    tone === 'positive'
      ? 'text-emerald-700 dark:text-emerald-400'
      : tone === 'warning'
        ? 'text-amber-700 dark:text-amber-400'
        : tone === 'danger'
          ? 'text-rose-700 dark:text-rose-400'
          : 'text-[#101B35] dark:text-white';

  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      {...(onClick ? { type: 'button' as const, onClick } : {})}
      className={`text-start w-full min-w-0 rounded-xl bg-slate-50/80 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/70 p-3.5 transition-colors ${
        onClick
          ? 'cursor-pointer hover:border-[#335C81]/50 dark:hover:border-slate-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#335C81]'
          : ''
      }`}
    >
      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 leading-snug">
        {label}
      </div>
      <div className="mt-1.5 min-w-0">
        {isMoney ? (
          <MoneyText value={value} size="card" className={`font-bold ${valueTone}`} />
        ) : (
          <div className={`text-lg font-display font-bold font-mono-tabular leading-tight ${valueTone}`}>
            {value}
          </div>
        )}
      </div>
      {detail && (
        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-snug break-words">
          {detail}
        </div>
      )}
    </Tag>
  );
}

export function IndustryDashboardPanel({
  business,
  todayBizDate,
  sales,
  expenses,
  incomes,
  products,
  debts,
  purchases,
  customers,
  suppliers,
  employees,
  shipments,
  drivers,
  vehicles,
  farms,
  crops,
  harvests,
  fmtMoney,
  fmtNum,
  fmtDate,
  canAccessCompany,
  onOpenCustomize,
  onOpenSmartScanner,
  shortcuts,
  shortcutRoutes,
}: IndustryDashboardPanelProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  const [branches, setBranches] = useState<CompanyBranch[]>([]);
  const [departments, setDepartments] = useState<CompanyDepartment[]>([]);
  const [membersCount, setMembersCount] = useState(0);

  const isCompany = isCompanyWorkspace(business);

  // Only subscribe to company branch/department/team streams for company workspaces
  useEffect(() => {
    if (!isCompany || !canAccessCompany) {
      setBranches([]);
      setDepartments([]);
      setMembersCount(0);
      return;
    }
    const unsubBranches = subscribeBusinessBranches(business.id, (rows) => setBranches(rows));
    const unsubDepts = subscribeCompanyDepartments(business.id, (rows) => setDepartments(rows));
    const unsubTeam = subscribeBusinessTeam(
      business.id,
      (members) => {
        setMembersCount(members.filter((m) => m.status === 'active').length);
      },
      () => undefined,
    );
    return () => {
      unsubBranches();
      unsubDepts();
      unsubTeam();
    };
  }, [business.id, isCompany, canAccessCompany]);

  const metrics = useMemo(
    () =>
      computeIndustryDashboardMetrics({
        business,
        todayBizDate,
        sales,
        expenses,
        incomes,
        products,
        debts,
        purchases,
        customers,
        suppliers,
        employees,
        shipments,
        drivers,
        vehicles,
        farms,
        crops,
        harvests,
        branches,
        departments,
        membersCount,
      }),
    [
      business,
      todayBizDate,
      sales,
      expenses,
      incomes,
      products,
      debts,
      purchases,
      customers,
      suppliers,
      employees,
      shipments,
      drivers,
      vehicles,
      farms,
      crops,
      harvests,
      branches,
      departments,
      membersCount,
    ],
  );

  const KindIcon = KIND_ICON[metrics.kind];
  const visibleShortcuts = shortcuts.filter((id) => shortcutRoutes[id]?.allowed);

  // Determine honest availability note for categories requesting features not yet backed by Firestore collections
  const upcomingNoteKey =
    metrics.kind === 'supermarket'
      ? 'industryDashboard.notes.supermarketBarcode'
      : metrics.kind === 'restaurant'
        ? 'industryDashboard.notes.restaurantTables'
        : metrics.kind === 'services'
          ? 'industryDashboard.notes.servicesBookings'
          : metrics.kind === 'manufacturing'
            ? 'industryDashboard.notes.manufacturingLines'
            : null;

  return (
    <section
      aria-label={t(`industryDashboard.kinds.${metrics.kind}.title`)}
      className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-[0_2px_14px_rgba(16,27,53,0.05)] overflow-hidden"
    >
      {/* Steel Blue & Silver Header Strip */}
      <div className="bg-gradient-to-r from-[#101B35] via-[#1E3A5F] to-[#2B4C72] text-white px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-white/12 border border-white/15 flex items-center justify-center shrink-0">
            <KindIcon className="w-4.5 h-4.5 text-slate-100" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-display font-bold tracking-tight text-white truncate">
              {t(`industryDashboard.kinds.${metrics.kind}.title`)}
            </h2>
            <p className="text-xs text-slate-300 truncate">
              {business.industry || t(`industryDashboard.kinds.${metrics.kind}.subtitle`)}
              {' · '}
              {t('industryDashboard.liveDataLabel')}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenCustomize}
          className="min-h-[36px] px-3 rounded-lg bg-white/12 hover:bg-white/20 border border-white/20 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors shrink-0"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span>{t('industryDashboard.customizeBtn')}</span>
        </button>
      </div>

      <div className="p-4 sm:p-5 space-y-5">
        {/* INDUSTRY-SPECIFIC KPI GRIDS */}
        {metrics.kind === 'retail' && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
            <SteelStatTile
              label={t('industryDashboard.metrics.periodSales')}
              value={fmtMoney(metrics.periodSalesTotal)}
              isMoney
              detail={`${fmtNum(metrics.periodSalesCount)} ${t('industryDashboard.metrics.transactions')}`}
              onClick={() => navigate('/sales')}
            />
            <SteelStatTile
              label={t('industryDashboard.metrics.netProfit')}
              value={fmtMoney(metrics.netProfitEstimate)}
              isMoney
              tone={metrics.netProfitEstimate >= 0 ? 'positive' : 'danger'}
              detail={`${t('industryDashboard.metrics.expenses')}: ${fmtMoney(metrics.periodExpensesTotal)}`}
              onClick={() => navigate('/reports')}
            />
            <SteelStatTile
              label={t('industryDashboard.metrics.inventoryValue')}
              value={fmtMoney(metrics.stockCostValue)}
              isMoney
              detail={`${fmtNum(metrics.lowStockCount)} ${t('industryDashboard.metrics.lowStockAlerts')}`}
              tone={metrics.lowStockCount > 0 ? 'warning' : 'default'}
              onClick={() => navigate('/inventory')}
            />
            <SteelStatTile
              label={t('industryDashboard.metrics.outstandingDebts')}
              value={fmtMoney(metrics.outstandingDebtsTotal)}
              isMoney
              tone={metrics.outstandingDebtsTotal > 0 ? 'warning' : 'default'}
              detail={`${fmtNum(metrics.activeDebtsCount)} ${t('industryDashboard.metrics.activeAccounts')}`}
              onClick={() => navigate('/debts')}
            />
          </div>
        )}

        {metrics.kind === 'supermarket' && (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
              <SteelStatTile
                label={t('industryDashboard.metrics.todayTransactions')}
                value={fmtNum(metrics.todayTransactionsCount)}
                detail={fmtMoney(metrics.todaySalesTotal)}
                onClick={() => navigate('/sales')}
              />
              <SteelStatTile
                label={t('industryDashboard.metrics.activeProducts')}
                value={fmtNum(metrics.activeProductsCount)}
                detail={`${fmtNum(metrics.lowStockCount)} ${t('industryDashboard.metrics.lowStockAlerts')}`}
                tone={metrics.lowStockCount > 0 ? 'warning' : 'default'}
                onClick={() => navigate('/inventory')}
              />
              <SteelStatTile
                label={t('industryDashboard.metrics.todayExpenses')}
                value={fmtMoney(metrics.todayExpensesTotal)}
                isMoney
                detail={`${t('industryDashboard.metrics.periodTotal')}: ${fmtMoney(metrics.periodExpensesTotal)}`}
                onClick={() => navigate('/expenses')}
              />
              <SteelStatTile
                label={t('industryDashboard.metrics.netProfit')}
                value={fmtMoney(metrics.netProfitEstimate)}
                isMoney
                tone={metrics.netProfitEstimate >= 0 ? 'positive' : 'danger'}
                onClick={() => navigate('/reports')}
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => navigate('/sales')}
                className="min-h-[40px] px-4 rounded-xl bg-[#101B35] hover:bg-[#1E3A5F] text-white text-xs font-semibold inline-flex items-center gap-2"
              >
                <ShoppingCart className="w-4 h-4" />
                <span>{t('industryDashboard.actions.openPos')}</span>
              </button>
              <button
                type="button"
                onClick={onOpenSmartScanner}
                className="min-h-[40px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-[#101B35] dark:text-slate-100 inline-flex items-center gap-2"
              >
                <ScanLine className="w-4 h-4 text-[#1E3A5F] dark:text-slate-300" />
                <span>{t('industryDashboard.actions.smartScanner')}</span>
              </button>
            </div>

            {metrics.paymentBreakdown.length > 0 && (
              <div className="pt-1 border-t border-slate-200/80 dark:border-slate-800">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 mb-2.5">
                  <CreditCard className="w-3.5 h-3.5 text-[#1E3A5F] dark:text-slate-300" />
                  <span>{t('industryDashboard.metrics.paymentBreakdown')}</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {metrics.paymentBreakdown.slice(0, 6).map((row) => (
                    <div
                      key={row.method}
                      className="rounded-lg bg-slate-50 dark:bg-slate-800/40 px-3 py-2 border border-slate-200/70 dark:border-slate-700/60"
                    >
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 capitalize">
                        {row.method.replace(/_/g, ' ')} · {fmtNum(row.count)}
                      </div>
                      <MoneyText
                        value={fmtMoney(row.total)}
                        size="inline"
                        className="font-bold text-[#101B35] dark:text-white mt-0.5"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        {metrics.kind === 'restaurant' && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
            <SteelStatTile
              label={t('industryDashboard.metrics.ordersRecorded')}
              value={fmtNum(metrics.periodSalesCount)}
              detail={`${t('industryDashboard.metrics.todayTransactions')}: ${fmtNum(metrics.todayTransactionsCount)}`}
              onClick={() => navigate('/sales')}
            />
            <SteelStatTile
              label={t('industryDashboard.metrics.menuProducts')}
              value={fmtNum(metrics.activeProductsCount)}
              detail={`${fmtNum(metrics.lowStockCount)} ${t('industryDashboard.metrics.lowStockAlerts')}`}
              tone={metrics.lowStockCount > 0 ? 'warning' : 'default'}
              onClick={() => navigate('/inventory')}
            />
            <SteelStatTile
              label={t('industryDashboard.metrics.todayExpenses')}
              value={fmtMoney(metrics.todayExpensesTotal)}
              isMoney
              detail={`${t('industryDashboard.metrics.periodTotal')}: ${fmtMoney(metrics.periodExpensesTotal)}`}
              onClick={() => navigate('/expenses')}
            />
            <SteelStatTile
              label={t('industryDashboard.metrics.netProfit')}
              value={fmtMoney(metrics.netProfitEstimate)}
              isMoney
              tone={metrics.netProfitEstimate >= 0 ? 'positive' : 'danger'}
              onClick={() => navigate('/reports')}
            />
          </div>
        )}

        {metrics.kind === 'transport' && (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
              <SteelStatTile
                label={t('industryDashboard.metrics.activeShipments')}
                value={fmtNum(metrics.transport.activeShipments)}
                detail={`${fmtNum(metrics.transport.pendingShipments)} ${t('industryDashboard.metrics.pending')} · ${fmtNum(metrics.transport.deliveredShipments)} ${t('industryDashboard.metrics.delivered')}`}
                onClick={() => navigate('/logistics')}
              />
              <SteelStatTile
                label={t('industryDashboard.metrics.genuineGpsActive')}
                value={fmtNum(metrics.transport.genuineLiveGpsCount)}
                tone={metrics.transport.genuineLiveGpsCount > 0 ? 'positive' : 'warning'}
                detail={
                  metrics.transport.withoutGpsCount > 0
                    ? t('industryDashboard.metrics.awaitingGpsCount', {
                        count: metrics.transport.withoutGpsCount,
                      })
                    : t('industryDashboard.metrics.verifiedGpsOnly')
                }
                onClick={() => navigate('/logistics')}
              />
              <SteelStatTile
                label={t('industryDashboard.metrics.driversAndVehicles')}
                value={`${fmtNum(metrics.transport.assignedDriversCount)} / ${fmtNum(metrics.transport.vehiclesCount)}`}
                detail={t('industryDashboard.metrics.driversVehiclesSub')}
                onClick={() => navigate('/logistics')}
              />
              <SteelStatTile
                label={t('industryDashboard.metrics.logisticsExpenses')}
                value={fmtMoney(metrics.transport.logisticsExpensesTotal)}
                isMoney
                detail={`${t('industryDashboard.metrics.totalExpenses')}: ${fmtMoney(metrics.periodExpensesTotal)}`}
                onClick={() => navigate('/expenses')}
              />
            </div>

            {metrics.transport.recentDeliveries.length > 0 && (
              <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    {t('industryDashboard.metrics.recentShipments')}
                  </span>
                  <button
                    type="button"
                    onClick={() => navigate('/logistics')}
                    className="text-xs font-medium text-[#1E3A5F] dark:text-slate-300 hover:underline inline-flex items-center gap-1"
                  >
                    <span>{t('industryDashboard.actions.viewAll')}</span>
                    <ArrowRight className="w-3 h-3 rtl:rotate-180" />
                  </button>
                </div>
                <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
                  {metrics.transport.recentDeliveries.map((sh) => (
                    <div
                      key={sh.id}
                      className="py-2 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-mono font-semibold text-[#101B35] dark:text-white truncate">
                          {sh.trackingCode} · {sh.destination}
                        </div>
                        <div className="text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {sh.driverName || t('industryDashboard.metrics.unassignedDriver')}
                          {' · '}
                          {sh.status.replace(/_/g, ' ')}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 font-medium ${
                          sh.hasGenuineGps
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        {sh.hasGenuineGps
                          ? t('industryDashboard.metrics.gpsLive')
                          : t('industryDashboard.metrics.gpsOff')}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        {metrics.kind === 'company' && (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
              <SteelStatTile
                label={t('industryDashboard.metrics.companySales')}
                value={fmtMoney(metrics.periodSalesTotal)}
                isMoney
                detail={`${fmtNum(metrics.periodSalesCount)} ${t('industryDashboard.metrics.transactions')}`}
                onClick={() => navigate('/company?tab=reports')}
              />
              <SteelStatTile
                label={t('industryDashboard.metrics.totalExpenses')}
                value={fmtMoney(metrics.periodExpensesTotal)}
                isMoney
                onClick={() => navigate('/expenses')}
              />
              <SteelStatTile
                label={t('industryDashboard.metrics.branchesAndDepts')}
                value={`${fmtNum(metrics.activeBranchesCount)} / ${fmtNum(metrics.departmentsCount)}`}
                detail={t('industryDashboard.metrics.branchesDeptsSub')}
                onClick={() => navigate('/company?tab=branches')}
              />
              <SteelStatTile
                label={t('industryDashboard.metrics.teamMembers')}
                value={fmtNum(metrics.employeesCount)}
                detail={`${t('industryDashboard.metrics.netProfit')}: ${fmtMoney(metrics.netProfitEstimate)}`}
                onClick={() => navigate('/company?tab=team')}
              />
            </div>

            {canAccessCompany && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => navigate('/company?tab=branches')}
                  className="min-h-[38px] px-3.5 rounded-xl bg-[#101B35] hover:bg-[#1E3A5F] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <GitBranch className="w-3.5 h-3.5" />
                  <span>{t('industryDashboard.shortcuts.branches')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/company?tab=team')}
                  className="min-h-[38px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-[#101B35] dark:text-slate-100 inline-flex items-center gap-1.5"
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>{t('industryDashboard.shortcuts.team')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/company?tab=reports')}
                  className="min-h-[38px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-[#101B35] dark:text-slate-100 inline-flex items-center gap-1.5"
                >
                  <TrendingUp className="w-3.5 h-3.5" />
                  <span>{t('industryDashboard.shortcuts.reports')}</span>
                </button>
              </div>
            )}
          </>
        )}

        {metrics.kind === 'services' && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
            <SteelStatTile
              label={t('industryDashboard.metrics.customersCount')}
              value={fmtNum(metrics.customersCount)}
              onClick={() => navigate('/partners?tab=customers')}
            />
            <SteelStatTile
              label={t('industryDashboard.metrics.completedServices')}
              value={fmtNum(metrics.periodSalesCount)}
              detail={`${t('industryDashboard.metrics.todayTransactions')}: ${fmtNum(metrics.todayTransactionsCount)}`}
              onClick={() => navigate('/sales')}
            />
            <SteelStatTile
              label={t('industryDashboard.metrics.totalRevenue')}
              value={fmtMoney(metrics.periodSalesTotal + metrics.periodIncomesTotal)}
              isMoney
              onClick={() => navigate('/income')}
            />
            <SteelStatTile
              label={t('industryDashboard.metrics.netProfit')}
              value={fmtMoney(metrics.netProfitEstimate)}
              isMoney
              tone={metrics.netProfitEstimate >= 0 ? 'positive' : 'danger'}
              detail={`${t('industryDashboard.metrics.expenses')}: ${fmtMoney(metrics.periodExpensesTotal)}`}
              onClick={() => navigate('/expenses')}
            />
          </div>
        )}

        {metrics.kind === 'manufacturing' && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
            <SteelStatTile
              label={t('industryDashboard.metrics.materialPurchases')}
              value={fmtMoney(metrics.purchasesTotal)}
              isMoney
              detail={`${fmtNum(metrics.purchasesCount)} ${t('industryDashboard.metrics.orders')}`}
              onClick={() => navigate('/purchases')}
            />
            <SteelStatTile
              label={t('industryDashboard.metrics.suppliersCount')}
              value={fmtNum(metrics.suppliersCount)}
              onClick={() => navigate('/partners?tab=suppliers')}
            />
            <SteelStatTile
              label={t('industryDashboard.metrics.inventoryValue')}
              value={fmtMoney(metrics.stockCostValue)}
              isMoney
              detail={`${fmtNum(metrics.lowStockCount)} ${t('industryDashboard.metrics.lowStockAlerts')}`}
              tone={metrics.lowStockCount > 0 ? 'warning' : 'default'}
              onClick={() => navigate('/inventory')}
            />
            <SteelStatTile
              label={t('industryDashboard.metrics.netProfit')}
              value={fmtMoney(metrics.netProfitEstimate)}
              isMoney
              tone={metrics.netProfitEstimate >= 0 ? 'positive' : 'danger'}
              onClick={() => navigate('/reports')}
            />
          </div>
        )}

        {metrics.kind === 'agriculture' && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
            <SteelStatTile
              label={t('industryDashboard.metrics.farmsAndCrops')}
              value={`${fmtNum(metrics.farmsCount)} / ${fmtNum(metrics.cropsCount)}`}
              detail={t('industryDashboard.metrics.farmsCropsSub')}
              onClick={() => navigate('/agriculture')}
            />
            <SteelStatTile
              label={t('industryDashboard.metrics.harvestLogs')}
              value={fmtNum(metrics.harvestsCount)}
              detail={`${fmtNum(metrics.totalHarvestQty)} ${t('industryDashboard.metrics.totalYieldUnits')}`}
              onClick={() => navigate('/agriculture')}
            />
            <SteelStatTile
              label={t('industryDashboard.metrics.periodSales')}
              value={fmtMoney(metrics.periodSalesTotal)}
              isMoney
              onClick={() => navigate('/sales')}
            />
            <SteelStatTile
              label={t('industryDashboard.metrics.totalExpenses')}
              value={fmtMoney(metrics.periodExpensesTotal)}
              isMoney
              onClick={() => navigate('/expenses')}
            />
          </div>
        )}

        {metrics.kind === 'wholesale' && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
            <SteelStatTile
              label={t('industryDashboard.metrics.wholesaleOrders')}
              value={fmtNum(metrics.periodSalesCount)}
              detail={fmtMoney(metrics.periodSalesTotal)}
              onClick={() => navigate('/sales')}
            />
            <SteelStatTile
              label={t('industryDashboard.metrics.supplierOrders')}
              value={fmtNum(metrics.purchasesCount)}
              detail={`${fmtMoney(metrics.purchasesTotal)} · ${fmtNum(metrics.suppliersCount)} ${t('industryDashboard.metrics.suppliers')}`}
              onClick={() => navigate('/purchases')}
            />
            <SteelStatTile
              label={t('industryDashboard.metrics.inventoryValue')}
              value={fmtMoney(metrics.stockCostValue)}
              isMoney
              detail={`${fmtNum(metrics.lowStockCount)} ${t('industryDashboard.metrics.lowStockAlerts')}`}
              tone={metrics.lowStockCount > 0 ? 'warning' : 'default'}
              onClick={() => navigate('/inventory')}
            />
            <SteelStatTile
              label={t('industryDashboard.metrics.outstandingDebts')}
              value={fmtMoney(metrics.outstandingDebtsTotal)}
              isMoney
              tone={metrics.outstandingDebtsTotal > 0 ? 'warning' : 'default'}
              onClick={() => navigate('/debts')}
            />
          </div>
        )}

        {/* Low Stock Alert Strip (only when relevant and items exist) */}
        {metrics.lowStockItems.length > 0 && metrics.kind !== 'transport' && metrics.kind !== 'services' && (
          <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {t('industryDashboard.metrics.lowStockTitle')} ({fmtNum(metrics.lowStockCount)})
                </span>
              </div>
              <button
                type="button"
                onClick={() => navigate('/inventory')}
                className="text-xs font-medium text-[#1E3A5F] dark:text-slate-300 hover:underline inline-flex items-center gap-1"
              >
                <span>{t('industryDashboard.actions.viewAll')}</span>
                <ArrowRight className="w-3 h-3 rtl:rotate-180" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {metrics.lowStockItems.slice(0, 4).map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 text-xs py-1.5 px-2.5 rounded-lg bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200/60 dark:border-amber-900/50"
                >
                  <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                    {item.name}
                  </span>
                  <span className="shrink-0 font-mono-tabular font-semibold text-amber-700 dark:text-amber-400">
                    {fmtNum(item.quantity)} / {fmtNum(item.minStockLevel)} {item.unit}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Recent Customer Activity for Services */}
        {metrics.kind === 'services' && metrics.recentActivity.length > 0 && (
          <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                <Wallet className="w-3.5 h-3.5 text-[#1E3A5F] dark:text-slate-300" />
                <span>{t('industryDashboard.metrics.recentActivity')}</span>
              </span>
              <button
                type="button"
                onClick={() => navigate('/sales')}
                className="text-xs font-medium text-[#1E3A5F] dark:text-slate-300 hover:underline inline-flex items-center gap-1"
              >
                <span>{t('industryDashboard.actions.viewAll')}</span>
                <ArrowRight className="w-3 h-3 rtl:rotate-180" />
              </button>
            </div>
            <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
              {metrics.recentActivity.slice(0, 4).map((act) => (
                <div key={act.id} className="py-2 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-[#101B35] dark:text-white truncate">
                      {act.title}
                    </div>
                    <div className="text-slate-500 dark:text-slate-400 truncate">
                      {act.subtitle} · {fmtDate(act.date)}
                    </div>
                  </div>
                  <MoneyText
                    value={fmtMoney(act.amount, act.currency as SupportedCurrency | undefined)}
                    size="inline"
                    className="font-bold text-[#101B35] dark:text-white shrink-0"
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Honest Capability Availability Notice */}
        {upcomingNoteKey && (
          <div className="flex items-start gap-2 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/80 dark:border-slate-800 px-3.5 py-2.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            <Info className="w-3.5 h-3.5 text-[#335C81] dark:text-slate-400 shrink-0 mt-0.5" />
            <span>{t(upcomingNoteKey)}</span>
          </div>
        )}

        {/* Customizable Quick Shortcuts Row */}
        {visibleShortcuts.length > 0 && (
          <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 me-1">
              {t('industryDashboard.shortcutsHeading')}:
            </span>
            {visibleShortcuts.map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => navigate(shortcutRoutes[id].route)}
                className="min-h-[34px] px-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 hover:border-[#1E3A5F] dark:hover:border-slate-500 text-xs font-semibold text-[#101B35] dark:text-slate-100 transition-colors"
              >
                {t(`industryDashboard.shortcuts.${id}`)}
              </button>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
