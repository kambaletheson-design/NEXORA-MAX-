import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  CheckCheck,
  Download,
  Loader2,
  MessageCircle,
  Printer,
  RotateCcw,
  Share2,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { FEATURE_FLAGS } from '../../config/featureFlags';
import {
  formatCurrency,
  formatDateShort,
  formatDateTime,
  formatNumber,
  type RegionalFormatOptions,
} from '../../lib/format';
import { safeSumMoney } from '../../../shared/inventoryHelpers';
import {
  buildReceiptDispatchPayloadFromSale,
  downloadBrandedReceiptPdfFile,
  fetchWhatsAppEntityLogsApi,
  retryWhatsAppMessageApi,
} from '../../services/whatsappService';
import { updateSaleWhatsAppReceiptStatus } from '../../services/firestoreService';
import { WhatsAppDispatchModal, type WhatsAppDispatchModalConfig } from '../whatsapp/WhatsAppDispatchModal';
import type { Business, Sale, WhatsAppMessageRecord } from '../../types/domain';

interface InvoiceModalProps {
  sale: Sale | null;
  business: Business;
  onClose: () => void;
}

export function InvoiceModal({ sale, business, onClose }: InvoiceModalProps) {
  const { t, i18n } = useTranslation();
  const [sharedCopied, setSharedCopied] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [waConfig, setWaConfig] = useState<WhatsAppDispatchModalConfig | null>(null);
  const [waLogs, setWaLogs] = useState<WhatsAppMessageRecord[]>([]);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const loadLogs = useCallback(async () => {
    if (!FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING || !sale || !business?.id) return;
    const logs = await fetchWhatsAppEntityLogsApi({
      businessId: business.id,
      relatedEntityType: 'sale',
      relatedEntityId: sale.id,
    });
    setWaLogs(logs);
  }, [sale, business?.id]);

  useEffect(() => {
    if (!sale) {
      setWaLogs([]);
      setPdfError(null);
      return;
    }
    void loadLogs();
  }, [sale, loadLogs]);

  if (!sale) return null;

  const regionalFormat: RegionalFormatOptions = {
    numberFormat: business.numberFormat,
    dateFormat: business.dateFormat,
    timezone: business.timezone,
  };
  const txCurrency = sale.currency || business.currency;
  const totalUnits = safeSumMoney(sale.items, (item) => Math.max(0, Number(item.quantity) || 0));
  const receiptNumber = sale.receiptNumber || sale.invoiceNumber;
  const paymentMethodLabel = t(`sales.methods.${sale.paymentMethod}`);
  const initials =
    business.name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w.charAt(0).toUpperCase())
      .join('') || 'NX';
  const latestWaLog = waLogs[0] || null;
  const effectiveWaStatus = latestWaLog?.status || sale.receiptWhatsAppStatus;

  const buildShareText = () => {
    const lines = [
      `${business.name} — ${t('whatsappBiz.receipt.heading')} ${receiptNumber}`,
      `${t('common.date')}: ${formatDateShort(sale.saleDate, regionalFormat)}`,
      `${t('sales.customerName')}: ${sale.customerName}`,
      '',
      ...sale.items.map(
        (item, idx) =>
          `${idx + 1}. ${item.productName} (${formatNumber(item.quantity, regionalFormat)} ${item.unit} × ${formatCurrency(item.unitPrice, txCurrency, regionalFormat)}) = ${formatCurrency(item.lineTotal, txCurrency, regionalFormat)}`,
      ),
      '',
      `${t('sales.itemsCountLabel')}: ${sale.items.length} | ${t('sales.totalUnitsLabel')}: ${formatNumber(totalUnits, regionalFormat)}`,
      `${t('sales.subtotal')}: ${formatCurrency(sale.subtotal, txCurrency, regionalFormat)}`,
      ...(sale.discountAmount > 0
        ? [`${t('sales.discount')}: -${formatCurrency(sale.discountAmount, txCurrency, regionalFormat)}`]
        : []),
      ...(sale.taxAmount > 0
        ? [`${t('sales.tax')}: ${formatCurrency(sale.taxAmount, txCurrency, regionalFormat)}`]
        : []),
      `${t('sales.total')}: ${formatCurrency(sale.totalAmount, txCurrency, regionalFormat)}`,
      `${t('sales.amountPaid')}: ${formatCurrency(sale.amountPaid, txCurrency, regionalFormat)}`,
      ...(sale.balanceDue > 0
        ? [`${t('sales.balanceDue')}: ${formatCurrency(sale.balanceDue, txCurrency, regionalFormat)}`]
        : []),
      ...(sale.dueDate && sale.balanceDue > 0
        ? [`${t('sales.dueDate')}: ${formatDateShort(sale.dueDate, regionalFormat)}`]
        : []),
      '',
      'Powered by NEXORA MAX',
    ];
    return lines.join('\n');
  };

  const handleShare = async () => {
    const text = buildShareText();
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({
          title: `${business.name} ${receiptNumber}`,
          text,
        });
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setSharedCopied(true);
        window.setTimeout(() => setSharedCopied(false), 2200);
      }
    } catch {
      // User cancelled share sheet
    }
  };

  const handleDownloadPdf = async () => {
    setPdfError(null);
    setDownloadingPdf(true);
    try {
      await downloadBrandedReceiptPdfFile({
        sale,
        business,
        paymentMethodLabel,
        language: i18n.language || 'en',
      });
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : t('whatsappBiz.receipt.pdfFailed'));
    } finally {
      setDownloadingPdf(false);
    }
  };

  const openWhatsAppReceipt = () => {
    const payload = buildReceiptDispatchPayloadFromSale({
      sale,
      business,
      paymentMethodLabel,
      language: i18n.language || 'en',
    });
    setWaConfig({
      mode: 'receipt',
      initialPhone: sale.customerPhone || '',
      initialDialCode: payload.dialCode || '+255',
      customerName: sale.customerName,
      payload,
    });
  };

  const handleRetryLog = async (msg: WhatsAppMessageRecord) => {
    setRetryingId(msg.id);
    try {
      const res = await retryWhatsAppMessageApi({
        messageId: msg.id,
        businessId: business.id,
      });
      if (res.sent || res.status === 'failed') {
        const mappedStatus =
          res.status === 'delivered' || res.status === 'read' || res.status === 'failed'
            ? res.status
            : res.sent
              ? 'sent'
              : 'failed';
        await updateSaleWhatsAppReceiptStatus({
          saleId: sale.id,
          businessId: business.id,
          receiptNumber,
          status: mappedStatus,
          sentAtIso: new Date().toISOString(),
        });
      }
      await loadLogs();
    } finally {
      setRetryingId(null);
    }
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto"
        role="dialog"
        aria-modal="true"
      >
        <div className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl overflow-hidden my-4 sm:my-6">
          {/* Toolbar (hidden on print) */}
          <div className="no-print flex flex-wrap items-center justify-between gap-2 px-4 sm:px-6 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-sm font-semibold text-slate-800 dark:text-slate-100 truncate">
                {t('whatsappBiz.receipt.heading')} · {receiptNumber}
              </span>
              {FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING && effectiveWaStatus && (
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                    effectiveWaStatus === 'failed'
                      ? 'bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300'
                      : 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300'
                  }`}
                >
                  <CheckCheck className="w-3 h-3" />
                  WA: {effectiveWaStatus}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING && (
                <button
                  type="button"
                  onClick={openWhatsAppReceipt}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#079B87] hover:bg-[#068271] text-white text-xs font-semibold transition-colors"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  {t('whatsappBiz.actions.sendViaWhatsApp')}
                </button>
              )}
              <button
                type="button"
                disabled={downloadingPdf}
                onClick={() => void handleDownloadPdf()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors"
              >
                {downloadingPdf ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                {t('whatsappBiz.actions.downloadPdf')}
              </button>
              <button
                type="button"
                onClick={() => void handleShare()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
              >
                {sharedCopied ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Share2 className="w-3.5 h-3.5" />
                )}
                <span className="hidden sm:inline">
                  {sharedCopied ? t('common.copied') : t('common.share')}
                </span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium hover:bg-slate-800 dark:hover:bg-slate-200 transition-colors"
              >
                <Printer className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{t('common.print')}</span>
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

          {pdfError && (
            <div className="no-print mx-4 sm:mx-6 mt-3 p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
              {pdfError}
            </div>
          )}

          {/* Printable / Branded Receipt Content */}
          <div className="p-4 sm:p-8 space-y-6 text-slate-900 dark:text-slate-100 max-h-[82vh] overflow-y-auto print:max-h-none print:overflow-visible">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-6">
              <div className="flex items-start gap-3.5 min-w-0">
                {business.logoUrl ? (
                  <img
                    src={business.logoUrl}
                    alt={business.name}
                    className="w-12 h-12 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-xl bg-[#101B35] text-white font-display font-bold text-base flex items-center justify-center shrink-0">
                    {initials}
                  </div>
                )}
                <div className="min-w-0">
                  <h2 className="text-xl font-bold tracking-tight truncate">{business.name}</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {business.industry} · {business.country}
                  </p>
                  {(business.phone || business.location) && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {[business.phone, business.location].filter(Boolean).join(' · ')}
                    </p>
                  )}
                </div>
              </div>
              <div className="text-end">
                <div className="inline-flex items-center px-2.5 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-[10px] font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
                  {t('whatsappBiz.receipt.heading')}
                </div>
                <div className="text-lg font-mono-tabular font-semibold mt-1">
                  {receiptNumber}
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
                  <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                    {sale.customerPhone}
                  </div>
                )}
              </div>
              <div className="sm:text-end">
                <div className="text-xs text-slate-500 dark:text-slate-400 mb-1">
                  {t('sales.paymentStatus')}
                </div>
                <div className="font-medium">{t(`sales.${sale.paymentStatus}`)}</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {paymentMethodLabel}
                </div>
                {sale.dueDate && sale.balanceDue > 0 && (
                  <div className="text-xs text-amber-700 dark:text-amber-400 mt-0.5">
                    {t('sales.dueDate')}: {formatDateShort(sale.dueDate, regionalFormat)}
                  </div>
                )}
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
                        <div className="font-medium">
                          {idx + 1}. {item.productName}
                        </div>
                        <div className="text-xs text-slate-500 font-mono">{item.sku}</div>
                      </td>
                      <td className="py-2.5 px-4 text-end font-mono-tabular whitespace-nowrap">
                        {formatNumber(item.quantity, regionalFormat)} {item.unit}
                      </td>
                      <td className="py-2.5 px-4 text-end font-mono-tabular whitespace-nowrap">
                        {formatCurrency(item.unitPrice, txCurrency, regionalFormat)}
                      </td>
                      <td className="py-2.5 px-4 text-end font-mono-tabular font-medium whitespace-nowrap">
                        {formatCurrency(item.lineTotal, txCurrency, regionalFormat)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400 space-y-1">
                <div>
                  {t('sales.itemsCountLabel')}: <strong className="text-slate-800 dark:text-slate-200">{formatNumber(sale.items.length, regionalFormat)}</strong>
                </div>
                <div>
                  {t('sales.totalUnitsLabel')}: <strong className="text-slate-800 dark:text-slate-200">{formatNumber(totalUnits, regionalFormat)}</strong>
                </div>
              </div>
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
                {sale.taxAmount > 0 && (
                  <div className="flex flex-wrap justify-between items-baseline gap-x-4 gap-y-1 text-slate-600 dark:text-slate-300">
                    <span>{t('sales.tax')}</span>
                    <span className="font-mono-tabular break-words text-end">
                      {formatCurrency(sale.taxAmount, txCurrency, regionalFormat)}
                    </span>
                  </div>
                )}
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

            {/* Recent WhatsApp Receipt Delivery Log */}
            {FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING && waLogs.length > 0 && (
              <div className="no-print pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {t('whatsappBiz.receipt.deliveryHistory')}
                </div>
                {waLogs.slice(0, 3).map((log) => (
                  <div
                    key={log.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-mono-tabular font-semibold">{log.recipientPhoneE164}</span>
                      <span className="mx-1.5 text-slate-400">·</span>
                      <span
                        className={`font-semibold uppercase ${
                          log.status === 'failed'
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {log.status}
                      </span>
                      {log.errorMessage && (
                        <p className="text-[11px] text-rose-600 dark:text-rose-400 truncate mt-0.5">
                          {log.errorMessage}
                        </p>
                      )}
                    </div>
                    {log.status === 'failed' && (
                      <button
                        type="button"
                        disabled={retryingId === log.id}
                        onClick={() => void handleRetryLog(log)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold disabled:opacity-50"
                      >
                        {retryingId === log.id ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <RotateCcw className="w-3 h-3" />
                        )}
                        {t('whatsappBiz.actions.retryBtn')}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-400">
              <span>{t('whatsappBiz.receipt.thankYou')}</span>
              <span className="font-semibold tracking-wide text-slate-500 dark:text-slate-400">
                Powered by NEXORA MAX
              </span>
            </div>
          </div>
        </div>
      </div>

      <WhatsAppDispatchModal
        open={Boolean(waConfig)}
        config={waConfig}
        onClose={() => setWaConfig(null)}
        onResult={(res) => {
          if (res.sent || res.status === 'failed') {
            const mappedStatus =
              res.status === 'delivered' || res.status === 'read' || res.status === 'failed'
                ? res.status
                : res.sent
                  ? 'sent'
                  : 'failed';
            void updateSaleWhatsAppReceiptStatus({
              saleId: sale.id,
              businessId: business.id,
              receiptNumber,
              status: mappedStatus,
              sentAtIso: new Date().toISOString(),
            });
          }
          void loadLogs();
        }}
      />
    </>
  );
}

