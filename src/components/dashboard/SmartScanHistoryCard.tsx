import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  CreditCard,
  FileSpreadsheet,
  Package,
  Receipt,
  ScanLine,
  Search,
  ShoppingCart,
  Trash2,
  Truck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  buildSmartScanHistoryEntries,
  filterSmartScanHistoryEntries,
  type SmartScanHistoryEntry,
  type SmartScanHistoryFilterGroup,
} from '../../../shared/smartScanHistory';
import { deleteSmartScanHistoryRecord } from '../../services/firestoreService';
import type { SmartScanHistoryTargetForm } from '../../types/domain';

const INITIAL_PAGE_SIZE = 5;

const TARGET_FORM_ICON: Record<SmartScanHistoryTargetForm, typeof Receipt> = {
  sale: Receipt,
  order: ShoppingCart,
  inventory: Package,
  purchase: FileSpreadsheet,
  expense: Wallet,
  income: CreditCard,
  debt: CreditCard,
  customer: Users,
  supplier: Truck,
};

function getTargetModuleLabel(targetForm: SmartScanHistoryTargetForm, isSw: boolean): string {
  switch (targetForm) {
    case 'inventory':
      return isSw ? 'Stoo' : 'Inventory';
    case 'purchase':
      return isSw ? 'Manunuzi' : 'Purchases';
    case 'sale':
      return isSw ? 'Mauzo' : 'Sales';
    case 'order':
      return isSw ? 'Oda' : 'Orders';
    case 'expense':
      return isSw ? 'Matumizi' : 'Expenses';
    case 'income':
      return isSw ? 'Kipato' : 'Income';
    case 'debt':
      return isSw ? 'Madeni' : 'Debts';
    case 'customer':
      return isSw ? 'Wateja' : 'Customers';
    case 'supplier':
      return isSw ? 'Wasambazaji' : 'Suppliers';
    default:
      return 'Smart Scan';
  }
}

function getPaymentStatusLabel(
  status: SmartScanHistoryEntry['paymentStatus'],
  isSw: boolean,
): string {
  switch (status) {
    case 'paid':
      return isSw ? 'Imelipwa' : 'Paid';
    case 'partial':
      return isSw ? 'Nusu' : 'Partial';
    case 'unpaid':
      return isSw ? 'Haijalipwa' : 'Unpaid';
    default:
      return isSw ? 'Haijatajwa' : 'Unconfirmed';
  }
}

function getPaymentStatusTone(status: SmartScanHistoryEntry['paymentStatus']): string {
  switch (status) {
    case 'paid':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'partial':
      return 'text-amber-700 dark:text-amber-400';
    case 'unpaid':
      return 'text-rose-600 dark:text-rose-400';
    default:
      return 'text-slate-500 dark:text-slate-400';
  }
}

