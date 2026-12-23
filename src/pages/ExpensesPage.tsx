import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Clock,
  Edit3,
  FileSpreadsheet,
  FileText,
  History,
  Image as ImageIcon,
  Landmark,
  Loader2,
  Mic,
  Plus,
  Receipt,
  Search,
  Sparkles,
  Tag,
  Trash2,
  TrendingDown,
  TrendingUp,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { NexoraAiInsightStrip } from '../components/ai/NexoraAiInsightStrip';
import { MutationFeedbackBanner, useMutationStatus } from '../components/offline/MutationFeedbackBanner';
import { TableSkeleton } from '../components/ui/LoadingSkeleton';
import { CurrencyInput } from '../components/ui/CurrencyInput';
import { MoneyText } from '../components/ui/MoneyText';
import {
  ModuleBarDistributionChart,
  ModuleHeader,
  ModuleSparkBars,
  ModuleStatCard,
  StatusBadge,
} from '../components/ui/ModuleChrome';
import {
  ExpenseAuditDrawer,
  ExpenseReceiptScanModal,
  ExpenseReceiptViewerModal,
  ExpenseVoiceModal,
} from '../components/expenses/ExpenseAiModals';
import { getModuleTheme } from '../lib/moduleTheme';
import { generateEntityId } from '../lib/format';
import {
  downloadExpenseExcelReport,
  downloadExpensePdfReport,
} from '../lib/expenseExport';
import { getFriendlyErrorMessage } from '../lib/friendlyError';
import { MAX_FINANCIAL_AMOUNT, safeSumMoney } from '../../shared/inventoryHelpers';
import {
  ALL_EXPENSE_CATEGORIES,
  ALLOWED_RECEIPT_MIME_TYPES,
  MAX_RECEIPT_SIZE_BYTES,
  computeExpensePeriodReport,
  computeMonthlyExpenseTrend,
  findPotentialDuplicateExpense,
  validateReceiptUpload,
  type ExpenseInputSource,
  type ExpenseReportPeriod,
  type ParsedExpenseDraft,
} from '../../shared/expenseEngine';
import {
  createCustomExpenseCategory,
  createExpense,
  deleteCustomExpenseCategory,
  deleteExpense,
  listCustomExpenseCategories,
  updateExpense,
} from '../services/firestoreService';
import { uploadBlobToCloudinarySigned } from '../services/cloudinaryMediaService';
import {
  ALL_EXPENSE_FILTER_CATEGORIES,
  EXPENSE_CATEGORIES,
  EXPENSE_PAYMENT_METHOD_OPTIONS,
  type Expense,
  type ExpenseCategory,
  type ExpenseCustomCategory,
  type ExpenseObligationType,
  type ExpensePaymentMethod,
  type ExpensePaymentStatus,
} from '../types/domain';

const EXPENSES_PAGE_SIZE = 20;

