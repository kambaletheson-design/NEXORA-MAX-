import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { FEATURE_FLAGS } from '../../config/featureFlags';
import {
  AlertTriangle,
  Brain,
  Camera,
  CheckCircle2,
  FileText,
  GitMerge,
  Loader2,
  MessageCircle,
  Plus,
  ScanLine,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { generateEntityId } from '../../lib/format';
import { MoneyText } from '../ui/MoneyText';
import { requestNexoraAiChat } from '../../lib/aiClient';
import {
  commitScannedInventoryBatch,
  compressImageForScanner,
  scanInventoryImagesWithAi,
  type CompressedScannerPage,
  type ScannerCommitResult,
} from '../../lib/smartScannerClient';
import {
  buildScannerComparisonBrief,
  buildScannerContextForAiChat,
  computeScannerReviewSummary,
  matchScannedProductsWithInventory,
  validateScannerSaveReadiness,
  type ScannedDocumentSummary,
  type ScannedProductDraft,
  type ScannerDocumentType,
  type ScannerMergeAction,
} from '../../../shared/smartScannerEngine';
import { evaluateProductExpiry } from '../../../shared/expiryEngine';
import { AiFormattedMessage } from '../ai/AiFormattedMessage';
import {
  WhatsAppDispatchModal,
  type WhatsAppDispatchModalConfig,
} from '../whatsapp/WhatsAppDispatchModal';

type ScannerStage = 'capture' | 'scanning' | 'review' | 'done';
type ReviewFilter = 'all' | 'attention' | 'duplicates' | 'missing_price' | 'new';

interface AiSmartScannerModalProps {
  open: boolean;
  onClose: () => void;
  onImported?: (result: ScannerCommitResult) => void;
  onViewInventory?: () => void;
  onOpenBusinessBrainChat?: (prompt: string, contextText: string) => void;
}

const DOC_TYPES: ScannerDocumentType[] = [
  'unknown',
  'product_package',
  'handwritten_list',
  'printed_list',
  'supplier_invoice',
  'purchase_receipt',
  'stock_count_sheet',
];

const MAX_PAGES = 6;

function formatKb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function AiSmartScannerModal({
  open,
  onClose,
  onImported,
  onViewInventory,
  onOpenBusinessBrainChat,
}: AiSmartScannerModalProps) {
  const { t } = useTranslation();
  const {
    user,
    profile,
    activeBusiness,
    products,
    fmtMoney,
    fmtNum,
    language,
  } = useAuth();

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const addMoreCameraRef = useRef<HTMLInputElement | null>(null);
  const addMoreUploadRef = useRef<HTMLInputElement | null>(null);

  const [stage, setStage] = useState<ScannerStage>('capture');
  const [pages, setPages] = useState<CompressedScannerPage[]>([]);
  const [docTypeHint, setDocTypeHint] = useState<ScannerDocumentType>('unknown');
  const [sourceLabelInput, setSourceLabelInput] = useState('');
  const [compressing, setCompressing] = useState(false);
  const [scanStepText, setScanStepText] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [docSummary, setDocSummary] = useState<ScannedDocumentSummary | null>(null);
  const [draftItems, setDraftItems] = useState<ScannedProductDraft[]>([]);
  const [filter, setFilter] = useState<ReviewFilter>('all');

  const [saving, setSaving] = useState(false);
  const [saveProgress, setSaveProgress] = useState<{ done: number; total: number }>({
    done: 0,
    total: 0,
  });
  const [commitResult, setCommitResult] = useState<ScannerCommitResult | null>(null);

  const [brainPanelOpen, setBrainPanelOpen] = useState(false);
  const [brainAnswer, setBrainAnswer] = useState<string | null>(null);
  const [brainLoading, setBrainLoading] = useState(false);
  const [brainError, setBrainError] = useState<string | null>(null);
  const [waShareConfig, setWaShareConfig] = useState<WhatsAppDispatchModalConfig | null>(null);

  const businessId = activeBusiness?.id || '';
  const currency = activeBusiness?.currency || 'TZS';

  const resetAll = () => {
    setStage('capture');
    setPages([]);
    setDocTypeHint('unknown');
    setSourceLabelInput('');
    setCompressing(false);
    setScanStepText('');
    setErrorMsg(null);
    setDocSummary(null);
    setDraftItems([]);
    setFilter('all');
    setSaving(false);
    setSaveProgress({ done: 0, total: 0 });
    setCommitResult(null);
    setBrainPanelOpen(false);
    setBrainAnswer(null);
    setBrainError(null);
    setBrainLoading(false);
    setWaShareConfig(null);
  };

  // Strict business isolation: reset session whenever activeBusiness changes
  useEffect(() => {
    resetAll();
  }, [businessId]);

  // Re-match duplicates cleanly whenever inventory updates while reviewing
  useEffect(() => {
    if (!businessId || draftItems.length === 0) return;
    setDraftItems((prev) => matchScannedProductsWithInventory(prev, products, businessId));
    // Only re-run when product count or active business changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products.length, businessId]);

  // Close with Escape when idle
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving && stage !== 'scanning') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, saving, stage]);

  const summary = useMemo(
    () => computeScannerReviewSummary(draftItems, products, businessId),
    [draftItems, products, businessId],
  );

  const validation = useMemo(
    () => validateScannerSaveReadiness(draftItems, businessId, language),
    [draftItems, businessId, language],
  );

  const visibleRows = useMemo(() => {
    return draftItems.filter((item) => {
      if (item.deleted) return false;
      if (filter === 'attention') {
        return (
          item.confidence === 'low' ||
          item.uncertainFields.length > 0 ||
          item.costPrice === null ||
          item.sellingPrice === null ||
          item.quantity === null ||
          !item.name.trim()
        );
      }
      if (filter === 'duplicates') {
        return Boolean(item.matchCandidate);
      }
      if (filter === 'missing_price') {
        return item.costPrice === null || item.sellingPrice === null;
      }
      if (filter === 'new') {
        return !item.matchCandidate && item.mergeAction === 'create';
      }
      return true;
    });
  }, [draftItems, filter]);

  if (!open || !activeBusiness) return null;

  const handleFilesSelected = async (
    event: ChangeEvent<HTMLInputElement>,
    appendToReview = false,
  ) => {
    const fileList = event.target.files;
    if (!fileList || fileList.length === 0) return;

    const files = Array.from(fileList);
    event.target.value = '';
    setErrorMsg(null);

    const remaining = appendToReview ? MAX_PAGES : MAX_PAGES - pages.length;
    if (remaining <= 0) {
      setErrorMsg(t('smartScanner.errors.maxPages', { max: MAX_PAGES }));
      return;
    }

    const toProcess = files.slice(0, remaining);
    setCompressing(true);
    try {
      const compressed: CompressedScannerPage[] = [];
      for (let i = 0; i < toProcess.length; i += 1) {
        const pg = await compressImageForScanner(
          toProcess[i],
          (appendToReview ? 0 : pages.length) + i,
          language,
        );
        compressed.push(pg);
      }

      if (appendToReview) {
        await runScanRequest(compressed, true);
      } else {
        setPages((prev) => [...prev, ...compressed].slice(0, MAX_PAGES));
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : t('smartScanner.errors.readImageFailed'),
      );
    } finally {
      setCompressing(false);
    }
  };

  const removePage = (id: string) => {
    setPages((prev) => prev.filter((p) => p.id !== id));
  };

  const runScanRequest = async (
    pagesToScan: CompressedScannerPage[],
    appendMode = false,
  ) => {
    if (pagesToScan.length === 0) {
      setErrorMsg(t('smartScanner.errors.noImages'));
      return;
    }
    setErrorMsg(null);
    setStage('scanning');
    setScanStepText(t('smartScanner.progress.analyzing'));

    try {
      const result = await scanInventoryImagesWithAi({
        businessId,
        pages: pagesToScan,
        language,
        existingCurrency: currency,
        documentTypeHint: docTypeHint,
      });

      setScanStepText(t('smartScanner.progress.matching'));

      const matchedNew = matchScannedProductsWithInventory(
        result.items,
        products,
        businessId,
      );

      if (appendMode) {
        setPages((prev) => [...prev, ...pagesToScan].slice(0, MAX_PAGES));
        setDraftItems((prev) =>
          matchScannedProductsWithInventory([...prev, ...matchedNew], products, businessId),
        );
        setDocSummary((prev) => {
          if (!prev) return result.documentSummary;
          return {
            ...prev,
            supplierName: prev.supplierName || result.documentSummary.supplierName,
            supplierPhone: prev.supplierPhone || result.documentSummary.supplierPhone,
            invoiceNumber: prev.invoiceNumber || result.documentSummary.invoiceNumber,
            documentDate: prev.documentDate || result.documentSummary.documentDate,
            pageCount: prev.pageCount + result.documentSummary.pageCount,
            warnings: Array.from(
              new Set([...prev.warnings, ...result.documentSummary.warnings]),
            ).slice(0, 10),
          };
        });
      } else {
        setDocSummary(result.documentSummary);
        setDraftItems(matchedNew);
      }

      setBrainAnswer(null);
      setBrainError(null);
      setStage('review');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : t('smartScanner.errors.scanFailed'),
      );
      setStage(appendMode && draftItems.length > 0 ? 'review' : 'capture');
    }
  };

  const updateItem = (
    tempId: string,
    patch: Partial<ScannedProductDraft>,
  ) => {
    setDraftItems((prev) => {
      const next = prev.map((it) => {
        if (it.tempId !== tempId) return it;
        const updated = { ...it, ...patch };
        // Clear uncertainty flag when the user explicitly fills a field
        if ('name' in patch && String(patch.name || '').trim()) {
          updated.uncertainFields = updated.uncertainFields.filter((f) => f !== 'name');
        }
        if ('quantity' in patch && patch.quantity !== null) {
          updated.uncertainFields = updated.uncertainFields.filter((f) => f !== 'quantity');
        }
        if ('costPrice' in patch && patch.costPrice !== null) {
          updated.uncertainFields = updated.uncertainFields.filter((f) => f !== 'costPrice');
        }
        if ('sellingPrice' in patch && patch.sellingPrice !== null) {
          updated.uncertainFields = updated.uncertainFields.filter((f) => f !== 'sellingPrice');
        }
        if (
          updated.confidence === 'low' &&
          updated.uncertainFields.length === 0 &&
          ('name' in patch || 'quantity' in patch || 'costPrice' in patch || 'sellingPrice' in patch)
        ) {
          updated.confidence = 'medium';
        }
        return updated;
      });
      if ('name' in patch || 'sku' in patch) {
        return matchScannedProductsWithInventory(next, products, businessId);
      }
      return next;
    });
  };

  const handleNumberChange = (
    tempId: string,
    field: 'quantity' | 'costPrice' | 'sellingPrice',
    raw: string,
  ) => {
    const trimmed = raw.trim();
    if (trimmed === '') {
      updateItem(tempId, { [field]: null });
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0) return;
    updateItem(tempId, { [field]: parsed });
  };

  const addManualRow = () => {
    const newRow: ScannedProductDraft = {
      tempId: generateEntityId('man'),
      businessId,
      name: '',
      quantity: null,
      unit: 'pcs',
      costPrice: null,
      sellingPrice: null,
      lineTotal: null,
      category: 'General',
      sku: '',
      confidence: 'high',
      uncertainFields: ['name', 'quantity', 'costPrice', 'sellingPrice'],
      sourcePageIndex: 0,
      sourceLabel: t('smartScanner.manualRowLabel'),
      mergeAction: 'create',
      userConfirmedMerge: false,
      userConfirmedUncertain: false,
      deleted: false,
    };
    setDraftItems((prev) => [newRow, ...prev]);
    setFilter('all');
  };

  const confirmAllMerges = () => {
    setDraftItems((prev) =>
      prev.map((it) =>
        !it.deleted &&
        it.matchCandidate &&
        (it.mergeAction === 'add_stock' || it.mergeAction === 'replace_stock')
          ? { ...it, userConfirmedMerge: true }
          : it,
      ),
    );
  };

  const openWhatsAppShareFromScanner = () => {
    if (!activeBusiness) return;
    const shareable = draftItems
      .filter((i) => !i.deleted && i.mergeAction !== 'skip' && i.name.trim())
      .map((i) => {
        const priceNum = i.sellingPrice ?? i.costPrice;
        return {
          name: i.name.trim(),
          quantity: i.quantity !== null && Number.isFinite(i.quantity) ? i.quantity : 1,
          unit: i.unit || 'pcs',
          priceLabel: priceNum !== null && Number.isFinite(priceNum) ? fmtMoney(priceNum) : '—',
        };
      });
    if (shareable.length === 0) return;

    const countryLower = String(activeBusiness.country || '').trim().toLowerCase();
    const dialCode =
      countryLower.includes('kenya') || countryLower === 'ke'
        ? '+254'
        : countryLower.includes('uganda') || countryLower === 'ug'
          ? '+256'
          : '+255';

    setWaShareConfig({
      mode: 'inventory_share',
      title: t('whatsappBiz.scanner.shareTitle'),
      initialDialCode: dialCode,
      payload: {
        businessId: activeBusiness.id,
        businessName: activeBusiness.name,
        title: sourceLabelInput.trim() || docSummary?.supplierName || t('smartScanner.title'),
        relatedEntityId: docSummary?.invoiceNumber || 'smart_scanner',
        items: shareable,
        language,
      },
    });
  };

  const handleConfirmAndSave = async () => {
    if (!user || !activeBusiness) return;
    if (!validation.canSave) {
      setErrorMsg(validation.blockers[0]?.message || t('smartScanner.errors.validationFailed'));
      return;
    }

    setErrorMsg(null);
    setSaving(true);
    const activeCount = draftItems.filter(
      (i) => !i.deleted && i.mergeAction !== 'skip',
    ).length;
    setSaveProgress({ done: 0, total: activeCount });

    try {
      const result = await commitScannedInventoryBatch({
        businessId: activeBusiness.id,
        ownerId: activeBusiness.ownerId,
        actorUid: user.uid,
        actorName: profile?.displayName || user.displayName || user.email || 'Owner',
        timezone: activeBusiness.timezone,
        items: draftItems,
        existingProducts: products,
        documentSummary: docSummary,
        sourceLabel: sourceLabelInput.trim() || undefined,
        onProgress: (done, total) => setSaveProgress({ done, total }),
      });

      setCommitResult(result);
      setStage('done');
      onImported?.(result);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : t('smartScanner.errors.saveFailed'),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleQuickBrainQuestion = async (
    kind: 'detected' | 'missing_prices' | 'compare' | 'ai_explain',
  ) => {
    setBrainPanelOpen(true);
    setBrainError(null);

    if (kind !== 'ai_explain') {
      const localAnswer = buildScannerComparisonBrief({
        questionType: kind,
        summary,
        docSummary,
        currency,
        language,
      });
      setBrainAnswer(localAnswer);
      return;
    }

    if (!user) {
      setBrainError(t('smartScanner.errors.aiFailed'));
      return;
    }
    setBrainLoading(true);
    try {
      const contextJson = buildScannerContextForAiChat({
        items: draftItems,
        docSummary,
        summary,
      });
      const question = t('smartScanner.brain.explainPrompt');
      const res = await requestNexoraAiChat({
        user,
        businessId: activeBusiness.id,
        history: [],
        message: `${question}\n\nScanned inventory draft context:\n${contextJson}`,
        language,
        businessContext: {
          businessId: activeBusiness.id,
          businessName: activeBusiness.name,
          currency,
        },
      });
      if (res.ok) {
        setBrainAnswer(res.reply);
      } else {
        setBrainError(res.errorMessage || t('smartScanner.errors.aiFailed'));
      }
    } catch (err) {
      setBrainError(
        err instanceof Error ? err.message : t('smartScanner.errors.aiFailed'),
      );
    } finally {
      setBrainLoading(false);
    }
  };

  const isPurchaseDoc =
    docSummary?.documentType === 'purchase_receipt' ||
    docSummary?.documentType === 'supplier_invoice';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#0B1224]/70 backdrop-blur-xs sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="smart-scanner-title"
    >
      <div className="w-full h-[100dvh] sm:h-auto sm:max-h-[92vh] sm:max-w-6xl bg-white dark:bg-slate-900 sm:rounded-2xl border-t sm:border border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <header className="px-4 sm:px-6 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-[#101B35] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#079B87]/20 border border-[#079B87]/50 text-[#5EEAD4] flex items-center justify-center shrink-0">
              <ScanLine className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="smart-scanner-title"
                className="text-base sm:text-lg font-display font-bold truncate leading-tight"
              >
                {t('smartScanner.title')}
              </h2>
              <p className="text-[11px] sm:text-xs text-slate-300 truncate">
                {activeBusiness.name} · {currency} · {t('smartScanner.subtitle')}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={saving || stage === 'scanning'}
            aria-label={t('common.close')}
            className="min-w-[44px] min-h-[44px] rounded-xl text-slate-300 hover:text-white hover:bg-white/10 flex items-center justify-center transition-colors disabled:opacity-40"
          >
            <X className="w-5 h-5" />
          </button>
        </header>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 sm:py-5 space-y-5">
          {errorMsg && (
            <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs sm:text-sm text-red-700 dark:text-red-300 flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="break-words">{errorMsg}</span>
              </div>
              <button
                type="button"
                onClick={() => setErrorMsg(null)}
                className="p-1 shrink-0 hover:opacity-75"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Hidden Camera & File Inputs */}
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => void handleFilesSelected(e, false)}
          />
          <input
            ref={uploadInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => void handleFilesSelected(e, false)}
          />
          <input
            ref={addMoreCameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => void handleFilesSelected(e, true)}
          />
          <input
            ref={addMoreUploadRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => void handleFilesSelected(e, true)}
          />

          {/* STAGE 1: CAPTURE & UPLOAD */}
          {stage === 'capture' && (
            <div className="space-y-5">
              {/* Primary Camera / Upload Actions */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <button
                  type="button"
                  disabled={compressing || pages.length >= MAX_PAGES}
                  onClick={() => cameraInputRef.current?.click()}
                  className="min-h-[120px] sm:min-h-[140px] p-5 rounded-2xl border-2 border-dashed border-[#079B87]/50 bg-teal-50/50 dark:bg-teal-950/20 hover:bg-teal-50 dark:hover:bg-teal-950/35 hover:border-[#079B87] transition-colors flex flex-col items-center justify-center text-center gap-2 disabled:opacity-50"
                >
                  <div className="w-12 h-12 rounded-2xl bg-[#079B87] text-white flex items-center justify-center">
                    <Camera className="w-6 h-6" />
                  </div>
                  <span className="text-sm sm:text-base font-display font-bold text-[#101B35] dark:text-white">
                    {t('smartScanner.capture.cameraBtn')}
                  </span>
                  <span className="text-xs text-slate-600 dark:text-slate-400">
                    {t('smartScanner.capture.cameraHint')}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={compressing || pages.length >= MAX_PAGES}
                  onClick={() => uploadInputRef.current?.click()}
                  className="min-h-[120px] sm:min-h-[140px] p-5 rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:border-[#101B35]/50 dark:hover:border-slate-500 transition-colors flex flex-col items-center justify-center text-center gap-2 disabled:opacity-50"
                >
                  <div className="w-12 h-12 rounded-2xl bg-[#101B35] dark:bg-slate-700 text-white flex items-center justify-center">
                    <Upload className="w-6 h-6" />
                  </div>
                  <span className="text-sm sm:text-base font-display font-bold text-[#101B35] dark:text-white">
                    {t('smartScanner.capture.uploadBtn')}
                  </span>
                  <span className="text-xs text-slate-600 dark:text-slate-400">
                    {t('smartScanner.capture.uploadHint', { max: MAX_PAGES })}
                  </span>
                </button>
              </div>

              {compressing && (
                <div className="flex items-center gap-2.5 px-4 py-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300">
                  <Loader2 className="w-4 h-4 animate-spin text-[#079B87]" />
                  <span>{t('smartScanner.progress.optimizing')}</span>
                </div>
              )}

              {/* Selected Pages Preview */}
              {pages.length > 0 && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#101B35] dark:text-slate-200">
                      {t('smartScanner.capture.selectedPages', {
                        count: pages.length,
                        max: MAX_PAGES,
                      })}
                    </span>
                    <button
                      type="button"
                      onClick={() => setPages([])}
                      className="text-xs text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400 font-medium"
                    >
                      {t('smartScanner.capture.clearPages')}
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3">
                    {pages.map((pg, idx) => (
                      <div
                        key={pg.id}
                        className="relative group rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden bg-slate-100 dark:bg-slate-800"
                      >
                        <img
                          src={pg.previewUrl}
                          alt={pg.label}
                          referrerPolicy="no-referrer"
                          className="w-full h-28 object-cover"
                        />
                        <button
                          type="button"
                          onClick={() => removePage(pg.id)}
                          aria-label={t('common.delete')}
                          className="absolute top-1.5 right-1.5 w-7 h-7 rounded-lg bg-[#101B35]/80 text-white hover:bg-red-600 flex items-center justify-center transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                        <div className="px-2 py-1.5 text-[11px] text-slate-700 dark:text-slate-200 bg-white/95 dark:bg-slate-900/95 truncate font-mono-tabular">
                          #{idx + 1} · {formatKb(pg.byteSize)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Document Type Hint & Optional Source Label */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t('smartScanner.capture.docTypeLabel')}
                  </label>
                  <select
                    value={docTypeHint}
                    onChange={(e) => setDocTypeHint(e.target.value as ScannerDocumentType)}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#079B87]"
                  >
                    {DOC_TYPES.map((dt) => (
                      <option key={dt} value={dt}>
                        {t(`smartScanner.docTypes.${dt}`)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t('smartScanner.capture.sourceLabel')}
                  </label>
                  <input
                    type="text"
                    value={sourceLabelInput}
                    onChange={(e) => setSourceLabelInput(e.target.value)}
                    placeholder={t('smartScanner.capture.sourcePlaceholder')}
                    maxLength={80}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#079B87]"
                  />
                </div>
              </div>

              {/* Supported Formats & Accuracy Notice */}
              <div className="text-xs text-slate-500 dark:text-slate-400 space-y-1">
                <p>{t('smartScanner.capture.supportedNotice')}</p>
                <p>{t('smartScanner.capture.accuracyNotice')}</p>
              </div>
            </div>
          )}

          {/* STAGE 2: SCANNING ANIMATION */}
          {stage === 'scanning' && (
            <div className="py-8 flex flex-col items-center justify-center gap-6 text-center">
              <div className="relative w-56 sm:w-64 h-72 rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800">
                {pages[0] && (
                  <img
                    src={pages[0].previewUrl}
                    alt={pages[0].label}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover opacity-80"
                  />
                )}
                <div
                  aria-hidden="true"
                  className="absolute inset-0 bg-[#101B35]/20"
                />
                <div
                  aria-hidden="true"
                  className="scanner-beam motion-reduce:hidden absolute left-0 right-0 h-1 bg-[#079B87] shadow-[0_0_16px_4px_rgba(7,155,135,0.65)]"
                />
                <style>{`
                  @keyframes nx-scan-move {
                    0% { transform: translateY(0%); }
                    50% { transform: translateY(280px); }
                    100% { transform: translateY(0%); }
                  }
                  .scanner-beam {
                    animation: nx-scan-move 2.2s ease-in-out infinite;
                  }
                `}</style>
              </div>

              <div className="space-y-1.5 max-w-md">
                <div className="inline-flex items-center gap-2 text-sm font-display font-bold text-[#101B35] dark:text-white">
                  <Loader2 className="w-4 h-4 animate-spin text-[#079B87]" />
                  <span>{scanStepText || t('smartScanner.progress.analyzing')}</span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {t('smartScanner.progress.subtext')}
                </p>
              </div>
            </div>
          )}

          {/* STAGE 3: REVIEW, EDIT & CONFIRM */}
          {stage === 'review' && (
            <div className="space-y-4">
              {/* Document Metadata & Warnings */}
              {docSummary && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-700 dark:text-slate-200">
                      <FileText className="w-4 h-4 text-[#079B87]" />
                      <span className="font-semibold">
                        {t(`smartScanner.docTypes.${docSummary.documentType}`)}
                      </span>
                      <span aria-hidden="true" className="text-slate-400">·</span>
                      <span>
                        {t('smartScanner.review.pagesCount', { count: docSummary.pageCount })}
                      </span>
                      {docSummary.supplierName && (
                        <>
                          <span aria-hidden="true" className="text-slate-400">·</span>
                          <span>
                            {t('smartScanner.review.supplier')}: <strong>{docSummary.supplierName}</strong>
                          </span>
                        </>
                      )}
                      {docSummary.invoiceNumber && (
                        <>
                          <span aria-hidden="true" className="text-slate-400">·</span>
                          <span className="font-mono-tabular">#{docSummary.invoiceNumber}</span>
                        </>
                      )}
                      {docSummary.documentDate && (
                        <>
                          <span aria-hidden="true" className="text-slate-400">·</span>
                          <span className="font-mono-tabular">{docSummary.documentDate}</span>
                        </>
                      )}
                    </div>

                    {docSummary.totalAmount !== null && (
                      <span className="text-xs font-mono-tabular font-semibold text-[#101B35] dark:text-white">
                        {t('smartScanner.review.docTotal')}: {fmtMoney(docSummary.totalAmount)}
                      </span>
                    )}
                  </div>

                  {isPurchaseDoc && (
                    <p className="text-[11px] text-amber-800 dark:text-amber-300">
                      {t('smartScanner.review.notASaleNotice')}
                    </p>
                  )}

                  {docSummary.warnings.length > 0 && (
                    <ul className="text-[11px] text-amber-800 dark:text-amber-300 space-y-0.5 list-disc list-inside">
                      {docSummary.warnings.map((w, idx) => (
                        <li key={idx}>{w}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {/* Compact Summary Metrics Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {t('smartScanner.summary.detected')}
                  </div>
                  <div className="text-lg font-display font-bold font-mono-tabular text-[#101B35] dark:text-white">
                    {fmtNum(summary.totalDetected)}
                  </div>
                </div>
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {t('smartScanner.summary.newItems')}
                  </div>
                  <div className="text-lg font-display font-bold font-mono-tabular text-[#079B87] dark:text-teal-400">
                    {fmtNum(summary.newCount)}
                  </div>
                </div>
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {t('smartScanner.summary.duplicates')}
                  </div>
                  <div className="text-lg font-display font-bold font-mono-tabular text-sky-700 dark:text-sky-400">
                    {fmtNum(summary.duplicateCount)}
                  </div>
                </div>
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {t('smartScanner.summary.missingPrice')}
                  </div>
                  <div className={`text-lg font-display font-bold font-mono-tabular ${summary.missingAnyPriceCount > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-700 dark:text-slate-200'}`}>
                    {fmtNum(summary.missingAnyPriceCount)}
                  </div>
                </div>
                <div className="min-w-0 col-span-2 sm:col-span-1 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                    {t('smartScanner.summary.estPurchaseValue')}
                  </div>
                  <MoneyText
                    value={fmtMoney(summary.totalPurchaseValue)}
                    size="card"
                    className="text-[#101B35] dark:text-white mt-0.5"
                  />
                </div>
              </div>

              {/* Ask MY BUSINESS BRAIN Quick Bar */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#101B35] dark:text-slate-100">
                    <Brain className="w-4 h-4 text-[#079B87]" />
                    <span>{t('smartScanner.brain.title')}</span>
                  </div>
                  {onOpenBusinessBrainChat && (
                    <button
                      type="button"
                      onClick={() => {
                        const ctx = buildScannerContextForAiChat({
                          items: draftItems,
                          docSummary,
                          summary,
                        });
                        onOpenBusinessBrainChat(
                          t('smartScanner.brain.openChatPrompt'),
                          ctx,
                        );
                      }}
                      className="text-xs font-semibold text-[#079B87] dark:text-teal-400 hover:underline whitespace-nowrap"
                    >
                      {t('smartScanner.brain.openFullChat')}
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleQuickBrainQuestion('detected')}
                    className="px-3 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#079B87] transition-colors"
                  >
                    {t('smartScanner.brain.qDetected')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleQuickBrainQuestion('missing_prices')}
                    className="px-3 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#079B87] transition-colors"
                  >
                    {t('smartScanner.brain.qMissingPrices')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleQuickBrainQuestion('compare')}
                    className="px-3 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#079B87] transition-colors"
                  >
                    {t('smartScanner.brain.qCompare')}
                  </button>
                  <button
                    type="button"
                    disabled={brainLoading}
                    onClick={() => void handleQuickBrainQuestion('ai_explain')}
                    className="px-3 min-h-[38px] rounded-lg bg-[#101B35] hover:bg-[#19284C] text-white text-xs font-semibold transition-colors disabled:opacity-60 inline-flex items-center gap-1.5"
                  >
                    {brainLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>{t('smartScanner.brain.qExplainAi')}</span>
                  </button>
                </div>

                {brainPanelOpen && (brainAnswer || brainError || brainLoading) && (
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200">
                    {brainLoading && !brainAnswer && (
                      <div className="flex items-center gap-2 text-slate-500">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#079B87]" />
                        <span>{t('smartScanner.brain.thinking')}</span>
                      </div>
                    )}
                    {brainError && (
                      <p className="text-red-600 dark:text-red-400">{brainError}</p>
                    )}
                    {brainAnswer && <AiFormattedMessage text={brainAnswer} />}
                  </div>
                )}
              </div>

              {/* Filter Bar + Quick Actions */}
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
                  {(
                    [
                      ['all', t('smartScanner.filters.all'), summary.totalDetected],
                      ['attention', t('smartScanner.filters.attention'), summary.uncertainCount],
                      ['duplicates', t('smartScanner.filters.duplicates'), summary.duplicateCount],
                      ['missing_price', t('smartScanner.filters.missingPrice'), summary.missingAnyPriceCount],
                      ['new', t('smartScanner.filters.new'), summary.newCount],
                    ] as Array<[ReviewFilter, string, number]>
                  ).map(([key, label, count]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setFilter(key)}
                      className={`px-2.5 min-h-[34px] rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                        filter === key
                          ? 'bg-white dark:bg-slate-900 text-[#101B35] dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {label} <span className="font-mono-tabular opacity-75">({count})</span>
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {summary.unconfirmedMergeCount > 0 && (
                    <button
                      type="button"
                      onClick={confirmAllMerges}
                      className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-lg border border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 text-xs font-semibold text-sky-800 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/50 whitespace-nowrap"
                    >
                      <GitMerge className="w-3.5 h-3.5" />
                      <span>
                        {t('smartScanner.review.confirmAllMerges', {
                          count: summary.unconfirmedMergeCount,
                        })}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => addMoreCameraRef.current?.click()}
                    disabled={compressing}
                    className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>{t('smartScanner.review.scanMore')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => addMoreUploadRef.current?.click()}
                    disabled={compressing}
                    className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{t('smartScanner.review.uploadMore')}</span>
                  </button>
                  {FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING && summary.readyToSaveCount > 0 && (
                    <button
                      type="button"
                      onClick={openWhatsAppShareFromScanner}
                      className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-lg border border-[#079B87]/40 bg-[#079B87]/10 text-[#067264] dark:text-emerald-300 text-xs font-semibold hover:bg-[#079B87]/20 whitespace-nowrap"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>{t('whatsappBiz.scanner.shareBtn')}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={addManualRow}
                    className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{t('smartScanner.review.addRow')}</span>
                  </button>
                </div>
              </div>

              {/* Editable Items List (Responsive Card/Table Hybrid) */}
              {visibleRows.length === 0 ? (
                <div className="p-8 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-center space-y-2">
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                    {t('smartScanner.review.emptyFiltered')}
                  </p>
                  <button
                    type="button"
                    onClick={() => setFilter('all')}
                    className="text-xs font-semibold text-[#079B87] hover:underline"
                  >
                    {t('smartScanner.review.showAll')}
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  {visibleRows.map((item) => {
                    const isUncertain =
                      item.confidence === 'low' || item.uncertainFields.length > 0;
                    const needsMergeConfirm =
                      item.matchCandidate &&
                      (item.mergeAction === 'add_stock' ||
                        item.mergeAction === 'replace_stock') &&
                      !item.userConfirmedMerge;

                    return (
                      <div
                        key={item.tempId}
                        className={`rounded-xl border p-3.5 space-y-3 transition-colors ${
                          item.mergeAction === 'skip'
                            ? 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 opacity-60'
                            : needsMergeConfirm
                              ? 'border-sky-300 dark:border-sky-800 bg-sky-50/40 dark:bg-sky-950/20'
                              : isUncertain
                                ? 'border-amber-300 dark:border-amber-800 bg-amber-50/30 dark:bg-amber-950/15'
                                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                        }`}
                      >
                        {/* Top Metadata Line (Zero Pill Clutter) */}
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-slate-500 dark:text-slate-400">
                            <span>{item.sourceLabel}</span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={
                                item.confidence === 'high'
                                  ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                                  : item.confidence === 'medium'
                                    ? 'text-amber-700 dark:text-amber-400 font-semibold'
                                    : 'text-red-700 dark:text-red-400 font-semibold'
                              }
                            >
                              {t(`smartScanner.confidence.${item.confidence}`)}
                              {typeof item.ocrConfidencePercent === 'number'
                                ? ` (${item.ocrConfidencePercent}%)`
                                : ''}
                            </span>
                            {item.retakeRecommended && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-red-700 dark:text-red-400 font-semibold inline-flex items-center gap-1">
                                  <Camera className="w-3 h-3" />
                                  {t('expiry.retakeRecommended', { defaultValue: 'Retake clearer photo' })}
                                </span>
                              </>
                            )}
                            {item.uncertainFields.length > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-amber-700 dark:text-amber-400 inline-flex items-center gap-1">
                                  <AlertTriangle className="w-3 h-3" />
                                  {t('smartScanner.review.checkFields')}:{' '}
                                  {item.uncertainFields
                                    .map((f) => t(`smartScanner.fields.${f}`, { defaultValue: f }))
                                    .join(', ')}
                                </span>
                              </>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => updateItem(item.tempId, { deleted: true })}
                            aria-label={t('common.delete')}
                            className="inline-flex items-center gap-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 min-h-[32px] px-1.5"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>{t('common.delete')}</span>
                          </button>
                        </div>

                        {/* Editable Fields Grid */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5">
                          <div className="sm:col-span-2 lg:col-span-4 space-y-1">
                            <label className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                              {t('smartScanner.fields.name')}
                            </label>
                            <input
                              type="text"
                              value={item.name}
                              onChange={(e) => updateItem(item.tempId, { name: e.target.value })}
                              placeholder={t('smartScanner.review.missingPlaceholder')}
                              className={`w-full min-h-[40px] px-2.5 rounded-lg border text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#079B87] ${
                                !item.name.trim()
                                  ? 'border-red-400 dark:border-red-700 border-dashed'
                                  : 'border-slate-300 dark:border-slate-700'
                              }`}
                            />
                          </div>

                          <div className="lg:col-span-1 space-y-1">
                            <label className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                              {t('smartScanner.fields.quantity')}
                              {item.quantity === null && (
                                <span className="ms-1 text-amber-600 dark:text-amber-400">*</span>
                              )}
                            </label>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={item.quantity === null ? '' : item.quantity}
                              onChange={(e) =>
                                handleNumberChange(item.tempId, 'quantity', e.target.value)
                              }
                              placeholder={t('smartScanner.review.missingShort')}
                              className={`w-full min-h-[40px] px-2.5 rounded-lg border font-mono-tabular text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#079B87] ${
                                item.quantity === null
                                  ? 'border-amber-400 dark:border-amber-700 border-dashed'
                                  : 'border-slate-300 dark:border-slate-700'
                              }`}
                            />
                          </div>

                          <div className="lg:col-span-1 space-y-1">
                            <label className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                              {t('smartScanner.fields.unit')}
                            </label>
                            <input
                              type="text"
                              value={item.unit}
                              onChange={(e) => updateItem(item.tempId, { unit: e.target.value })}
                              className="w-full min-h-[40px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#079B87]"
                            />
                          </div>

                          <div className="lg:col-span-2 space-y-1">
                            <label className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                              {t('smartScanner.fields.costPrice')}
                              {item.costPrice === null && (
                                <span className="ms-1 text-amber-600 dark:text-amber-400">
                                  ({t('smartScanner.review.missingShort')})
                                </span>
                              )}
                            </label>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={item.costPrice === null ? '' : item.costPrice}
                              onChange={(e) =>
                                handleNumberChange(item.tempId, 'costPrice', e.target.value)
                              }
                              placeholder="—"
                              className={`w-full min-h-[40px] px-2.5 rounded-lg border font-mono-tabular text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#079B87] ${
                                item.costPrice === null
                                  ? 'border-amber-400 dark:border-amber-700 border-dashed'
                                  : 'border-slate-300 dark:border-slate-700'
                              }`}
                            />
                          </div>

                          <div className="lg:col-span-2 space-y-1">
                            <label className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                              {t('smartScanner.fields.sellingPrice')}
                              {item.sellingPrice === null && (
                                <span className="ms-1 text-amber-600 dark:text-amber-400">
                                  ({t('smartScanner.review.missingShort')})
                                </span>
                              )}
                            </label>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={item.sellingPrice === null ? '' : item.sellingPrice}
                              onChange={(e) =>
                                handleNumberChange(item.tempId, 'sellingPrice', e.target.value)
                              }
                              placeholder="—"
                              className={`w-full min-h-[40px] px-2.5 rounded-lg border font-mono-tabular text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#079B87] ${
                                item.sellingPrice === null
                                  ? 'border-amber-400 dark:border-amber-700 border-dashed'
                                  : 'border-slate-300 dark:border-slate-700'
                              }`}
                            />
                          </div>

                          <div className="lg:col-span-2 space-y-1">
                            <label className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                              {t('smartScanner.fields.category')} / SKU
                            </label>
                            <div className="grid grid-cols-2 gap-1.5">
                              <input
                                type="text"
                                value={item.category}
                                onChange={(e) =>
                                  updateItem(item.tempId, { category: e.target.value })
                                }
                                placeholder={t('smartScanner.fields.category')}
                                className="w-full min-h-[40px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#079B87]"
                              />
                              <input
                                type="text"
                                value={item.sku}
                                onChange={(e) =>
                                  updateItem(item.tempId, { sku: e.target.value.toUpperCase() })
                                }
                                placeholder="SKU"
                                className="w-full min-h-[40px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-tabular text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#079B87]"
                              />
                            </div>
                          </div>
                        </div>

                        {/* Packaging OCR: Barcode, Batch/Lot, Distinct MFG / BB / EXP Dates */}
                        {(() => {
                          const todayIso = new Date().toISOString().slice(0, 10);
                          const shelfInfo = evaluateProductExpiry(
                            {
                              expiryDate: item.expiryDate,
                              bestBeforeDate: item.bestBeforeDate,
                            },
                            todayIso,
                          );
                          return (
                            <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                              <div className="space-y-0.5">
                                <label className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                                  {t('expiry.barcode', { defaultValue: 'Barcode' })}
                                </label>
                                <input
                                  type="text"
                                  value={item.barcode || ''}
                                  onChange={(e) =>
                                    updateItem(item.tempId, { barcode: e.target.value.trim() || undefined })
                                  }
                                  placeholder="EAN / UPC"
                                  className="w-full min-h-[36px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-tabular text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#079B87]"
                                />
                              </div>
                              <div className="space-y-0.5">
                                <label className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                                  {t('expiry.batchNumber', { defaultValue: 'Batch / Lot' })}
                                </label>
                                <input
                                  type="text"
                                  value={item.batchNumber || ''}
                                  onChange={(e) =>
                                    updateItem(item.tempId, { batchNumber: e.target.value || undefined })
                                  }
                                  placeholder="LOT / B.NO"
                                  className="w-full min-h-[36px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-tabular text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#079B87]"
                                />
                              </div>
                              <div className="space-y-0.5">
                                <label className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                                  {t('expiry.mfgDate', { defaultValue: 'MFG Date' })}
                                </label>
                                <input
                                  type="date"
                                  value={item.manufacturingDate || ''}
                                  onChange={(e) =>
                                    updateItem(item.tempId, { manufacturingDate: e.target.value || undefined })
                                  }
                                  className="w-full min-h-[36px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#079B87]"
                                />
                              </div>
                              <div className="space-y-0.5">
                                <label className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                                  {t('expiry.bestBeforeDate', { defaultValue: 'Best-Before (BB)' })}
                                </label>
                                <input
                                  type="date"
                                  value={item.bestBeforeDate || ''}
                                  onChange={(e) =>
                                    updateItem(item.tempId, { bestBeforeDate: e.target.value || undefined })
                                  }
                                  className="w-full min-h-[36px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#079B87]"
                                />
                              </div>
                              <div className="space-y-0.5">
                                <label className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                                  {t('expiry.expiryDate', { defaultValue: 'Expiration (EXP)' })}
                                </label>
                                <input
                                  type="date"
                                  value={item.expiryDate || ''}
                                  onChange={(e) =>
                                    updateItem(item.tempId, { expiryDate: e.target.value || undefined })
                                  }
                                  className={`w-full min-h-[36px] px-2 rounded-lg border bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#079B87] ${
                                    shelfInfo.status === 'expired'
                                      ? 'border-red-500'
                                      : shelfInfo.status === 'critical'
                                        ? 'border-amber-500'
                                        : 'border-slate-300 dark:border-slate-700'
                                  }`}
                                />
                              </div>
                              {shelfInfo.status !== 'unknown' && shelfInfo.daysRemaining !== null && (
                                <div className={`sm:col-span-2 lg:col-span-5 text-[11px] font-medium ${
                                  shelfInfo.status === 'expired'
                                    ? 'text-red-700 dark:text-red-400'
                                    : shelfInfo.status === 'critical' || shelfInfo.status === 'warning'
                                      ? 'text-amber-700 dark:text-amber-400'
                                      : 'text-emerald-700 dark:text-emerald-400'
                                }`}>
                                  {shelfInfo.daysRemaining < 0
                                    ? `${t('expiry.statusExpired', { defaultValue: 'Expired' })} (${Math.abs(shelfInfo.daysRemaining)}d)`
                                    : `${t('expiry.shelfLifeRemaining', { defaultValue: 'Shelf life remaining' })}: ${shelfInfo.daysRemaining}d (${shelfInfo.dateKind.toUpperCase()})`}
                                </div>
                              )}
                            </div>
                          );
                        })()}

                        {/* Raw Line & Explicit Note */}
                        {(item.rawLine || item.note || item.lineTotal !== null) && (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap gap-x-3 gap-y-0.5">
                            {item.lineTotal !== null && (
                              <span className="font-mono-tabular">
                                {t('smartScanner.fields.lineTotal')}: {fmtMoney(item.lineTotal)}
                              </span>
                            )}
                            {item.note && <span>{item.note}</span>}
                            {item.rawLine && (
                              <span className="italic truncate max-w-md">“{item.rawLine}”</span>
                            )}
                          </div>
                        )}

                        {/* Duplicate Match Resolution Panel (ALWAYS asks before merging) */}
                        {item.matchCandidate && (
                          <div className="pt-2.5 border-t border-sky-200 dark:border-sky-900/70 flex flex-col md:flex-row md:items-center justify-between gap-2.5 text-xs">
                            <div className="space-y-0.5 min-w-0">
                              <div className="flex items-center gap-1.5 font-semibold text-sky-900 dark:text-sky-200">
                                <GitMerge className="w-3.5 h-3.5 shrink-0" />
                                <span className="truncate">
                                  {t('smartScanner.merge.matchedWith')}: {item.matchCandidate.name}{' '}
                                  <span className="font-mono-tabular font-normal opacity-80">
                                    ({item.matchCandidate.sku})
                                  </span>
                                </span>
                              </div>
                              <div className="text-[11px] text-sky-800/80 dark:text-sky-300/80 font-mono-tabular">
                                {t('smartScanner.merge.currentStock')}:{' '}
                                {fmtNum(item.matchCandidate.currentQuantity)} {item.matchCandidate.currentUnit} ·{' '}
                                {t('smartScanner.fields.costPrice')}: {fmtMoney(item.matchCandidate.currentCostPrice)} ·{' '}
                                {t('smartScanner.fields.sellingPrice')}: {fmtMoney(item.matchCandidate.currentSellingPrice)}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              <select
                                value={item.mergeAction}
                                onChange={(e) =>
                                  updateItem(item.tempId, {
                                    mergeAction: e.target.value as ScannerMergeAction,
                                    userConfirmedMerge: false,
                                  })
                                }
                                className="min-h-[38px] px-2.5 rounded-lg border border-sky-300 dark:border-sky-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-900 dark:text-slate-100"
                              >
                                <option value="add_stock">{t('smartScanner.merge.addStock')}</option>
                                <option value="replace_stock">{t('smartScanner.merge.replaceStock')}</option>
                                <option value="create">{t('smartScanner.merge.createNew')}</option>
                                <option value="skip">{t('smartScanner.merge.skip')}</option>
                              </select>

                              {(item.mergeAction === 'add_stock' ||
                                item.mergeAction === 'replace_stock') && (
                                <label className="inline-flex items-center gap-1.5 min-h-[38px] px-2.5 rounded-lg border border-sky-300 dark:border-sky-700 bg-white dark:bg-slate-900 text-xs font-semibold text-sky-900 dark:text-sky-200 cursor-pointer select-none">
                                  <input
                                    type="checkbox"
                                    checked={item.userConfirmedMerge}
                                    onChange={(e) =>
                                      updateItem(item.tempId, {
                                        userConfirmedMerge: e.target.checked,
                                      })
                                    }
                                    className="w-4 h-4 accent-[#079B87]"
                                  />
                                  <span>{t('smartScanner.merge.confirmCheck')}</span>
                                </label>
                              )}
                            </div>
                          </div>
                        )}
                        {/* Explicit confirmation gate for uncertain / low-confidence rows */}
                        {isUncertain && item.mergeAction !== 'skip' && (
                          <div className="pt-2 border-t border-amber-200 dark:border-amber-900/70 flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="text-amber-800 dark:text-amber-300 text-[11px]">
                              {t('whatsappBiz.scanner.uncertainGateHint')}
                            </span>
                            <label className="inline-flex items-center gap-2 min-h-[36px] px-3 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-xs font-semibold text-amber-900 dark:text-amber-200 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={Boolean(item.userConfirmedUncertain)}
                                onChange={(e) =>
                                  updateItem(item.tempId, {
                                    userConfirmedUncertain: e.target.checked,
                                  })
                                }
                                className="w-4 h-4 accent-[#079B87]"
                              />
                              <span>{t('whatsappBiz.scanner.confirmUncertainCheck')}</span>
                            </label>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Validation Blockers */}
              {!validation.canSave && validation.blockers.length > 0 && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 space-y-1">
                  {validation.blockers.map((b) => (
                    <div key={b.code} className="flex items-start gap-2">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{b.message}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* STAGE 4: SAVED RESULT */}
          {stage === 'done' && commitResult && (
            <div className="py-6 sm:py-8 max-w-xl mx-auto text-center space-y-5">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-100 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                <CheckCircle2 className="w-7 h-7" />
              </div>
              <div className="space-y-1">
                <h3 className="text-lg font-display font-bold text-[#101B35] dark:text-white">
                  {t('smartScanner.done.title')}
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 font-mono-tabular">
                  {commitResult.sourceLabel} · {commitResult.importDate}
                </p>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
                  <div className="text-2xl font-display font-bold font-mono-tabular text-[#079B87] dark:text-teal-400">
                    {fmtNum(commitResult.createdCount)}
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-400">
                    {t('smartScanner.done.created')}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
                  <div className="text-2xl font-display font-bold font-mono-tabular text-sky-700 dark:text-sky-400">
                    {fmtNum(commitResult.updatedCount)}
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-400">
                    {t('smartScanner.done.updated')}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
                  <div className="text-2xl font-display font-bold font-mono-tabular text-slate-700 dark:text-slate-200">
                    {fmtNum(commitResult.skippedCount)}
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-400">
                    {t('smartScanner.done.skipped')}
                  </div>
                </div>
              </div>

              {commitResult.failedItems.length > 0 && (
                <div className="text-start p-3.5 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 space-y-1">
                  <div className="font-semibold">
                    {t('smartScanner.done.failedTitle', {
                      count: commitResult.failedItems.length,
                    })}
                  </div>
                  {commitResult.failedItems.slice(0, 6).map((f) => (
                    <div key={f.tempId}>
                      · {f.name}: {f.error}
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                {FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING && draftItems.some((i) => !i.deleted && i.mergeAction !== 'skip' && i.name.trim()) && (
                  <button
                    type="button"
                    onClick={openWhatsAppShareFromScanner}
                    className="inline-flex items-center gap-2 px-4 min-h-[44px] rounded-xl border border-[#079B87]/40 bg-[#079B87]/10 text-[#067264] dark:text-emerald-300 text-sm font-semibold hover:bg-[#079B87]/20"
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>{t('whatsappBiz.scanner.shareBtn')}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={resetAll}
                  className="px-4 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700"
                >
                  {t('smartScanner.done.scanAnother')}
                </button>
                <button
                  type="button"
                  onClick={onViewInventory ?? onClose}
                  className="px-5 min-h-[44px] rounded-xl bg-[#079B87] hover:bg-[#068271] text-white text-sm font-semibold"
                >
                  {t('smartScanner.done.viewInventory')}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Sticky Footer Bar */}
        {stage !== 'done' && stage !== 'scanning' && (
          <footer className="px-4 sm:px-6 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/95 flex flex-wrap items-center justify-between gap-3 shrink-0">
            {stage === 'capture' ? (
              <>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  disabled={pages.length === 0 || compressing}
                  onClick={() => void runScanRequest(pages, false)}
                  className="px-5 min-h-[44px] rounded-xl bg-[#079B87] hover:bg-[#068271] text-white text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-50 transition-colors"
                >
                  <ScanLine className="w-4 h-4" />
                  <span>{t('smartScanner.capture.scanNowBtn')}</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setStage('capture')}
                  className="px-4 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50"
                >
                  {t('smartScanner.review.backBtn')}
                </button>

                <button
                  type="button"
                  disabled={saving || !validation.canSave}
                  onClick={() => void handleConfirmAndSave()}
                  className="px-5 min-h-[44px] rounded-xl bg-[#079B87] hover:bg-[#068271] text-white text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-50 transition-colors"
                >
                  {saving ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span className="font-mono-tabular">
                        {t('smartScanner.review.savingProgress', {
                          done: saveProgress.done,
                          total: saveProgress.total,
                        })}
                      </span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      <span>
                        {t('smartScanner.review.confirmSaveBtn', {
                          count: summary.readyToSaveCount,
                        })}
                      </span>
                    </>
                  )}
                </button>
              </>
            )}
          </footer>
        )}
      </div>

      <WhatsAppDispatchModal
        open={Boolean(waShareConfig)}
        config={waShareConfig}
        onClose={() => setWaShareConfig(null)}
      />
    </div>
  );
}
