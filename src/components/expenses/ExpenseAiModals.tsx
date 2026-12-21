import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Camera,
  CheckCircle2,
  History,
  Loader2,
  Mic,
  MicOff,
  Receipt,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { auth } from '../../lib/firebase';
import {
  ALLOWED_RECEIPT_MIME_TYPES,
  MAX_RECEIPT_SIZE_BYTES,
  parseKiswahiliVoiceExpenseFallback,
  validateReceiptUpload,
  type ParsedExpenseDraft,
} from '../../../shared/expenseEngine';
import type { AuditLog } from '../../types/domain';
import { getModuleTheme } from '../../lib/moduleTheme';

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function getSpeechRecognitionCtor(): (new () => SpeechRecognitionInstance) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as Record<string, unknown>;
  return (w.SpeechRecognition || w.webkitSpeechRecognition || null) as
    | (new () => SpeechRecognitionInstance)
    | null;
}

async function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read selected image file.'));
    reader.readAsDataURL(file);
  });
}

async function getIdTokenOrThrow(): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required.');
  return user.getIdToken();
}

function getPaymentMethodLabel(t: (key: string) => string, method: string): string {
  if (method === 'mpesa' || method === 'tigo_pesa' || method === 'other') {
    return t(`expenses.methods.${method}`);
  }
  return t(`sales.methods.${method}`);
}