function getCurrentLocalTimeHHMM(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

const expenseSchema = z.object({
  title: z.string().min(1).max(140),
  category: z.enum([...ALL_EXPENSE_CATEGORIES] as [ExpenseCategory, ...ExpenseCategory[]]),
  customCategoryLabel: z.string().max(60).optional(),
  amount: z.number().positive().max(MAX_FINANCIAL_AMOUNT),
  vendor: z.string().max(120).optional(),
  paymentMethod: z.enum([
    'cash',
    'bank_transfer',
    'mpesa',
    'tigo_pesa',
    'mobile_money',
    'card',
    'other',
  ]),
  paymentStatus: z.enum(['paid', 'pending', 'unpaid']).optional(),
  obligationType: z.enum(['rent', 'loan', 'supplier', 'tax', 'utility', 'other']).optional(),
  dueDate: z.string().max(32).optional(),
  reference: z.string().max(80).optional(),
  expenseDate: z.string().min(8).max(32),
  expenseTime: z.string().max(12).optional(),
  notes: z.string().max(500).optional(),
});

type ExpenseFormValues = z.infer<typeof expenseSchema>;

export function ExpensesPage() {
  const { t, i18n } = useTranslation();
  const financeTheme = getModuleTheme('finance');
  const {
    user,
    authReady,
    emailVerified,
    isAdmin,
    activeBusiness,
    activeBusinessPermissions,
    fmtMoney,
    fmtNum,
    fmtDate,
    todayBizDate,
    expenses,
    sales,
    incomes,
    auditLogs,
    suppliers,
    smartAlertEvaluation,
    workspaceDataLoading,
    pendingRecordIds,
  } = useAuth();
  const isBizOwner = Boolean(activeBusiness && user && (activeBusiness.ownerId === user.uid || isAdmin));
  const canReadExpenses =
    isBizOwner || Boolean(activeBusinessPermissions?.finance || activeBusinessPermissions?.reports);
  const canWriteExpenses = isBizOwner || Boolean(activeBusinessPermissions?.finance);
  const [searchParams, setSearchParams] = useSearchParams();
  const highlightId = searchParams.get('highlight') || '';

  const [reportPeriod, setReportPeriod] = useState<ExpenseReportPeriod>('monthly');
  const [customStartDate, setCustomStartDate] = useState(todayBizDate);
  const [customEndDate, setCustomEndDate] = useState(todayBizDate);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | ExpenseCategory>('all');
  const [methodFilter, setMethodFilter] = useState<'all' | ExpensePaymentMethod>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | ExpensePaymentStatus>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [expensesPage, setExpensesPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [scanModalOpen, setScanModalOpen] = useState(false);
  const [voiceModalOpen, setVoiceModalOpen] = useState(false);
  const [auditOpen, setAuditOpen] = useState(false);
  const [customCatsOpen, setCustomCatsOpen] = useState(false);
  const [customCategories, setCustomCategories] = useState<ExpenseCustomCategory[]>([]);
  const [newCustomCatName, setNewCustomCatName] = useState('');
  const [customCatBusy, setCustomCatBusy] = useState(false);
  const [viewingReceipt, setViewingReceipt] = useState<{ url: string; title: string } | null>(null);
  const [duplicateConfirmValues, setDuplicateConfirmValues] = useState<ExpenseFormValues | null>(null);
  const [duplicateMatchLabel, setDuplicateMatchLabel] = useState('');
  const [exportBusy, setExportBusy] = useState<'pdf' | 'excel' | null>(null);

  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Expense | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [draftSource, setDraftSource] = useState<ExpenseInputSource>('manual');
  const [aiDraftReview, setAiDraftReview] = useState(false);

  // Receipt upload state for Add/Edit modal
  const receiptInputRef = useRef<HTMLInputElement>(null);
  const [receiptUrl, setReceiptUrl] = useState<string>('');
  const [receiptPublicId, setReceiptPublicId] = useState<string>('');
  const [receiptPreviewLocal, setReceiptPreviewLocal] = useState<string | null>(null);
  const [pendingReceiptFile, setPendingReceiptFile] = useState<File | null>(null);
  const [receiptUploading, setReceiptUploading] = useState(false);
  const [receiptUploadError, setReceiptUploadError] = useState(false);

  const submittingRef = useRef(false);
  const blobPreviewUrlRef = useRef<string | null>(null);
  const expenseClientTxIdRef = useRef<string>('');
  const prevBusinessIdRef = useRef<string | undefined>(activeBusiness?.id);
  const mutation = useMutationStatus();

  const businessTz = activeBusiness?.timezone || 'Africa/Dar_es_Salaam';

  const replaceLocalPreview = (nextUrl: string | null) => {
    if (blobPreviewUrlRef.current && blobPreviewUrlRef.current !== nextUrl) {
      URL.revokeObjectURL(blobPreviewUrlRef.current);
    }
    blobPreviewUrlRef.current = nextUrl;
    setReceiptPreviewLocal(nextUrl);
  };

  useEffect(() => {
    return () => {
      if (blobPreviewUrlRef.current) {
        URL.revokeObjectURL(blobPreviewUrlRef.current);
        blobPreviewUrlRef.current = null;
      }
    };
  }, []);

  // Load business-scoped custom categories from Firestore and reset stale UI state on business switch
  useEffect(() => {
    const nextBizId = activeBusiness?.id;
    if (prevBusinessIdRef.current !== nextBizId) {
      prevBusinessIdRef.current = nextBizId;
      setModalOpen(false);
      setScanModalOpen(false);
      setVoiceModalOpen(false);
      setAuditOpen(false);
      setCustomCatsOpen(false);
      setEditingExpense(null);
      setDeleteTarget(null);
      setDuplicateConfirmValues(null);
      setDuplicateMatchLabel('');
      setViewingReceipt(null);
      setFormError(null);
      setPageError(null);
      setNewCustomCatName('');
      setSearch('');
      setCategoryFilter('all');
      setMethodFilter('all');
      setStatusFilter('all');
      setFromDate('');
      setToDate('');
      setExpensesPage(1);
      setCustomStartDate(todayBizDate);
      setCustomEndDate(todayBizDate);
      setAiDraftReview(false);
      setDraftSource('manual');
      setReceiptUrl('');
      setReceiptPublicId('');
      setPendingReceiptFile(null);
      setReceiptUploadError(false);
      replaceLocalPreview(null);
      expenseClientTxIdRef.current = '';
      submittingRef.current = false;
      setBusy(false);
      setReceiptUploading(false);
      mutation.reset();
    }
    if (!authReady || !user || !emailVerified || !nextBizId || !canReadExpenses) {
      setCustomCategories([]);
      return;
    }
    let active = true;
    listCustomExpenseCategories(nextBizId, activeBusiness?.ownerId)
      .then((list) => {
        if (active) setCustomCategories(list);
      })
      .catch(() => {
        // Non-fatal; standard categories remain fully usable
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeBusiness?.id, activeBusiness?.ownerId, authReady, user?.uid, emailVerified, canReadExpenses]);

  const form = useForm<ExpenseFormValues>({
    resolver: zodResolver(expenseSchema),
    defaultValues: {
      title: '',
      category: 'other',
      customCategoryLabel: '',
      amount: 0,
      vendor: '',
      paymentMethod: 'cash',
      paymentStatus: 'paid',
      obligationType: 'other',
      dueDate: '',
      reference: '',
      expenseDate: todayBizDate,
      expenseTime: getCurrentLocalTimeHHMM(),
      notes: '',
    },
  });

  // Always-visible summary metrics: Today, This Week, This Month, All-Time Total
  const overviewSnapshots = useMemo(() => {
    const todayRep = computeExpensePeriodReport(expenses, sales, incomes, 'daily', todayBizDate, businessTz);
    const weekRep = computeExpensePeriodReport(expenses, sales, incomes, 'weekly', todayBizDate, businessTz);
    const monthRep = computeExpensePeriodReport(expenses, sales, incomes, 'monthly', todayBizDate, businessTz);
    const allTimeTotal = safeSumMoney(expenses, (e) => e.amount);
    return { todayRep, weekRep, monthRep, allTimeTotal };
  }, [expenses, sales, incomes, todayBizDate, businessTz]);

  // Period report using shared non-double-counting engine (daily / weekly / monthly / custom)
  const periodReport = useMemo(
    () =>
      computeExpensePeriodReport(
        expenses,
        sales,
        incomes,
        reportPeriod,
        todayBizDate,
        businessTz,
        reportPeriod === 'custom'
          ? { startDateIso: customStartDate, endDateIso: customEndDate }
          : undefined,
      ),
    [expenses, sales, incomes, reportPeriod, todayBizDate, businessTz, customStartDate, customEndDate],
  );

  // 6-month Income vs Operating Expenses trend (authentic Firestore data only)
  const monthlyTrend = useMemo(
    () => computeMonthlyExpenseTrend(expenses, sales, incomes, 6, todayBizDate, businessTz),
    [expenses, sales, incomes, todayBizDate, businessTz],
  );

  const filteredExpenses = useMemo(() => {
    const q = search.trim().toLowerCase();
    return expenses.filter((e) => {
      if (categoryFilter !== 'all' && e.category !== categoryFilter) return false;
      if (methodFilter !== 'all' && e.paymentMethod !== methodFilter) return false;
      if (statusFilter !== 'all' && (e.paymentStatus || 'paid') !== statusFilter) return false;
      if (fromDate && e.expenseDate < fromDate) return false;
      if (toDate && e.expenseDate > toDate) return false;
      if (!q) return true;
      return (
        e.title.toLowerCase().includes(q) ||
        (e.vendor || '').toLowerCase().includes(q) ||
        (e.reference || '').toLowerCase().includes(q) ||
        (e.notes || '').toLowerCase().includes(q)
      );
    });
  }, [expenses, search, categoryFilter, methodFilter, statusFilter, fromDate, toDate]);

  const totalFiltered = useMemo(
    () => safeSumMoney(filteredExpenses, (e) => e.amount),
    [filteredExpenses],
  );

  const resolveCategoryLabel = (exp: Expense): string =>
    exp.customCategoryLabel?.trim() || t(`expenses.categories.${exp.category}`);

  const resolvePaymentMethodLabel = (method: string): string => {
    if (method === 'mpesa') return t('expenses.methods.mpesa');
    if (method === 'tigo_pesa') return t('expenses.methods.tigo_pesa');
    if (method === 'other') return t('expenses.methods.other');
    return t(`sales.methods.${method}`);
  };

  const categoryChartItems = useMemo(
    () =>
      periodReport.categoryBreakdown.slice(0, 6).map((item) => {
        const delta =
          item.changePct === null
            ? ''
            : ` · ${item.changePct > 0 ? '+' : ''}${item.changePct}%`;
        return {
          label: t(`expenses.categories.${item.category}`),
          value: item.total,
          displayValue: `${fmtMoney(item.total)} (${item.shareOfAllPct}%${delta})`,
        };
      }),
    [periodReport.categoryBreakdown, fmtMoney, t],
  );

  const trendChartPoints = useMemo(
    () =>
      periodReport.trendBuckets.map((b) => ({
        label: b.label,
        value: b.total,
      })),
    [periodReport.trendBuckets],
  );

  const hasActiveFilters =
    Boolean(search.trim()) ||
    categoryFilter !== 'all' ||
    methodFilter !== 'all' ||
    statusFilter !== 'all' ||
    Boolean(fromDate) ||
    Boolean(toDate);

  useEffect(() => {
    setExpensesPage(1);
  }, [search, categoryFilter, methodFilter, statusFilter, fromDate, toDate]);

  useEffect(() => {
    if (!highlightId) return;
    const idx = filteredExpenses.findIndex((e) => e.id === highlightId);
    if (idx >= 0) {
      setExpensesPage(Math.floor(idx / EXPENSES_PAGE_SIZE) + 1);
    }
  }, [highlightId, filteredExpenses]);

  const totalExpensePages = Math.max(1, Math.ceil(filteredExpenses.length / EXPENSES_PAGE_SIZE));
  const safeExpensePage = Math.min(expensesPage, totalExpensePages);
  const pagedExpenses = useMemo(() => {
    const start = (safeExpensePage - 1) * EXPENSES_PAGE_SIZE;
    return filteredExpenses.slice(start, start + EXPENSES_PAGE_SIZE);
  }, [filteredExpenses, safeExpensePage]);

  const resetReceiptState = (existing?: Expense | null) => {
    setReceiptUrl(existing?.receiptUrl || '');
    setReceiptPublicId(existing?.receiptPublicId || '');
    replaceLocalPreview(null);
    setPendingReceiptFile(null);
    setReceiptUploadError(false);
    if (receiptInputRef.current) receiptInputRef.current.value = '';
  };

  useEffect(() => {
    if (!activeBusiness || !user) return;
    if (searchParams.get('new') !== '1') return;

    setEditingExpense(null);
    setFormError(null);
    setDraftSource('manual');
    setAiDraftReview(false);
    resetReceiptState(null);
    form.reset({
      title: '',
      category: 'other',
      customCategoryLabel: '',
      amount: 0,
      vendor: '',
      paymentMethod: 'cash',
      paymentStatus: 'paid',
      obligationType: 'other',
      dueDate: '',
      reference: '',
      expenseDate: todayBizDate,
      expenseTime: getCurrentLocalTimeHHMM(),
      notes: '',
    });
    expenseClientTxIdRef.current = generateEntityId('txexp');
    setModalOpen(true);

    const next = new URLSearchParams(searchParams);
    next.delete('new');
    setSearchParams(next, { replace: true });
  }, [activeBusiness, user, searchParams, setSearchParams, todayBizDate, form]);

  if (!activeBusiness || !user) return null;

  const openCreate = () => {
    setEditingExpense(null);
    setFormError(null);
    setDraftSource('manual');
    setAiDraftReview(false);
    resetReceiptState(null);
    expenseClientTxIdRef.current = generateEntityId('txexp');
    form.reset({
      title: '',
      category: 'other',
      customCategoryLabel: '',
      amount: 0,
      vendor: '',
      paymentMethod: 'cash',
      paymentStatus: 'paid',
      obligationType: 'other',
      dueDate: '',
      reference: '',
      expenseDate: todayBizDate,
      expenseTime: getCurrentLocalTimeHHMM(),
      notes: '',
    });
    setModalOpen(true);
  };

  const openNewTaxPayment = () => {
    setEditingExpense(null);
    setFormError(null);
    setDraftSource('manual');
    setAiDraftReview(false);
    resetReceiptState(null);
    expenseClientTxIdRef.current = generateEntityId('txexp');
    form.reset({
      title: '',
      category: 'tax_payment',
      customCategoryLabel: '',
      amount: 0,
      vendor: '',
      paymentMethod: 'mpesa',
      paymentStatus: 'paid',
      obligationType: 'tax',
      dueDate: '',
      reference: '',
      expenseDate: todayBizDate,
      expenseTime: getCurrentLocalTimeHHMM(),
      notes: '',
    });
    setModalOpen(true);
  };

  const openEdit = (exp: Expense) => {
    setEditingExpense(exp);
    setFormError(null);
    setDraftSource(exp.inputSource || 'manual');
    setAiDraftReview(false);
    resetReceiptState(exp);
    expenseClientTxIdRef.current = generateEntityId('txuexp');
    form.reset({
      title: exp.title,
      category: exp.category,
      customCategoryLabel: exp.customCategoryLabel || '',
      amount: exp.amount,
      vendor: exp.vendor || '',
      paymentMethod: exp.paymentMethod,
      paymentStatus: exp.paymentStatus || 'paid',
      obligationType: exp.obligationType || 'other',
      dueDate: exp.dueDate || '',
      reference: exp.reference || '',
      expenseDate: exp.expenseDate,
      expenseTime: exp.expenseTime || '',
      notes: exp.notes || '',
    });
    setModalOpen(true);
  };

  const applyAiDraftToForm = (draft: ParsedExpenseDraft, receiptFile: File | null = null) => {
    setScanModalOpen(false);
    setVoiceModalOpen(false);
    setEditingExpense(null);
    setFormError(null);
    setDraftSource(draft.source);
    setAiDraftReview(true);
    expenseClientTxIdRef.current = generateEntityId('txexp');

    if (receiptFile) {
      setPendingReceiptFile(receiptFile);
      replaceLocalPreview(URL.createObjectURL(receiptFile));
      setReceiptUrl('');
      setReceiptPublicId('');
      setReceiptUploadError(false);
    } else {
      resetReceiptState(null);
    }

    const safeMethod: ExpensePaymentMethod =
      draft.paymentMethod === 'credit' ? 'other' : draft.paymentMethod;

    form.reset({
      title: draft.title || '',
      category: draft.category,
      customCategoryLabel: '',
      amount: draft.amount ?? 0,
      vendor: draft.vendor || '',
      paymentMethod: safeMethod,
      paymentStatus: 'paid',
      obligationType:
        draft.category === 'rent'
          ? 'rent'
          : draft.category === 'taxes' || draft.category === 'tax_payment' || draft.category === 'taxes_fees'
            ? 'tax'
            : draft.category === 'electricity' || draft.category === 'water' || draft.category === 'internet' || draft.category === 'utilities'
              ? 'utility'
              : 'other',
      dueDate: '',
      reference: draft.reference || '',
      expenseDate: draft.expenseDate || todayBizDate,
      expenseTime: getCurrentLocalTimeHHMM(),
      notes: draft.notes || '',
    });
    setModalOpen(true);
  };

  const handleReceiptFilePick = (file: File | null) => {
    setFormError(null);
    setReceiptUploadError(false);
    if (!file) return;
    const check = validateReceiptUpload(file.type, file.size);
    if (!check.valid) {
      setFormError(
        check.reason === 'too_large'
          ? t('expenses.receipt.tooLarge', { maxMb: Math.round(MAX_RECEIPT_SIZE_BYTES / (1024 * 1024)) })
          : t('expenses.receipt.invalidType'),
      );
      return;
    }
    setPendingReceiptFile(file);
    replaceLocalPreview(URL.createObjectURL(file));
  };

  const handleRemoveReceipt = () => {
    setPendingReceiptFile(null);
    replaceLocalPreview(null);
    setReceiptUrl('');
    setReceiptPublicId('');
    setReceiptUploadError(false);
    if (receiptInputRef.current) receiptInputRef.current.value = '';
  };

  const getWriteAccessError = (): string | null => {
    if (!authReady || !user) {
      return getFriendlyErrorMessage({ code: 'unauthenticated' }, { language: langCode, operation: 'write' });
    }
    if (!emailVerified) {
      return langCode === 'sw'
        ? 'Tafadhali thibitisha barua pepe yako kwanza ili uweze kuhifadhi au kubadilisha matumizi.'
        : langCode === 'fr'
          ? 'Veuillez vérifier votre adresse e-mail avant d’enregistrer ou de modifier des dépenses.'
          : 'Please verify your email address before saving or updating expenses.';
    }
    if (!canWriteExpenses) {
      return langCode === 'sw'
        ? 'Akaunti yako haina ruhusa ya kuhifadhi au kubadilisha matumizi kwenye biashara hii.'
        : langCode === 'fr'
          ? 'Votre compte n’a pas l’autorisation d’enregistrer ou de modifier les dépenses de cette entreprise.'
          : 'Your account does not have permission to save or update expenses for this business.';
    }
    return null;
  };

  const performSave = async (values: ExpenseFormValues, skipReceiptUpload = false) => {
    if (submittingRef.current || busy) return;
    const accessErr = getWriteAccessError();
    if (accessErr) {
      setFormError(accessErr);
      mutation.setFailed(accessErr);
      return;
    }
    submittingRef.current = true;
    setFormError(null);
    setReceiptUploadError(false);
    const txId = expenseClientTxIdRef.current || generateEntityId('txexp');
    expenseClientTxIdRef.current = txId;
    setBusy(true);
    mutation.setSaving(t('expenses.savingLabel'));
    try {
      let finalReceiptUrl = receiptUrl;
      let finalReceiptPublicId = receiptPublicId;

      if (pendingReceiptFile && !skipReceiptUpload) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          setReceiptUploadError(true);
          setFormError(t('expenses.receipt.uploadFailedOffline'));
          mutation.setFailed(t('expenses.receipt.uploadFailedOffline'));
          return;
        }
        setReceiptUploading(true);
        try {
          const uploaded = await uploadBlobToCloudinarySigned({
            scope: 'business_document',
            blob: pendingReceiptFile,
            mimeType: pendingReceiptFile.type,
            fileName: pendingReceiptFile.name || `receipt_${Date.now()}.jpg`,
            expectedUid: user.uid,
            businessId: activeBusiness.id,
          });
          finalReceiptUrl = uploaded.url;
          finalReceiptPublicId = uploaded.publicId;
        } catch {
          setReceiptUploadError(true);
          setFormError(t('expenses.receipt.uploadFailedOffline'));
          mutation.setFailed(t('expenses.receipt.uploadFailedOffline'));
          return;
        } finally {
          setReceiptUploading(false);
        }
      }

      const cleanDueDate = values.dueDate?.trim() || '';
      const cleanTime = values.expenseTime?.trim() || '';
      const cleanCustomLabel = values.customCategoryLabel?.trim() || '';
      const resolvedPayStatus: ExpensePaymentStatus = values.paymentStatus || 'paid';
      const resolvedObligationType: ExpenseObligationType =
        values.category === 'tax_payment' || values.category === 'taxes'
          ? 'tax'
          : values.obligationType || 'other';
      const cleanReference = values.reference?.trim() || '';

      const res = editingExpense
        ? await updateExpense(
            editingExpense,
            {
              ...values,
              expenseTime: cleanTime,
              customCategoryLabel: cleanCustomLabel,
              dueDate: cleanDueDate,
              paymentStatus: resolvedPayStatus,
              obligationType: resolvedObligationType,
              category: values.category as ExpenseCategory,
              paymentMethod: values.paymentMethod as ExpensePaymentMethod,
              reference: cleanReference,
              receiptUrl: finalReceiptUrl,
              receiptPublicId: finalReceiptPublicId,
              inputSource: draftSource,
            },
            user.uid,
            txId,
          )
        : await createExpense({
            businessId: activeBusiness.id,
            ownerId: activeBusiness.ownerId,
            actorUid: user.uid,
            ...values,
            expenseTime: cleanTime || undefined,
            customCategoryLabel: cleanCustomLabel || undefined,
            dueDate: cleanDueDate || undefined,
            reference: cleanReference || undefined,
            paymentStatus: resolvedPayStatus,
            obligationType: resolvedObligationType,
            currency: activeBusiness.currency,
            category: values.category as ExpenseCategory,
            paymentMethod: values.paymentMethod as ExpensePaymentMethod,
            receiptUrl: finalReceiptUrl || undefined,
            receiptPublicId: finalReceiptPublicId || undefined,
            inputSource: draftSource,
            clientTxId: txId,
          });

      mutation.applyOutcome(
        res.mode,
        {
          saved: `${values.title} confirmed saved on server.`,
          pending: `${values.title} saved offline — queued for server sync.`,
        },
        res.entityId,
      );
      expenseClientTxIdRef.current = '';
      setAiDraftReview(false);
      setDuplicateConfirmValues(null);
      resetReceiptState(null);
      setModalOpen(false);
    } catch (err) {
      const msg = getFriendlyErrorMessage(err, { language: langCode, operation: 'write' });
      setFormError(msg);
      mutation.setFailed(msg);
    } finally {
      submittingRef.current = false;
      setBusy(false);
      setReceiptUploading(false);
    }
  };

  const handleSave = async (values: ExpenseFormValues) => {
    if (submittingRef.current || busy) return;
    if (!editingExpense) {
      const dup = findPotentialDuplicateExpense(expenses, {
        amount: values.amount,
        category: values.category,
        expenseDate: values.expenseDate,
        title: values.title,
        vendor: values.vendor,
      });
      if (dup) {
        setDuplicateMatchLabel(
          `${dup.title} · ${fmtMoney(dup.amount, dup.currency)} (${fmtDate(dup.expenseDate)})`,
        );
        setDuplicateConfirmValues(values);
        return;
      }
    }
    await performSave(values);
  };

  const handleCreateCustomCategory = async () => {
    const name = newCustomCatName.trim();
    if (!name || customCatBusy) return;
    const accessErr = getWriteAccessError();
    if (accessErr) {
      setPageError(accessErr);
      return;
    }
    setCustomCatBusy(true);
    setPageError(null);
    try {
      const created = await createCustomExpenseCategory({
        businessId: activeBusiness.id,
        ownerId: activeBusiness.ownerId,
        actorUid: user.uid,
        name,
      });
      setCustomCategories((prev) =>
        [...prev, created].sort((a, b) => a.name.localeCompare(b.name)),
      );
      setNewCustomCatName('');
    } catch (err) {
      setPageError(getFriendlyErrorMessage(err, { language: langCode, operation: 'write' }));
    } finally {
      setCustomCatBusy(false);
    }
  };

  const handleDeleteCustomCategory = async (catId: string) => {
    if (customCatBusy) return;
    const accessErr = getWriteAccessError();
    if (accessErr) {
      setPageError(accessErr);
      return;
    }
    setCustomCatBusy(true);
    try {
      await deleteCustomExpenseCategory(catId);
      setCustomCategories((prev) => prev.filter((c) => c.id !== catId));
    } catch (err) {
      setPageError(getFriendlyErrorMessage(err, { language: langCode, operation: 'write' }));
    } finally {
      setCustomCatBusy(false);
    }
  };

  const handleQuickMarkPaid = async (exp: Expense) => {
    if (submittingRef.current || busy) return;
    const accessErr = getWriteAccessError();
    if (accessErr) {
      setPageError(accessErr);
      mutation.setFailed(accessErr);
      return;
    }
    submittingRef.current = true;
    setPageError(null);
    const txId = generateEntityId('txuexp');
    setBusy(true);
    mutation.setSaving(t('expenses.savingLabel'));
    try {
      const res = await updateExpense(
        exp,
        {
          title: exp.title,
          category: exp.category,
          amount: exp.amount,
          vendor: exp.vendor,
          paymentMethod: exp.paymentMethod,
          reference: exp.reference,
          expenseDate: exp.expenseDate,
          dueDate: exp.dueDate,
          paymentStatus: 'paid',
          obligationType: exp.obligationType,
          notes: exp.notes,
        },
        user.uid,
        txId,
      );
      mutation.applyOutcome(
        res.mode,
        {
          saved: `${exp.title} marked as paid.`,
          pending: `${exp.title} payment update queued offline.`,
        },
        res.entityId,
      );
    } catch (err) {
      const msg = getFriendlyErrorMessage(err, { language: langCode, operation: 'write' });
      setPageError(msg);
      mutation.setFailed(msg);
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget || submittingRef.current || busy) return;
    if (!emailVerified || !isBizOwner) {
      const msg = !emailVerified
        ? getWriteAccessError() || ''
        : langCode === 'sw'
          ? 'Mmiliki wa biashara pekee anaweza kufuta rekodi ya matumizi.'
          : langCode === 'fr'
            ? 'Seul le propriétaire de l’entreprise peut supprimer une dépense.'
            : 'Only the business owner can delete an expense record.';
      setPageError(msg);
      mutation.setFailed(msg);
      setDeleteTarget(null);
      return;
    }
    submittingRef.current = true;
    const deletedTitle = deleteTarget.title;
    setPageError(null);
    setBusy(true);
    mutation.setSaving(t('expenses.savingLabel'));
    try {
      await deleteExpense(deleteTarget, user.uid);
      setDeleteTarget(null);
      mutation.setSaved(`${deletedTitle} deleted.`);
    } catch (err) {
      const msg = getFriendlyErrorMessage(err, { language: langCode, operation: 'write' });
      setPageError(msg);
      mutation.setFailed(msg);
      setDeleteTarget(null);
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  };

  const buildExportInput = () => ({
    businessName: activeBusiness.name,
    currency: activeBusiness.currency,
    periodReport,
    expenses: filteredExpenses,
    resolveCategoryLabel,
    resolveCategoryKeyLabel: (cat: string) => t(`expenses.categories.${cat}`),
    resolveMethodLabel: resolvePaymentMethodLabel,
    fmtMoney: (amt: number, cur?: string) =>
      fmtMoney(amt, (cur as typeof activeBusiness.currency) || activeBusiness.currency),
    labels: {
      title: t('expenses.title'),
      period: t('expenses.exports.periodLabel'),
      summarySheet: t('expenses.exports.summarySheet'),
      categoriesSheet: t('expenses.exports.categoriesSheet'),
      ledgerSheet: t('expenses.exports.ledgerSheet'),
      income: t('expenses.reports.incomeLabel'),
      operatingExpenses: t('expenses.reports.operatingLabel'),
      inventoryPurchases: t('expenses.reports.inventoryPurchasesLabel'),
      salesCogs: t('expenses.reports.cogsLabel'),
      netProfit: t('expenses.reports.netProfitLabel'),
      totalExpenses: t('expenses.overview.totalLabel'),
      changeVsPrevious: t('expenses.reports.changeVsPrevious'),
      noDoubleCountNote: t('expenses.reports.noDoubleCountNote'),
      date: t('common.date'),
      time: t('expenses.timeLabel'),
      description: t('expenses.expenseTitle'),
      category: t('expenses.category'),
      vendor: t('expenses.vendor'),
      method: t('sales.paymentMethod'),
      reference: t('expenses.reference'),
      status: t('smartAlerts.obligations.paymentStatusLabel'),
      amount: t('common.amount'),
      share: t('expenses.exports.sharePct'),
      count: t('expenses.exports.countLabel'),
      previous: t('expenses.exports.previousLabel'),
      missingCostNote: t('expenses.reports.missingCostNote'),
    },
  });

  const handleExportExcel = () => {
    setExportBusy('excel');
    try {
      downloadExpenseExcelReport(buildExportInput());
    } finally {
      setExportBusy(null);
    }
  };

  const handleExportPdf = async () => {
    setExportBusy('pdf');
    setPageError(null);
    try {
      await downloadExpensePdfReport(buildExportInput());
    } catch (err) {
      setPageError(getFriendlyErrorMessage(err));
    } finally {
      setExportBusy(null);
    }
  };

  const langCode = (i18n.language || 'sw').slice(0, 2);

  return (
    <div className="space-y-5 sm:space-y-6">
      <NexoraAiInsightStrip context="expenses" />

      <ModuleHeader
        module="finance"
        icon={Receipt}
        title={t('expenses.title')}
        subtitle={t('expenses.subtitle')}
        badge={<StatusBadge tone="purple">{fmtNum(filteredExpenses.length)}</StatusBadge>}
        actions={
          <>
            <button
              type="button"
              onClick={() => setCustomCatsOpen(true)}
              className={`inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${financeTheme.softBtn}`}
            >
              <Tag className="w-3.5 h-3.5" />
              {t('expenses.customCategories.btn')}
            </button>
            <button
              type="button"
              onClick={() => setAuditOpen(true)}
              className={`inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${financeTheme.softBtn}`}
            >
              <History className="w-3.5 h-3.5" />
              {t('expenses.audit.btn')}
            </button>
            <button
              type="button"
              disabled={exportBusy !== null}
              onClick={() => void handleExportPdf()}
              className={`inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-lg border text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-50 ${financeTheme.softBtn}`}
            >
              {exportBusy === 'pdf' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
              {t('expenses.exports.pdfBtn')}
            </button>
            <button
              type="button"
              disabled={exportBusy !== null}
              onClick={handleExportExcel}
              className={`inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-lg border text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-50 ${financeTheme.softBtn}`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              {t('expenses.exports.excelBtn')}
            </button>
            <button
              type="button"
              onClick={() => setVoiceModalOpen(true)}
              className={`inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap ${financeTheme.softBtn}`}
            >
              <Mic className="w-3.5 h-3.5" />
              {t('expenses.voice.btn')}
            </button>
            <button
              type="button"
              onClick={() => setScanModalOpen(true)}
              className={`inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap ${financeTheme.softBtn}`}
            >
              <Camera className="w-3.5 h-3.5" />
              {t('expenses.scan.btn')}
            </button>
            <button
              type="button"
              onClick={openNewTaxPayment}
              className={`hidden xl:inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${financeTheme.softBtn}`}
            >
              <Landmark className="w-3.5 h-3.5" />
              {t('expenses.recordTaxPayment')}
            </button>
            <button
              type="button"
              onClick={openCreate}
              className={`inline-flex items-center gap-1.5 px-4 min-h-[40px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${financeTheme.primaryBtn}`}
            >
              <Plus className="w-4 h-4" />
              {t('expenses.addExpense')}
            </button>
          </>
        }
      />

      <MutationFeedbackBanner status={mutation.status} onDismiss={mutation.reset} />

      {!emailVerified && (
        <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            {langCode === 'sw'
              ? 'Tafadhali thibitisha barua pepe yako kwanza ili uweze kuhifadhi na kuona matumizi ya biashara yako.'
              : langCode === 'fr'
                ? 'Veuillez vérifier votre adresse e-mail avant de consulter ou d’enregistrer les dépenses de votre entreprise.'
                : 'Please verify your email address first to view and save your business expenses.'}
          </span>
        </div>
      )}

      {emailVerified && !canReadExpenses && (
        <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            {langCode === 'sw'
              ? 'Akaunti yako haina ruhusa ya kuona matumizi ya biashara hii. Omba mmiliki akupe ruhusa ya Fedha au Ripoti.'
              : langCode === 'fr'
                ? 'Votre compte n’a pas l’autorisation de consulter les dépenses de cette entreprise. Demandez l’accès Finance ou Rapports au propriétaire.'
                : 'Your account does not have permission to view expenses for this business. Ask the owner for Finance or Reports access.'}
          </span>
        </div>
      )}

      {pageError && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
          <span>{pageError}</span>
          <button type="button" onClick={() => setPageError(null)} className="p-1 hover:opacity-75">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Quick Mobile-First Financial Overview: Today / This Week / This Month / All-Time Total */}
      <div className="grid grid-cols-1 min-[360px]:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="min-w-0 rounded-2xl bg-gradient-to-br from-amber-500 to-orange-500 text-white p-3.5 sm:p-4 shadow-sm">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-amber-50/95">
            {t('expenses.overview.todayLabel')}
          </div>
          <MoneyText
            value={fmtMoney(overviewSnapshots.todayRep.totalExpenses)}
            size="kpi"
            className="mt-1 font-extrabold text-white"
          />
          <div className="mt-0.5 text-[11px] text-amber-50/90">
            {fmtNum(overviewSnapshots.todayRep.expenseCount)} {t('expenses.exports.countLabel')}
          </div>
        </div>
        <div className="min-w-0 rounded-2xl bg-gradient-to-br from-violet-600 to-purple-600 text-white p-3.5 sm:p-4 shadow-sm">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-violet-100">
            {t('expenses.overview.weekLabel')}
          </div>
          <MoneyText
            value={fmtMoney(overviewSnapshots.weekRep.totalExpenses)}
            size="kpi"
            className="mt-1 font-extrabold text-white"
          />
          <div className="mt-0.5 text-[11px] text-violet-100/90">
            {fmtNum(overviewSnapshots.weekRep.expenseCount)} {t('expenses.exports.countLabel')}
          </div>
        </div>
        <div className="min-w-0 rounded-2xl bg-gradient-to-br from-teal-600 to-emerald-600 text-white p-3.5 sm:p-4 shadow-sm">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-teal-100">
            {t('expenses.overview.monthLabel')}
          </div>
          <MoneyText
            value={fmtMoney(overviewSnapshots.monthRep.totalExpenses)}
            size="kpi"
            className="mt-1 font-extrabold text-white"
          />
          <div className="mt-0.5 text-[11px] text-teal-100/90">
            {overviewSnapshots.monthRep.expenseChangePct !== null
              ? `${overviewSnapshots.monthRep.expenseChangePct > 0 ? '+' : ''}${overviewSnapshots.monthRep.expenseChangePct}% vs prev`
              : `${fmtNum(overviewSnapshots.monthRep.expenseCount)} ${t('expenses.exports.countLabel')}`}
          </div>
        </div>
        <div className="min-w-0 rounded-2xl bg-gradient-to-br from-slate-800 to-slate-900 text-white p-3.5 sm:p-4 shadow-sm">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-300">
            {t('expenses.overview.totalLabel')}
          </div>
          <MoneyText
            value={fmtMoney(overviewSnapshots.allTimeTotal)}
            size="kpi"
            className="mt-1 font-extrabold text-white"
          />
          <div className="mt-0.5 text-[11px] text-slate-300">
            {fmtNum(expenses.length)} {t('expenses.exports.countLabel')}
          </div>
        </div>
      </div>

      {/* Daily / Weekly / Monthly / Custom Report Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1">
            {(['daily', 'weekly', 'monthly', 'custom'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setReportPeriod(p)}
                className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                  reportPeriod === p
                    ? 'bg-[#8B5CF6] text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {t(`expenses.reports.${p}`)}
              </button>
            ))}
          </div>
          {reportPeriod === 'custom' && (
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                aria-label={t('expenses.filters.fromDate')}
                value={customStartDate}
                onChange={(e) => setCustomStartDate(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-mono"
              />
              <span className="text-xs text-slate-400">→</span>
              <input
                type="date"
                aria-label={t('expenses.filters.toDate')}
                value={customEndDate}
                onChange={(e) => setCustomEndDate(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-mono"
              />
            </div>
          )}
        </div>
        <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
          {periodReport.startDateIso === periodReport.endDateIso
            ? fmtDate(periodReport.startDateIso)
            : `${fmtDate(periodReport.startDateIso)} — ${fmtDate(periodReport.endDateIso)}`}
          {periodReport.expenseChangePct !== null && (
            <span
              className={`ms-2 font-semibold ${
                periodReport.expenseChangePct > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'
              }`}
            >
              ({periodReport.expenseChangePct > 0 ? '+' : ''}
              {periodReport.expenseChangePct}%)
            </span>
          )}
        </div>
      </div>

      {/* Income vs Operating Expenses vs Inventory Purchases vs COGS vs Net Profit */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3">
        <ModuleStatCard
          module="finance"
          icon={TrendingUp}
          label={t('expenses.reports.incomeLabel')}
          value={fmtMoney(periodReport.totalIncome)}
          isMoney
          subtext={`${fmtNum(periodReport.salesCount)} ${t('nav.sales')}`}
        />
        <ModuleStatCard
          module="finance"
          icon={TrendingDown}
          label={t('expenses.reports.operatingLabel')}
          value={fmtMoney(periodReport.operatingExpenses)}
          isMoney
          subtext={`${fmtNum(periodReport.operatingCount)} · ${periodReport.majorOperatingCategory ? t(`expenses.categories.${periodReport.majorOperatingCategory.category}`) : '—'}`}
        />
        <ModuleStatCard
          module="finance"
          icon={Receipt}
          label={t('expenses.reports.inventoryPurchasesLabel')}
          value={fmtMoney(periodReport.inventoryPurchases)}
          isMoney
          subtext={`${fmtNum(periodReport.inventoryPurchaseCount)} · excl. from profit`}
        />
        <ModuleStatCard
          module="finance"
          icon={Wallet}
          label={t('expenses.reports.cogsLabel')}
          value={periodReport.costReliability === 'missing' ? '—' : fmtMoney(periodReport.salesCogs)}
          isMoney={periodReport.costReliability !== 'missing'}
          subtext={
            periodReport.costReliability === 'missing'
              ? `${periodReport.salesWithMissingCost} missing cost`
              : `${fmtNum(periodReport.salesCount)} sales`
          }
        />
        <ModuleStatCard
          module="finance"
          icon={CheckCircle2}
          label={t('expenses.reports.netProfitLabel')}
          value={
            periodReport.estimatedNetProfit === null
              ? '—'
              : fmtMoney(periodReport.estimatedNetProfit)
          }
          isMoney={periodReport.estimatedNetProfit !== null}
          subtext={
            periodReport.costReliability === 'missing'
              ? t('expenses.reports.missingCostNote')
              : periodReport.majorOperatingCategory
                ? `${t('expenses.reports.majorCategory')}: ${t(`expenses.categories.${periodReport.majorOperatingCategory.category}`)}`
                : undefined
          }
        />
      </div>

      {/* Explicit Accounting Integrity Notice */}
      {(periodReport.inventoryPurchases > 0 || periodReport.costReliability === 'missing') && (
        <div className="p-3 rounded-xl border border-violet-200 dark:border-violet-900/60 bg-violet-50/50 dark:bg-violet-950/20 text-xs text-slate-700 dark:text-slate-300 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            {periodReport.inventoryPurchases > 0 && <p>{t('expenses.reports.noDoubleCountNote')}</p>}
            {periodReport.costReliability === 'missing' && (
              <p className="text-amber-700 dark:text-amber-300 font-medium">
                {t('expenses.reports.missingCostNote')}
              </p>
            )}
          </div>
        </div>
      )}

      {/* Monthly Expense Budget Tracker */}
      {smartAlertEvaluation?.budgetStatus.monthlyBudget &&
        smartAlertEvaluation.budgetStatus.monthlyBudget > 0 && (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {smartAlertEvaluation.budgetStatus.isBudgetExceeded ? (
                  <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                )}
                <span className="text-xs font-semibold text-[#101B35] dark:text-slate-100">
                  {t('smartAlerts.obligations.monthlyBudgetTitle')} ({smartAlertEvaluation.budgetStatus.monthKey})
                </span>
              </div>
              <div className="flex items-center gap-2 text-xs font-mono-tabular">
                <span className="font-semibold text-[#101B35] dark:text-slate-100">
                  {fmtMoney(smartAlertEvaluation.budgetStatus.currentMonthExpenses)} /{' '}
                  {fmtMoney(smartAlertEvaluation.budgetStatus.monthlyBudget)}
                </span>
                <StatusBadge
                  tone={
                    smartAlertEvaluation.budgetStatus.isBudgetExceeded
                      ? 'danger'
                      : smartAlertEvaluation.budgetStatus.isBudgetApproaching
                        ? 'warning'
                        : 'purple'
                  }
                >
                  {t('smartAlerts.obligations.budgetUsed', {
                    pct: (smartAlertEvaluation.budgetStatus.budgetUtilizationPct ?? 0).toFixed(0),
                  })}
                </StatusBadge>
              </div>
            </div>
            <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full transition-all ${
                  smartAlertEvaluation.budgetStatus.isBudgetExceeded
                    ? 'bg-rose-600'
                    : smartAlertEvaluation.budgetStatus.isBudgetApproaching
                      ? 'bg-amber-500'
                      : 'bg-[#8B5CF6]'
                }`}
                style={{
                  width: `${Math.min(100, Math.max(0, smartAlertEvaluation.budgetStatus.budgetUtilizationPct ?? 0))}%`,
                }}
              />
            </div>
          </div>
        )}

      {/* Major Category Breakdown, Period Trend & 6-Month Income vs Expenses */}
      {!workspaceDataLoading && (expenses.length > 0 || sales.length > 0) && (
        <div className="space-y-4">
          {periodReport.expenseCount > 0 && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <ModuleBarDistributionChart
                module="finance"
                title={t('expenses.reports.majorCategory')}
                subtitle={fmtMoney(periodReport.totalExpenses)}
                items={categoryChartItems}
                emptyText={t('common.noData')}
              />
              <ModuleSparkBars
                module="finance"
                title={`${t(`expenses.reports.${reportPeriod}`)} · ${t('expenses.title')}`}
                totalLabel={fmtMoney(periodReport.totalExpenses)}
                points={trendChartPoints}
                emptyText={t('common.noData')}
              />
            </div>
          )}

          {/* 6-Month Income vs Operating Expenses Trend */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                {t('expenses.reports.monthlyTrendTitle')}
              </h3>
              <div className="flex items-center gap-3 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" />
                  {t('expenses.reports.incomeShort')}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-violet-600" />
                  {t('expenses.reports.operatingShort')}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" />
                  {t('expenses.reports.stockShort')}
                </span>
              </div>
            </div>
            {(() => {
              const maxBar = Math.max(
                1,
                ...monthlyTrend.map((m) =>
                  Math.max(m.income, m.operatingExpenses, m.inventoryPurchases),
                ),
              );
              return (
                <div className="grid grid-cols-6 gap-2 sm:gap-3 pt-2 items-end h-36">
                  {monthlyTrend.map((m) => (
                    <div key={m.monthKey} className="flex flex-col items-center gap-1.5 h-full justify-end">
                      <div className="w-full flex items-end justify-center gap-1 flex-1">
                        <div
                          title={`${m.label} · ${t('expenses.reports.incomeShort')}: ${fmtMoney(m.income)}`}
                          className="w-2.5 sm:w-3.5 rounded-t bg-emerald-500 transition-all"
                          style={{ height: `${m.income > 0 ? Math.max(6, (m.income / maxBar) * 100) : 2}%` }}
                        />
                        <div
                          title={`${m.label} · ${t('expenses.reports.operatingShort')}: ${fmtMoney(m.operatingExpenses)}`}
                          className="w-2.5 sm:w-3.5 rounded-t bg-violet-600 transition-all"
                          style={{ height: `${m.operatingExpenses > 0 ? Math.max(6, (m.operatingExpenses / maxBar) * 100) : 2}%` }}
                        />
                        {m.inventoryPurchases > 0 && (
                          <div
                            title={`${m.label} · ${t('expenses.reports.stockShort')}: ${fmtMoney(m.inventoryPurchases)}`}
                            className="w-2 sm:w-3 rounded-t bg-amber-500 transition-all"
                            style={{ height: `${Math.max(6, (m.inventoryPurchases / maxBar) * 100)}%` }}
                          />
                        )}
                      </div>
                      <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        {m.label}
                      </span>
                    </div>
                  ))}
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Advanced Filters Bar */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('common.search')}
              className="w-full ps-9 pe-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]"
            />
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as 'all' | ExpenseCategory)}
            className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium"
          >
            <option value="all">
              {t('expenses.category')}: {t('common.all')}
            </option>
            {ALL_EXPENSE_FILTER_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {t(`expenses.categories.${cat}`)}
              </option>
            ))}
          </select>
          <select
            value={methodFilter}
            onChange={(e) => setMethodFilter(e.target.value as 'all' | ExpensePaymentMethod)}
            className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium"
          >
            <option value="all">{t('expenses.filters.allMethods')}</option>
            {EXPENSE_PAYMENT_METHOD_OPTIONS.map((m) => (
              <option key={m} value={m}>
                {resolvePaymentMethodLabel(m)}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | ExpensePaymentStatus)}
            className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium"
          >
            <option value="all">{t('expenses.filters.allStatuses')}</option>
            <option value="paid">{t('smartAlerts.obligations.statusPaid')}</option>
            <option value="pending">{t('smartAlerts.obligations.statusPending')}</option>
            <option value="unpaid">{t('smartAlerts.obligations.statusUnpaid')}</option>
          </select>
          <input
            type="date"
            aria-label={t('expenses.filters.fromDate')}
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-mono"
          />
          <input
            type="date"
            aria-label={t('expenses.filters.toDate')}
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-mono"
          />
          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setCategoryFilter('all');
                setMethodFilter('all');
                setStatusFilter('all');
                setFromDate('');
                setToDate('');
              }}
              className="px-3 py-2 rounded-lg text-xs font-medium text-violet-700 dark:text-violet-300 hover:bg-violet-50 dark:hover:bg-slate-800"
            >
              {t('expenses.filters.clearFilters')}
            </button>
          )}
        </div>

        <div className="flex items-center justify-between text-xs text-slate-500">
          <span>
            {fmtNum(filteredExpenses.length)} / {fmtNum(expenses.length)}
          </span>
          <span className="text-sm font-mono-tabular font-semibold text-[#101B35] dark:text-slate-100">
            {t('common.amount')}:{' '}
            <span className="text-violet-700 dark:text-violet-400">{fmtMoney(totalFiltered)}</span>
          </span>
        </div>
      </div>

      {workspaceDataLoading ? (
        <TableSkeleton rows={6} />
      ) : filteredExpenses.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center space-y-4">
          <p className="text-sm text-slate-500 dark:text-slate-400">{t('common.noData')}</p>
          <div className="flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={openCreate}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold ${financeTheme.primaryBtn}`}
            >
              <Plus className="w-4 h-4" />
              {t('expenses.addExpense')}
            </button>
            <button
              type="button"
              onClick={() => setScanModalOpen(true)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-semibold ${financeTheme.softBtn}`}
            >
              <Camera className="w-3.5 h-3.5" />
              {t('expenses.scan.btn')}
            </button>
            <button
              type="button"
              onClick={() => setVoiceModalOpen(true)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-semibold ${financeTheme.softBtn}`}
            >
              <Mic className="w-3.5 h-3.5" />
              {t('expenses.voice.btn')}
            </button>
          </div>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-[0_1px_3px_rgba(16,27,53,0.03)]">
          {/* Mobile-First Card List View */}
          <div className="md:hidden divide-y divide-slate-200 dark:divide-slate-800">
            {pagedExpenses.map((e) => {
              const payStatus = e.paymentStatus || 'paid';
              const isOverdue =
                payStatus !== 'paid' && Boolean(e.dueDate && e.dueDate.slice(0, 10) < todayBizDate);
              return (
                <div key={e.id} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="text-sm font-semibold text-[#101B35] dark:text-slate-100 flex flex-wrap items-center gap-1.5">
                        <span className="truncate">{e.title}</span>
                        {e.inputSource === 'receipt_scan' && <Camera className="w-3.5 h-3.5 text-violet-500 shrink-0" />}
                        {e.inputSource === 'voice' && <Mic className="w-3.5 h-3.5 text-violet-500 shrink-0" />}
                        {pendingRecordIds.has(e.id) && (
                          <StatusBadge tone="warning">{t('offline.pendingSyncBadge')}</StatusBadge>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                        <span>{fmtDate(e.expenseDate)}{e.expenseTime ? ` · ${e.expenseTime}` : ''}</span>
                        <span>·</span>
                        <span>{resolvePaymentMethodLabel(e.paymentMethod)}</span>
                        {e.vendor && (
                          <>
                            <span>·</span>
                            <span className="truncate max-w-[140px]">{e.vendor}</span>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="text-end shrink-0">
                      <div className="text-base font-display font-extrabold font-mono-tabular text-[#101B35] dark:text-white">
                        {fmtMoney(e.amount, e.currency)}
                      </div>
                      <StatusBadge tone="purple">{resolveCategoryLabel(e)}</StatusBadge>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <StatusBadge tone={payStatus === 'paid' ? 'success' : isOverdue ? 'danger' : 'warning'}>
                      {payStatus === 'paid'
                        ? t('smartAlerts.obligations.statusPaid')
                        : payStatus === 'pending'
                          ? t('smartAlerts.obligations.statusPending')
                          : t('smartAlerts.obligations.statusUnpaid')}
                    </StatusBadge>
                    <div className="flex items-center gap-1">
                      {e.receiptUrl && (
                        <button
                          type="button"
                          onClick={() => setViewingReceipt({ url: e.receiptUrl!, title: e.title })}
                          className="p-2 rounded-lg text-violet-600 dark:text-violet-400 hover:bg-violet-50 dark:hover:bg-slate-800"
                          title={t('expenses.receipt.viewReceipt')}
                        >
                          <ImageIcon className="w-4 h-4" />
                        </button>
                      )}
                      {payStatus !== 'paid' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleQuickMarkPaid(e)}
                          className="px-2.5 min-h-[34px] rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold disabled:opacity-50"
                        >
                          {t('smartAlerts.debtMonitor.markPaidBtn')}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openEdit(e)}
                        className="p-2 rounded-lg text-slate-500 hover:text-violet-700 hover:bg-violet-50 dark:hover:bg-slate-800"
                        title={t('common.edit')}
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(e)}
                        className="p-2 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-slate-800"
                        title={t('common.delete')}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-violet-50/50 dark:bg-slate-800/60 text-xs text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="text-start py-3 px-4 font-semibold">{t('common.date')}</th>
                  <th className="text-start py-3 px-4 font-semibold">{t('expenses.expenseTitle')}</th>
                  <th className="text-start py-3 px-4 font-semibold">{t('expenses.category')}</th>
                  <th className="text-start py-3 px-4 font-semibold">{t('smartAlerts.obligations.paymentStatusLabel')}</th>
                  <th className="text-end py-3 px-4 font-semibold">{t('common.amount')}</th>
                  <th className="text-end py-3 px-4 font-semibold">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {pagedExpenses.map((e) => {
                  const payStatus = e.paymentStatus || 'paid';
                  const isOverdue =
                    payStatus !== 'paid' && Boolean(e.dueDate && e.dueDate.slice(0, 10) < todayBizDate);
                  const isHighlighted = Boolean(highlightId && e.id === highlightId);
                  return (
                    <tr
                      key={e.id}
                      className={`transition-colors ${
                        isHighlighted
                          ? 'bg-violet-50/80 dark:bg-violet-950/30 ring-1 ring-inset ring-[#8B5CF6]/40'
                          : 'hover:bg-violet-50/30 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="py-3 px-4 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        <div>
                          {fmtDate(e.expenseDate)}
                          {e.expenseTime ? (
                            <span className="ms-1.5 text-[11px] font-mono text-slate-400">{e.expenseTime}</span>
                          ) : null}
                        </div>
                        {e.dueDate && (
                          <div className="text-[11px] font-mono-tabular text-slate-400">
                            {t('smartAlerts.obligations.dueDateLabel')}: {fmtDate(e.dueDate)}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-[#101B35] dark:text-slate-100 flex flex-wrap items-center gap-2">
                          <span>{e.title}</span>
                          {e.inputSource === 'receipt_scan' && (
                            <span title="Receipt Scan AI" className="text-violet-600 dark:text-violet-400">
                              <Camera className="w-3.5 h-3.5" />
                            </span>
                          )}
                          {e.inputSource === 'voice' && (
                            <span title="Voice Entry" className="text-violet-600 dark:text-violet-400">
                              <Mic className="w-3.5 h-3.5" />
                            </span>
                          )}
                          {pendingRecordIds.has(e.id) && (
                            <StatusBadge tone="warning">{t('offline.pendingSyncBadge')}</StatusBadge>
                          )}
                        </div>
                        {(e.vendor || e.reference) && (
                          <div className="text-xs text-slate-500">
                            {[e.vendor, e.reference].filter(Boolean).join(' · ')}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge tone="purple">{resolveCategoryLabel(e)}</StatusBadge>
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusBadge
                            tone={payStatus === 'paid' ? 'success' : isOverdue ? 'danger' : 'warning'}
                          >
                            {isOverdue ? (
                              <AlertTriangle className="w-3 h-3" />
                            ) : payStatus === 'paid' ? (
                              <CheckCircle2 className="w-3 h-3" />
                            ) : (
                              <Clock className="w-3 h-3" />
                            )}
                            {payStatus === 'paid'
                              ? t('smartAlerts.obligations.statusPaid')
                              : payStatus === 'pending'
                                ? t('smartAlerts.obligations.statusPending')
                                : t('smartAlerts.obligations.statusUnpaid')}
                          </StatusBadge>
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            · {resolvePaymentMethodLabel(e.paymentMethod)}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-end font-mono-tabular font-semibold text-[#101B35] dark:text-slate-100">
                        {fmtMoney(e.amount, e.currency)}
                      </td>
                      <td className="py-3 px-4 text-end">
                        <div className="inline-flex items-center gap-1">
                          {e.receiptUrl && (
                            <button
                              type="button"
                              onClick={() => setViewingReceipt({ url: e.receiptUrl!, title: e.title })}
                              className="p-1.5 rounded-lg text-violet-600 dark:text-violet-400 hover:bg-violet-50 dark:hover:bg-slate-800 transition-colors"
                              title={t('expenses.receipt.viewReceipt')}
                            >
                              <ImageIcon className="w-4 h-4" />
                            </button>
                          )}
                          {payStatus !== 'paid' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleQuickMarkPaid(e)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold disabled:opacity-50"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              <span>{t('smartAlerts.debtMonitor.markPaidBtn')}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEdit(e)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-violet-700 dark:hover:text-violet-300 hover:bg-violet-50 dark:hover:bg-slate-800 transition-colors"
                            title={t('common.edit')}
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(e)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-slate-800 transition-colors"
                            title={t('common.delete')}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {totalExpensePages > 1 && (
            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-300">
              <span className="font-mono-tabular">
                {t('common.pageOf', { page: safeExpensePage, total: totalExpensePages })} · {fmtNum(filteredExpenses.length)}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safeExpensePage <= 1}
                  onClick={() => setExpensesPage((p) => Math.max(1, p - 1))}
                  className="px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {t('common.previousPage')}
                </button>
                <button
                  type="button"
                  disabled={safeExpensePage >= totalExpensePages}
                  onClick={() => setExpensesPage((p) => Math.min(totalExpensePages, p + 1))}
                  className="px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {t('common.nextPage')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Add / Edit Expense Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xl my-auto">
            <div className={`h-1 w-full ${financeTheme.topBarClass}`} />
            <div className="p-6 max-h-[88vh] overflow-y-auto">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-display font-semibold text-[#101B35] dark:text-white">
                  {editingExpense
                    ? t('expenses.editExpense')
                    : form.watch('category') === 'tax_payment'
                      ? t('expenses.recordTaxPayment')
                      : t('expenses.addExpense')}
                </h2>
                <button
                  type="button"
                  disabled={busy || receiptUploading}
                  onClick={() => setModalOpen(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-40"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {aiDraftReview && (
                <div className="mb-4 p-3 rounded-lg bg-violet-50 dark:bg-violet-950/40 border border-violet-200 dark:border-violet-800 text-xs text-violet-800 dark:text-violet-200 flex items-center gap-2">
                  <Sparkles className="w-4 h-4 shrink-0" />
                  <span>{t('expenses.scan.confirmNotice')}</span>
                </div>
              )}

              {formError && (
                <div className="mb-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 space-y-2">
                  <p>{formError}</p>
                  {receiptUploadError && pendingReceiptFile && (
                    <button
                      type="button"
                      disabled={busy || receiptUploading}
                      onClick={() => void performSave(form.getValues(), true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white dark:bg-slate-900 border border-red-300 dark:border-red-800 text-red-700 dark:text-red-200 font-semibold hover:bg-red-50 dark:hover:bg-red-950/60 disabled:opacity-50"
                    >
                      {t('expenses.receipt.saveWithoutReceipt')}
                    </button>
                  )}
                </div>
              )}

              <form onSubmit={form.handleSubmit(handleSave)} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {form.watch('category') === 'tax_payment'
                        ? t('expenses.taxAmount')
                        : t('common.amount')}
                    </label>
                    <CurrencyInput
                      allowDecimals
                      allowZero={false}
                      currencyPrefix={activeBusiness.currency}
                      value={form.watch('amount') || ''}
                      hasError={Boolean(form.formState.errors.amount)}
                      onValueChange={(val) =>
                        form.setValue('amount', val === '' ? 0 : val, { shouldValidate: true })
                      }
                    />
                    {form.formState.errors.amount && (
                      <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('expenses.category')}</label>
                    <select
                      {...form.register('category', {
                        onChange: (e) => {
                          if (e.target.value === 'tax_payment' || e.target.value === 'taxes') {
                            form.setValue('obligationType', 'tax');
                          }
                        },
                      })}
                      className="w-full min-h-[48px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]"
                    >
                      {EXPENSE_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {t(`expenses.categories.${cat}`)}
                        </option>
                      ))}
                      {editingExpense && !EXPENSE_CATEGORIES.includes(editingExpense.category) && (
                        <option value={editingExpense.category}>
                          {t(`expenses.categories.${editingExpense.category}`)}
                        </option>
                      )}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium mb-1">
                    {form.watch('category') === 'tax_payment'
                      ? t('expenses.taxDescription')
                      : t('expenses.expenseTitle')}
                  </label>
                  <input
                    type="text"
                    placeholder={
                      form.watch('category') === 'tax_payment'
                        ? t('expenses.taxDescriptionPlaceholder')
                        : undefined
                    }
                    {...form.register('title')}
                    className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]"
                  />
                  {form.formState.errors.title && (
                    <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                  )}
                </div>

                {/* Optional Custom Category Tag */}
                {customCategories.length > 0 && (
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {t('expenses.customCategories.pickerLabel')} ({t('common.optional')})
                    </label>
                    <select
                      {...form.register('customCategoryLabel')}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                    >
                      <option value="">{t('expenses.customCategories.noneOption')}</option>
                      {customCategories.map((c) => (
                        <option key={c.id} value={c.name}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('sales.paymentMethod')}</label>
                    <select
                      {...form.register('paymentMethod')}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                    >
                      {EXPENSE_PAYMENT_METHOD_OPTIONS.map((m) => (
                        <option key={m} value={m}>
                          {resolvePaymentMethodLabel(m)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {form.watch('category') === 'tax_payment'
                        ? t('expenses.paymentDate')
                        : t('common.date')}
                    </label>
                    <input
                      type="date"
                      {...form.register('expenseDate')}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {t('expenses.timeLabel')} ({t('common.optional')})
                    </label>
                    <input
                      type="time"
                      {...form.register('expenseTime')}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {t('expenses.vendor')} ({t('common.optional')})
                    </label>
                    <input
                      type="text"
                      list="expenses-vendors-list"
                      {...form.register('vendor')}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                    />
                    <datalist id="expenses-vendors-list">
                      {suppliers.map((s) => (
                        <option key={s.id} value={s.name} />
                      ))}
                    </datalist>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {t('expenses.reference')} ({t('common.optional')})
                    </label>
                    <input
                      type="text"
                      {...form.register('reference')}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {t('smartAlerts.obligations.paymentStatusLabel')}
                    </label>
                    <select
                      {...form.register('paymentStatus')}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                    >
                      <option value="paid">{t('smartAlerts.obligations.statusPaid')}</option>
                      <option value="pending">{t('smartAlerts.obligations.statusPending')}</option>
                      <option value="unpaid">{t('smartAlerts.obligations.statusUnpaid')}</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {t('smartAlerts.obligations.typeLabel')}
                    </label>
                    <select
                      {...form.register('obligationType')}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                    >
                      <option value="other">{t('smartAlerts.obligations.types.other')}</option>
                      <option value="rent">{t('smartAlerts.obligations.types.rent')}</option>
                      <option value="loan">{t('smartAlerts.obligations.types.loan')}</option>
                      <option value="supplier">{t('smartAlerts.obligations.types.supplier')}</option>
                      <option value="tax">{t('smartAlerts.obligations.types.tax')}</option>
                      <option value="utility">{t('smartAlerts.obligations.types.utility')}</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {t('smartAlerts.obligations.dueDateLabel')} ({t('common.optional')})
                    </label>
                    <input
                      type="date"
                      {...form.register('dueDate')}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono"
                    />
                  </div>
                </div>

                {/* Optional Receipt Image Upload */}
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {t('expenses.receipt.title')} ({t('common.optional')})
                  </label>
                  <input
                    ref={receiptInputRef}
                    type="file"
                    accept={ALLOWED_RECEIPT_MIME_TYPES.join(',')}
                    capture="environment"
                    className="hidden"
                    onChange={(e) => handleReceiptFilePick(e.target.files?.[0] || null)}
                  />
                  {receiptPreviewLocal || receiptUrl ? (
                    <div className="flex items-center gap-3 p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50">
                      <img
                        src={receiptPreviewLocal || receiptUrl}
                        alt={t('expenses.receipt.previewAlt')}
                        className="w-14 h-14 rounded object-cover border border-slate-200 dark:border-slate-700"
                      />
                      <div className="flex-1 min-w-0 text-xs">
                        <p className="font-medium text-[#101B35] dark:text-slate-100 truncate">
                          {pendingReceiptFile?.name || t('expenses.receipt.title')}
                        </p>
                        {receiptUploading && (
                          <p className="text-violet-600 flex items-center gap-1 mt-0.5">
                            <Loader2 className="w-3 h-3 animate-spin" />
                            {t('expenses.receipt.uploading')}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={handleRemoveReceipt}
                        className="px-2.5 py-1 rounded text-xs text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                      >
                        {t('expenses.receipt.remove')}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => receiptInputRef.current?.click()}
                      className="w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-violet-50/40 dark:hover:bg-slate-800"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      {t('expenses.receipt.attach')}
                    </button>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium mb-1">
                    {t('common.notes')} ({t('common.optional')})
                  </label>
                  <textarea
                    rows={2}
                    {...form.register('notes')}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    disabled={busy || receiptUploading}
                    onClick={() => setModalOpen(false)}
                    className="px-4 min-h-[44px] py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium disabled:opacity-40"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={busy || receiptUploading}
                    className={`inline-flex items-center justify-center gap-2 px-5 min-h-[44px] py-2 rounded-lg text-sm font-semibold disabled:opacity-60 ${financeTheme.primaryBtn}`}
                  >
                    {busy || receiptUploading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>
                          {receiptUploading ? t('expenses.receipt.uploading') : t('expenses.savingLabel')}
                        </span>
                      </>
                    ) : (
                      t('common.save')
                    )}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      <ExpenseReceiptScanModal
        open={scanModalOpen}
        businessId={activeBusiness.id}
        currency={activeBusiness.currency}
        language={langCode}
        todayBizDate={todayBizDate}
        fmtMoney={(amt, cur) => fmtMoney(amt, (cur as typeof activeBusiness.currency) || activeBusiness.currency)}
        onClose={() => setScanModalOpen(false)}
        onConfirmDraft={(draft, file) => applyAiDraftToForm(draft, file)}
      />

      <ExpenseVoiceModal
        open={voiceModalOpen}
        businessId={activeBusiness.id}
        currency={activeBusiness.currency}
        language={langCode}
        todayBizDate={todayBizDate}
        fmtMoney={(amt, cur) => fmtMoney(amt, (cur as typeof activeBusiness.currency) || activeBusiness.currency)}
        onClose={() => setVoiceModalOpen(false)}
        onConfirmDraft={(draft) => applyAiDraftToForm(draft, null)}
      />

      <ExpenseAuditDrawer
        open={auditOpen}
        logs={auditLogs}
        fmtDate={(v) => {
          if (typeof v === 'string' && v.length >= 10) return fmtDate(v);
          if (v && typeof v === 'object' && 'toDate' in v && typeof (v as { toDate?: unknown }).toDate === 'function') {
            return fmtDate((v as { toDate: () => Date }).toDate().toISOString().slice(0, 10));
          }
          return '';
        }}
        onClose={() => setAuditOpen(false)}
      />

      <ExpenseReceiptViewerModal
        url={viewingReceipt?.url || null}
        title={viewingReceipt?.title}
        onClose={() => setViewingReceipt(null)}
      />

      {/* Custom Categories Manager Modal */}
      {customCatsOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl overflow-hidden">
            <div className={`h-1 w-full ${financeTheme.topBarClass}`} />
            <div className="p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Tag className="w-4 h-4 text-violet-600" />
                  <h2 className="text-base font-display font-semibold text-[#101B35] dark:text-white">
                    {t('expenses.customCategories.title')}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setCustomCatsOpen(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  maxLength={60}
                  value={newCustomCatName}
                  onChange={(e) => setNewCustomCatName(e.target.value)}
                  placeholder={t('expenses.customCategories.placeholder')}
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                />
                <button
                  type="button"
                  disabled={customCatBusy || !newCustomCatName.trim()}
                  onClick={() => void handleCreateCustomCategory()}
                  className={`px-3.5 py-2 rounded-lg text-xs font-semibold disabled:opacity-50 ${financeTheme.primaryBtn}`}
                >
                  {customCatBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : t('expenses.customCategories.addBtn')}
                </button>
              </div>
              <div className="max-h-60 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
                {customCategories.length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-6">
                    {t('expenses.customCategories.empty')}
                  </p>
                ) : (
                  customCategories.map((c) => (
                    <div key={c.id} className="py-2.5 flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-[#101B35] dark:text-slate-100">
                        {c.name}
                      </span>
                      <button
                        type="button"
                        disabled={customCatBusy}
                        onClick={() => void handleDeleteCustomCategory(c.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-slate-800"
                        title={t('common.delete')}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(duplicateConfirmValues)}
        title={t('expenses.duplicate.title')}
        description={t('expenses.duplicate.description', { match: duplicateMatchLabel })}
        confirmLabel={t('expenses.duplicate.saveAnyway')}
        cancelLabel={t('common.cancel')}
        busy={busy}
        onConfirm={() => {
          if (duplicateConfirmValues) {
            void performSave(duplicateConfirmValues);
          }
        }}
        onCancel={() => setDuplicateConfirmValues(null)}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`${t('common.delete')} ${deleteTarget?.title || ''}?`}
        description={t('expenses.subtitle')}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        busy={busy}
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
