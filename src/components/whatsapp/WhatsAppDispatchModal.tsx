import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  CheckCheck,
  ExternalLink,
  FileText,
  Layers,
  Loader2,
  MessageCircle,
  RotateCcw,
  Send,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react';
import {
  buildWhatsAppDebtPaymentConfirmTextMessage,
  buildWhatsAppDebtReminderTextMessage,
  buildWhatsAppInventoryShareTextMessage,
  buildWhatsAppReceiptTextMessage,
  buildWhatsAppTrackingTextMessage,
} from '../../../shared/whatsappEngine';
import {
  buildSmsBusinessEventMessage,
  buildSmsDebtMessage,
  buildSmsInventoryMessage,
  buildSmsMarketplaceOrderMessage,
  buildSmsReceiptMessage,
  buildSmsTrackingMessage,
  buildWhatsAppBusinessEventMessage,
  buildWhatsAppMarketplaceOrderMessage,
  estimateSmsSegments,
} from '../../../shared/communicationEngine';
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
import {
  fetchBusinessCommSettingsApi,
  retryCommunicationLogApi,
  sendUnifiedCommunicationApi,
  type UnifiedChannelResult,
} from '../../services/communicationService';
import { FEATURE_FLAGS } from '../../config/featureFlags';
import type { CommunicationCategory, CommunicationDeliveryMode } from '../../types/domain';

export type WhatsAppDispatchModalConfig =
  | {
      mode: 'receipt';
      title?: string;
      initialPhone?: string;
      initialDialCode?: string;
      customerName: string;
      isCorrection?: boolean;
      isPaymentConfirmation?: boolean;
      payload: Omit<SendReceiptWhatsAppParams, 'customerPhone' | 'dialCode' | 'consentGranted'>;
    }
  | {
      mode: 'debt_reminder' | 'debt_payment_confirmation' | 'debt_created';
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
      isPromotional?: boolean;
      payload: Omit<
        SendInventoryWhatsAppParams,
        'customerPhone' | 'dialCode' | 'recipientName' | 'consentGranted' | 'note'
      >;
    }
  | {
      mode: 'marketplace_order';
      title?: string;
      initialPhone?: string;
      initialDialCode?: string;
      customerName?: string;
      payload: {
        businessId: string;
        businessName: string;
        orderId: string;
        orderNumber: string;
        productTitle: string;
        quantity: number;
        totalLabel: string;
        orderStatus:
          | 'new'
          | 'pending'
          | 'confirmed'
          | 'processing'
          | 'shipped'
          | 'completed'
          | 'cancelled'
          | 'rejected';
        language?: string;
      };
    }
  | {
      mode: 'tracking_link';
      title?: string;
      initialPhone?: string;
      initialDialCode?: string;
      customerName?: string;
      payload: {
        businessId: string;
        businessName: string;
        shipmentId: string;
        trackingCode: string;
        trackingUrl: string;
        routeLabel?: string;
        milestone?: string;
        locationLabel?: string;
        language?: string;
      };
    }
  | {
      mode: 'business_event';
      title?: string;
      initialPhone?: string;
      initialDialCode?: string;
      customerName?: string;
      isPromotional?: boolean;
      payload: {
        businessId: string;
        businessName: string;
        category: 'new_customer' | 'business_announcement' | 'promotional_update' | 'business_event';
        eventTitle?: string;
        message: string;
        relatedEntityId?: string;
        language?: string;
      };
    };

interface WhatsAppDispatchModalProps {
  open: boolean;
  config: WhatsAppDispatchModalConfig | null;
  onClose: () => void;
  onResult?: (result: WhatsAppDispatchResult, meta: { phone: string }) => void;
}

const DIAL_CODE_PRESETS = ['+255', '+254', '+256', '+250', '+257', '+243', '+27', '+234', '+233', '+1', '+44'];

