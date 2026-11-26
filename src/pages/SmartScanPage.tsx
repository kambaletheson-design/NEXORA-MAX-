import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  ArrowUpRight,
  Ban,
  Camera,
  CheckCircle2,
  Edit3,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Landmark,
  Layers,
  Loader2,
  Package,
  Pause,
  Play,
  Plus,
  Receipt,
  RefreshCw,
  ScanLine,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  Truck,
  Upload,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  attachCatalogMatches,
  changeScanTargetCategory,
  checkDuplicateDocumentReference,
  computeBatchQueueStats,
  findFirstReviewableBatchItem,
  findNextReadyBatchItem,
  isBatchItemProcessing,
  MAX_SMART_SCAN_BATCH_SIZE,
  matchExistingCustomer,
  matchExistingSupplier,
  recalculateScanTotals,
  reconcileBatchExtractionWithCatalog,
  roundScanMoney,
  type BatchScanItemStatus,
  type DuplicateAction,
  type SmartScanExtractionResult,
  type SmartScanItem,
  type SmartScanMode,
  type SmartScanPaymentStatus,
  type SmartScanTargetForm,
} from '../../shared/smartScanEngine';
import {
  commitSmartScanToModule,
  deleteSmartScanImageFromStorage,
  prepareSmartScanImage,
  requestSmartScanExtraction,
  saveSmartScanHandoff,
  uploadSmartScanImageToStorage,
  type PreparedScanImage,
  type StoredScanImageRef,
} from '../services/smartScanService';
import {
  EXPENSE_CATEGORIES,
  INCOME_SOURCES,
  type Customer,
  type Expense,
  type ExpenseCategory,
  type Income,
  type IncomeSource,
  type MarketplaceOrder,
  type PaymentMethod,
  type Product,
  type Purchase,
  type Sale,
  type Supplier,
} from '../types/domain';

type ScanStage = 'idle' | 'compressing' | 'uploading' | 'analyzing' | 'ready' | 'error';

interface BatchScanQueueItem {
  id: string;
  file: File;
  fileName: string;
  previewUrl: string;
  scanMode: SmartScanMode;
  status: BatchScanItemStatus;
  preparedImage: PreparedScanImage | null;
  storedImageRef: StoredScanImageRef | null;
  extraction: SmartScanExtractionResult | null;
  errorMessage?: string;
  saveSummary?: string;
}

const TARGET_FORM_ROUTES: Record<SmartScanTargetForm, string> = {
  inventory: '/inventory?smartScan=1',
  purchase: '/purchases?smartScan=1',
  sale: '/sales?smartScan=1',
  order: '/marketplace?tab=orders&smartScan=1',
  expense: '/expenses?smartScan=1',
  income: '/income?smartScan=1',
  debt: '/reports?focus=debts',
  customer: '/crm?smartScan=1',
  supplier: '/partners?tab=suppliers&smartScan=1',
  unassigned: '/smart-scan',
};