export function SmartScanHistoryCard() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    smartScanHistory,
    auditLogs,
    sales,
    purchases,
    expenses,
    incomes,
    fmtMoney,
    fmtNum,
    fmtDate,
    fmtDateTime,
    language,
  } = useAuth();

  const isSw = language === 'sw';
  const [filterGroup, setFilterGroup] = useState<SmartScanHistoryFilterGroup>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [selectedEntry, setSelectedEntry] = useState<SmartScanHistoryEntry | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!selectedEntry) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedEntry(null);
        setConfirmDeleteId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedEntry]);

  const allEntries = useMemo(
    () =>
      buildSmartScanHistoryEntries({
        smartScans: smartScanHistory,
        auditLogs,
        sales,
        purchases,
        expenses,
        incomes,
        language,
      }),
    [smartScanHistory, auditLogs, sales, purchases, expenses, incomes, language],
  );

  const filteredEntries = useMemo(
    () =>
      filterSmartScanHistoryEntries(allEntries, {
        group: filterGroup,
        query: searchQuery,
      }),
    [allEntries, filterGroup, searchQuery],
  );

  const visibleEntries = useMemo(
    () => (expanded ? filteredEntries : filteredEntries.slice(0, INITIAL_PAGE_SIZE)),
    [filteredEntries, expanded],
  );

  const handleCloseModal = () => {
    setSelectedEntry(null);
    setConfirmDeleteId(null);
  };

  const handleDeletePersisted = async (persistedId: string) => {
    setDeleting(true);
    try {
      await deleteSmartScanHistoryRecord(persistedId);
      handleCloseModal();
    } finally {
      setDeleting(false);
    }
  };

  const filterTabs: Array<[SmartScanHistoryFilterGroup, string]> = [
    ['all', t('homeFeed.smartScanHistory.filters.all')],
    ['sales_orders', t('homeFeed.smartScanHistory.filters.sales_orders')],
    ['stock_purchases', t('homeFeed.smartScanHistory.filters.stock_purchases')],
    ['expenses_income', t('homeFeed.smartScanHistory.filters.expenses_income')],
    ['debts', t('homeFeed.smartScanHistory.filters.debts')],
    ['partners', t('homeFeed.smartScanHistory.filters.partners')],
  ];

  return (
    <>
      <section
        aria-label={t('homeFeed.smartScanHistory.title')}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 text-teal-700 dark:text-teal-400 flex items-center justify-center shrink-0 mt-0.5">
                <ScanLine className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm sm:text-base font-display font-semibold text-slate-900 dark:text-slate-100">
                    {t('homeFeed.smartScanHistory.title')}
                  </h2>
                  <span className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
                    {fmtNum(filteredEntries.length)}
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {t('homeFeed.smartScanHistory.subtitle')}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => navigate('/smart-scan')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-teal-700 transition-colors whitespace-nowrap shrink-0"
            >
              <ScanLine className="w-3.5 h-3.5" />
              <span>{t('homeFeed.smartScanHistory.newScanBtn')}</span>
            </button>
          </div>

          {/* Search & Category Filter Strip */}
          {allEntries.length > 0 && (
            <div className="space-y-2.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setExpanded(false);
                  }}
                  placeholder={t('homeFeed.smartScanHistory.searchPlaceholder')}
                  className="w-full ps-8 pe-8 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/70 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-teal-600 dark:focus:border-teal-500"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label={t('homeFeed.smartScanHistory.close')}
                    onClick={() => setSearchQuery('')}
                    className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 absolute end-2 top-1/2 -translate-y-1/2"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {filterTabs.map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setFilterGroup(key);
                      setExpanded(false);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors shrink-0 ${
                      filterGroup === key
                        ? 'bg-slate-900 dark:bg-teal-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Body */}
        {allEntries.length === 0 ? (
          <div className="p-7 text-center space-y-3">
            <ScanLine className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
            <div className="max-w-md mx-auto">
              <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                {t('homeFeed.smartScanHistory.emptyTitle')}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {t('homeFeed.smartScanHistory.emptySubtitle')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/smart-scan')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-teal-700 transition-colors"
            >
              <ScanLine className="w-3.5 h-3.5" />
              <span>{t('homeFeed.smartScanHistory.newScanBtn')}</span>
            </button>
          </div>
        ) : filteredEntries.length === 0 ? (
          <div className="p-6 text-center space-y-2">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t('homeFeed.smartScanHistory.emptyFilterSubtitle')}
            </p>
          </div>
        ) : (
          <>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {visibleEntries.map((entry) => {
                const Icon = TARGET_FORM_ICON[entry.targetForm] || Receipt;
                const moduleLabel = getTargetModuleLabel(entry.targetForm, isSw);
                return (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => {
                      setSelectedEntry(entry);
                      setConfirmDeleteId(null);
                    }}
                    className="w-full px-4 sm:px-5 py-3.5 flex items-start justify-between gap-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 text-teal-700 dark:text-teal-400 flex items-center justify-center shrink-0 mt-0.5">
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {entry.title}
                          </span>
                          {entry.documentNumber && (
                            <span className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400 shrink-0">
                              #{entry.documentNumber}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 line-clamp-1">
                          {entry.itemsSummary || entry.summaryText}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 flex flex-wrap items-center gap-x-1.5">
                          <span className="font-medium text-teal-700 dark:text-teal-400">
                            {moduleLabel}
                          </span>
                          {entry.itemCount > 0 && (
                            <>
                              <span>·</span>
                              <span className="font-mono-tabular">
                                {t('homeFeed.smartScanHistory.itemsCount', {
                                  count: entry.itemCount,
                                })}
                              </span>
                            </>
                          )}
                          <span>·</span>
                          <span>
                            {t('homeFeed.smartScanHistory.confirmedBy', {
                              name: entry.confirmedBy,
                            })}
                          </span>
                          <span>·</span>
                          <span className="font-mono-tabular">{fmtDate(entry.documentDate)}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0 pt-0.5">
                      <div className="text-end">
                        {entry.totalAmount > 0 && (
                          <div className="text-xs sm:text-sm font-mono-tabular font-semibold text-slate-900 dark:text-slate-100">
                            {fmtMoney(entry.totalAmount, entry.currency)}
                          </div>
                        )}
                        <div
                          className={`text-[11px] font-medium ${getPaymentStatusTone(entry.paymentStatus)}`}
                        >
                          {getPaymentStatusLabel(entry.paymentStatus, isSw)}
                        </div>
                      </div>
                      <ArrowRight className="w-3.5 h-3.5 text-slate-400 rtl:rotate-180" />
                    </div>
                  </button>
                );
              })}
            </div>

            {filteredEntries.length > INITIAL_PAGE_SIZE && (
              <div className="p-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900">
                <button
                  type="button"
                  onClick={() => setExpanded((prev) => !prev)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors flex items-center justify-center gap-1.5"
                >
                  <span>
                    {expanded
                      ? t('homeFeed.smartScanHistory.showLess')
                      : t('homeFeed.smartScanHistory.showMoreCount', {
                          count: filteredEntries.length - INITIAL_PAGE_SIZE,
                        })}
                  </span>
                  {expanded ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            )}
          </>
        )}
      </section>

      {/* Reference Detail Modal */}
      {selectedEntry && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="smart-scan-history-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[2px]"
          onClick={handleCloseModal}
        >
          <div
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-teal-700 dark:text-teal-400">
                  {getTargetModuleLabel(selectedEntry.targetForm, isSw)} ·{' '}
                  {selectedEntry.detectedCategory}
                </div>
                <h3
                  id="smart-scan-history-modal-title"
                  className="text-base font-display font-bold text-slate-900 dark:text-slate-100 mt-0.5"
                >
                  {selectedEntry.title}
                </h3>
              </div>
              <button
                type="button"
                aria-label={t('homeFeed.smartScanHistory.close')}
                onClick={handleCloseModal}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Content */}
            <div className="p-5 space-y-4">
              {selectedEntry.imageUrl && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    {t('homeFeed.smartScanHistory.fields.scanPhoto')}
                  </div>
                  <img
                    src={selectedEntry.imageUrl}
                    alt={selectedEntry.title}
                    className="w-full max-h-56 object-contain rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                  />
                </div>
              )}

              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-xs border-y border-slate-100 dark:border-slate-800 py-3.5">
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">
                    {t('homeFeed.smartScanHistory.fields.targetModule')}
                  </dt>
                  <dd className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                    {getTargetModuleLabel(selectedEntry.targetForm, isSw)}
                  </dd>
                </div>

                <div>
                  <dt className="text-slate-500 dark:text-slate-400">
                    {t('homeFeed.smartScanHistory.fields.documentDate')}
                  </dt>
                  <dd className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                    {fmtDate(selectedEntry.documentDate)}
                  </dd>
                </div>

                {selectedEntry.documentNumber && (
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">
                      {t('homeFeed.smartScanHistory.fields.documentNumber')}
                    </dt>
                    <dd className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                      #{selectedEntry.documentNumber}
                    </dd>
                  </div>
                )}

                {selectedEntry.counterpartyName && (
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">
                      {t('homeFeed.smartScanHistory.fields.counterparty')}
                    </dt>
                    <dd className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5 truncate">
                      {selectedEntry.counterpartyName}
                    </dd>
                  </div>
                )}

                {selectedEntry.totalAmount > 0 && (
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">
                      {t('homeFeed.smartScanHistory.fields.amount')}
                    </dt>
                    <dd className="font-mono-tabular font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                      {fmtMoney(selectedEntry.totalAmount, selectedEntry.currency)}
                    </dd>
                  </div>
                )}

                <div>
                  <dt className="text-slate-500 dark:text-slate-400">
                    {t('homeFeed.smartScanHistory.fields.paymentStatus')}
                  </dt>
                  <dd className="mt-0.5">
                    <span
                      className={`font-semibold ${getPaymentStatusTone(selectedEntry.paymentStatus)}`}
                    >
                      {getPaymentStatusLabel(selectedEntry.paymentStatus, isSw)}
                    </span>
                    <span className="text-slate-400 mx-1">·</span>
                    <span className="text-slate-600 dark:text-slate-300">
                      {selectedEntry.paymentEvidenceFound
                        ? t('homeFeed.smartScanHistory.evidenceYes')
                        : t('homeFeed.smartScanHistory.evidenceNo')}
                    </span>
                  </dd>
                </div>

                <div className="col-span-2">
                  <dt className="text-slate-500 dark:text-slate-400">
                    {t('homeFeed.smartScanHistory.fields.confirmedBy')}
                  </dt>
                  <dd className="text-slate-900 dark:text-slate-100 mt-0.5">
                    <span className="font-semibold">{selectedEntry.confirmedBy}</span>
                    <span className="text-slate-400 mx-1.5">·</span>
                    <span className="font-mono-tabular text-slate-500 dark:text-slate-400">
                      {fmtDateTime(selectedEntry.confirmedAtIso)}
                    </span>
                  </dd>
                </div>
              </dl>

              {selectedEntry.itemsSummary && (
                <div className="space-y-1">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    {t('homeFeed.smartScanHistory.fields.itemsSummary')}
                  </div>
                  <p className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed">
                    {selectedEntry.itemsSummary}
                  </p>
                </div>
              )}

              {selectedEntry.notes && (
                <div className="space-y-1">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    {t('homeFeed.smartScanHistory.fields.notes')}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {selectedEntry.notes}
                  </p>
                </div>
              )}

              {selectedEntry.source === 'ledger_backfill' && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400 italic">
                  {t('homeFeed.smartScanHistory.fields.backfillNotice')}
                </p>
              )}

              {confirmDeleteId === selectedEntry.persistedId && selectedEntry.persistedId && (
                <div className="p-3 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/60 dark:bg-rose-950/30 space-y-2">
                  <div className="text-xs font-semibold text-rose-800 dark:text-rose-200">
                    {t('homeFeed.smartScanHistory.removeConfirmTitle')}
                  </div>
                  <p className="text-[11px] text-rose-700 dark:text-rose-300">
                    {t('homeFeed.smartScanHistory.removeConfirmBody')}
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={() => void handleDeletePersisted(selectedEntry.persistedId!)}
                      className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 disabled:opacity-60"
                    >
                      {t('homeFeed.smartScanHistory.removeEntry')}
                    </button>
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={() => setConfirmDeleteId(null)}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200"
                    >
                      {t('homeFeed.smartScanHistory.close')}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {selectedEntry.source === 'smart_scans' &&
                  selectedEntry.persistedId &&
                  confirmDeleteId !== selectedEntry.persistedId && (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(selectedEntry.persistedId || null)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{t('homeFeed.smartScanHistory.removeEntry')}</span>
                    </button>
                  )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    handleCloseModal();
                    navigate('/smart-scan');
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
                >
                  <ScanLine className="w-3.5 h-3.5" />
                  <span>{t('homeFeed.smartScanHistory.scanAnother')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const targetRoute = selectedEntry.route;
                    handleCloseModal();
                    navigate(targetRoute);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-teal-700 transition-colors"
                >
                  <span>{t('homeFeed.smartScanHistory.openModule')}</span>
                  <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