const DELIVERY_MODES: Array<{
  id: CommunicationDeliveryMode;
  icon: typeof MessageCircle;
  labelKey: string;
  fallbackLabel: string;
}> = [
  { id: 'whatsapp_only', icon: MessageCircle, labelKey: 'communications.modes.whatsapp_only', fallbackLabel: 'WhatsApp Only' },
  { id: 'sms_only', icon: Smartphone, labelKey: 'communications.modes.sms_only', fallbackLabel: 'SMS Only' },
  { id: 'whatsapp_first_sms_fallback', icon: Layers, labelKey: 'communications.modes.whatsapp_first_sms_fallback', fallbackLabel: 'WhatsApp + SMS Fallback' },
  { id: 'both', icon: Send, labelKey: 'communications.modes.both', fallbackLabel: 'Both (WA + SMS)' },
];

export function WhatsAppDispatchModal({
  open,
  config,
  onClose,
  onResult,
}: WhatsAppDispatchModalProps) {
  const { t, i18n } = useTranslation();
  const smsEnabled = FEATURE_FLAGS.ENABLE_SMS_CHANNEL;
  const [phoneInput, setPhoneInput] = useState('');
  const [dialCode, setDialCode] = useState('+255');
  const [recipientName, setRecipientName] = useState('');
  const [customNote, setCustomNote] = useState('');
  const [customEventBody, setCustomEventBody] = useState('');
  const [attachPdf, setAttachPdf] = useState(true);
  const [consentGranted, setConsentGranted] = useState(true);
  const [isPromotional, setIsPromotional] = useState(false);
  const [deliveryMode, setDeliveryMode] = useState<CommunicationDeliveryMode>(
    smsEnabled ? 'whatsapp_first_sms_fallback' : 'whatsapp_only',
  );
  const [previewTab, setPreviewTab] = useState<'whatsapp' | 'sms'>('whatsapp');
  const [sending, setSending] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [result, setResult] = useState<WhatsAppDispatchResult | null>(null);
  const [channelResults, setChannelResults] = useState<UnifiedChannelResult[]>([]);

  useEffect(() => {
    if (!open || !config) return;
    setPhoneInput(config.initialPhone || '');
    setDialCode(config.initialDialCode || '+255');
    setRecipientName(config.customerName || '');
    setCustomNote('');
    setCustomEventBody(config.mode === 'business_event' ? config.payload.message || '' : '');
    setAttachPdf(config.mode === 'receipt' ? config.payload.attachPdf !== false : false);
    setConsentGranted(
      config.mode === 'debt_reminder' ||
        config.mode === 'debt_payment_confirmation' ||
        config.mode === 'debt_created'
        ? config.initialConsent !== false
        : true,
    );
    setIsPromotional(
      Boolean(
        (config.mode === 'inventory_share' && config.isPromotional) ||
          (config.mode === 'business_event' &&
            (config.isPromotional || config.payload.category === 'promotional_update')),
      ),
    );
    setSending(false);
    setRetrying(false);
    setResult(null);
    setChannelResults([]);
    setPreviewTab('whatsapp');
    setDeliveryMode(smsEnabled ? 'whatsapp_first_sms_fallback' : 'whatsapp_only');

    if (smsEnabled && config.payload.businessId) {
      void fetchBusinessCommSettingsApi(config.payload.businessId).then((res) => {
        if (res.ok && res.settings?.defaultDeliveryMode) {
          setDeliveryMode(res.settings.defaultDeliveryMode);
        }
      });
    }
  }, [open, config, smsEnabled]);

  useEffect(() => {
    if (!smsEnabled) {
      setPreviewTab('whatsapp');
      return;
    }
    if (deliveryMode === 'sms_only') setPreviewTab('sms');
    else if (deliveryMode === 'whatsapp_only') setPreviewTab('whatsapp');
  }, [deliveryMode, smsEnabled]);

  const activeDeliveryMode: CommunicationDeliveryMode = smsEnabled ? deliveryMode : 'whatsapp_only';

  const lang = useMemo(() => {
    if (!config) return i18n.language || 'en';
    return String(config.payload.language || i18n.language || 'en');
  }, [config, i18n.language]);

  const whatsappPreviewText = useMemo(() => {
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
    if (config.mode === 'debt_reminder' || config.mode === 'debt_created') {
      const p = config.payload;
      return buildWhatsAppDebtReminderTextMessage({
        businessName: p.businessName,
        debtorName: recipientName || p.debtorName,
        remainingBalanceLabel: p.remainingBalanceLabel,
        dueDate: p.dueDate || '',
        isOverdue: config.mode === 'debt_created' ? false : p.isOverdue,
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
    if (config.mode === 'marketplace_order') {
      const p = config.payload;
      return buildWhatsAppMarketplaceOrderMessage({
        businessName: p.businessName,
        orderNumber: p.orderNumber,
        productTitle: p.productTitle,
        quantity: p.quantity,
        totalLabel: p.totalLabel,
        orderStatus: p.orderStatus,
        buyerName: recipientName || undefined,
        note: customNote.trim() || undefined,
        language: lang,
      });
    }
    if (config.mode === 'tracking_link') {
      const p = config.payload;
      return buildWhatsAppTrackingTextMessage({
        trackingCode: p.trackingCode,
        trackingUrl: p.trackingUrl,
        routeLabel: p.routeLabel,
        businessName: p.businessName,
        recipientName: recipientName || undefined,
        language: lang === 'sw' ? 'sw' : lang === 'fr' ? 'fr' : 'en',
      });
    }
    if (config.mode === 'business_event') {
      const p = config.payload;
      return buildWhatsAppBusinessEventMessage({
        businessName: p.businessName,
        category: isPromotional ? 'promotional_update' : p.category,
        recipientName: recipientName || undefined,
        title: p.eventTitle,
        message: customEventBody || p.message,
        language: lang,
      });
    }
    return '';
  }, [config, recipientName, phoneInput, customNote, customEventBody, isPromotional, lang]);

  // Preserved for future SMS reactivation
  const smsPreviewText = useMemo(() => {
    if (!smsEnabled || !config) return '';
    if (config.mode === 'receipt') {
      const p = config.payload;
      const itemsSummary = p.items
        .slice(0, 3)
        .map((i) => `${i.productName} x${i.quantity}`)
        .join(', ');
      return buildSmsReceiptMessage({
        businessName: p.businessName,
        receiptNumber: p.receiptNumber,
        customerName: recipientName || p.customerName,
        totalLabel: p.totalLabel,
        amountPaidLabel: p.amountPaidLabel,
        balanceDueLabel: p.balanceDueLabel,
        paymentStatus: p.paymentStatus,
        itemsSummary,
        saleDate: p.saleDate,
        isCorrection: config.isCorrection,
        isPaymentConfirmation: config.isPaymentConfirmation,
        language: lang,
      });
    }
    if (config.mode === 'debt_reminder' || config.mode === 'debt_created' || config.mode === 'debt_payment_confirmation') {
      const p = config.payload;
      return buildSmsDebtMessage({
        businessName: p.businessName,
        debtorName: recipientName || p.debtorName,
        kind:
          config.mode === 'debt_created'
            ? 'created'
            : config.mode === 'debt_payment_confirmation'
              ? 'payment_confirmation'
              : 'reminder',
        remainingBalanceLabel: p.remainingBalanceLabel,
        amountPaidLabel: p.amountPaidLabel,
        dueDate: p.dueDate,
        isOverdue: p.isOverdue,
        isSettled: p.isSettled,
        invoiceNumber: p.invoiceNumber,
        customNote: customNote.trim() || undefined,
        language: lang,
      });
    }
    if (config.mode === 'inventory_share') {
      const p = config.payload;
      return buildSmsInventoryMessage({
        businessName: p.businessName,
        title: p.title,
        items: p.items,
        note: customNote.trim() || undefined,
        isPromotional,
        language: lang,
      });
    }
    if (config.mode === 'marketplace_order') {
      const p = config.payload;
      return buildSmsMarketplaceOrderMessage({
        businessName: p.businessName,
        orderNumber: p.orderNumber,
        productTitle: p.productTitle,
        quantity: p.quantity,
        totalLabel: p.totalLabel,
        orderStatus: p.orderStatus,
        buyerName: recipientName || undefined,
        note: customNote.trim() || undefined,
        language: lang,
      });
    }
    if (config.mode === 'tracking_link') {
      const p = config.payload;
      return buildSmsTrackingMessage({
        businessName: p.businessName,
        trackingCode: p.trackingCode,
        trackingUrl: p.trackingUrl,
        milestone: p.milestone,
        locationLabel: p.locationLabel,
        routeLabel: p.routeLabel,
        language: lang,
      });
    }
    if (config.mode === 'business_event') {
      const p = config.payload;
      return buildSmsBusinessEventMessage({
        businessName: p.businessName,
        category: isPromotional ? 'promotional_update' : p.category,
        recipientName: recipientName || undefined,
        title: p.eventTitle,
        message: customEventBody || p.message,
        language: lang,
      });
    }
    return '';
  }, [smsEnabled, config, recipientName, customNote, customEventBody, isPromotional, lang]);

  const smsEstimate = useMemo(() => estimateSmsSegments(smsPreviewText), [smsPreviewText]);

  if (!open || !config) return null;

  const cleanPhone = phoneInput.trim();
  const isBlockedByTrackingOnly =
    !FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING && config.mode !== 'tracking_link';
  if (isBlockedByTrackingOnly) return null;
  const canSubmit = Boolean(cleanPhone.length >= 5 && consentGranted && !sending && !retrying);

  const resolveUnifiedCategory = (): CommunicationCategory => {
    if (config.mode === 'receipt') {
      if (config.isCorrection) return 'receipt_correction';
      if (config.isPaymentConfirmation) return 'payment_confirmation';
      return 'sale_receipt';
    }
    if (config.mode === 'debt_created') return 'debt_created';
    if (config.mode === 'debt_reminder') return 'debt_reminder';
    if (config.mode === 'debt_payment_confirmation') return 'debt_payment_confirmation';
    if (config.mode === 'inventory_share') return isPromotional ? 'promotional_update' : 'inventory_share';
    if (config.mode === 'marketplace_order') {
      return config.payload.orderStatus === 'new' ? 'marketplace_order_new' : 'marketplace_order_status';
    }
    if (config.mode === 'tracking_link') {
      return config.payload.milestone ? 'tracking_milestone' : 'tracking_link';
    }
    if (config.mode === 'business_event') {
      return isPromotional ? 'promotional_update' : config.payload.category;
    }
    return 'business_event';
  };

  const resolveRelatedEntity = (): { type?: string; id?: string } => {
    if (config.mode === 'receipt') return { type: 'sale', id: config.payload.saleId };
    if (config.mode === 'debt_created' || config.mode === 'debt_reminder' || config.mode === 'debt_payment_confirmation') {
      return { type: 'debt', id: config.payload.debtId };
    }
    if (config.mode === 'inventory_share') return { type: 'inventory', id: config.payload.relatedEntityId };
    if (config.mode === 'marketplace_order') return { type: 'marketplace_order', id: config.payload.orderId };
    if (config.mode === 'tracking_link') return { type: 'shipment', id: config.payload.shipmentId };
    if (config.mode === 'business_event') return { type: 'customer', id: config.payload.relatedEntityId };
    return {};
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setSending(true);
    setResult(null);
    setChannelResults([]);
    const idempotencyKey = `ui_${config.mode}_${activeDeliveryMode}_${Date.now()}`;
    try {
      // Dedicated WhatsApp Cloud API endpoints (branded A4 PDF receipts, debts, inventory)
      const canUseLegacyWaEndpoint =
        activeDeliveryMode === 'whatsapp_only' &&
        (config.mode === 'receipt' ||
          config.mode === 'debt_reminder' ||
          config.mode === 'debt_payment_confirmation' ||
          config.mode === 'inventory_share');

      if (canUseLegacyWaEndpoint) {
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
        return;
      }

      // Unified orchestrator (strictly WhatsApp-only while SMS flag is disabled)
      const entity = resolveRelatedEntity();
      const unified = await sendUnifiedCommunicationApi({
        businessId: config.payload.businessId,
        businessName: config.payload.businessName,
        customerPhone: cleanPhone,
        dialCode: cleanPhone.startsWith('+') ? undefined : dialCode,
        recipientName: recipientName.trim() || undefined,
        category: resolveUnifiedCategory(),
        deliveryMode: activeDeliveryMode,
        whatsappText: whatsappPreviewText,
        ...(smsEnabled ? { smsText: smsPreviewText } : {}),
        relatedEntityType: entity.type,
        relatedEntityId: entity.id,
        consentGranted,
        isPromotional,
        language: lang,
        idempotencyKey,
      });

      setChannelResults(unified.results);
      const waRow = unified.results.find((r) => r.channel === 'whatsapp');
      const primaryOk = unified.results.find((r) => r.status === 'sent' || r.status === 'delivered' || r.status === 'queued');
      const firstErr = unified.results.find((r) => r.error);

      const compat: WhatsAppDispatchResult = {
        ok: unified.ok,
        sent: unified.sent,
        optedOut: unified.optedOut,
        unconfigured: unified.unconfigured,
        messageId: primaryOk?.logId || unified.results[0]?.logId,
        conversationId: waRow?.conversationId,
        status: (primaryOk?.status || 'failed') as WhatsAppDispatchResult['status'],
        error: unified.error || (unified.sent ? undefined : firstErr?.error),
      };
      setResult(compat);
      onResult?.(compat, { phone: cleanPhone });
    } finally {
      setSending(false);
    }
  };

  const handleRetryUnified = async (logId: string) => {
    if (retrying) return;
    setRetrying(true);
    try {
      const res = await retryCommunicationLogApi(logId);
      setChannelResults((prev) =>
        prev.map((row) =>
          row.logId === logId
            ? {
                ...row,
                status: (res.sent ? res.status || 'sent' : 'failed') as UnifiedChannelResult['status'],
                error: res.error,
              }
            : row,
        ),
      );
      if (res.sent) {
        setResult((prev) => (prev ? { ...prev, ok: true, sent: true, error: undefined } : prev));
      }
    } finally {
      setRetrying(false);
    }
  };

  const handleRetryLegacy = async () => {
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
      ? config.isCorrection
        ? t('communications.modal.correctedReceiptTitle', { defaultValue: 'Send Updated Receipt via WhatsApp' })
        : t('whatsappBiz.modal.receiptTitle')
      : config.mode === 'debt_created'
        ? t('communications.modal.debtCreatedTitle', { defaultValue: 'Send Credit Debt Notice via WhatsApp' })
        : config.mode === 'debt_payment_confirmation'
          ? t('whatsappBiz.modal.paymentConfirmTitle')
          : config.mode === 'debt_reminder'
            ? t('whatsappBiz.modal.debtReminderTitle')
            : config.mode === 'marketplace_order'
              ? t('communications.modal.orderUpdateTitle', { defaultValue: 'Notify Customer via WhatsApp' })
              : config.mode === 'tracking_link'
                ? t('communications.modal.trackingTitle', { defaultValue: 'Send Tracking Link via WhatsApp' })
                : config.mode === 'business_event'
                  ? t('communications.modal.eventTitle', { defaultValue: 'Send Customer WhatsApp Notice' })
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
              {smsEnabled && activeDeliveryMode === 'sms_only' ? (
                <Smartphone className="w-4 h-4" />
              ) : (
                <MessageCircle className="w-4 h-4" />
              )}
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-display font-bold truncate">
                {modalHeading}
              </h2>
              <p className="text-[11px] text-slate-300 truncate">
                {config.payload.businessName} ·{' '}
                {config.mode === 'tracking_link' ? 'NEXORA TRACK' : smsEnabled ? 'WhatsApp & SMS' : 'NEXORA'}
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
          {/* Delivery Channel Selector — hidden while SMS is temporarily disabled */}
          {smsEnabled && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {t('communications.deliveryModeLabel', { defaultValue: 'Delivery Channel' })}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {DELIVERY_MODES.map((m) => {
                  const Icon = m.icon;
                  const active = activeDeliveryMode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setDeliveryMode(m.id)}
                      className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-semibold transition-colors text-start ${
                        active
                          ? 'bg-[#079B87] border-[#079B87] text-white'
                          : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{t(m.labelKey, { defaultValue: m.fallbackLabel })}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Recipient Name */}
          {(config.mode === 'inventory_share' ||
            config.mode === 'business_event' ||
            config.mode === 'tracking_link' ||
            config.mode === 'marketplace_order') && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {t('whatsappBiz.modal.recipientNameLabel')} ({t('common.optional')})
              </label>
              <input
                type="text"
                value={recipientName}
                onChange={(e) => setRecipientName(e.target.value)}
                placeholder={t('whatsappBiz.modal.recipientNamePlaceholder')}
                className="w-full min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"
              />
            </div>
          )}

          {/* Customer WhatsApp Number */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {smsEnabled
                ? t('communications.phoneLabel', { defaultValue: 'Customer Phone Number (WhatsApp / SMS)' })
                : t('whatsappBiz.modal.phoneLabel')}{' '}
              <span className="text-rose-500">*</span>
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
          {config.mode === 'receipt' && activeDeliveryMode === 'whatsapp_only' && (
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

          {/* Custom Event Message */}
          {config.mode === 'business_event' && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {t('communications.messageBodyLabel', { defaultValue: 'Notification Message' })}
              </label>
              <textarea
                rows={3}
                maxLength={500}
                value={customEventBody}
                onChange={(e) => setCustomEventBody(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"
              />
            </div>
          )}

          {/* Optional Custom Note */}
          {(config.mode === 'debt_reminder' ||
            config.mode === 'debt_created' ||
            config.mode === 'inventory_share' ||
            config.mode === 'marketplace_order') && (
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

          {/* Promotional Message Flag */}
          {(config.mode === 'inventory_share' || config.mode === 'business_event') && (
            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={isPromotional}
                onChange={(e) => setIsPromotional(e.target.checked)}
                className="w-4 h-4 accent-[#079B87]"
              />
              <span>
                {t('communications.isPromotionalLabel', {
                  defaultValue: 'This is a promotional update (respects customer marketing opt-out & adds STOP footer)',
                })}
              </span>
            </label>
          )}

          {/* Formatted WhatsApp Preview (SMS tab shown only when SMS flag is enabled) */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              {smsEnabled ? (
                <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => setPreviewTab('whatsapp')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                      previewTab === 'whatsapp'
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    WhatsApp
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewTab('sms')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                      previewTab === 'sms'
                        ? 'bg-[#101B35] text-white'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    SMS
                  </button>
                </div>
              ) : (
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {t('whatsappBiz.modal.previewLabel')}
                </div>
              )}
              {smsEnabled && previewTab === 'sms' && (
                <span className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
                  {smsEstimate.charCount} chars · {smsEstimate.segments} SMS ({smsEstimate.encoding.toUpperCase()})
                </span>
              )}
            </div>
            <div
              className={`p-3.5 rounded-xl border text-xs whitespace-pre-wrap leading-relaxed max-h-48 overflow-y-auto ${
                !smsEnabled || previewTab === 'whatsapp'
                  ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 text-slate-800 dark:text-slate-200 font-sans'
                  : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-800 dark:text-slate-200 font-mono'
              }`}
            >
              {!smsEnabled || previewTab === 'whatsapp' ? whatsappPreviewText : smsPreviewText}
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
              {smsEnabled
                ? t('communications.consentLabel', {
                    defaultValue: 'Customer consented to receive business notifications via WhatsApp / SMS.',
                  })
                : t('whatsappBiz.modal.consentLabel')}
            </span>
          </label>

          {/* Unified Channel Result Breakdown */}
          {channelResults.length > 0 && (
            <div className="space-y-2" role="status">
              {channelResults.map((row) => {
                const okRow =
                  row.status === 'sent' ||
                  row.status === 'delivered' ||
                  row.status === 'read' ||
                  row.status === 'queued';
                return (
                  <div
                    key={row.logId}
                    className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                      okRow
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                        : row.status === 'opted_out_blocked'
                          ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                          : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900 text-rose-800 dark:text-rose-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold inline-flex items-center gap-1.5">
                        {okRow ? (
                          <CheckCheck className="w-3.5 h-3.5" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5" />
                        )}
                        {row.channel.toUpperCase()} · {row.status.toUpperCase()}
                        {row.fallbackUsed ? ' (Fallback)' : ''}
                      </span>
                      <span className="text-[10px] font-mono-tabular opacity-80">
                        {row.provider}
                      </span>
                    </div>
                    {row.error && FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING && (
                      <p className="opacity-90 break-words">{row.error}</p>
                    )}
                    {!okRow && !FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING && (
                      <p className="opacity-90">
                        {t('trackPublic.waQueuedNotice', {
                          defaultValue: 'Could not send automatically right now. You can share the tracking link directly.',
                        })}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                      {!okRow && row.status !== 'opted_out_blocked' && row.errorCode !== 'WHATSAPP_NOT_CONFIGURED' && (
                        <button
                          type="button"
                          disabled={retrying}
                          onClick={() => void handleRetryUnified(row.logId)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-semibold"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>{t('whatsappBiz.actions.retryBtn')}</span>
                        </button>
                      )}
                      {FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING && row.conversationId && (
                        <Link
                          to={`/messages?tab=whatsapp&wa=${encodeURIComponent(row.conversationId)}`}
                          onClick={onClose}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/80 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[#101B35] dark:text-slate-100 text-[11px] font-semibold"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>{t('whatsappBiz.actions.openInConnect')}</span>
                        </Link>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Direct WhatsApp Result Banner */}
          {result && channelResults.length === 0 && (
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
                          ? t('trackPublic.waQueuedNotice', { defaultValue: 'Use the share link below to send tracking details via WhatsApp.' })
                          : t('trackPublic.waQueuedNotice', { defaultValue: 'Could not send automatically right now. You can share the tracking link directly.' })}
                  </div>
                  {result.error && !result.unconfigured && FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING && (
                    <p className="opacity-90 break-words">{result.error}</p>
                  )}
                  {result.templateName && result.sent && (
                    <p className="text-[11px] opacity-80 font-mono-tabular">
                      {result.withinServiceWindow ? '24h Session' : result.templateName}
                      {result.status ? ` · ${result.status.toUpperCase()}` : ''}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {!result.sent && result.messageId && !result.optedOut && !result.unconfigured && (
                  <button
                    type="button"
                    disabled={retrying}
                    onClick={() => void handleRetryLegacy()}
                    className="inline-flex items-center gap-1.5 px-3 min-h-[34px] rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-semibold disabled:opacity-50"
                  >
                    {retrying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
                    <span>{t('whatsappBiz.actions.retryBtn')}</span>
                  </button>
                )}
                {FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING && result.conversationId && (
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
              <span>{config.mode === 'tracking_link' ? 'NEXORA TRACK' : smsEnabled ? 'Unified WA & SMS' : 'NEXORA'}</span>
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
                {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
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

export { WhatsAppDispatchModal as CommunicationDispatchModal };