export function SmartScanPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const {
    user,
    activeBusiness,
    products,
    customers,
    suppliers,
    sales,
    purchases,
    expenses,
    incomes,
    marketplaceListings,
    marketplaceOrders,
    todayBizDate,
    language,
    fmtMoney,
  } = useAuth();

  const isSw = language === 'sw';
  const initialModeParam = searchParams.get('mode');
  const resolvedInitialMode: SmartScanMode =
    initialModeParam === 'product_list' ||
    initialModeParam === 'receipt' ||
    initialModeParam === 'invoice' ||
    initialModeParam === 'document'
      ? initialModeParam
      : 'document';

  const [scanMode, setScanMode] = useState<SmartScanMode>(resolvedInitialMode);
  const [queueMode, setQueueMode] = useState<'single' | 'batch'>('single');
  const [stage, setStage] = useState<ScanStage>('idle');
  const [preparedImage, setPreparedImage] = useState<PreparedScanImage | null>(null);
  const [storedImageRef, setStoredImageRef] = useState<StoredScanImageRef | null>(null);
  const [retainCloudPhoto, setRetainCloudPhoto] = useState(false);
  const [extraction, setExtraction] = useState<SmartScanExtractionResult | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingPhoto, setDeletingPhoto] = useState(false);
  const [editDetailsExpanded, setEditDetailsExpanded] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err' | 'warn'; text: string } | null>(null);
  const reviewFormRef = useRef<HTMLDivElement | null>(null);

  // Batch Queue State
  const [batchQueue, setBatchQueue] = useState<BatchScanQueueItem[]>([]);
  const [activeBatchItemId, setActiveBatchItemId] = useState<string | null>(null);
  const [batchProcessing, setBatchProcessing] = useState(false);
  const [batchSavingAll, setBatchSavingAll] = useState(false);
  const [cameraBatchNotice, setCameraBatchNotice] = useState<string | null>(null);
  const batchQueueRef = useRef<BatchScanQueueItem[]>([]);
  const batchCancelRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    batchQueueRef.current = batchQueue;
  }, [batchQueue]);

  // Target-specific confirmation options
  const [receivePurchaseImmediately, setReceivePurchaseImmediately] = useState(true);
  const [autoCreateMissingSaleProducts, setAutoCreateMissingSaleProducts] = useState(true);
  const [updateMatchedCustomer, setUpdateMatchedCustomer] = useState(true);
  const [updateMatchedSupplier, setUpdateMatchedSupplier] = useState(true);
  const [selectedOrderListingId, setSelectedOrderListingId] = useState<string>('');

  // Live Camera Capture Modal State (permission requested ONLY on click)
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const cameraFallbackInputRef = useRef<HTMLInputElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      batchCancelRef.current = true;
      for (const item of batchQueueRef.current) {
        if (item.previewUrl.startsWith('blob:')) {
          URL.revokeObjectURL(item.previewUrl);
        }
      }
      if (streamRef.current) {
        for (const track of streamRef.current.getTracks()) track.stop();
        streamRef.current = null;
      }
    };
  }, []);

  const stopCameraStream = () => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop();
      streamRef.current = null;
    }
    setCameraOpen(false);
    setCameraStarting(false);
  };

  const startLiveCamera = async () => {
    setCameraError(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      cameraFallbackInputRef.current?.click();
      return;
    }
    setCameraOpen(true);
    setCameraStarting(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1600 },
          height: { ideal: 1200 },
        },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
    } catch {
      stopCameraStream();
      cameraFallbackInputRef.current?.click();
    } finally {
      setCameraStarting(false);
    }
  };

  const captureCameraFrame = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      setCameraError(
        isSw ? 'Kamera bado haijaanza vizuri.' : 'Camera preview is not ready yet.',
      );
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.9),
    );
    if (!blob) return;
    const file = new File([blob], `smart-scan-${Date.now()}.jpg`, { type: 'image/jpeg' });
    if (queueMode === 'batch') {
      const { addedCount, newTotal } = enqueueBatchFiles([file]);
      if (addedCount > 0) {
        setCameraError(null);
        setCameraBatchNotice(
          isSw
            ? `Picha #${newTotal} imeongezwa kwenye foleni.`
            : `Added photo #${newTotal} to queue.`,
        );
      } else {
        setCameraError(
          isSw
            ? `Foleni imejaa (kiwango cha juu ${MAX_SMART_SCAN_BATCH_SIZE}).`
            : `Batch queue limit reached (${MAX_SMART_SCAN_BATCH_SIZE} max).`,
        );
      }
      return;
    }
    stopCameraStream();
    await processImageFile(file, scanMode);
  };

  const runExtractionWithPrepared = async (
    img: PreparedScanImage,
    modeOverride: SmartScanMode = scanMode,
  ) => {
    if (!user || !activeBusiness) return;
    setBanner(null);
    setStage('analyzing');

    try {
      let currentStored = storedImageRef;
      if (retainCloudPhoto && !currentStored && typeof navigator !== 'undefined' && navigator.onLine !== false) {
        setStage('uploading');
        try {
          currentStored = await uploadSmartScanImageToStorage({
            uid: user.uid,
            businessId: activeBusiness.id,
            scanId: `scan_${Date.now()}`,
            blob: img.blob,
            mimeType: img.mimeType,
          });
          setStoredImageRef(currentStored);
        } catch {
          // Non-fatal: continue OCR even if optional Storage backup fails
        }
        setStage('analyzing');
      }

      const idToken = await user.getIdToken();
      const result = await requestSmartScanExtraction({
        idToken,
        businessId: activeBusiness.id,
        imageBase64: img.base64,
        mimeType: img.mimeType,
        mode: modeOverride,
        language: isSw ? 'sw' : 'en',
        currency: activeBusiness.currency,
        products,
      });

      setExtraction(result);
      setStage('ready');

      if (result.missingFields.length > 0 || result.uncertainFields.length > 0) {
        setBanner({
          type: 'warn',
          text: isSw
            ? 'Baadhi ya sehemu hazikuwa wazi au zinakosekana. Tafadhali kagua na uhariri sehemu zenye alama kabla ya kuhifadhi.'
            : 'Some fields were missing or uncertain. Please review highlighted inputs before confirming.',
        });
      }
    } catch (err) {
      setStage('error');
      setBanner({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : isSw
              ? 'Imeshindwa kusoma nyaraka hii. Tafadhali jaribu tena.'
              : 'Failed to scan document. Please check your connection and retry.',
      });
    }
  };

  const processImageFile = async (file: File | null, modeOverride: SmartScanMode = scanMode) => {
    if (!file || !user || !activeBusiness) return;
    setBanner(null);
    setExtraction(null);

    if (storedImageRef) {
      void deleteSmartScanImageFromStorage(storedImageRef.storagePath).catch(() => undefined);
      setStoredImageRef(null);
    }

    try {
      setStage('compressing');
      const prepared = await prepareSmartScanImage(file);
      setPreparedImage(prepared);
      await runExtractionWithPrepared(prepared, modeOverride);
    } catch (err) {
      setStage('error');
      setBanner({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : isSw
              ? 'Picha hii haikubaliki. Tumia JPG, PNG, au WEBP.'
              : 'Invalid image file. Please select a JPG, PNG, or WEBP photo.',
      });
    }
  };

  const updateBatchItem = (
    itemId: string,
    updater: (prev: BatchScanQueueItem) => BatchScanQueueItem,
  ) => {
    setBatchQueue((prev) => {
      const next = prev.map((item) => (item.id === itemId ? updater(item) : item));
      batchQueueRef.current = next;
      return next;
    });
  };

  const enqueueBatchFiles = (
    files: FileList | File[],
  ): { addedCount: number; newTotal: number } => {
    const incoming = Array.from(files).filter((f) => f && f.size > 0);
    const currentLen = batchQueueRef.current.length;
    if (incoming.length === 0) return { addedCount: 0, newTotal: currentLen };

    const availableSlots = Math.max(0, MAX_SMART_SCAN_BATCH_SIZE - currentLen);
    if (availableSlots === 0) {
      setBanner({
        type: 'warn',
        text: isSw
          ? `Foleni imejaa (kiwango cha juu picha ${MAX_SMART_SCAN_BATCH_SIZE}). Hifadhi au futa baadhi kwanza.`
          : `Queue limit reached (${MAX_SMART_SCAN_BATCH_SIZE} documents max). Save or clear completed items first.`,
      });
      return { addedCount: 0, newTotal: currentLen };
    }

    const accepted = incoming.slice(0, availableSlots);
    const validItems: BatchScanQueueItem[] = [];
    let rejectedCount = 0;

    accepted.forEach((file, idx) => {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
        rejectedCount += 1;
        return;
      }
      validItems.push({
        id: `batch-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        file,
        fileName: file.name || `Document ${currentLen + idx + 1}`,
        previewUrl: URL.createObjectURL(file),
        scanMode,
        status: 'queued',
        preparedImage: null,
        storedImageRef: null,
        extraction: null,
      });
    });

    const newTotal = currentLen + validItems.length;
    if (validItems.length > 0) {
      const nextList = [...batchQueueRef.current, ...validItems];
      batchQueueRef.current = nextList;
      setBatchQueue(nextList);
      setQueueMode('batch');
    }

    if (rejectedCount > 0 || incoming.length > availableSlots) {
      setBanner({
        type: 'warn',
        text: isSw
          ? `Baadhi ya faili hazikuongezwa (tumia JPG, PNG, WEBP · juu picha ${MAX_SMART_SCAN_BATCH_SIZE}).`
          : `Some files were skipped (JPG, PNG, or WEBP only · max ${MAX_SMART_SCAN_BATCH_SIZE} queued).`,
      });
    }

    return { addedCount: validItems.length, newTotal };
  };

  const processSingleBatchItem = async (itemId: string): Promise<boolean> => {
    if (!user || !activeBusiness) return false;
    const target = batchQueueRef.current.find((i) => i.id === itemId);
    if (!target) return false;

    updateBatchItem(itemId, (prev) => ({
      ...prev,
      status: 'compressing',
      errorMessage: undefined,
    }));

    try {
      const prepared = target.preparedImage ?? (await prepareSmartScanImage(target.file));
      if (!isMountedRef.current) return false;

      let stored = target.storedImageRef;
      if (
        retainCloudPhoto &&
        !stored &&
        typeof navigator !== 'undefined' &&
        navigator.onLine !== false
      ) {
        updateBatchItem(itemId, (prev) => ({
          ...prev,
          preparedImage: prepared,
          status: 'uploading',
        }));
        try {
          stored = await uploadSmartScanImageToStorage({
            uid: user.uid,
            businessId: activeBusiness.id,
            scanId: `scan_${Date.now()}_${itemId.slice(-4)}`,
            blob: prepared.blob,
            mimeType: prepared.mimeType,
          });
        } catch {
          // Non-fatal: continue OCR even if optional Storage backup fails
        }
      }

      if (!isMountedRef.current) return false;
      updateBatchItem(itemId, (prev) => ({
        ...prev,
        preparedImage: prepared,
        storedImageRef: stored ?? prev.storedImageRef,
        status: 'analyzing',
      }));

      const idToken = await user.getIdToken();
      const result = await requestSmartScanExtraction({
        idToken,
        businessId: activeBusiness.id,
        imageBase64: prepared.base64,
        mimeType: prepared.mimeType,
        mode: target.scanMode,
        language: isSw ? 'sw' : 'en',
        currency: activeBusiness.currency,
        products,
      });

      if (!isMountedRef.current) return false;
      updateBatchItem(itemId, (prev) => ({
        ...prev,
        preparedImage: prepared,
        storedImageRef: stored ?? prev.storedImageRef,
        extraction: result,
        status: 'ready',
        errorMessage: undefined,
      }));

      setActiveBatchItemId((curr) => {
        if (!curr) return itemId;
        const currItem = batchQueueRef.current.find((i) => i.id === curr);
        return currItem && (currItem.status === 'ready' || currItem.status === 'saved')
          ? curr
          : itemId;
      });
      return true;
    } catch (err) {
      if (!isMountedRef.current) return false;
      updateBatchItem(itemId, (prev) => ({
        ...prev,
        status: 'error',
        errorMessage:
          err instanceof Error
            ? err.message
            : isSw
              ? 'Imeshindwa kusoma nyaraka hii.'
              : 'Failed to scan document.',
      }));
      return false;
    }
  };

  const runSequentialBatchQueue = async (retryFailedFirst = false) => {
    if (!user || !activeBusiness || batchProcessing) return;
    setBanner(null);

    if (retryFailedFirst) {
      setBatchQueue((prev) => {
        const next = prev.map((item) =>
          item.status === 'error'
            ? { ...item, status: 'queued' as BatchScanItemStatus, errorMessage: undefined }
            : item,
        );
        batchQueueRef.current = next;
        return next;
      });
    }

    batchCancelRef.current = false;
    setBatchProcessing(true);

    let okCount = 0;
    let errCount = 0;

    try {
      const idsToRun = batchQueueRef.current
        .filter((i) => i.status === 'queued')
        .map((i) => i.id);

      for (const itemId of idsToRun) {
        if (batchCancelRef.current || !isMountedRef.current) break;
        const stillQueued = batchQueueRef.current.some(
          (i) => i.id === itemId && i.status === 'queued',
        );
        if (!stillQueued) continue;

        const success = await processSingleBatchItem(itemId);
        if (success) okCount += 1;
        else errCount += 1;
      }
    } finally {
      if (isMountedRef.current) {
        setBatchProcessing(false);
        const firstReady = findFirstReviewableBatchItem(batchQueueRef.current);
        if (firstReady) {
          setActiveBatchItemId((curr) => curr ?? firstReady.id);
        }
        if (okCount > 0 || errCount > 0) {
          setBanner({
            type: errCount > 0 ? 'warn' : 'ok',
            text: isSw
              ? `Uchakataji wa foleni umekamilika: ${okCount} tayari kukaguliwa, ${errCount} zinahitaji ukaguzi.`
              : `Batch scan finished: ${okCount} ready for review${errCount > 0 ? `, ${errCount} failed (you can retry them)` : ''}.`,
          });
        }
      }
    }
  };

  const handleRetrySingleBatchItem = async (itemId: string) => {
    if (batchProcessing) return;
    setBatchProcessing(true);
    try {
      await processSingleBatchItem(itemId);
    } finally {
      if (isMountedRef.current) setBatchProcessing(false);
    }
  };

  const handleRemoveBatchItem = (itemId: string) => {
    const target = batchQueueRef.current.find((i) => i.id === itemId);
    if (!target || isBatchItemProcessing(target.status) || target.status === 'saving') return;

    if (target.previewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(target.previewUrl);
    }
    if (target.storedImageRef && !retainCloudPhoto) {
      void deleteSmartScanImageFromStorage(target.storedImageRef.storagePath).catch(() => undefined);
    }

    setBatchQueue((prev) => {
      const next = prev.filter((i) => i.id !== itemId);
      batchQueueRef.current = next;
      if (activeBatchItemId === itemId) {
        setActiveBatchItemId(findFirstReviewableBatchItem(next)?.id ?? null);
      }
      return next;
    });
  };

  const handleClearBatchItems = (onlySaved: boolean) => {
    setBatchQueue((prev) => {
      const kept: BatchScanQueueItem[] = [];
      for (const item of prev) {
        const shouldRemove = onlySaved
          ? item.status === 'saved'
          : !isBatchItemProcessing(item.status) && item.status !== 'saving';
        if (shouldRemove) {
          if (item.previewUrl.startsWith('blob:')) URL.revokeObjectURL(item.previewUrl);
          if (item.storedImageRef && !retainCloudPhoto && item.status !== 'saved') {
            void deleteSmartScanImageFromStorage(item.storedImageRef.storagePath).catch(
              () => undefined,
            );
          }
        } else {
          kept.push(item);
        }
      }
      batchQueueRef.current = kept;
      if (!kept.some((i) => i.id === activeBatchItemId)) {
        setActiveBatchItemId(findFirstReviewableBatchItem(kept)?.id ?? null);
      }
      return kept;
    });
  };

  const batchStats = useMemo(() => computeBatchQueueStats(batchQueue), [batchQueue]);

  const activeBatchItem = useMemo(() => {
    if (queueMode !== 'batch') return null;
    if (activeBatchItemId) {
      const found = batchQueue.find((i) => i.id === activeBatchItemId);
      if (found) return found;
    }
    return findFirstReviewableBatchItem(batchQueue);
  }, [queueMode, batchQueue, activeBatchItemId]);

  const activeExtraction = queueMode === 'batch' ? activeBatchItem?.extraction ?? null : extraction;
  const activePreparedImage =
    queueMode === 'batch' ? activeBatchItem?.preparedImage ?? null : preparedImage;
  const activeStoredImageRef =
    queueMode === 'batch' ? activeBatchItem?.storedImageRef ?? null : storedImageRef;

  const handleDeleteStoredPhoto = async () => {
    setDeletingPhoto(true);
    try {
      if (queueMode === 'batch' && activeBatchItem) {
        if (activeBatchItem.storedImageRef) {
          await deleteSmartScanImageFromStorage(activeBatchItem.storedImageRef.storagePath);
        }
        updateBatchItem(activeBatchItem.id, (prev) => ({
          ...prev,
          storedImageRef: null,
          preparedImage: null,
        }));
      } else {
        if (storedImageRef) {
          await deleteSmartScanImageFromStorage(storedImageRef.storagePath);
          setStoredImageRef(null);
        }
        setPreparedImage(null);
      }
      setBanner({
        type: 'ok',
        text: isSw
          ? 'Picha ya nyaraka imefutwa kwa usalama.'
          : 'Scanned photo has been deleted permanently.',
      });
    } catch {
      setBanner({
        type: 'err',
        text: isSw ? 'Imeshindwa kufuta picha kutoka hifadhi.' : 'Unable to delete scanned photo from storage.',
      });
    } finally {
      setDeletingPhoto(false);
    }
  };

  const updateExtraction = (updater: (prev: SmartScanExtractionResult) => SmartScanExtractionResult) => {
    if (queueMode === 'batch' && activeBatchItem) {
      if (activeBatchItem.status === 'saved') return;
      updateBatchItem(activeBatchItem.id, (prev) => {
        if (!prev.extraction) return prev;
        return {
          ...prev,
          extraction: recalculateScanTotals(updater(prev.extraction)),
        };
      });
      return;
    }
    setExtraction((prev) => {
      if (!prev) return prev;
      return recalculateScanTotals(updater(prev));
    });
  };

  const switchTargetForm = (nextTarget: SmartScanTargetForm) => {
    setSelectedOrderListingId('');
    updateExtraction((prev) => changeScanTargetCategory(prev, nextTarget, products));
  };

  const updateItemRow = (rowId: string, patch: Partial<SmartScanItem>) => {
    updateExtraction((prev) => {
      const nextItems = prev.items.map((item) => (item.id === rowId ? { ...item, ...patch } : item));
      return attachCatalogMatches({ ...prev, items: nextItems }, products);
    });
  };

  const addBlankRow = () => {
    updateExtraction((prev) => ({
      ...prev,
      items: [
        ...prev.items,
        {
          id: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          name: '',
          sku: '',
          quantity: 1,
          unitPrice: 0,
          costPrice: 0,
          sellingPrice: 0,
          lineTotal: 0,
          category: 'General',
          unit: 'pcs',
          confidence: 'high',
          uncertainFields: [],
          missingFields: ['name'],
          selected: true,
          matchType: 'none',
          duplicateAction: 'create_new',
        },
      ],
    }));
  };

  const removeRow = (rowId: string) => {
    updateExtraction((prev) => ({
      ...prev,
      items: prev.items.filter((i) => i.id !== rowId),
    }));
  };

  const customerMatch = useMemo(() => {
    if (!activeExtraction) return { matchReason: 'none' as const };
    return matchExistingCustomer(
      activeExtraction.customerName,
      activeExtraction.customerPhone,
      activeExtraction.customerEmail,
      customers,
    );
  }, [activeExtraction, customers]);

  const supplierMatch = useMemo(() => {
    if (!activeExtraction) return { matchReason: 'none' as const };
    return matchExistingSupplier(
      activeExtraction.supplierName || activeExtraction.vendorName,
      activeExtraction.supplierPhone,
      activeExtraction.supplierEmail,
      suppliers,
    );
  }, [activeExtraction, suppliers]);

  const duplicateDocRef = useMemo(() => {
    if (!activeExtraction) return { isDuplicate: false };
    return checkDuplicateDocumentReference({
      documentNumber: activeExtraction.documentNumber,
      targetForm: activeExtraction.recommendedTargetForm,
      sales,
      purchases,
      expenses,
      incomes,
      marketplaceOrders,
    });
  }, [activeExtraction, sales, purchases, expenses, incomes, marketplaceOrders]);

  const activeListings = useMemo(
    () => marketplaceListings.filter((l) => l.status === 'active'),
    [marketplaceListings],
  );
  const selectedOrderListing = useMemo(
    () => activeListings.find((l) => l.id === selectedOrderListingId),
    [activeListings, selectedOrderListingId],
  );

  if (!user || !activeBusiness) return null;

  const actorLabel = user.displayName || user.email || user.uid;

  const handleRescanImage = async () => {
    if (queueMode === 'batch' && activeBatchItem) {
      if (batchProcessing || activeBatchItem.status === 'saved') return;
      await handleRetrySingleBatchItem(activeBatchItem.id);
      return;
    }
    if (!preparedImage) {
      uploadInputRef.current?.click();
      return;
    }
    await runExtractionWithPrepared(preparedImage, scanMode);
  };

  const handleCancelReview = () => {
    setEditDetailsExpanded(false);
    setSelectedOrderListingId('');
    if (queueMode === 'batch' && activeBatchItem) {
      handleRemoveBatchItem(activeBatchItem.id);
      setBanner({
        type: 'warn',
        text: t('smartScan.cancelledNotice'),
      });
      return;
    }
    if (storedImageRef && !retainCloudPhoto) {
      void deleteSmartScanImageFromStorage(storedImageRef.storagePath).catch(() => undefined);
      setStoredImageRef(null);
    }
    setExtraction(null);
    setPreparedImage(null);
    setStage('idle');
    setBanner({
      type: 'warn',
      text: t('smartScan.cancelledNotice'),
    });
  };

  const handleEditInformation = () => {
    setEditDetailsExpanded((prev) => !prev);
    reviewFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleConfirmAndSave = async () => {
    if (!activeExtraction) return;
    if (activeExtraction.recommendedTargetForm === 'unassigned') {
      setBanner({
        type: 'err',
        text: t('smartScan.unknownCategoryWarning'),
      });
      return;
    }

    if (queueMode === 'batch' && activeBatchItem) {
      if (activeBatchItem.status === 'saved' || activeBatchItem.status === 'saving') return;
      setSaving(true);
      setBanner(null);
      updateBatchItem(activeBatchItem.id, (prev) => ({ ...prev, status: 'saving' }));

      try {
        const summary = await commitSmartScanToModule({
          extraction: activeExtraction,
          businessId: activeBusiness.id,
          ownerId: activeBusiness.ownerId,
          actorUid: user.uid,
          actorLabel,
          currency: activeBusiness.currency,
          todayBizDate,
          existingProducts: products,
          existingCustomers: customers,
          existingSuppliers: suppliers,
          selectedOrderListing,
          receivePurchaseImmediately,
          autoCreateMissingSaleProducts,
          updateMatchedCustomer,
          updateMatchedSupplier,
          storedImageUrl: retainCloudPhoto ? activeBatchItem.storedImageRef?.downloadUrl : undefined,
        });

        if (activeBatchItem.storedImageRef && !retainCloudPhoto) {
          void deleteSmartScanImageFromStorage(activeBatchItem.storedImageRef.storagePath).catch(
            () => undefined,
          );
        }

        updateBatchItem(activeBatchItem.id, (prev) => ({
          ...prev,
          status: 'saved',
          saveSummary: summary.summaryText,
          storedImageRef: retainCloudPhoto ? prev.storedImageRef : null,
        }));

        const nextReady = findNextReadyBatchItem(batchQueueRef.current, activeBatchItem.id);
        if (nextReady) {
          setActiveBatchItemId(nextReady.id);
        }

        setBanner({
          type: 'ok',
          text: isSw
            ? `Nyaraka imehifadhiwa (${summary.summaryText}).`
            : `Document verified and saved (${summary.summaryText}).`,
        });
      } catch (err) {
        updateBatchItem(activeBatchItem.id, (prev) => ({ ...prev, status: 'ready' }));
        setBanner({
          type: 'err',
          text:
            err instanceof Error
              ? err.message
              : isSw
                ? 'Imeshindwa kuhifadhi rekodi.'
                : 'Failed to save extracted records.',
        });
      } finally {
        setSaving(false);
      }
      return;
    }

    setSaving(true);
    setBanner(null);

    try {
      const summary = await commitSmartScanToModule({
        extraction: activeExtraction,
        businessId: activeBusiness.id,
        ownerId: activeBusiness.ownerId,
        actorUid: user.uid,
        actorLabel,
        currency: activeBusiness.currency,
        todayBizDate,
        existingProducts: products,
        existingCustomers: customers,
        existingSuppliers: suppliers,
        selectedOrderListing,
        receivePurchaseImmediately,
        autoCreateMissingSaleProducts,
        updateMatchedCustomer,
        updateMatchedSupplier,
        storedImageUrl: retainCloudPhoto ? storedImageRef?.downloadUrl : undefined,
      });

      if (storedImageRef && !retainCloudPhoto) {
        void deleteSmartScanImageFromStorage(storedImageRef.storagePath).catch(() => undefined);
        setStoredImageRef(null);
      }

      setExtraction(null);
      setPreparedImage(null);
      setEditDetailsExpanded(false);
      setStage('idle');
      setBanner({
        type: 'ok',
        text: isSw
          ? `Imethibitishwa na kuhifadhiwa (${summary.summaryText}).`
          : `Verified and saved cleanly (${summary.summaryText}).`,
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : isSw
              ? 'Imeshindwa kuhifadhi rekodi.'
              : 'Failed to save extracted records.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAllReadyBatch = async () => {
    if (batchSavingAll || batchProcessing) return;
    const readyItems = batchQueueRef.current.filter((i) => i.status === 'ready' && i.extraction);
    if (readyItems.length === 0) return;

    setBatchSavingAll(true);
    setBanner(null);

    let workingProducts: Product[] = [...products];
    let workingCustomers: Customer[] = [...customers];
    let workingSuppliers: Supplier[] = [...suppliers];
    const workingSales: Sale[] = [...sales];
    const workingPurchases: Purchase[] = [...purchases];
    const workingExpenses: Expense[] = [...expenses];
    const workingIncomes: Income[] = [...incomes];
    const workingOrders: MarketplaceOrder[] = [...marketplaceOrders];

    let savedCount = 0;
    let skippedReviewCount = 0;
    let firstAttentionId: string | null = null;

    try {
      for (const item of readyItems) {
        if (!item.extraction || !isMountedRef.current) continue;
        const reconciled = reconcileBatchExtractionWithCatalog(item.extraction, workingProducts);
        const dupRef = checkDuplicateDocumentReference({
          documentNumber: reconciled.documentNumber,
          targetForm: reconciled.recommendedTargetForm,
          sales: workingSales,
          purchases: workingPurchases,
          expenses: workingExpenses,
          incomes: workingIncomes,
          marketplaceOrders: workingOrders,
        });

        if (
          reconciled.recommendedTargetForm === 'unassigned' ||
          reconciled.requiresManualCategorySelection ||
          reconciled.classificationConfidence === 'low' ||
          reconciled.missingFields.length > 0 ||
          dupRef.isDuplicate
        ) {
          skippedReviewCount += 1;
          if (!firstAttentionId) firstAttentionId = item.id;
          updateBatchItem(item.id, (prev) => ({
            ...prev,
            extraction: reconciled,
            errorMessage: dupRef.isDuplicate
              ? isSw
                ? `Namba #${dupRef.existingLabel} tayari ipo.`
                : `Duplicate reference #${dupRef.existingLabel}.`
              : reconciled.recommendedTargetForm === 'unassigned'
                ? isSw
                  ? 'Chagua kundi la nyaraka kabla ya kuhifadhi.'
                  : 'Select document category manually before saving.'
                : isSw
                  ? `Kamilisha sehemu zinazohitaji ukaguzi (${reconciled.missingFields.join(', ') || 'uhakika mdogo'}).`
                  : `Review required (${reconciled.missingFields.join(', ') || 'low confidence'}).`,
          }));
          continue;
        }

        updateBatchItem(item.id, (prev) => ({
          ...prev,
          extraction: reconciled,
          status: 'saving',
          errorMessage: undefined,
        }));

        try {
          const summary = await commitSmartScanToModule({
            extraction: reconciled,
            businessId: activeBusiness.id,
            ownerId: activeBusiness.ownerId,
            actorUid: user.uid,
            actorLabel,
            currency: activeBusiness.currency,
            todayBizDate,
            existingProducts: workingProducts,
            existingCustomers: workingCustomers,
            existingSuppliers: workingSuppliers,
            receivePurchaseImmediately,
            autoCreateMissingSaleProducts,
            updateMatchedCustomer,
            updateMatchedSupplier,
            storedImageUrl: retainCloudPhoto ? item.storedImageRef?.downloadUrl : undefined,
          });

          if (summary.createdProducts && summary.createdProducts.length > 0) {
            workingProducts = [...workingProducts, ...summary.createdProducts];
          }
          if (summary.updatedProductQuantities) {
            const qtyMap = summary.updatedProductQuantities;
            workingProducts = workingProducts.map((p) =>
              p.id in qtyMap ? { ...p, quantity: qtyMap[p.id] } : p,
            );
          }
          if (summary.createdCustomer) {
            workingCustomers = [...workingCustomers, summary.createdCustomer];
          }
          if (summary.createdSupplier) {
            workingSuppliers = [...workingSuppliers, summary.createdSupplier];
          }
          if (reconciled.documentNumber.trim()) {
            const ref = reconciled.documentNumber.trim();
            if (reconciled.recommendedTargetForm === 'sale' || reconciled.recommendedTargetForm === 'debt') {
              workingSales.push({ invoiceNumber: ref } as Sale);
            } else if (reconciled.recommendedTargetForm === 'purchase') {
              workingPurchases.push({ orderNumber: ref } as Purchase);
            } else if (reconciled.recommendedTargetForm === 'expense') {
              workingExpenses.push({ reference: ref } as Expense);
            } else if (reconciled.recommendedTargetForm === 'income') {
              workingIncomes.push({ title: ref, notes: ref } as Income);
            } else if (reconciled.recommendedTargetForm === 'order') {
              workingOrders.push({ orderNumber: ref } as MarketplaceOrder);
            }
          }

          if (item.storedImageRef && !retainCloudPhoto) {
            void deleteSmartScanImageFromStorage(item.storedImageRef.storagePath).catch(
              () => undefined,
            );
          }

          updateBatchItem(item.id, (prev) => ({
            ...prev,
            status: 'saved',
            saveSummary: summary.summaryText,
            storedImageRef: retainCloudPhoto ? prev.storedImageRef : null,
          }));
          savedCount += 1;
        } catch (err) {
          skippedReviewCount += 1;
          if (!firstAttentionId) firstAttentionId = item.id;
          updateBatchItem(item.id, (prev) => ({
            ...prev,
            status: 'ready',
            errorMessage:
              err instanceof Error
                ? err.message
                : isSw
                  ? 'Imeshindwa kuhifadhi.'
                  : 'Failed to save item.',
          }));
        }
      }
    } finally {
      if (isMountedRef.current) {
        setBatchSavingAll(false);
        if (firstAttentionId) {
          setActiveBatchItemId(firstAttentionId);
        }
        setBanner({
          type: skippedReviewCount > 0 ? 'warn' : 'ok',
          text: isSw
            ? `${savedCount} zimehifadhiwa${skippedReviewCount > 0 ? `, ${skippedReviewCount} zinahitaji ukaguzi kabla ya kuhifadhi` : ''}.`
            : `Saved ${savedCount} document(s)${skippedReviewCount > 0 ? ` · ${skippedReviewCount} require manual review before saving` : ''}.`,
        });
      }
    }
  };

  const handleOpenInModuleForm = () => {
    if (!activeExtraction || activeExtraction.recommendedTargetForm === 'unassigned') return;
    saveSmartScanHandoff(activeBusiness.id, activeExtraction);
    navigate(TARGET_FORM_ROUTES[activeExtraction.recommendedTargetForm]);
  };

  const scanModes: Array<{
    id: SmartScanMode;
    label: string;
    desc: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    {
      id: 'document',
      label: t('smartScan.modes.document'),
      desc: t('smartScan.modes.documentDesc'),
      icon: ScanLine,
    },
    {
      id: 'product_list',
      label: t('smartScan.modes.productList'),
      desc: t('smartScan.modes.productListDesc'),
      icon: Package,
    },
    {
      id: 'receipt',
      label: t('smartScan.modes.receipt'),
      desc: t('smartScan.modes.receiptDesc'),
      icon: Receipt,
    },
    {
      id: 'invoice',
      label: t('smartScan.modes.invoice'),
      desc: t('smartScan.modes.invoiceDesc'),
      icon: FileText,
    },
  ];

  const targetFormOptions: Array<{
    id: SmartScanTargetForm;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'order', label: t('smartScan.targets.order'), icon: ShoppingBag },
    { id: 'expense', label: t('smartScan.targets.expense'), icon: FileText },
    { id: 'income', label: t('smartScan.targets.income'), icon: Wallet },
    { id: 'sale', label: t('smartScan.targets.sale'), icon: Receipt },
    { id: 'debt', label: t('smartScan.targets.debt'), icon: Landmark },
    { id: 'inventory', label: t('smartScan.targets.inventory'), icon: Package },
    { id: 'purchase', label: t('smartScan.targets.purchase'), icon: FileSpreadsheet },
    { id: 'customer', label: t('smartScan.targets.customer'), icon: UserCheck },
    { id: 'supplier', label: t('smartScan.targets.supplier'), icon: Truck },
  ];

  const confidenceStyle = (conf: 'high' | 'medium' | 'low') => {
    if (conf === 'high') {
      return 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800';
    }
    if (conf === 'low') {
      return 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800';
    }
    return 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800';
  };

  const confidenceLabel = (conf: 'high' | 'medium' | 'low') => {
    if (conf === 'high') return isSw ? 'Uhakika Mkubwa' : 'High Confidence';
    if (conf === 'low') return isSw ? 'Uhakika Mdogo' : 'Low Confidence';
    return isSw ? 'Uhakika wa Kati' : 'Medium Confidence';
  };

  const isFieldUncertain = (field: string) =>
    Boolean(
      activeExtraction?.uncertainFields.includes(field) ||
        activeExtraction?.missingFields.includes(field),
    );

  return (
    <div className="space-y-5 max-w-6xl mx-auto">
      {/* Page Title */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight text-slate-900 dark:text-slate-100 flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-teal-600 text-white flex items-center justify-center shrink-0">
              <ScanLine className="w-5 h-5" />
            </span>
            <span>{t('smartScan.title')}</span>
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            {t('smartScan.subtitle')}
          </p>
        </div>

        <div className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs text-slate-600 dark:text-slate-300 shrink-0">
          <ShieldCheck className="w-4 h-4 text-teal-600 shrink-0" />
          <span>{t('smartScan.reviewNotice')}</span>
        </div>
      </div>

      {/* Feedback Banner */}
      {banner && (
        <div
          role="status"
          className={`px-4 py-3 rounded-xl border text-xs font-medium flex flex-wrap items-center justify-between gap-3 ${
            banner.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : banner.type === 'warn'
                ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          }`}
        >
          <span className="flex-1 min-w-0">{banner.text}</span>
          <div className="flex items-center gap-2 shrink-0">
            {stage === 'error' && preparedImage && (
              <button
                type="button"
                onClick={() => void runExtractionWithPrepared(preparedImage)}
                className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold hover:opacity-90"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{t('smartScan.retryScan')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="px-2 py-1 underline"
            >
              {t('common.close')}
            </button>
          </div>
        </div>
      )}

      {/* Step 1: Scan Mode Selection & Capture / Upload Controls */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
        {/* Single vs Batch Mode Switch */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div
            role="tablist"
            aria-label="Scan workflow mode"
            className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700"
          >
            <button
              type="button"
              role="tab"
              aria-selected={queueMode === 'single'}
              onClick={() => setQueueMode('single')}
              className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                queueMode === 'single'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <ScanLine className="w-3.5 h-3.5 shrink-0" />
              <span>{t('smartScan.batch.singleTab')}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={queueMode === 'batch'}
              onClick={() => setQueueMode('batch')}
              className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                queueMode === 'batch'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Layers className="w-3.5 h-3.5 shrink-0" />
              <span>{t('smartScan.batch.batchTab')}</span>
              {batchQueue.length > 0 && (
                <span className="font-mono-tabular text-[11px] opacity-80">
                  ({batchQueue.length})
                </span>
              )}
            </button>
          </div>

          <div className="text-xs text-slate-500 dark:text-slate-400">
            {queueMode === 'batch'
              ? isSw
                ? `Weka hadi nyaraka ${MAX_SMART_SCAN_BATCH_SIZE} kwa mfuatano`
                : `Queue up to ${MAX_SMART_SCAN_BATCH_SIZE} documents sequentially`
              : isSw
                ? 'Soma nyaraka moja na uhakiki moja kwa moja'
                : 'Scan and verify one document at a time'}
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          {scanModes.map((m) => {
            const Icon = m.icon;
            const active = scanMode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setScanMode(m.id)}
                className={`p-3 rounded-xl border text-start transition-colors min-h-[68px] flex flex-col justify-between gap-1 ${
                  active
                    ? 'border-teal-600 bg-teal-50/70 dark:bg-teal-950/40 text-teal-900 dark:text-teal-200'
                    : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/70 text-slate-700 dark:text-slate-300'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-teal-600' : 'text-slate-400'}`} />
                  <span className="truncate">{m.label}</span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                  {m.desc}
                </p>
              </button>
            );
          })}
        </div>

        {/* Capture & Upload Buttons */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            disabled={
              queueMode === 'single' &&
              (stage === 'compressing' || stage === 'uploading' || stage === 'analyzing')
            }
            onClick={() => {
              setCameraBatchNotice(null);
              void startLiveCamera();
            }}
            className="w-full min-h-[52px] px-5 rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-sm font-semibold hover:opacity-95 disabled:opacity-50 inline-flex items-center justify-center gap-2.5 transition-opacity"
          >
            <Camera className="w-5 h-5 shrink-0" />
            <span>
              {queueMode === 'batch'
                ? t('smartScan.batch.captureToQueue')
                : t('smartScan.takePhoto')}
            </span>
          </button>

          <button
            type="button"
            disabled={
              queueMode === 'single' &&
              (stage === 'compressing' || stage === 'uploading' || stage === 'analyzing')
            }
            onClick={() => uploadInputRef.current?.click()}
            className="w-full min-h-[52px] px-5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 text-sm font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 inline-flex items-center justify-center gap-2.5 transition-colors"
          >
            <Upload className="w-5 h-5 shrink-0" />
            <span>
              {queueMode === 'batch'
                ? t('smartScan.batch.addMorePhotos')
                : t('smartScan.uploadImage')}
            </span>
          </button>

          {/* Hidden Inputs */}
          <input
            ref={cameraFallbackInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              const files = e.target.files;
              if (files && files.length > 0) {
                if (queueMode === 'batch' || files.length > 1) {
                  enqueueBatchFiles(files);
                } else {
                  void processImageFile(files[0]);
                }
              }
              e.target.value = '';
            }}
          />
          <input
            ref={uploadInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple={queueMode === 'batch'}
            className="hidden"
            onChange={(e) => {
              const files = e.target.files;
              if (files && files.length > 0) {
                if (queueMode === 'batch' || files.length > 1) {
                  enqueueBatchFiles(files);
                } else {
                  void processImageFile(files[0]);
                }
              }
              e.target.value = '';
            }}
          />
        </div>

        {/* Data Retention Control */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-slate-600 dark:text-slate-400">
          <label className="inline-flex items-center gap-2 cursor-pointer select-none min-h-[36px]">
            <input
              type="checkbox"
              checked={retainCloudPhoto}
              onChange={(e) => setRetainCloudPhoto(e.target.checked)}
              className="rounded border-slate-300 text-teal-600 focus:ring-teal-600"
            />
            <span>{t('smartScan.retainCloudPhoto')}</span>
          </label>
          <span className="text-[11px] text-slate-500">
            {isSw
              ? 'Inasaidia maandishi yaliyoandikwa kwa mkono na kuchapishwa (Kiswahili & English)'
              : 'Supports handwritten & printed documents (Swahili & English)'}
          </span>
        </div>
      </section>

      {/* Batch Queue Panel */}
      {queueMode === 'batch' && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-display font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Layers className="w-4 h-4 text-teal-600 shrink-0" />
                <span>{t('smartScan.batch.queueTitle')}</span>
                <span className="font-mono-tabular text-xs font-semibold text-slate-500 dark:text-slate-400">
                  ({batchStats.total})
                </span>
              </h2>
              {batchStats.total > 0 && (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono-tabular">
                  <span>
                    {batchStats.queued} {t('smartScan.batch.queuedLabel')}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {batchStats.ready} {t('smartScan.batch.readyLabel')}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {batchStats.saved} {t('smartScan.batch.savedLabel')}
                  </span>
                  {batchStats.error > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-rose-600 dark:text-rose-400 font-semibold">
                        {batchStats.error} {t('smartScan.batch.failedLabel')}
                      </span>
                    </>
                  )}
                </div>
              )}
            </div>

            {batchStats.total > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                {batchProcessing ? (
                  <button
                    type="button"
                    onClick={() => {
                      batchCancelRef.current = true;
                    }}
                    className="min-h-[42px] px-4 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Pause className="w-3.5 h-3.5" />
                    <span>{t('smartScan.batch.pauseQueue')}</span>
                  </button>
                ) : (
                  batchStats.queued > 0 && (
                    <button
                      type="button"
                      onClick={() => void runSequentialBatchQueue(false)}
                      className="min-h-[42px] px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>
                        {t('smartScan.batch.processQueue')} ({batchStats.queued})
                      </span>
                    </button>
                  )
                )}

                {!batchProcessing && batchStats.error > 0 && (
                  <button
                    type="button"
                    onClick={() => void runSequentialBatchQueue(true)}
                    className="min-h-[42px] px-3.5 rounded-xl border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30 inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>
                      {t('smartScan.batch.retryFailed')} ({batchStats.error})
                    </span>
                  </button>
                )}

                {!batchProcessing && batchStats.ready > 0 && (
                  <button
                    type="button"
                    disabled={batchSavingAll}
                    onClick={() => void handleSaveAllReadyBatch()}
                    className="min-h-[42px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    {batchSavingAll ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {t('smartScan.batch.saveAllReady')} ({batchStats.ready})
                    </span>
                  </button>
                )}

                {batchStats.saved > 0 && !batchProcessing && !batchSavingAll && (
                  <button
                    type="button"
                    onClick={() => handleClearBatchItems(true)}
                    className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    {t('smartScan.batch.clearCompleted')}
                  </button>
                )}

                {!batchProcessing && !batchSavingAll && (
                  <button
                    type="button"
                    onClick={() => handleClearBatchItems(false)}
                    className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    {t('smartScan.batch.clearAll')}
                  </button>
                )}
              </div>
            )}
          </div>

          {batchStats.total > 0 && (batchProcessing || batchStats.processedCount > 0) && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                <span>
                  {batchProcessing
                    ? isSw
                      ? 'Inachakata kwa mfuatano...'
                      : 'Processing sequentially...'
                    : isSw
                      ? 'Maendeleo ya foleni'
                      : 'Sequential queue progress'}
                </span>
                <span>
                  {batchStats.processedCount} / {batchStats.total}
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-teal-600 transition-all duration-300"
                  style={{
                    width: `${
                      batchStats.total > 0
                        ? Math.round((batchStats.processedCount / batchStats.total) * 100)
                        : 0
                    }%`,
                  }}
                />
              </div>
            </div>
          )}

          {batchQueue.length === 0 ? (
            <div className="py-8 px-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500 dark:text-slate-400">
              {t('smartScan.batch.queueEmpty')}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              {batchQueue.map((item, idx) => {
                const isSelected = activeBatchItem?.id === item.id;
                const processing = isBatchItemProcessing(item.status);
                const reviewable = Boolean(item.extraction) && (item.status === 'ready' || item.status === 'saved');

                const statusText =
                  item.status === 'queued'
                    ? t('smartScan.batch.queuedLabel')
                    : item.status === 'compressing'
                      ? t('smartScan.stageCompressing')
                      : item.status === 'uploading'
                        ? t('smartScan.stageUploading')
                        : item.status === 'analyzing'
                          ? t('smartScan.batch.processingLabel')
                          : item.status === 'ready'
                            ? t('smartScan.batch.readyLabel')
                            : item.status === 'saving'
                              ? t('smartScan.batch.savingLabel')
                              : item.status === 'saved'
                                ? t('smartScan.batch.savedLabel')
                                : t('smartScan.batch.failedLabel');

                return (
                  <div
                    key={item.id}
                    className={`p-3 flex flex-wrap items-center justify-between gap-3 transition-colors ${
                      isSelected
                        ? 'bg-teal-50/70 dark:bg-teal-950/30'
                        : 'bg-white dark:bg-slate-900 hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={!reviewable}
                      onClick={() => {
                        if (reviewable) setActiveBatchItemId(item.id);
                      }}
                      className="flex items-center gap-3 flex-1 min-w-0 text-start disabled:cursor-default"
                    >
                      <img
                        src={item.preparedImage?.dataUrl || item.previewUrl}
                        alt={item.fileName}
                        referrerPolicy="no-referrer"
                        className="w-12 h-12 rounded-lg object-cover border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 shrink-0"
                      />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                          <span className="font-mono-tabular text-slate-400">#{idx + 1}</span>
                          <span className="truncate">{item.fileName}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                          <span
                            className={`inline-flex items-center gap-1 font-medium ${
                              item.status === 'saved'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : item.status === 'error'
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : item.status === 'ready'
                                    ? 'text-teal-700 dark:text-teal-300'
                                    : processing || item.status === 'saving'
                                      ? 'text-amber-700 dark:text-amber-300'
                                      : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {(processing || item.status === 'saving') && (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            )}
                            {item.status === 'saved' && <CheckCircle2 className="w-3 h-3" />}
                            {item.status === 'error' && <AlertTriangle className="w-3 h-3" />}
                            <span>{statusText}</span>
                          </span>

                          {item.extraction && (
                            <>
                              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                                ·
                              </span>
                              <span className="text-slate-600 dark:text-slate-300">
                                {t(`smartScan.targets.${item.extraction.recommendedTargetForm}`)}
                              </span>
                              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                                ·
                              </span>
                              <span className="font-mono-tabular text-slate-600 dark:text-slate-300">
                                {item.extraction.items.length}{' '}
                                {isSw ? 'bidhaa' : 'item(s)'}
                              </span>
                            </>
                          )}
                        </div>
                        {item.errorMessage && (
                          <div className="text-[11px] text-rose-600 dark:text-rose-400 truncate">
                            {item.errorMessage}
                          </div>
                        )}
                        {item.saveSummary && (
                          <div className="text-[11px] text-emerald-700 dark:text-emerald-400 truncate">
                            {item.saveSummary}
                          </div>
                        )}
                      </div>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {item.status === 'error' && !batchProcessing && (
                        <button
                          type="button"
                          onClick={() => void handleRetrySingleBatchItem(item.id)}
                          className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>{t('smartScan.retryScan')}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={processing || item.status === 'saving'}
                        onClick={() => handleRemoveBatchItem(item.id)}
                        aria-label={t('common.delete')}
                        className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-40"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Live Camera Viewfinder Modal */}
      {cameraOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/90 flex flex-col items-center justify-center p-4">
          <div className="w-full max-w-lg bg-slate-900 border border-slate-700 rounded-2xl overflow-hidden flex flex-col">
            <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between text-white">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <span>{t('smartScan.takePhoto')}</span>
                {queueMode === 'batch' && (
                  <span className="text-xs font-mono-tabular text-teal-300">
                    · {batchQueue.length} {t('smartScan.batch.queuedLabel').toLowerCase()}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={stopCameraStream}
                aria-label={t('common.close')}
                className="p-2 rounded-lg text-slate-300 hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="relative bg-black aspect-[4/3] flex items-center justify-center">
              {cameraStarting && (
                <Loader2 className="w-7 h-7 animate-spin text-teal-400" />
              )}
              <video
                ref={videoRef}
                playsInline
                autoPlay
                muted
                className="w-full h-full object-cover"
              />
            </div>
            {cameraBatchNotice && (
              <div className="px-4 py-2 text-xs text-emerald-300 bg-emerald-950/60">
                {cameraBatchNotice}
              </div>
            )}
            {cameraError && (
              <div className="px-4 py-2 text-xs text-rose-300 bg-rose-950/60">{cameraError}</div>
            )}
            <div className="p-4 flex flex-wrap items-center justify-between gap-2.5">
              <button
                type="button"
                onClick={() => {
                  stopCameraStream();
                  cameraFallbackInputRef.current?.click();
                }}
                className="px-3.5 min-h-[44px] rounded-xl border border-slate-700 text-slate-200 text-xs font-medium hover:bg-slate-800"
              >
                {isSw ? 'Tumia Kamera ya Simu' : 'Use Device Camera'}
              </button>
              <div className="flex items-center gap-2">
                {queueMode === 'batch' && batchQueue.length > 0 && (
                  <button
                    type="button"
                    onClick={stopCameraStream}
                    className="px-4 min-h-[48px] rounded-xl border border-slate-600 text-white text-xs font-semibold hover:bg-slate-800"
                  >
                    {t('smartScan.batch.doneCapturing')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void captureCameraFrame()}
                  className="px-5 min-h-[48px] rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-sm font-semibold inline-flex items-center gap-2"
                >
                  <Camera className="w-4 h-4" />
                  <span>
                    {queueMode === 'batch'
                      ? t('smartScan.batch.captureToQueue')
                      : isSw
                        ? 'Piga Picha'
                        : 'Capture'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Multi-step Scanning Progress (Single Mode) */}
      {queueMode === 'single' &&
        (stage === 'compressing' || stage === 'uploading' || stage === 'analyzing') && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-3">
            <Loader2 className="w-5 h-5 animate-spin text-teal-600 shrink-0" />
            <div>
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {stage === 'compressing'
                  ? t('smartScan.stageCompressing')
                  : stage === 'uploading'
                    ? t('smartScan.stageUploading')
                    : t('smartScan.stageAnalyzing')}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {preparedImage
                  ? `${Math.round(preparedImage.optimizedBytes / 1024)} KB · ${
                      isSw ? 'Inachakata kwa usalama' : 'Optimized for mobile bandwidth'
                    }`
                  : isSw
                    ? 'Inaandaa picha...'
                    : 'Preparing image...'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 text-[11px] font-medium">
            <div
              className={`px-3 py-2 rounded-lg border ${
                stage === 'compressing'
                  ? 'border-teal-500 bg-teal-50 dark:bg-teal-950/30 text-teal-800 dark:text-teal-200'
                  : 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/50 dark:bg-emerald-950/20 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              1. {isSw ? 'Punguza Ukubwa' : 'Optimize'}
            </div>
            <div
              className={`px-3 py-2 rounded-lg border ${
                stage === 'uploading' || stage === 'analyzing'
                  ? 'border-teal-500 bg-teal-50 dark:bg-teal-950/30 text-teal-800 dark:text-teal-200'
                  : 'border-slate-200 dark:border-slate-800 text-slate-400'
              }`}
            >
              2. {isSw ? 'Soma kwa AI OCR' : 'AI OCR Read'}
            </div>
            <div className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-400">
              3. {isSw ? 'Hakiki Data' : 'Review Form'}
            </div>
          </div>
        </div>
      )}

      {/* Side-by-Side Editable Review Screen */}
      {activeExtraction &&
        ((queueMode === 'single' && stage === 'ready') ||
          (queueMode === 'batch' && activeBatchItem !== null)) && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Column: Image Preview & Storage Control */}
          <div className="lg:col-span-4 space-y-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 min-w-0">
                  <ImageIcon className="w-4 h-4 text-teal-600 shrink-0" />
                  <span className="truncate">
                    {queueMode === 'batch' && activeBatchItem
                      ? activeBatchItem.fileName
                      : t('smartScan.previewTitle')}
                  </span>
                </span>
                <span
                  className={`text-[11px] font-medium px-2 py-0.5 rounded-md border shrink-0 ${confidenceStyle(
                    activeExtraction.overallConfidence,
                  )}`}
                >
                  {confidenceLabel(activeExtraction.overallConfidence)}
                </span>
              </div>

              {activePreparedImage ? (
                <img
                  src={activePreparedImage.dataUrl}
                  alt="Scanned business document"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-800 object-contain max-h-[380px] bg-slate-50 dark:bg-slate-950"
                />
              ) : (
                <div className="h-40 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 flex items-center justify-center text-xs text-slate-500">
                  {isSw ? 'Picha imeondolewa.' : 'Preview removed.'}
                </div>
              )}

              <div className="grid grid-cols-2 gap-2 text-[11px] text-slate-600 dark:text-slate-400 pt-1">
                <div>
                  <span className="block text-slate-400">{t('smartScan.detectedType')}</span>
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    {t(`smartScan.categories.${activeExtraction.detectedCategory}`)}
                  </span>
                </div>
                <div>
                  <span className="block text-slate-400">
                    {t('smartScan.classificationConfidence')}
                  </span>
                  <span
                    className={`inline-block mt-0.5 text-[11px] font-semibold px-2 py-0.5 rounded border ${confidenceStyle(
                      activeExtraction.classificationConfidence,
                    )}`}
                  >
                    {confidenceLabel(activeExtraction.classificationConfidence)}
                  </span>
                </div>
                <div>
                  <span className="block text-slate-400">{t('smartScan.detectedLanguage')}</span>
                  <span className="font-semibold text-slate-800 dark:text-slate-200 uppercase">
                    {activeExtraction.detectedLanguage}
                  </span>
                </div>
                <div>
                  <span className="block text-slate-400">{t('smartScan.targetFormHeading')}</span>
                  <span className="font-semibold text-teal-700 dark:text-teal-300">
                    {t(`smartScan.targets.${activeExtraction.recommendedTargetForm}`)}
                  </span>
                </div>
              </div>

              {activeExtraction.classificationReason && (
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300">
                  <span className="block font-semibold text-slate-500 mb-0.5">
                    {t('smartScan.classificationReason')}
                  </span>
                  <span>{activeExtraction.classificationReason}</span>
                </div>
              )}

              {(activePreparedImage || activeStoredImageRef) && (
                <button
                  type="button"
                  disabled={deletingPhoto}
                  onClick={() => void handleDeleteStoredPhoto()}
                  className="w-full min-h-[40px] px-3 rounded-xl border border-rose-200 dark:border-rose-900/60 text-rose-700 dark:text-rose-300 text-xs font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30 inline-flex items-center justify-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{t('smartScan.deletePhoto')}</span>
                </button>
              )}
            </div>
          </div>

          {/* Right Column: Target Module Form + Editable Fields */}
          <div
            ref={reviewFormRef}
            className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-5"
          >
            {queueMode === 'batch' && activeBatchItem?.status === 'saved' && (
              <div className="p-3 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-xs font-semibold text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  {isSw
                    ? `Tayari imehifadhiwa (${activeBatchItem.saveSummary || 'Imethibitishwa'}).`
                    : `Already saved to workspace (${activeBatchItem.saveSummary || 'Verified'}).`}
                </span>
              </div>
            )}

            {/* Low Confidence or Other / Unknown Classification Gate */}
            {(activeExtraction.recommendedTargetForm === 'unassigned' ||
              activeExtraction.requiresManualCategorySelection ||
              activeExtraction.classificationConfidence === 'low') && (
              <div
                role="alert"
                className="p-3.5 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-900 dark:text-rose-200 flex items-start gap-2.5"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                <div className="space-y-1">
                  <div className="font-semibold">
                    {activeExtraction.recommendedTargetForm === 'unassigned'
                      ? t('smartScan.unknownCategoryWarning')
                      : t('smartScan.lowConfidenceWarning')}
                  </div>
                </div>
              </div>
            )}

            {/* Change Category & Target Module Switcher */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-display font-bold text-slate-900 dark:text-slate-100">
                    {t('smartScan.targetFormHeading')}
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                    <span>{t('smartScan.changeCategory')}:</span>
                    <select
                      aria-label={t('smartScan.changeCategory')}
                      value={activeExtraction.recommendedTargetForm}
                      onChange={(e) => switchTargetForm(e.target.value as SmartScanTargetForm)}
                      className="px-2.5 min-h-[36px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold"
                    >
                      <option value="unassigned">{t('smartScan.targets.unassigned')}</option>
                      {targetFormOptions.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  {activeExtraction.recommendedTargetForm !== 'unassigned' && (
                    <button
                      type="button"
                      onClick={handleOpenInModuleForm}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline min-h-[36px]"
                    >
                      <span>{t('smartScan.openInModuleForm')}</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {targetFormOptions.map((opt) => {
                  const Icon = opt.icon;
                  const active = activeExtraction.recommendedTargetForm === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => switchTargetForm(opt.id)}
                      className={`inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-xl border text-xs font-semibold transition-colors ${
                        active
                          ? 'border-teal-600 bg-teal-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Payment Evidence & Financial Integrity Strip */}
            {['purchase', 'sale', 'order', 'expense', 'income', 'debt'].includes(
              activeExtraction.recommendedTargetForm,
            ) && (
              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5 text-xs">
                  <div className="font-semibold text-slate-800 dark:text-slate-200">
                    {t('smartScan.paymentStatusLabel')}
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-400">
                    {activeExtraction.paymentEvidenceFound
                      ? `${t('smartScan.paymentEvidenceYes')}${
                          activeExtraction.paymentEvidenceText
                            ? `: "${activeExtraction.paymentEvidenceText}"`
                            : ''
                        }`
                      : t('smartScan.paymentEvidenceNo')}
                  </div>
                </div>
                <select
                  aria-label={t('smartScan.paymentStatusLabel')}
                  value={activeExtraction.paymentStatus}
                  onChange={(e) => {
                    const nextStatus = e.target.value as SmartScanPaymentStatus;
                    updateExtraction((prev) => ({
                      ...prev,
                      paymentStatus: nextStatus,
                      paymentEvidenceFound:
                        nextStatus === 'paid'
                          ? true
                          : nextStatus === 'partial'
                            ? prev.paymentEvidenceFound || true
                            : false,
                      paymentEvidenceText:
                        nextStatus === 'paid' && !prev.paymentEvidenceText
                          ? isSw
                            ? 'Imethibitishwa na mtumiaji wakati wa ukaguzi'
                            : 'Verified by user during review'
                          : prev.paymentEvidenceText,
                    }));
                  }}
                  className="px-3 min-h-[38px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
                >
                  <option value="unknown">{t('smartScan.paymentStatuses.unknown')}</option>
                  <option value="unpaid">{t('smartScan.paymentStatuses.unpaid')}</option>
                  <option value="partial">{t('smartScan.paymentStatuses.partial')}</option>
                  <option value="paid">{t('smartScan.paymentStatuses.paid')}</option>
                </select>
              </div>
            )}

            {/* Duplicate Reference / Math Discrepancy Warnings */}
            {(duplicateDocRef.isDuplicate || activeExtraction.totalDiscrepancyAmount > 1) && (
              <div className="p-3 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200 space-y-1">
                {duplicateDocRef.isDuplicate && (
                  <div className="flex items-center gap-2 font-semibold">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>
                      {isSw
                        ? `Tahadhari: Namba ya nyaraka (${duplicateDocRef.existingLabel}) tayari ipo kwenye rekodi zako.`
                        : `Warning: Reference #${duplicateDocRef.existingLabel} already exists in your records. Verify before saving to avoid duplicates.`}
                    </span>
                  </div>
                )}
                {activeExtraction.totalDiscrepancyAmount > 1 && (
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>
                      {isSw
                        ? `Jumla iliyochapishwa (${fmtMoney(activeExtraction.grandTotal ?? 0)}) inatofautiana na jumla ya bidhaa (${fmtMoney(activeExtraction.computedGrandTotal)}). Tafadhali hakiki.`
                        : `Printed total (${fmtMoney(activeExtraction.grandTotal ?? 0)}) differs from calculated line total (${fmtMoney(activeExtraction.computedGrandTotal)}) by ${fmtMoney(activeExtraction.totalDiscrepancyAmount)}.`}
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Common Header Metadata Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  {t('smartScan.documentNumber')}
                </label>
                <input
                  value={activeExtraction.documentNumber}
                  onChange={(e) =>
                    updateExtraction((prev) => ({ ...prev, documentNumber: e.target.value }))
                  }
                  placeholder="INV / REC #"
                  className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  {t('common.date')}
                </label>
                <input
                  type="date"
                  value={activeExtraction.documentDate || todayBizDate}
                  onChange={(e) =>
                    updateExtraction((prev) => ({ ...prev, documentDate: e.target.value }))
                  }
                  className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  {t('sales.paymentMethod')}
                </label>
                <select
                  value={activeExtraction.paymentMethod}
                  onChange={(e) =>
                    updateExtraction((prev) => ({
                      ...prev,
                      paymentMethod: e.target.value as PaymentMethod,
                    }))
                  }
                  className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                >
                  <option value="cash">{t('sales.methods.cash')}</option>
                  <option value="mobile_money">{t('sales.methods.mobile_money')}</option>
                  <option value="bank_transfer">{t('sales.methods.bank_transfer')}</option>
                  <option value="card">{t('sales.methods.card')}</option>
                  <option value="credit">{t('sales.methods.credit')}</option>
                </select>
              </div>
            </div>

            {/* Optional Expanded Financial Breakdown (tax & discount when Edit Information toggled) */}
            {editDetailsExpanded &&
              ['purchase', 'sale', 'order'].includes(activeExtraction.recommendedTargetForm) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-xl border border-dashed border-slate-300 dark:border-slate-700">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      {t('sales.tax')} ({activeBusiness.currency})
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={activeExtraction.taxAmount ?? ''}
                      onChange={(e) =>
                        updateExtraction((prev) => ({
                          ...prev,
                          taxAmount:
                            e.target.value === ''
                              ? null
                              : Math.max(0, roundScanMoney(Number(e.target.value) || 0)),
                        }))
                      }
                      className="w-full px-3 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      {t('sales.discount')} ({activeBusiness.currency})
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={activeExtraction.discountAmount ?? ''}
                      onChange={(e) =>
                        updateExtraction((prev) => ({
                          ...prev,
                          discountAmount:
                            e.target.value === ''
                              ? null
                              : Math.max(0, roundScanMoney(Number(e.target.value) || 0)),
                        }))
                      }
                      className="w-full px-3 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono-tabular"
                    />
                  </div>
                </div>
              )}

            {/* Context-Specific Fields: Purchase & Inventory */}
            {(activeExtraction.recommendedTargetForm === 'purchase' ||
              activeExtraction.recommendedTargetForm === 'inventory') && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    {t('purchases.supplierName')}
                    {isFieldUncertain('supplierName') && (
                      <span className="ms-1 text-amber-600 font-semibold">*</span>
                    )}
                  </label>
                  <input
                    value={activeExtraction.supplierName}
                    onChange={(e) =>
                      updateExtraction((prev) => ({ ...prev, supplierName: e.target.value }))
                    }
                    placeholder={isSw ? 'Jina la msambazaji' : 'Supplier name'}
                    className={`w-full px-3 min-h-[42px] rounded-xl border bg-white dark:bg-slate-950 text-xs ${
                      isFieldUncertain('supplierName')
                        ? 'border-amber-400 dark:border-amber-700'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  />
                </div>
                {activeExtraction.recommendedTargetForm === 'purchase' && (
                  <div className="flex items-end">
                    <label className="inline-flex items-center gap-2 px-3 min-h-[42px] w-full rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        checked={receivePurchaseImmediately}
                        onChange={(e) => setReceivePurchaseImmediately(e.target.checked)}
                      />
                      <span>{t('smartScan.receiveStockImmediately')}</span>
                    </label>
                  </div>
                )}
              </div>
            )}

            {/* Context-Specific Fields: Sales & Customers */}
            {(activeExtraction.recommendedTargetForm === 'sale' ||
              activeExtraction.recommendedTargetForm === 'customer') && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      {t('sales.customerName')}
                    </label>
                    <input
                      value={activeExtraction.customerName}
                      onChange={(e) =>
                        updateExtraction((prev) => ({ ...prev, customerName: e.target.value }))
                      }
                      placeholder={isSw ? 'Jina la mteja' : 'Customer name'}
                      className={`w-full px-3 min-h-[42px] rounded-xl border bg-white dark:bg-slate-950 text-xs ${
                        isFieldUncertain('customerName')
                          ? 'border-amber-400 dark:border-amber-700'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      {t('sales.customerPhone')}
                    </label>
                    <input
                      value={activeExtraction.customerPhone}
                      onChange={(e) =>
                        updateExtraction((prev) => ({ ...prev, customerPhone: e.target.value }))
                      }
                      placeholder="+255..."
                      className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    />
                  </div>
                  {activeExtraction.recommendedTargetForm === 'customer' && (
                    <>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-500 mb-1">
                          Email
                        </label>
                        <input
                          value={activeExtraction.customerEmail}
                          onChange={(e) =>
                            updateExtraction((prev) => ({ ...prev, customerEmail: e.target.value }))
                          }
                          placeholder="customer@email.com"
                          className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-500 mb-1">
                          {isSw ? 'Mahali / Anuani' : 'Location / Address'}
                        </label>
                        <input
                          value={activeExtraction.customerLocation}
                          onChange={(e) =>
                            updateExtraction((prev) => ({
                              ...prev,
                              customerLocation: e.target.value,
                            }))
                          }
                          className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium text-slate-500 mb-1">
                          {t('smartScan.customerFields.notes')}
                        </label>
                        <input
                          value={activeExtraction.customerNotes}
                          onChange={(e) =>
                            updateExtraction((prev) => ({
                              ...prev,
                              customerNotes: e.target.value,
                            }))
                          }
                          className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                        />
                      </div>
                    </>
                  )}
                </div>

                {customerMatch.matchedCustomerId && (
                  <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 text-xs flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-amber-900 dark:text-amber-200">
                      {isSw
                        ? `Mteja aliyepo amepatikana (${customerMatch.matchedCustomerName} kupitia ${customerMatch.matchReason}).`
                        : `Existing customer matched (${customerMatch.matchedCustomerName} by ${customerMatch.matchReason}).`}
                    </span>
                    {activeExtraction.recommendedTargetForm === 'customer' && (
                      <label className="inline-flex items-center gap-1.5 font-semibold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={updateMatchedCustomer}
                          onChange={(e) => setUpdateMatchedCustomer(e.target.checked)}
                        />
                        <span>{isSw ? 'Sasisha mteja aliyepo' : 'Update existing profile'}</span>
                      </label>
                    )}
                  </div>
                )}

                {activeExtraction.recommendedTargetForm === 'sale' && (
                  <label className="inline-flex items-center gap-2 px-3 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoCreateMissingSaleProducts}
                      onChange={(e) => setAutoCreateMissingSaleProducts(e.target.checked)}
                    />
                    <span>{t('smartScan.autoAddMissingSaleProducts')}</span>
                  </label>
                )}
              </div>
            )}

            {/* Context-Specific Fields: Orders (Oda) */}
            {activeExtraction.recommendedTargetForm === 'order' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    {t('sales.customerName')}
                  </label>
                  <input
                    value={activeExtraction.customerName}
                    onChange={(e) =>
                      updateExtraction((prev) => ({ ...prev, customerName: e.target.value }))
                    }
                    placeholder={isSw ? 'Jina la mteja aliyeagiza' : 'Ordering customer name'}
                    className={`w-full px-3 min-h-[42px] rounded-xl border bg-white dark:bg-slate-950 text-xs ${
                      isFieldUncertain('customerName')
                        ? 'border-amber-400 dark:border-amber-700'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    {t('sales.customerPhone')}
                  </label>
                  <input
                    value={activeExtraction.customerPhone}
                    onChange={(e) =>
                      updateExtraction((prev) => ({ ...prev, customerPhone: e.target.value }))
                    }
                    placeholder="+255..."
                    className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    {t('smartScan.orderFields.deliveryAddress')}
                  </label>
                  <input
                    value={activeExtraction.deliveryAddress}
                    onChange={(e) =>
                      updateExtraction((prev) => ({ ...prev, deliveryAddress: e.target.value }))
                    }
                    className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    {t('smartScan.orderFields.deliveryDate')}
                  </label>
                  <input
                    type="date"
                    value={activeExtraction.deliveryDate}
                    onChange={(e) =>
                      updateExtraction((prev) => ({ ...prev, deliveryDate: e.target.value }))
                    }
                    className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    {t('smartScan.orderFields.deliveryDetails')}
                  </label>
                  <input
                    value={activeExtraction.deliveryDetails}
                    onChange={(e) =>
                      updateExtraction((prev) => ({ ...prev, deliveryDetails: e.target.value }))
                    }
                    className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    {t('smartScan.orderFields.statusLabel')}
                  </label>
                  <select
                    value={activeExtraction.orderStatus}
                    onChange={(e) =>
                      updateExtraction((prev) => ({
                        ...prev,
                        orderStatus: e.target.value as 'pending' | 'confirmed' | 'cancelled',
                      }))
                    }
                    className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  >
                    <option value="pending">{t('smartScan.orderFields.statusPending')}</option>
                    <option value="confirmed">{t('smartScan.orderFields.statusConfirmed')}</option>
                    <option value="cancelled">{t('smartScan.orderFields.statusCancelled')}</option>
                  </select>
                </div>
                {activeListings.length > 0 && (
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      {t('smartScan.orderFields.marketplaceListing')}
                    </label>
                    <select
                      value={selectedOrderListingId}
                      onChange={(e) => setSelectedOrderListingId(e.target.value)}
                      className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    >
                      <option value="">{t('smartScan.orderFields.directCustomerOrder')}</option>
                      {activeListings.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.title} · {fmtMoney(l.unitPrice, l.currency)}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}

            {/* Context-Specific Fields: Expenses */}
            {activeExtraction.recommendedTargetForm === 'expense' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    {t('expenses.expenseTitle')}
                  </label>
                  <input
                    value={activeExtraction.expenseTitle}
                    onChange={(e) =>
                      updateExtraction((prev) => ({ ...prev, expenseTitle: e.target.value }))
                    }
                    className={`w-full px-3 min-h-[42px] rounded-xl border bg-white dark:bg-slate-950 text-xs ${
                      isFieldUncertain('expenseTitle')
                        ? 'border-amber-400 dark:border-amber-700'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    {t('expenses.category')}
                  </label>
                  <select
                    value={activeExtraction.expenseCategory}
                    onChange={(e) =>
                      updateExtraction((prev) => ({
                        ...prev,
                        expenseCategory: e.target.value as ExpenseCategory,
                      }))
                    }
                    className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  >
                    {EXPENSE_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {t(`expenses.categories.${cat}`)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    {t('expenses.vendor')}
                  </label>
                  <input
                    value={activeExtraction.vendorName}
                    onChange={(e) =>
                      updateExtraction((prev) => ({ ...prev, vendorName: e.target.value }))
                    }
                    className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    {t('common.amount')} ({activeBusiness.currency})
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={activeExtraction.grandTotal ?? activeExtraction.computedGrandTotal ?? ''}
                    onChange={(e) =>
                      updateExtraction((prev) => ({
                        ...prev,
                        grandTotal:
                          e.target.value === ''
                            ? null
                            : Math.max(0, roundScanMoney(Number(e.target.value) || 0)),
                      }))
                    }
                    className={`w-full px-3 min-h-[42px] rounded-xl border bg-white dark:bg-slate-950 text-xs font-mono-tabular ${
                      isFieldUncertain('amount')
                        ? 'border-amber-400 dark:border-amber-700'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  />
                </div>
              </div>
            )}

            {/* Context-Specific Fields: Income (Kipato) */}
            {activeExtraction.recommendedTargetForm === 'income' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    {t('smartScan.incomeFields.title')}
                  </label>
                  <input
                    value={activeExtraction.incomeTitle}
                    onChange={(e) =>
                      updateExtraction((prev) => ({ ...prev, incomeTitle: e.target.value }))
                    }
                    className={`w-full px-3 min-h-[42px] rounded-xl border bg-white dark:bg-slate-950 text-xs ${
                      isFieldUncertain('incomeTitle')
                        ? 'border-amber-400 dark:border-amber-700'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    {t('smartScan.incomeFields.source')}
                  </label>
                  <select
                    value={activeExtraction.incomeSource}
                    onChange={(e) =>
                      updateExtraction((prev) => ({
                        ...prev,
                        incomeSource: e.target.value as IncomeSource,
                      }))
                    }
                    className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  >
                    {INCOME_SOURCES.map((src) => (
                      <option key={src} value={src}>
                        {t(`income.sources.${src}`)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    {t('smartScan.incomeFields.payer')}
                  </label>
                  <input
                    value={activeExtraction.incomePayer}
                    onChange={(e) =>
                      updateExtraction((prev) => ({ ...prev, incomePayer: e.target.value }))
                    }
                    className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    {t('common.amount')} ({activeBusiness.currency})
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={activeExtraction.grandTotal ?? activeExtraction.computedGrandTotal ?? ''}
                    onChange={(e) =>
                      updateExtraction((prev) => ({
                        ...prev,
                        grandTotal:
                          e.target.value === ''
                            ? null
                            : Math.max(0, roundScanMoney(Number(e.target.value) || 0)),
                      }))
                    }
                    className={`w-full px-3 min-h-[42px] rounded-xl border bg-white dark:bg-slate-950 text-xs font-mono-tabular ${
                      isFieldUncertain('amount')
                        ? 'border-amber-400 dark:border-amber-700'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  />
                </div>
              </div>
            )}

            {/* Context-Specific Fields: Debts (Madeni) */}
            {activeExtraction.recommendedTargetForm === 'debt' && (
              <div className="space-y-3">
                <div className="p-2.5 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 text-[11px] text-amber-900 dark:text-amber-200">
                  {t('smartScan.debtFields.neverPaidWarning')}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      {t('smartScan.debtFields.direction')}
                    </label>
                    <select
                      value={activeExtraction.debtDirection}
                      onChange={(e) =>
                        updateExtraction((prev) => ({
                          ...prev,
                          debtDirection: e.target.value as 'receivable' | 'payable',
                        }))
                      }
                      className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    >
                      <option value="receivable">{t('smartScan.debtFields.receivable')}</option>
                      <option value="payable">{t('smartScan.debtFields.payable')}</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      {t('smartScan.debtFields.partyName')}
                    </label>
                    <input
                      value={activeExtraction.debtPartyName}
                      onChange={(e) =>
                        updateExtraction((prev) => ({ ...prev, debtPartyName: e.target.value }))
                      }
                      className={`w-full px-3 min-h-[42px] rounded-xl border bg-white dark:bg-slate-950 text-xs ${
                        isFieldUncertain('debtPartyName')
                          ? 'border-amber-400 dark:border-amber-700'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      {t('smartScan.debtFields.originalAmount')} ({activeBusiness.currency})
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={activeExtraction.debtOriginalAmount ?? ''}
                      onChange={(e) =>
                        updateExtraction((prev) => ({
                          ...prev,
                          debtOriginalAmount:
                            e.target.value === ''
                              ? null
                              : Math.max(0, roundScanMoney(Number(e.target.value) || 0)),
                        }))
                      }
                      className={`w-full px-3 min-h-[42px] rounded-xl border bg-white dark:bg-slate-950 text-xs font-mono-tabular ${
                        isFieldUncertain('debtAmount')
                          ? 'border-amber-400 dark:border-amber-700'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      {t('smartScan.debtFields.outstandingAmount')} ({activeBusiness.currency})
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={activeExtraction.debtOutstandingAmount ?? ''}
                      onChange={(e) =>
                        updateExtraction((prev) => ({
                          ...prev,
                          debtOutstandingAmount:
                            e.target.value === ''
                              ? null
                              : Math.max(0, roundScanMoney(Number(e.target.value) || 0)),
                        }))
                      }
                      className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      {t('smartScan.debtFields.dueDate')}
                    </label>
                    <input
                      type="date"
                      value={activeExtraction.debtDueDate}
                      onChange={(e) =>
                        updateExtraction((prev) => ({ ...prev, debtDueDate: e.target.value }))
                      }
                      className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      {t('smartScan.debtFields.description')}
                    </label>
                    <input
                      value={activeExtraction.debtDescription}
                      onChange={(e) =>
                        updateExtraction((prev) => ({ ...prev, debtDescription: e.target.value }))
                      }
                      className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Context-Specific Fields: Suppliers (Wasambazaji) */}
            {activeExtraction.recommendedTargetForm === 'supplier' && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      {t('smartScan.supplierFields.name')}
                    </label>
                    <input
                      value={activeExtraction.supplierName}
                      onChange={(e) =>
                        updateExtraction((prev) => ({ ...prev, supplierName: e.target.value }))
                      }
                      className={`w-full px-3 min-h-[42px] rounded-xl border bg-white dark:bg-slate-950 text-xs ${
                        isFieldUncertain('supplierName')
                          ? 'border-amber-400 dark:border-amber-700'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      {t('smartScan.supplierFields.category')}
                    </label>
                    <input
                      value={activeExtraction.supplierCategory}
                      onChange={(e) =>
                        updateExtraction((prev) => ({ ...prev, supplierCategory: e.target.value }))
                      }
                      className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      {t('smartScan.supplierFields.phone')}
                    </label>
                    <input
                      value={activeExtraction.supplierPhone}
                      onChange={(e) =>
                        updateExtraction((prev) => ({ ...prev, supplierPhone: e.target.value }))
                      }
                      className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      {t('smartScan.supplierFields.email')}
                    </label>
                    <input
                      value={activeExtraction.supplierEmail}
                      onChange={(e) =>
                        updateExtraction((prev) => ({ ...prev, supplierEmail: e.target.value }))
                      }
                      className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      {t('smartScan.supplierFields.country')}
                    </label>
                    <input
                      value={activeExtraction.supplierCountry}
                      onChange={(e) =>
                        updateExtraction((prev) => ({ ...prev, supplierCountry: e.target.value }))
                      }
                      className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      {t('smartScan.supplierFields.notes')}
                    </label>
                    <input
                      value={activeExtraction.supplierNotes}
                      onChange={(e) =>
                        updateExtraction((prev) => ({ ...prev, supplierNotes: e.target.value }))
                      }
                      className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    />
                  </div>
                </div>

                {supplierMatch.matchedSupplierId && (
                  <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 text-xs flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-amber-900 dark:text-amber-200">
                      {t('smartScan.supplierFields.duplicateMatch', {
                        reason: supplierMatch.matchReason,
                        name: supplierMatch.matchedSupplierName,
                      })}
                    </span>
                    <label className="inline-flex items-center gap-1.5 font-semibold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={updateMatchedSupplier}
                        onChange={(e) => setUpdateMatchedSupplier(e.target.checked)}
                      />
                      <span>{t('smartScan.supplierFields.updateExisting')}</span>
                    </label>
                  </div>
                )}
              </div>
            )}

            {/* Editable Line Items (Inventory, Purchase, Sale, Order, Receipt/Invoice items) */}
            {!['customer', 'supplier', 'debt', 'income', 'unassigned'].includes(
              activeExtraction.recommendedTargetForm,
            ) && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    {t('smartScan.extractedItems')} ({activeExtraction.items.length})
                  </h3>
                  <button
                    type="button"
                    onClick={addBlankRow}
                    className="inline-flex items-center gap-1 px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{t('smartScan.addRow')}</span>
                  </button>
                </div>

                {activeExtraction.items.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
                    {isSw
                      ? 'Hakuna bidhaa zilizotambuliwa. Bonyeza "Ongeza Mstari" kuongeza mwenyewe.'
                      : 'No line items extracted. Click "Add Row" to add items manually.'}
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {activeExtraction.items.map((row) => {
                      const hasMissing = row.missingFields.length > 0 || row.uncertainFields.length > 0;
                      const isSaleLike =
                        activeExtraction.recommendedTargetForm === 'sale' ||
                        activeExtraction.recommendedTargetForm === 'order';
                      return (
                        <div
                          key={row.id}
                          className={`p-3.5 rounded-xl border space-y-2.5 ${
                            hasMissing
                              ? 'border-amber-300 dark:border-amber-800 bg-amber-50/20 dark:bg-amber-950/10'
                              : 'border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                              <input
                                type="checkbox"
                                checked={row.selected}
                                onChange={(e) =>
                                  updateItemRow(row.id, { selected: e.target.checked })
                                }
                              />
                              <span className="truncate max-w-[200px]">
                                {row.name || (isSw ? 'Bidhaa isiyo na jina' : 'Unnamed item')}
                              </span>
                            </label>

                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`text-[11px] font-medium px-2 py-0.5 rounded border ${confidenceStyle(
                                  row.confidence,
                                )}`}
                              >
                                {row.confidence}
                              </span>

                              {row.matchedProductId && (
                                <select
                                  aria-label="Duplicate resolution"
                                  value={row.duplicateAction}
                                  onChange={(e) =>
                                    updateItemRow(row.id, {
                                      duplicateAction: e.target.value as DuplicateAction,
                                    })
                                  }
                                  className="px-2 py-1 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-[11px] font-semibold text-amber-900 dark:text-amber-200"
                                >
                                  <option value="restock">
                                    {isSw
                                      ? `Ongeza Stoo (${row.matchedProductName})`
                                      : `Restock Existing (${row.matchedProductName})`}
                                  </option>
                                  <option value="create_new">
                                    {isSw ? 'Unda Mpya Tofauti' : 'Create Separate New'}
                                  </option>
                                  <option value="skip">
                                    {isSw ? 'Ruka (Usihifadhi)' : 'Skip Duplicate'}
                                  </option>
                                </select>
                              )}

                              <button
                                type="button"
                                onClick={() => removeRow(row.id)}
                                aria-label={t('common.delete')}
                                className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                            <div className="col-span-2 sm:col-span-2">
                              <label className="block text-[10px] text-slate-500 mb-0.5">
                                {t('inventory.name')}
                              </label>
                              <input
                                value={row.name}
                                onChange={(e) => updateItemRow(row.id, { name: e.target.value })}
                                placeholder={isSw ? 'Jina la bidhaa' : 'Product name'}
                                className={`w-full px-2.5 min-h-[38px] rounded-lg border bg-white dark:bg-slate-950 text-xs ${
                                  row.missingFields.includes('name')
                                    ? 'border-amber-400'
                                    : 'border-slate-200 dark:border-slate-700'
                                }`}
                              />
                            </div>

                            <div>
                              <label className="block text-[10px] text-slate-500 mb-0.5">
                                {t('inventory.quantity')}
                              </label>
                              <input
                                type="number"
                                min="0"
                                step="any"
                                value={row.quantity ?? ''}
                                onChange={(e) =>
                                  updateItemRow(row.id, {
                                    quantity:
                                      e.target.value === ''
                                        ? null
                                        : Math.max(0, Number(e.target.value) || 0),
                                  })
                                }
                                placeholder="Qty"
                                className={`w-full px-2.5 min-h-[38px] rounded-lg border bg-white dark:bg-slate-950 text-xs font-mono-tabular ${
                                  row.missingFields.includes('quantity')
                                    ? 'border-amber-400'
                                    : 'border-slate-200 dark:border-slate-700'
                                }`}
                              />
                            </div>

                            <div>
                              <label className="block text-[10px] text-slate-500 mb-0.5">
                                {isSaleLike
                                  ? t('inventory.sellingPrice')
                                  : t('purchases.unitCost')}
                              </label>
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={
                                  isSaleLike
                                    ? row.sellingPrice ?? row.unitPrice ?? ''
                                    : row.costPrice ?? row.unitPrice ?? ''
                                }
                                onChange={(e) => {
                                  const nextVal =
                                    e.target.value === ''
                                      ? null
                                      : Math.max(0, roundScanMoney(Number(e.target.value) || 0));
                                  updateItemRow(row.id, {
                                    unitPrice: nextVal,
                                    ...(isSaleLike
                                      ? { sellingPrice: nextVal }
                                      : { costPrice: nextVal }),
                                  });
                                }}
                                placeholder="Price"
                                className={`w-full px-2.5 min-h-[38px] rounded-lg border bg-white dark:bg-slate-950 text-xs font-mono-tabular ${
                                  row.missingFields.includes('price') ||
                                  row.missingFields.includes('unitPrice')
                                    ? 'border-amber-400'
                                    : 'border-slate-200 dark:border-slate-700'
                                }`}
                              />
                            </div>

                            <div>
                              <label className="block text-[10px] text-slate-500 mb-0.5">
                                {t('inventory.unit')}
                              </label>
                              <input
                                value={row.unit}
                                onChange={(e) => updateItemRow(row.id, { unit: e.target.value })}
                                placeholder="pcs / kg"
                                className="w-full px-2.5 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                              />
                            </div>

                            <div>
                              <label className="block text-[10px] text-slate-500 mb-0.5">
                                {isSw ? 'Jumla' : 'Line Total'}
                              </label>
                              <div className="px-2.5 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center text-xs font-mono-tabular font-semibold">
                                {fmtMoney(row.lineTotal ?? 0)}
                              </div>
                            </div>
                          </div>

                          {hasMissing && (
                            <div className="text-[11px] text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                              <span>
                                {isSw ? 'Kagua/kamilisha: ' : 'Check/complete: '}
                                {[...row.missingFields, ...row.uncertainFields].join(', ')}
                              </span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Totals & Notes Summary */}
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div className="flex-1 min-w-0">
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  {t('common.notes')}
                </label>
                <input
                  value={activeExtraction.notes}
                  onChange={(e) => updateExtraction((prev) => ({ ...prev, notes: e.target.value }))}
                  placeholder={isSw ? 'Maelezo ya ziada...' : 'Optional notes...'}
                  className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>

              {!['customer', 'supplier', 'unassigned'].includes(
                activeExtraction.recommendedTargetForm,
              ) && (
                <div className="px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-end shrink-0">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {isSw ? 'Jumla Iliyokokotolewa' : 'Verified Total'}
                  </div>
                  <div className="text-lg font-display font-bold font-mono-tabular text-slate-900 dark:text-slate-100">
                    {fmtMoney(
                      activeExtraction.recommendedTargetForm === 'expense' ||
                        activeExtraction.recommendedTargetForm === 'income'
                        ? activeExtraction.grandTotal ?? activeExtraction.computedGrandTotal
                        : activeExtraction.recommendedTargetForm === 'debt'
                          ? activeExtraction.debtOutstandingAmount ??
                            activeExtraction.debtOriginalAmount ??
                            activeExtraction.grandTotal ??
                            0
                          : activeExtraction.computedGrandTotal || activeExtraction.grandTotal || 0,
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Mandatory 5 Review Actions Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleCancelReview}
                  className="min-h-[44px] px-3.5 rounded-xl border border-rose-200 dark:border-rose-900/60 text-rose-700 dark:text-rose-300 text-xs font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30 inline-flex items-center gap-1.5"
                >
                  <Ban className="w-4 h-4" />
                  <span>{t('smartScan.cancelScan')}</span>
                </button>

                <button
                  type="button"
                  disabled={saving || batchProcessing}
                  onClick={() => void handleRescanImage()}
                  className="min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>{t('smartScan.rescanImage')}</span>
                </button>

                <button
                  type="button"
                  onClick={handleEditInformation}
                  className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 ${
                    editDetailsExpanded
                      ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-200'
                      : 'border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <Edit3 className="w-4 h-4" />
                  <span>
                    {editDetailsExpanded
                      ? t('smartScan.doneEditing')
                      : t('smartScan.editInformation')}
                  </span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 ms-auto">
                {activeExtraction.recommendedTargetForm !== 'unassigned' && (
                  <button
                    type="button"
                    onClick={handleOpenInModuleForm}
                    className="min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1.5"
                  >
                    <span>{t('smartScan.openInModuleForm')}</span>
                    <ArrowUpRight className="w-4 h-4" />
                  </button>
                )}

                <button
                  type="button"
                  disabled={
                    saving ||
                    batchSavingAll ||
                    activeExtraction.recommendedTargetForm === 'unassigned' ||
                    (queueMode === 'batch' && activeBatchItem?.status === 'saved')
                  }
                  onClick={() => void handleConfirmAndSave()}
                  className="min-h-[44px] px-6 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center justify-center gap-2"
                >
                  {saving ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  <span>
                    {saving
                      ? t('smartScan.savingBtn')
                      : queueMode === 'batch' && activeBatchItem?.status === 'saved'
                        ? t('smartScan.batch.savedLabel')
                        : queueMode === 'batch' && batchStats.ready > 1
                          ? t('smartScan.batch.saveAndNext')
                          : t('smartScan.confirmAndSave')}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
