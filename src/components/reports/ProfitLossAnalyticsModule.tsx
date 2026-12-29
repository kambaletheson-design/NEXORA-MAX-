import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Building2,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Globe,
  Info,
  Lock,
  ShieldCheck,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  computeCompleteProfitLossReport,
  resolvePnlAccessScope,
  type PnlDataReliability,
  type PnlGranularity,
  type PnlMetricDelta,
  type PnlSeriesPoint,
} from '../../../shared/profitLossEngine';
import type { FxRateSnapshot } from '../../../shared/currencyEngine';
import { fetchLiveFxRates, readCachedFxRates } from '../../services/fxService';
import { subscribeBusinessBranches } from '../../services/companyService';
import {
  downloadProfitLossCsv,
  downloadProfitLossExcel,
  downloadProfitLossPdf,
  type PnlExportLabels,
} from '../../lib/profitLossExport';
import { MoneyText } from '../ui/MoneyText';
import { StatusBadge } from '../ui/ModuleChrome';
import type { CompanyBranch, SupportedCurrency } from '../../types/domain';

interface ProfitLossAnalyticsModuleProps {
  mode?: 'compact' | 'full';
  defaultGranularity?: PnlGranularity;
}

function ReliabilityBadge({
  reliability,
  label,
}: {
  reliability: PnlDataReliability;
  label: string;
}) {
  const tone =
    reliability === 'actual'
      ? 'success'
      : reliability === 'estimated'
        ? 'warning'
        : reliability === 'incomplete'
          ? 'danger'
          : 'neutral';
  return <StatusBadge tone={tone}>{label}</StatusBadge>;
}

function DeltaPill({
  metric,
  invertGood = false,
  previousLabel,
}: {
  metric: PnlMetricDelta;
  invertGood?: boolean;
  previousLabel: string;
}) {
  if (metric.changePct === null) {
    return (
      <span className="text-[11px] text-slate-400 dark:text-slate-500">
        {previousLabel}
      </span>
    );
  }
  const positive = metric.changePct > 0;
  const negative = metric.changePct < 0;
  const isGood = invertGood ? negative : positive;
  const isBad = invertGood ? positive : negative;
  const cls = isGood
    ? 'text-emerald-700 dark:text-emerald-400'
    : isBad
      ? 'text-rose-600 dark:text-rose-400'
      : 'text-slate-500 dark:text-slate-400';

  return (
    <span className={`inline-flex items-center gap-0.5 text-[11px] font-semibold font-mono-tabular ${cls}`}>
      {positive && <ArrowUpRight className="w-3 h-3 shrink-0" />}
      {negative && <ArrowDownRight className="w-3 h-3 shrink-0" />}
      <span>
        {positive ? '+' : ''}
        {metric.changePct}%
      </span>
      <span className="text-slate-400 dark:text-slate-500 font-normal ms-0.5 truncate max-w-[110px]">
        {previousLabel}
      </span>
    </span>
  );
}

