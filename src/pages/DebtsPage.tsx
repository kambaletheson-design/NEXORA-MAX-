import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { FEATURE_FLAGS } from '../config/featureFlags';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  Edit3,
  ExternalLink,
  History,
  Loader2,
  MessageCircle,
  Plus,
  Search,
  Send,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { MutationFeedbackBanner, useMutationStatus } from '../components/offline/MutationFeedbackBanner';
import {
  WhatsAppDispatchModal,
  type WhatsAppDispatchModalConfig,
} from '../components/whatsapp/WhatsAppDispatchModal';
import { CurrencyInput } from '../components/ui/CurrencyInput';
import { TableSkeleton } from '../components/ui/LoadingSkeleton';
import {
  ModuleHeader,
  ModuleStatCard,
  StatusBadge,
  type SemanticBadgeTone,
} from '../components/ui/ModuleChrome';
import { downloadCsv, generateEntityId, roundCurrency } from '../lib/format';
import { getFriendlyErrorMessage } from '../lib/friendlyError';
import {
  classifyDebtStatus,
  diffDaysBetweenYmd,
  isValidIsoDateYmd,
} from '../../shared/debtEngine';
import {
  MAX_FINANCIAL_AMOUNT,
  numberToEditableFormatted,
  safeSubtractMoney,
} from '../../shared/inventoryHelpers';
import {
  createDebtAtomic,
  deleteDebt,
  recordDebtEntryPaymentAtomic,
  updateDebtDetails,
  updateDebtWhatsAppStatus,
} from '../services/firestoreService';
import { sendDebtWhatsAppApi } from '../services/whatsappService';
import type {
  DebtPaymentMethod,
  DebtRecord,
  DebtStatus,
  DebtType,
} from '../types/domain';

const DEBTS_PAGE_SIZE = 20;

const DEBT_STATUS_TONE: Record<DebtStatus, SemanticBadgeTone> = {
  paid: 'success',
  overdue: 'danger',
  due_soon: 'warning',
  partial: 'indigo',
  new: 'info',
  pending: 'neutral',
};

