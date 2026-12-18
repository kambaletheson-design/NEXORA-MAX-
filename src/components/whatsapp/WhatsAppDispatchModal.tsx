import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  CheckCheck,
  ExternalLink,
  FileText,
  Loader2,
  MessageCircle,
  RotateCcw,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  buildWhatsAppDebtPaymentConfirmTextMessage,
  buildWhatsAppDebtReminderTextMessage,
  buildWhatsAppInventoryShareTextMessage,
  buildWhatsAppReceiptTextMessage,
} from '../../../shared/whatsappEngine';
import {
  retryWhatsAppMessageApi,
  sendDebtWhatsAppApi,
  sendInventoryWhatsAppApi,
  sendReceiptWhatsAppApi,
  type SendDebtWhatsAppParams,
  type SendInventoryWhatsAppParams,
  type SendReceiptWhatsAppParams,
  type WhatsAppDispatchResult,
} from '../../services/whatsappService';

export type WhatsAppDispatchModalConfig =
  | {
      mode: 'receipt';
      title?: string;
      initialPhone?: string;
      initialDialCode?: string;
      customerName: string;
      payload: Omit<SendReceiptWhatsAppParams, 'customerPhone' | 'dialCode' | 'consentGranted'>;
    }
  | {
      mode: 'debt_reminder' | 'debt_payment_confirmation';
      title?: string;
      initialPhone?: string;
      initialDialCode?: string;
      customerName: string;
      initialConsent?: boolean;
      payload: Omit<
        SendDebtWhatsAppParams,
        'customerPhone' | 'dialCode' | 'consentGranted' | 'customNote'
      >;
    }
  | {
      mode: 'inventory_share';
      title?: string;
      initialPhone?: string;
      initialDialCode?: string;
      customerName?: string;
      payload: Omit<
        SendInventoryWhatsAppParams,
        'customerPhone' | 'dialCode' | 'recipientName' | 'consentGranted' | 'note'
      >;
    };

interface WhatsAppDispatchModalProps {
  open: boolean;
  config: WhatsAppDispatchModalConfig | null;
  onClose: () => void;
  onResult?: (result: WhatsAppDispatchResult, meta: { phone: string }) => void;
}

const DIAL_CODE_PRESETS = ['+255', '+254', '+256', '+250', '+257', '+243', '+27', '+234', '+233', '+1', '+44'];