export function ExpenseReceiptScanModal(props: {
  open: boolean;
  businessId: string;
  currency: string;
  language: string;
  todayBizDate: string;
  fmtMoney: (amount: number, currency?: string) => string;
  onClose: () => void;
  onConfirmDraft: (draft: ParsedExpenseDraft, receiptFile: File | null) => void;
}) {
  const { t } = useTranslation();
  const financeTheme = getModuleTheme('finance');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<ParsedExpenseDraft | null>(null);

  useEffect(() => {
    if (!props.open) {
      setSelectedFile(null);
      setPreviewUrl(null);
      setScanning(false);
      setError(null);
      setDraft(null);
    }
  }, [props.open]);

  if (!props.open) return null;

  const handleFileChange = async (file: File | null) => {
    setError(null);
    setDraft(null);
    if (!file) {
      setSelectedFile(null);
      setPreviewUrl(null);
      return;
    }
    const check = validateReceiptUpload(file.type, file.size);
    if (!check.valid) {
      setError(
        check.reason === 'too_large'
          ? t('expenses.receipt.tooLarge', { maxMb: Math.round(MAX_RECEIPT_SIZE_BYTES / (1024 * 1024)) })
          : t('expenses.receipt.invalidType'),
      );
      return;
    }
    setSelectedFile(file);
    try {
      const dataUrl = await fileToDataUrl(file);
      setPreviewUrl(dataUrl);
    } catch {
      setError(t('common.errorOccurred'));
    }
  };

  const handleRunScan = async () => {
    if (!selectedFile || !previewUrl || scanning) return;
    setError(null);
    setScanning(true);
    try {
      const token = await getIdTokenOrThrow();
      const res = await fetch('/api/ai/expense-scan', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          businessId: props.businessId,
          imageBase64: previewUrl,
          mimeType: selectedFile.type,
          currency: props.currency,
          language: props.language,
          todayDate: props.todayBizDate,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        extracted?: ParsedExpenseDraft;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.extracted) {
        setError(json.error || t('expenses.scan.failed'));
        return;
      }
      setDraft(json.extracted);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('expenses.scan.failed'));
    } finally {
      setScanning(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto">
      <div className="w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xl">
        <div className={`h-1 w-full ${financeTheme.topBarClass}`} />
        <div className="p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Camera className="w-5 h-5 text-violet-600 dark:text-violet-400" />
              <h2 className="text-lg font-display font-semibold text-[#101B35] dark:text-white">
                {t('expenses.scan.title')}
              </h2>
            </div>
            <button
              type="button"
              onClick={props.onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400">
            {t('expenses.scan.subtitle')}
          </p>

          <input
            ref={fileInputRef}
            type="file"
            accept={ALLOWED_RECEIPT_MIME_TYPES.join(',')}
            capture="environment"
            className="hidden"
            onChange={(e) => void handleFileChange(e.target.files?.[0] || null)}
          />

          {!previewUrl ? (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-full border-2 border-dashed border-violet-300 dark:border-violet-800 rounded-xl p-8 flex flex-col items-center justify-center gap-2 hover:bg-violet-50/40 dark:hover:bg-violet-950/20 transition-colors"
            >
              <Upload className="w-8 h-8 text-violet-600 dark:text-violet-400" />
              <span className="text-sm font-semibold text-[#101B35] dark:text-slate-100">
                {t('expenses.scan.pickImage')}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                JPG, PNG, WebP · max {Math.round(MAX_RECEIPT_SIZE_BYTES / (1024 * 1024))} MB
              </span>
            </button>
          ) : (
            <div className="space-y-3">
              <div className="relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 max-h-60 flex items-center justify-center">
                <img
                  src={previewUrl}
                  alt={t('expenses.receipt.previewAlt')}
                  className="max-h-60 w-auto object-contain"
                />
                <button
                  type="button"
                  onClick={() => {
                    setSelectedFile(null);
                    setPreviewUrl(null);
                    setDraft(null);
                    if (fileInputRef.current) fileInputRef.current.value = '';
                  }}
                  className="absolute top-2 end-2 p-1.5 rounded-full bg-slate-900/75 text-white hover:bg-slate-900"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {!draft && (
                <button
                  type="button"
                  disabled={scanning}
                  onClick={() => void handleRunScan()}
                  className={`w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold disabled:opacity-60 ${financeTheme.primaryBtn}`}
                >
                  {scanning ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      {t('expenses.scan.scanning')}
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4" />
                      {t('expenses.scan.extractBtn')}
                    </>
                  )}
                </button>
              )}
            </div>
          )}

          {error && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {draft && (
            <div className="rounded-xl border border-violet-200 dark:border-violet-800 bg-violet-50/50 dark:bg-violet-950/25 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-violet-800 dark:text-violet-300">
                  <CheckCircle2 className="w-4 h-4" />
                  {t('expenses.scan.confirmNotice')}
                </div>
                <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300">
                  {draft.confidence.toUpperCase()}
                </span>
              </div>

              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
                <div>
                  <dt className="text-slate-500">{t('expenses.expenseTitle')}</dt>
                  <dd className="font-semibold text-[#101B35] dark:text-slate-100">{draft.title}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">{t('common.amount')}</dt>
                  <dd className="font-mono-tabular font-semibold text-[#101B35] dark:text-slate-100">
                    {draft.amount !== null ? props.fmtMoney(draft.amount, draft.currency) : '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">{t('expenses.category')}</dt>
                  <dd className="font-medium text-[#101B35] dark:text-slate-100">
                    {t(`expenses.categories.${draft.category}`)}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">{t('common.date')}</dt>
                  <dd className="font-mono-tabular text-[#101B35] dark:text-slate-100">{draft.expenseDate}</dd>
                </div>
                {draft.vendor && (
                  <div>
                    <dt className="text-slate-500">{t('expenses.vendor')}</dt>
                    <dd className="text-[#101B35] dark:text-slate-100">{draft.vendor}</dd>
                  </div>
                )}
                <div>
                  <dt className="text-slate-500">{t('sales.paymentMethod')}</dt>
                  <dd className="text-[#101B35] dark:text-slate-100">
                    {getPaymentMethodLabel(t, draft.paymentMethod)}
                  </dd>
                </div>
              </dl>

              {draft.amount === null && (
                <p className="text-[11px] font-medium text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-lg px-2.5 py-1.5">
                  {t('expenses.voice.amountUncertain')}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={props.onClose}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  onClick={() => props.onConfirmDraft(draft, selectedFile)}
                  className={`px-4 py-2 rounded-lg text-xs font-semibold ${financeTheme.primaryBtn}`}
                >
                  {t('expenses.scan.reviewAndSave')}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function ExpenseVoiceModal(props: {
  open: boolean;
  businessId: string;
  currency: string;
  language: string;
  todayBizDate: string;
  fmtMoney: (amount: number, currency?: string) => string;
  onClose: () => void;
  onConfirmDraft: (draft: ParsedExpenseDraft) => void;
}) {
  const { t } = useTranslation();
  const financeTheme = getModuleTheme('finance');
  const recRef = useRef<SpeechRecognitionInstance | null>(null);

  const [transcript, setTranscript] = useState('');
  const [listening, setListening] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<ParsedExpenseDraft | null>(null);
  const [usedFallback, setUsedFallback] = useState(false);

  useEffect(() => {
    if (!props.open) {
      recRef.current?.stop();
      setListening(false);
      setTranscript('');
      setParsing(false);
      setError(null);
      setDraft(null);
      setUsedFallback(false);
    }
    return () => {
      try {
        recRef.current?.stop();
      } catch {
        // ignore stop errors on unmount
      }
    };
  }, [props.open]);

  if (!props.open) return null;

  const speechSupported = Boolean(getSpeechRecognitionCtor());
  const speechLang =
    props.language === 'sw' ? 'sw-TZ' : props.language === 'fr' ? 'fr-FR' : 'en-US';

  const toggleMic = () => {
    if (listening) {
      recRef.current?.stop();
      setListening(false);
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setError(t('expenses.voice.unsupported'));
      return;
    }
    setError(null);
    const rec = new Ctor();
    rec.lang = speechLang;
    rec.continuous = false;
    rec.interimResults = true;
    rec.onresult = (ev) => {
      const parts: string[] = [];
      for (let i = 0; i < ev.results.length; i++) {
        parts.push(ev.results[i][0].transcript);
      }
      setTranscript(parts.join(' ').trim());
    };
    rec.onerror = () => {
      setListening(false);
      setError(t('expenses.voice.micError'));
    };
    rec.onend = () => {
      setListening(false);
    };
    recRef.current = rec;
    setListening(true);
    try {
      rec.start();
    } catch {
      setListening(false);
      setError(t('expenses.voice.micError'));
    }
  };

  const handleParse = async () => {
    const clean = transcript.trim();
    if (clean.length < 2 || parsing) return;
    setError(null);
    setParsing(true);
    const applyLocalFallback = () => {
      const localDraft = parseKiswahiliVoiceExpenseFallback(clean, props.currency, props.todayBizDate);
      setDraft(localDraft);
      setUsedFallback(true);
    };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      applyLocalFallback();
      setParsing(false);
      return;
    }
    try {
      const token = await getIdTokenOrThrow();
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 8000);
      let res: Response;
      try {
        res = await fetch('/api/ai/expense-parse-voice', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            businessId: props.businessId,
            transcript: clean,
            currency: props.currency,
            language: props.language,
            todayDate: props.todayBizDate,
          }),
          signal: controller.signal,
        });
      } finally {
        window.clearTimeout(timer);
      }
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        extracted?: ParsedExpenseDraft;
        usedFallback?: boolean;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.extracted) {
        if (res.status >= 500) {
          applyLocalFallback();
          return;
        }
        setError(json.error || t('expenses.voice.parseFailed'));
        return;
      }
      setDraft(json.extracted);
      setUsedFallback(Boolean(json.usedFallback));
    } catch {
      // Network timeout or transient failure: fall back cleanly to deterministic parser (never auto-saves)
      applyLocalFallback();
    } finally {
      setParsing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto">
      <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xl">
        <div className={`h-1 w-full ${financeTheme.topBarClass}`} />
        <div className="p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Mic className="w-5 h-5 text-violet-600 dark:text-violet-400" />
              <h2 className="text-lg font-display font-semibold text-[#101B35] dark:text-white">
                {t('expenses.voice.title')}
              </h2>
            </div>
            <button
              type="button"
              onClick={props.onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400">
            {t('expenses.voice.subtitle')}
          </p>

          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={!speechSupported}
              onClick={toggleMic}
              className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 ${
                listening
                  ? 'bg-rose-600 hover:bg-rose-700 text-white'
                  : financeTheme.primaryBtn
              }`}
            >
              {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              {listening ? t('expenses.voice.stopListening') : t('expenses.voice.startListening')}
            </button>
            <span className="text-[11px] font-mono text-slate-500">{speechLang}</span>
          </div>

          <div>
            <textarea
              rows={3}
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              placeholder={t('expenses.voice.placeholder')}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]"
            />
          </div>

          {!draft && (
            <button
              type="button"
              disabled={parsing || transcript.trim().length < 2}
              onClick={() => void handleParse()}
              className={`w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold disabled:opacity-50 ${financeTheme.primaryBtn}`}
            >
              {parsing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {t('expenses.voice.parsing')}
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  {t('expenses.voice.analyzeBtn')}
                </>
              )}
            </button>
          )}

          {error && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {draft && (
            <div className="rounded-xl border border-violet-200 dark:border-violet-800 bg-violet-50/50 dark:bg-violet-950/25 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-violet-800 dark:text-violet-300">
                  <CheckCircle2 className="w-4 h-4" />
                  {t('expenses.scan.confirmNotice')}
                </div>
                {usedFallback && (
                  <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300">
                    {t('expenses.voice.quickParserBadge')}
                  </span>
                )}
              </div>

              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
                <div>
                  <dt className="text-slate-500">{t('expenses.expenseTitle')}</dt>
                  <dd className="font-semibold text-[#101B35] dark:text-slate-100">{draft.title}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">{t('common.amount')}</dt>
                  <dd className="font-mono-tabular font-semibold text-[#101B35] dark:text-slate-100">
                    {draft.amount !== null ? props.fmtMoney(draft.amount, draft.currency) : '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">{t('expenses.category')}</dt>
                  <dd className="font-medium text-[#101B35] dark:text-slate-100">
                    {t(`expenses.categories.${draft.category}`)}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">{t('common.date')}</dt>
                  <dd className="font-mono-tabular text-[#101B35] dark:text-slate-100">{draft.expenseDate}</dd>
                </div>
                {draft.vendor && (
                  <div>
                    <dt className="text-slate-500">{t('expenses.vendor')}</dt>
                    <dd className="text-[#101B35] dark:text-slate-100">{draft.vendor}</dd>
                  </div>
                )}
                <div>
                  <dt className="text-slate-500">{t('sales.paymentMethod')}</dt>
                  <dd className="text-[#101B35] dark:text-slate-100">
                    {getPaymentMethodLabel(t, draft.paymentMethod)}
                  </dd>
                </div>
              </dl>

              {draft.amount === null && (
                <p className="text-[11px] font-medium text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-lg px-2.5 py-1.5">
                  {t('expenses.voice.amountUncertain')}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setDraft(null)}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
                >
                  {t('common.edit')}
                </button>
                <button
                  type="button"
                  onClick={() => props.onConfirmDraft(draft)}
                  className={`px-4 py-2 rounded-lg text-xs font-semibold ${financeTheme.primaryBtn}`}
                >
                  {t('expenses.scan.reviewAndSave')}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function ExpenseAuditDrawer(props: {
  open: boolean;
  logs: AuditLog[];
  fmtDate: (v: unknown) => string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  if (!props.open) return null;

  const expenseLogs = props.logs.filter((l) => l.entityType === 'expense').slice(0, 50);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/50">
      <div className="w-full max-w-md h-full bg-white dark:bg-slate-900 border-s border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-violet-600 dark:text-violet-400" />
            <h2 className="text-sm font-display font-semibold text-[#101B35] dark:text-white">
              {t('expenses.audit.title')}
            </h2>
          </div>
          <button
            type="button"
            onClick={props.onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {expenseLogs.length === 0 ? (
            <p className="text-xs text-slate-500 text-center py-8">{t('expenses.audit.empty')}</p>
          ) : (
            expenseLogs.map((log) => (
              <div
                key={log.id}
                className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-violet-700 dark:text-violet-300">
                    {log.action.replace(/_/g, ' ')}
                  </span>
                  <span className="text-[11px] font-mono text-slate-500">
                    {log.createdAt ? props.fmtDate(log.createdAt) : ''}
                  </span>
                </div>
                <p className="text-xs text-[#101B35] dark:text-slate-200 break-words">{log.details}</p>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

export function ExpenseReceiptViewerModal(props: {
  url: string | null;
  title?: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  if (!props.url) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4"
      onClick={props.onClose}
    >
      <div
        className="max-w-2xl w-full bg-white dark:bg-slate-900 rounded-xl overflow-hidden shadow-2xl border border-slate-200 dark:border-slate-800"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#101B35] dark:text-slate-100">
            <Receipt className="w-4 h-4 text-violet-600" />
            <span>{props.title || t('expenses.receipt.title')}</span>
          </div>
          <button
            type="button"
            onClick={props.onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 bg-slate-100 dark:bg-slate-950 flex items-center justify-center max-h-[75vh] overflow-auto">
          <img
            src={props.url}
            alt={props.title || t('expenses.receipt.previewAlt')}
            className="max-w-full max-h-[68vh] object-contain rounded"
          />
        </div>
      </div>
    </div>
  );
}