export function DebtsPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const {
    user,
    activeBusiness,
    debts,
    debtPayments,
    debtMetrics,
    debtReminders,
    customers,
    workspaceDataLoading,
    pendingRecordIds,
    fmtMoney,
    fmtNum,
    fmtDate,
    fmtDateTime,
    todayBizDate,
  } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const mutation = useMutationStatus();

  const [typeFilter, setTypeFilter] = useState<'all' | DebtType>(() => {
    const p = searchParams.get('type');
    return p === 'customer' || p === 'business' ? p : 'all';
  });
  const [statusFilter, setStatusFilter] = useState<'all' | DebtStatus>('all');
  const [dueWindowFilter, setDueWindowFilter] = useState<'all' | 'overdue' | 'due_today' | 'within_7d'>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [highlightedDebtId, setHighlightedDebtId] = useState<string | null>(
    () => searchParams.get('highlight'),
  );

  // Register Debt Modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [newDebtType, setNewDebtType] = useState<DebtType>('customer');
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newAmount, setNewAmount] = useState<number | ''>('');
  const [newDebtDate, setNewDebtDate] = useState(todayBizDate);
  const [newDueDate, setNewDueDate] = useState(todayBizDate);
  const [newNotes, setNewNotes] = useState('');
  const [newWaOptIn, setNewWaOptIn] = useState(true);
  const [newAutoReminder, setNewAutoReminder] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const createTxIdRef = useRef<string>('');

  // Edit Debt Modal state
  const [editDebt, setEditDebt] = useState<DebtRecord | null>(null);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editDueDate, setEditDueDate] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editWaOptIn, setEditWaOptIn] = useState(true);
  const [editAutoReminder, setEditAutoReminder] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Record Payment Modal state
  const [payDebt, setPayDebt] = useState<DebtRecord | null>(null);
  const [payAmount, setPayAmount] = useState<number | ''>('');
  const [payMethod, setPayMethod] = useState<DebtPaymentMethod>('cash');
  const [payDate, setPayDate] = useState(todayBizDate);
  const [payNotes, setPayNotes] = useState('');
  const [payError, setPayError] = useState<string | null>(null);
  const payTxIdRef = useRef<string>('');

  // WhatsApp Reminder / Confirmation Modal & Batch state
  const [waModalConfig, setWaModalConfig] = useState<WhatsAppDispatchModalConfig | null>(null);
  const [waTargetDebt, setWaTargetDebt] = useState<{
    debtId: string;
    kind: 'reminder' | 'payment_confirmation';
  } | null>(null);
  const [batchSending, setBatchSending] = useState(false);
  const [batchSummary, setBatchSummary] = useState<{
    sent: number;
    failed: number;
    skipped: number;
    error?: string;
  } | null>(null);

  // Payment History Modal state
  const [historyDebt, setHistoryDebt] = useState<DebtRecord | null>(null);

  // Delete Confirmation Modal state
  const [deleteTarget, setDeleteTarget] = useState<DebtRecord | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const rowRefs = useRef<Map<string, HTMLTableRowElement>>(new Map());

  useEffect(() => {
    const paramType = searchParams.get('type');
    if (paramType === 'customer' || paramType === 'business') {
      setTypeFilter(paramType);
    }
    const highlightParam = searchParams.get('highlight');
    if (highlightParam) {
      setHighlightedDebtId(highlightParam);
      setTypeFilter('all');
      setStatusFilter('all');
      setDueWindowFilter('all');
      setSearch('');
      setPage(1);
    }
    if (searchParams.get('new') === '1' && activeBusiness && user) {
      createTxIdRef.current = generateEntityId('txdebt');
      setNewDebtType(paramType === 'business' ? 'business' : 'customer');
      setNewName('');
      setNewPhone('');
      setNewAmount('');
      setNewDebtDate(todayBizDate);
      setNewDueDate(todayBizDate);
      setNewNotes('');
      setNewWaOptIn(true);
      setNewAutoReminder(false);
      setCreateError(null);
      setCreateOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete('new');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams, activeBusiness, user, todayBizDate]);

  useEffect(() => {
    setPage(1);
  }, [typeFilter, statusFilter, dueWindowFilter, search]);

  useEffect(() => {
    if (!highlightedDebtId) return;
    const rowEl = rowRefs.current.get(highlightedDebtId);
    if (rowEl) {
      rowEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [highlightedDebtId, debts]);

  const enrichedDebts = useMemo(() => {
    return debts.map((d) => {
      const remaining = Math.max(0, safeSubtractMoney(d.originalAmount, d.amountPaid));
      const dynamicStatus = classifyDebtStatus({
        originalAmount: d.originalAmount,
        amountPaid: d.amountPaid,
        remainingBalance: remaining,
        debtDate: d.debtDate,
        dueDate: d.dueDate,
        todayIso: todayBizDate,
      });
      const daysRemaining = isValidIsoDateYmd(d.dueDate)
        ? diffDaysBetweenYmd(todayBizDate, d.dueDate)
        : null;
      return {
        ...d,
        remainingBalance: remaining,
        dynamicStatus,
        daysRemaining,
      };
    });
  }, [debts, todayBizDate]);

  const filteredDebts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enrichedDebts.filter((d) => {
      if (typeFilter !== 'all' && d.debtType !== typeFilter) return false;
      if (statusFilter !== 'all' && d.dynamicStatus !== statusFilter) return false;
      if (dueWindowFilter !== 'all') {
        if (d.dynamicStatus === 'paid' || d.remainingBalance <= 0) return false;
        if (dueWindowFilter === 'overdue' && (d.daysRemaining === null || d.daysRemaining >= 0)) {
          return false;
        }
        if (dueWindowFilter === 'due_today' && d.daysRemaining !== 0) {
          return false;
        }
        if (
          dueWindowFilter === 'within_7d' &&
          (d.daysRemaining === null || d.daysRemaining < 0 || d.daysRemaining > 7)
        ) {
          return false;
        }
      }
      if (!q) return true;
      return (
        d.counterpartyName.toLowerCase().includes(q) ||
        (d.phone || '').toLowerCase().includes(q) ||
        (d.invoiceNumber || '').toLowerCase().includes(q) ||
        d.id.toLowerCase().includes(q)
      );
    });
  }, [enrichedDebts, typeFilter, statusFilter, dueWindowFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filteredDebts.length / DEBTS_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedDebts = useMemo(() => {
    const start = (safePage - 1) * DEBTS_PAGE_SIZE;
    return filteredDebts.slice(start, start + DEBTS_PAGE_SIZE);
  }, [filteredDebts, safePage]);

  const historyPayments = useMemo(() => {
    if (!historyDebt) return [];
    return debtPayments
      .filter((p) => p.debtId === historyDebt.id)
      .sort((a, b) => {
        const ta = typeof a.recordedAtIso === 'string' ? a.recordedAtIso : a.paymentDate;
        const tb = typeof b.recordedAtIso === 'string' ? b.recordedAtIso : b.paymentDate;
        return tb.localeCompare(ta);
      });
  }, [debtPayments, historyDebt]);

  if (!activeBusiness || !user) return null;

  const openCreateModal = () => {
    createTxIdRef.current = generateEntityId('txdebt');
    setNewDebtType(typeFilter === 'business' ? 'business' : 'customer');
    setNewName('');
    setNewPhone('');
    setNewAmount('');
    setNewDebtDate(todayBizDate);
    setNewDueDate(todayBizDate);
    setNewNotes('');
    setNewWaOptIn(true);
    setNewAutoReminder(false);
    setCreateError(null);
    setCreateOpen(true);
  };

  const openPayModal = (debt: DebtRecord) => {
    payTxIdRef.current = generateEntityId('txdebtpay');
    const rem = Math.max(0, safeSubtractMoney(debt.originalAmount, debt.amountPaid));
    setPayDebt({ ...debt, remainingBalance: rem });
    setPayAmount(rem);
    setPayMethod('cash');
    setPayDate(todayBizDate);
    setPayNotes('');
    setPayError(null);
  };

  const openEditModal = (debt: DebtRecord) => {
    setEditDebt(debt);
    setEditName(debt.counterpartyName);
    setEditPhone(debt.phone || '');
    setEditDueDate(debt.dueDate);
    setEditNotes(debt.notes || '');
    setEditWaOptIn(debt.whatsappReminderOptIn !== false);
    setEditAutoReminder(Boolean(debt.autoReminderEnabled));
    setEditError(null);
  };

  const countryLower = String(activeBusiness.country || '').trim().toLowerCase();
  const defaultDialCode =
    countryLower.includes('kenya') || countryLower === 'ke'
      ? '+254'
      : countryLower.includes('uganda') || countryLower === 'ug'
        ? '+256'
        : countryLower.includes('rwanda') || countryLower === 'rw'
          ? '+250'
          : '+255';

  const openDebtWhatsAppReminder = (debt: DebtRecord) => {
    const remaining = Math.max(0, safeSubtractMoney(debt.originalAmount, debt.amountPaid));
    const daysRem = isValidIsoDateYmd(debt.dueDate)
      ? diffDaysBetweenYmd(todayBizDate, debt.dueDate)
      : null;
    const isOverdue = daysRem !== null && daysRem < 0;
    const cur = debt.currency || activeBusiness.currency;

    setWaTargetDebt({ debtId: debt.id, kind: 'reminder' });
    setWaModalConfig({
      mode: 'debt_reminder',
      initialPhone: debt.phone || '',
      initialDialCode: defaultDialCode,
      customerName: debt.counterpartyName,
      initialConsent: debt.whatsappReminderOptIn !== false,
      payload: {
        businessId: activeBusiness.id,
        debtId: debt.id,
        kind: 'reminder',
        businessName: activeBusiness.name,
        debtorName: debt.counterpartyName,
        remainingBalanceLabel: fmtMoney(remaining, cur),
        dueDate: fmtDate(debt.dueDate),
        isOverdue,
        daysDelta: daysRem !== null ? Math.abs(daysRem) : undefined,
        invoiceNumber: debt.invoiceNumber,
        language: i18n.language || 'en',
      },
    });
  };

  const handleSendDueWhatsAppReminders = async () => {
    if (batchSending || debtReminders.length === 0) return;
    setBatchSending(true);
    setBatchSummary(null);
    let sent = 0;
    let failed = 0;
    let skipped = 0;
    let fatalError: string | undefined;

    try {
      for (const rem of debtReminders) {
        if (rem.debtType !== 'customer') {
          skipped += 1;
          continue;
        }
        const targetDebt = debts.find((d) => d.id === rem.debtId);
        if (!targetDebt || !targetDebt.phone || targetDebt.whatsappReminderOptIn === false) {
          skipped += 1;
          continue;
        }
        if ((targetDebt.lastWhatsappReminderAtIso || '').startsWith(todayBizDate)) {
          skipped += 1;
          continue;
        }
        const cur = targetDebt.currency || activeBusiness.currency;
        const res = await sendDebtWhatsAppApi({
          businessId: activeBusiness.id,
          debtId: targetDebt.id,
          kind: 'reminder',
          businessName: activeBusiness.name,
          debtorName: targetDebt.counterpartyName,
          customerPhone: targetDebt.phone,
          dialCode: targetDebt.phone.startsWith('+') ? undefined : defaultDialCode,
          remainingBalanceLabel: fmtMoney(rem.remainingBalance, cur),
          dueDate: fmtDate(targetDebt.dueDate),
          isOverdue: rem.urgency === 'overdue',
          daysDelta: Math.abs(rem.daysRemaining),
          invoiceNumber: targetDebt.invoiceNumber,
          consentGranted: true,
          language: i18n.language || 'en',
          idempotencyKey: `batch_${targetDebt.id}_${todayBizDate}`,
        });

        if (res.unconfigured) {
          fatalError = res.error;
          failed += 1;
          break;
        }
        if (res.sent) {
          sent += 1;
          const mappedStatus =
            res.status === 'delivered' || res.status === 'read' || res.status === 'failed'
              ? res.status
              : 'sent';
          void updateDebtWhatsAppStatus({
            debtId: targetDebt.id,
            status: mappedStatus,
            kind: 'reminder',
            sentAtIso: new Date().toISOString(),
          });
        } else {
          failed += 1;
          void updateDebtWhatsAppStatus({
            debtId: targetDebt.id,
            status: 'failed',
            kind: 'reminder',
          });
        }
      }
      setBatchSummary({ sent, failed, skipped, error: fatalError });
    } finally {
      setBatchSending(false);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setCreateError(null);

    const trimmedName = newName.trim();
    if (!trimmedName) {
      setCreateError(t('debts.validation.nameRequired'));
      return;
    }
    const amt = newAmount === '' ? NaN : roundCurrency(Number(newAmount));
    if (!Number.isFinite(amt) || amt <= 0) {
      setCreateError(t('debts.validation.amountInvalid'));
      return;
    }
    if (!isValidIsoDateYmd(newDebtDate) || !isValidIsoDateYmd(newDueDate)) {
      setCreateError(t('debts.validation.datesRequired'));
      return;
    }
    if (newDueDate < newDebtDate) {
      setCreateError(t('debts.validation.dueBeforeDebt'));
      return;
    }

    const txId = createTxIdRef.current || generateEntityId('txdebt');
    createTxIdRef.current = txId;
    setBusy(true);
    mutation.setSaving();
    try {
      const res = await createDebtAtomic({
        businessId: activeBusiness.id,
        ownerId: activeBusiness.ownerId,
        actorUid: user.uid,
        debtType: newDebtType,
        counterpartyName: trimmedName,
        phone: newPhone.trim() || undefined,
        originalAmount: amt,
        currency: activeBusiness.currency,
        debtDate: newDebtDate,
        dueDate: newDueDate,
        notes: newNotes.trim() || undefined,
        whatsappReminderOptIn: newWaOptIn,
        autoReminderEnabled: newAutoReminder,
        clientTxId: txId,
      });
      mutation.applyOutcome(
        res.mode,
        {
          saved: t('debts.feedback.createdSaved', {
            name: trimmedName,
            amount: fmtMoney(amt),
          }),
          pending: t('debts.feedback.createdQueued'),
        },
        res.entityId,
      );
      createTxIdRef.current = '';
      setCreateOpen(false);
      if (FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING && newDebtType === 'customer' && newPhone.trim() && newWaOptIn) {
        setWaModalConfig({
          mode: 'debt_created',
          customerName: trimmedName,
          initialPhone: newPhone.trim(),
          initialConsent: true,
          payload: {
            businessId: activeBusiness.id,
            debtId: res.entityId || txId,
            kind: 'reminder',
            businessName: activeBusiness.name,
            debtorName: trimmedName,
            remainingBalanceLabel: fmtMoney(amt),
            dueDate: newDueDate,
            isOverdue: false,
            language: i18n.language || 'en',
          },
        });
      }
    } catch (err) {
      const msg = getFriendlyErrorMessage(err, {
        allowCleanValidationMessage: true,
        language: i18n.language,
        operation: 'write',
      });
      setCreateError(msg);
      mutation.setFailed(msg);
    } finally {
      setBusy(false);
    }
  };

  const handlePaySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payDebt || busy) return;
    setPayError(null);

    const remaining = Math.max(0, safeSubtractMoney(payDebt.originalAmount, payDebt.amountPaid));
    const amt = payAmount === '' ? NaN : roundCurrency(Number(payAmount));
    if (!Number.isFinite(amt) || amt <= 0 || amt > remaining) {
      setPayError(t('debts.validation.paymentInvalid'));
      return;
    }
    const safeDate = isValidIsoDateYmd(payDate) ? payDate : todayBizDate;
    const txId = payTxIdRef.current || generateEntityId('txdebtpay');
    payTxIdRef.current = txId;
    setBusy(true);
    mutation.setSaving();
    try {
      const res = await recordDebtEntryPaymentAtomic({
        debt: payDebt,
        amountPaid: amt,
        paymentMethod: payMethod,
        paymentDate: safeDate,
        notes: payNotes.trim() || undefined,
        actorUid: user.uid,
        clientTxId: txId,
      });
      mutation.applyOutcome(
        res.mode,
        {
          saved: t('debts.feedback.paymentSaved', {
            name: payDebt.counterpartyName,
            amount: fmtMoney(amt, payDebt.currency || activeBusiness.currency),
          }),
          pending: t('debts.feedback.paymentQueued'),
        },
        payDebt.id,
      );
      payTxIdRef.current = '';
      const paidTarget = payDebt;
      const remainingAfter = Math.max(0, safeSubtractMoney(remaining, amt));
      const cur = paidTarget.currency || activeBusiness.currency;
      setPayDebt(null);

      if (FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING && (paidTarget.debtType === 'customer' || paidTarget.phone)) {
        setWaTargetDebt({ debtId: paidTarget.id, kind: 'payment_confirmation' });
        setWaModalConfig({
          mode: 'debt_payment_confirmation',
          title: t('whatsappBiz.modal.paymentConfirmTitle'),
          initialPhone: paidTarget.phone || '',
          initialDialCode: defaultDialCode,
          customerName: paidTarget.counterpartyName,
          initialConsent: paidTarget.whatsappReminderOptIn !== false,
          payload: {
            businessId: activeBusiness.id,
            debtId: paidTarget.id,
            kind: 'payment_confirmation',
            businessName: activeBusiness.name,
            debtorName: paidTarget.counterpartyName,
            amountPaidLabel: fmtMoney(amt, cur),
            remainingBalanceLabel: fmtMoney(remainingAfter, cur),
            isSettled: remainingAfter === 0,
            paymentDate: fmtDate(safeDate),
            paymentMethodLabel: t(`sales.methods.${payMethod}`),
            invoiceNumber: paidTarget.invoiceNumber,
            language: i18n.language || 'en',
          },
        });
      }
    } catch (err) {
      const msg = getFriendlyErrorMessage(err, {
        allowCleanValidationMessage: true,
        language: i18n.language,
        operation: 'write',
      });
      setPayError(msg);
      mutation.setFailed(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editDebt || busy) return;
    setEditError(null);

    const trimmedName = editName.trim();
    if (!trimmedName) {
      setEditError(t('debts.validation.nameRequired'));
      return;
    }
    if (!isValidIsoDateYmd(editDueDate)) {
      setEditError(t('debts.validation.datesRequired'));
      return;
    }
    if (editDueDate < editDebt.debtDate) {
      setEditError(t('debts.validation.dueBeforeDebt'));
      return;
    }

    setBusy(true);
    mutation.setSaving();
    try {
      await updateDebtDetails(
        editDebt,
        {
          counterpartyName: trimmedName,
          phone: editPhone.trim() || undefined,
          dueDate: editDueDate,
          notes: editNotes.trim() || undefined,
          whatsappReminderOptIn: editWaOptIn,
          autoReminderEnabled: editAutoReminder,
        },
        user.uid,
      );
      mutation.setSaved(t('debts.feedback.updatedSaved'), editDebt.id);
      setEditDebt(null);
    } catch (err) {
      const msg = getFriendlyErrorMessage(err, {
        allowCleanValidationMessage: true,
        language: i18n.language,
        operation: 'write',
      });
      setEditError(msg);
      mutation.setFailed(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || busy) return;
    setDeleteError(null);
    setBusy(true);
    mutation.setSaving();
    try {
      await deleteDebt(deleteTarget, user.uid);
      mutation.setSaved(t('debts.feedback.deletedSaved'), deleteTarget.id);
      setDeleteTarget(null);
    } catch (err) {
      const msg = getFriendlyErrorMessage(err, {
        allowCleanValidationMessage: true,
        language: i18n.language,
        operation: 'write',
      });
      setDeleteError(msg);
      mutation.setFailed(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleExportCsv = () => {
    downloadCsv(
      `${activeBusiness.name.replace(/\s+/g, '_')}_debts_${todayBizDate}.csv`,
      [
        t('debts.table.idCol'),
        t('debts.table.counterpartyCol'),
        t('debts.form.phoneLabel'),
        t('debts.table.typeCol'),
        t('debts.form.debtDateLabel'),
        t('debts.table.dueDateCol'),
        t('debts.table.originalCol'),
        t('debts.table.paidCol'),
        t('debts.table.remainingCol'),
        t('debts.table.statusCol'),
        t('debts.table.linkedInvoice'),
      ],
      filteredDebts.map((d) => [
        d.id,
        d.counterpartyName,
        d.phone || '',
        t(`debts.typeShort.${d.debtType}`),
        d.debtDate,
        d.dueDate,
        d.originalAmount,
        d.amountPaid,
        d.remainingBalance,
        t(`debts.statuses.${d.dynamicStatus}`),
        d.invoiceNumber || '',
      ]),
    );
  };

  const previewPaymentRemaining = payDebt
    ? Math.max(
        0,
        safeSubtractMoney(
          Math.max(0, safeSubtractMoney(payDebt.originalAmount, payDebt.amountPaid)),
          Number(payAmount) || 0,
        ),
      )
    : 0;

  return (
    <div className="space-y-6">
      <ModuleHeader
        module="debts"
        icon={Wallet}
        title={t('debts.title')}
        subtitle={t('debts.subtitle')}
        actions={
          <>
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap shrink-0 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t('common.exportCsv')}</span>
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-4 min-h-[40px] rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors shadow-xs"
            >
              <Plus className="w-4 h-4" />
              <span>{t('debts.registerBtn')}</span>
            </button>
          </>
        }
      />

      <MutationFeedbackBanner status={mutation.status} onDismiss={mutation.reset} />

      {/* 6 Required Debt Management KPI Cards */}
      <section aria-label={t('debts.title')}>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3.5">
          <ModuleStatCard
            module="debts"
            label={t('debts.kpis.totalCustomerDebts')}
            value={fmtMoney(debtMetrics.totalCustomerDebts)}
            isMoney
            icon={ArrowDownLeft}
            subtext={t('debts.kpis.openCount', { count: debtMetrics.openCustomerDebtsCount })}
            onClick={() => setTypeFilter('customer')}
          />
          <ModuleStatCard
            module="tracking"
            label={t('debts.kpis.totalBusinessDebts')}
            value={fmtMoney(debtMetrics.totalBusinessDebts)}
            isMoney
            icon={ArrowUpRight}
            subtext={t('debts.kpis.openCount', { count: debtMetrics.openBusinessDebtsCount })}
            onClick={() => setTypeFilter('business')}
          />
          <ModuleStatCard
            module="debts"
            label={t('debts.kpis.overdueDebts')}
            value={fmtMoney(debtMetrics.overdueAmount)}
            isMoney
            icon={AlertCircle}
            valueClassName={
              debtMetrics.overdueAmount > 0
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-[#101B35] dark:text-white'
            }
            subtext={t('debts.kpis.openCount', { count: debtMetrics.overdueCount })}
            onClick={() => {
              setStatusFilter('overdue');
              setDueWindowFilter('all');
            }}
          />
          <ModuleStatCard
            module="inventory"
            label={t('debts.kpis.dueSoonDebts')}
            value={fmtMoney(debtMetrics.dueSoonAmount)}
            isMoney
            icon={CalendarClock}
            valueClassName={
              debtMetrics.dueSoonAmount > 0
                ? 'text-amber-700 dark:text-amber-400'
                : 'text-[#101B35] dark:text-white'
            }
            subtext={t('debts.kpis.openCount', { count: debtMetrics.dueSoonCount })}
            onClick={() => {
              setStatusFilter('due_soon');
              setDueWindowFilter('all');
            }}
          />
          <ModuleStatCard
            module="sales"
            label={t('debts.kpis.paidDebts')}
            value={fmtMoney(debtMetrics.paidAmount)}
            isMoney
            icon={CheckCircle2}
            valueClassName="text-emerald-700 dark:text-emerald-400"
            subtext={t('debts.kpis.paidCount', { count: debtMetrics.paidCount })}
            onClick={() => {
              setStatusFilter('paid');
              setDueWindowFilter('all');
            }}
          />
          <ModuleStatCard
            module="dashboard"
            label={t('debts.kpis.paymentsToday')}
            value={fmtMoney(debtMetrics.paymentsReceivedTodayAmount)}
            isMoney
            icon={CreditCard}
            subtext={t('debts.kpis.todayPaymentsCount', {
              count: debtMetrics.paymentsReceivedTodayCount,
            })}
          />
        </div>
      </section>

      {/* Proactive AI Debt Reminders */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-800/40">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-orange-50 dark:bg-orange-950/60 border border-orange-200 dark:border-orange-800 text-orange-700 dark:text-orange-300 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                {t('debts.reminders.panelTitle')}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {t('debts.reminders.panelSubtitle')}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING && debtReminders.some((r) => r.debtType === 'customer') && (
              <button
                type="button"
                disabled={batchSending}
                onClick={() => void handleSendDueWhatsAppReminders()}
                className="inline-flex items-center gap-1.5 px-3 min-h-[34px] rounded-lg bg-[#079B87] hover:bg-[#068271] text-white text-xs font-semibold disabled:opacity-50 transition-colors"
              >
                {batchSending ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                <span>
                  {batchSending
                    ? t('whatsappBiz.actions.sendingBtn')
                    : t('whatsappBiz.debts.sendDueBatchBtn')}
                </span>
              </button>
            )}
            <span className="text-xs font-mono-tabular font-semibold text-slate-600 dark:text-slate-300">
              {fmtNum(debtReminders.length)}
            </span>
          </div>
        </div>

        {batchSummary && (
          <div className="px-4 sm:px-5 py-2.5 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-slate-700 dark:text-slate-200 font-medium">
              {batchSummary.error
                ? batchSummary.error
                : t('whatsappBiz.debts.batchResult', {
                    sent: batchSummary.sent,
                    failed: batchSummary.failed,
                    skipped: batchSummary.skipped,
                  })}
            </span>
            <button
              type="button"
              onClick={() => setBatchSummary(null)}
              className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              aria-label={t('common.close')}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {debtReminders.length === 0 ? (
          <div className="px-5 py-4 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>{t('debts.reminders.empty')}</span>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {debtReminders.map((rem) => {
              const targetDebt = debts.find((d) => d.id === rem.debtId);
              const badgeTone: SemanticBadgeTone =
                rem.urgency === 'overdue' || rem.urgency === 'due_today'
                  ? 'danger'
                  : 'warning';
              const badgeText =
                rem.urgency === 'overdue'
                  ? t('debts.reminders.overdueDays', { count: Math.abs(rem.daysRemaining) })
                  : rem.urgency === 'due_today'
                    ? t('debts.reminders.dueTodayTag')
                    : t('debts.reminders.dueInDays', { count: rem.daysRemaining });
              const RemIcon =
                rem.urgency === 'overdue' || rem.urgency === 'due_today'
                  ? AlertCircle
                  : Clock;

              return (
                <div
                  key={rem.id}
                  className="px-4 sm:px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <RemIcon
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        rem.severity === 'critical'
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    />
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge tone={badgeTone}>{badgeText}</StatusBadge>
                        <span className="text-xs font-semibold text-[#101B35] dark:text-slate-100">
                          {rem.message}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {t(`debts.typeShort.${rem.debtType}`)} · {rem.detailText}
                        {rem.phone ? ` · ${rem.phone}` : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0 self-end sm:self-center">
                    <span className="text-xs font-mono-tabular font-bold text-[#101B35] dark:text-slate-100 me-1">
                      {fmtMoney(rem.remainingBalance, rem.currency)}
                    </span>
                    {FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING && targetDebt && rem.debtType === 'customer' && (
                      <button
                        type="button"
                        onClick={() => openDebtWhatsAppReminder(targetDebt)}
                        className="inline-flex items-center gap-1 px-2.5 min-h-[34px] rounded-lg bg-[#079B87]/10 border border-[#079B87]/35 text-[#067264] dark:text-emerald-300 text-xs font-semibold whitespace-nowrap shrink-0 hover:bg-[#079B87]/20 transition-colors"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>{t('whatsappBiz.debts.remindWhatsAppBtn')}</span>
                      </button>
                    )}
                    {targetDebt && (
                      <button
                        type="button"
                        onClick={() => openPayModal(targetDebt)}
                        className="inline-flex items-center gap-1 px-3 min-h-[34px] rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors"
                      >
                        <CreditCard className="w-3.5 h-3.5" />
                        <span>{t('debts.recordPaymentBtn')}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Filter & Search Toolbar */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center p-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
            {(
              [
                { key: 'all', label: t('debts.types.all') },
                { key: 'customer', label: t('debts.types.customer') },
                { key: 'business', label: t('debts.types.business') },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setTypeFilter(tab.key)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 transition-colors ${
                  typeFilter === tab.key
                    ? 'bg-orange-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-[#101B35] dark:hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 flex-1 lg:max-w-2xl lg:justify-end">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('debts.filters.searchPlaceholder')}
              className="w-full ps-9 pe-3 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-orange-500"
            />
          </div>

          <select
            aria-label={t('debts.table.statusCol')}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | DebtStatus)}
            className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-orange-500"
          >
            <option value="all">{t('debts.filters.allStatuses')}</option>
            <option value="new">{t('debts.statuses.new')}</option>
            <option value="pending">{t('debts.statuses.pending')}</option>
            <option value="due_soon">{t('debts.statuses.due_soon')}</option>
            <option value="overdue">{t('debts.statuses.overdue')}</option>
            <option value="partial">{t('debts.statuses.partial')}</option>
            <option value="paid">{t('debts.statuses.paid')}</option>
          </select>

          <select
            aria-label={t('debts.filters.dueWindowLabel')}
            value={dueWindowFilter}
            onChange={(e) =>
              setDueWindowFilter(
                e.target.value as 'all' | 'overdue' | 'due_today' | 'within_7d',
              )
            }
            className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-orange-500"
          >
            <option value="all">{t('debts.filters.dueAll')}</option>
            <option value="overdue">{t('debts.filters.dueOverdue')}</option>
            <option value="due_today">{t('debts.filters.dueToday')}</option>
            <option value="within_7d">{t('debts.filters.dueWeek')}</option>
          </select>
        </div>
      </div>

      {/* Debts Ledger Table */}
      {workspaceDataLoading ? (
        <TableSkeleton rows={6} />
      ) : filteredDebts.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center space-y-3">
          <Wallet className="w-8 h-8 text-orange-400 dark:text-orange-500 mx-auto" />
          <div className="space-y-1">
            <h3 className="text-sm font-display font-semibold text-[#101B35] dark:text-slate-100">
              {t('debts.table.emptyTitle')}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              {t('debts.table.emptyBody')}
            </p>
          </div>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 px-4 min-h-[40px] rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>{t('debts.registerBtn')}</span>
          </button>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="text-start py-3 px-4 font-medium">{t('debts.table.idCol')}</th>
                  <th className="text-start py-3 px-4 font-medium">{t('debts.table.counterpartyCol')}</th>
                  <th className="text-start py-3 px-4 font-medium">{t('debts.table.typeCol')}</th>
                  <th className="text-end py-3 px-4 font-medium">{t('debts.table.originalCol')}</th>
                  <th className="text-end py-3 px-4 font-medium">{t('debts.table.paidCol')}</th>
                  <th className="text-end py-3 px-4 font-medium">{t('debts.table.remainingCol')}</th>
                  <th className="text-start py-3 px-4 font-medium">{t('debts.table.dueDateCol')}</th>
                  <th className="text-start py-3 px-4 font-medium">{t('debts.table.statusCol')}</th>
                  <th className="text-end py-3 px-4 font-medium">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {pagedDebts.map((d) => {
                  const isHighlighted = highlightedDebtId === d.id;
                  const cur = d.currency || activeBusiness.currency;
                  const payCount = debtPayments.filter((p) => p.debtId === d.id).length;

                  return (
                    <tr
                      key={d.id}
                      ref={(el) => {
                        if (el) rowRefs.current.set(d.id, el);
                        else rowRefs.current.delete(d.id);
                      }}
                      className={`transition-colors ${
                        isHighlighted
                          ? 'bg-orange-50/80 dark:bg-orange-950/30'
                          : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="py-3 px-4 font-mono-tabular text-xs">
                        <div className="font-semibold text-[#101B35] dark:text-slate-100">
                          {d.id.slice(0, 14)}
                        </div>
                        {d.invoiceNumber && (
                          <button
                            type="button"
                            onClick={() => navigate(`/sales?search=${encodeURIComponent(d.invoiceNumber!)}`)}
                            className="inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400 hover:underline mt-0.5"
                          >
                            <span>
                              {t('debts.table.linkedInvoice')}: {d.invoiceNumber}
                            </span>
                            <ExternalLink className="w-2.5 h-2.5" />
                          </button>
                        )}
                        {pendingRecordIds.has(d.id) && (
                          <div className="mt-1">
                            <StatusBadge tone="warning">{t('offline.pendingSyncBadge')}</StatusBadge>
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4">
                        <div className="font-semibold text-[#101B35] dark:text-slate-100">
                          {d.counterpartyName}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {fmtDate(d.debtDate)}
                          {d.phone ? ` · ${d.phone}` : ''}
                        </div>
                        {d.notes && (
                          <div className="text-[11px] text-slate-400 dark:text-slate-500 truncate max-w-[220px] mt-0.5">
                            {d.notes}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <StatusBadge tone={d.debtType === 'customer' ? 'info' : 'purple'}>
                          {t(`debts.typeShort.${d.debtType}`)}
                        </StatusBadge>
                      </td>

                      <td className="py-3 px-4 text-end font-mono-tabular font-medium whitespace-nowrap">
                        {fmtMoney(d.originalAmount, cur)}
                      </td>

                      <td className="py-3 px-4 text-end font-mono-tabular text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                        {fmtMoney(d.amountPaid, cur)}
                      </td>

                      <td className="py-3 px-4 text-end font-mono-tabular font-bold whitespace-nowrap">
                        {d.remainingBalance > 0 ? (
                          <span
                            className={
                              d.dynamicStatus === 'overdue'
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-[#101B35] dark:text-slate-100'
                            }
                          >
                            {fmtMoney(d.remainingBalance, cur)}
                          </span>
                        ) : (
                          <span className="text-emerald-700 dark:text-emerald-400">
                            {fmtMoney(0, cur)}
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-4 font-mono-tabular text-xs whitespace-nowrap">
                        <div className="text-slate-700 dark:text-slate-200">{fmtDate(d.dueDate)}</div>
                        {d.remainingBalance > 0 && d.daysRemaining !== null && (
                          <div
                            className={`text-[11px] mt-0.5 ${
                              d.daysRemaining < 0
                                ? 'text-rose-600 dark:text-rose-400 font-semibold'
                                : d.daysRemaining <= 7
                                  ? 'text-amber-700 dark:text-amber-400 font-semibold'
                                  : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {d.daysRemaining < 0
                              ? t('debts.reminders.overdueDays', {
                                  count: Math.abs(d.daysRemaining),
                                })
                              : d.daysRemaining === 0
                                ? t('debts.reminders.dueTodayTag')
                                : t('debts.reminders.dueInDays', { count: d.daysRemaining })}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <StatusBadge tone={DEBT_STATUS_TONE[d.dynamicStatus]}>
                          {t(`debts.statuses.${d.dynamicStatus}`)}
                        </StatusBadge>
                      </td>

                      <td className="py-3 px-4 text-end whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {d.remainingBalance > 0 && d.dynamicStatus !== 'paid' && (
                            <button
                              type="button"
                              onClick={() => openPayModal(d)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-xs font-semibold hover:bg-emerald-100 dark:hover:bg-emerald-900/60"
                            >
                              <CreditCard className="w-3.5 h-3.5" />
                              <span>{t('debts.recordPaymentBtn')}</span>
                            </button>
                          )}
                          {FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING && d.remainingBalance > 0 && d.dynamicStatus !== 'paid' && (
                            <button
                              type="button"
                              onClick={() => openDebtWhatsAppReminder(d)}
                              title={t('whatsappBiz.debts.remindWhatsAppBtn')}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#079B87]/35 bg-[#079B87]/10 text-[#067264] dark:text-emerald-300 text-xs font-semibold hover:bg-[#079B87]/20"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                              <span>{d.lastWhatsappStatus ? d.lastWhatsappStatus.toUpperCase() : 'WA'}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setHistoryDebt(d)}
                            title={t('debts.paymentHistoryBtn')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                          >
                            <History className="w-3.5 h-3.5" />
                            <span className="font-mono-tabular">{payCount}</span>
                          </button>
                          <button
                            type="button"
                            aria-label={t('debts.editDebtBtn')}
                            title={t('debts.editDebtBtn')}
                            onClick={() => openEditModal(d)}
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label={t('debts.deleteDebtBtn')}
                            title={t('debts.deleteDebtBtn')}
                            onClick={() => {
                              setDeleteError(null);
                              setDeleteTarget(d);
                            }}
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-rose-600 hover:border-rose-200 dark:hover:border-rose-900"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-300">
              <span className="font-mono-tabular">
                {t('common.pageOf', { page: safePage, total: totalPages })} ·{' '}
                {fmtNum(filteredDebts.length)}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {t('common.previousPage')}
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {t('common.nextPage')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modal 1: Register New Debt */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-slate-950/60 p-4 overflow-y-auto">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl my-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-display font-bold text-[#101B35] dark:text-white">
                {t('debts.form.createTitle')}
              </h2>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {createError && (
              <div
                role="alert"
                className="mb-4 p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs font-medium text-rose-700 dark:text-rose-300"
              >
                {createError}
              </div>
            )}

            <form onSubmit={handleCreateSubmit} noValidate className="space-y-4">
              <div>
                <label className="block text-xs font-semibold mb-1.5">
                  {t('debts.form.debtTypeLabel')} <span className="text-rose-500">*</span>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { key: 'customer', label: t('debts.types.customer'), icon: ArrowDownLeft },
                      { key: 'business', label: t('debts.types.business'), icon: ArrowUpRight },
                    ] as const
                  ).map((opt) => {
                    const Icon = opt.icon;
                    const active = newDebtType === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => setNewDebtType(opt.key)}
                        className={`flex items-center justify-center gap-2 px-3 min-h-[44px] rounded-xl border text-xs font-semibold transition-colors ${
                          active
                            ? 'bg-orange-600 border-orange-600 text-white'
                            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">
                  {t('debts.form.counterpartyLabel')} <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  list="debts-counterparty-list"
                  placeholder={t('debts.form.counterpartyPlaceholder')}
                  value={newName}
                  onChange={(e) => {
                    const val = e.target.value;
                    setNewName(val);
                    const match = customers.find((c) => c.name === val);
                    if (match?.phone && !newPhone) {
                      setNewPhone(match.phone);
                    }
                  }}
                  className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                />
                <datalist id="debts-counterparty-list">
                  {customers.map((c) => (
                    <option key={c.id} value={c.name} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">
                  {t('debts.form.amountLabel')} <span className="text-rose-500">*</span>
                </label>
                <CurrencyInput
                  allowDecimals
                  allowZero={false}
                  maxAmount={MAX_FINANCIAL_AMOUNT}
                  currencyPrefix={activeBusiness.currency}
                  value={newAmount}
                  onValueChange={setNewAmount}
                  placeholder="0"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    {t('debts.form.debtDateLabel')} <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    value={newDebtDate}
                    onChange={(e) => {
                      const v = e.target.value;
                      setNewDebtDate(v);
                      if (newDueDate && v && newDueDate < v) {
                        setNewDueDate(v);
                      }
                    }}
                    className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    {t('debts.form.dueDateLabel')} <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    value={newDueDate}
                    min={newDebtDate}
                    onChange={(e) => setNewDueDate(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono-tabular"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {t('debts.form.phoneLabel')} ({t('common.optional')})
                  </label>
                  <input
                    type="text"
                    value={newPhone}
                    onChange={(e) => setNewPhone(e.target.value)}
                    placeholder={t('debts.form.phonePlaceholder')}
                    className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {t('debts.form.notesLabel')} ({t('common.optional')})
                  </label>
                  <input
                    type="text"
                    maxLength={500}
                    value={newNotes}
                    onChange={(e) => setNewNotes(e.target.value)}
                    placeholder={t('debts.form.notesPlaceholder')}
                    className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                  />
                </div>
              </div>

              {FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING && (
              <div className="space-y-2 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newWaOptIn}
                    onChange={(e) => setNewWaOptIn(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-[#079B87]"
                  />
                  <span className="text-xs text-slate-700 dark:text-slate-200">
                    {t('whatsappBiz.debts.optInLabel')}
                  </span>
                </label>
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newAutoReminder}
                    onChange={(e) => setNewAutoReminder(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-[#079B87]"
                  />
                  <span className="text-xs text-slate-600 dark:text-slate-400">
                    {t('whatsappBiz.debts.autoReminderLabel')}
                  </span>
                </label>
              </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setCreateOpen(false)}
                  className="px-4 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold disabled:opacity-50"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-5 min-h-[42px] rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold disabled:opacity-50"
                >
                  {busy ? t('debts.form.savingNewBtn') : t('debts.form.saveNewBtn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 2: Edit Debt Details */}
      {editDebt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-display font-bold text-[#101B35] dark:text-white">
                {t('debts.form.editTitle')}
              </h2>
              <button
                type="button"
                onClick={() => setEditDebt(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {editError && (
              <div
                role="alert"
                className="mb-3 p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300"
              >
                {editError}
              </div>
            )}

            <form onSubmit={handleEditSubmit} noValidate className="space-y-4">
              <div>
                <label className="block text-xs font-semibold mb-1">
                  {t('debts.form.counterpartyLabel')} <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">
                  {t('debts.form.dueDateLabel')} <span className="text-rose-500">*</span>
                </label>
                <input
                  type="date"
                  value={editDueDate}
                  min={editDebt.debtDate}
                  onChange={(e) => setEditDueDate(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono-tabular"
                />
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">
                  {t('debts.form.phoneLabel')} ({t('common.optional')})
                </label>
                <input
                  type="text"
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">
                  {t('debts.form.notesLabel')} ({t('common.optional')})
                </label>
                <input
                  type="text"
                  maxLength={500}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                />
              </div>

              {FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING && (
              <div className="space-y-2 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editWaOptIn}
                    onChange={(e) => setEditWaOptIn(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-[#079B87]"
                  />
                  <span className="text-xs text-slate-700 dark:text-slate-200">
                    {t('whatsappBiz.debts.optInLabel')}
                  </span>
                </label>
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editAutoReminder}
                    onChange={(e) => setEditAutoReminder(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-[#079B87]"
                  />
                  <span className="text-xs text-slate-600 dark:text-slate-400">
                    {t('whatsappBiz.debts.autoReminderLabel')}
                  </span>
                </label>
              </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setEditDebt(null)}
                  className="px-4 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 min-h-[40px] rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold disabled:opacity-50"
                >
                  {busy ? t('debts.form.savingEditBtn') : t('debts.form.saveEditBtn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 3: Record Partial or Full Debt Payment */}
      {payDebt && (
        <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-slate-950/60 p-4 overflow-y-auto">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl my-6">
            <div className="flex items-center justify-between mb-1">
              <h2 className="text-base font-display font-bold text-[#101B35] dark:text-white">
                {t('debts.payment.modalTitle')}
              </h2>
              <button
                type="button"
                onClick={() => setPayDebt(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
              {payDebt.counterpartyName} · {t(`debts.typeShort.${payDebt.debtType}`)}
            </p>

            {/* Summary Strip */}
            <div className="grid grid-cols-3 gap-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 text-xs mb-4">
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {t('debts.payment.originalDebt')}
                </div>
                <div className="font-mono-tabular font-semibold mt-0.5">
                  {fmtMoney(payDebt.originalAmount, payDebt.currency || activeBusiness.currency)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {t('debts.payment.totalPaidSoFar')}
                </div>
                <div className="font-mono-tabular font-semibold text-emerald-700 dark:text-emerald-400 mt-0.5">
                  {fmtMoney(payDebt.amountPaid, payDebt.currency || activeBusiness.currency)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {t('debts.payment.remainingBalance')}
                </div>
                <div className="font-mono-tabular font-bold text-orange-700 dark:text-orange-400 mt-0.5">
                  {fmtMoney(
                    Math.max(0, safeSubtractMoney(payDebt.originalAmount, payDebt.amountPaid)),
                    payDebt.currency || activeBusiness.currency,
                  )}
                </div>
              </div>
            </div>

            {payError && (
              <div
                role="alert"
                className="mb-3 p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300"
              >
                {payError}
              </div>
            )}

            <form onSubmit={handlePaySubmit} noValidate className="space-y-4">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold">
                    {t('debts.payment.amountPaidLabel')} <span className="text-rose-500">*</span>
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setPayAmount(
                        Math.max(0, safeSubtractMoney(payDebt.originalAmount, payDebt.amountPaid)),
                      )
                    }
                    className="text-[11px] font-semibold text-orange-700 dark:text-orange-400 hover:underline"
                  >
                    {t('debts.payment.payFullBtn')}
                  </button>
                </div>
                <CurrencyInput
                  allowDecimals
                  allowZero={false}
                  currencyPrefix={payDebt.currency || activeBusiness.currency}
                  maxAmount={Math.max(
                    0,
                    safeSubtractMoney(payDebt.originalAmount, payDebt.amountPaid),
                  )}
                  value={payAmount}
                  onValueChange={setPayAmount}
                  placeholder={
                    numberToEditableFormatted(
                      Math.max(0, safeSubtractMoney(payDebt.originalAmount, payDebt.amountPaid)),
                      true,
                    ) || '0'
                  }
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    {t('debts.payment.paymentMethodLabel')}
                  </label>
                  <select
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value as DebtPaymentMethod)}
                    className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                  >
                    <option value="cash">{t('sales.methods.cash')}</option>
                    <option value="mobile_money">{t('sales.methods.mobile_money')}</option>
                    <option value="bank_transfer">{t('sales.methods.bank_transfer')}</option>
                    <option value="card">{t('sales.methods.card')}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    {t('debts.payment.paymentDateLabel')}
                  </label>
                  <input
                    type="date"
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono-tabular"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">
                  {t('common.notes')} ({t('common.optional')})
                </label>
                <input
                  type="text"
                  maxLength={500}
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  placeholder={t('debts.payment.notesPlaceholder')}
                  className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                />
              </div>

              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-slate-600 dark:text-slate-300">
                    {t('debts.payment.balanceAfterPreview')}
                  </span>
                  <span className="font-mono-tabular font-bold text-[#101B35] dark:text-white">
                    {fmtMoney(previewPaymentRemaining, payDebt.currency || activeBusiness.currency)}
                  </span>
                </div>
                {previewPaymentRemaining === 0 && (Number(payAmount) || 0) > 0 && (
                  <div className="text-emerald-700 dark:text-emerald-400 font-semibold flex items-center gap-1.5 pt-0.5">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{t('debts.payment.willSettleNotice')}</span>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setPayDebt(null)}
                  className="px-4 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-5 min-h-[40px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
                >
                  {busy ? t('debts.payment.submittingBtn') : t('debts.payment.submitBtn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 4: Immutable Payment History */}
      {historyDebt && (
        <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-slate-950/60 p-4 overflow-y-auto">
          <div className="w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl my-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-display font-bold text-[#101B35] dark:text-white">
                  {t('debts.payment.historyTitle')}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {historyDebt.counterpartyName} · {t(`debts.typeShort.${historyDebt.debtType}`)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryDebt(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 text-xs">
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {t('debts.payment.originalDebt')}
                </div>
                <div className="font-mono-tabular font-semibold mt-0.5">
                  {fmtMoney(historyDebt.originalAmount, historyDebt.currency || activeBusiness.currency)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {t('debts.payment.totalPaidSoFar')}
                </div>
                <div className="font-mono-tabular font-semibold text-emerald-700 dark:text-emerald-400 mt-0.5">
                  {fmtMoney(historyDebt.amountPaid, historyDebt.currency || activeBusiness.currency)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {t('debts.payment.remainingBalance')}
                </div>
                <div className="font-mono-tabular font-bold mt-0.5">
                  {fmtMoney(
                    Math.max(0, safeSubtractMoney(historyDebt.originalAmount, historyDebt.amountPaid)),
                    historyDebt.currency || activeBusiness.currency,
                  )}
                </div>
              </div>
            </div>

            {historyPayments.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
                {t('debts.payment.historyEmpty')}
              </div>
            ) : (
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="overflow-x-auto max-h-72 overflow-y-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="text-start py-2.5 px-3 font-medium">
                          {t('debts.payment.paymentDateLabel')}
                        </th>
                        <th className="text-start py-2.5 px-3 font-medium">
                          {t('debts.payment.paymentMethodLabel')}
                        </th>
                        <th className="text-end py-2.5 px-3 font-medium">
                          {t('debts.payment.amountPaidLabel')}
                        </th>
                        <th className="text-end py-2.5 px-3 font-medium">
                          {t('debts.payment.balanceAfterCol')}
                        </th>
                        <th className="text-start py-2.5 px-3 font-medium">
                          {t('common.notes')}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {historyPayments.map((p) => (
                        <tr key={p.id}>
                          <td className="py-2.5 px-3 font-mono-tabular whitespace-nowrap">
                            <div>{fmtDate(p.paymentDate)}</div>
                            {p.recordedAtIso && (
                              <div className="text-[10px] text-slate-400">
                                {fmtDateTime(p.recordedAtIso)}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            {t(`sales.methods.${p.paymentMethod}`)}
                          </td>
                          <td className="py-2.5 px-3 text-end font-mono-tabular font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                            {fmtMoney(p.amountPaid, p.currency || historyDebt.currency || activeBusiness.currency)}
                          </td>
                          <td className="py-2.5 px-3 text-end font-mono-tabular whitespace-nowrap">
                            {fmtMoney(
                              p.remainingBalanceAfter,
                              p.currency || historyDebt.currency || activeBusiness.currency,
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-slate-500 dark:text-slate-400 max-w-[160px] truncate">
                            {p.notes || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setHistoryDebt(null)}
                className="px-4 min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
              >
                {t('common.close')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 5: Delete Confirmation */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4">
            <h2 className="text-base font-display font-bold text-[#101B35] dark:text-white">
              {t('debts.deleteConfirm.title')}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {t('debts.deleteConfirm.body', {
                name: deleteTarget.counterpartyName,
                amount: fmtMoney(
                  deleteTarget.originalAmount,
                  deleteTarget.currency || activeBusiness.currency,
                ),
              })}
            </p>
            {deleteTarget.invoiceNumber && (
              <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-800 dark:text-amber-300">
                {t('debts.deleteConfirm.linkedSaleNote', {
                  invoice: deleteTarget.invoiceNumber,
                })}
              </div>
            )}
            {deleteError && (
              <div
                role="alert"
                className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300"
              >
                {deleteError}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setDeleteTarget(null)}
                className="px-4 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConfirmDelete()}
                className="px-4 min-h-[40px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-50"
              >
                {t('debts.deleteDebtBtn')}
              </button>
            </div>
          </div>
        </div>
      )}
      <WhatsAppDispatchModal
        open={Boolean(waModalConfig)}
        config={waModalConfig}
        onClose={() => {
          setWaModalConfig(null);
          setWaTargetDebt(null);
        }}
        onResult={(res) => {
          if (waTargetDebt && (res.sent || res.status === 'failed')) {
            const mappedStatus =
              res.status === 'delivered' || res.status === 'read' || res.status === 'failed'
                ? res.status
                : res.sent
                  ? 'sent'
                  : 'failed';
            void updateDebtWhatsAppStatus({
              debtId: waTargetDebt.debtId,
              status: mappedStatus,
              kind: waTargetDebt.kind,
              sentAtIso: new Date().toISOString(),
            });
          }
        }}
      />
    </div>
  );
}