function InteractivePnlComparisonChart({
  series,
  currency,
  fmtMoney,
  labels,
}: {
  series: PnlSeriesPoint[];
  currency: SupportedCurrency;
  fmtMoney: (val: number, cur?: SupportedCurrency) => string;
  labels: {
    sales: string;
    costs: string;
    profit: string;
    loss: string;
    incomplete: string;
    noData: string;
  };
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const activeIdx = hoveredIdx !== null ? hoveredIdx : series.length - 1;
  const activePt = series[activeIdx];

  const maxAbs = Math.max(
    1,
    ...series.flatMap((pt) => [
      pt.totalSales,
      pt.operatingExpenses + (pt.cogs ?? 0),
      Math.abs(pt.netProfit ?? 0),
    ]),
  );

  const hasNegatives = series.some((pt) => (pt.netProfit ?? 0) < 0);
  const hasAnyValues = series.some(
    (pt) => pt.totalSales > 0 || pt.operatingExpenses > 0 || (pt.netProfit ?? 0) !== 0,
  );

  if (!hasAnyValues) {
    return (
      <div className="h-52 flex items-center justify-center rounded-xl border border-dashed border-slate-200 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
        {labels.noData}
      </div>
    );
  }

  const W = 760;
  const H = 240;
  const padL = 16;
  const padR = 16;
  const padT = 18;
  const padB = 34;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;
  const zeroY = hasNegatives ? padT + chartH * 0.66 : padT + chartH;
  const posH = zeroY - padT;
  const negH = padT + chartH - zeroY;
  const slotW = chartW / Math.max(1, series.length);
  const barW = Math.min(18, Math.max(5, slotW * 0.24));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-3.5 text-slate-600 dark:text-slate-300">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#101B35] dark:bg-sky-400" />
            {labels.sales}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-amber-500" />
            {labels.costs}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#079B87]" />
            {labels.profit}
          </span>
          {hasNegatives && (
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-rose-600" />
              {labels.loss}
            </span>
          )}
        </div>

        {activePt && (
          <div className="flex flex-wrap items-center gap-3 font-mono-tabular text-[11px] bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700 rounded-lg px-2.5 py-1">
            <span className="font-semibold text-slate-700 dark:text-slate-200">{activePt.label}</span>
            <span className="text-[#101B35] dark:text-sky-300">
              {fmtMoney(activePt.totalSales, currency)}
            </span>
            <span className="text-amber-700 dark:text-amber-400">
              {fmtMoney(activePt.operatingExpenses + (activePt.cogs ?? 0), currency)}
            </span>
            <span
              className={
                activePt.netProfit === null
                  ? 'text-slate-500'
                  : activePt.netProfit < 0
                    ? 'text-rose-600 dark:text-rose-400 font-bold'
                    : 'text-[#079B87] dark:text-teal-300 font-bold'
              }
            >
              {activePt.netProfit === null
                ? labels.incomplete
                : fmtMoney(activePt.netProfit, currency)}
            </span>
          </div>
        )}
      </div>

      <div className="w-full overflow-x-auto">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-56 min-w-[460px]" role="img" aria-label={labels.sales}>
          {/* Zero baseline */}
          <line
            x1={padL}
            x2={W - padR}
            y1={zeroY}
            y2={zeroY}
            className="stroke-slate-300 dark:stroke-slate-600"
            strokeWidth={1.25}
          />
          {[0.33, 0.66, 1].map((ratio) => {
            const y = zeroY - posH * ratio;
            return (
              <line
                key={ratio}
                x1={padL}
                x2={W - padR}
                y1={y}
                y2={y}
                className="stroke-slate-200/80 dark:stroke-slate-800"
                strokeDasharray="3 3"
                strokeWidth={1}
              />
            );
          })}

          {series.map((pt, idx) => {
            const cx = padL + idx * slotW + slotW / 2;
            const salesH = (pt.totalSales / maxAbs) * posH;
            const totalCost = pt.operatingExpenses + (pt.cogs ?? 0);
            const costH = (totalCost / maxAbs) * posH;
            const netVal = pt.netProfit ?? 0;
            const isNeg = netVal < 0;
            const netBarH = pt.netProfit === null
              ? 0
              : isNeg
                ? (Math.abs(netVal) / maxAbs) * Math.max(negH - 4, posH * 0.45)
                : (netVal / maxAbs) * posH;
            const clampedNegH = isNeg ? Math.min(negH - 2, Math.max(2, netBarH)) : 0;
            const isHovered = hoveredIdx === idx;

            return (
              <g
                key={pt.key}
                onMouseEnter={() => setHoveredIdx(idx)}
                onClick={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                className="cursor-pointer"
              >
                <rect x={cx - slotW / 2} y={padT} width={slotW} height={chartH} fill="transparent" />
                {isHovered && (
                  <rect
                    x={cx - slotW / 2 + 2}
                    y={padT}
                    width={slotW - 4}
                    height={chartH}
                    rx={6}
                    className="fill-slate-100/90 dark:fill-slate-800/50"
                  />
                )}
                {/* Sales bar */}
                {pt.totalSales > 0 && (
                  <rect
                    x={cx - barW * 1.5 - 1}
                    y={zeroY - salesH}
                    width={barW}
                    height={Math.max(2, salesH)}
                    rx={2.5}
                    className="fill-[#101B35] dark:fill-sky-400"
                  />
                )}
                {/* Cost bar */}
                {totalCost > 0 && (
                  <rect
                    x={cx - barW * 0.5}
                    y={zeroY - costH}
                    width={barW}
                    height={Math.max(2, costH)}
                    rx={2.5}
                    fill="#F59E0B"
                  />
                )}
                {/* Net Profit / Net Loss bar */}
                {pt.netProfit !== null && (
                  <rect
                    x={cx + barW * 0.5 + 1}
                    y={isNeg ? zeroY : zeroY - netBarH}
                    width={barW}
                    height={isNeg ? clampedNegH : Math.max(2, netBarH)}
                    rx={2.5}
                    fill={isNeg ? '#E11D48' : '#079B87'}
                  />
                )}
                {(series.length <= 10 || idx % 2 === 0 || idx === series.length - 1) && (
                  <text
                    x={cx}
                    y={H - 10}
                    textAnchor="middle"
                    className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono"
                  >
                    {pt.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

export function ProfitLossAnalyticsModule({
  mode = 'full',
  defaultGranularity = 'monthly',
}: ProfitLossAnalyticsModuleProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    user,
    isAdmin,
    activeBusiness,
    activeBusinessRole,
    activeBusinessPermissions,
    activeMembership,
    verifiedWorkspace,
    offlinePendingSummary,
    todayBizDate,
    fmtMoney,
    fmtNum,
  } = useAuth();

  const [granularity, setGranularity] = useState<PnlGranularity>(defaultGranularity);
  const [branches, setBranches] = useState<CompanyBranch[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<string>('all');
  const [selectedCurrency, setSelectedCurrency] = useState<string>('');
  const [consolidateFx, setConsolidateFx] = useState(false);
  const [fxSnapshot, setFxSnapshot] = useState<FxRateSnapshot | null>(() => readCachedFxRates());
  const [fxLoading, setFxLoading] = useState(false);
  const [productSort, setProductSort] = useState<'profit' | 'revenue'>('profit');
  const [exportingPdf, setExportingPdf] = useState(false);

  useEffect(() => {
    if (!activeBusiness?.id) {
      setBranches([]);
      return;
    }
    const unsub = subscribeBusinessBranches(activeBusiness.id, setBranches);
    return () => unsub();
  }, [activeBusiness?.id]);

  const accessScope = useMemo(
    () =>
      resolvePnlAccessScope({
        business: activeBusiness,
        userUid: user?.uid,
        role: activeBusinessRole,
        permissions: activeBusinessPermissions,
        membership: activeMembership,
        branches,
        isPlatformAdmin: isAdmin,
      }),
    [activeBusiness, user?.uid, activeBusinessRole, activeBusinessPermissions, activeMembership, branches, isAdmin],
  );

  const effectiveBranchId = accessScope.lockedBranchId
    ? accessScope.lockedBranchId
    : selectedBranchId === 'all'
      ? null
      : selectedBranchId;

  const effectiveBranchName = useMemo(() => {
    if (accessScope.lockedBranchName) return accessScope.lockedBranchName;
    if (!effectiveBranchId) return null;
    return branches.find((b) => b.id === effectiveBranchId)?.name || effectiveBranchId;
  }, [accessScope.lockedBranchName, effectiveBranchId, branches]);

  const report = useMemo(() => {
    if (!activeBusiness) return null;
    return computeCompleteProfitLossReport({
      businessId: activeBusiness.id,
      businessName: activeBusiness.name,
      companyId: activeBusiness.companyId || null,
      branchId: effectiveBranchId,
      branchName: effectiveBranchName,
      currency: activeBusiness.currency,
      timezone: activeBusiness.timezone || 'UTC',
      granularity,
      referenceDate: todayBizDate,
      products: verifiedWorkspace.products,
      sales: verifiedWorkspace.sales,
      expenses: verifiedWorkspace.expenses,
      incomes: verifiedWorkspace.incomes,
      purchases: verifiedWorkspace.purchases,
      debts: verifiedWorkspace.debts,
      debtPayments: verifiedWorkspace.debtPayments,
      targetCurrency: consolidateFx
        ? activeBusiness.currency
        : selectedCurrency || activeBusiness.currency,
      consolidateWithFx: consolidateFx,
      fxSnapshot,
      unconfirmedOfflineCount: offlinePendingSummary.totalPending,
    });
  }, [
    activeBusiness,
    effectiveBranchId,
    effectiveBranchName,
    granularity,
    todayBizDate,
    verifiedWorkspace.products,
    verifiedWorkspace.sales,
    verifiedWorkspace.expenses,
    verifiedWorkspace.incomes,
    verifiedWorkspace.purchases,
    verifiedWorkspace.debts,
    verifiedWorkspace.debtPayments,
    consolidateFx,
    selectedCurrency,
    fxSnapshot,
    offlinePendingSummary.totalPending,
  ]);

  const handleToggleFxConsolidate = async () => {
    if (consolidateFx) {
      setConsolidateFx(false);
      return;
    }
    setFxLoading(true);
    try {
      const snap = await fetchLiveFxRates(activeBusiness?.currency || 'USD');
      setFxSnapshot(snap);
    } catch {
      // Engine safely refuses mixed-currency conversion if snapshot is unavailable
    } finally {
      setFxLoading(false);
      setConsolidateFx(true);
    }
  };

  if (!activeBusiness || !user) return null;

  if (!accessScope.canViewPnl) {
    return (
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex items-start gap-3">
        <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
          <Lock className="w-5 h-5 text-slate-500" />
        </div>
        <div className="space-y-1">
          <h3 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
            {t('profitLoss.accessDeniedTitle')}
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {t('profitLoss.accessDeniedMsg')}
          </p>
        </div>
      </section>
    );
  }

  if (!report) return null;

  const bucket = report.activeBucket;
  const st = bucket.current;
  const cmp = bucket.comparison;
  const cur = report.activeCurrency as SupportedCurrency;
  const moneyOpt = (val: number | null) =>
    val === null ? t(`profitLoss.reliability.incomplete`) : fmtMoney(val, cur);

  const exportLabels: PnlExportLabels = {
    reportTitle: t('profitLoss.title'),
    period: t('profitLoss.periodLabel'),
    scope: t('profitLoss.branchLockedLabel'),
    currency: 'Currency',
    reliability: t('profitLoss.statusCol'),
    summarySheet: 'Summary P&L',
    cashDebtsSheet: 'Cash & Debts',
    comparisonSheet: 'Period Comparison',
    productsSheet: 'Products Profit',
    expensesSheet: 'Expenses',
    dataQualitySheet: 'Data Quality',
    totalSales: t('profitLoss.totalSales'),
    otherIncome: t('profitLoss.otherIncome'),
    cogs: t('profitLoss.cogs'),
    grossProfit: t('profitLoss.grossProfit'),
    operatingExpenses: t('profitLoss.operatingExpenses'),
    otherCosts: t('profitLoss.otherCosts'),
    netProfit: t('profitLoss.netProfit'),
    netLoss: t('profitLoss.netLoss'),
    profitMargin: t('profitLoss.profitMargin'),
    cashReceived: t('profitLoss.cashReceived'),
    creditSales: t('profitLoss.creditSalesIssued'),
    receivables: t('profitLoss.receivablesTitle'),
    payables: t('profitLoss.payablesTitle'),
    inventoryPurchasesMemo: t('profitLoss.recordedPurchases'),
    incompleteLabel: t('profitLoss.reliability.incomplete'),
    previousPeriod: cmp.previousLabel,
    change: 'Delta',
    metric: 'Metric',
    amount: t('common.amount'),
    product: t('profitLoss.productCol'),
    unitsSold: t('profitLoss.unitsCol'),
    revenue: t('profitLoss.revenueCol'),
    category: t('expenses.category'),
    share: '%',
    disclosureTitle: t('profitLoss.dataQualityTitle'),
  };

  const resolveExpenseCat = (cat: string) =>
    t(`expenses.categories.${cat}`, { defaultValue: cat });

  const handleExportPdf = async () => {
    if (!accessScope.canExport || exportingPdf) return;
    setExportingPdf(true);
    try {
      await downloadProfitLossPdf(report, exportLabels, (a, c) =>
        fmtMoney(a, (c as SupportedCurrency) || cur),
      );
    } finally {
      setExportingPdf(false);
    }
  };

  const sortedProducts = [...st.productProfitability].sort((a, b) =>
    productSort === 'profit'
      ? (b.grossProfit ?? -Infinity) - (a.grossProfit ?? -Infinity) || b.revenue - a.revenue
      : b.revenue - a.revenue,
  );

  const aiPrompts = [
    t('profitLoss.aiPrompts.profit'),
    t('profitLoss.aiPrompts.loss'),
    t('profitLoss.aiPrompts.expenses'),
    t('profitLoss.aiPrompts.products'),
    t('profitLoss.aiPrompts.month'),
  ];

  const prevLabelShort = t('profitLoss.vsPrevious', { label: cmp.previousLabel });
  const maxBridgeVal = Math.max(
    1,
    st.totalSales,
    st.cogs ?? 0,
    Math.abs(st.grossProfit ?? 0),
    st.totalOperatingExpenses,
    Math.abs(st.netProfit ?? 0),
  );

  const bridgeRows = [
    { label: t('profitLoss.totalSales'), value: st.totalSales, color: 'bg-[#101B35] dark:bg-sky-400', sign: '' },
    { label: `− ${t('profitLoss.cogs')}`, value: st.cogs, color: 'bg-amber-500', sign: st.cogs !== null ? '−' : '' },
    { label: `= ${t('profitLoss.grossProfit')}`, value: st.grossProfit, color: (st.grossProfit ?? 0) < 0 ? 'bg-rose-600' : 'bg-[#079B87]', sign: '', bold: true },
    { label: `+ ${t('profitLoss.otherIncome')}`, value: st.otherIncome, color: 'bg-emerald-500', sign: st.otherIncome > 0 ? '+' : '' },
    { label: `− ${t('profitLoss.operatingExpenses')}`, value: st.coreOperatingExpenses, color: 'bg-indigo-500', sign: '−' },
    { label: `− ${t('profitLoss.otherCosts')}`, value: st.otherApplicableCosts, color: 'bg-violet-500', sign: '−' },
    {
      label: `= ${st.isLoss ? t('profitLoss.netLoss') : t('profitLoss.netProfit')}`,
      value: st.netProfit,
      color: st.netProfit === null ? 'bg-slate-400' : st.isLoss ? 'bg-rose-600' : 'bg-emerald-600',
      sign: '',
      bold: true,
    },
  ];

  return (
    <section
      id="section-pnl"
      className="space-y-4 sm:space-y-5 scroll-mt-20"
      aria-label={t('profitLoss.title')}
    >
      {/* Header Bar (Steel Navy + Teal identity) */}
      <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-[0_2px_12px_rgba(16,27,53,0.05)]">
        <div className="h-1 w-full bg-gradient-to-r from-[#101B35] via-[#079B87] to-[#4F46E5]" />
        <div className="p-4 sm:p-5 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3.5">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-[#101B35] text-white flex items-center justify-center shrink-0">
                <BarChart3 className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base sm:text-lg font-display font-bold text-[#101B35] dark:text-white leading-tight">
                    {t('profitLoss.title')}
                  </h2>
                  <ReliabilityBadge
                    reliability={st.reliability}
                    label={t(`profitLoss.reliability.${st.reliability}`)}
                  />
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>{t('profitLoss.confirmedOnlyBadge')}</span>
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                  {st.startDate} – {st.endDate} · {cur}
                  {report.branchName ? ` · ${report.branchName}` : ` · ${t('profitLoss.scopeAllBranches')}`}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {/* Period Granularity Tabs */}
              <div className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl">
                {(['daily', 'weekly', 'monthly', 'yearly'] as PnlGranularity[]).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setGranularity(g)}
                    className={`px-2.5 sm:px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                      granularity === g
                        ? 'bg-[#101B35] dark:bg-[#079B87] text-white shadow-2xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-[#101B35] dark:hover:text-white'
                    }`}
                  >
                    {t(`profitLoss.granularities.${g}`)}
                  </button>
                ))}
              </div>

              {mode === 'compact' && (
                <button
                  type="button"
                  onClick={() => navigate('/reports?section=pnl')}
                  className="inline-flex items-center gap-1 px-3.5 min-h-[38px] rounded-xl bg-[#079B87] hover:bg-[#068271] text-white text-xs font-semibold whitespace-nowrap transition-colors"
                >
                  <span>{t('profitLoss.openFullReport')}</span>
                  <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
                </button>
              )}
            </div>
          </div>

          {/* Secondary Toolbar: Branch Scope + Multi-Currency + Authorized Exports */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-2">
              {accessScope.canSwitchBranches && branches.length > 0 ? (
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5">
                  <Building2 className="w-3.5 h-3.5 text-[#079B87] shrink-0" />
                  <select
                    value={selectedBranchId}
                    onChange={(e) => setSelectedBranchId(e.target.value)}
                    aria-label={t('profitLoss.branchLockedLabel')}
                    className="bg-transparent text-xs font-semibold text-[#101B35] dark:text-white focus:outline-none"
                  >
                    <option value="all">{t('profitLoss.scopeAllBranches')}</option>
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : accessScope.lockedBranchId ? (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5">
                  <Lock className="w-3 h-3 text-slate-500" />
                  <span>{accessScope.lockedBranchName}</span>
                </span>
              ) : null}

              {report.dataQuality.hasMixedCurrencies && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <div className="inline-flex items-center gap-1 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg p-0.5">
                    <Globe className="w-3.5 h-3.5 text-slate-500 ms-1.5" />
                    {report.availableCurrencies.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => {
                          setConsolidateFx(false);
                          setSelectedCurrency(c);
                        }}
                        className={`px-2 py-1 text-[11px] font-mono font-bold rounded-md transition-colors ${
                          !consolidateFx && cur === c
                            ? 'bg-white dark:bg-slate-700 text-[#101B35] dark:text-white shadow-2xs'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleToggleFxConsolidate()}
                    disabled={fxLoading}
                    className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-lg border transition-colors ${
                      consolidateFx
                        ? 'bg-[#079B87]/12 border-[#079B87]/50 text-[#079B87] dark:text-teal-300'
                        : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {fxLoading
                      ? t('profitLoss.fxLoading')
                      : consolidateFx
                        ? t('profitLoss.fxOriginalBtn')
                        : t('profitLoss.fxConvertBtn', { currency: activeBusiness.currency })}
                  </button>
                </div>
              )}
            </div>

            {accessScope.canExport ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => downloadProfitLossCsv(report, exportLabels)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{t('profitLoss.exportCsv')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => downloadProfitLossExcel(report, exportLabels, resolveExpenseCat)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 hover:bg-emerald-100 text-xs font-semibold text-emerald-800 dark:text-emerald-300 transition-colors"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>{t('profitLoss.exportExcel')}</span>
                </button>
                <button
                  type="button"
                  disabled={exportingPdf}
                  onClick={() => void handleExportPdf()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#101B35] hover:bg-slate-800 text-white text-xs font-semibold transition-colors disabled:opacity-50"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>{exportingPdf ? '…' : t('profitLoss.exportPdf')}</span>
                </button>
              </div>
            ) : (
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                <Lock className="w-3 h-3" />
                {t('profitLoss.exportRestricted')}
              </span>
            )}
          </div>

          {/* Incomplete Cost or FX Notice */}
          {st.costReliability === 'missing' && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/35 border border-rose-200 dark:border-rose-800 px-3.5 py-2.5 text-xs text-rose-900 dark:text-rose-200">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                <div>
                  <span className="font-bold">{t('profitLoss.incompleteCostTitle')}: </span>
                  <span>{t('profitLoss.incompleteCostMsg')}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => navigate('/inventory')}
                className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold whitespace-nowrap shrink-0"
              >
                {t('profitLoss.fixInventoryCta')}
              </button>
            </div>
          )}

          {report.fxNotice && (
            <div className="flex items-start gap-2 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 px-3.5 py-2 text-xs text-amber-900 dark:text-amber-200">
              <Info className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
              <span>{report.fxNotice}</span>
            </div>
          )}
        </div>
      </div>

      {/* 6 Core P&L KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3.5">
        {/* Total Sales */}
        <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span>{t('profitLoss.totalSales')}</span>
            <TrendingUp className="w-4 h-4 text-[#101B35] dark:text-sky-400" />
          </div>
          <MoneyText value={fmtMoney(st.totalSales, cur)} size="kpi" className="font-extrabold text-[#101B35] dark:text-white" />
          <div className="flex flex-wrap items-center justify-between gap-1">
            <DeltaPill metric={cmp.totalSales} previousLabel={prevLabelShort} />
            <span className="text-[11px] font-mono-tabular text-slate-400">{fmtNum(st.salesCount)} tx</span>
          </div>
        </div>

        {/* COGS */}
        <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span>{t('profitLoss.cogs')}</span>
            <span className="text-[10px] font-mono text-slate-400">{st.costCoveragePct}% cov</span>
          </div>
          <MoneyText value={moneyOpt(st.cogs)} size="kpi" className="font-extrabold text-amber-700 dark:text-amber-400" />
          <DeltaPill metric={cmp.cogs} invertGood previousLabel={prevLabelShort} />
        </div>

        {/* Gross Profit */}
        <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span>{t('profitLoss.grossProfit')}</span>
            <span className="text-[10px] text-slate-400">{t('profitLoss.grossFormula')}</span>
          </div>
          <MoneyText
            value={moneyOpt(st.grossProfit)}
            size="kpi"
            className={`font-extrabold ${
              st.grossProfit === null
                ? 'text-slate-400'
                : st.grossProfit < 0
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-[#079B87] dark:text-teal-300'
            }`}
          />
          <div className="flex flex-wrap items-center justify-between gap-1">
            <DeltaPill metric={cmp.grossProfit} previousLabel={prevLabelShort} />
            {st.grossMarginPct !== null && (
              <span className="text-[11px] font-mono-tabular font-semibold text-[#079B87] dark:text-teal-400">
                {st.grossMarginPct}%
              </span>
            )}
          </div>
        </div>

        {/* Operating Expenses & Other Costs */}
        <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span>{t('profitLoss.totalOpCosts')}</span>
            <span className="text-[10px] font-mono text-slate-400">{fmtNum(st.expensesCount)} rec</span>
          </div>
          <MoneyText
            value={fmtMoney(st.totalOperatingExpenses, cur)}
            size="kpi"
            className="font-extrabold text-indigo-700 dark:text-indigo-300"
          />
          <DeltaPill metric={cmp.operatingExpenses} invertGood previousLabel={prevLabelShort} />
        </div>

        {/* Net Profit / Net Loss */}
        <div
          className={`rounded-2xl border p-4 space-y-1.5 ${
            st.isLoss
              ? 'border-rose-300 dark:border-rose-800 bg-rose-50/60 dark:bg-rose-950/30'
              : st.netProfit !== null && st.netProfit > 0
                ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/25'
                : 'border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900'
          }`}
        >
          <div className="flex items-center justify-between gap-2 text-xs font-bold">
            <span className={st.isLoss ? 'text-rose-700 dark:text-rose-300' : 'text-emerald-800 dark:text-emerald-300'}>
              {st.isLoss ? t('profitLoss.netLoss') : t('profitLoss.netProfit')}
            </span>
            {st.isLoss ? (
              <TrendingDown className="w-4 h-4 text-rose-600 dark:text-rose-400" />
            ) : (
              <TrendingUp className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            )}
          </div>
          <MoneyText
            value={moneyOpt(st.netProfit)}
            size="kpi"
            className={`font-extrabold ${
              st.netProfit === null
                ? 'text-slate-400'
                : st.isLoss
                  ? 'text-rose-700 dark:text-rose-400'
                  : 'text-emerald-700 dark:text-emerald-400'
            }`}
          />
          <div className="flex flex-wrap items-center justify-between gap-1">
            <DeltaPill metric={cmp.netProfit} previousLabel={prevLabelShort} />
            {st.netMarginPct !== null && (
              <span className={`text-[11px] font-mono-tabular font-bold ${st.isLoss ? 'text-rose-600' : 'text-emerald-700 dark:text-emerald-400'}`}>
                {st.netMarginPct}%
              </span>
            )}
          </div>
        </div>

        {/* Cash Received */}
        <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span>{t('profitLoss.cashReceived')}</span>
            <Wallet className="w-4 h-4 text-[#079B87]" />
          </div>
          <MoneyText
            value={fmtMoney(st.cashCredit.totalCashReceived, cur)}
            size="kpi"
            className="font-extrabold text-[#101B35] dark:text-white"
          />
          <div className="flex flex-wrap items-center justify-between gap-1">
            <DeltaPill metric={cmp.cashReceived} previousLabel={prevLabelShort} />
            <span className="text-[11px] font-mono-tabular text-amber-700 dark:text-amber-400">
              {t('profitLoss.creditSalesIssued')}: {fmtMoney(st.cashCredit.creditSalesIssued, cur)}
            </span>
          </div>
        </div>
      </div>

      {/* Cash vs Credit & Receivables vs Payables (ALWAYS visible in both compact & full modes) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Cash vs Credit Breakdown */}
        <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
              {t('profitLoss.cashVsCreditTitle')}
            </h3>
            {st.cashCredit.collectionRatePct !== null && (
              <StatusBadge tone="info">
                {t('profitLoss.collectionRate')}: {st.cashCredit.collectionRatePct}%
              </StatusBadge>
            )}
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs sm:text-sm">
            <div className="py-2 flex justify-between gap-3">
              <span className="text-slate-600 dark:text-slate-300">{t('profitLoss.immediateCashSales')}</span>
              <span className="font-mono-tabular font-semibold">{fmtMoney(st.cashCredit.cashFromImmediateSales, cur)}</span>
            </div>
            <div className="py-2 flex justify-between gap-3">
              <span className="text-slate-600 dark:text-slate-300">{t('profitLoss.creditDownPayments')}</span>
              <span className="font-mono-tabular font-semibold">{fmtMoney(st.cashCredit.downPaymentsOnCreditSales, cur)}</span>
            </div>
            <div className="py-2 flex justify-between gap-3">
              <span className="text-slate-600 dark:text-slate-300">{t('profitLoss.debtCollections')}</span>
              <span className="font-mono-tabular font-semibold text-emerald-700 dark:text-emerald-400">
                {fmtMoney(st.cashCredit.standaloneDebtPaymentsCollected, cur)}
              </span>
            </div>
            <div className="py-2 flex justify-between gap-3">
              <span className="text-slate-600 dark:text-slate-300">{t('profitLoss.otherIncome')}</span>
              <span className="font-mono-tabular font-semibold">{fmtMoney(st.cashCredit.otherIncomeCollected, cur)}</span>
            </div>
            <div className="py-2.5 flex justify-between gap-3 font-bold text-[#101B35] dark:text-white bg-slate-50/70 dark:bg-slate-800/40 px-2 rounded-lg">
              <span>{t('profitLoss.cashReceived')}</span>
              <span className="font-mono-tabular">{fmtMoney(st.cashCredit.totalCashReceived, cur)}</span>
            </div>
            <div className="py-2 flex justify-between gap-3 text-amber-800 dark:text-amber-300">
              <span>{t('profitLoss.creditSalesIssued')} ({fmtNum(st.cashCredit.creditSalesCount)})</span>
              <span className="font-mono-tabular font-semibold">{fmtMoney(st.cashCredit.creditSalesIssued, cur)}</span>
            </div>
            <div className="py-2 flex justify-between gap-3 text-rose-700 dark:text-rose-400">
              <span>{t('profitLoss.uncollectedPeriodSales')}</span>
              <span className="font-mono-tabular font-semibold">{fmtMoney(st.cashCredit.uncollectedFromPeriodSales, cur)}</span>
            </div>
          </div>
        </div>

        {/* Outstanding Receivables vs Payables (STRICTLY SEPARATE) */}
        <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3">
          <h3 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
            {t('profitLoss.receivablesVsPayablesTitle')}
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/50 dark:bg-emerald-950/25 p-3.5 space-y-2">
              <div className="text-[11px] font-bold text-emerald-800 dark:text-emerald-300 leading-snug">
                {t('profitLoss.receivablesTitle')}
              </div>
              <MoneyText
                value={fmtMoney(bucket.receivables.totalOutstanding, cur)}
                size="kpi"
                className="font-extrabold text-emerald-700 dark:text-emerald-300"
              />
              <div className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                <div className="flex justify-between gap-2">
                  <span>{t('profitLoss.fromDebtLedger')}</span>
                  <span className="font-mono-tabular">{fmtMoney(bucket.receivables.fromDebtLedger, cur)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>{t('profitLoss.fromUnlinkedSales')}</span>
                  <span className="font-mono-tabular">{fmtMoney(bucket.receivables.fromUnlinkedCreditSales, cur)}</span>
                </div>
                <div className="flex justify-between gap-2 font-semibold text-rose-700 dark:text-rose-400">
                  <span>{t('profitLoss.overdueLabel')} ({bucket.receivables.overdueCount})</span>
                  <span className="font-mono-tabular">{fmtMoney(bucket.receivables.overdueAmount, cur)}</span>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50/50 dark:bg-rose-950/25 p-3.5 space-y-2">
              <div className="text-[11px] font-bold text-rose-800 dark:text-rose-300 leading-snug">
                {t('profitLoss.payablesTitle')}
              </div>
              <MoneyText
                value={fmtMoney(bucket.payables.totalOutstanding, cur)}
                size="kpi"
                className="font-extrabold text-rose-700 dark:text-rose-300"
              />
              <div className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                <div className="flex justify-between gap-2">
                  <span>{t('profitLoss.fromBusinessDebts')}</span>
                  <span className="font-mono-tabular">{fmtMoney(bucket.payables.fromBusinessDebts, cur)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>{t('profitLoss.fromUnpaidPurchases')}</span>
                  <span className="font-mono-tabular">{fmtMoney(bucket.payables.fromUnpaidPurchases, cur)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>{t('profitLoss.fromUnpaidExpenses')}</span>
                  <span className="font-mono-tabular">{fmtMoney(bucket.payables.fromUnpaidExpenses, cur)}</span>
                </div>
                <div className="flex justify-between gap-2 font-semibold text-rose-700 dark:text-rose-400">
                  <span>{t('profitLoss.overdueLabel')} ({bucket.payables.overdueCount})</span>
                  <span className="font-mono-tabular">{fmtMoney(bucket.payables.overdueAmount, cur)}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Interactive Chart + P&L Bridge */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3">
          <h3 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
            {t('profitLoss.chartTitle')}
          </h3>
          <InteractivePnlComparisonChart
            series={bucket.series}
            currency={cur}
            fmtMoney={fmtMoney}
            labels={{
              sales: t('profitLoss.totalSales'),
              costs: t('profitLoss.cogs'),
              profit: t('profitLoss.chartProfitLegend'),
              loss: t('profitLoss.chartLossLegend'),
              incomplete: t('profitLoss.reliability.incomplete'),
              noData: t('common.noData'),
            }}
          />
        </div>

        <div className="lg:col-span-5 rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3">
          <h3 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
            {t('profitLoss.bridgeTitle')}
          </h3>
          <div className="space-y-2.5">
            {bridgeRows.map((row) => {
              const pct =
                row.value === null
                  ? 0
                  : Math.min(100, Math.max(2, (Math.abs(row.value) / maxBridgeVal) * 100));
              return (
                <div key={row.label} className="space-y-1">
                  <div className={`flex justify-between gap-2 text-xs ${row.bold ? 'font-bold text-[#101B35] dark:text-white' : 'text-slate-600 dark:text-slate-300'}`}>
                    <span className="truncate">{row.label}</span>
                    <span className={`font-mono-tabular shrink-0 ${row.bold && st.isLoss && row.label.includes(t('profitLoss.netLoss')) ? 'text-rose-600 dark:text-rose-400' : ''}`}>
                      {row.value === null ? t('profitLoss.reliability.incomplete') : `${row.sign}${fmtMoney(row.value, cur)}`}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    {row.value !== null && row.value !== 0 && (
                      <div className={`h-full rounded-full ${row.color}`} style={{ width: `${pct}%` }} />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-1 leading-relaxed">
            {t('profitLoss.netFormula')}
          </p>
        </div>
      </div>

      {/* Full Mode Details: Inventory Reconciliation, Expenses, Most Profitable Products, Data Quality */}
      {mode === 'full' && (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Most Profitable Products */}
            <div className="lg:col-span-7 rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                  {t('profitLoss.topProductsTitle')}
                </h3>
                <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setProductSort('profit')}
                    className={`px-2.5 py-1 rounded-md ${productSort === 'profit' ? 'bg-white dark:bg-slate-700 text-[#101B35] dark:text-white shadow-2xs' : 'text-slate-500'}`}
                  >
                    {t('profitLoss.sortByProfit')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setProductSort('revenue')}
                    className={`px-2.5 py-1 rounded-md ${productSort === 'revenue' ? 'bg-white dark:bg-slate-700 text-[#101B35] dark:text-white shadow-2xs' : 'text-slate-500'}`}
                  >
                    {t('profitLoss.sortByRevenue')}
                  </button>
                </div>
              </div>
              {sortedProducts.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">{t('common.noData')}</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="text-start px-4 py-2.5 font-semibold">{t('profitLoss.productCol')}</th>
                        <th className="text-end px-3 py-2.5 font-semibold">{t('profitLoss.unitsCol')}</th>
                        <th className="text-end px-3 py-2.5 font-semibold">{t('profitLoss.revenueCol')}</th>
                        <th className="text-end px-3 py-2.5 font-semibold">{t('profitLoss.cogsCol')}</th>
                        <th className="text-end px-3 py-2.5 font-semibold">{t('profitLoss.profitCol')}</th>
                        <th className="text-end px-3 py-2.5 font-semibold">{t('profitLoss.marginCol')}</th>
                        <th className="text-center px-4 py-2.5 font-semibold">{t('profitLoss.statusCol')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {sortedProducts.slice(0, 10).map((p) => (
                        <tr key={p.productId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="px-4 py-2.5 font-medium text-[#101B35] dark:text-slate-100">
                            <div>{p.name}</div>
                            <div className="text-[10px] font-mono text-slate-400">{p.sku}</div>
                          </td>
                          <td className="px-3 py-2.5 text-end font-mono-tabular">{fmtNum(p.unitsSold)}</td>
                          <td className="px-3 py-2.5 text-end font-mono-tabular">{fmtMoney(p.revenue, cur)}</td>
                          <td className="px-3 py-2.5 text-end font-mono-tabular text-slate-600 dark:text-slate-300">{moneyOpt(p.cogs)}</td>
                          <td className={`px-3 py-2.5 text-end font-mono-tabular font-bold ${p.grossProfit === null ? 'text-slate-400' : p.grossProfit < 0 ? 'text-rose-600' : 'text-emerald-700 dark:text-emerald-400'}`}>
                            {moneyOpt(p.grossProfit)}
                          </td>
                          <td className="px-3 py-2.5 text-end font-mono-tabular">
                            {p.marginPct !== null ? `${p.marginPct}%` : '—'}
                          </td>
                          <td className="px-4 py-2.5 text-center">
                            <ReliabilityBadge
                              reliability={p.reliability}
                              label={t(`profitLoss.reliability.${p.reliability}`)}
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Biggest Expenses + Inventory Memo */}
            <div className="lg:col-span-5 space-y-4">
              <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3">
                <h3 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                  {t('profitLoss.topExpensesTitle')}
                </h3>
                {st.expenseCategories.length === 0 ? (
                  <p className="text-xs text-slate-500">{t('common.noData')}</p>
                ) : (
                  <div className="space-y-2.5">
                    {st.expenseCategories.slice(0, 7).map((cat) => (
                      <div key={cat.category} className="space-y-1 text-xs">
                        <div className="flex justify-between gap-2">
                          <span className="font-medium text-slate-700 dark:text-slate-200 truncate">
                            {resolveExpenseCat(cat.category)}
                            {cat.group === 'inventory_memo' && (
                              <span className="ms-1 text-[10px] text-amber-600 dark:text-amber-400">(memo)</span>
                            )}
                          </span>
                          <span className="font-mono-tabular font-semibold shrink-0">
                            {fmtMoney(cat.amount, cur)} ({cat.sharePct}%)
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${cat.group === 'inventory_memo' ? 'bg-amber-400' : cat.group === 'other_cost' ? 'bg-violet-500' : 'bg-[#4F46E5]'}`}
                            style={{ width: `${Math.max(2, cat.sharePct)}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-2xl border border-amber-200/80 dark:border-amber-800/70 bg-amber-50/40 dark:bg-amber-950/20 p-4 space-y-2">
                <div className="flex items-center gap-2 text-xs font-bold text-amber-900 dark:text-amber-200">
                  <CheckCircle2 className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>{t('profitLoss.inventoryMemoTitle')}</span>
                </div>
                <div className="text-xs space-y-1 text-slate-700 dark:text-slate-300">
                  <div className="flex justify-between gap-2">
                    <span>{t('profitLoss.recordedPurchases')}</span>
                    <span className="font-mono-tabular font-semibold">
                      {fmtMoney(st.inventoryMemo.recordedPurchasesTotal, cur)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span>{t('profitLoss.expensedStockPurchases')}</span>
                    <span className="font-mono-tabular font-semibold">
                      {fmtMoney(st.inventoryMemo.inventoryPurchaseExpenses, cur)}
                    </span>
                  </div>
                </div>
                <p className="text-[11px] text-amber-800/90 dark:text-amber-200/80 leading-relaxed">
                  {t('profitLoss.inventoryMemoNote')}
                </p>
              </div>
            </div>
          </div>

          {/* Data Quality & Disclosures */}
          {report.dataQuality.disclosures.length > 0 && (
            <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 p-4 space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-[#101B35] dark:text-white">
                <Info className="w-4 h-4 text-[#079B87]" />
                <span>{t('profitLoss.dataQualityTitle')}</span>
              </div>
              <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-300 list-disc ps-5">
                {report.dataQuality.disclosures.map((note, idx) => (
                  <li key={idx}>{note}</li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}

      {/* Ask NEXORA AI Strip */}
      <div className="rounded-2xl bg-[#101B35] text-white p-4 sm:p-5 space-y-3">
        <div className="flex items-center gap-2 text-xs font-bold text-teal-300">
          <Sparkles className="w-4 h-4" />
          <span>{t('profitLoss.askAiTitle')}</span>
        </div>
        <div className="flex flex-wrap gap-2">
          {aiPrompts.map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => navigate(`/ai?tab=chat&q=${encodeURIComponent(prompt)}`)}
              className="px-3 py-2 rounded-xl bg-white/10 hover:bg-[#079B87] border border-white/15 text-xs text-white transition-colors text-start"
            >
              {prompt}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