export function WhatsAppDispatchModal({
  open,
  config,
  onClose,
  onResult,
}: WhatsAppDispatchModalProps) {
  const { t, i18n } = useTranslation();
  const [phoneInput, setPhoneInput] = useState('');
  const [dialCode, setDialCode] = useState('+255');
  const [recipientName, setRecipientName] = useState('');
  const [customNote, setCustomNote] = useState('');
  const [attachPdf, setAttachPdf] = useState(true);
  const [consentGranted, setConsentGranted] = useState(true);
  const [sending, setSending] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [result, setResult] = useState<WhatsAppDispatchResult | null>(null);

  useEffect(() => {
    if (!open || !config) return;
    setPhoneInput(config.initialPhone || '');
    setDialCode(config.initialDialCode || '+255');
    setRecipientName(config.customerName || '');
    setCustomNote('');
    setAttachPdf(config.mode === 'receipt' ? config.payload.attachPdf !== false : false);
    setConsentGranted(
      config.mode === 'debt_reminder' || config.mode === 'debt_payment_confirmation'
        ? config.initialConsent !== false
        : true,
    );
    setSending(false);
    setRetrying(false);
    setResult(null);
  }, [open, config]);

  const lang = useMemo(() => {
    if (!config) return i18n.language || 'en';
    return String(config.payload.language || i18n.language || 'en');
  }, [config, i18n.language]);

  const previewText = useMemo(() => {
    if (!config) return '';
    if (config.mode === 'receipt') {
      const p = config.payload;
      return buildWhatsAppReceiptTextMessage({
        businessName: p.businessName,
        receiptNumber: p.receiptNumber,
        customerName: recipientName || p.customerName,
        customerPhone: phoneInput.trim() || undefined,
        saleDate: p.saleDate,
        saleTimeLabel: p.saleDateTime,
        paymentStatus: p.paymentStatus,
        paymentMethodLabel: p.paymentMethodLabel,
        items: p.items,
        totalLabel: p.totalLabel,
        amountPaidLabel: p.amountPaidLabel,
        balanceDueLabel: p.balanceDueLabel,
        language: lang,
      });
    }
    if (config.mode === 'debt_reminder') {
      const p = config.payload;
      return buildWhatsAppDebtReminderTextMessage({
        businessName: p.businessName,
        debtorName: recipientName || p.debtorName,
        remainingBalanceLabel: p.remainingBalanceLabel,
        dueDate: p.dueDate || '',
        isOverdue: p.isOverdue,
        daysDelta: p.daysDelta,
        invoiceNumber: p.invoiceNumber,
        customNote: customNote.trim() || undefined,
        language: lang,
      });
    }
    if (config.mode === 'debt_payment_confirmation') {
      const p = config.payload;
      return buildWhatsAppDebtPaymentConfirmTextMessage({
        businessName: p.businessName,
        debtorName: recipientName || p.debtorName,
        amountPaidLabel: p.amountPaidLabel || p.remainingBalanceLabel,
        remainingBalanceLabel: p.remainingBalanceLabel,
        isSettled: Boolean(p.isSettled),
        paymentDate: p.paymentDate || '',
        paymentMethodLabel: p.paymentMethodLabel,
        invoiceNumber: p.invoiceNumber,
        language: lang,
      });
    }
    if (config.mode === 'inventory_share') {
      const p = config.payload;
      return buildWhatsAppInventoryShareTextMessage({
        businessName: p.businessName,
        title: p.title,
        items: p.items,
        note: customNote.trim() || undefined,
        language: lang,
      });
    }
    return '';
  }, [config, recipientName, phoneInput, customNote, lang]);

  if (!open || !config) return null;

  const cleanPhone = phoneInput.trim();
  const canSubmit = Boolean(cleanPhone.length >= 5 && consentGranted && !sending && !retrying);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setSending(true);
    setResult(null);
    const idempotencyKey = `ui_${config.mode}_${Date.now()}`;
    try {
      let res: WhatsAppDispatchResult;
      if (config.mode === 'receipt') {
        res = await sendReceiptWhatsAppApi({
          ...config.payload,
          customerPhone: cleanPhone,
          dialCode: cleanPhone.startsWith('+') ? undefined : dialCode,
          attachPdf,
          consentGranted,
          language: lang,
          idempotencyKey,
        });
      } else if (config.mode === 'debt_reminder' || config.mode === 'debt_payment_confirmation') {
        res = await sendDebtWhatsAppApi({
          ...config.payload,
          customerPhone: cleanPhone,
          dialCode: cleanPhone.startsWith('+') ? undefined : dialCode,
          customNote: customNote.trim() || undefined,
          consentGranted,
          language: lang,
          idempotencyKey,
        });
      } else if (config.mode === 'inventory_share') {
        res = await sendInventoryWhatsAppApi({
          ...config.payload,
          customerPhone: cleanPhone,
          dialCode: cleanPhone.startsWith('+') ? undefined : dialCode,
          recipientName: recipientName.trim() || undefined,
          note: customNote.trim() || undefined,
          consentGranted,
          language: lang,
          idempotencyKey,
        });
      } else {
        return;
      }
      setResult(res);
      onResult?.(res, { phone: cleanPhone });
    } finally {
      setSending(false);
    }
  };

  const handleRetry = async () => {
    if (!result?.messageId || retrying) return;
    setRetrying(true);
    try {
      const res = await retryWhatsAppMessageApi({
        messageId: result.messageId,
        businessId: config.payload.businessId,
      });
      setResult(res);
      onResult?.(res, { phone: cleanPhone });
    } finally {
      setRetrying(false);
    }
  };

  const modalHeading =
    config.title ||
    (config.mode === 'receipt'
      ? t('whatsappBiz.modal.receiptTitle')
      : config.mode === 'debt_payment_confirmation'
        ? t('whatsappBiz.modal.paymentConfirmTitle')
        : config.mode === 'debt_reminder'
          ? t('whatsappBiz.modal.debtReminderTitle')
          : t('whatsappBiz.modal.inventoryShareTitle'));

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-slate-950/65 backdrop-blur-xs sm:p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-h-[94dvh] sm:max-w-lg bg-white dark:bg-slate-900 sm:rounded-2xl border-t sm:border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden">
        <header className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-[#101B35] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 flex items-center justify-center shrink-0">
              <MessageCircle className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-display font-bold truncate">
                {modalHeading}
              </h2>
              <p className="text-[11px] text-slate-300 truncate">
                {config.payload.businessName} · WhatsApp Cloud API
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="w-9 h-9 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        <form onSubmit={handleSend} className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* Recipient Name (editable for inventory share / display) */}
          {config.mode === 'inventory_share' && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {t('whatsappBiz.modal.recipientNameLabel')} ({t('common.optional')})
              </label>
              <input
                type="text"
                value={recipientName}
                onChange={(e) => setRecipientName(e.target.value)}
                placeholder={t('whatsappBiz.modal.recipientNamePlaceholder')}
                className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"
              />
            </div>
          )}

          {/* Customer WhatsApp Number */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {t('whatsappBiz.modal.phoneLabel')} <span className="text-rose-500">*</span>
            </label>
            <div className="flex gap-2">
              {!cleanPhone.startsWith('+') && (
                <select
                  aria-label="Country dial code"
                  value={dialCode}
                  onChange={(e) => setDialCode(e.target.value)}
                  className="min-h-[44px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono-tabular shrink-0"
                >
                  {DIAL_CODE_PRESETS.map((code) => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ))}
                </select>
              )}
              <input
                type="tel"
                required
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                placeholder="+255 712 345 678"
                className="flex-1 min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-mono-tabular focus:outline-none focus:ring-2 focus:ring-[#079B87]"
              />
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
              {t('whatsappBiz.modal.phoneHint')}
            </p>
          </div>

          {/* PDF Receipt Toggle */}
          {config.mode === 'receipt' && (
            <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 cursor-pointer">
              <input
                type="checkbox"
                checked={attachPdf}
                onChange={(e) => setAttachPdf(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-[#079B87]"
              />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#101B35] dark:text-white flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-[#079B87]" />
                  <span>{t('whatsappBiz.modal.attachPdfLabel')}</span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {t('whatsappBiz.modal.attachPdfHint')}
                </p>
              </div>
            </label>
          )}

          {/* Optional Custom Note */}
          {(config.mode === 'debt_reminder' || config.mode === 'inventory_share') && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {t('whatsappBiz.modal.noteLabel')} ({t('common.optional')})
              </label>
              <input
                type="text"
                maxLength={220}
                value={customNote}
                onChange={(e) => setCustomNote(e.target.value)}
                placeholder={t('whatsappBiz.modal.notePlaceholder')}
                className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"
              />
            </div>
          )}

          {/* Live Formatted Message Preview */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              {t('whatsappBiz.modal.previewLabel')}
            </div>
            <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap font-sans leading-relaxed max-h-48 overflow-y-auto">
              {previewText}
            </div>
          </div>

          {/* Consent Checkbox */}
          <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 cursor-pointer">
            <input
              type="checkbox"
              checked={consentGranted}
              onChange={(e) => setConsentGranted(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-[#079B87]"
            />
            <span className="text-xs text-slate-700 dark:text-slate-300 leading-snug">
              {t('whatsappBiz.modal.consentLabel')}
            </span>
          </label>

          {/* Real Delivery Status / Error Banner */}
          {result && (
            <div
              role="status"
              className={`p-3.5 rounded-xl border text-xs space-y-2 ${
                result.sent
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                  : result.optedOut
                    ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                    : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900 text-rose-800 dark:text-rose-200'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2 min-w-0">
                  {result.sent ? (
                    <CheckCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-semibold">
                      {result.sent
                        ? result.duplicatePrevented
                          ? t('whatsappBiz.status.alreadySent')
                          : result.pdfAttached
                            ? t('whatsappBiz.status.sentWithPdf')
                            : t('whatsappBiz.status.sentSuccess')
                        : result.optedOut
                          ? t('whatsappBiz.status.optedOut')
                          : result.unconfigured
                            ? t('whatsappBiz.status.notConfigured')
                            : t('whatsappBiz.status.failed')}
                    </div>
                    {result.error && <p className="opacity-90 break-words">{result.error}</p>}
                    {result.templateName && result.sent && (
                      <p className="text-[11px] opacity-80 font-mono-tabular">
                        {result.withinServiceWindow ? '24h Session' : result.templateName}
                        {result.status ? ` · ${result.status.toUpperCase()}` : ''}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                {!result.sent && result.messageId && !result.optedOut && !result.unconfigured && (
                  <button
                    type="button"
                    disabled={retrying}
                    onClick={() => void handleRetry()}
                    className="inline-flex items-center gap-1.5 px-3 min-h-[34px] rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-semibold disabled:opacity-50"
                  >
                    {retrying ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RotateCcw className="w-3.5 h-3.5" />
                    )}
                    <span>{t('whatsappBiz.actions.retryBtn')}</span>
                  </button>
                )}
                {result.conversationId && (
                  <Link
                    to={`/messages?tab=whatsapp&wa=${encodeURIComponent(result.conversationId)}`}
                    onClick={onClose}
                    className="inline-flex items-center gap-1.5 px-3 min-h-[34px] rounded-lg bg-white/80 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[#101B35] dark:text-slate-100 text-[11px] font-semibold hover:bg-white"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>{t('whatsappBiz.actions.openInConnect')}</span>
                  </Link>
                )}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              <ShieldCheck className="w-3.5 h-3.5 text-[#079B87]" />
              <span>Meta Cloud API</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {result?.sent ? t('common.close') : t('common.cancel')}
              </button>
              <button
                type="submit"
                disabled={!canSubmit}
                className="inline-flex items-center gap-2 px-5 min-h-[42px] rounded-xl bg-[#079B87] hover:bg-[#068271] text-white text-xs font-semibold disabled:opacity-50 transition-colors"
              >
                {sending ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                <span>
                  {sending
                    ? t('whatsappBiz.actions.sendingBtn')
                    : result?.sent
                      ? t('whatsappBiz.actions.resendBtn')
                      : t('whatsappBiz.actions.sendNowBtn')}
                </span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
