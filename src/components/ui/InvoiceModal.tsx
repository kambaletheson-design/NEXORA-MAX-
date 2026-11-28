import { Printer, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  formatCurrency,
  formatDateShort,
  formatDateTime,
  formatNumber,
  type RegionalFormatOptions,
} from '../../lib/format';
import type { Business, Sale } from '../../types/domain';

interface InvoiceModalProps {
  sale: Sale | null;
  business: Business;
  onClose: () => void;
}

export function InvoiceModal({ sale, business, onClose }: InvoiceModalProps) {
  const { t } = useTranslation();
  if (!sale) return null;

  const regionalFormat: RegionalFormatOptions = {
    numberFormat: business.numberFormat,
    dateFormat: business.dateFormat,
    timezone: business.timezone,
  };
  const txCurrency = sale.currency || business.currency;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl overflow-hidden">
        {/* Toolbar (hidden on print) */}
        <div className="no-print flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60">
          <span className="text-sm font-medium text-slate-700 dark:text-slate-200">
            {t('sales.viewInvoice')} · {sale.invoiceNumber}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium hover:bg-slate-800 dark:hover:bg-slate-200 transition-colors"
            >
              <Printer className="w-3.5 h-3.5" />
              {t('common.print')}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              aria-label={t('common.close')}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Invoice Content */}
        <div className="p-4 sm:p-8 space-y-6 text-slate-900 dark:text-slate-100">
          <div className="flex flex-wrap items-start justify-between gap-6 border-b border-slate-200 dark:border-slate-800 pb-6">
            <div>
              <h2 className="text-xl font-bold tracking-tight">{business.name}</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {business.industry} · {business.country}
              </p>
            </div>
            <div className="text-end">
              <div className="text-xs uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {t('sales.viewInvoice')}
              </div>
              <div className="text-lg font-mono-tabular font-semibold mt-0.5">
                {sale.invoiceNumber}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {t('common.date')}: {formatDateShort(sale.saleDate, regionalFormat)}
              </div>
              {Boolean(sale.createdAt) && (
                <div className="text-[11px] text-slate-400 mt-0.5">
                  {formatDateTime(sale.createdAt, regionalFormat)} ({business.timezone || 'UTC'})
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mb-1">
                {t('sales.customerName')}
              </div>
              <div className="font-medium">{sale.customerName}</div>
              {sale.customerPhone && (
                <div className="text-xs text-slate-500 dark:text-slate-400">{sale.customerPhone}</div>
              )}
            </div>
            <div className="text-end">
              <div className="text-xs text-slate-500 dark:text-slate-400 mb-1">
                {t('sales.paymentStatus')}
              </div>
              <div className="font-medium">{t(`sales.${sale.paymentStatus}`)}</div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {t(`sales.methods.${sale.paymentMethod}`)}
              </div>
            </div>
          </div>

          <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="text-start py-2.5 px-4 font-medium">{t('inventory.name')}</th>
                  <th className="text-end py-2.5 px-4 font-medium">{t('sales.qty')}</th>
                  <th className="text-end py-2.5 px-4 font-medium">{t('sales.unitPrice')}</th>
                  <th className="text-end py-2.5 px-4 font-medium">{t('sales.total')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {sale.items.map((item, idx) => (
                  <tr key={`${item.productId}-${idx}`}>
                    <td className="py-2.5 px-4">
                      <div className="font-medium">{item.productName}</div>
                      <div className="text-xs text-slate-500 font-mono">{item.sku}</div>
                    </td>
                    <td className="py-2.5 px-4 text-end font-mono-tabular">
                      {formatNumber(item.quantity, regionalFormat)} {item.unit}
                    </td>
                    <td className="py-2.5 px-4 text-end font-mono-tabular">
                      {formatCurrency(item.unitPrice, txCurrency, regionalFormat)}
                    </td>
                    <td className="py-2.5 px-4 text-end font-mono-tabular font-medium">
                      {formatCurrency(item.lineTotal, txCurrency, regionalFormat)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex justify-end">
            <div className="w-full sm:max-w-sm space-y-2 text-sm">
              <div className="flex flex-wrap justify-between items-baseline gap-x-4 gap-y-1 text-slate-600 dark:text-slate-300">
                <span>{t('sales.subtotal')}</span>
                <span className="font-mono-tabular break-words text-end">
                  {formatCurrency(sale.subtotal, txCurrency, regionalFormat)}
                </span>
              </div>
              {sale.discountAmount > 0 && (
                <div className="flex flex-wrap justify-between items-baseline gap-x-4 gap-y-1 text-slate-600 dark:text-slate-300">
                  <span>{t('sales.discount')}</span>
                  <span className="font-mono-tabular break-words text-end">
                    -{formatCurrency(sale.discountAmount, txCurrency, regionalFormat)}
                  </span>
                </div>
              )}
              <div className="flex flex-wrap justify-between items-baseline gap-x-4 gap-y-1 text-slate-600 dark:text-slate-300">
                <span>{t('sales.tax')}</span>
                <span className="font-mono-tabular break-words text-end">
                  {formatCurrency(sale.taxAmount, txCurrency, regionalFormat)}
                </span>
              </div>
              <div className="flex flex-wrap justify-between items-baseline gap-x-4 gap-y-1 font-semibold text-base pt-2 border-t border-slate-200 dark:border-slate-800">
                <span>{t('sales.total')}</span>
                <span className="font-mono-tabular break-words text-end">
                  {formatCurrency(sale.totalAmount, txCurrency, regionalFormat)}
                </span>
              </div>
              <div className="flex flex-wrap justify-between items-baseline gap-x-4 gap-y-1 text-emerald-700 dark:text-emerald-400">
                <span>{t('sales.amountPaid')}</span>
                <span className="font-mono-tabular break-words text-end">
                  {formatCurrency(sale.amountPaid, txCurrency, regionalFormat)}
                </span>
              </div>
              <div className="flex flex-wrap justify-between items-baseline gap-x-4 gap-y-1 font-medium text-amber-700 dark:text-amber-400">
                <span>{t('sales.balanceDue')}</span>
                <span className="font-mono-tabular break-words text-end">
                  {formatCurrency(sale.balanceDue, txCurrency, regionalFormat)}
                </span>
              </div>
            </div>
          </div>

          {sale.notes && (
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
              {t('common.notes')}: {sale.notes}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
