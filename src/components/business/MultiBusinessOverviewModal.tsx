import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Building2, Layers, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { formatCurrency, formatNumber } from '../../lib/format';
import { getFriendlyErrorMessage } from '../../lib/friendlyError';
import { fetchAccessibleBusinessesSummary } from '../../services/businessPortfolioService';
import { BusinessAvatar } from './BusinessAvatar';
import { MoneyText } from '../ui/MoneyText';
import { StatusBadge } from '../ui/ModuleChrome';
import type { BusinessMemberRole, BusinessPortfolioSummary } from '../../types/domain';

interface MultiBusinessOverviewModalProps {
  open: boolean;
  onClose: () => void;
}

export function MultiBusinessOverviewModal({ open, onClose }: MultiBusinessOverviewModalProps) {
  const { t } = useTranslation();
  const {
    user,
    businesses,
    activeBusiness,
    activeMemberships,
    regionalFormat,
    switchBusiness,
  } = useAuth();
  const [summary, setSummary] = useState<BusinessPortfolioSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || businesses.length === 0) return;
    let active = true;
    setLoading(true);
    setError(null);

    const rolesByBusinessId: Record<string, BusinessMemberRole> = {};
    for (const b of businesses) {
      if (user && b.ownerId === user.uid) {
        rolesByBusinessId[b.id] = 'owner';
      } else {
        const mem = activeMemberships.find((m) => m.businessId === b.id);
        rolesByBusinessId[b.id] = mem?.role || 'viewer';
      }
    }

    void fetchAccessibleBusinessesSummary(businesses, rolesByBusinessId)
      .then((res) => {
        if (active) setSummary(res);
      })
      .catch((err) => {
        if (active) setError(getFriendlyErrorMessage(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open, businesses, activeMemberships, user?.uid]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="portfolio-overview-title"
    >
      <div className="w-full max-w-4xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden my-6">
        <div aria-hidden="true" className="h-1.5 w-full bg-gradient-to-r from-[#101B35] via-[#079B87] to-[#2563EB]" />
        <div className="p-5 sm:p-6 space-y-5 max-h-[85vh] overflow-y-auto">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[#101B35] dark:text-teal-400 flex items-center justify-center shrink-0">
                <Layers className="w-5 h-5" />
              </div>
              <div>
                <h2
                  id="portfolio-overview-title"
                  className="text-lg font-display font-bold text-[#101B35] dark:text-white"
                >
                  {t('multiBusiness.overviewTitle')}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {t('multiBusiness.overviewSubtitle')}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('common.close')}
              className="p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          {loading || !summary ? (
            <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
              {t('common.loading')}
            </div>
          ) : (
            <div className="space-y-5">
              {/* Currency-Grouped Totals (Never mixes currencies) */}
              {summary.currencyGroups.map((grp) => (
                <section
                  key={grp.currency}
                  className="p-4 rounded-xl bg-gradient-to-br from-slate-50 via-white to-teal-50/40 dark:from-slate-800/70 dark:via-slate-900 dark:to-teal-950/20 border border-slate-200 dark:border-slate-800 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#101B35] dark:text-slate-200">
                      {t('multiBusiness.currencyGroupTotals', { currency: grp.currency })}
                    </h3>
                    <StatusBadge tone="info">
                      {formatNumber(grp.businessCount, regionalFormat)} · {grp.currency}
                    </StatusBadge>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-emerald-200/70 dark:border-emerald-900/50 min-w-0">
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        {t('multiBusiness.totalRevenueAll')}
                      </div>
                      <MoneyText
                        value={formatCurrency(grp.totalRevenue, grp.currency, regionalFormat)}
                        size="card"
                        className="text-emerald-700 dark:text-emerald-400 mt-1"
                      />
                    </div>
                    <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-purple-200/70 dark:border-purple-900/50 min-w-0">
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        {t('multiBusiness.totalExpensesAll')}
                      </div>
                      <MoneyText
                        value={formatCurrency(grp.totalExpenses, grp.currency, regionalFormat)}
                        size="card"
                        className="text-purple-700 dark:text-purple-400 mt-1"
                      />
                    </div>
                    <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-teal-200/70 dark:border-teal-900/50 min-w-0">
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        {t('multiBusiness.totalProfitAll')}
                      </div>
                      <MoneyText
                        value={formatCurrency(grp.totalNetProfit, grp.currency, regionalFormat)}
                        size="card"
                        className={`mt-1 ${
                          grp.totalNetProfit >= 0
                            ? 'text-[#079B87] dark:text-teal-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      />
                    </div>
                    <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-blue-200/70 dark:border-blue-900/50 min-w-0">
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        {t('multiBusiness.totalStockValueAll')}
                      </div>
                      <MoneyText
                        value={formatCurrency(grp.totalInventoryValue, grp.currency, regionalFormat)}
                        size="card"
                        className="text-blue-700 dark:text-blue-400 mt-1"
                      />
                    </div>
                  </div>
                </section>
              ))}

              {/* Per-Business Isolated Breakdown Cards */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {summary.rows.map((row) => {
                  const isCurrent = row.business.id === activeBusiness?.id;
                  const bizCur = row.business.currency || 'TZS';
                  return (
                    <div
                      key={row.business.id}
                      className={`p-4 rounded-xl border transition-all bg-white dark:bg-slate-900 space-y-3 min-w-0 ${
                        isCurrent
                          ? 'border-[#079B87] ring-1 ring-[#079B87]/30'
                          : 'border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-3 min-w-0">
                          <BusinessAvatar
                            name={row.business.name}
                            logoUrl={row.business.logoUrl}
                            size="md"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-sm font-display font-bold text-[#101B35] dark:text-white truncate">
                                {row.business.name}
                              </span>
                              {isCurrent && (
                                <StatusBadge tone="success">
                                  {t('multiBusiness.currentBadge')}
                                </StatusBadge>
                              )}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                              {row.business.industry} · {bizCur}
                            </div>
                          </div>
                        </div>

                        <StatusBadge tone={row.role === 'owner' ? 'info' : 'neutral'}>
                          {row.role === 'owner'
                            ? t('multiBusiness.ownedLabel')
                            : t(`multiBusiness.roles.${row.role}`)}
                        </StatusBadge>
                      </div>

                      <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                        <div className="min-w-0">
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {t('multiBusiness.totalRevenueAll')}
                          </div>
                          <MoneyText
                            value={formatCurrency(row.revenue, bizCur, regionalFormat)}
                            size="inline"
                            className="text-emerald-700 dark:text-emerald-400 mt-0.5"
                          />
                        </div>
                        <div className="min-w-0">
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {t('multiBusiness.totalProfitAll')}
                          </div>
                          <MoneyText
                            value={formatCurrency(row.netProfit, bizCur, regionalFormat)}
                            size="inline"
                            className={`mt-0.5 ${
                              row.netProfit >= 0
                                ? 'text-[#101B35] dark:text-slate-100'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          />
                        </div>
                        <div className="min-w-0">
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {t('salesSummary.transactionsShort')}
                          </div>
                          <div className="font-mono-tabular font-bold text-slate-800 dark:text-slate-200 mt-0.5">
                            {formatNumber(row.salesCount, regionalFormat)}
                          </div>
                        </div>
                        <div className="min-w-0">
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {t('salesSummary.outstandingPayments')}
                          </div>
                          <MoneyText
                            value={formatCurrency(row.receivables, bizCur, regionalFormat)}
                            size="inline"
                            className="text-amber-700 dark:text-amber-400 mt-0.5"
                          />
                        </div>
                      </div>

                      {!isCurrent && (
                        <button
                          type="button"
                          onClick={() => {
                            void switchBusiness(row.business.id);
                            onClose();
                          }}
                          className="w-full min-h-[40px] rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/30 text-xs font-semibold text-[#079B87] dark:text-teal-300 hover:bg-teal-100 dark:hover:bg-teal-900/40 transition-colors flex items-center justify-center gap-1.5"
                        >
                          <Building2 className="w-3.5 h-3.5" />
                          <span>{t('multiBusiness.openBusinessBtn')}</span>
                          <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
