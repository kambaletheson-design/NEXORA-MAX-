import express from 'express';
import type { Express, NextFunction, Request, Response } from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { z } from 'zod';
import {
  buildAiTimeGreetingInstruction,
  isPureGreetingMessage,
  resolveSafeLocalTimeContext,
  shouldIncludeOpeningGreeting,
} from '../shared/aiTimeGreeting.js';
import {
  detectVisualIntent,
  extractAndStripVisualQuery,
  extractFallbackVisualQuery,
  normalizeRichMarkdownForChat,
  sanitizeStreamingVisualMarker,
  type AiVisualAttachment,
  type AiVisualStatus,
} from '../shared/aiVisualTypes.js';
import {
  getVisualStatusNotice,
  searchVerifiedVisualsDetailed,
  tryGenerateAiImageWithGemini,
  type VerifiedVisualSearchResult,
} from './_aiVisuals.js';
import {
  buildFallbackDailyAiInsights,
  buildGroundedDailySummaryBrief,
  buildNotificationPayloadsFromReport,
  computeDailyBusinessMetrics,
  DEFAULT_DAILY_NOTIFICATION_TIME,
  isScheduleDue,
  type ComputedDailyReportMetrics,
} from '../shared/dailyReportCalculator.js';
import {
  DEFAULT_ROLE_PERMISSIONS,
  evaluateSecurityAnomalies,
  validateSensitiveOperation,
  type EvalFinancialTxInput,
  type EvalProductCatalogInput,
  type EvalSalePriceInput,
  type EvalStockMovementInput,
  type RolePermissionMatrix,
  type SecurityPermission,
  type SecurityRole,
} from '../shared/securityEngine.js';
import {
  evaluateSmartBusinessAlerts,
  reconcileSmartAlerts,
} from '../shared/smartAlertsEngine.js';
import {
  buildBrandedFcmPayload,
  classifyFcmErrorDisposal,
  DEFAULT_TIMEZONE,
  isNotificationCategoryEnabled,
  normalizePushLanguage,
} from '../shared/pushNotificationEngine.js';
import {
  ALL_INSTANT_EVENT_TYPES,
  DEFAULT_EVENING_TIME,
  DEFAULT_MORNING_TIME,
  buildDailyExpenseSummary,
  buildEveningSummary,
  buildInstantEventNotification,
  buildMonthlyExpenseSummary,
  buildMorningBriefing,
  getLocalClockParts,
  isDailySlotDue,
  isInstantEventEnabled,
  isMonthlyExpenseSummaryDue,
  isQuietHoursActive,
  shiftIsoDate,
  type InstantEventType,
  type InstantEventsConfig,
  type QuietHoursConfig,
} from '../shared/automatedNotificationsEngine.js';
import { computeExpensePeriodReport } from '../shared/expenseEngine.js';
import { mergeSalesRecords, resolveSaleDateKey } from '../shared/salesAggregation.js';
import { buildMessagingFcmNotification } from '../shared/messagingEngine.js';
import { validateMarketplaceUploadRequest } from '../shared/marketplaceEngine.js';
import {
  addDaysToIsoDate,
  buildFallbackWeeklyAiAnalysis,
  buildWeeklyReportDocId,
  computeWeeklyBusinessReport,
  findWeeksNeedingClosureOrSync,
  getWeeklyCycleBounds,
  resolveWeeklyCycleTimezone,
  WEEKLY_CYCLE_TIMEZONE,
} from '../shared/weeklyCycleEngine.js';
import { computeBusinessBrainSnapshot } from '../shared/businessBrainEngine.js';
import { computeCompleteProfitLossReport } from '../shared/profitLossEngine.js';
import {
  cleanText,
  normalizeScannedItem,
  normalizeScannerDocumentType,
  parseLocalizedNumber,
  type RawScannedItemInput,
  type ScannedDocumentSummary,
  type ScannedProductDraft,
} from '../shared/smartScannerEngine.js';
import {
  buildMultiSectorAiPromptRules,
  detectBusinessSector,
} from '../shared/agriLivestockEngine.js';
import type {
  Business,
  BusinessNotification,
  Customer,
  DailyBusinessReport,
  DebtPaymentRecord,
  DebtRecord,
  Expense,
  GeofenceZone,
  GpsDevice,
  Income,
  LiveLocationRecord,
  LogisticsAiAnalysisResult,
  NotificationPreferences,
  Product,
  Purchase,
  Sale,
  SecurityAuditLogRecord,
  Shipment,
  StockMovementRecord,
  SupportedCurrency,
  SupportedLanguage,
  Vehicle,
  VehicleTrip,
  WeeklyAiInsights,
  WeeklyBusinessReport,
} from '../src/types/domain.js';
import {
  SATELLITE_DATA_PROVIDERS,
  SUPPORTED_GPS_ADAPTERS,
} from '../shared/gpsGatewayEngine.js';
import {
  adminUserStatusSchema,
  aiChatRequestSchema,
  analyzeRequestSchema,
  communityAiRequestSchema,
  dailySummaryRequestSchema,
  generateDailyRequestSchema,
  IdempotencyGuard,
  logisticsAiIntelligenceSchema,
  logisticsRouteRequestSchema,
  messagingNotifyRequestSchema,
  sanitizeServerRoutingUrl,
  securityEvaluateRequestSchema,
  securityHeadersMiddleware,
  securityValidateActionRequestSchema,
  sendPushRequestSchema,
  SlidingWindowRateLimiter,
  smartAlertAdviseSchema,
  timingSafeSecretEqual,
  trackingCodeIssueRequestSchema,
  weeklyReportAnalyzeSchema,
} from './_securityMiddleware.js';
import {
  registerGlobalTrackingRoutes,
  type TrackingGatewayDeps,
} from './_trackingRoutes.js';
import {
  registerWhatsAppRoutes,
  type WhatsAppGatewayDeps,
} from './_whatsappRoutes.js';
import {
  registerCloudinaryRoutes,
  type CloudinaryGatewayDeps,
} from './_cloudinaryRoutes.js';
import {
  registerCommunicationRoutes,
  type CommunicationGatewayDeps,
} from './_communicationRoutes.js';
import {
  getLatestFxSnapshotForAi,
  registerFxRoutes,
} from './_fxRoutes.js';
import {
  registerHqRoutes,
} from './_hqRoutes.js';
import {
  registerExpenseRoutes,
} from './_expenseRoutes.js';

interface FirebaseConfigFile {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId?: string;
}

const DEFAULT_FIREBASE_CONFIG: FirebaseConfigFile = {
  projectId: 'nexora-max',
  apiKey: 'AIzaSyBys3ZDl3l4dYpzhF0bBLAtsNn3S2hsPTE',
  firestoreDatabaseId: 'ai-studio-68bedab8-3aba-4d9e-9578-e9742d015323',
};

function loadFirebaseConfig(): FirebaseConfigFile {
  const candidates: string[] = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(process.cwd(), '..', 'firebase-applet-config.json'),
  ];

  try {
    if (typeof import.meta !== 'undefined' && import.meta.url) {
      const currentDir = path.dirname(fileURLToPath(import.meta.url));
      candidates.unshift(
        path.resolve(currentDir, '..', 'firebase-applet-config.json'),
        path.resolve(currentDir, 'firebase-applet-config.json'),
      );
    }
  } catch {
    // Ignore when compiled to CJS without import.meta.url
  }

  for (const candidate of candidates) {
    try {
      if (existsSync(candidate)) {
        const parsed = JSON.parse(readFileSync(candidate, 'utf8')) as Partial<FirebaseConfigFile>;
        if (parsed.projectId && parsed.apiKey) {
          return {
            projectId: parsed.projectId,
            apiKey: parsed.apiKey,
            firestoreDatabaseId: parsed.firestoreDatabaseId || DEFAULT_FIREBASE_CONFIG.firestoreDatabaseId,
          };
        }
      }
    } catch {
      // Try next candidate or fallback
    }
  }

  return {
    projectId: process.env.FIREBASE_PROJECT_ID?.trim() || DEFAULT_FIREBASE_CONFIG.projectId,
    apiKey: process.env.FIREBASE_API_KEY?.trim() || DEFAULT_FIREBASE_CONFIG.apiKey,
    firestoreDatabaseId:
      process.env.FIREBASE_FIRESTORE_DATABASE_ID?.trim() || DEFAULT_FIREBASE_CONFIG.firestoreDatabaseId,
  };
}

const firebaseConfig = loadFirebaseConfig();
const OWNER_ADMIN_EMAIL = 'nexora.apphp@gmail.com';

const LANGUAGE_NAMES: Record<string, string> = {
  en: 'English',
  sw: 'Kiswahili (Swahili)',
  fr: 'French (Français)',
  ar: 'Arabic (العربية)',
  es: 'Spanish (Español)',
  pt: 'Portuguese (Português)',
  de: 'German (Deutsch)',
  zh: 'Simplified Chinese (中文)',
  ja: 'Japanese (日本語)',
  hi: 'Hindi (हिन्दी)',
  it: 'Italian (Italiano)',
  ru: 'Russian (Русский)',
  tr: 'Turkish (Türkçe)',
  id: 'Indonesian (Bahasa Indonesia)',
  ko: 'Korean (한국어)',
};

interface BusinessAiSnapshot {
  businessId?: string;
  businessName: string;
  industry: string;
  country: string;
  currency: string;
  timezone?: string;
  dateRangeLabel: string;
  totals: {
    salesRevenue?: number;
    otherIncome?: number;
    revenue: number;
    cashCollected?: number;
    cogs: number;
    grossProfit: number;
    expenses: number;
    purchasesTotal?: number;
    netProfit: number;
    profitMarginPct?: number;
    outstandingDebts: number;
    unpaidInvoicesCount?: number;
    stockCostValue: number;
    stockRetailValue: number;
    salesCount: number;
    productCount: number;
    lowStockCount: number;
  };
  recentTrend?: Array<{
    date: string;
    revenue: number;
    expenses: number;
    netProfit: number;
  }>;
  topProducts: Array<{
    name: string;
    unitsSold: number;
    revenue: number;
    currentStock: number;
  }>;
  lowStockProducts: Array<{
    name: string;
    sku: string;
    quantity: number;
    minStockLevel: number;
    unit: string;
  }>;
  expenseByCategory: Array<{
    category: string;
    amount: number;
    percentage?: number;
  }>;
  agricultureSummary?: {
    farmsCount: number;
    activeCropsCount: number;
    harvestsCount: number;
    harvestEstimatedValue: number;
  };
  logisticsSummary?: {
    vehiclesCount: number;
    activeShipmentsCount: number;
    deliveredShipmentsCount: number;
    totalDeliveryFees: number;
  };
  marketplaceSummary?: {
    ordersCount: number;
    ordersVolume: number;
  };
}

interface AnalyzeRequestBody {
  businessId?: string;
  reportType?: string;
  language?: string;
  prompt?: string;
  businessContext?: BusinessAiSnapshot;
}

interface DailySummaryRequestBody {
  businessId?: string;
  language?: string;
  todayDate?: string;
  focusArea?: 'all' | 'cashflow' | 'inventory' | 'operations';
  businessContext?: BusinessAiSnapshot;
}

interface CommunityAiRequestBody {
  action?:
    | 'ask'
    | 'growth_strategy'
    | 'solve_challenge'
    | 'business_ideas'
    | 'summarize_feed'
    | 'draft_post'
    | 'partnership_pitch'
    | 'qa_advice';
  language?: string;
  category?: string;
  country?: string;
  prompt?: string;
  contextText?: string;
}

const PLACEHOLDER_GEMINI_KEYS = new Set([
  'MY_GEMINI_API_KEY',
  'MY_VITE_GEMINI_API_KEY',
  'YOUR_GEMINI_API_KEY',
  'YOUR_API_KEY',
  'YOUR_API_KEY_HERE',
  'REPLACE_ME',
  '<GEMINI_API_KEY>',
  'GEMINI_API_KEY',
]);

function isPlaceholderGeminiKey(raw: string | undefined): boolean {
  const cleaned = (raw || '').trim().replace(/^['"]|['"]$/g, '');
  if (!cleaned) return false;
  return PLACEHOLDER_GEMINI_KEYS.has(cleaned.toUpperCase());
}

export function getResolvedGeminiApiKeys(): string[] {
  const candidates = [
    process.env.GEMINI_API_KEY,
    process.env.GOOGLE_API_KEY,
    process.env.GOOGLE_GEMINI_API_KEY,
    process.env.GEMINI_KEY,
    process.env.GOOGLE_AI_API_KEY,
  ];
  const uniqueKeys: string[] = [];
  for (const candidate of candidates) {
    const cleaned = (candidate || '').trim().replace(/^['"]|['"]$/g, '');
    if (!cleaned || isPlaceholderGeminiKey(cleaned) || uniqueKeys.includes(cleaned)) {
      continue;
    }
    uniqueKeys.push(cleaned);
  }
  return uniqueKeys;
}

export function getResolvedGeminiApiKey(): string | null {
  return getResolvedGeminiApiKeys()[0] || null;
}

function resolveVertexOverrideFlag(): boolean | null {
  const raw = process.env.GOOGLE_GENAI_USE_VERTEXAI?.trim().toLowerCase();
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return null;
}

function buildGeminiClientForKey(
  apiKey: string,
  mode: 'developer' | 'vertex' = 'developer',
): GoogleGenAI {
  const useVertex = mode === 'vertex';
  return new GoogleGenAI({
    apiKey,
    vertexai: useVertex,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface ParsedGeminiErrorDetails {
  httpStatus: number;
  errorCode: number | null;
  errorStatus: string;
  reason: string;
  service: string;
  method: string;
  cleanMessage: string;
}

interface ParsedGeminiErrorPayload {
  error?: {
    code?: number;
    message?: string;
    status?: string;
    details?: Array<Record<string, unknown>>;
  };
}

function parseGeminiUpstreamError(error: unknown, fallbackMessage: string): ParsedGeminiErrorDetails {
  const errObj = error as {
    name?: string;
    status?: number;
    statusCode?: number;
    code?: number | string;
    message?: string;
    cause?: { code?: string; message?: string };
    errorDetails?: Array<Record<string, unknown>>;
  };
  const errName = typeof errObj?.name === 'string' ? errObj.name : '';
  const causeMsg = typeof errObj?.cause?.message === 'string' ? errObj.cause.message : '';
  const causeCode = typeof errObj?.cause?.code === 'string' ? errObj.cause.code : '';
  const rawMessage = [
    typeof errObj?.message === 'string' ? errObj.message : fallbackMessage,
    causeMsg,
    causeCode,
  ]
    .filter(Boolean)
    .join(' ');
  let parsedBody: ParsedGeminiErrorPayload | null = null;

  const jsonStart = rawMessage.indexOf('{');
  if (jsonStart !== -1) {
    try {
      parsedBody = JSON.parse(rawMessage.slice(jsonStart)) as ParsedGeminiErrorPayload;
    } catch {
      parsedBody = null;
    }
  }

  const inner = parsedBody?.error;
  const details: Array<Record<string, unknown>> = Array.isArray(inner?.details)
    ? inner.details
    : Array.isArray(errObj?.errorDetails)
      ? errObj.errorDetails
      : [];
  const errorInfo = details.find(
    (d: Record<string, unknown>) =>
      d && typeof d === 'object' && ('reason' in d || String(d['@type'] || '').includes('ErrorInfo')),
  ) as { reason?: string; metadata?: Record<string, unknown> } | undefined;

  const errorCode =
    typeof inner?.code === 'number'
      ? inner.code
      : typeof errObj?.status === 'number'
        ? errObj.status
        : typeof errObj?.statusCode === 'number'
          ? errObj.statusCode
          : null;
  const errorStatus = typeof inner?.status === 'string' ? inner.status : '';
  const reason = typeof errorInfo?.reason === 'string' ? errorInfo.reason : '';
  const service =
    typeof errorInfo?.metadata?.service === 'string' ? errorInfo.metadata.service : '';
  const method =
    typeof errorInfo?.metadata?.method === 'string' ? errorInfo.metadata.method : '';
  const cleanMessage = (typeof inner?.message === 'string' ? inner.message : rawMessage)
    .replace(/(AIza|AQ\.)[A-Za-z0-9._-]+/g, '[REDACTED_KEY]')
    .slice(0, 320);

  let httpStatus =
    typeof errObj?.status === 'number' && errObj.status >= 400 && errObj.status < 600
      ? errObj.status
      : typeof errObj?.statusCode === 'number' && errObj.statusCode >= 400 && errObj.statusCode < 600
        ? errObj.statusCode
        : typeof errorCode === 'number' && errorCode >= 400 && errorCode < 600
          ? errorCode
          : 500;

  const isUpstreamInternal =
    errorStatus === 'INTERNAL' ||
    errorStatus === 'UNKNOWN' ||
    inner?.code === 500 ||
    /internal error encountered|bad gateway/i.test(rawMessage);

  if (httpStatus === 500) {
    if (errorStatus === 'UNAUTHENTICATED' || reason === 'ACCESS_TOKEN_TYPE_UNSUPPORTED') {
      httpStatus = 401;
    } else if (errorStatus === 'PERMISSION_DENIED' || reason === 'SERVICE_DISABLED') {
      httpStatus = 403;
    } else if (errorStatus === 'RESOURCE_EXHAUSTED' || rawMessage.includes('RESOURCE_EXHAUSTED')) {
      httpStatus = 429;
    } else if (
      errName === 'AbortError' ||
      errorStatus === 'DEADLINE_EXCEEDED' ||
      /timeout|timed out|abort|deadline|und_err_connect_timeout|etimedout/i.test(rawMessage)
    ) {
      httpStatus = 504;
    } else if (
      errorStatus === 'UNAVAILABLE' ||
      isUpstreamInternal ||
      rawMessage.includes('UNAVAILABLE') ||
      /high demand|service unavailable|overloaded|fetch failed|econnreset|econnrefused|enotfound|socket hang up|other side closed|empty response/i.test(
        rawMessage,
      )
    ) {
      httpStatus = 503;
    } else if (errorStatus === 'NOT_FOUND' || rawMessage.includes('NOT_FOUND')) {
      httpStatus = 404;
    } else if (
      errorStatus === 'INVALID_ARGUMENT' ||
      reason === 'API_KEY_INVALID' ||
      rawMessage.includes('API_KEY_INVALID')
    ) {
      httpStatus = 400;
    }
  }

  return {
    httpStatus,
    errorCode,
    errorStatus,
    reason,
    service,
    method,
    cleanMessage,
  };
}

function isRetryableGeminiError(parsed: ParsedGeminiErrorDetails): boolean {
  return (
    parsed.httpStatus === 503 ||
    parsed.httpStatus === 502 ||
    parsed.httpStatus === 504 ||
    parsed.httpStatus === 408 ||
    parsed.httpStatus === 429 ||
    parsed.errorStatus === 'UNAVAILABLE' ||
    parsed.errorStatus === 'INTERNAL' ||
    parsed.errorStatus === 'DEADLINE_EXCEEDED' ||
    parsed.errorStatus === 'RESOURCE_EXHAUSTED' ||
    /high demand|internal error|temporarily|try again|econnreset|socket hang up|etimedout|fetch failed|timeout|timed out|aborted|empty response/i.test(
      parsed.cleanMessage,
    )
  );
}

function extractGeminiResponseText(response: {
  text?: string;
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string; thought?: boolean }>;
    };
  }>;
}): string {
  const direct = (response.text || '').trim();
  if (direct) return direct;
  const parts = response.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((p) => p && !p.thought && typeof p.text === 'string')
    .map((p) => p.text as string)
    .join('')
    .trim();
}

/**
 * Normalizes AI chat replies into crisp, natural plain conversational prose
 * without Markdown syntax, tables, headings, bullet clutter, or decorative emojis.
 */
export function stripMarkdownForChat(raw: string): string {
  if (!raw) return '';
  let text = String(raw).replace(/\r\n/g, '\n');

  // Unwrap fenced code blocks while keeping inner content readable
  text = text.replace(/```[a-zA-Z0-9_-]*\n([\s\S]*?)```/g, (_m, inner: string) =>
    inner.trim(),
  );
  text = text.replace(/```/g, '');

  // Unwrap inline code spans
  text = text.replace(/`([^`\n]+)`/g, '$1');

  // Convert Markdown links [label](url) cleanly
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label: string, url: string) =>
    label.includes(url) ? label : `${label} (${url})`,
  );

  // Strip bold, italic, and strikethrough wrappers without corrupting snake_case or math
  text = text.replace(/\*\*([^*\n]+?)\*\*/g, '$1');
  text = text.replace(/__([^_\n]+?)__/g, '$1');
  text = text.replace(/~~([^~\n]+?)~~/g, '$1');
  text = text.replace(/(^|[\s(>])\*([^*\n]+?)\*(?=[\s.,!?;:)<]|$)/gm, '$1$2');
  text = text.replace(/(^|[\s(>])_([^_\n]+?)_(?=[\s.,!?;:)<]|$)/gm, '$1$2');

  // Clean decorative symbols/emojis commonly inserted as visual flourishes
  text = text.replace(
    /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]/gu,
    '',
  );

  const cleanedLines: string[] = [];
  for (const rawLine of text.split('\n')) {
    let line = rawLine;

    // Drop horizontal rules & Markdown table alignment rows
    if (/^\s*([-*_]\s*){3,}$/.test(line)) continue;
    if (/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(line)) continue;

    // Strip ATX headings (#, ##, ###...)
    line = line.replace(/^\s{0,3}#{1,6}\s+/, '');
    // Strip blockquote prefixes
    line = line.replace(/^\s*>\s?/, '');
    // Strip unordered list bullets (-, *, •, ▪, ▸, ►, ●)
    line = line.replace(/^\s*(?:[-*•●▪▸►]|\u2022)\s+/, '');

    // Convert pipe-delimited Markdown table rows into readable comma-separated text
    if (/^\s*\|.*\|\s*$/.test(line)) {
      const cells = line
        .split('|')
        .map((c) => c.trim())
        .filter((c) => c.length > 0);
      if (cells.length === 0) continue;
      line = cells.join(': ').replace(/: ([^:]+): /g, ', $1: ');
      if (cells.length > 2) {
        line = cells.join(' — ');
      }
    }

    line = line.replace(/[ \t]{2,}/g, ' ').trimEnd();
    cleanedLines.push(line);
  }

  return cleanedLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function generateWithTimeout(
  client: GoogleGenAI,
  params: Parameters<GoogleGenAI['models']['generateContent']>[0],
  timeoutMs: number,
) {
  const controller = new AbortController();
  const existingSignal = params.config?.abortSignal;
  const onParentAbort = () => controller.abort();
  if (existingSignal) {
    if (existingSignal.aborted) controller.abort();
    else existingSignal.addEventListener('abort', onParentAbort, { once: true });
  }
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error(`Gemini request timed out after ${timeoutMs}ms`));
  }, timeoutMs);
  try {
    return await client.models.generateContent({
      ...params,
      config: {
        ...(params.config || {}),
        abortSignal: controller.signal,
      },
    });
  } catch (err: unknown) {
    if (timedOut) {
      const timeoutErr = new Error(`Gemini request timed out after ${timeoutMs}ms`);
      timeoutErr.name = 'AbortError';
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (existingSignal) {
      existingSignal.removeEventListener('abort', onParentAbort);
    }
  }
}

export async function runGeminiGenerateContent(
  params: Parameters<GoogleGenAI['models']['generateContent']>[0],
  opts?: {
    timeoutMs?: number;
    maxAttempts?: number;
    totalBudgetMs?: number;
    clientFactory?: (apiKey: string, mode: 'developer' | 'vertex') => GoogleGenAI;
  },
) {
  const keys = getResolvedGeminiApiKeys();
  if (keys.length === 0) {
    throw new Error('No Gemini API key configured.');
  }

  // Keep total generation budget comfortably below Vercel/Cloud Run's 30s function cap (~23s max)
  // while leaving sufficient time for the fast fallback model if the primary model stalls or returns 503.
  const defaultAttemptTimeout = params.model === 'gemini-4-hydrogen' ? 12_000 : 10_500;
  const perAttemptTimeoutMs = Math.max(3_500, opts?.timeoutMs ?? defaultAttemptTimeout);
  const totalBudgetMs = Math.max(perAttemptTimeoutMs, opts?.totalBudgetMs ?? 23_000);
  const maxAttempts = Math.max(1, Math.min(2, opts?.maxAttempts ?? 2));
  const clientFactory = opts?.clientFactory ?? buildGeminiClientForKey;
  const startedAt = Date.now();
  const vertexOverride = resolveVertexOverrideFlag();
  // Always prefer Gemini Developer API (generativelanguage.googleapis.com) for both AIza* and AQ.*
  // AI Studio keys unless GOOGLE_GENAI_USE_VERTEXAI=true is explicitly set.
  const primaryMode: 'developer' | 'vertex' = vertexOverride === true ? 'vertex' : 'developer';
  const fallbackMode: 'developer' | 'vertex' = primaryMode === 'vertex' ? 'developer' : 'vertex';

  let firstAuthOrConfigError: unknown = null;
  let lastError: unknown = null;

  const tryFastLiteFallback = async (
    client: GoogleGenAI,
    remainingMs: number,
  ): Promise<(Awaited<ReturnType<typeof generateWithTimeout>> & { modelVersion?: string }) | null> => {
    if (params.model !== 'gemini-4-hydrogen' || remainingMs < 3_500) {
      return null;
    }
    const fallbackConfig = params.config ? { ...params.config } : undefined;
    if (fallbackConfig && 'thinkingConfig' in fallbackConfig) {
      delete (fallbackConfig as Record<string, unknown>).thinkingConfig;
    }
    try {
      const fbResponse = await generateWithTimeout(
        client,
        {
          ...params,
          model: 'gemini-3.5-flash-lite',
          ...(fallbackConfig ? { config: fallbackConfig } : {}),
        },
        Math.min(11_500, remainingMs),
      );
      const fbExtracted = extractGeminiResponseText(
        fbResponse as Parameters<typeof extractGeminiResponseText>[0],
      );
      if (fbExtracted) {
        return {
          ...(fbResponse as object),
          text: fbExtracted,
          modelVersion: 'gemini-3.5-flash-lite',
        } as Awaited<ReturnType<typeof generateWithTimeout>> & { modelVersion?: string };
      }
      lastError = new Error('Gemini fallback model returned an empty response.');
    } catch (fbErr: unknown) {
      lastError = fbErr;
    }
    return null;
  };

  for (const apiKey of keys) {
    const primaryClient = clientFactory(apiKey, primaryMode);
    let triedFastModelFallback = false;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const remainingMs = totalBudgetMs - (Date.now() - startedAt);
      if (remainingMs < 3_000) break;
      const attemptTimeout = Math.min(perAttemptTimeoutMs, remainingMs);

      try {
        const response = await generateWithTimeout(primaryClient, params, attemptTimeout);
        const extracted = extractGeminiResponseText(
          response as Parameters<typeof extractGeminiResponseText>[0],
        );
        if (extracted) {
          return {
            ...(response as object),
            text: extracted,
            modelVersion: params.model,
          } as typeof response & { modelVersion?: string };
        }

        lastError = new Error('Gemini returned an empty response.');
        const remainingAfterEmpty = totalBudgetMs - (Date.now() - startedAt);
        if (!triedFastModelFallback) {
          triedFastModelFallback = true;
          const fb = await tryFastLiteFallback(primaryClient, remainingAfterEmpty);
          if (fb) return fb as typeof response & { modelVersion?: string };
        }
        const remainingAfterFb = totalBudgetMs - (Date.now() - startedAt);
        if (attempt < maxAttempts && remainingAfterFb >= 4_000) {
          await new Promise((resolve) => setTimeout(resolve, 300));
          continue;
        }
        break;
      } catch (err: unknown) {
        lastError = err;
        const parsed = parseGeminiUpstreamError(err, 'Gemini generation failed');
        const shouldTryFallbackEndpoint =
          attempt === 1 &&
          vertexOverride === null &&
          (parsed.reason === 'ACCESS_TOKEN_TYPE_UNSUPPORTED' ||
            parsed.reason === 'SERVICE_DISABLED' ||
            parsed.httpStatus === 401 ||
            parsed.httpStatus === 403);

        if (shouldTryFallbackEndpoint) {
          try {
            const alternateClient = clientFactory(apiKey, fallbackMode);
            const altResponse = await generateWithTimeout(alternateClient, params, attemptTimeout);
            const altExtracted = extractGeminiResponseText(
              altResponse as Parameters<typeof extractGeminiResponseText>[0],
            );
            if (altExtracted) {
              return {
                ...(altResponse as object),
                text: altExtracted,
                modelVersion: params.model,
              } as typeof altResponse & { modelVersion?: string };
            }
          } catch (altErr: unknown) {
            const altParsed = parseGeminiUpstreamError(altErr, '');
            if (altParsed.reason !== 'SERVICE_DISABLED') {
              lastError = altErr;
            }
          }
          break;
        }

        const shouldTriggerFastFallback =
          params.model === 'gemini-4-hydrogen' &&
          !triedFastModelFallback &&
          (isRetryableGeminiError(parsed) || parsed.httpStatus === 404);

        if (shouldTriggerFastFallback) {
          triedFastModelFallback = true;
          const remainingAfterErr = totalBudgetMs - (Date.now() - startedAt);
          const fb = await tryFastLiteFallback(primaryClient, remainingAfterErr);
          if (fb) {
            return fb as Awaited<ReturnType<typeof generateWithTimeout>> & { modelVersion?: string };
          }
        }

        const remainingAfterFallback = totalBudgetMs - (Date.now() - startedAt);
        if (attempt < maxAttempts && remainingAfterFallback >= 4_000 && isRetryableGeminiError(parsed)) {
          const baseDelay = parsed.httpStatus === 504 || parsed.httpStatus === 408 ? 200 : 400;
          const delayMs = baseDelay * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 150);
          if (remainingAfterFallback - delayMs >= 3_500) {
            await new Promise((resolve) => setTimeout(resolve, delayMs));
            continue;
          }
        }

        if (!firstAuthOrConfigError) {
          firstAuthOrConfigError = lastError;
        }
        break;
      }
    }
  }

  const finalError = firstAuthOrConfigError || lastError;
  throw finalError instanceof Error ? finalError : new Error('Unable to complete AI generation.');
}

export async function runGeminiGenerateContentStream(
  params: Parameters<GoogleGenAI['models']['generateContentStream']>[0],
  opts?: {
    totalBudgetMs?: number;
    firstChunkTimeoutMs?: number;
    onChunk: (chunkText: string) => void;
    abortSignal?: AbortSignal;
    clientFactory?: (apiKey: string, mode: 'developer' | 'vertex') => GoogleGenAI;
  },
): Promise<{ text: string; modelVersion: string }> {
  const keys = getResolvedGeminiApiKeys();
  if (keys.length === 0) {
    throw new Error('No Gemini API key configured.');
  }

  const totalBudgetMs = Math.max(5_000, opts?.totalBudgetMs ?? 23_000);
  const firstChunkTimeoutMs = Math.max(4_000, Math.min(13_000, opts?.firstChunkTimeoutMs ?? 12_000));
  const clientFactory = opts?.clientFactory ?? buildGeminiClientForKey;
  const startedAt = Date.now();
  const vertexOverride = resolveVertexOverrideFlag();
  const primaryMode: 'developer' | 'vertex' = vertexOverride === true ? 'vertex' : 'developer';
  const fallbackMode: 'developer' | 'vertex' = primaryMode === 'vertex' ? 'developer' : 'vertex';

  const streamSingleAttempt = async (
    client: GoogleGenAI,
    reqParams: Parameters<GoogleGenAI['models']['generateContentStream']>[0],
    timeoutMs: number,
  ): Promise<{ text: string; modelVersion: string }> => {
    const controller = new AbortController();
    const onParentAbort = () => controller.abort();
    if (opts?.abortSignal) {
      if (opts.abortSignal.aborted) {
        const abortErr = new Error('Client disconnected.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      opts.abortSignal.addEventListener('abort', onParentAbort, { once: true });
    }
    let timedOut = false;
    const deadlineTimer = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error(`Gemini stream timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    let firstChunkTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error(`Gemini first token timed out after ${firstChunkTimeoutMs}ms`));
    }, Math.min(firstChunkTimeoutMs, timeoutMs));

    let accumulated = '';
    try {
      const streamResult = await client.models.generateContentStream({
        ...reqParams,
        config: {
          ...(reqParams.config || {}),
          abortSignal: controller.signal,
        },
      });
      for await (const chunk of streamResult) {
        if (firstChunkTimer) {
          clearTimeout(firstChunkTimer);
          firstChunkTimer = null;
        }
        const chunkText = extractGeminiResponseText(
          chunk as Parameters<typeof extractGeminiResponseText>[0],
        );
        if (chunkText) {
          accumulated += chunkText;
          opts?.onChunk(chunkText);
        }
      }
      return {
        text: accumulated.trim(),
        modelVersion: reqParams.model,
      };
    } catch (err) {
      if (accumulated.trim().length > 0 && !opts?.abortSignal?.aborted) {
        // Return partial streamed response cleanly if stream closed late after meaningful output
        return {
          text: accumulated.trim(),
          modelVersion: reqParams.model,
        };
      }
      if (timedOut) {
        const timeoutErr = new Error(`Gemini request timed out after ${timeoutMs}ms`);
        timeoutErr.name = 'AbortError';
        throw timeoutErr;
      }
      throw err;
    } finally {
      clearTimeout(deadlineTimer);
      if (firstChunkTimer) clearTimeout(firstChunkTimer);
      if (opts?.abortSignal) {
        opts.abortSignal.removeEventListener('abort', onParentAbort);
      }
    }
  };

  let lastError: unknown = null;
  for (const apiKey of keys) {
    const primaryClient = clientFactory(apiKey, primaryMode);
    const remainingMs = totalBudgetMs - (Date.now() - startedAt);
    if (remainingMs < 3_500) break;

    try {
      const res = await streamSingleAttempt(primaryClient, params, remainingMs);
      if (res.text) return res;
      lastError = new Error('Gemini returned an empty response.');
    } catch (err) {
      if (opts?.abortSignal?.aborted) throw err;
      lastError = err;
      const parsed = parseGeminiUpstreamError(err, 'Gemini streaming failed');

      const shouldTryAltEndpoint =
        vertexOverride === null &&
        (parsed.reason === 'ACCESS_TOKEN_TYPE_UNSUPPORTED' ||
          parsed.reason === 'SERVICE_DISABLED' ||
          parsed.httpStatus === 401 ||
          parsed.httpStatus === 403);
      if (shouldTryAltEndpoint) {
        const altRemaining = totalBudgetMs - (Date.now() - startedAt);
        if (altRemaining >= 4_000) {
          try {
            const altClient = clientFactory(apiKey, fallbackMode);
            const altRes = await streamSingleAttempt(altClient, params, altRemaining);
            if (altRes.text) return altRes;
          } catch (altErr) {
            const altParsed = parseGeminiUpstreamError(altErr, '');
            if (altParsed.reason !== 'SERVICE_DISABLED') {
              lastError = altErr;
            }
          }
        }
        break;
      }

      if (
        params.model === 'gemini-4-hydrogen' &&
        (isRetryableGeminiError(parsed) || parsed.httpStatus === 404)
      ) {
        const fbRemaining = totalBudgetMs - (Date.now() - startedAt);
        if (fbRemaining >= 3_500) {
          const fallbackConfig = params.config ? { ...params.config } : undefined;
          if (fallbackConfig && 'thinkingConfig' in fallbackConfig) {
            delete (fallbackConfig as Record<string, unknown>).thinkingConfig;
          }
          try {
            const fbRes = await streamSingleAttempt(
              primaryClient,
              {
                ...params,
                model: 'gemini-3.5-flash-lite',
                ...(fallbackConfig ? { config: fallbackConfig } : {}),
              },
              fbRemaining,
            );
            if (fbRes.text) return fbRes;
          } catch (fbErr) {
            lastError = fbErr;
          }
        }
      }
      break;
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Unable to complete AI streaming generation.');
}

function parseGeminiJsonPayload<T = Record<string, unknown>>(rawText: string): T {
  const trimmed = rawText.trim();
  const withoutFences = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(withoutFences) as T;
  } catch {
    const firstBrace = withoutFences.indexOf('{');
    const lastBrace = withoutFences.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(withoutFences.slice(firstBrace, lastBrace + 1)) as T;
    }
    throw new Error('Gemini returned malformed JSON.');
  }
}

export type AiApiErrorCode =
  | 'AI_NOT_CONFIGURED'
  | 'AI_UNAVAILABLE'
  | 'AI_TIMEOUT'
  | 'AI_RATE_LIMIT'
  | 'AI_AUTH_INVALID'
  | 'AI_PERMISSION_DENIED'
  | 'AI_MODEL_NOT_FOUND'
  | 'AI_INVALID_REQUEST'
  | 'AI_SERVER_ERROR';

function formatGeminiErrorResponse(
  error: unknown,
  fallbackMessage: string,
): {
  statusCode: number;
  errorCode: AiApiErrorCode;
  message: string;
  errorStatus?: string;
  errorReason?: string;
  errorService?: string;
} {
  const parsed = parseGeminiUpstreamError(error, fallbackMessage);
  let statusCode = parsed.httpStatus;
  let errorCode: AiApiErrorCode = 'AI_SERVER_ERROR';
  let message = fallbackMessage;

  if (/no gemini api key configured/i.test(parsed.cleanMessage)) {
    statusCode = 503;
    errorCode = 'AI_NOT_CONFIGURED';
    message = 'AI service is not configured on the server.';
  } else if (statusCode === 429 || parsed.errorStatus === 'RESOURCE_EXHAUSTED') {
    statusCode = 429;
    errorCode = 'AI_RATE_LIMIT';
    message = 'AI quota or rate limit reached (429 RESOURCE_EXHAUSTED). Please retry shortly.';
  } else if (
    statusCode === 408 ||
    statusCode === 504 ||
    /timeout|timed out|abort|deadline/i.test(parsed.cleanMessage)
  ) {
    statusCode = 504;
    errorCode = 'AI_TIMEOUT';
    message = 'Request timed out while contacting the AI service. Please retry.';
  } else if (statusCode === 503 || parsed.errorStatus === 'UNAVAILABLE') {
    statusCode = 503;
    errorCode = 'AI_UNAVAILABLE';
    message = 'The AI model is temporarily experiencing high demand. Please try again shortly.';
  } else if (
    statusCode === 400 &&
    (parsed.reason === 'API_KEY_INVALID' || parsed.cleanMessage.includes('API key'))
  ) {
    errorCode = 'AI_AUTH_INVALID';
    message = 'Invalid Gemini API key rejected by provider (400 API_KEY_INVALID).';
  } else if (statusCode === 400) {
    errorCode = 'AI_INVALID_REQUEST';
    message = 'Invalid request sent to the AI service.';
  } else if (statusCode === 401 || parsed.errorStatus === 'UNAUTHENTICATED') {
    statusCode = 401;
    errorCode = 'AI_AUTH_INVALID';
    message = 'AI provider authentication failed (401 UNAUTHENTICATED).';
  } else if (statusCode === 403 || parsed.errorStatus === 'PERMISSION_DENIED') {
    statusCode = 403;
    errorCode = 'AI_PERMISSION_DENIED';
    message =
      parsed.reason === 'SERVICE_DISABLED'
        ? `AI provider permission denied (403 SERVICE_DISABLED on ${parsed.service || 'Google AI service'}).`
        : 'AI provider permission denied (403 PERMISSION_DENIED).';
  } else if (statusCode === 404 || parsed.errorStatus === 'NOT_FOUND') {
    statusCode = 404;
    errorCode = 'AI_MODEL_NOT_FOUND';
    message = 'Configured AI model or endpoint was not found (404 NOT_FOUND).';
  } else if (statusCode === 502) {
    errorCode = 'AI_UNAVAILABLE';
    message = 'AI provider returned an incomplete response. Please try again.';
  }

  console.error(
    `Gemini API failure (${statusCode}/${errorCode}${parsed.errorStatus ? ` ${parsed.errorStatus}` : ''}${parsed.reason ? `/${parsed.reason}` : ''}${parsed.service ? ` @ ${parsed.service}` : ''}):`,
    parsed.cleanMessage,
  );

  return {
    statusCode,
    errorCode,
    message,
    ...(parsed.errorStatus ? { errorStatus: parsed.errorStatus } : {}),
    ...(parsed.reason ? { errorReason: parsed.reason } : {}),
    ...(parsed.service ? { errorService: parsed.service } : {}),
  };
}

function decodeJwtClaims(
  token: string,
): { sub?: string; email_verified?: boolean; aud?: string; exp?: number } | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const payload = Buffer.from(parts[1], 'base64url').toString('utf8');
    return JSON.parse(payload) as { sub?: string; email_verified?: boolean; aud?: string; exp?: number };
  } catch {
    return null;
  }
}

const VERIFY_TOKEN_CACHE_TTL_MS = 15_000;
const VERIFY_TOKEN_CACHE_MAX = 200;
const verifiedTokenCache = new Map<
  string,
  {
    expiresAtMs: number;
    account: {
      uid: string;
      email: string;
      emailVerified: boolean;
      disabled: boolean;
      lastLoginAt?: string;
      createdAt?: string;
    };
  }
>();

async function verifyFirebaseIdToken(token: string): Promise<{
  uid: string;
  email: string;
  emailVerified: boolean;
  disabled: boolean;
  lastLoginAt?: string;
  createdAt?: string;
} | null> {
  const claims = decodeJwtClaims(token);
  if (!claims?.sub || claims.aud !== firebaseConfig.projectId) {
    return null;
  }
  const nowMs = Date.now();
  const claimExpMs = typeof claims.exp === 'number' ? claims.exp * 1000 : nowMs + VERIFY_TOKEN_CACHE_TTL_MS;
  if (claimExpMs <= nowMs) {
    return null;
  }

  const cacheKey = crypto.createHash('sha256').update(token).digest('hex').slice(0, 32);
  const cached = verifiedTokenCache.get(cacheKey);
  if (cached && cached.expiresAtMs > nowMs) {
    return cached.account;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4_500);
  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: token }),
        signal: controller.signal,
      },
    );
    if (!res.ok) {
      console.warn(`[NEXORA Auth] Identity lookup returned HTTP ${res.status}`);
      return null;
    }
    const data = (await res.json()) as {
      users?: Array<{
        localId?: string;
        email?: string;
        emailVerified?: boolean;
        disabled?: boolean;
        lastLoginAt?: string;
        createdAt?: string;
      }>;
    };
    const account = data.users?.[0];
    if (!account?.localId) return null;
    const normalized = {
      uid: account.localId,
      email: (account.email || '').trim().toLowerCase(),
      emailVerified: Boolean(account.emailVerified),
      disabled: Boolean(account.disabled),
      lastLoginAt: account.lastLoginAt,
      createdAt: account.createdAt,
    };
    if (normalized.emailVerified && !normalized.disabled) {
      if (verifiedTokenCache.size >= VERIFY_TOKEN_CACHE_MAX) {
        const oldestKey = verifiedTokenCache.keys().next().value;
        if (oldestKey) verifiedTokenCache.delete(oldestKey);
      }
      verifiedTokenCache.set(cacheKey, {
        expiresAtMs: Math.min(nowMs + VERIFY_TOKEN_CACHE_TTL_MS, claimExpMs - 1_000),
        account: normalized,
      });
    }
    return normalized;
  } catch (err) {
    console.warn('[NEXORA Auth] Identity lookup failed:', err instanceof Error ? err.message : 'unknown error');
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function verifyAdminAccount(authHeader: string | undefined): Promise<
  | {
      ok: true;
      token: string;
      account: {
        uid: string;
        email: string;
        emailVerified: boolean;
        disabled: boolean;
        lastLoginAt?: string;
        createdAt?: string;
      };
    }
  | { ok: false; status: number; error: string }
> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Authentication required to access admin endpoints.' };
  }
  const token = authHeader.slice(7).trim();
  const account = await verifyFirebaseIdToken(token);
  if (!account) {
    return { ok: false, status: 401, error: 'Invalid or expired authentication token.' };
  }
  if (account.disabled) {
    return { ok: false, status: 403, error: 'Account has been disabled.' };
  }
  if (!account.emailVerified) {
    return { ok: false, status: 403, error: 'Verified email address required for administrator access.' };
  }

  if (account.email === OWNER_ADMIN_EMAIL) {
    return { ok: true, token, account };
  }

  try {
    const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || '(default)');
    const adminDocUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      firebaseConfig.projectId,
    )}/databases/${dbId}/documents/admins/${encodeURIComponent(account.uid)}`;
    const adminRes = await fetch(adminDocUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (adminRes.ok) {
      return { ok: true, token, account };
    }
  } catch {
    // Fall through to 403 below
  }

  return { ok: false, status: 403, error: 'Forbidden: Authorized NEXORA MAX administrator access only.' };
}

type ApiBusinessModulePerm =
  | 'sales'
  | 'inventory'
  | 'finance'
  | 'customers'
  | 'reports'
  | 'logistics'
  | 'ai'
  | 'settings';

async function verifyBusinessMemberPermission(
  firestoreBase: string,
  token: string,
  uid: string,
  businessId: string,
  requiredPerm?: ApiBusinessModulePerm,
  fetchImpl: typeof fetch = fetch,
): Promise<
  | {
      ok: true;
      ownerId: string;
      isOwner: boolean;
      branchId?: string | null;
      rawBizFields?: Record<string, Record<string, unknown>> | null;
    }
  | { ok: false; status: number; error: string }
> {
  if (requiredPerm === 'logistics' && businessId === `transporter_${uid}`) {
    return { ok: true, ownerId: uid, isOwner: true };
  }

  const fetchWithAuthTimeout = async (url: string, init: RequestInit) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3_500);
    try {
      return await fetchImpl(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  };

  let bizRes: globalThis.Response;
  try {
    bizRes = await fetchWithAuthTimeout(
      `${firestoreBase}/documents/businesses/${encodeURIComponent(businessId)}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      },
    );
  } catch (err) {
    console.warn(
      `[NEXORA Access] Business doc check failed for ${businessId}:`,
      err instanceof Error ? err.message : 'network error',
    );
    return { ok: false, status: 503, error: 'Unable to verify business access in Firebase right now.' };
  }

  if (bizRes.status === 404) {
    return { ok: false, status: 404, error: 'Business workspace not found.' };
  }
  if (bizRes.status === 401 || bizRes.status === 403) {
    return { ok: false, status: 403, error: 'Forbidden: Business access denied.' };
  }
  if (!bizRes.ok) {
    return { ok: false, status: 503, error: 'Unable to verify business access in Firebase right now.' };
  }

  const bizDocJson = (await bizRes.json().catch(() => ({}))) as {
    fields?: Record<string, Record<string, unknown>>;
  };
  const ownerId = (bizDocJson.fields?.ownerId as { stringValue?: string } | undefined)?.stringValue;
  if (!ownerId) {
    return { ok: false, status: 403, error: 'Forbidden: Business ownership record incomplete.' };
  }
  const rawBizFields = bizDocJson.fields || null;
  if (ownerId === uid) {
    return { ok: true, ownerId, isOwner: true, rawBizFields };
  }

  const memberId = `${businessId}_${uid}`;
  let memberRes: globalThis.Response;
  try {
    memberRes = await fetchWithAuthTimeout(
      `${firestoreBase}/documents/business_members/${encodeURIComponent(memberId)}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      },
    );
  } catch (err) {
    console.warn(
      `[NEXORA Access] Member doc check failed for ${memberId}:`,
      err instanceof Error ? err.message : 'network error',
    );
    return { ok: false, status: 503, error: 'Unable to verify business membership in Firebase right now.' };
  }

  if (!memberRes.ok) {
    return { ok: false, status: 403, error: 'Forbidden: Business access denied.' };
  }

  const memberDoc = (await memberRes.json().catch(() => ({}))) as {
    fields?: {
      businessId?: { stringValue?: string };
      memberUid?: { stringValue?: string };
      status?: { stringValue?: string };
      branchId?: { stringValue?: string };
      permissions?: {
        mapValue?: {
          fields?: Record<string, { booleanValue?: boolean }>;
        };
      };
    };
  };

  const fields = memberDoc.fields;
  const status = fields?.status?.stringValue;
  const memberBusinessId = fields?.businessId?.stringValue;
  const memberUid = fields?.memberUid?.stringValue;
  if (
    status !== 'active' ||
    (memberBusinessId && memberBusinessId !== businessId) ||
    (memberUid && memberUid !== uid)
  ) {
    return { ok: false, status: 403, error: 'Forbidden: Active business membership required.' };
  }

  if (requiredPerm) {
    const permFields = fields?.permissions?.mapValue?.fields || {};
    if (permFields[requiredPerm]?.booleanValue !== true) {
      return { ok: false, status: 403, error: `Forbidden: Missing ${requiredPerm} permission.` };
    }
  }

  const memberBranchId = fields?.branchId?.stringValue || null;
  return { ok: true, ownerId, isOwner: false, branchId: memberBranchId, rawBizFields };
}

export interface VerifiedApiAccount {
  uid: string;
  email: string;
  emailVerified: boolean;
  disabled: boolean;
  lastLoginAt?: string;
  createdAt?: string;
}

export interface CreateApiAppOptions {
  rateLimits?: {
    generalMaxPerMin?: number;
    aiMaxPerMin?: number;
    sensitiveMaxPerMin?: number;
  };
  trackingCodeDeps?: {
    verifyToken?: (token: string) => Promise<VerifiedApiAccount | null>;
    fetchFn?: typeof fetch;
    yearProvider?: () => number;
  };
  aiDeps?: {
    verifyToken?: (token: string) => Promise<VerifiedApiAccount | null>;
    verifyBusinessAccess?: (
      firestoreBase: string,
      token: string,
      uid: string,
      businessId: string,
      requiredPerm?: ApiBusinessModulePerm,
    ) => Promise<
      | {
          ok: true;
          ownerId: string;
          isOwner: boolean;
          branchId?: string | null;
          rawBizFields?: Record<string, Record<string, unknown>> | null;
        }
      | { ok: false; status: number; error: string }
    >;
    generateContent?: (
      params: Parameters<GoogleGenAI['models']['generateContent']>[0],
      opts?: {
        timeoutMs?: number;
        maxAttempts?: number;
        totalBudgetMs?: number;
      },
    ) => Promise<{ text?: string }>;
    generateContentStream?: (
      params: Parameters<GoogleGenAI['models']['generateContentStream']>[0],
      opts?: {
        totalBudgetMs?: number;
        onChunk: (chunkText: string) => void;
        abortSignal?: AbortSignal;
      },
    ) => Promise<{ text: string; modelVersion: string }>;
    fetchBusinessContext?: (params: {
      firestoreBase: string;
      token: string;
      uid: string;
      ownerId: string;
      businessId: string;
      clientContext: Record<string, unknown>;
      userMessage?: string;
      prefetchedBizDoc?: Record<string, unknown> | null;
      branchId?: string | null;
    }) => Promise<Record<string, unknown>>;
    searchVisuals?: (
      query: string,
      language?: string,
      maxItems?: number,
    ) => Promise<VerifiedVisualSearchResult>;
    generateImage?: (prompt: string) => Promise<
      | { ok: true; visual: AiVisualAttachment }
      | { ok: false; status: 'generation_not_configured' | 'unavailable' }
    >;
  };
  trackingGatewayDeps?: TrackingGatewayDeps;
  whatsappGatewayDeps?: WhatsAppGatewayDeps;
  cloudinaryGatewayDeps?: CloudinaryGatewayDeps;
  communicationGatewayDeps?: CommunicationGatewayDeps;
}

const SERVER_TRACKING_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function generateServerTrackingCandidate(year: number, length = 6): string {
  let suffix = '';
  for (let i = 0; i < length; i += 1) {
    suffix += SERVER_TRACKING_ALPHABET[crypto.randomInt(0, SERVER_TRACKING_ALPHABET.length)];
  }
  return `NXR-${year}-${suffix}`;
}

export function createApiApp(options?: CreateApiAppOptions): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeadersMiddleware);
  // Allow larger payloads strictly on multimodal AI routes (client compresses images first)
  app.use('/api/ai/scan-inventory', express.json({ limit: '5mb' }));
  app.use('/api/ai/chat', express.json({ limit: '6mb' }));
  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as Request & { rawBody?: Buffer }).rawBody = buf;
      },
    }),
  );

  const generalApiLimiter = new SlidingWindowRateLimiter({
    windowMs: 60_000,
    maxRequests: options?.rateLimits?.generalMaxPerMin ?? 240,
    prefix: 'api-general',
  });
  const aiRateLimiter = new SlidingWindowRateLimiter({
    windowMs: 60_000,
    maxRequests: options?.rateLimits?.aiMaxPerMin ?? 30,
    prefix: 'api-ai',
  });
  const sensitiveRateLimiter = new SlidingWindowRateLimiter({
    windowMs: 60_000,
    maxRequests: options?.rateLimits?.sensitiveMaxPerMin ?? 40,
    prefix: 'api-sensitive',
  });
  const idempotencyGuard = new IdempotencyGuard(60_000);
  const recentIssuedTrackingCodes = new Map<string, number>();

  app.use('/api', generalApiLimiter.middleware());
  app.use('/api/ai', aiRateLimiter.middleware());
  app.use('/api/admin', sensitiveRateLimiter.middleware());
  app.use('/api/security', sensitiveRateLimiter.middleware());
  app.use('/api/notifications', sensitiveRateLimiter.middleware());
  app.use('/api/alerts/advise', aiRateLimiter.middleware());
  app.use('/api/weekly-reports/analyze', aiRateLimiter.middleware());
  app.use('/api/alerts/cron', sensitiveRateLimiter.middleware());
  app.use('/api/logistics', sensitiveRateLimiter.middleware());
  app.use('/api/messaging', sensitiveRateLimiter.middleware());
  app.use('/api/whatsapp/send-tracking', sensitiveRateLimiter.middleware());
  app.use('/api/whatsapp/notify-milestone', sensitiveRateLimiter.middleware());
  app.use('/api/whatsapp/test-connectivity', sensitiveRateLimiter.middleware());
  app.use('/api/whatsapp/opt-out', sensitiveRateLimiter.middleware());

  const resolveServerRoutingConfig = () => {
    const rawType = (process.env.ROUTING_PROVIDER_TYPE || process.env.VITE_ROUTING_PROVIDER_TYPE || '')
      .trim()
      .replace(/^["']|["']$/g, '')
      .toLowerCase();
    const baseUrl = sanitizeServerRoutingUrl(
      process.env.ROUTING_PROVIDER_URL || process.env.VITE_ROUTING_PROVIDER_URL,
    );
    const apiKey = process.env.ROUTING_API_KEY?.trim().replace(/^["']|["']$/g, '') || undefined;

    if (!baseUrl) {
      return { enabled: false as const, providerType: 'none' as const, baseUrl: '' };
    }

    const providerType =
      rawType === 'osrm' || rawType === 'openrouteservice' || rawType === 'custom_geojson'
        ? (rawType as 'osrm' | 'openrouteservice' | 'custom_geojson')
        : ('osrm' as const);

    if (providerType === 'openrouteservice' && !apiKey) {
      return { enabled: false as const, providerType: 'none' as const, baseUrl: '' };
    }

    return {
      enabled: true as const,
      providerType,
      baseUrl,
      ...(apiKey ? { apiKey } : {}),
    };
  };

  const operationalMetrics = {
    startedAtIso: new Date().toISOString(),
    totalRequests: 0,
    totalErrors: 0,
    aiRequests: 0,
    aiErrors: 0,
    dbQueryFailures: 0,
    latencySumMs: 0,
    recentEvents: [] as Array<{ stage: string; status: number; atIso: string }>,
    record(pathStr: string, status: number, elapsedMs: number) {
      this.totalRequests += 1;
      this.latencySumMs += Math.max(0, elapsedMs);
      const isAi = pathStr.startsWith('/api/ai') || pathStr.startsWith('/api/alerts/advise');
      if (isAi) this.aiRequests += 1;
      if (status >= 400) {
        this.totalErrors += 1;
        if (isAi) this.aiErrors += 1;
        this.recentEvents.push({ stage: pathStr.slice(0, 64), status, atIso: new Date().toISOString() });
        if (this.recentEvents.length > 10) this.recentEvents.shift();
      }
    },
  };

  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const startMs = Date.now();
    res.on('finish', () => {
      operationalMetrics.record(req.originalUrl || req.path, res.statusCode, Date.now() - startMs);
    });
    next();
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    const resolvedKey = getResolvedGeminiApiKey();
    const routingCfg = resolveServerRoutingConfig();
    const hasGeminiKeyEnv = Boolean(process.env.GEMINI_API_KEY?.trim());
    const hasGoogleApiKeyEnv = Boolean(process.env.GOOGLE_API_KEY?.trim());
    const aiPlaceholderDetected =
      isPlaceholderGeminiKey(process.env.GEMINI_API_KEY) ||
      isPlaceholderGeminiKey(process.env.GOOGLE_API_KEY);
    const aiClientPrefixEnvPresent = Boolean(
      process.env.VITE_GEMINI_API_KEY?.trim() || process.env.NEXT_PUBLIC_GEMINI_API_KEY?.trim(),
    );
    const hasEncryptionKey = Boolean(
      process.env.NEXORA_DATA_ENCRYPTION_KEY && process.env.NEXORA_DATA_ENCRYPTION_KEY.trim().length >= 16,
    );
    const hostingEnvironment = process.env.VERCEL_ENV
      ? `vercel-${process.env.VERCEL_ENV}`
      : process.env.CLOUD_RUN_TIMEOUT_SECONDS
        ? 'cloud-run-aistudio'
        : process.env.NODE_ENV || 'development';
    res.json({
      status: 'ok',
      service: 'nexora-max-api',
      firebaseProjectId: firebaseConfig.projectId,
      firestoreDatabaseId: firebaseConfig.firestoreDatabaseId || '(default)',
      aiConfigured: Boolean(resolvedKey),
      aiKeyEnvVar: hasGeminiKeyEnv && !isPlaceholderGeminiKey(process.env.GEMINI_API_KEY)
        ? 'GEMINI_API_KEY'
        : hasGoogleApiKeyEnv && !isPlaceholderGeminiKey(process.env.GOOGLE_API_KEY)
          ? 'GOOGLE_API_KEY'
          : resolvedKey
            ? 'SECONDARY_SERVER_ENV'
            : 'none',
      aiEndpointMode: resolveVertexOverrideFlag() === true ? 'vertex' : 'developer',
      aiModels: {
        primary: 'gemini-4-hydrogen',
        fallback: 'gemini-3.5-flash-lite',
      },
      aiPrimaryEnvSet: hasGeminiKeyEnv && !isPlaceholderGeminiKey(process.env.GEMINI_API_KEY),
      aiPlaceholderDetected,
      aiClientPrefixEnvPresent,
      aiKeyConflict:
        hasGeminiKeyEnv &&
        !isPlaceholderGeminiKey(process.env.GEMINI_API_KEY) &&
        hasGoogleApiKeyEnv &&
        !isPlaceholderGeminiKey(process.env.GOOGLE_API_KEY),
      encryptionConfigured: hasEncryptionKey,
      cronConfigured: Boolean((process.env.CRON_SECRET || '').trim()),
      pushServerConfigured: Boolean(
        (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_APPLICATION_CREDENTIALS || '').trim(),
      ),
      trackingAdaptersCount: SUPPORTED_GPS_ADAPTERS.length,
      satelliteProvidersCount: SATELLITE_DATA_PROVIDERS.length,
      hostingEnvironment,
      routingConfigured: routingCfg.enabled,
      supportedLanguages: Object.keys(LANGUAGE_NAMES),
      operationalTelemetry: {
        startedAtIso: operationalMetrics.startedAtIso,
        totalRequests: operationalMetrics.totalRequests,
        totalErrors: operationalMetrics.totalErrors,
        aiRequests: operationalMetrics.aiRequests,
        aiErrors: operationalMetrics.aiErrors,
        dbQueryFailures: operationalMetrics.dbQueryFailures,
        avgLatencyMs:
          operationalMetrics.totalRequests > 0
            ? Math.round(operationalMetrics.latencySumMs / operationalMetrics.totalRequests)
            : 0,
      },
      timestamp: new Date().toISOString(),
    });
  });

  app.post('/api/logistics/route', async (req: Request, res: Response) => {
    const parsed = logisticsRouteRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide between 2 and 10 valid GPS waypoints.' });
      return;
    }

    const config = resolveServerRoutingConfig();
    if (!config.enabled) {
      res.json({ configured: false, route: null });
      return;
    }

    const extractGeoJsonLineCoordinates = (rawCoords: unknown) => {
      if (!Array.isArray(rawCoords)) return [];
      const points: Array<{ lat: number; lng: number }> = [];
      for (const item of rawCoords) {
        if (!Array.isArray(item) || item.length < 2) continue;
        const lng = Number(item[0]);
        const lat = Number(item[1]);
        if (
          Number.isFinite(lat) &&
          Number.isFinite(lng) &&
          lat >= -90 &&
          lat <= 90 &&
          lng >= -180 &&
          lng <= 180
        ) {
          points.push({ lat, lng });
        }
      }
      return points;
    };

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);
    const cleanPoints = parsed.data.waypoints;

    try {
      let route: {
        coordinates: Array<{ lat: number; lng: number }>;
        distanceKm: number;
        durationMinutes: number;
        providerLabel: string;
      } | null = null;

      if (config.providerType === 'openrouteservice') {
        const endpoint = `${config.baseUrl}/v2/directions/driving-car/geojson`;
        const upstreamRes = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(config.apiKey ? { Authorization: config.apiKey } : {}),
          },
          body: JSON.stringify({
            coordinates: cleanPoints.map((p) => [p.lng, p.lat]),
          }),
          signal: controller.signal,
        });

        if (upstreamRes.ok) {
          const json = (await upstreamRes.json()) as {
            features?: Array<{
              geometry?: { coordinates?: unknown };
              properties?: { summary?: { distance?: number; duration?: number } };
            }>;
          };
          const feat = json.features?.[0];
          const coords = extractGeoJsonLineCoordinates(feat?.geometry?.coordinates);
          const meters = Number(feat?.properties?.summary?.distance || 0);
          const seconds = Number(feat?.properties?.summary?.duration || 0);
          if (coords.length >= 2 && meters > 0) {
            route = {
              coordinates: coords,
              distanceKm: Math.round((meters / 1000) * 10) / 10,
              durationMinutes: Math.max(1, Math.round(seconds / 60)),
              providerLabel: 'Road Routing',
            };
          }
        }
      } else {
        const coordsPath = cleanPoints.map((p) => `${p.lng},${p.lat}`).join(';');
        const query = new URLSearchParams({
          overview: 'full',
          geometries: 'geojson',
        });
        const upstreamUrl = `${config.baseUrl}/route/v1/driving/${coordsPath}?${query.toString()}`;
        const upstreamRes = await fetch(upstreamUrl, {
          method: 'GET',
          headers: config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : undefined,
          signal: controller.signal,
        });

        if (upstreamRes.ok) {
          const json = (await upstreamRes.json()) as {
            routes?: Array<{
              geometry?: { coordinates?: unknown };
              distance?: number;
              duration?: number;
            }>;
          };
          const firstRoute = json.routes?.[0];
          const coords = extractGeoJsonLineCoordinates(firstRoute?.geometry?.coordinates);
          const meters = Number(firstRoute?.distance || 0);
          const seconds = Number(firstRoute?.duration || 0);
          if (coords.length >= 2 && meters > 0) {
            route = {
              coordinates: coords,
              distanceKm: Math.round((meters / 1000) * 10) / 10,
              durationMinutes: Math.max(1, Math.round(seconds / 60)),
              providerLabel: 'Road Routing',
            };
          }
        }
      }

      res.json({ configured: true, route });
    } catch {
      res.json({ configured: true, route: null });
    } finally {
      clearTimeout(timeoutId);
    }
  });

  app.post('/api/logistics/tracking-code', async (req: Request, res: Response) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Authentication required to issue tracking codes.' });
        return;
      }
      const token = authHeader.slice(7).trim();
      const verifyFn = options?.trackingCodeDeps?.verifyToken ?? verifyFirebaseIdToken;
      const fetchFn = options?.trackingCodeDeps?.fetchFn ?? fetch;

      const account = await verifyFn(token);
      if (!account) {
        res.status(401).json({ error: 'Invalid or expired authentication token.' });
        return;
      }
      if (account.disabled) {
        res.status(403).json({ error: 'Account has been disabled.' });
        return;
      }
      if (!account.emailVerified) {
        res.status(403).json({ error: 'Verified email address required before creating shipments.' });
        return;
      }

      const parsed = trackingCodeIssueRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Valid businessId is required to generate a tracking code.' });
        return;
      }

      const { businessId } = parsed.data;
      const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || '(default)');
      const projectEnc = encodeURIComponent(firebaseConfig.projectId);
      const firestoreBase = `https://firestore.googleapis.com/v1/projects/${projectEnc}/databases/${dbId}`;

      const accessCheck = await verifyBusinessMemberPermission(
        firestoreBase,
        token,
        account.uid,
        businessId,
        'logistics',
        fetchFn,
      );
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({ error: accessCheck.error });
        return;
      }

      // Prune expired entries from recent in-memory reservations (5-minute TTL)
      const nowMs = Date.now();
      for (const [codeKey, expiresAt] of recentIssuedTrackingCodes.entries()) {
        if (expiresAt <= nowMs) {
          recentIssuedTrackingCodes.delete(codeKey);
        }
      }

      const year = options?.trackingCodeDeps?.yearProvider
        ? options.trackingCodeDeps.yearProvider()
        : new Date().getFullYear();

      let issuedCode: string | null = null;
      for (let attempt = 0; attempt < 12; attempt += 1) {
        const suffixLen = attempt >= 8 ? 8 : 6;
        const candidate = generateServerTrackingCandidate(year, suffixLen);

        if (recentIssuedTrackingCodes.has(candidate)) {
          continue;
        }

        // Collision check 1: Public tracking directory (O(1) document lookup)
        const pubCheck = await fetchFn(
          `${firestoreBase}/documents/public_shipments/${encodeURIComponent(candidate)}`,
          { method: 'GET' },
        );
        if (pubCheck.ok) {
          continue;
        }
        if (pubCheck.status !== 404) {
          res.status(503).json({ error: 'Unable to verify tracking code uniqueness right now.' });
          return;
        }

        // Collision check 2: Business private shipments query (covers unpublished shipments)
        const privCheck = await fetchFn(`${firestoreBase}/documents:runQuery`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            structuredQuery: {
              from: [{ collectionId: 'shipments' }],
              where: {
                compositeFilter: {
                  op: 'AND',
                  filters: [
                    accessCheck.isOwner
                      ? {
                          fieldFilter: {
                            field: { fieldPath: 'ownerId' },
                            op: 'EQUAL',
                            value: { stringValue: account.uid },
                          },
                        }
                      : {
                          fieldFilter: {
                            field: { fieldPath: 'businessId' },
                            op: 'EQUAL',
                            value: { stringValue: businessId },
                          },
                        },
                    {
                      fieldFilter: {
                        field: { fieldPath: 'trackingCode' },
                        op: 'EQUAL',
                        value: { stringValue: candidate },
                      },
                    },
                  ],
                },
              },
              limit: 1,
            },
          }),
        });

        if (!privCheck.ok) {
          res.status(503).json({ error: 'Unable to verify private shipment uniqueness right now.' });
          return;
        }

        const queryRows = (await privCheck.json()) as Array<{ document?: unknown }>;
        const existsPrivate =
          Array.isArray(queryRows) && queryRows.some((row) => Boolean(row && row.document));
        if (existsPrivate) {
          continue;
        }

        recentIssuedTrackingCodes.set(candidate, nowMs + 5 * 60_000);
        issuedCode = candidate;
        break;
      }

      if (!issuedCode) {
        res.status(503).json({ error: 'Unable to allocate a unique tracking code. Please retry.' });
        return;
      }

      res.json({
        trackingCode: issuedCode,
        generatedBy: 'server',
        verifiedUnique: true,
        issuedAtIso: new Date(nowMs).toISOString(),
      });
    } catch (err) {
      console.error('Tracking code generation error:', err);
      res.status(500).json({ error: 'Failed to generate unique tracking code.' });
    }
  });

  const computeRemainingAiBudget = (reqStartMs: number) =>
    Math.max(8_000, Math.min(23_000, 24_500 - (Date.now() - reqStartMs)));

  app.post('/api/ai/analyze', async (req: Request, res: Response) => {
    const reqStart = Date.now();
    try {
      const verifyAiToken = options?.aiDeps?.verifyToken ?? verifyFirebaseIdToken;
      const verifyAiBusiness = options?.aiDeps?.verifyBusinessAccess ?? verifyBusinessMemberPermission;
      const generateAiContent = options?.aiDeps?.generateContent ?? runGeminiGenerateContent;
      const fetchBizContext = options?.aiDeps?.fetchBusinessContext ?? fetchAuthorizedBusinessAiContext;

      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({ errorCode: 'AUTH_REQUIRED', error: 'Authentication required to access NEXORA AI.' });
        return;
      }

      const token = authHeader.slice(7).trim();
      const verifiedAccount = await verifyAiToken(token);
      if (!verifiedAccount) {
        res.status(401).json({ errorCode: 'AUTH_INVALID', error: 'Invalid or expired authentication token.' });
        return;
      }
      if (verifiedAccount.disabled) {
        res.status(403).json({ errorCode: 'ACCOUNT_DISABLED', error: 'Account has been disabled.' });
        return;
      }
      if (!verifiedAccount.emailVerified) {
        res.status(403).json({
          errorCode: 'EMAIL_NOT_VERIFIED',
          error: 'Please verify your email address before running NEXORA AI reports.',
        });
        return;
      }

      const parsedBody = analyzeRequestSchema.safeParse(req.body);
      if (!parsedBody.success) {
        res.status(400).json({ errorCode: 'AI_INVALID_REQUEST', error: 'Invalid request payload for AI analysis.' });
        return;
      }

      const body = parsedBody.data as unknown as AnalyzeRequestBody;
      const reportType = body.reportType || 'daily_brief';
      const rawAnalyzeLang = (body.language || '').trim().toLowerCase().split(/[-_]/)[0];
      const langCode = rawAnalyzeLang && LANGUAGE_NAMES[rawAnalyzeLang] ? rawAnalyzeLang : 'en';
      const targetLanguage = LANGUAGE_NAMES[langCode];
      const userPrompt = (body.prompt || '').trim().slice(0, 500);
      let businessContext = body.businessContext as unknown as Record<string, unknown>;

      if (!businessContext || !businessContext.businessName) {
        res.status(400).json({ errorCode: 'AI_INVALID_REQUEST', error: 'Missing authorized business context.' });
        return;
      }

      const requestedBusinessId = String(body.businessId || businessContext.businessId || '').trim();
      if (requestedBusinessId) {
        const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || '(default)');
        const projectEnc = encodeURIComponent(firebaseConfig.projectId);
        const firestoreBase = `https://firestore.googleapis.com/v1/projects/${projectEnc}/databases/${dbId}`;
        const accessCheck = await verifyAiBusiness(
          firestoreBase,
          token,
          verifiedAccount.uid,
          requestedBusinessId,
          'ai',
        );
        if (accessCheck.ok === false) {
          res.status(accessCheck.status).json({
            errorCode: accessCheck.status === 503 ? 'FIREBASE_ERROR' : 'BUSINESS_ACCESS_DENIED',
            error: accessCheck.error,
          });
          return;
        }
        const prefetchedBizDoc =
          'rawBizFields' in accessCheck && accessCheck.rawBizFields
            ? { ...decodeFirestoreFields(accessCheck.rawBizFields), id: requestedBusinessId }
            : null;
        if (!options?.aiDeps?.verifyBusinessAccess || options?.aiDeps?.fetchBusinessContext) {
          try {
            businessContext = await fetchBizContext({
              firestoreBase,
              token,
              uid: verifiedAccount.uid,
              ownerId: accessCheck.ownerId,
              businessId: requestedBusinessId,
              clientContext: businessContext,
              ...(userPrompt ? { userMessage: userPrompt } : {}),
              prefetchedBizDoc,
            });
          } catch {
            // Fall back cleanly to client snapshot if Firestore enrichment times out
          }
        }
      }

      if (!options?.aiDeps?.generateContent && getResolvedGeminiApiKeys().length === 0) {
        res.status(503).json({
          aiConfigured: false,
          errorCode: 'AI_NOT_CONFIGURED',
          error: 'AI analysis requires a configured Gemini API key.',
        });
        return;
      }

      const systemInstruction = [
        'You are NEXORA AI, the international multilingual enterprise intelligence advisor inside NEXORA MAX.',
        `LANGUAGE REQUIREMENT: Understand user questions in any supported language and write your ENTIRE response in natural, executive ${targetLanguage} using accurate regional accounting and business terminology.`,
        'STRICT GROUNDING RULE: You must ONLY cite numbers, product names, categories, farms, shipments, and metrics explicitly present in the provided JSON businessContext.',
        'NEVER fabricate, invent, or guess financial numbers, dates, or transactions that are not in the data.',
        'EARLY-STAGE / ZERO-SALES RULE: Even if salesCount is 0, revenue is 0, or expenses/products are 0, NEVER say that analysis is unavailable or refuse. Acknowledge clearly that the business is at an early/starting stage (e.g. in Kiswahili: "Biashara yako iko mwanzoni, hivi ndivyo vya kufanya...") and give practical, step-by-step actions tailored to their industry, country, and currency.',
        'For predictive reports (sales predictions or stock predictions), explicitly show the formula/reasoning derived from the recorded window (e.g., current stock vs units sold in the period) and state clearly when historical volume is too small for statistical forecasting.',
        'Format your response cleanly with concise markdown headings and bullet points.',
      ].join(' ');

      const taskInstructions: Record<string, string> = {
        daily_brief:
          'Act as AI Business Advisor: deliver an Executive Business Brief covering total revenue, other income, cost of goods sold, operating expenses, net profit, receivables, agriculture/logistics/marketplace activity, and top 3 priorities.',
        financial_analysis:
          'Perform a comprehensive Financial Analysis covering gross margin, operating expense ratio, cash collection efficiency, debt exposure, and profitability recommendations.',
        sales_predictions:
          'Generate Sales Predictions & Demand Trends based strictly on recorded sales velocity, top-performing SKUs, average order value, and period duration—without inventing figures.',
        stock_predictions:
          'Generate Stock Predictions & Reorder Priorities by comparing current stock levels against units sold and minimum stock thresholds, quantifying stock cost vs retail value.',
        expense_audit:
          'Audit expenseIntelligence and operating expense categories separately from inventory_purchase (stock purchases) and sales COGS so costs are never double-counted. Identify the major operating expense categories, daily/weekly/monthly totals, and concrete savings actions strictly from saved data.',
        custom_query: `Answer or translate insights for the user's question directly in ${targetLanguage} using the authorized metrics: "${userPrompt}"`,
      };

      const selectedTask = taskInstructions[reportType] || taskInstructions.daily_brief;

      const fullPrompt = [
        `Target Output Language: ${targetLanguage} (${langCode})`,
        `Task: ${selectedTask}`,
        userPrompt && reportType !== 'custom_query' ? `Additional user focus: ${userPrompt}` : '',
        '',
        'Authorized Business Data Snapshot (Real Firestore Aggregations):',
        JSON.stringify(businessContext, null, 2),
      ]
        .filter(Boolean)
        .join('\n');

      const buildAnalyzeFallback = () => {
        const ctx = businessContext as unknown as Record<string, unknown>;
        const fin = (ctx.financials || {}) as Record<string, unknown>;
        const biz = (ctx.business || {}) as Record<string, unknown>;
        const rev = Number(fin.revenue || 0);
        const exp = Number(fin.expensesTotal || 0);
        const profit = Number(fin.netProfit || 0);
        const cur = String(biz.currency || '');
        const bizName = String(biz.name || 'NEXORA MAX');
        if (langCode === 'sw') {
          return rev === 0
            ? `Muhtasari wa ${bizName} (${reportType}):\n• Mapato ya mauzo: 0 ${cur}\n• Matumizi yaliyorekodiwa: ${exp.toLocaleString()} ${cur}\n• Hatua inayofuata: Biashara yako iko mwanzoni — anza kurekodi mauzo ya kila siku na viwango vya stoo ili kupata uchambuzi wa kina zaidi. Hakuna takwimu zilizobuniwa.`
            : `Muhtasari wa ${bizName} (${reportType}):\n• Mapato ya mauzo (Halisi): ${rev.toLocaleString()} ${cur}\n• Matumizi (Halisi): ${exp.toLocaleString()} ${cur}\n• Faida halisi (Halisi): ${profit.toLocaleString()} ${cur}\n• Pendekezo: Kagua bidhaa zenye stoo ndogo na uwiano wa matumizi kabla ya kufanya mabadiliko yoyote ya kifedha.`;
        }
        return rev === 0
          ? `${bizName} Summary (${reportType}):\n• Recorded sales revenue: 0 ${cur}\n• Recorded expenses: ${exp.toLocaleString()} ${cur}\n• Next step: Start logging daily sales and inventory quantities to unlock deeper trend analysis. No figures were invented.`
          : `${bizName} Summary (${reportType}):\n• Sales revenue (Actual): ${rev.toLocaleString()} ${cur}\n• Expenses (Actual): ${exp.toLocaleString()} ${cur}\n• Net profit (Actual): ${profit.toLocaleString()} ${cur}\n• Recommendation: Review low-stock products and expense ratios before approving any financial or stock changes.`;
      };

      const response = await generateAiContent(
        {
          model: 'gemini-4-hydrogen',
          contents: fullPrompt,
          config: {
            systemInstruction,
            thinkingConfig: {
              thinkingLevel: ThinkingLevel.LOW,
            },
          },
        },
        { totalBudgetMs: computeRemainingAiBudget(reqStart) },
      );

      const summaryText = (response.text || '').trim();
      if (!summaryText) {
        res.status(502).json({
          errorCode: 'AI_UNAVAILABLE',
          error: 'AI service returned an empty analysis response. Please try again.',
        });
        return;
      }

      const resolvedModel = (response as { modelVersion?: string }).modelVersion || 'gemini-4-hydrogen';
      res.json({
        summary: summaryText,
        model: resolvedModel,
        language: langCode,
        generatedAt: new Date().toISOString(),
      });
    } catch (error) {
      const formatted = formatGeminiErrorResponse(
        error,
        'Unexpected server error while generating AI analysis.',
      );
      res.status(formatted.statusCode).json({
        errorCode: formatted.errorCode,
        error: formatted.message,
        ...(formatted.errorStatus ? { errorStatus: formatted.errorStatus } : {}),
        ...(formatted.errorReason ? { errorReason: formatted.errorReason } : {}),
      });
    }
  });

  app.post('/api/ai/daily-summary', async (req: Request, res: Response) => {
    const reqStart = Date.now();
    try {
      const verifyAiToken = options?.aiDeps?.verifyToken ?? verifyFirebaseIdToken;
      const verifyAiBusiness = options?.aiDeps?.verifyBusinessAccess ?? verifyBusinessMemberPermission;
      const fetchBizContext = options?.aiDeps?.fetchBusinessContext ?? fetchAuthorizedBusinessAiContext;

      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Authentication required to generate the Daily AI Summary.' });
        return;
      }

      const token = authHeader.slice(7).trim();
      const verifiedAccount = await verifyAiToken(token);
      if (!verifiedAccount) {
        res.status(401).json({ error: 'Invalid or expired authentication token.' });
        return;
      }
      if (verifiedAccount.disabled) {
        res.status(403).json({ error: 'Account has been disabled.' });
        return;
      }
      if (!verifiedAccount.emailVerified) {
        res.status(403).json({ error: 'Please verify your email address before generating AI summaries.' });
        return;
      }

      const parsedBody = dailySummaryRequestSchema.safeParse(req.body);
      if (!parsedBody.success) {
        res.status(400).json({ error: 'Invalid request payload for daily business summary.' });
        return;
      }

      const body = parsedBody.data as unknown as DailySummaryRequestBody;
      const rawSummaryLang = (body.language || '').trim().toLowerCase().split(/[-_]/)[0];
      const langCode = rawSummaryLang && LANGUAGE_NAMES[rawSummaryLang] ? rawSummaryLang : 'en';
      const targetLanguage = LANGUAGE_NAMES[langCode];
      const todayDate = (body.todayDate || new Date().toISOString().slice(0, 10)).slice(0, 20);
      const focusArea =
        body.focusArea === 'cashflow' || body.focusArea === 'inventory' || body.focusArea === 'operations'
          ? body.focusArea
          : 'all';
      let businessContext = body.businessContext;

      if (!businessContext || !businessContext.businessName) {
        res.status(400).json({ error: 'Missing authorized business context.' });
        return;
      }

      const requestedBusinessId = String(body.businessId || businessContext.businessId || '').trim();
      if (requestedBusinessId) {
        const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || '(default)');
        const projectEnc = encodeURIComponent(firebaseConfig.projectId);
        const firestoreBase = `https://firestore.googleapis.com/v1/projects/${projectEnc}/databases/${dbId}`;
        const accessCheck = await verifyAiBusiness(
          firestoreBase,
          token,
          verifiedAccount.uid,
          requestedBusinessId,
          'ai',
        );
        if (accessCheck.ok === false) {
          res.status(accessCheck.status).json({
            errorCode: accessCheck.status === 503 ? 'FIREBASE_ERROR' : 'BUSINESS_ACCESS_DENIED',
            error: accessCheck.error,
          });
          return;
        }
        const prefetchedBizDoc =
          'rawBizFields' in accessCheck && accessCheck.rawBizFields
            ? { ...decodeFirestoreFields(accessCheck.rawBizFields), id: requestedBusinessId }
            : null;
        if (!options?.aiDeps?.verifyBusinessAccess || options?.aiDeps?.fetchBusinessContext) {
          try {
            const enriched = await fetchBizContext({
              firestoreBase,
              token,
              uid: verifiedAccount.uid,
              ownerId: accessCheck.ownerId,
              businessId: requestedBusinessId,
              clientContext: businessContext as unknown as Record<string, unknown>,
              prefetchedBizDoc,
            });
            businessContext = enriched as unknown as BusinessAiSnapshot;
          } catch {
            // Fall back cleanly to client snapshot
          }
        }
      }

      const fallbackBrief = buildGroundedDailySummaryBrief(
        businessContext,
        langCode,
        todayDate,
        focusArea,
      );

      if (getResolvedGeminiApiKeys().length === 0) {
        res.json(fallbackBrief);
        return;
      }

      const focusGuidance: Record<'all' | 'cashflow' | 'inventory' | 'operations', string> = {
        all: 'Provide a balanced daily executive brief spanning revenue & net profit trajectory, cash collection/debts, stock health, expenses, and active operations (agriculture/logistics/marketplace if non-zero).',
        cashflow: 'Emphasize revenue vs cash collected, outstanding customer debts, unpaid invoices, net profit margin, and cost control.',
        inventory: 'Emphasize best-selling SKUs, low-stock and out-of-stock products, stock cost vs retail potential, and immediate reorder priorities.',
        operations: 'Emphasize daily execution across sales cadence, expense efficiency, inventory readiness, shipments/fleet, farms/crops, and marketplace orders.',
      };

      const systemInstruction = [
        'You are the NEXORA MAX Daily Business Briefing Analyst.',
        `LANGUAGE REQUIREMENT: Write every human-readable text field (headline, executiveOverview, trend title/metricSummary/insight, suggestion action/expectedImpact, watchouts) in natural, concise executive ${targetLanguage}. Keep enum identifiers (direction, priority, area) in exact lowercase English enum strings.`,
        'STRICT GROUNDING RULE: Cite ONLY numbers, currency codes, product names, SKUs, categories, dates, farms, and shipments present in the provided JSON businessContext. Never invent, extrapolate ungrounded percentages, or fabricate transactions.',
        'ZERO-SALES / EMPTY DATA RULE: Even when salesCount is 0, revenue is 0, expenses are 0, or productCount is 0, ALWAYS generate a warm, encouraging, actionable startup summary in the target language rather than saying unavailable or declining.',
        `For example, when writing in Kiswahili for a business with 0 sales, use helpful guidance such as "Biashara yako iko mwanzoni, hivi ndivyo vya kufanya..." tailored to ${businessContext.industry} in ${businessContext.country}. Populate all financialTrends and operationalSuggestions cleanly using real 0 baselines and concrete first-step actions.`,
      ].join(' ');

      const prompt = [
        `Target Language: ${targetLanguage} (${langCode})`,
        `Business Local Date: ${todayDate}`,
        `Focus Area: ${focusArea} — ${focusGuidance[focusArea]}`,
        '',
        'Generate today’s structured daily briefing with:',
        '- 1 crisp headline and 2-3 sentence executiveOverview (helpful starter action plan if 0 sales recorded yet)',
        '- 3 to 4 financialTrends grounded directly in totals, recentTrend, and expenseByCategory (use 0 baselines when no activity yet)',
        '- 3 to 4 operationalSuggestions prioritized by urgency and linked to real operational areas',
        '- 1 to 3 concise watchouts highlighting risks, overdue receivables, stockouts, or early-stage setup next steps',
        '',
        'Authorized Business Data Snapshot:',
        JSON.stringify(businessContext, null, 2),
      ].join('\n');

      try {
        const response = await runGeminiGenerateContent(
          {
            model: 'gemini-4-hydrogen',
            contents: prompt,
            config: {
              systemInstruction,
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                headline: {
                  type: Type.STRING,
                  description: 'Concise 1-line executive headline for today (max 110 characters).',
                },
                executiveOverview: {
                  type: Type.STRING,
                  description: '2-3 sentence grounded summary of financial position and day-to-day operational health (or helpful starting plan when 0 sales).',
                },
                financialTrends: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      title: { type: Type.STRING, description: 'Short trend name (e.g., Revenue & Margin, Starting Baseline, Stock Readiness).' },
                      metricSummary: { type: Type.STRING, description: 'Compact grounded numbers with currency/units (e.g., TZS 0 · 0 sales).' },
                      direction: {
                        type: Type.STRING,
                        enum: ['up', 'down', 'stable', 'attention'],
                        description: 'Trend state: up, down, stable, or attention.',
                      },
                      insight: { type: Type.STRING, description: '1-2 sentence explanation based strictly on the recorded figures or early-stage status.' },
                    },
                    required: ['title', 'metricSummary', 'direction', 'insight'],
                  },
                },
                operationalSuggestions: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      priority: {
                        type: Type.STRING,
                        enum: ['high', 'medium', 'low'],
                        description: 'Urgency level: high, medium, or low.',
                      },
                      area: {
                        type: Type.STRING,
                        enum: ['inventory', 'sales', 'cashflow', 'expenses', 'logistics', 'agriculture'],
                        description: 'Operational domain.',
                      },
                      action: { type: Type.STRING, description: 'Specific, actionable recommendation for today.' },
                      expectedImpact: { type: Type.STRING, description: 'Short practical business outcome.' },
                    },
                    required: ['priority', 'area', 'action', 'expectedImpact'],
                  },
                },
                watchouts: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: '1 to 3 short risk flags or starting steps to watch today.',
                },
              },
              required: ['headline', 'executiveOverview', 'financialTrends', 'operationalSuggestions', 'watchouts'],
            },
          },
        },
        { totalBudgetMs: computeRemainingAiBudget(reqStart) },
      );

        const rawText = (response.text || '').trim();
        const parsed = parseGeminiJsonPayload<{
          headline?: string;
          executiveOverview?: string;
          financialTrends?: Array<{
            title?: string;
            metricSummary?: string;
            direction?: string;
            insight?: string;
          }>;
          operationalSuggestions?: Array<{
            priority?: string;
            area?: string;
            action?: string;
            expectedImpact?: string;
          }>;
          watchouts?: string[];
        }>(rawText);

        const validDirections = new Set(['up', 'down', 'stable', 'attention']);
        const validPriorities = new Set(['high', 'medium', 'low']);
        const validAreas = new Set(['inventory', 'sales', 'cashflow', 'expenses', 'logistics', 'agriculture']);

        res.json({
          headline: String(parsed.headline || fallbackBrief.headline).slice(0, 160),
          executiveOverview: String(parsed.executiveOverview || fallbackBrief.executiveOverview).slice(0, 1000),
          financialTrends:
            Array.isArray(parsed.financialTrends) && parsed.financialTrends.length > 0
              ? parsed.financialTrends.slice(0, 5).map((item) => ({
                  title: String(item.title || 'Financial Metric').slice(0, 100),
                  metricSummary: String(item.metricSummary || '').slice(0, 120),
                  direction: validDirections.has(String(item.direction)) ? item.direction : 'stable',
                  insight: String(item.insight || '').slice(0, 320),
                }))
              : fallbackBrief.financialTrends,
          operationalSuggestions:
            Array.isArray(parsed.operationalSuggestions) && parsed.operationalSuggestions.length > 0
              ? parsed.operationalSuggestions.slice(0, 5).map((item) => ({
                  priority: validPriorities.has(String(item.priority)) ? item.priority : 'medium',
                  area: validAreas.has(String(item.area)) ? item.area : 'sales',
                  action: String(item.action || '').slice(0, 260),
                  expectedImpact: String(item.expectedImpact || '').slice(0, 180),
                }))
              : fallbackBrief.operationalSuggestions,
          watchouts:
            Array.isArray(parsed.watchouts) && parsed.watchouts.length > 0
              ? parsed.watchouts.slice(0, 4).map((w) => String(w).slice(0, 220)).filter(Boolean)
              : fallbackBrief.watchouts,
          model: (response as { modelVersion?: string }).modelVersion || 'gemini-4-hydrogen',
          language: langCode,
          todayDate,
          focusArea,
          generatedAt: new Date().toISOString(),
        });
      } catch (aiErr) {
        const formatted = formatGeminiErrorResponse(aiErr, 'Fallback activated');
        console.warn(
          `[NEXORA Daily Summary] Using grounded fallback (${formatted.statusCode}/${formatted.errorCode}): ${formatted.message}`,
        );
        res.json(fallbackBrief);
      }
    } catch (error: unknown) {
      console.error('Daily AI Summary Error:', error);
      res.status(500).json({ error: 'Unable to prepare business briefing right now.' });
    }
  });

  app.post('/api/ai/community', async (req: Request, res: Response) => {
    const reqStart = Date.now();
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Authentication required to access Community AI.' });
        return;
      }

      const token = authHeader.slice(7).trim();
      const verifiedAccount = await verifyFirebaseIdToken(token);
      if (!verifiedAccount) {
        res.status(401).json({ error: 'Invalid or expired authentication token.' });
        return;
      }
      if (verifiedAccount.disabled) {
        res.status(403).json({ error: 'Account has been disabled.' });
        return;
      }
      if (!verifiedAccount.emailVerified) {
        res.status(403).json({ error: 'Please verify your email address before using Community AI.' });
        return;
      }

      const parsedBody = communityAiRequestSchema.safeParse(req.body);
      if (!parsedBody.success) {
        res.status(400).json({ error: 'Invalid request payload for Community AI.' });
        return;
      }

      const body = parsedBody.data as CommunityAiRequestBody;
      const action = body.action || 'ask';
      const langCode = body.language && LANGUAGE_NAMES[body.language] ? body.language : 'en';
      const targetLanguage = LANGUAGE_NAMES[langCode];
      const category = (body.category || 'Entrepreneurship').slice(0, 80);
      const country = (body.country || 'Global').slice(0, 80);
      const userPrompt = (body.prompt || '').trim().slice(0, 800);
      const contextText = (body.contextText || '').trim().slice(0, 6000);

      if (getResolvedGeminiApiKeys().length === 0) {
        res.status(503).json({
          aiConfigured: false,
          errorCode: 'AI_NOT_CONFIGURED',
          error: 'Community AI requires a configured Gemini API key.',
        });
        return;
      }

      const isDraftAction = action === 'draft_post' || action === 'partnership_pitch';

      const systemInstruction = [
        'You are the NEXORA MAX Community AI Business Assistant serving African and international entrepreneurs, traders, farmers, and logistics operators.',
        `LANGUAGE REQUIREMENT: Write your ENTIRE response in natural, clear ${targetLanguage}.`,
        'Focus on practical B2B trade, retail & shops, wholesale & distribution, agriculture, transport, logistics, technology, finance, mobile-money cash flow, and entrepreneurship growth strategies.',
        'Give structured, actionable bullet points tailored to real market conditions. When summarizing discussions, reference only topics present in the provided community context and avoid inventing fake statistics.',
      ].join(' ');

      if (isDraftAction) {
        const draftInstruction =
          action === 'partnership_pitch'
            ? `Draft a clear B2B partnership proposal post for the ${category} sector in ${country}. User notes: "${userPrompt || 'Seeking verified regional distribution and supply partners.'}"`
            : `Draft an engaging business discussion or Q&A post for the ${category} sector in ${country}. User notes: "${userPrompt || 'Share practical operational insights or questions.'}"`;

        const response = await runGeminiGenerateContent(
          {
            model: 'gemini-4-hydrogen',
            contents: `${draftInstruction}\nTarget language: ${targetLanguage}`,
            config: {
              systemInstruction,
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING, description: 'Concise post headline under 140 characters.' },
                  content: { type: Type.STRING, description: 'Well-structured post body under 1500 characters.' },
                },
                required: ['title', 'content'],
              },
            },
          },
          { totalBudgetMs: computeRemainingAiBudget(reqStart) },
        );

        const raw = (response.text || '').trim();
        let parsed: { title?: string; content?: string } = {};
        try {
          parsed = parseGeminiJsonPayload<{ title?: string; content?: string }>(raw);
        } catch {
          parsed = { title: '', content: raw };
        }

        res.json({
          reply: parsed.content || raw,
          suggestedTitle: (parsed.title || '').slice(0, 180),
          suggestedContent: (parsed.content || raw).slice(0, 4000),
          model: (response as { modelVersion?: string }).modelVersion || 'gemini-4-hydrogen',
          language: langCode,
          generatedAt: new Date().toISOString(),
        });
        return;
      }

      const taskPrompts: Record<string, string> = {
        ask: `Answer this entrepreneur's business question clearly in ${targetLanguage} (${category}, ${country}): "${userPrompt || 'How can I expand my retail and wholesale distribution network reliably?'}"\n\nRecent community context:\n${contextText || 'None'}`,
        growth_strategy: `Suggest concrete, step-by-step business growth strategies in ${targetLanguage} for an entrepreneur in the ${category} sector in ${country}. Cover customer acquisition, supplier terms, pricing/margins, and regional partnerships.\nUser context: "${userPrompt || 'Scaling a growing SME sustainably'}"`,
        solve_challenge: `Help diagnose and solve this business challenge in ${targetLanguage} for the ${category} sector in ${country}. Provide immediate tactical steps, risk mitigation, and operational fixes.\nChallenge: "${userPrompt || 'Managing working capital, stockouts, and supplier delays'}"`,
        business_ideas: `Generate 5 practical, profitable business ideas or product/service expansions in ${targetLanguage} suited for ${country} in the ${category} sector, including target customers, startup steps, and revenue model.\nFocus notes: "${userPrompt || 'High-demand everyday trade and B2B opportunities'}"`,
        summarize_feed: `Summarize the key themes, opportunities, and unanswered questions from these NEXORA MAX Community discussions in ${targetLanguage}:\n\n${contextText || 'No recent posts provided.'}`,
        qa_advice: `Provide structured expert advice on this business question in ${category} (${country}): "${userPrompt}"\n\nRelated community context:\n${contextText || 'None'}`,
      };

      const response = await runGeminiGenerateContent(
        {
          model: 'gemini-4-hydrogen',
          contents: taskPrompts[action] || taskPrompts.ask,
          config: {
            systemInstruction,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        },
        { totalBudgetMs: computeRemainingAiBudget(reqStart) },
      );

      const replyText = (response.text || '').trim();
      if (!replyText) {
        res.status(502).json({ error: 'Community AI returned an empty response.' });
        return;
      }

      res.json({
        reply: replyText,
        model: (response as { modelVersion?: string }).modelVersion || 'gemini-4-hydrogen',
        language: langCode,
        generatedAt: new Date().toISOString(),
      });
    } catch (error) {
      console.error('Community AI Error:', error);
      const formatted = formatGeminiErrorResponse(
        error,
        'Unexpected server error in Community AI.',
      );
      res.status(formatted.statusCode).json({
        errorCode: formatted.errorCode,
        error: formatted.message,
      });
    }
  });

  app.get('/api/admin/session', async (req: Request, res: Response) => {
    const check = await verifyAdminAccount(req.headers.authorization);
    if (!check.ok) {
      res.status(check.status).json({ authorized: false, error: check.error });
      return;
    }
    res.json({
      authorized: true,
      uid: check.account.uid,
      email: check.account.email,
      lastLoginAt: check.account.lastLoginAt || null,
      checkedAt: new Date().toISOString(),
    });
  });

  app.post('/api/marketplace/validate-upload', async (req: Request, res: Response) => {
    const authHeader = String(req.headers.authorization || '');
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      res.status(401).json({ valid: false, error: 'Authentication required to validate uploads.' });
      return;
    }

    const account = await verifyFirebaseIdToken(token);
    if (!account || account.disabled) {
      res.status(401).json({ valid: false, error: 'Invalid or expired authentication session.' });
      return;
    }
    if (!account.emailVerified) {
      res.status(403).json({ valid: false, error: 'Please verify your email address before uploading media.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const kind = body.kind === 'video' ? 'video' : body.kind === 'image' ? 'image' : null;
    if (!kind) {
      res.status(400).json({ valid: false, error: 'Upload kind must be "image" or "video".' });
      return;
    }

    const scopeRaw = body.scope;
    const scope: 'listing' | 'post' | 'status' =
      scopeRaw === 'post' || scopeRaw === 'status' ? scopeRaw : 'listing';

    const result = validateMarketplaceUploadRequest({
      kind,
      fileName: typeof body.fileName === 'string' ? body.fileName : '',
      mimeType: typeof body.mimeType === 'string' ? body.mimeType : '',
      sizeBytes: Number(body.sizeBytes),
      scope,
    });

    if (!result.valid) {
      res.status(400).json(result);
      return;
    }

    res.json({
      ...result,
      uid: account.uid,
      recommendedFolder: scope === 'listing' ? `social_media/${account.uid}/products` : `social_media/${account.uid}/${scope}s`,
    });
  });

  app.post('/api/admin/users/:uid/status', async (req: Request, res: Response) => {
    const check = await verifyAdminAccount(req.headers.authorization);
    if (!check.ok) {
      res.status(check.status).json({ error: check.error });
      return;
    }

    const targetUid = typeof req.params.uid === 'string' ? req.params.uid.trim() : '';
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) {
      res.status(400).json({ error: 'Invalid target user ID.' });
      return;
    }

    const parsedStatus = adminUserStatusSchema.safeParse(req.body);
    if (!parsedStatus.success) {
      res.status(400).json({ error: 'accountStatus must be "active" or "suspended".' });
      return;
    }
    const body = parsedStatus.data;

    if (targetUid === check.account.uid) {
      res.status(400).json({ error: 'Administrators cannot suspend or modify their own active status.' });
      return;
    }

    try {
      const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || '(default)');
      const baseDocPath = `projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId || '(default)'}/documents`;

      const privateRes = await fetch(
        `https://firestore.googleapis.com/v1/${baseDocPath}/users/${encodeURIComponent(targetUid)}/private/info`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${check.token}` },
        },
      );
      if (privateRes.ok) {
        const privateJson = (await privateRes.json()) as {
          fields?: { email?: { stringValue?: string } };
        };
        const targetEmail = (privateJson.fields?.email?.stringValue || '').trim().toLowerCase();
        if (targetEmail === OWNER_ADMIN_EMAIL && body.accountStatus === 'suspended') {
          res.status(400).json({ error: 'The authorized owner account cannot be suspended.' });
          return;
        }
      }

      const commitUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        firebaseConfig.projectId,
      )}/databases/${dbId}/documents:commit`;

      const commitRes = await fetch(commitUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${check.token}`,
        },
        body: JSON.stringify({
          writes: [
            {
              update: {
                name: `${baseDocPath}/users/${targetUid}`,
                fields: {
                  accountStatus: { stringValue: body.accountStatus },
                },
              },
              updateMask: { fieldPaths: ['accountStatus'] },
              updateTransforms: [
                {
                  fieldPath: 'updatedAt',
                  setToServerValue: 'REQUEST_TIME',
                },
              ],
            },
          ],
        }),
      });

      if (!commitRes.ok) {
        res.status(commitRes.status === 403 ? 403 : 502).json({
          error: 'Failed to update user account status.',
        });
        return;
      }

      res.json({
        uid: targetUid,
        accountStatus: body.accountStatus,
        updatedAt: new Date().toISOString(),
      });
    } catch (error) {
      console.error('Admin user status update error:', error);
      res.status(500).json({ error: 'Unexpected server error updating user status.' });
    }
  });

  async function generateGroundedDailyInsights(
    metrics: ComputedDailyReportMetrics,
    langCode: string,
    totalBudgetMs = 23_000,
  ): Promise<{
    aiInsights: {
      headline: string;
      dailyInsight: string;
      salesAnalysis: string;
      expenseAnalysis: string;
      stockRecommendations: string[];
      suggestions: string[];
    };
    model: string;
  }> {
    const targetLanguage = LANGUAGE_NAMES[langCode] || 'English';
    if (getResolvedGeminiApiKeys().length === 0) {
      return {
        aiInsights: buildFallbackDailyAiInsights(metrics, langCode),
        model: 'deterministic-ledger-engine',
      };
    }

    try {
      const systemInstruction = [
        'You are the NEXORA MAX AI Business Assistant generating a Daily Business Report.',
        `LANGUAGE REQUIREMENT: Write every field in clear, natural ${targetLanguage}.`,
        'CRITICAL GROUNDING RULE: ONLY cite numbers, currency amounts, SKU names, customer names, due dates, and percentages present in the provided JSON businessMetrics.',
        'NEVER invent, fabricate, or guess any transaction, customer, debt, inventory item, or stock forecast figure not explicitly present in the input.',
        'If a stock item has dataSufficiency === "insufficient_history", explicitly state that historical sales data is insufficient rather than inventing days remaining or restock quantities.',
        'When verified data exists, incorporate: (1) today vs previousDaySummary performance changes, (2) urgent follow-up for debtSummary overdue or due-today customers, (3) restock quantities from stockForecasts and slowMovingProducts review, and (4) rising expenses when expenseChangePct is elevated.',
        'If totalDailySales and totalDailyExpenses are 0, NEVER say unavailable; warmly explain that the business is at an early stage (e.g. "Biashara yako iko mwanzoni, hivi ndivyo vya kufanya..." in Swahili) and offer practical steps to record starter stock, first sales, and expenses.',
        'Keep every recommendation practical, specific to the recorded data, and easy to act on today.',
      ].join(' ');

      const compactMetrics = {
        ...metrics,
        productsSold: Array.isArray(metrics.productsSold) ? metrics.productsSold.slice(0, 10) : [],
        lowStockProducts: Array.isArray(metrics.lowStockProducts) ? metrics.lowStockProducts.slice(0, 10) : [],
        stockForecasts: Array.isArray(metrics.stockForecasts) ? metrics.stockForecasts.slice(0, 10) : [],
        slowMovingProducts: Array.isArray(metrics.slowMovingProducts) ? metrics.slowMovingProducts.slice(0, 8) : [],
        importantChanges: Array.isArray(metrics.importantChanges) ? metrics.importantChanges.slice(0, 6) : [],
        expenseCategoriesToday: Array.isArray(metrics.expenseCategoriesToday)
          ? metrics.expenseCategoriesToday.slice(0, 8)
          : [],
      };

      const response = await runGeminiGenerateContent(
        {
          model: 'gemini-4-hydrogen',
          contents: `Daily business metrics JSON for ${metrics.businessName} on ${metrics.reportDate}:\n${JSON.stringify(compactMetrics)}\nRespond in ${targetLanguage}.`,
          config: {
            systemInstruction,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                headline: { type: Type.STRING },
                dailyInsight: { type: Type.STRING },
                salesAnalysis: { type: Type.STRING },
                expenseAnalysis: { type: Type.STRING },
                stockRecommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
                suggestions: { type: Type.ARRAY, items: { type: Type.STRING } },
              },
              required: [
                'headline',
                'dailyInsight',
                'salesAnalysis',
                'expenseAnalysis',
                'stockRecommendations',
                'suggestions',
              ],
            },
          },
        },
        { timeoutMs: 12_000, totalBudgetMs: Math.max(4_000, totalBudgetMs) },
      );

      const rawText = (response.text || '').trim();
      const parsed = parseGeminiJsonPayload<{
        headline?: string;
        dailyInsight?: string;
        salesAnalysis?: string;
        expenseAnalysis?: string;
        stockRecommendations?: string[];
        suggestions?: string[];
      }>(rawText);

      const fallback = buildFallbackDailyAiInsights(metrics, langCode);
      const usedModel = (response as { modelVersion?: string }).modelVersion || 'gemini-4-hydrogen';
      return {
        aiInsights: {
          headline: String(parsed.headline || fallback.headline).slice(0, 200),
          dailyInsight: String(parsed.dailyInsight || fallback.dailyInsight).slice(0, 1500),
          salesAnalysis: String(parsed.salesAnalysis || fallback.salesAnalysis).slice(0, 1500),
          expenseAnalysis: String(parsed.expenseAnalysis || fallback.expenseAnalysis).slice(0, 1500),
          stockRecommendations: Array.isArray(parsed.stockRecommendations) && parsed.stockRecommendations.length > 0
            ? parsed.stockRecommendations.slice(0, 10).map((s) => String(s).slice(0, 300))
            : fallback.stockRecommendations,
          suggestions: Array.isArray(parsed.suggestions) && parsed.suggestions.length > 0
            ? parsed.suggestions.slice(0, 10).map((s) => String(s).slice(0, 300))
            : fallback.suggestions,
        },
        model: usedModel,
      };
    } catch (err) {
      const formatted = formatGeminiErrorResponse(err, 'Fallback activated');
      console.info(
        `[NEXORA Daily Insights] Using deterministic ledger engine (${formatted.statusCode}/${formatted.errorCode}): ${formatted.message}`,
      );
      return {
        aiInsights: buildFallbackDailyAiInsights(metrics, langCode),
        model: 'deterministic-ledger-engine',
      };
    }
  }

  async function mintGoogleServiceAccessToken(serviceAccountJson: string): Promise<string | null> {
    try {
      const sa = JSON.parse(serviceAccountJson) as {
        client_email?: string;
        private_key?: string;
        token_uri?: string;
      };
      if (!sa.client_email || !sa.private_key) return null;

      const nowSec = Math.floor(Date.now() / 1000);
      const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
      const payload = Buffer.from(
        JSON.stringify({
          iss: sa.client_email,
          sub: sa.client_email,
          aud: sa.token_uri || 'https://oauth2.googleapis.com/token',
          scope:
            'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging',
          iat: nowSec,
          exp: nowSec + 3600,
        }),
      ).toString('base64url');

      const signer = crypto.createSign('RSA-SHA256');
      signer.update(`${header}.${payload}`);
      const signature = signer.sign(sa.private_key, 'base64url');
      const assertion = `${header}.${payload}.${signature}`;

      const tokenRes = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion,
        }),
      });
      if (!tokenRes.ok) return null;
      const json = (await tokenRes.json()) as { access_token?: string };
      return json.access_token || null;
    } catch {
      return null;
    }
  }

  function fromFirestoreValue(val: Record<string, unknown> | undefined): unknown {
    if (!val) return undefined;
    if ('stringValue' in val) return val.stringValue;
    if ('integerValue' in val) return Number(val.integerValue);
    if ('doubleValue' in val) return Number(val.doubleValue);
    if ('booleanValue' in val) return val.booleanValue;
    if ('nullValue' in val) return null;
    if ('timestampValue' in val) return val.timestampValue;
    if ('geoPointValue' in val) return val.geoPointValue;
    if ('mapValue' in val) {
      const fields = ((val.mapValue as { fields?: Record<string, Record<string, unknown>> })?.fields) || {};
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(fields)) {
        out[k] = fromFirestoreValue(v);
      }
      return out;
    }
    if ('arrayValue' in val) {
      const values = ((val.arrayValue as { values?: Array<Record<string, unknown>> })?.values) || [];
      return values.map((v) => fromFirestoreValue(v));
    }
    return undefined;
  }

  function toFirestoreValue(val: unknown): Record<string, unknown> {
    if (val === null || val === undefined) return { nullValue: null };
    if (typeof val === 'boolean') return { booleanValue: val };
    if (typeof val === 'number') {
      return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
    }
    if (typeof val === 'string') return { stringValue: val };
    if (Array.isArray(val)) {
      return { arrayValue: { values: val.map((item) => toFirestoreValue(item)) } };
    }
    if (typeof val === 'object') {
      const fields: Record<string, Record<string, unknown>> = {};
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        if (v !== undefined) {
          fields[k] = toFirestoreValue(v);
        }
      }
      return { mapValue: { fields } };
    }
    return { stringValue: String(val) };
  }

  function decodeFirestoreFields(fields: Record<string, Record<string, unknown>> | undefined): Record<string, unknown> {
    if (!fields) return {};
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = fromFirestoreValue(v);
    }
    return out;
  }

  async function fetchAuthorizedBusinessAiContext(params: {
    firestoreBase: string;
    token: string;
    uid: string;
    ownerId: string;
    businessId: string;
    clientContext: Record<string, unknown>;
    userMessage?: string;
    prefetchedBizDoc?: Record<string, unknown> | null;
    branchId?: string | null;
  }): Promise<Record<string, unknown>> {
    const {
      firestoreBase,
      token,
      ownerId,
      businessId,
      clientContext,
      userMessage = '',
      prefetchedBizDoc = null,
      branchId = null,
    } = params;
    const round2Local = (n: number) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : 0);

    const lowerMsg = userMessage.toLowerCase();
    const isSimpleGreeting =
      lowerMsg.trim().length > 0 &&
      lowerMsg.trim().length <= 28 &&
      /^(hi|hello|hey|habari|mambo|sasa|salama|shikamoo|asante|thanks|thank you|bonjour|salut|merci|hola|ok|okay|sawa|poa|bye|kwaheri)[\s!.?,]*$/i.test(
        lowerMsg.trim(),
      );
    const hasClientTotals =
      Boolean(clientContext.totals) && typeof clientContext.totals === 'object';
    if (isSimpleGreeting && hasClientTotals) {
      return clientContext;
    }

    const wantsLogistics =
      /mzigo|mizigo|shipment|cargo|delivery|gari|magari|truck|bus|fleet|vehicle|trip|safari|gps|location|mahali|tracking|track|geofence|dereva|driver|transit|route|satellite/i.test(
        lowerMsg,
      );
    const wantsSecurity =
      /security|usalama|fraud|udanganyifu|audit|alert|tahadhari|wizi|anomaly|ukaguzi|suspicious/i.test(
        lowerMsg,
      );
    const wantsWeeklyHistory =
      /week|wiki|jumapili|jumatatu|trend|mwenendo|compare|linganisha|past|zamani|history|historia|month|mwezi|report|ripoti/i.test(
        lowerMsg,
      );
    const wantsCustomers =
      /customer|mteja|wateja|client|buyer|credit|mkopo|deni|madeni|debt|owe|payable|receivable|supplier|msambazaji/i.test(
        lowerMsg,
      );
    const isBroadQuestion =
      !lowerMsg.trim() ||
      /summary|muhtasari|overview|status|hali|performance|utendaji|analysis|uchambuzi|advise|advice|ushauri|recommend|pendekeza|biashara|business|everything|yote/i.test(
        lowerMsg,
      );

    const timedFetch = async (url: string, init: RequestInit) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4_500);
      try {
        return await fetch(url, { ...init, signal: controller.signal });
      } finally {
        clearTimeout(timer);
      }
    };

    const queryStatusMap = new Map<string, 'ok' | 'permission_denied' | 'unavailable'>();
    const recordQueryStatus = (
      key: string,
      status: 'ok' | 'permission_denied' | 'unavailable',
    ) => {
      const prev = queryStatusMap.get(key);
      if (prev === 'ok') return;
      if (status === 'ok' || !prev) {
        queryStatusMap.set(key, status);
      } else if (prev === 'unavailable' && status === 'permission_denied') {
        queryStatusMap.set(key, status);
      }
    };

    const queryCollection = async (
      collectionId: string,
      whereClause?: Record<string, unknown>,
      parentSubpath = '',
      rowLimit = 250,
    ): Promise<Array<Record<string, unknown>>> => {
      const cleanParent = parentSubpath ? `/${parentSubpath.replace(/^\/+/, '')}` : '';
      const url = `${firestoreBase}/documents${cleanParent}:runQuery`;
      try {
        const res = await timedFetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            structuredQuery: {
              from: [{ collectionId }],
              ...(whereClause ? { where: whereClause } : {}),
              limit: rowLimit,
            },
          }),
        });
        if (!res.ok) {
          const errSnippet = (await res.text().catch(() => '')).slice(0, 180);
          recordQueryStatus(collectionId, res.status === 403 ? 'permission_denied' : 'unavailable');
          console.warn(
            `[NEXORA AI Context] queryCollection failed collection=${collectionId} business=${businessId} status=${res.status}: ${errSnippet}`,
          );
          return [];
        }
        const rows = (await res.json().catch(() => [])) as Array<{
          document?: { name?: string; fields?: Record<string, Record<string, unknown>> };
        }>;
        recordQueryStatus(collectionId, 'ok');
        if (!Array.isArray(rows)) return [];
        return rows
          .filter((row) => row.document?.name)
          .map((row) => {
            const docId = row.document!.name!.split('/').pop() || '';
            const decoded = decodeFirestoreFields(row.document!.fields);
            return { ...decoded, id: String(decoded.id || docId) };
          });
      } catch (err) {
        recordQueryStatus(collectionId, 'unavailable');
        console.warn(
          `[NEXORA AI Context] queryCollection error collection=${collectionId} business=${businessId}:`,
          err instanceof Error ? err.message : 'unknown error',
        );
        return [];
      }
    };

    const getBizDoc = async (): Promise<Record<string, unknown> | null> => {
      if (prefetchedBizDoc) return prefetchedBizDoc;
      try {
        const res = await timedFetch(
          `${firestoreBase}/documents/businesses/${encodeURIComponent(businessId)}`,
          {
            method: 'GET',
            headers: { Authorization: `Bearer ${token}` },
          },
        );
        if (!res.ok) return null;
        const json = (await res.json().catch(() => null)) as {
          fields?: Record<string, Record<string, unknown>>;
        } | null;
        if (!json?.fields) return null;
        return { ...decodeFirestoreFields(json.fields), id: businessId };
      } catch (err) {
        console.warn(
          `[NEXORA AI Context] getBizDoc error business=${businessId}:`,
          err instanceof Error ? err.message : 'unknown error',
        );
        return null;
      }
    };

    const bizOwnerFilter = {
      compositeFilter: {
        op: 'AND',
        filters: [
          { fieldFilter: { field: { fieldPath: 'ownerId' }, op: 'EQUAL', value: { stringValue: ownerId } } },
          { fieldFilter: { field: { fieldPath: 'businessId' }, op: 'EQUAL', value: { stringValue: businessId } } },
        ],
      },
    };

    const emptyArr = Promise.resolve([] as Array<Record<string, unknown>>);
    const includeLogistics = wantsLogistics || isBroadQuestion;
    const includeSecurity = wantsSecurity;
    const includeWeekly = wantsWeeklyHistory || isBroadQuestion;
    const includeCustomers = wantsCustomers || isBroadQuestion;

    const queryBatch = Promise.allSettled([
      getBizDoc(),
      queryCollection('products', bizOwnerFilter, '', 250),
      queryCollection('sales', undefined, `businesses/${encodeURIComponent(businessId)}`, 250),
      queryCollection('sales', bizOwnerFilter, '', 250),
      queryCollection('expenses', bizOwnerFilter, '', 250),
      queryCollection('incomes', bizOwnerFilter, '', 150),
      queryCollection('purchases', bizOwnerFilter, '', 150),
      queryCollection('debts', bizOwnerFilter, '', 200),
      includeCustomers ? queryCollection('debt_payments', bizOwnerFilter, '', 200) : emptyArr,
      includeWeekly ? queryCollection('weekly_business_reports', bizOwnerFilter, '', 12) : emptyArr,
      includeCustomers ? queryCollection('customers', bizOwnerFilter, '', 200) : emptyArr,
      includeLogistics ? queryCollection('shipments', bizOwnerFilter, '', 100) : emptyArr,
      includeLogistics ? queryCollection('vehicles', bizOwnerFilter, '', 80) : emptyArr,
      includeLogistics ? queryCollection('vehicle_trips', bizOwnerFilter, '', 60) : emptyArr,
      includeLogistics ? queryCollection('gps_devices', bizOwnerFilter, '', 60) : emptyArr,
      includeLogistics ? queryCollection('live_locations', bizOwnerFilter, '', 60) : emptyArr,
      includeLogistics ? queryCollection('geofences', bizOwnerFilter, '', 50) : emptyArr,
      includeSecurity ? queryCollection('security_audit_logs', bizOwnerFilter, '', 40) : emptyArr,
    ]);

    const settled = await Promise.race([
      queryBatch,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 5_500)),
    ]);
    if (!settled) {
      console.warn(
        `[NEXORA AI Context] Overall context budget (5500ms) reached for business=${businessId}; using client snapshot.`,
      );
      return {
        ...clientContext,
        serverVerifiedSource: 'client_snapshot',
        dataAccessMeta: {
          source: 'client_snapshot',
          unavailableSections: [{ section: 'firestore_live', reason: 'unavailable' }],
        },
      };
    }

    const readArr = <T,>(idx: number): T[] => {
      const entry = settled[idx];
      return entry && entry.status === 'fulfilled' && Array.isArray(entry.value)
        ? (entry.value as T[])
        : [];
    };

    const bizDoc = settled[0]?.status === 'fulfilled' ? (settled[0].value as Record<string, unknown> | null) : null;
    const products = readArr<Product>(1).filter((p) => p.status !== 'archived');
    const mergedSales = mergeSalesRecords(readArr<Sale>(2), readArr<Sale>(3)).filter(
      (s) => !s.businessId || s.businessId === businessId,
    );
    const expenses = readArr<Expense>(4);
    const incomes = readArr<Income>(5);
    const purchases = readArr<Purchase>(6);
    const debts = readArr<DebtRecord>(7);
    const debtPayments = readArr<DebtPaymentRecord>(8);
    const weeklyReports = readArr<WeeklyBusinessReport>(9).sort((a, b) =>
      String(b.weekStartDate || '').localeCompare(String(a.weekStartDate || '')),
    );
    const customers = readArr<Customer>(10);
    const shipments = readArr<Shipment>(11);
    const vehicles = readArr<Vehicle>(12);
    const vehicleTrips = readArr<VehicleTrip>(13);
    const gpsDevices = readArr<GpsDevice>(14);
    const liveLocations = readArr<LiveLocationRecord>(15);
    const geofences = readArr<GeofenceZone>(16);
    const securityAuditLogs = readArr<SecurityAuditLogRecord>(17);

    const hasServerData =
      Boolean(bizDoc) ||
      products.length > 0 ||
      mergedSales.length > 0 ||
      expenses.length > 0 ||
      debts.length > 0 ||
      weeklyReports.length > 0 ||
      customers.length > 0 ||
      shipments.length > 0 ||
      vehicles.length > 0 ||
      geofences.length > 0;

    const unavailableSections: Array<{
      section: string;
      reason: 'permission_denied' | 'unavailable';
    }> = [];
    for (const [section, status] of queryStatusMap.entries()) {
      if (status !== 'ok') {
        unavailableSections.push({ section, reason: status });
      }
    }

    if (!hasServerData) {
      return {
        ...clientContext,
        serverVerifiedSource: 'client_snapshot',
        dataAccessMeta: {
          source: 'client_snapshot',
          unavailableSections,
        },
      };
    }

    const effectiveTz = resolveWeeklyCycleTimezone(
      String(bizDoc?.timezone || clientContext.timezone || WEEKLY_CYCLE_TIMEZONE),
    );
    const currentBounds = getWeeklyCycleBounds(new Date(), effectiveTz);
    const todayIso = currentBounds.referenceDateKey;
    const rolling7dStart = addDaysToIsoDate(todayIso, -6);

    const productById = new Map<string, Product>(products.map((p) => [p.id, p]));
    const closedWeeklyReports = weeklyReports.filter((w) => w.status === 'closed');

    // Today's exact verified metrics
    const todaySales = mergedSales.filter((s) => resolveSaleDateKey(s, effectiveTz) === todayIso);
    const todayExpensesList = expenses.filter(
      (e) => String(e.expenseDate || e.createdAt || '').slice(0, 10) === todayIso,
    );
    const todayIncomesList = incomes.filter(
      (i) => String(i.incomeDate || i.createdAt || '').slice(0, 10) === todayIso,
    );
    const todaySalesRevenue = round2Local(todaySales.reduce((a, s) => a + Number(s.totalAmount || 0), 0));
    const todayOtherIncome = round2Local(todayIncomesList.reduce((a, i) => a + Number(i.amount || 0), 0));
    const todayRevenue = round2Local(todaySalesRevenue + todayOtherIncome);
    const todayCashCollected = round2Local(
      todaySales.reduce((a, s) => a + Number(s.amountPaid || 0), 0) + todayOtherIncome,
    );
    const todayCostReliable =
      todaySales.length === 0 || todaySales.every((s) => Number(s.totalCost || 0) > 0);
    const todayCogs = todayCostReliable
      ? round2Local(todaySales.reduce((a, s) => a + Number(s.totalCost || 0), 0))
      : null;
    const todayExpenses = round2Local(todayExpensesList.reduce((a, e) => a + Number(e.amount || 0), 0));
    const todayInventoryPurchases = round2Local(
      todayExpensesList
        .filter((e) => String(e.category || '') === 'inventory_purchase')
        .reduce((a, e) => a + Number(e.amount || 0), 0),
    );
    const todayOperatingExpenses = round2Local(Math.max(0, todayExpenses - todayInventoryPurchases));
    const todayNetProfit =
      todayCogs !== null ? round2Local(todayRevenue - todayCogs - todayOperatingExpenses) : null;

    const todayProdMap = new Map<string, { name: string; unitsSold: number; revenue: number }>();
    for (const sale of todaySales) {
      const items = Array.isArray(sale.items) ? sale.items : [];
      for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        const key = item.productId || item.productName || 'item';
        const prev = todayProdMap.get(key);
        if (prev) {
          prev.unitsSold = round2Local(prev.unitsSold + Number(item.quantity || 0));
          prev.revenue = round2Local(prev.revenue + Number(item.lineTotal || 0));
        } else {
          todayProdMap.set(key, {
            name: item.productName || productById.get(key)?.name || 'Item',
            unitsSold: round2Local(Number(item.quantity || 0)),
            revenue: round2Local(Number(item.lineTotal || 0)),
          });
        }
      }
    }

    // Current Monday–Sunday business week in Africa/Dar_es_Salaam (via shared weeklyCycleEngine)
    const bizCurrency = String(bizDoc?.currency || clientContext.currency || 'TZS') as SupportedCurrency;
    const bizName = String(bizDoc?.name || clientContext.businessName || 'Business');
    const currentWeekLive = computeWeeklyBusinessReport({
      businessId,
      ownerId,
      businessName: bizName,
      currency: bizCurrency,
      timezone: effectiveTz,
      weekStartDate: currentBounds.weekStartDate,
      status: 'open',
      generationSource: 'manual',
      sales: mergedSales,
      expenses,
      incomes,
      purchases,
      products,
      debts,
      debtPayments,
      previousWeekReport: closedWeeklyReports[0] || null,
    });

    // Rolling 7-day metrics
    const sales7d = mergedSales.filter((s) => {
      const d = resolveSaleDateKey(s, effectiveTz);
      return d >= rolling7dStart && d <= todayIso;
    });
    const expenses7d = expenses.filter((e) => {
      const d = String(e.expenseDate || e.createdAt || '').slice(0, 10);
      return d >= rolling7dStart && d <= todayIso;
    });
    const incomes7d = incomes.filter((i) => {
      const d = String(i.incomeDate || i.createdAt || '').slice(0, 10);
      return d >= rolling7dStart && d <= todayIso;
    });
    const salesRev7d = round2Local(sales7d.reduce((a, s) => a + Number(s.totalAmount || 0), 0));
    const otherInc7d = round2Local(incomes7d.reduce((a, i) => a + Number(i.amount || 0), 0));
    const rev7d = round2Local(salesRev7d + otherInc7d);
    const cost7dReliable =
      sales7d.length === 0 || sales7d.every((s) => Number(s.totalCost || 0) > 0);
    const cogs7d = cost7dReliable
      ? round2Local(sales7d.reduce((a, s) => a + Number(s.totalCost || 0), 0))
      : null;
    const exp7d = round2Local(expenses7d.reduce((a, e) => a + Number(e.amount || 0), 0));
    const invPurchases7d = round2Local(
      expenses7d
        .filter((e) => String(e.category || '') === 'inventory_purchase')
        .reduce((a, e) => a + Number(e.amount || 0), 0),
    );
    const operatingExp7d = round2Local(Math.max(0, exp7d - invPurchases7d));
    const gross7d = cogs7d !== null ? round2Local(rev7d - cogs7d) : null;
    const net7d = gross7d !== null ? round2Local(gross7d - operatingExp7d) : null;

    const prod7dMap = new Map<string, { name: string; unitsSold: number; revenue: number; currentStock: number }>();
    for (const s of sales7d) {
      const items = Array.isArray(s.items) ? s.items : [];
      for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        const key = item.productId || item.productName || 'item';
        const prod = productById.get(key);
        const prev = prod7dMap.get(key);
        if (prev) {
          prev.unitsSold = round2Local(prev.unitsSold + Number(item.quantity || 0));
          prev.revenue = round2Local(prev.revenue + Number(item.lineTotal || 0));
        } else {
          prod7dMap.set(key, {
            name: item.productName || prod?.name || 'Item',
            unitsSold: round2Local(Number(item.quantity || 0)),
            revenue: round2Local(Number(item.lineTotal || 0)),
            currentStock: prod ? Number(prod.quantity || 0) : 0,
          });
        }
      }
    }

    // All-time top products & totals
    const allTopMap = new Map<string, { name: string; unitsSold: number; revenue: number; currentStock: number }>();
    for (const s of mergedSales) {
      const items = Array.isArray(s.items) ? s.items : [];
      for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        const key = item.productId || item.productName || 'item';
        const prod = productById.get(key);
        const prev = allTopMap.get(key);
        if (prev) {
          prev.unitsSold = round2Local(prev.unitsSold + Number(item.quantity || 0));
          prev.revenue = round2Local(prev.revenue + Number(item.lineTotal || 0));
        } else {
          allTopMap.set(key, {
            name: item.productName || prod?.name || 'Item',
            unitsSold: round2Local(Number(item.quantity || 0)),
            revenue: round2Local(Number(item.lineTotal || 0)),
            currentStock: prod ? Number(prod.quantity || 0) : 0,
          });
        }
      }
    }

    const lowStockProducts = products
      .filter((p) => Number(p.quantity || 0) <= Number(p.minStockLevel || 0))
      .sort((a, b) => Number(a.quantity || 0) - Number(b.quantity || 0))
      .slice(0, 10)
      .map((p) => ({
        name: p.name,
        sku: p.sku,
        quantity: Number(p.quantity || 0),
        minStockLevel: Number(p.minStockLevel || 0),
        unit: p.unit || 'pcs',
      }));

    // Reconciled Customer Debts (MADENI YA WATEJA) & Supplier Debts (MADENI YA BIASHARA)
    const openCustomerDebts = debts.filter(
      (d) => d.debtType === 'customer' && d.status !== 'paid' && Number(d.remainingBalance || 0) > 0,
    );
    const openBusinessDebts = debts.filter(
      (d) => d.debtType === 'business' && d.status !== 'paid' && Number(d.remainingBalance || 0) > 0,
    );
    const creditSalesOutstanding = round2Local(
      mergedSales.reduce((a, s) => a + Math.max(0, Number(s.balanceDue || 0)), 0),
    );

    const overdueCustomerDebts = openCustomerDebts.filter(
      (d) => d.status === 'overdue' || (d.dueDate && String(d.dueDate).slice(0, 10) < todayIso),
    );
    const overdueBusinessDebts = openBusinessDebts.filter(
      (d) => d.status === 'overdue' || (d.dueDate && String(d.dueDate).slice(0, 10) < todayIso),
    );

    const allSalesRev = round2Local(mergedSales.reduce((a, s) => a + Number(s.totalAmount || 0), 0));
    const allOtherInc = round2Local(incomes.reduce((a, i) => a + Number(i.amount || 0), 0));
    const allRev = round2Local(allSalesRev + allOtherInc);
    const allCash = round2Local(
      mergedSales.reduce((a, s) => a + Number(s.amountPaid || 0), 0) + allOtherInc,
    );
    const allCostReliable =
      mergedSales.length === 0 || mergedSales.every((s) => Number(s.totalCost || 0) > 0);
    const allCogs = allCostReliable
      ? round2Local(mergedSales.reduce((a, s) => a + Number(s.totalCost || 0), 0))
      : null;
    const allExp = round2Local(expenses.reduce((a, e) => a + Number(e.amount || 0), 0));
    const allInvPurchases = round2Local(
      expenses
        .filter((e) => String(e.category || '') === 'inventory_purchase')
        .reduce((a, e) => a + Number(e.amount || 0), 0),
    );
    const allOperatingExp = round2Local(Math.max(0, allExp - allInvPurchases));
    const allPurchases = round2Local(purchases.reduce((a, p) => a + Number(p.totalCost || 0), 0));
    const allGross = allCogs !== null ? round2Local(allRev - allCogs) : null;
    const allNet = allGross !== null ? round2Local(allGross - allOperatingExp) : null;
    const stockCostValue = round2Local(
      products.reduce((a, p) => a + Math.max(0, Number(p.quantity || 0)) * Math.max(0, Number(p.costPrice || 0)), 0),
    );
    const stockRetailValue = round2Local(
      products.reduce((a, p) => a + Math.max(0, Number(p.quantity || 0)) * Math.max(0, Number(p.sellingPrice || 0)), 0),
    );

    const allExpenseCats = new Map<string, number>();
    for (const e of expenses) {
      const cat = String(e.category || 'other');
      allExpenseCats.set(cat, round2Local((allExpenseCats.get(cat) || 0) + Number(e.amount || 0)));
    }

    const clientTotals = (clientContext.totals || {}) as Record<string, unknown>;
    const verifiedAllTimeTotals = {
      salesRevenue: allSalesRev,
      otherIncome: allOtherInc,
      revenue: allRev,
      cashCollected: allCash,
      cogs: allCogs,
      grossProfit: allGross,
      expenses: allExp,
      operatingExpenses: allOperatingExp,
      inventoryPurchaseExpenses: allInvPurchases,
      purchasesTotal: allPurchases,
      netProfit: allNet,
      costReliability:
        mergedSales.length === 0 ? 'no_sales' : allCostReliable ? 'reliable' : 'missing',
      profitMarginPct: allNet !== null && allRev > 0 ? round2Local((allNet / allRev) * 100) : null,
      outstandingDebts: creditSalesOutstanding,
      unpaidInvoicesCount: mergedSales.filter((s) => Number(s.balanceDue || 0) > 0).length,
      stockCostValue,
      stockRetailValue,
      salesCount: mergedSales.length,
      productCount: products.length,
      lowStockCount: lowStockProducts.length,
    };

    const businessBrain = computeBusinessBrainSnapshot({
      businessId,
      businessName: bizName,
      currency: bizCurrency,
      timezone: effectiveTz,
      todayDate: todayIso,
      dataSource: unavailableSections.length > 0 ? 'firestore_partial' : 'firestore_live',
      products,
      sales: mergedSales,
      expenses,
      incomes,
      purchases,
      debts,
      customers,
    });

    const pnlBase = {
      businessId,
      businessName: bizName,
      companyId: typeof bizDoc?.companyId === 'string' ? bizDoc.companyId : null,
      branchId: branchId || null,
      currency: bizCurrency,
      timezone: effectiveTz,
      referenceDate: todayIso,
      products,
      sales: mergedSales,
      expenses,
      incomes,
      purchases,
      debts,
      debtPayments,
    };
    const pnlDaily = computeCompleteProfitLossReport({ ...pnlBase, granularity: 'daily' });
    const pnlWeekly = computeCompleteProfitLossReport({ ...pnlBase, granularity: 'weekly' });
    const pnlMonthly = computeCompleteProfitLossReport({ ...pnlBase, granularity: 'monthly' });
    const pnlYearly = computeCompleteProfitLossReport({ ...pnlBase, granularity: 'yearly' });
    const summarizeServerPnl = (r: ReturnType<typeof computeCompleteProfitLossReport>) => {
      const c = r.activeBucket.current;
      return {
        currency: r.activeCurrency,
        label: c.label,
        startDate: c.startDate,
        endDate: c.endDate,
        totalSales: c.totalSales,
        otherIncome: c.otherIncome,
        totalRevenue: c.totalRevenue,
        cogs: c.cogs,
        grossProfit: c.grossProfit,
        coreOperatingExpenses: c.coreOperatingExpenses,
        otherApplicableCosts: c.otherApplicableCosts,
        totalOperatingExpenses: c.totalOperatingExpenses,
        netProfit: c.netProfit,
        netLoss: c.netLoss,
        isLoss: c.isLoss,
        grossMarginPct: c.grossMarginPct,
        netMarginPct: c.netMarginPct,
        reliability: c.reliability,
        costReliability: c.costReliability,
        costCoveragePct: c.costCoveragePct,
        salesMissingCostCount: c.salesMissingCostCount,
        salesWithEstimatedCostCount: c.salesWithEstimatedCostCount,
        formulaExplanation: c.formulaExplanation,
        comparison: r.activeBucket.comparison,
      };
    };
    const profitLossSummary = {
      branchId: branchId || null,
      currency: pnlMonthly.activeCurrency,
      availableCurrencies: pnlMonthly.availableCurrencies,
      hasMixedCurrencies: pnlMonthly.dataQuality.hasMixedCurrencies,
      daily: summarizeServerPnl(pnlDaily),
      weekly: summarizeServerPnl(pnlWeekly),
      monthly: summarizeServerPnl(pnlMonthly),
      yearly: summarizeServerPnl(pnlYearly),
      biggestExpensesThisMonth: pnlMonthly.activeBucket.current.expenseCategories
        .filter((c) => c.group !== 'inventory_memo')
        .slice(0, 5),
      topProfitableProductsThisMonth: pnlMonthly.activeBucket.current.productProfitability.slice(0, 5),
      cashVsCreditThisMonth: pnlMonthly.activeBucket.current.cashCredit,
      inventoryMemoThisMonth: pnlMonthly.activeBucket.current.inventoryMemo,
      receivables: pnlMonthly.activeBucket.receivables,
      payables: pnlMonthly.activeBucket.payables,
      disclosures: pnlMonthly.dataQuality.disclosures,
    };

    return {
      ...clientContext,
      businessId,
      businessName: bizName,
      industry: String(bizDoc?.industry || clientContext.industry || ''),
      country: String(bizDoc?.country || clientContext.country || ''),
      currency: bizCurrency,
      timezone: effectiveTz,
      todayDate: todayIso,
      serverVerifiedSource:
        unavailableSections.length > 0 ? 'firestore_partial' : 'firestore_live',
      dataAccessMeta: {
        source: unavailableSections.length > 0 ? 'firestore_partial' : 'firestore_live',
        unavailableSections,
      },
      businessBrain,
      profitLossSummary,
      monthlyMetrics: {
        currentMonth: businessBrain.currentMonth,
        rolling30d: businessBrain.rolling30d,
        previousMonth: businessBrain.previousMonth,
      },
      todayMetrics: {
        date: todayIso,
        salesCount: todaySales.length,
        salesRevenue: todaySalesRevenue,
        otherIncome: todayOtherIncome,
        revenue: todayRevenue,
        cashCollected: todayCashCollected,
        cogs: todayCogs,
        expenses: todayExpenses,
        operatingExpenses: todayOperatingExpenses,
        inventoryPurchaseExpenses: todayInventoryPurchases,
        netProfit: todayNetProfit,
        costReliability:
          todaySales.length === 0 ? 'no_sales' : todayCostReliable ? 'reliable' : 'missing',
        topProductsToday: Array.from(todayProdMap.values())
          .sort((a, b) => b.unitsSold - a.unitsSold || b.revenue - a.revenue)
          .slice(0, 5),
      },
      weeklyMetrics: {
        periodLabel: 'Last 7 days',
        salesCount: sales7d.length,
        salesRevenue: salesRev7d,
        otherIncome: otherInc7d,
        revenue: rev7d,
        cogs: cogs7d,
        grossProfit: gross7d,
        expenses: exp7d,
        operatingExpenses: operatingExp7d,
        inventoryPurchaseExpenses: invPurchases7d,
        netProfit: net7d,
        costReliability:
          sales7d.length === 0 ? 'no_sales' : cost7dReliable ? 'reliable' : 'missing',
        profitMarginPct: net7d !== null && rev7d > 0 ? round2Local((net7d / rev7d) * 100) : null,
        topProductsByUnits: Array.from(prod7dMap.values())
          .sort((a, b) => b.unitsSold - a.unitsSold || b.revenue - a.revenue)
          .slice(0, 5),
      },
      expenseIntelligence: (() => {
        const daily = computeExpensePeriodReport(expenses, mergedSales, incomes, 'daily', todayIso, effectiveTz);
        const weekly = computeExpensePeriodReport(expenses, mergedSales, incomes, 'weekly', todayIso, effectiveTz);
        const monthly = computeExpensePeriodReport(expenses, mergedSales, incomes, 'monthly', todayIso, effectiveTz);
        const allTimeTotal = round2Local(
          expenses.reduce((sum, e) => sum + Number(e.amount || 0), 0),
        );
        const allTimeOperating = round2Local(
          expenses
            .filter((e) => String(e.category || '') !== 'inventory_purchase')
            .reduce((sum, e) => sum + Number(e.amount || 0), 0),
        );
        return {
          note: 'Inventory purchases (category === inventory_purchase) are separated from operatingExpenses to avoid double counting with sales COGS. Never invent figures or assume an automatic 16% tax deduction.',
          allTime: {
            totalExpenses: allTimeTotal,
            operatingExpenses: allTimeOperating,
            inventoryPurchases: round2Local(allTimeTotal - allTimeOperating),
            count: expenses.length,
          },
          today: {
            date: daily.startDateIso,
            totalExpenses: daily.totalExpenses,
            operatingExpenses: daily.operatingExpenses,
            inventoryPurchases: daily.inventoryPurchases,
            count: daily.expenseCount,
            topCategory: daily.majorOperatingCategory?.category ?? null,
          },
          currentWeek: {
            range: `${weekly.startDateIso}..${weekly.endDateIso}`,
            totalExpenses: weekly.totalExpenses,
            operatingExpenses: weekly.operatingExpenses,
            inventoryPurchases: weekly.inventoryPurchases,
            previousTotalExpenses: weekly.previousTotalExpenses,
            expenseChangePct: weekly.expenseChangePct,
            salesCogs: weekly.salesCogs,
            estimatedNetProfit: weekly.estimatedNetProfit,
            costReliability: weekly.costReliability,
            majorOperatingCategory: weekly.majorOperatingCategory,
            topCategories: weekly.categoryBreakdown.slice(0, 6),
          },
          currentMonth: {
            range: `${monthly.startDateIso}..${monthly.endDateIso}`,
            totalExpenses: monthly.totalExpenses,
            operatingExpenses: monthly.operatingExpenses,
            inventoryPurchases: monthly.inventoryPurchases,
            previousTotalExpenses: monthly.previousTotalExpenses,
            previousOperatingExpenses: monthly.previousOperatingExpenses,
            expenseChangePct: monthly.expenseChangePct,
            operatingChangePct: monthly.operatingChangePct,
            salesRevenue: monthly.salesRevenue,
            otherIncome: monthly.otherIncome,
            salesCogs: monthly.salesCogs,
            estimatedNetProfit: monthly.estimatedNetProfit,
            costReliability: monthly.costReliability,
            majorOperatingCategory: monthly.majorOperatingCategory,
            topCategories: monthly.categoryBreakdown.slice(0, 8),
          },
        };
      })(),
      weeklyCycle: {
        timezone: WEEKLY_CYCLE_TIMEZONE,
        currentWeek: {
          weekStartDate: currentWeekLive.weekStartDate,
          weekEndDate: currentWeekLive.weekEndDate,
          totalSales: currentWeekLive.totalSales,
          salesCount: currentWeekLive.salesCount,
          otherIncome: currentWeekLive.otherIncome,
          cogs: currentWeekLive.cogs,
          totalExpenses: currentWeekLive.totalExpenses,
          grossProfit: currentWeekLive.grossProfit,
          netProfit: currentWeekLive.netProfit,
          profitMarginPct: currentWeekLive.profitMarginPct,
          paymentsReceived: currentWeekLive.paymentsReceived,
          outstandingCustomerDebts: currentWeekLive.outstandingCustomerDebts,
          supplierDebts: currentWeekLive.supplierDebts,
          topProducts: currentWeekLive.productsSold.slice(0, 8),
          previousWeekComparison: currentWeekLive.previousWeekComparison ?? null,
        },
        recentClosedWeeks: closedWeeklyReports.slice(0, 4).map((w) => ({
          weekStartDate: w.weekStartDate,
          weekEndDate: w.weekEndDate,
          totalSales: w.totalSales,
          salesCount: w.salesCount,
          totalExpenses: w.totalExpenses,
          netProfit: w.netProfit,
          paymentsReceived: w.paymentsReceived,
          outstandingCustomerDebts: w.outstandingCustomerDebts,
          supplierDebts: w.supplierDebts,
          topSellingProduct: w.businessStats?.topSellingProduct || null,
        })),
      },
      totals:
        Object.keys(clientTotals).length > 0 && Number(clientTotals.salesCount || 0) > 0
          ? clientTotals
          : verifiedAllTimeTotals,
      verifiedAllTimeTotals,
      debtSummary: {
        customerDebts: {
          label: 'Customer Receivables',
          totalAmount: currentWeekLive.outstandingCustomerDebts,
          openCount: currentWeekLive.unpaidCustomerDebtsCount,
          overdueAmount: round2Local(
            overdueCustomerDebts.reduce((a, d) => a + Number(d.remainingBalance || 0), 0),
          ),
          overdueCount: overdueCustomerDebts.length,
          topOpenDebts: openCustomerDebts
            .slice()
            .sort((a, b) => Number(b.remainingBalance || 0) - Number(a.remainingBalance || 0))
            .slice(0, 5)
            .map((d) => ({
              counterpartyName: d.counterpartyName,
              remainingBalance: Number(d.remainingBalance || 0),
              dueDate: d.dueDate,
              status: d.status,
            })),
        },
        businessDebts: {
          label: 'Business Payables',
          totalAmount: currentWeekLive.supplierDebts,
          openCount: currentWeekLive.unpaidSupplierDebtsCount,
          overdueAmount: round2Local(
            overdueBusinessDebts.reduce((a, d) => a + Number(d.remainingBalance || 0), 0),
          ),
          topOpenDebts: openBusinessDebts
            .slice()
            .sort((a, b) => Number(b.remainingBalance || 0) - Number(a.remainingBalance || 0))
            .slice(0, 5)
            .map((d) => ({
              counterpartyName: d.counterpartyName,
              remainingBalance: Number(d.remainingBalance || 0),
              dueDate: d.dueDate,
              status: d.status,
            })),
        },
        totalCreditSalesReceivables: creditSalesOutstanding,
        combinedDebtsTotal: round2Local(
          currentWeekLive.outstandingCustomerDebts + currentWeekLive.supplierDebts,
        ),
      },
      topProducts: Array.from(allTopMap.values())
        .sort((a, b) => b.unitsSold - a.unitsSold || b.revenue - a.revenue)
        .slice(0, 8),
      lowStockProducts,
      expenseByCategory: Array.from(allExpenseCats.entries())
        .map(([category, amount]) => ({
          category,
          amount,
          percentage: allExp > 0 ? round2Local((amount / allExp) * 100) : 0,
        }))
        .sort((a, b) => b.amount - a.amount)
        .slice(0, 8),
      customersSummary: (() => {
        const spentByCustName = new Map<string, number>();
        for (const s of mergedSales) {
          const key = (s.customerName || '').trim().toLowerCase();
          if (key) spentByCustName.set(key, round2Local((spentByCustName.get(key) || 0) + Number(s.totalAmount || 0)));
        }
        const debtByCustName = new Map<string, number>();
        for (const d of openCustomerDebts) {
          const key = (d.counterpartyName || '').trim().toLowerCase();
          if (key) debtByCustName.set(key, round2Local((debtByCustName.get(key) || 0) + Number(d.remainingBalance || 0)));
        }
        const enriched = customers.map((c) => {
          const key = c.name.trim().toLowerCase();
          return {
            name: c.name,
            phone: c.phone || '',
            creditLimit: Number(c.creditLimit || 0),
            totalSpent: spentByCustName.get(key) || 0,
            outstandingBalance: debtByCustName.get(key) || 0,
          };
        });
        return {
          totalCount: customers.length,
          withOutstandingBalanceCount: enriched.filter((c) => c.outstandingBalance > 0).length,
          topCustomers: enriched
            .slice()
            .sort((a, b) => b.totalSpent - a.totalSpent || b.outstandingBalance - a.outstandingBalance)
            .slice(0, 8),
        };
      })(),
      logisticsSummary: (() => {
        const nowEvalMs = Date.now();
        const staleThresholdMs = 300_000;
        const activeNonTerminal = shipments.filter(
          (s) => s.status !== 'delivered' && s.status !== 'cancelled' && s.status !== 'returned',
        );
        const shipmentsMissingGpsCount = activeNonTerminal.filter(
          (s) => !s.lastGpsUpdateAt || typeof s.currentLat !== 'number' || typeof s.currentLng !== 'number',
        ).length;
        const shipmentsStaleGpsCount = activeNonTerminal.filter((s) => {
          if (!s.lastGpsUpdateAt) return false;
          const ms = Date.parse(s.lastGpsUpdateAt);
          return Number.isFinite(ms) && nowEvalMs - ms > staleThresholdMs;
        }).length;
        return {
          shipmentsTotal: shipments.length,
          shipmentsInTransit: shipments.filter((s) => s.status === 'in_transit' || s.status === 'out_for_delivery').length,
          shipmentsDelayed: shipments.filter((s) => s.status === 'delayed').length,
          shipmentsDelivered: shipments.filter((s) => s.status === 'delivered').length,
          shipmentsMissingGpsCount,
          shipmentsStaleGpsCount,
          activeShipments: shipments
            .filter((s) => s.status !== 'delivered' && s.status !== 'cancelled')
            .slice(0, 8)
            .map((s) => ({
              trackingCode: s.trackingCode,
              status: s.status,
              origin: s.origin,
              destination: s.destination,
              etaDate: s.estimatedDeliveryDate || s.scheduledDate || null,
              liveGpsEnabled: Boolean(s.liveGpsEnabled),
              lastGpsUpdateAt: s.lastGpsUpdateAt || null,
              hasCoordinates: typeof s.currentLat === 'number' && typeof s.currentLng === 'number',
            })),
          vehiclesTotal: vehicles.length,
          vehiclesOnlineOrMoving: vehicles.filter(
            (v) => v.operationalStatus === 'moving' || v.gpsSignalHealth === 'live',
          ).length,
          vehiclesGpsSignalLostCount: vehicles.filter(
            (v) => v.gpsSignalHealth === 'gps_signal_lost' || v.operationalStatus === 'gps_signal_lost',
          ).length,
          vehiclesOfflineCount: vehicles.filter(
            (v) => !v.gpsSignalHealth || v.gpsSignalHealth === 'offline',
          ).length,
          vehiclesSample: vehicles.slice(0, 8).map((v) => ({
            registrationNumber: v.registration,
            vehicleType: v.vehicleType,
            operationalStatus: v.operationalStatus || v.status,
            gpsSignalHealth: v.gpsSignalHealth || 'offline',
            lastSpeedKmh: v.lastSpeedKmh ?? null,
            lastGpsUpdateAt: v.lastGpsUpdateAt || null,
          })),
          activeTripsCount: vehicleTrips.filter((t) => t.status === 'active').length,
          gpsDevicesCount: gpsDevices.length,
          gpsDevicesOnlineCount: gpsDevices.filter((d) => d.connectionStatus === 'online').length,
          liveLocationsCount: liveLocations.length,
          activeGeofencesCount: geofences.filter((g) => g.active !== false).length,
          geofencesSample: geofences
            .filter((g) => g.active !== false)
            .slice(0, 6)
            .map((g) => ({ name: g.name, radiusMeters: g.radiusMeters })),
          recentSecurityAlertsCount: securityAuditLogs.filter(
            (l) => l.severity === 'high' || l.severity === 'critical',
          ).length,
          satelliteImageryNote:
            'Satellite imagery (Esri World Imagery / NASA GIBS VIIRS) provides geographic/environmental context only and does NOT report live vehicle coordinates.',
        };
      })(),
    };
  }

  app.post('/api/notifications/generate-daily', async (req: Request, res: Response) => {
    const reqStart = Date.now();
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Authentication required to generate daily business reports.' });
        return;
      }

      const token = authHeader.slice(7).trim();
      const verifiedAccount = await verifyFirebaseIdToken(token);
      if (!verifiedAccount) {
        res.status(401).json({ error: 'Invalid or expired authentication token.' });
        return;
      }
      if (verifiedAccount.disabled) {
        res.status(403).json({ error: 'Account has been disabled.' });
        return;
      }
      if (!verifiedAccount.emailVerified) {
        res.status(403).json({ error: 'Please verify your email address before generating daily reports.' });
        return;
      }

      const parsedBody = generateDailyRequestSchema.safeParse(req.body);
      if (!parsedBody.success) {
        res.status(400).json({ error: 'Invalid or missing business metrics payload.' });
        return;
      }

      const body = parsedBody.data as unknown as {
        language?: string;
        metrics?: ComputedDailyReportMetrics;
      };

      const metrics = body.metrics;
      if (!metrics || !metrics.businessId || !metrics.businessName) {
        res.status(400).json({ error: 'Missing grounded business metrics.' });
        return;
      }

      if (metrics.ownerId !== verifiedAccount.uid) {
        const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || '(default)');
        const projectEnc = encodeURIComponent(firebaseConfig.projectId);
        const firestoreBase = `https://firestore.googleapis.com/v1/projects/${projectEnc}/databases/${dbId}`;
        const memberAccess = await verifyBusinessMemberPermission(
          firestoreBase,
          token,
          verifiedAccount.uid,
          metrics.businessId,
          'reports',
        );
        if (memberAccess.ok === false || memberAccess.ownerId !== metrics.ownerId) {
          const isUnavailable = memberAccess.ok === false && memberAccess.status === 503;
          res.status(isUnavailable ? 503 : 403).json({
            errorCode: isUnavailable ? 'FIREBASE_ERROR' : 'BUSINESS_ACCESS_DENIED',
            error: isUnavailable
              ? memberAccess.error
              : 'Forbidden: Reports can only be generated for an authorized business.',
          });
          return;
        }
      }

      const langCode = body.language && LANGUAGE_NAMES[body.language] ? body.language : 'en';
      const result = await generateGroundedDailyInsights(
        metrics,
        langCode,
        computeRemainingAiBudget(reqStart),
      );

      res.json({
        aiInsights: result.aiInsights,
        model: result.model,
        language: langCode,
        generatedAt: new Date().toISOString(),
      });
    } catch (error) {
      console.error('Daily Notification Report Error:', error);
      const { statusCode, message } = formatGeminiErrorResponse(
        error,
        'Unable to generate daily business report right now.',
      );
      res.status(statusCode).json({ error: message });
    }
  });

  app.post('/api/alerts/advise', async (req: Request, res: Response) => {
    const reqStart = Date.now();
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Authentication required for Smart Alert advice.' });
        return;
      }

      const token = authHeader.slice(7).trim();
      const verifiedAccount = await verifyFirebaseIdToken(token);
      if (!verifiedAccount) {
        res.status(401).json({ error: 'Invalid or expired authentication token.' });
        return;
      }
      if (verifiedAccount.disabled || !verifiedAccount.emailVerified) {
        res.status(403).json({ error: 'Verified active account required.' });
        return;
      }

      const parsedBody = smartAlertAdviseSchema.safeParse(req.body);
      if (!parsedBody.success) {
        res.status(400).json({ error: 'Invalid Smart Alert analysis payload.' });
        return;
      }

      const body = parsedBody.data;
      if (body.ownerId !== verifiedAccount.uid) {
        const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || '(default)');
        const projectEnc = encodeURIComponent(firebaseConfig.projectId);
        const firestoreBase = `https://firestore.googleapis.com/v1/projects/${projectEnc}/databases/${dbId}`;
        const memberAccess = await verifyBusinessMemberPermission(
          firestoreBase,
          token,
          verifiedAccount.uid,
          body.businessId,
        );
        if (memberAccess.ok === false || memberAccess.ownerId !== body.ownerId) {
          const isUnavailable = memberAccess.ok === false && memberAccess.status === 503;
          res.status(isUnavailable ? 503 : 403).json({
            errorCode: isUnavailable ? 'FIREBASE_ERROR' : 'BUSINESS_ACCESS_DENIED',
            error: isUnavailable
              ? memberAccess.error
              : 'Forbidden: Alert advisor can only analyze an authorized business.',
          });
          return;
        }
      }

      const langCode = body.language && LANGUAGE_NAMES[body.language] ? body.language : 'en';
      const isSw = langCode === 'sw';
      const currency = (body.currency || 'TZS').trim().slice(0, 8);
      const snapshot = body.snapshot as Record<string, unknown>;
      const counts = (snapshot.countsBySeverity || {}) as Record<string, number>;
      const debtPortfolio = (snapshot.debtPortfolio || {}) as Record<string, unknown>;
      const unifiedDebtMetrics = (snapshot.unifiedDebtMetrics || {}) as Record<string, unknown>;
      const debtReminders = Array.isArray(snapshot.debtReminders)
        ? (snapshot.debtReminders as Array<Record<string, unknown>>)
        : [];
      const obligations = (snapshot.obligationsSummary || {}) as Record<string, unknown>;
      const lowStockCount = Number(snapshot.lowStockCount || 0);
      const expiringCount = Number(snapshot.expiringCount || 0);
      const overdueDebtAmt = Number(unifiedDebtMetrics.overdueAmount ?? debtPortfolio.overdueAmount ?? 0);
      const totalDebtAmt = Number(unifiedDebtMetrics.totalCustomerDebts ?? debtPortfolio.totalCustomerDebts ?? 0);
      const totalBusinessDebtAmt = Number(unifiedDebtMetrics.totalBusinessDebts || 0);
      const overdueObligAmt = Number(obligations.overdueAmount || 0);

      const deterministicFallback = () => {
        const criticalCount = Number(counts.critical || 0);
        const warningCount = Number(counts.warning || 0);
        const riskLevel: 'high' | 'medium' | 'low' =
          criticalCount > 0 || overdueDebtAmt > 0 || overdueObligAmt > 0
            ? 'high'
            : warningCount > 0 || lowStockCount > 0 || expiringCount > 0 || totalBusinessDebtAmt > 0
              ? 'medium'
              : 'low';

        const actions: string[] = [];
        for (const rem of debtReminders.slice(0, 2)) {
          const msg = typeof rem.message === 'string' ? rem.message.trim() : '';
          if (msg) actions.push(msg);
        }
        if (overdueDebtAmt > 0 && actions.length === 0) {
          actions.push(
            isSw
              ? `Fuatilia madeni yaliyochelewa ya wateja (${overdueDebtAmt.toLocaleString()} ${currency}) leo.`
              : `Follow up overdue customer receivables (${overdueDebtAmt.toLocaleString()} ${currency}) today.`,
          );
        }
        if (overdueObligAmt > 0 || totalBusinessDebtAmt > 0) {
          const payAmt = overdueObligAmt > 0 ? overdueObligAmt : totalBusinessDebtAmt;
          actions.push(
            isSw
              ? `Kagua madeni ya biashara yanayopaswa kulipwa (${payAmt.toLocaleString()} ${currency}) kuepuka faini.`
              : `Review business debt obligations (${payAmt.toLocaleString()} ${currency}) to avoid late penalties.`,
          );
        }
        if (expiringCount > 0) {
          actions.push(
            isSw
              ? `Panga ofa au mauzo ya haraka kwa bidhaa ${expiringCount} zinazokaribia kuisha muda.`
              : `Run targeted discounts or bundle offers for ${expiringCount} expiring product(s).`,
          );
        }
        if (lowStockCount > 0) {
          actions.push(
            isSw
              ? `Agiza stoo mpya kwa bidhaa ${lowStockCount} zenye akiba ndogo.`
              : `Create replenishment purchase orders for ${lowStockCount} low-stock item(s).`,
          );
        }
        if (actions.length === 0) {
          actions.push(
            isSw
              ? 'Endelea kufuatilia mauzo ya kila siku, stoo, na makusanyo ya wateja.'
              : 'Continue logging daily sales, inventory checks, and customer collections consistently.',
          );
        }

        const summary = body.focusAlert
          ? isSw
            ? `${body.focusAlert.title}: ${body.focusAlert.message} Kagua kumbukumbu za ${body.businessName} na utekeleze hatua za kipaumbele hapa chini.`
            : `${body.focusAlert.title}: ${body.focusAlert.message} Review ${body.businessName} records and execute the prioritized actions below.`
          : isSw
            ? `Kwa ${body.businessName}: Kuna tahadhari ${criticalCount} za dharura, madeni ya wateja ya ${totalDebtAmt.toLocaleString()} ${currency}, na madeni ya biashara ya ${totalBusinessDebtAmt.toLocaleString()} ${currency}. Zingatia vipaumbele vifuatavyo.`
            : `For ${body.businessName}: There are ${criticalCount} critical alert(s), ${totalDebtAmt.toLocaleString()} ${currency} in customer receivables, and ${totalBusinessDebtAmt.toLocaleString()} ${currency} in business debts.`;

        return {
          summary,
          immediateActions: actions.slice(0, 4),
          riskLevel,
          model: 'deterministic-smart-alerts-engine',
        };
      };

      if (getResolvedGeminiApiKeys().length === 0) {
        res.json(deterministicFallback());
        return;
      }

      const targetLangName = LANGUAGE_NAMES[langCode] || 'English';
      const systemInstruction = [
        'You are NEXORA AI Smart Business Alerts Advisor.',
        `Respond strictly in ${targetLangName}.`,
        'RULES:',
        '1. Use ONLY exact numbers, product names, customer names, and dates present in the provided JSON snapshot.',
        '2. NEVER invent missing values, fake bills, or unverified metrics.',
        '3. Provide clear, practical, executive actions prioritized by cashflow and operational urgency.',
        '4. Output strictly valid JSON matching the requested schema.',
      ].join('\n');

      const prompt = [
        `Business: ${body.businessName} (${currency})`,
        body.focusAlert ? `Focused Alert:\n${JSON.stringify(body.focusAlert)}` : '',
        `Verified Snapshot:\n${JSON.stringify(snapshot).slice(0, 9000)}`,
      ]
        .filter(Boolean)
        .join('\n\n');

      try {
        const aiRes = await runGeminiGenerateContent(
          {
            model: 'gemini-4-hydrogen',
            contents: prompt,
            config: {
              systemInstruction,
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  summary: { type: Type.STRING },
                  immediateActions: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  riskLevel: { type: Type.STRING, enum: ['high', 'medium', 'low'] },
                },
                required: ['summary', 'immediateActions', 'riskLevel'],
              },
            },
          },
          { totalBudgetMs: computeRemainingAiBudget(reqStart) },
        );
        const parsed = parseGeminiJsonPayload<{
          summary?: string;
          immediateActions?: string[];
          riskLevel?: string;
        }>((aiRes.text || '').trim());
        if (!parsed.summary || !Array.isArray(parsed.immediateActions) || parsed.immediateActions.length === 0) {
          res.json(deterministicFallback());
          return;
        }
        const riskLevel =
          parsed.riskLevel === 'high' || parsed.riskLevel === 'low' ? parsed.riskLevel : 'medium';
        res.json({
          summary: String(parsed.summary).slice(0, 1200),
          immediateActions: parsed.immediateActions.map((s) => String(s).slice(0, 300)).slice(0, 5),
          riskLevel,
          model: 'gemini-4-hydrogen',
        });
      } catch (aiErr) {
        const formatted = formatGeminiErrorResponse(aiErr, 'Fallback activated');
        console.warn(
          `[NEXORA Smart Alerts AI] Using deterministic fallback (${formatted.statusCode}/${formatted.errorCode}): ${formatted.message}`,
        );
        res.json(deterministicFallback());
      }
    } catch (error) {
      console.error('Smart Alert AI Advisor Error:', error);
      res.status(500).json({ error: 'Unable to analyze smart alert right now.' });
    }
  });

  const handleCronRun = async (req: Request, res: Response) => {
    const cronSecret = process.env.CRON_SECRET?.trim();
    const authHeader = req.headers.authorization || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

    let authorized = false;
    if (cronSecret && bearer && timingSafeSecretEqual(bearer, cronSecret)) {
      authorized = true;
    } else if (!cronSecret) {
      const adminCheck = await verifyAdminAccount(authHeader);
      if (adminCheck.ok) {
        authorized = true;
      }
    }

    if (!authorized) {
      res.status(401).json({ error: 'Unauthorized: Valid CRON_SECRET or admin Bearer token required.' });
      return;
    }

    const saJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
    if (!saJson) {
      res.json({
        ok: true,
        mode: 'cloud_functions_primary',
        processed: 0,
        message:
          'FIREBASE_SERVICE_ACCOUNT_JSON is not set on this Node host; scheduled automation runs via Firebase Cloud Functions.',
        checkedAt: new Date().toISOString(),
      });
      return;
    }

    const accessToken = await mintGoogleServiceAccessToken(saJson);
    if (!accessToken) {
      res.status(500).json({ error: 'Failed to authenticate Firebase Admin service account.' });
      return;
    }

    try {
      const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || '(default)');
      const baseDocPath = `projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId || '(default)'}/documents`;

      const runStructuredQuery = async (
        structuredQuery: Record<string, unknown>,
        parentSubpath = '',
      ) => {
        const cleanParent = parentSubpath ? `/${parentSubpath.replace(/^\/+/, '')}` : '';
        const targetQueryUrl = `https://firestore.googleapis.com/v1/${baseDocPath}${cleanParent}:runQuery`;
        const r = await fetch(targetQueryUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ structuredQuery }),
        });
        if (!r.ok) return [] as Array<{ id: string; data: Record<string, unknown> }>;
        const rows = (await r.json()) as Array<{
          document?: { name?: string; fields?: Record<string, Record<string, unknown>> };
        }>;
        return rows
          .filter((row) => row.document?.name)
          .map((row) => ({
            id: row.document!.name!.split('/').pop() || '',
            data: decodeFirestoreFields(row.document!.fields),
          }));
      };

      const getSingleDoc = async (collectionId: string, docId: string) => {
        const r = await fetch(
          `https://firestore.googleapis.com/v1/${baseDocPath}/${encodeURIComponent(collectionId)}/${encodeURIComponent(docId)}`,
          {
            method: 'GET',
            headers: {
              Authorization: `Bearer ${accessToken}`,
            },
          },
        );
        if (!r.ok) return null;
        const docJson = (await r.json()) as { fields?: Record<string, Record<string, unknown>> };
        return decodeFirestoreFields(docJson.fields);
      };

      const commitWritesChunked = async (allWrites: Array<Record<string, unknown>>) => {
        if (allWrites.length === 0) return true;
        for (let i = 0; i < allWrites.length; i += 450) {
          const chunk = allWrites.slice(i, i + 450);
          const commitRes = await fetch(
            `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${dbId}/documents:commit`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${accessToken}`,
              },
              body: JSON.stringify({ writes: chunk }),
            },
          );
          if (!commitRes.ok) return false;
        }
        return true;
      };

      const prefsDocs = await runStructuredQuery({
        from: [{ collectionId: 'notification_preferences' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'enabled' },
            op: 'EQUAL',
            value: { booleanValue: true },
          },
        },
      });

      const now = new Date();
      let processed = 0;
      let pushesSent = 0;

      for (const prefItem of prefsDocs) {
        const pref = prefItem.data;
        const ownerId = String(pref.ownerId || '');
        const businessId = String(pref.businessId || '');
        const timezone = String(pref.timezone || DEFAULT_TIMEZONE);
        const preferredTime = String(pref.preferredTime || DEFAULT_DAILY_NOTIFICATION_TIME);
        const lastSentDate = typeof pref.lastSentDate === 'string' ? pref.lastSentDate : undefined;
        const morningCheck = isDailySlotDue({
          enabled: pref.morningEnabled !== false,
          targetTime: typeof pref.morningTime === 'string' ? pref.morningTime : DEFAULT_MORNING_TIME,
          defaultTime: DEFAULT_MORNING_TIME,
          timezone,
          lastSentDate: typeof pref.lastMorningSentDate === 'string' ? pref.lastMorningSentDate : undefined,
          now,
        });
        const eveningCheck = isDailySlotDue({
          enabled: pref.eveningEnabled !== false,
          targetTime: typeof pref.eveningTime === 'string' ? pref.eveningTime : DEFAULT_EVENING_TIME,
          defaultTime: DEFAULT_EVENING_TIME,
          timezone,
          lastSentDate: typeof pref.lastEveningSentDate === 'string' ? pref.lastEveningSentDate : undefined,
          now,
        });
        const dailyDue = isScheduleDue(preferredTime, timezone, lastSentDate, now);

        if (!ownerId || !businessId || (!dailyDue && !morningCheck.due && !eveningCheck.due)) {
          continue;
        }

        const [ownerDoc, bizDoc] = await Promise.all([
          getSingleDoc('users', ownerId),
          getSingleDoc('businesses', businessId),
        ]);
        if (ownerDoc && ownerDoc.accountStatus === 'suspended') {
          continue;
        }
        if (!bizDoc || String(bizDoc.ownerId || '') !== ownerId) {
          continue;
        }

        const effectiveTimezone = String(pref.timezone || bizDoc.timezone || DEFAULT_TIMEZONE);
        const effectiveCurrency = String(bizDoc.currency || pref.currency || 'USD') as SupportedCurrency;
        const effectiveLang = normalizePushLanguage(pref.language || bizDoc.language) as SupportedLanguage;
        const effectiveBizName = String(bizDoc.name || pref.businessName || 'NEXORA Business');
        const quietHours =
          pref.quietHours && typeof pref.quietHours === 'object'
            ? (pref.quietHours as QuietHoursConfig)
            : undefined;
        const quietActive = isQuietHoursActive(now, effectiveTimezone, quietHours);

        const ownerFilter = {
          compositeFilter: {
            op: 'AND',
            filters: [
              { fieldFilter: { field: { fieldPath: 'ownerId' }, op: 'EQUAL', value: { stringValue: ownerId } } },
              { fieldFilter: { field: { fieldPath: 'businessId' }, op: 'EQUAL', value: { stringValue: businessId } } },
            ],
          },
        };

        const [
          productsDocs,
          subSalesDocs,
          topSalesDocs,
          expensesDocs,
          incomesDocs,
          purchasesDocs,
          shipmentsDocs,
          cropsDocs,
          customersDocs,
          debtsDocs,
          debtPaymentsDocs,
          existingNotifDocs,
          stockMovementDocs,
          existingWeeklyDocs,
          ordersDocs,
        ] = await Promise.all([
          runStructuredQuery({ from: [{ collectionId: 'products' }], where: ownerFilter }),
          runStructuredQuery(
            { from: [{ collectionId: 'sales' }] },
            `businesses/${encodeURIComponent(businessId)}`,
          ),
          runStructuredQuery({ from: [{ collectionId: 'sales' }], where: ownerFilter }),
          runStructuredQuery({ from: [{ collectionId: 'expenses' }], where: ownerFilter }),
          runStructuredQuery({ from: [{ collectionId: 'incomes' }], where: ownerFilter }),
          runStructuredQuery({ from: [{ collectionId: 'purchases' }], where: ownerFilter }),
          runStructuredQuery({ from: [{ collectionId: 'shipments' }], where: ownerFilter }),
          runStructuredQuery({ from: [{ collectionId: 'crops' }], where: ownerFilter }),
          runStructuredQuery({ from: [{ collectionId: 'customers' }], where: ownerFilter }),
          runStructuredQuery({ from: [{ collectionId: 'debts' }], where: ownerFilter }),
          runStructuredQuery({ from: [{ collectionId: 'debt_payments' }], where: ownerFilter }),
          runStructuredQuery({ from: [{ collectionId: 'business_notifications' }], where: ownerFilter }),
          runStructuredQuery({ from: [{ collectionId: 'stock_movements' }], where: ownerFilter }),
          runStructuredQuery({ from: [{ collectionId: 'weekly_business_reports' }], where: ownerFilter }),
          runStructuredQuery({
            from: [{ collectionId: 'marketplace_orders' }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'sellerBusinessId' },
                op: 'EQUAL',
                value: { stringValue: businessId },
              },
            },
          }),
        ]);

        const mergedSales = mergeSalesRecords(
          subSalesDocs.map((d) => ({ ...(d.data as unknown as Sale), id: String(d.data.id || d.id) })),
          topSalesDocs.map((d) => ({ ...(d.data as unknown as Sale), id: String(d.data.id || d.id) })),
        );

        const metrics = computeDailyBusinessMetrics({
          businessId,
          businessName: effectiveBizName,
          ownerId,
          currency: effectiveCurrency,
          timezone: effectiveTimezone,
          products: productsDocs.map((d) => d.data as unknown as Parameters<typeof computeDailyBusinessMetrics>[0]['products'][number]),
          sales: mergedSales as unknown as Parameters<typeof computeDailyBusinessMetrics>[0]['sales'],
          expenses: expensesDocs.map((d) => d.data as unknown as Parameters<typeof computeDailyBusinessMetrics>[0]['expenses'][number]),
          incomes: incomesDocs.map((d) => d.data as unknown as NonNullable<Parameters<typeof computeDailyBusinessMetrics>[0]['incomes']>[number]),
          purchases: purchasesDocs.map((d) => d.data as unknown as NonNullable<Parameters<typeof computeDailyBusinessMetrics>[0]['purchases']>[number]),
          shipments: shipmentsDocs.map((d) => d.data as unknown as NonNullable<Parameters<typeof computeDailyBusinessMetrics>[0]['shipments']>[number]),
          crops: cropsDocs.map((d) => d.data as unknown as NonNullable<Parameters<typeof computeDailyBusinessMetrics>[0]['crops']>[number]),
        });

        const { aiInsights, model } = await generateGroundedDailyInsights(metrics, effectiveLang);
        const dateCompact = metrics.reportDate.replace(/-/g, '');
        const reportId = `rep_${businessId}_${dateCompact}`;

        const latestReportObj: DailyBusinessReport = {
          id: reportId,
          businessId,
          ownerId,
          reportDate: metrics.reportDate,
          reportPeriod: metrics.reportPeriod,
          timezone: metrics.timezone,
          currency: effectiveCurrency,
          totalDailySales: metrics.totalDailySales,
          salesCount: metrics.salesCount,
          otherDailyIncome: metrics.otherDailyIncome,
          dailyCogs: metrics.dailyCogs,
          totalDailyExpenses: metrics.totalDailyExpenses,
          expensesCount: metrics.expensesCount,
          dailyProfitOrLoss: metrics.dailyProfitOrLoss,
          previousDaySummary: metrics.previousDaySummary,
          productsSold: metrics.productsSold.slice(0, 50),
          lowStockProducts: metrics.lowStockProducts.slice(0, 50),
          totalRemainingStockUnits: metrics.totalRemainingStockUnits,
          availableStockValue: metrics.availableStockValue,
          productsWithCostCount: metrics.productsWithCostCount,
          hasReliableStockCostData: metrics.hasReliableStockCostData,
          activeProductCount: metrics.activeProductCount,
          outOfStockCount: metrics.outOfStockCount,
          baselineDailyExpenseAvg: metrics.baselineDailyExpenseAvg,
          expenseChangePct: metrics.expenseChangePct,
          outstandingDebts: metrics.outstandingDebts,
          unpaidSalesCount: metrics.unpaidSalesCount,
          stockForecastSummary: metrics.stockForecastSummary,
          importantChanges: metrics.importantChanges.slice(0, 15),
          aiInsights,
          model,
          generationSource: 'scheduled_cron',
        };

        const smartEval = evaluateSmartBusinessAlerts({
          business: {
            ...(bizDoc as unknown as Business),
            id: businessId,
            ownerId,
            name: effectiveBizName,
            currency: effectiveCurrency,
            timezone: effectiveTimezone,
          },
          ownerId,
          products: productsDocs.map((d) => d.data as unknown as Product),
          sales: mergedSales,
          debts: debtsDocs.map((d) => d.data as unknown as DebtRecord),
          debtPayments: debtPaymentsDocs.map((d) => d.data as unknown as DebtPaymentRecord),
          purchases: purchasesDocs.map((d) => d.data as unknown as Purchase),
          expenses: expensesDocs.map((d) => d.data as unknown as Expense),
          incomes: incomesDocs.map((d) => d.data as unknown as Income),
          shipments: shipmentsDocs.map((d) => d.data as unknown as Shipment),
          customers: customersDocs.map((d) => d.data as unknown as Customer),
          latestReport: latestReportObj,
          preferences: pref as unknown as NotificationPreferences,
          language: effectiveLang,
          now,
        });

        const existingNotifs = existingNotifDocs.map((d) => ({
          ...(d.data as unknown as BusinessNotification),
          id: String(d.data.id || d.id),
        }));

        const reconcilePlan = reconcileSmartAlerts({
          businessId,
          candidates: smartEval.alerts,
          existing: existingNotifs,
          nowIso: now.toISOString(),
        });

        const existingNotifMap = new Map(existingNotifs.map((n) => [n.id, n]));
        const writes: Array<Record<string, unknown>> = [
          {
            update: {
              name: `${baseDocPath}/daily_business_reports/${reportId}`,
              fields: (
                toFirestoreValue({
                  id: reportId,
                  businessId,
                  ownerId,
                  reportDate: metrics.reportDate,
                  reportPeriod: metrics.reportPeriod,
                  timezone: metrics.timezone,
                  currency: metrics.currency,
                  totalDailySales: metrics.totalDailySales,
                  salesCount: metrics.salesCount,
                  otherDailyIncome: metrics.otherDailyIncome,
                  dailyCogs: metrics.dailyCogs,
                  totalDailyExpenses: metrics.totalDailyExpenses,
                  expensesCount: metrics.expensesCount,
                  dailyProfitOrLoss: metrics.dailyProfitOrLoss,
                  previousDaySummary: metrics.previousDaySummary,
                  productsSold: metrics.productsSold.slice(0, 50),
                  lowStockProducts: metrics.lowStockProducts.slice(0, 50),
                  totalRemainingStockUnits: metrics.totalRemainingStockUnits,
                  availableStockValue: metrics.availableStockValue,
                  productsWithCostCount: metrics.productsWithCostCount,
                  hasReliableStockCostData: metrics.hasReliableStockCostData,
                  activeProductCount: metrics.activeProductCount,
                  outOfStockCount: metrics.outOfStockCount,
                  baselineDailyExpenseAvg: metrics.baselineDailyExpenseAvg,
                  expenseChangePct: metrics.expenseChangePct,
                  outstandingDebts: metrics.outstandingDebts,
                  unpaidSalesCount: metrics.unpaidSalesCount,
                  debtSummary: {
                    ...metrics.debtSummary,
                    alerts: metrics.debtSummary.alerts.slice(0, 30),
                  },
                  stockForecasts: metrics.stockForecasts.slice(0, 50),
                  slowMovingProducts: metrics.slowMovingProducts.slice(0, 30),
                  stockForecastSummary: metrics.stockForecastSummary,
                  importantChanges: metrics.importantChanges.slice(0, 15),
                  aiInsights,
                  model,
                  generationSource: 'scheduled_cron',
                }).mapValue as { fields: Record<string, unknown> }
              ).fields,
            },
            updateTransforms: [
              { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
              { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
            ],
          },
          {
            update: {
              name: `${baseDocPath}/notification_preferences/${prefItem.id}`,
              fields: {
                lastSentDate: { stringValue: metrics.reportDate },
              },
            },
            updateMask: { fieldPaths: ['lastSentDate'] },
            updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
          },
        ];

        const appendSmartNotifWrite = (item: BusinessNotification, isNew: boolean) => {
          const payload: Record<string, unknown> = {
            id: item.id,
            ownerId,
            businessId,
            reportId: item.reportId,
            reportDate: item.reportDate,
            category: item.category,
            severity: item.severity,
            priority: item.priority,
            status: item.status || 'active',
            title: item.title.slice(0, 180),
            message: item.message.slice(0, 600),
            route: item.route,
            isRead: Boolean(item.isRead),
            pushDelivered: Boolean(item.pushDelivered),
          };
          if (item.shipmentId) payload.shipmentId = item.shipmentId;
          if (item.reportPeriod) payload.reportPeriod = item.reportPeriod;
          if (item.relatedEntityType) payload.relatedEntityType = item.relatedEntityType;
          if (item.relatedEntityId) payload.relatedEntityId = item.relatedEntityId;
          if (item.businessName) payload.businessName = item.businessName;
          if (item.recommendedAction) payload.recommendedAction = item.recommendedAction.slice(0, 400);
          if (item.fingerprint) payload.fingerprint = item.fingerprint.slice(0, 200);
          if (typeof item.metricValue === 'number' && Number.isFinite(item.metricValue)) {
            payload.metricValue = item.metricValue;
          }
          if (item.currency) payload.currency = item.currency;
          if (item.dueDate && item.dueDate.length >= 8) payload.dueDate = item.dueDate;

          writes.push({
            update: {
              name: `${baseDocPath}/business_notifications/${item.id}`,
              fields: (toFirestoreValue(payload).mapValue as { fields: Record<string, unknown> }).fields,
            },
            updateTransforms: [
              ...(isNew ? [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }] : []),
              { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
            ],
          });
        };

        for (const item of reconcilePlan.toCreate) {
          appendSmartNotifWrite(item, true);
        }
        for (const item of reconcilePlan.toUpdate) {
          appendSmartNotifWrite(item, false);
        }
        for (const item of reconcilePlan.toResolve) {
          writes.push({
            update: {
              name: `${baseDocPath}/business_notifications/${item.id}`,
              fields: (
                toFirestoreValue({
                  status: 'resolved',
                  resolvedAtIso: (item.resolvedAtIso || now.toISOString()).slice(0, 40),
                  resolvedBy: 'system_auto',
                }).mapValue as { fields: Record<string, unknown> }
              ).fields,
            },
            updateMask: { fieldPaths: ['status', 'resolvedAtIso', 'resolvedBy'] },
            updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
          });
        }

        // Also reconcile daily report summary notifications preserving prior isRead & pushDelivered
        const categories = (pref.categories as {
          dailySummary: boolean;
          salesReports: boolean;
          lowStock: boolean;
          expenseAlerts: boolean;
          payments: boolean;
        }) || {
          dailySummary: true,
          salesReports: true,
          lowStock: true,
          expenseAlerts: true,
          payments: true,
        };
        const dailyNotifs = buildNotificationPayloadsFromReport(
          metrics,
          reportId,
          categories,
          effectiveLang,
          now,
        ).filter((n) => n.category === 'daily_summary');

        for (const notif of dailyNotifs) {
          const prev = existingNotifMap.get(notif.id);
          writes.push({
            update: {
              name: `${baseDocPath}/business_notifications/${notif.id}`,
              fields: (
                toFirestoreValue({
                  id: notif.id,
                  ownerId,
                  businessId,
                  reportId,
                  reportDate: metrics.reportDate,
                  reportPeriod: notif.reportPeriod,
                  category: notif.category,
                  severity: notif.severity,
                  priority: notif.priority,
                  status: prev?.status || 'active',
                  title: notif.title.slice(0, 180),
                  message: notif.message.slice(0, 600),
                  route: notif.route,
                  isRead: Boolean(prev?.isRead),
                  pushDelivered: Boolean(prev?.pushDelivered),
                }).mapValue as { fields: Record<string, unknown> }
              ).fields,
            },
            updateTransforms: [
              ...(!prev ? [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }] : []),
              { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
            ],
          });
        }

        // Automatic Weekly Business Cycle Closing (Monday 00:00 – Sunday 23:59 Africa/Dar_es_Salaam)
        const weeklyTimezone = resolveWeeklyCycleTimezone(effectiveTimezone);
        const bizProductsList = productsDocs.map((d) => ({
          ...(d.data as unknown as Product),
          id: String(d.data.id || d.id),
        }));
        const bizExpensesList = expensesDocs.map((d) => ({
          ...(d.data as unknown as Expense),
          id: String(d.data.id || d.id),
        }));
        const bizIncomesList = incomesDocs.map((d) => ({
          ...(d.data as unknown as Income),
          id: String(d.data.id || d.id),
        }));
        const bizPurchasesList = purchasesDocs.map((d) => ({
          ...(d.data as unknown as Purchase),
          id: String(d.data.id || d.id),
        }));
        const bizDebtsList = debtsDocs.map((d) => ({
          ...(d.data as unknown as DebtRecord),
          id: String(d.data.id || d.id),
        }));
        const bizDebtPaymentsList = debtPaymentsDocs.map((d) => ({
          ...(d.data as unknown as DebtPaymentRecord),
          id: String(d.data.id || d.id),
        }));
        const bizStockMovementsList = stockMovementDocs.map((d) => ({
          ...(d.data as unknown as StockMovementRecord),
          id: String(d.data.id || d.id),
        }));
        const existingClosedWeekly = existingWeeklyDocs
          .map((d) => ({
            ...(d.data as unknown as WeeklyBusinessReport),
            id: String(d.data.id || d.id),
          }))
          .filter((r) => r.status === 'closed');

        const weeklyDiscovery = findWeeksNeedingClosureOrSync({
          businessId,
          businessCreatedAt: bizDoc.createdAt,
          sales: mergedSales,
          expenses: bizExpensesList,
          incomes: bizIncomesList,
          purchases: bizPurchasesList,
          debtPayments: bizDebtPaymentsList,
          stockMovements: bizStockMovementsList,
          existingClosedReports: existingClosedWeekly,
          referenceDate: now,
          timezone: weeklyTimezone,
          maxCatchupWeeks: 8,
        });

        const weeklyByStart = new Map(existingClosedWeekly.map((r) => [r.weekStartDate, r]));
        for (const weekStartDate of [...weeklyDiscovery.missingWeekStarts].sort((a, b) => a.localeCompare(b))) {
          const prevWeekStart = addDaysToIsoDate(weekStartDate, -7);
          const prevWeekly = weeklyByStart.get(prevWeekStart) || null;
          const computedWeekly = computeWeeklyBusinessReport({
            businessId,
            ownerId,
            businessName: effectiveBizName,
            currency: effectiveCurrency,
            timezone: weeklyTimezone,
            weekStartDate,
            status: 'closed',
            generationSource: 'scheduled_cron',
            sales: mergedSales,
            expenses: bizExpensesList,
            incomes: bizIncomesList,
            purchases: bizPurchasesList,
            products: bizProductsList,
            debts: bizDebtsList,
            debtPayments: bizDebtPaymentsList,
            stockMovements: bizStockMovementsList,
            previousWeekReport: prevWeekly,
            closedAtIso: now.toISOString(),
            syncRevision: 1,
          });
          computedWeekly.aiInsights = buildFallbackWeeklyAiAnalysis(
            computedWeekly,
            effectiveLang === 'sw' || effectiveLang === 'fr' ? effectiveLang : 'en',
          );
          weeklyByStart.set(weekStartDate, computedWeekly);
          const wDocId = buildWeeklyReportDocId(businessId, weekStartDate);
          writes.push({
            update: {
              name: `${baseDocPath}/weekly_business_reports/${wDocId}`,
              fields: (toFirestoreValue(computedWeekly).mapValue as { fields: Record<string, unknown> }).fields,
            },
            updateTransforms: [
              { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
              { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
            ],
          });

          const weekNotifId = `notif_${businessId}_weekly_${weekStartDate.replace(/-/g, '')}`;
          if (!existingNotifMap.has(weekNotifId)) {
            const wTitle =
              effectiveLang === 'sw'
                ? `Ripoti ya Wiki Imefungwa (${computedWeekly.weekStartDate} – ${computedWeekly.weekEndDate})`
                : effectiveLang === 'fr'
                  ? `Rapport hebdomadaire clôturé (${computedWeekly.weekStartDate} – ${computedWeekly.weekEndDate})`
                  : `Weekly Report Closed (${computedWeekly.weekStartDate} – ${computedWeekly.weekEndDate})`;
            const fmtWeeklyMoney = (amt: number, cur: string) =>
              `${cur} ${Math.round(Number(amt) || 0).toLocaleString('en-US')}`;
            const wMsg =
              effectiveLang === 'sw'
                ? `${effectiveBizName}: Mauzo ${fmtWeeklyMoney(computedWeekly.totalSales, effectiveCurrency)}, Matumizi ${fmtWeeklyMoney(computedWeekly.totalExpenses, effectiveCurrency)}, Faida ${fmtWeeklyMoney(computedWeekly.netProfit, effectiveCurrency)}.`
                : effectiveLang === 'fr'
                  ? `${effectiveBizName} : Ventes ${fmtWeeklyMoney(computedWeekly.totalSales, effectiveCurrency)}, Dépenses ${fmtWeeklyMoney(computedWeekly.totalExpenses, effectiveCurrency)}, Bénéfice net ${fmtWeeklyMoney(computedWeekly.netProfit, effectiveCurrency)}.`
                  : `${effectiveBizName}: Sales ${fmtWeeklyMoney(computedWeekly.totalSales, effectiveCurrency)}, Expenses ${fmtWeeklyMoney(computedWeekly.totalExpenses, effectiveCurrency)}, Net Profit ${fmtWeeklyMoney(computedWeekly.netProfit, effectiveCurrency)}.`;
            writes.push({
              update: {
                name: `${baseDocPath}/business_notifications/${weekNotifId}`,
                fields: (
                  toFirestoreValue({
                    id: weekNotifId,
                    ownerId,
                    businessId,
                    businessName: effectiveBizName,
                    reportId: wDocId,
                    reportDate: metrics.reportDate,
                    reportPeriod: `${computedWeekly.weekStartDate} – ${computedWeekly.weekEndDate}`,
                    category: 'business_report',
                    severity: computedWeekly.netProfit < 0 ? 'warning' : 'info',
                    priority: computedWeekly.netProfit < 0 ? 'medium' : 'low',
                    status: 'active',
                    title: wTitle.slice(0, 180),
                    message: wMsg.slice(0, 600),
                    route: '/reports?section=weekly',
                    isRead: false,
                    pushDelivered: false,
                  }).mapValue as { fields: Record<string, unknown> }
                ).fields,
              },
              updateTransforms: [
                { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
                { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
              ],
            });
          }
        }

        // Build real-data Morning (07:00 default) & Evening (20:00 default) briefings idempotently
        const localClock = getLocalClockParts(now, effectiveTimezone);
        const yesterdayKey = shiftIsoDate(localClock.dateKey, -1);
        const extractLocalDateKey = (rawVal: unknown): string => {
          const s = typeof rawVal === 'string' ? rawVal.trim() : '';
          if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
          if (!s) return '';
          const parsed = new Date(s);
          if (Number.isNaN(parsed.getTime())) return '';
          return getLocalClockParts(parsed, effectiveTimezone).dateKey;
        };

        const activeDebts = bizDebtsList.filter((d) => {
          const rem = Number(d.remainingBalance ?? 0);
          return d.status !== 'paid' && rem > 0.005;
        });
        const outstandingDebtTotal = activeDebts.reduce(
          (acc, d) => acc + Number(d.remainingBalance ?? 0),
          0,
        );
        const reminderWindowDate = shiftIsoDate(
          localClock.dateKey,
          Math.max(1, Number(pref.paymentReminderDays ?? 3)),
        );
        const overdueDebtsCount = activeDebts.filter(
          (d) => typeof d.dueDate === 'string' && d.dueDate.length >= 10 && d.dueDate.slice(0, 10) < localClock.dateKey,
        ).length;
        const approachingDebtsCount = activeDebts.filter(
          (d) =>
            typeof d.dueDate === 'string' &&
            d.dueDate.length >= 10 &&
            d.dueDate.slice(0, 10) >= localClock.dateKey &&
            d.dueDate.slice(0, 10) <= reminderWindowDate,
        ).length;
        const pendingOrdersCount = ordersDocs.filter((o) => {
          const st = String(o.data.status || '').toLowerCase();
          return st === 'pending' || st === 'new' || st === 'awaiting_confirmation' || st === 'processing';
        }).length;
        const ordersTodayCount = ordersDocs.filter(
          (o) => extractLocalDateKey(o.data.createdAt || o.data.orderDate) === localClock.dateKey,
        ).length;
        const activeShipmentsCount = shipmentsDocs.filter((s) => {
          const st = String(s.data.status || '').toLowerCase();
          return st !== 'delivered' && st !== 'cancelled' && st !== 'returned';
        }).length;
        const delayedShipmentsCount = shipmentsDocs.filter((s) => {
          const st = String(s.data.status || '').toLowerCase();
          return st === 'delayed' || st === 'exception' || st === 'failed_delivery';
        }).length;
        const shipmentsUpdatedToday = shipmentsDocs.filter(
          (s) => extractLocalDateKey(s.data.updatedAt || s.data.createdAt) === localClock.dateKey,
        ).length;
        const stockMovementsToday = bizStockMovementsList.filter(
          (m) => extractLocalDateKey((m as { createdAt?: unknown; date?: unknown }).date || (m as { createdAt?: unknown }).createdAt) === localClock.dateKey,
        ).length;
        const debtPaymentsToday = bizDebtPaymentsList.filter(
          (p) => extractLocalDateKey((p as { paymentDate?: unknown; createdAt?: unknown }).paymentDate || (p as { createdAt?: unknown }).createdAt) === localClock.dateKey,
        );
        const debtPaymentsReceivedToday = debtPaymentsToday.reduce(
          (acc, p) => acc + Number((p as { amount?: unknown }).amount || 0),
          0,
        );
        const prevSalesItems = mergedSales.filter(
          (s) => extractLocalDateKey(s.saleDate || s.createdAt) === yesterdayKey,
        );
        const todaySalesItems = mergedSales.filter(
          (s) => extractLocalDateKey(s.saleDate || s.createdAt) === localClock.dateKey,
        );
        const todayExpensesItems = bizExpensesList.filter(
          (e) => extractLocalDateKey(e.expenseDate || e.createdAt) === localClock.dateKey,
        );

        const briefingPushCandidates: Array<{
          id: string;
          ownerId: string;
          businessId: string;
          businessName: string;
          reportId: string;
          reportDate: string;
          category: 'daily_summary' | 'expense_alert';
          severity: 'info' | 'warning' | 'critical';
          priority: 'low' | 'medium' | 'high';
          title: string;
          message: string;
          route: string;
          isRead: boolean;
          pushDelivered: boolean;
          pushBodyOverride: string;
          fingerprint: string;
        }> = [];
        const prefDateUpdates: Record<string, { stringValue: string }> = {};
        const prefMaskPaths: string[] = [];

        if (morningCheck.due) {
          const morningBrief = buildMorningBriefing({
            businessId,
            businessName: effectiveBizName,
            currency: effectiveCurrency,
            language: effectiveLang,
            reportDate: localClock.dateKey,
            previousDate: yesterdayKey,
            previousDaySalesTotal:
              mergedSales.length === 0
                ? null
                : prevSalesItems.reduce((acc, s) => acc + Number(s.totalAmount ?? 0), 0),
            previousDaySalesCount: prevSalesItems.length,
            outstandingDebtTotal,
            outstandingDebtCount: activeDebts.length,
            approachingDebtsCount,
            overdueDebtsCount,
            lowStockCount: metrics.lowStockProducts.length,
            outOfStockCount: metrics.outOfStockCount,
            pendingOrdersCount,
            activeShipmentsCount,
            delayedShipmentsCount,
          });
          if (!existingNotifMap.has(morningBrief.id)) {
            writes.push({
              update: {
                name: `${baseDocPath}/business_notifications/${morningBrief.id}`,
                fields: (
                  toFirestoreValue({
                    id: morningBrief.id,
                    ownerId,
                    businessId,
                    businessName: effectiveBizName,
                    reportId,
                    reportDate: morningBrief.reportDate,
                    reportPeriod: `morning:${morningBrief.reportDate}`,
                    category: morningBrief.category,
                    severity: morningBrief.severity,
                    priority: morningBrief.priority,
                    status: 'active',
                    title: morningBrief.title,
                    message: morningBrief.message,
                    route: morningBrief.route,
                    fingerprint: morningBrief.fingerprint,
                    isRead: false,
                    pushDelivered: false,
                  }).mapValue as { fields: Record<string, unknown> }
                ).fields,
              },
              updateTransforms: [
                { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
                { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
              ],
            });
            briefingPushCandidates.push({
              id: morningBrief.id,
              ownerId,
              businessId,
              businessName: effectiveBizName,
              reportId,
              reportDate: morningBrief.reportDate,
              category: 'daily_summary',
              severity: morningBrief.severity,
              priority: morningBrief.priority,
              title: morningBrief.title,
              message: morningBrief.message,
              route: morningBrief.route,
              isRead: false,
              pushDelivered: false,
              pushBodyOverride: morningBrief.pushBody,
              fingerprint: morningBrief.fingerprint,
            });
          }
          prefDateUpdates.lastMorningSentDate = { stringValue: localClock.dateKey };
          prefMaskPaths.push('lastMorningSentDate');
        }

        if (eveningCheck.due) {
          const todaySalesTotal =
            mergedSales.length === 0
              ? null
              : todaySalesItems.reduce((acc, s) => acc + Number(s.totalAmount ?? 0), 0);
          const todayExpensesTotal =
            bizExpensesList.length === 0
              ? null
              : todayExpensesItems.reduce((acc, e) => acc + Number(e.amount ?? 0), 0);
          const hasReliableTodayCost =
            todaySalesItems.length > 0 &&
            todaySalesItems.every((s) => Number(s.totalCost ?? 0) > 0);
          const todayCogs = hasReliableTodayCost
            ? todaySalesItems.reduce((acc, s) => acc + Number(s.totalCost ?? 0), 0)
            : null;
          const todayOtherIncome = bizIncomesList
            .filter((inc) => String(inc.incomeDate || '').slice(0, 10) === localClock.dateKey)
            .reduce((acc, inc) => acc + Number(inc.amount ?? 0), 0);
          const todayNetProfit =
            hasReliableTodayCost && todayCogs !== null && todaySalesTotal !== null
              ? Math.round((todaySalesTotal + todayOtherIncome - todayCogs - (todayExpensesTotal ?? 0)) * 100) / 100
              : null;
          const eveningBrief = buildEveningSummary({
            businessId,
            businessName: effectiveBizName,
            currency: effectiveCurrency,
            language: effectiveLang,
            reportDate: localClock.dateKey,
            salesTotal: todaySalesTotal,
            salesCount: todaySalesItems.length,
            expensesTotal: todayExpensesTotal,
            expensesCount: todayExpensesItems.length,
            netProfit: todayNetProfit,
            hasReliableCostData: hasReliableTodayCost,
            debtPaymentsReceivedToday,
            debtPaymentsCountToday: debtPaymentsToday.length,
            outstandingDebtTotal,
            lowStockCount: metrics.lowStockProducts.length,
            stockMovementsToday,
            ordersTodayCount,
            shipmentsUpdatedToday,
          });
          if (!existingNotifMap.has(eveningBrief.id)) {
            writes.push({
              update: {
                name: `${baseDocPath}/business_notifications/${eveningBrief.id}`,
                fields: (
                  toFirestoreValue({
                    id: eveningBrief.id,
                    ownerId,
                    businessId,
                    businessName: effectiveBizName,
                    reportId,
                    reportDate: eveningBrief.reportDate,
                    reportPeriod: `evening:${eveningBrief.reportDate}`,
                    category: eveningBrief.category,
                    severity: eveningBrief.severity,
                    priority: eveningBrief.priority,
                    status: 'active',
                    title: eveningBrief.title,
                    message: eveningBrief.message,
                    route: eveningBrief.route,
                    fingerprint: eveningBrief.fingerprint,
                    isRead: false,
                    pushDelivered: false,
                  }).mapValue as { fields: Record<string, unknown> }
                ).fields,
              },
              updateTransforms: [
                { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
                { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
              ],
            });
            briefingPushCandidates.push({
              id: eveningBrief.id,
              ownerId,
              businessId,
              businessName: effectiveBizName,
              reportId,
              reportDate: eveningBrief.reportDate,
              category: 'daily_summary',
              severity: eveningBrief.severity,
              priority: eveningBrief.priority,
              title: eveningBrief.title,
              message: eveningBrief.message,
              route: eveningBrief.route,
              isRead: false,
              pushDelivered: false,
              pushBodyOverride: eveningBrief.pushBody,
              fingerprint: eveningBrief.fingerprint,
            });
          }
          prefDateUpdates.lastEveningSentDate = { stringValue: localClock.dateKey };
          prefMaskPaths.push('lastEveningSentDate');

          // Daily expense summary push notification (respects categories.expenseAlerts)
          const expAlertsEnabled =
            !pref.categories || (pref.categories as Record<string, boolean>).expenseAlerts !== false;
          if (expAlertsEnabled) {
            const dailyExpReport = computeExpensePeriodReport(
              bizExpensesList,
              mergedSales,
              bizIncomesList,
              'daily',
              localClock.dateKey,
              effectiveTimezone,
            );
            const dailyExpNotif = buildDailyExpenseSummary({
              businessId,
              businessName: effectiveBizName,
              currency: effectiveCurrency,
              language: effectiveLang,
              reportDate: localClock.dateKey,
              operatingExpenses: dailyExpReport.operatingExpenses,
              inventoryPurchases: dailyExpReport.inventoryPurchases,
              expenseCount: dailyExpReport.expenseCount,
              topCategoryLabel: dailyExpReport.majorOperatingCategory?.category ?? null,
            });
            if (!existingNotifMap.has(dailyExpNotif.id) && dailyExpReport.expenseCount > 0) {
              writes.push({
                update: {
                  name: `${baseDocPath}/business_notifications/${dailyExpNotif.id}`,
                  fields: (
                    toFirestoreValue({
                      id: dailyExpNotif.id,
                      ownerId,
                      businessId,
                      businessName: effectiveBizName,
                      reportId,
                      reportDate: dailyExpNotif.reportDate,
                      reportPeriod: `daily_exp:${dailyExpNotif.reportDate}`,
                      category: dailyExpNotif.category,
                      severity: dailyExpNotif.severity,
                      priority: dailyExpNotif.priority,
                      status: 'active',
                      title: dailyExpNotif.title,
                      message: dailyExpNotif.message,
                      route: dailyExpNotif.route,
                      fingerprint: dailyExpNotif.fingerprint,
                      isRead: false,
                      pushDelivered: false,
                    }).mapValue as { fields: Record<string, unknown> }
                  ).fields,
                },
                updateTransforms: [
                  { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
                  { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
                ],
              });
              briefingPushCandidates.push({
                id: dailyExpNotif.id,
                ownerId,
                businessId,
                businessName: effectiveBizName,
                reportId,
                reportDate: dailyExpNotif.reportDate,
                category: dailyExpNotif.category,
                severity: dailyExpNotif.severity,
                priority: dailyExpNotif.priority,
                title: dailyExpNotif.title,
                message: dailyExpNotif.message,
                route: dailyExpNotif.route,
                isRead: false,
                pushDelivered: false,
                pushBodyOverride: dailyExpNotif.pushBody,
                fingerprint: dailyExpNotif.fingerprint,
              });
            }
          }
        }

        // Monthly expense summary push notification (sent on day 1 of local month summarizing previous month)
        const monthlyExpDue = isMonthlyExpenseSummaryDue({
          enabled:
            !pref.categories || (pref.categories as Record<string, boolean>).expenseAlerts !== false,
          timezone: effectiveTimezone,
          lastSentMonth:
            typeof pref.lastMonthlyExpenseSummaryMonth === 'string'
              ? pref.lastMonthlyExpenseSummaryMonth
              : undefined,
          now,
        });
        if (monthlyExpDue.due && !quietActive) {
          const prevAnchor = `${monthlyExpDue.prevMonthKey}-15`;
          const monthlyExpReport = computeExpensePeriodReport(
            bizExpensesList,
            mergedSales,
            bizIncomesList,
            'monthly',
            prevAnchor,
            effectiveTimezone,
          );
          const monthlyExpNotif = buildMonthlyExpenseSummary({
            businessId,
            businessName: effectiveBizName,
            currency: effectiveCurrency,
            language: effectiveLang,
            monthKey: monthlyExpDue.prevMonthKey,
            operatingExpenses: monthlyExpReport.operatingExpenses,
            inventoryPurchases: monthlyExpReport.inventoryPurchases,
            expenseCount: monthlyExpReport.expenseCount,
            topCategoryLabel: monthlyExpReport.majorOperatingCategory?.category ?? null,
            topCategoryAmount: monthlyExpReport.majorOperatingCategory?.total ?? 0,
          });
          if (!existingNotifMap.has(monthlyExpNotif.id) && monthlyExpReport.expenseCount > 0) {
            writes.push({
              update: {
                name: `${baseDocPath}/business_notifications/${monthlyExpNotif.id}`,
                fields: (
                  toFirestoreValue({
                    id: monthlyExpNotif.id,
                    ownerId,
                    businessId,
                    businessName: effectiveBizName,
                    reportId,
                    reportDate: `${monthlyExpDue.prevMonthKey}-01`,
                    reportPeriod: `monthly_exp:${monthlyExpDue.prevMonthKey}`,
                    category: monthlyExpNotif.category,
                    severity: monthlyExpNotif.severity,
                    priority: monthlyExpNotif.priority,
                    status: 'active',
                    title: monthlyExpNotif.title,
                    message: monthlyExpNotif.message,
                    route: monthlyExpNotif.route,
                    fingerprint: monthlyExpNotif.fingerprint,
                    isRead: false,
                    pushDelivered: false,
                  }).mapValue as { fields: Record<string, unknown> }
                ).fields,
              },
              updateTransforms: [
                { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
                { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
              ],
            });
            briefingPushCandidates.push({
              id: monthlyExpNotif.id,
              ownerId,
              businessId,
              businessName: effectiveBizName,
              reportId,
              reportDate: `${monthlyExpDue.prevMonthKey}-01`,
              category: monthlyExpNotif.category,
              severity: monthlyExpNotif.severity,
              priority: monthlyExpNotif.priority,
              title: monthlyExpNotif.title,
              message: monthlyExpNotif.message,
              route: monthlyExpNotif.route,
              isRead: false,
              pushDelivered: false,
              pushBodyOverride: monthlyExpNotif.pushBody,
              fingerprint: monthlyExpNotif.fingerprint,
            });
          }
          prefDateUpdates.lastMonthlyExpenseSummaryMonth = { stringValue: monthlyExpDue.prevMonthKey };
          prefMaskPaths.push('lastMonthlyExpenseSummaryMonth');
        }

        if (prefMaskPaths.length > 0) {
          writes.push({
            update: {
              name: `${baseDocPath}/notification_preferences/${prefItem.id}`,
              fields: prefDateUpdates,
            },
            updateMask: { fieldPaths: prefMaskPaths },
            updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
          });
        }

        const commitOk = await commitWritesChunked(writes);

        if (commitOk) {
          processed += 1;
          const prefCats = (pref.categories || {}) as Record<string, boolean>;
          const pushCandidates: Array<BusinessNotification & { pushBodyOverride?: string }> = [
            ...briefingPushCandidates,
            ...[...reconcilePlan.toCreate, ...reconcilePlan.toUpdate].filter(
              (n) =>
                !n.isRead &&
                !n.pushDelivered &&
                isNotificationCategoryEnabled(n.category, prefCats) &&
                (n.severity === 'critical' || n.severity === 'warning' || n.severity === 'upcoming'),
            ),
          ].slice(0, 5);

          if (pushCandidates.length === 0 && dailyNotifs[0]) {
            const prevDaily = existingNotifMap.get(dailyNotifs[0].id);
            if (
              !prevDaily?.pushDelivered &&
              !prevDaily?.isRead &&
              isNotificationCategoryEnabled(dailyNotifs[0].category, prefCats)
            ) {
              pushCandidates.push({
                id: dailyNotifs[0].id,
                ownerId,
                businessId,
                businessName: effectiveBizName,
                reportId,
                reportDate: metrics.reportDate,
                category: dailyNotifs[0].category,
                severity: dailyNotifs[0].severity,
                priority: dailyNotifs[0].priority,
                title: dailyNotifs[0].title,
                message: dailyNotifs[0].message,
                route: dailyNotifs[0].route,
                isRead: false,
                pushDelivered: false,
              });
            }
          }

          if (pref.pushEnabled && pushCandidates.length > 0 && quietActive) {
            const qWrites = pushCandidates.map((cand) => {
              const qLogId = `dlog_${cand.id.slice(0, 58)}_quiet_${Date.now()}`;
              return {
                update: {
                  name: `${baseDocPath}/notification_delivery_logs/${qLogId}`,
                  fields: (
                    toFirestoreValue({
                      id: qLogId,
                      ownerId,
                      businessId,
                      notificationId: cand.id,
                      category: cand.category,
                      title: cand.title.slice(0, 140),
                      body: cand.message.slice(0, 500),
                      route: cand.route,
                      totalTargets: 0,
                      successCount: 0,
                      prunedCount: 0,
                      failedCount: 0,
                      status: 'skipped_quiet_hours',
                    }).mapValue as { fields: Record<string, unknown> }
                  ).fields,
                },
                updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
              };
            });
            await commitWritesChunked(qWrites);
          } else if (pref.pushEnabled && pushCandidates.length > 0) {
            const tokenDocs = await runStructuredQuery({
              from: [{ collectionId: 'fcm_tokens' }],
              where: {
                compositeFilter: {
                  op: 'AND',
                  filters: [
                    { fieldFilter: { field: { fieldPath: 'ownerId' }, op: 'EQUAL', value: { stringValue: ownerId } } },
                    { fieldFilter: { field: { fieldPath: 'enabled' }, op: 'EQUAL', value: { booleanValue: true } } },
                  ],
                },
              },
            });

            const activeTokens = tokenDocs
              .map((tokDoc) => ({
                id: tokDoc.id,
                token: String(tokDoc.data.token || ''),
              }))
              .filter((t) => t.token.length >= 10);

            if (activeTokens.length > 0) {
              const debtRemindersByDebtId = new Map(
                (smartEval.debtReminders || []).map((r) => [r.debtId, r]),
              );
              const prunedTokenIds = new Set<string>();
              const postCommitWrites: Array<Record<string, unknown>> = [];

              for (const cand of pushCandidates) {
                const matchingRem =
                  cand.relatedEntityType === 'debt' && cand.relatedEntityId
                    ? debtRemindersByDebtId.get(cand.relatedEntityId)
                    : undefined;
                const branded = buildBrandedFcmPayload({
                  notification: {
                    ...cand,
                    businessName: cand.businessName || effectiveBizName,
                  },
                  pushBodyOverride: (cand as { pushBodyOverride?: string }).pushBodyOverride || matchingRem?.pushBody,
                  language: effectiveLang,
                });

                let candSent = 0;
                let candFailed = 0;

                for (const tokDoc of activeTokens) {
                  if (prunedTokenIds.has(tokDoc.id)) continue;

                  const sendOnce = async () =>
                    fetch(
                      `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/messages:send`,
                      {
                        method: 'POST',
                        headers: {
                          'Content-Type': 'application/json',
                          Authorization: `Bearer ${accessToken}`,
                        },
                        body: JSON.stringify({
                          message: {
                            token: tokDoc.token,
                            notification: {
                              title: branded.title,
                              body: branded.body,
                            },
                            data: branded.data,
                            android: {
                              priority: 'HIGH',
                              ttl: '86400s',
                            },
                            webpush: {
                              headers: {
                                Urgency: 'high',
                                TTL: '86400',
                              },
                              notification: {
                                title: branded.title,
                                body: branded.body,
                                icon: branded.icon,
                                tag: branded.tag,
                              },
                              fcm_options: {
                                link: branded.route,
                              },
                            },
                          },
                        }),
                      },
                    );

                  let fcmRes = await sendOnce();
                  if (!fcmRes.ok) {
                    const errText1 = await fcmRes.text().catch(() => '');
                    const disp1 = classifyFcmErrorDisposal(fcmRes.status, errText1);
                    if (disp1.disposition === 'retryable') {
                      await new Promise((r) => setTimeout(r, 500));
                      fcmRes = await sendOnce();
                    }
                    if (!fcmRes.ok) {
                      const errText2 = await fcmRes.text().catch(() => errText1);
                      const disp2 = classifyFcmErrorDisposal(fcmRes.status, errText2);
                      if (disp2.disposition === 'prune_token') {
                        prunedTokenIds.add(tokDoc.id);
                      }
                      candFailed += 1;
                      continue;
                    }
                  }

                  if (fcmRes.ok) {
                    pushesSent += 1;
                    candSent += 1;
                  }
                }

                if (candSent > 0) {
                  postCommitWrites.push({
                    update: {
                      name: `${baseDocPath}/business_notifications/${cand.id}`,
                      fields: {
                        pushDelivered: { booleanValue: true },
                      },
                    },
                    updateMask: { fieldPaths: ['pushDelivered'] },
                    updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
                  });
                }

                const logId = `dlog_${cand.id.slice(0, 64)}_${Date.now()}`;
                postCommitWrites.push({
                  update: {
                    name: `${baseDocPath}/notification_delivery_logs/${logId}`,
                    fields: (
                      toFirestoreValue({
                        id: logId,
                        ownerId,
                        businessId,
                        notificationId: cand.id,
                        category: cand.category,
                        title: branded.title,
                        body: branded.body.slice(0, 500),
                        route: branded.route,
                        totalTargets: activeTokens.length,
                        successCount: candSent,
                        prunedCount: prunedTokenIds.size,
                        failedCount: candFailed,
                        status:
                          candSent > 0
                            ? candFailed > 0
                              ? 'partial'
                              : 'sent'
                            : 'failed',
                      }).mapValue as { fields: Record<string, unknown> }
                    ).fields,
                  },
                  updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
                });
              }

              for (const tokId of prunedTokenIds) {
                postCommitWrites.push({
                  delete: `${baseDocPath}/fcm_tokens/${tokId}`,
                });
              }

              if (postCommitWrites.length > 0) {
                await commitWritesChunked(postCommitWrites);
              }
            }
          }
        }
      }

      res.json({
        ok: true,
        processed,
        pushesSent,
        checkedAt: now.toISOString(),
      });
    } catch (error) {
      console.error('Notification Cron Error:', error);
      res.status(500).json({ error: 'Scheduled notification cron execution failed.' });
    }
  };

  app.get('/api/notifications/cron', handleCronRun);
  app.post('/api/notifications/cron', handleCronRun);
  app.get('/api/alerts/cron', handleCronRun);
  app.post('/api/alerts/cron', handleCronRun);

  app.get('/api/notifications/push-status', async (req: Request, res: Response) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      const verified = await verifyFirebaseIdToken(authHeader.slice(7).trim());
      if (!verified) {
        res.status(401).json({ error: 'Invalid or expired Firebase ID token.' });
        return;
      }
      if (verified.disabled || !verified.emailVerified) {
        res.status(403).json({ error: 'Verified active account required.' });
        return;
      }

      const rawSa =
        process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_JSON || '';
      const configured = Boolean(rawSa.trim());

      res.json({
        configured,
        projectId: firebaseConfig.projectId,
        mode: configured ? 'fcm_v1_ready' : 'missing_service_account',
      });
    } catch {
      res.status(500).json({ error: 'Failed to inspect push delivery status.' });
    }
  });

  const handleSendPush = async (req: Request, res: Response) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Authentication required for push delivery.' });
        return;
      }
      const verified = await verifyFirebaseIdToken(authHeader.slice(7).trim());
      if (!verified) {
        res.status(401).json({ error: 'Invalid or expired Firebase ID token.' });
        return;
      }
      if (verified.disabled || !verified.emailVerified) {
        res.status(403).json({ error: 'Verified active account required for push delivery.' });
        return;
      }

      const parsedBody = sendPushRequestSchema.safeParse(req.body);
      if (!parsedBody.success) {
        res.status(400).json({ error: 'Invalid push notification payload.' });
        return;
      }

      const body = parsedBody.data;
      const title = body.title.trim().slice(0, 140);
      const messageBody = body.body.trim().slice(0, 500);
      const category = [
        'business',
        'business_report',
        'daily_summary',
        'inventory',
        'customers',
        'marketplace',
        'system',
        'system_announcement',
        'shipment_update',
        'live_tracking',
        'sales_report',
        'sales_performance',
        'expense_alert',
        'expense_budget',
        'payment_alert',
        'upcoming_payment',
        'expiring_stock',
        'debt_alert',
        'customer_debt',
        'payable_debt',
        'low_stock',
        'stock_forecast',
        'key_activity',
        'ai_insight',
      ].includes(String(body.category || ''))
        ? String(body.category)
        : 'business';
      const isTestPush = body.isTest === true;
      const rawRoute = typeof body.route === 'string' ? body.route.trim() : '';
      const route =
        rawRoute.startsWith('/') && !rawRoute.startsWith('//') && !rawRoute.includes('://')
          ? rawRoute.slice(0, 180)
          : '/notifications';
      const businessId =
        typeof body.businessId === 'string' ? body.businessId.trim().slice(0, 128) : '';
      const notificationId =
        typeof body.notificationId === 'string' ? body.notificationId.trim().slice(0, 260) : '';

      if (!title || !messageBody) {
        res.status(400).json({ error: 'Notification title and body are required.' });
        return;
      }

      const rawSa =
        process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_JSON || '';
      if (!rawSa.trim()) {
        res.status(503).json({
          sentCount: 0,
          successCount: 0,
          failedCount: 0,
          invalidTokenIds: [],
          mode: 'missing_service_account',
          error:
            'Server-side FCM delivery is not configured yet. Set FIREBASE_SERVICE_ACCOUNT_JSON in server environment variables.',
        });
        return;
      }

      // Resolve and strictly verify caller's own enabled FCM tokens via Firestore REST with caller's ID token
      const callerIdToken = authHeader.slice(7).trim();
      const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || '(default)');
      const baseDocPath = `projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${dbId}/documents`;

      if (businessId && !/^[a-zA-Z0-9_-]{1,128}$/.test(businessId)) {
        res.status(400).json({ error: 'Invalid businessId.' });
        return;
      }

      if (businessId) {
        const bizCheckRes = await fetch(
          `https://firestore.googleapis.com/v1/${baseDocPath}/businesses/${encodeURIComponent(businessId)}`,
          {
            method: 'GET',
            headers: { Authorization: `Bearer ${callerIdToken}` },
          },
        ).catch(() => null);
        if (bizCheckRes && !bizCheckRes.ok && bizCheckRes.status !== 404) {
          res.status(403).json({ error: 'You do not have access to this business.' });
          return;
        }
        if (bizCheckRes && bizCheckRes.status === 404) {
          // Allow transporter workspaces scoped to the caller
          const trCheckRes = await fetch(
            `https://firestore.googleapis.com/v1/${baseDocPath}/transporters/${encodeURIComponent(businessId)}`,
            {
              method: 'GET',
              headers: { Authorization: `Bearer ${callerIdToken}` },
            },
          ).catch(() => null);
          if (!trCheckRes || !trCheckRes.ok) {
            res.status(403).json({ error: 'Business workspace not found or access denied.' });
            return;
          }
        }

        if (!isTestPush) {
          const prefId = `${verified.uid}_${businessId}`;
          const prefRes = await fetch(
            `https://firestore.googleapis.com/v1/${baseDocPath}/notification_preferences/${encodeURIComponent(prefId)}`,
            {
              method: 'GET',
              headers: { Authorization: `Bearer ${callerIdToken}` },
            },
          ).catch(() => null);
          if (prefRes && prefRes.ok) {
            const prefDoc = (await prefRes.json().catch(() => null)) as {
              fields?: {
                enabled?: { booleanValue?: boolean };
                pushEnabled?: { booleanValue?: boolean };
                categories?: {
                  mapValue?: {
                    fields?: Record<string, { booleanValue?: boolean }>;
                  };
                };
              };
            } | null;
            const fields = prefDoc?.fields;
            const pushEnabledVal = fields?.pushEnabled?.booleanValue;
            const catFields = fields?.categories?.mapValue?.fields || {};
            const parsedCats: Record<string, boolean> = {};
            for (const [k, v] of Object.entries(catFields)) {
              if (typeof v?.booleanValue === 'boolean') {
                parsedCats[k] = v.booleanValue;
              }
            }
            if (
              pushEnabledVal === false ||
              !isNotificationCategoryEnabled(category, parsedCats)
            ) {
              res.json({
                ok: true,
                skipped: true,
                reason: 'disabled_by_preference',
                sentCount: 0,
                successCount: 0,
                failedCount: 0,
                invalidTokenIds: [],
              });
              return;
            }
          }
        }
      }

      let ownedTokens: Array<{ id: string; token: string }> = [];
      try {
        const qRes = await fetch(`https://firestore.googleapis.com/v1/${baseDocPath}:runQuery`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${callerIdToken}`,
          },
          body: JSON.stringify({
            structuredQuery: {
              from: [{ collectionId: 'fcm_tokens' }],
              where: {
                compositeFilter: {
                  op: 'AND',
                  filters: [
                    {
                      fieldFilter: {
                        field: { fieldPath: 'ownerId' },
                        op: 'EQUAL',
                        value: { stringValue: verified.uid },
                      },
                    },
                    {
                      fieldFilter: {
                        field: { fieldPath: 'enabled' },
                        op: 'EQUAL',
                        value: { booleanValue: true },
                      },
                    },
                  ],
                },
              },
              limit: 25,
            },
          }),
        });
        if (qRes.ok) {
          const rows = (await qRes.json().catch(() => [])) as Array<{
            document?: {
              name?: string;
              fields?: { token?: { stringValue?: string } };
            };
          }>;
          ownedTokens = rows
            .map((row) => {
              const nameParts = String(row.document?.name || '').split('/');
              const docId = nameParts[nameParts.length - 1] || '';
              const tok = String(row.document?.fields?.token?.stringValue || '').trim();
              return { id: docId, token: tok };
            })
            .filter((t) => t.id && t.token.length >= 10);
        }
      } catch {
        // Handled below via ownedTokenMap check
      }

      const ownedByToken = new Map(ownedTokens.map((t) => [t.token, t]));
      const requestedTokens = Array.isArray(body.tokens)
        ? body.tokens
            .map((entry, idx) =>
              typeof entry === 'string'
                ? { id: `tok_${idx}`, token: entry.trim() }
                : { id: (entry.id || `tok_${idx}`).trim(), token: entry.token.trim() },
            )
            .filter((t) => t.token.length >= 10)
            .slice(0, 20)
        : [];

      // Enforce ownership: never relay push notifications to arbitrary unowned tokens
      const tokens =
        requestedTokens.length > 0
          ? requestedTokens
              .map((reqTok) => ownedByToken.get(reqTok.token) || null)
              .filter((t): t is { id: string; token: string } => Boolean(t))
          : ownedTokens.slice(0, 20);

      if (tokens.length === 0) {
        res.status(requestedTokens.length > 0 ? 403 : 400).json({
          sentCount: 0,
          successCount: 0,
          failedCount: 0,
          invalidTokenIds: [],
          error:
            requestedTokens.length > 0
              ? 'Provided push tokens do not match any active device registered to your account.'
              : 'No active FCM device tokens registered for your account.',
        });
        return;
      }

      const sa = JSON.parse(rawSa) as {
        client_email?: string;
        private_key?: string;
        token_uri?: string;
      };
      if (!sa.client_email || !sa.private_key) {
        res.status(503).json({
          sentCount: 0,
          successCount: 0,
          failedCount: tokens.length,
          invalidTokenIds: [],
          error: 'FIREBASE_SERVICE_ACCOUNT_JSON is missing client_email or private_key.',
        });
        return;
      }

      const nowSec = Math.floor(Date.now() / 1000);
      const jwtHeader = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
      const jwtClaim = Buffer.from(
        JSON.stringify({
          iss: sa.client_email,
          scope: 'https://www.googleapis.com/auth/firebase.messaging https://www.googleapis.com/auth/datastore',
          aud: sa.token_uri || 'https://oauth2.googleapis.com/token',
          iat: nowSec,
          exp: nowSec + 3600,
        }),
      ).toString('base64url');
      const signer = crypto.createSign('RSA-SHA256');
      signer.update(`${jwtHeader}.${jwtClaim}`);
      const jwtSig = signer.sign(sa.private_key).toString('base64url');

      const tokenRes = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion: `${jwtHeader}.${jwtClaim}.${jwtSig}`,
        }),
      });
      const tokenData = (await tokenRes.json().catch(() => ({}))) as { access_token?: string };
      if (!tokenRes.ok || !tokenData.access_token) {
        res.status(502).json({
          sentCount: 0,
          successCount: 0,
          failedCount: tokens.length,
          invalidTokenIds: [],
          error: 'Could not obtain Google OAuth access token for FCM v1.',
        });
        return;
      }

      let sentCount = 0;
      let failedCount = 0;
      const invalidTokenIds: string[] = [];
      const resolvedNotifId = notificationId || `push_${Date.now()}`;

      for (const entry of tokens) {
        const sendOnce = () =>
          fetch(
            `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/messages:send`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${tokenData.access_token}`,
              },
              body: JSON.stringify({
                message: {
                  token: entry.token,
                  data: {
                    title,
                    body: messageBody,
                    category,
                    route,
                    businessId,
                    icon: '/pwa-192x192.png',
                    notificationId: resolvedNotifId,
                  },
                  android: {
                    priority: 'HIGH',
                    ttl: '86400s',
                  },
                  webpush: {
                    headers: {
                      Urgency: 'high',
                      TTL: '86400',
                    },
                    fcm_options: {
                      link: route,
                    },
                  },
                },
              }),
            },
          );

        let fcmRes = await sendOnce();
        if (!fcmRes.ok) {
          const errText1 = await fcmRes.text().catch(() => '');
          if (classifyFcmErrorDisposal(fcmRes.status, errText1).disposition === 'retryable') {
            await new Promise((r) => setTimeout(r, 500));
            fcmRes = await sendOnce();
          }
          if (!fcmRes.ok) {
            failedCount += 1;
            const errText2 = await fcmRes.text().catch(() => errText1);
            if (classifyFcmErrorDisposal(fcmRes.status, errText2).disposition === 'prune_token') {
              invalidTokenIds.push(entry.id);
            }
            continue;
          }
        }
        sentCount += 1;
      }

      // Server-side invalid token pruning + delivery audit log
      try {
        const logId = `dlog_${resolvedNotifId.slice(0, 58)}_${Date.now()}`;
        const commitWrites: Array<Record<string, unknown>> = [
          ...invalidTokenIds.map((tokId) => ({
            delete: `${baseDocPath}/fcm_tokens/${tokId}`,
          })),
          {
            update: {
              name: `${baseDocPath}/notification_delivery_logs/${logId}`,
              fields: (
                toFirestoreValue({
                  id: logId,
                  ownerId: verified.uid,
                  businessId,
                  notificationId: resolvedNotifId,
                  category,
                  title: title.slice(0, 140),
                  body: messageBody.slice(0, 500),
                  route,
                  totalTargets: tokens.length,
                  successCount: sentCount,
                  prunedCount: invalidTokenIds.length,
                  failedCount,
                  status: sentCount > 0 ? (failedCount > 0 ? 'partial' : 'sent') : 'failed',
                }).mapValue as { fields: Record<string, unknown> }
              ).fields,
            },
            updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
          },
        ];
        await fetch(
          `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents:commit`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${tokenData.access_token}`,
            },
            body: JSON.stringify({ writes: commitWrites }),
          },
        );
      } catch {
        // Non-fatal: push response still reflects actual FCM send outcome
      }

      res.json({
        ok: sentCount > 0,
        sentCount,
        successCount: sentCount,
        failedCount,
        invalidTokenIds,
        prunedCount: invalidTokenIds.length,
        deliveredAt: new Date().toISOString(),
      });
    } catch (error) {
      console.error('Send Push Error:', error);
      res.status(500).json({ error: 'Failed to process FCM push delivery.' });
    }
  };

  app.post('/api/notifications/send-push', idempotencyGuard.middleware('push'), handleSendPush);
  app.post('/api/notifications/send', idempotencyGuard.middleware('push'), handleSendPush);

  // Instant event-driven notification endpoint (debt payment, low stock, new order, shipment change, debt deadline, important activity)
  app.post('/api/notifications/event', async (req: Request, res: Response) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({ ok: false, error: 'Authentication required.' });
        return;
      }
      const idToken = authHeader.slice(7).trim();
      const verified = await verifyFirebaseIdToken(idToken);
      if (!verified) {
        res.status(401).json({ ok: false, error: 'Invalid or expired Firebase ID token.' });
        return;
      }
      if (verified.disabled || !verified.emailVerified) {
        res.status(403).json({ ok: false, error: 'Verified active account required.' });
        return;
      }

      const raw = (req.body || {}) as Record<string, unknown>;
      const businessId = String(raw.businessId || '').trim().slice(0, 128);
      const eventType = String(raw.eventType || '').trim() as InstantEventType;
      const entityId = String(raw.entityId || '').trim().slice(0, 80);
      if (!businessId || !entityId || !ALL_INSTANT_EVENT_TYPES.includes(eventType)) {
        res.status(400).json({ ok: false, error: 'Valid businessId, eventType, and entityId are required.' });
        return;
      }

      const rawSa =
        process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_JSON || '';
      if (!rawSa.trim()) {
        res.status(200).json({
          ok: true,
          pushStatus: 'server_unconfigured',
          sentCount: 0,
          message: 'In-app notification retained; FCM server credentials are not configured on this host.',
        });
        return;
      }

      const accessToken = await mintGoogleServiceAccessToken(rawSa.trim());
      if (!accessToken) {
        res.status(503).json({ ok: false, pushStatus: 'server_auth_failed', sentCount: 0 });
        return;
      }

      const baseDocPath = `projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId || '(default)'}/documents`;
      const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || '(default)');

      const bizRes = await fetch(`${`https://firestore.googleapis.com/v1/${baseDocPath}/businesses/${encodeURIComponent(businessId)}`}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!bizRes.ok) {
        res.status(404).json({ ok: false, error: 'Business workspace not found.' });
        return;
      }
      const bizDoc = decodeFirestoreFields(((await bizRes.json()) as { fields?: Record<string, Record<string, unknown>> }).fields);
      const ownerId = String(bizDoc.ownerId || '');
      if (!ownerId) {
        res.status(404).json({ ok: false, error: 'Business owner missing.' });
        return;
      }

      // Authorize caller (owner or active member of businessId)
      let authorized = ownerId === verified.uid;
      if (!authorized) {
        const memberRes = await fetch(
          `https://firestore.googleapis.com/v1/${baseDocPath}:runQuery`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
            body: JSON.stringify({
              structuredQuery: {
                from: [{ collectionId: 'business_members' }],
                where: {
                  compositeFilter: {
                    op: 'AND',
                    filters: [
                      { fieldFilter: { field: { fieldPath: 'businessId' }, op: 'EQUAL', value: { stringValue: businessId } } },
                      { fieldFilter: { field: { fieldPath: 'userId' }, op: 'EQUAL', value: { stringValue: verified.uid } } },
                    ],
                  },
                },
                limit: 1,
              },
            }),
          },
        );
        if (memberRes.ok) {
          const rows = (await memberRes.json()) as Array<{ document?: { fields?: Record<string, Record<string, unknown>> } }>;
          const m = rows.find((r) => r.document)?.document;
          if (m) {
            const mData = decodeFirestoreFields(m.fields);
            authorized = mData.status !== 'removed' && mData.status !== 'suspended';
          }
        }
      }
      if (!authorized) {
        res.status(403).json({ ok: false, error: 'Not authorized to send events for this business.' });
        return;
      }

      const prefDocId = `${ownerId}_${businessId}`;
      const prefRes = await fetch(
        `https://firestore.googleapis.com/v1/${baseDocPath}/notification_preferences/${encodeURIComponent(prefDocId)}`,
        { headers: { Authorization: `Bearer ${accessToken}` } },
      );
      const prefData = prefRes.ok
        ? decodeFirestoreFields(((await prefRes.json()) as { fields?: Record<string, Record<string, unknown>> }).fields)
        : {};

      const lang = String(prefData.language || bizDoc.language || raw.language || 'sw');
      const currency = String(bizDoc.currency || prefData.currency || raw.currency || 'TZS');
      const businessName = String(bizDoc.name || raw.businessName || 'NEXORA');
      const timezone = String(prefData.timezone || bizDoc.timezone || DEFAULT_TIMEZONE);
      const now = new Date();
      const clock = getLocalClockParts(now, timezone);

      const built = buildInstantEventNotification({
        businessId,
        businessName,
        eventType,
        entityId,
        dedupeKey: typeof raw.dedupeKey === 'string' ? raw.dedupeKey : undefined,
        language: lang,
        currency,
        amount: typeof raw.amount === 'number' && Number.isFinite(raw.amount) ? raw.amount : undefined,
        customerName: typeof raw.customerName === 'string' ? raw.customerName.slice(0, 120) : undefined,
        productName: typeof raw.productName === 'string' ? raw.productName.slice(0, 120) : undefined,
        quantity: typeof raw.quantity === 'number' && Number.isFinite(raw.quantity) ? raw.quantity : undefined,
        minStockLevel: typeof raw.minStockLevel === 'number' && Number.isFinite(raw.minStockLevel) ? raw.minStockLevel : undefined,
        orderNumber: typeof raw.orderNumber === 'string' ? raw.orderNumber.slice(0, 64) : undefined,
        trackingCode: typeof raw.trackingCode === 'string' ? raw.trackingCode.slice(0, 64) : undefined,
        statusLabel: typeof raw.statusLabel === 'string' ? raw.statusLabel.slice(0, 80) : undefined,
        dueDate: typeof raw.dueDate === 'string' ? raw.dueDate.slice(0, 20) : undefined,
        detail: typeof raw.detail === 'string' ? raw.detail.slice(0, 320) : undefined,
        route:
          typeof raw.route === 'string' && raw.route.startsWith('/') && !raw.route.startsWith('//') && !raw.route.includes('://')
            ? raw.route.slice(0, 180)
            : undefined,
      });

      // Check existing doc for strict idempotency
      const existingCheck = await fetch(
        `https://firestore.googleapis.com/v1/${baseDocPath}/business_notifications/${encodeURIComponent(built.id)}`,
        { headers: { Authorization: `Bearer ${accessToken}` } },
      );
      if (existingCheck.ok) {
        const exData = decodeFirestoreFields(((await existingCheck.json()) as { fields?: Record<string, Record<string, unknown>> }).fields);
        if (exData.pushDelivered === true) {
          res.json({ ok: true, notificationId: built.id, duplicate: true, pushStatus: 'duplicate', sentCount: 0 });
          return;
        }
      }

      // Check user's instantEvents preference
      const instantConfig =
        prefData.instantEvents && typeof prefData.instantEvents === 'object'
          ? (prefData.instantEvents as InstantEventsConfig)
          : undefined;
      if (!isInstantEventEnabled(eventType, instantConfig)) {
        res.json({ ok: true, notificationId: built.id, pushStatus: 'disabled', sentCount: 0 });
        return;
      }

      // Always persist in-app notification record so user can read later
      await fetch(
        `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${dbId}/documents:commit`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
          body: JSON.stringify({
            writes: [
              {
                update: {
                  name: `${baseDocPath}/business_notifications/${built.id}`,
                  fields: (
                    toFirestoreValue({
                      id: built.id,
                      ownerId,
                      businessId,
                      businessName,
                      reportId: `evt_${clock.dateKey.replace(/-/g, '')}`,
                      reportDate: clock.dateKey,
                      category: built.category,
                      severity: built.severity,
                      priority: built.priority,
                      status: 'active',
                      title: built.title,
                      message: built.message,
                      route: built.route,
                      fingerprint: built.fingerprint,
                      isRead: false,
                      pushDelivered: false,
                    }).mapValue as { fields: Record<string, unknown> }
                  ).fields,
                },
                updateTransforms: [
                  { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
                  { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
                ],
              },
            ],
          }),
        },
      );

      // Respect quiet hours for FCM push (in-app alert is already saved)
      const quietHours =
        prefData.quietHours && typeof prefData.quietHours === 'object'
          ? (prefData.quietHours as QuietHoursConfig)
          : undefined;
      if (isQuietHoursActive(now, timezone, quietHours)) {
        res.json({ ok: true, notificationId: built.id, pushStatus: 'quiet_hours', sentCount: 0 });
        return;
      }

      if (prefData.pushEnabled === false) {
        res.json({ ok: true, notificationId: built.id, pushStatus: 'push_disabled', sentCount: 0 });
        return;
      }

      const tokenRes = await fetch(`https://firestore.googleapis.com/v1/${baseDocPath}:runQuery`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'fcm_tokens' }],
            where: {
              compositeFilter: {
                op: 'AND',
                filters: [
                  { fieldFilter: { field: { fieldPath: 'ownerId' }, op: 'EQUAL', value: { stringValue: ownerId } } },
                  { fieldFilter: { field: { fieldPath: 'enabled' }, op: 'EQUAL', value: { booleanValue: true } } },
                ],
              },
            },
          },
        }),
      });
      const tokenRows = tokenRes.ok
        ? ((await tokenRes.json()) as Array<{ document?: { name?: string; fields?: Record<string, Record<string, unknown>> } }>)
        : [];
      const activeTokens = tokenRows
        .filter((r) => r.document?.name)
        .map((r) => {
          const data = decodeFirestoreFields(r.document!.fields);
          return { id: r.document!.name!.split('/').pop() || '', token: String(data.token || '') };
        })
        .filter((t) => t.token.length >= 10);

      if (activeTokens.length === 0) {
        res.json({ ok: true, notificationId: built.id, pushStatus: 'no_devices', sentCount: 0 });
        return;
      }

      const branded = buildBrandedFcmPayload({
        notification: {
          id: built.id,
          businessId,
          businessName,
          category: built.category,
          severity: built.severity,
          title: built.title,
          message: built.message,
          route: built.route,
          reportDate: clock.dateKey,
          fingerprint: built.fingerprint,
        },
        language: normalizePushLanguage(lang) as SupportedLanguage,
      });

      let sentCount = 0;
      let failedCount = 0;
      const prunedIds: string[] = [];

      for (const tok of activeTokens.slice(0, 25)) {
        const sendEventOnce = () =>
          fetch(
            `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/messages:send`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
              body: JSON.stringify({
                message: {
                  token: tok.token,
                  notification: { title: branded.title, body: branded.body },
                  data: branded.data,
                  android: {
                    priority: 'HIGH',
                    ttl: '86400s',
                  },
                  webpush: {
                    headers: {
                      Urgency: 'high',
                      TTL: '86400',
                    },
                    notification: { title: branded.title, body: branded.body, icon: branded.icon, tag: branded.tag },
                    fcm_options: { link: branded.route },
                  },
                },
              }),
            },
          );
        let fcmRes = await sendEventOnce();
        if (!fcmRes.ok) {
          const errText1 = await fcmRes.text().catch(() => '');
          if (classifyFcmErrorDisposal(fcmRes.status, errText1).disposition === 'retryable') {
            await new Promise((r) => setTimeout(r, 500));
            fcmRes = await sendEventOnce();
          }
          if (!fcmRes.ok) {
            failedCount += 1;
            const errText2 = await fcmRes.text().catch(() => errText1);
            if (classifyFcmErrorDisposal(fcmRes.status, errText2).disposition === 'prune_token') {
              prunedIds.push(tok.id);
            }
            continue;
          }
        }
        sentCount += 1;
      }

      const evtLogId = `dlog_${built.id.slice(0, 58)}_${Date.now()}`;
      const postWrites: Array<Record<string, unknown>> = [
        ...(sentCount > 0
          ? [
              {
                update: {
                  name: `${baseDocPath}/business_notifications/${built.id}`,
                  fields: { pushDelivered: { booleanValue: true } },
                },
                updateMask: { fieldPaths: ['pushDelivered'] },
                updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
              },
            ]
          : []),
        ...prunedIds.map((tokId) => ({ delete: `${baseDocPath}/fcm_tokens/${tokId}` })),
        {
          update: {
            name: `${baseDocPath}/notification_delivery_logs/${evtLogId}`,
            fields: (
              toFirestoreValue({
                id: evtLogId,
                ownerId,
                businessId,
                notificationId: built.id,
                category: built.category,
                title: branded.title,
                body: branded.body.slice(0, 500),
                route: branded.route,
                totalTargets: Math.min(activeTokens.length, 25),
                successCount: sentCount,
                prunedCount: prunedIds.length,
                failedCount,
                status: sentCount > 0 ? (failedCount > 0 ? 'partial' : 'sent') : 'failed',
              }).mapValue as { fields: Record<string, unknown> }
            ).fields,
          },
          updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
        },
      ];
      if (postWrites.length > 0) {
        await fetch(
          `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${dbId}/documents:commit`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
            body: JSON.stringify({ writes: postWrites }),
          },
        );
      }

      res.json({
        ok: true,
        notificationId: built.id,
        pushStatus: sentCount > 0 ? (failedCount > 0 ? 'partial' : 'sent') : 'failed',
        sentCount,
        failedCount,
        prunedCount: prunedIds.length,
      });
    } catch (err) {
      console.error('Instant notification event error:', err instanceof Error ? err.message : 'unknown');
      res.status(500).json({ ok: false, error: 'Failed to process instant notification event.' });
    }
  });

  app.post('/api/security/evaluate', idempotencyGuard.middleware('security-evaluate'), async (req: Request, res: Response) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Authentication required for security evaluation.' });
        return;
      }
      const token = authHeader.slice(7).trim();
      const verified = await verifyFirebaseIdToken(token);
      if (!verified) {
        res.status(401).json({ error: 'Invalid or expired authentication token.' });
        return;
      }
      if (verified.disabled || !verified.emailVerified) {
        res.status(403).json({ error: 'Verified active account required.' });
        return;
      }

      const parsedBody = securityEvaluateRequestSchema.safeParse(req.body);
      if (!parsedBody.success) {
        res.status(400).json({ error: 'Invalid security evaluation payload.' });
        return;
      }

      const body = parsedBody.data as {
        ownerId?: string;
        businessId?: string;
        products?: EvalProductCatalogInput[];
        sales?: EvalSalePriceInput[];
        stockMovements?: EvalStockMovementInput[];
        financialTransactions?: EvalFinancialTxInput[];
      };

      if (body.ownerId && body.ownerId !== verified.uid) {
        if (!body.businessId) {
          res.status(403).json({ error: 'Forbidden: Business-level isolation enforced.' });
          return;
        }
        const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || '(default)');
        const projectEnc = encodeURIComponent(firebaseConfig.projectId);
        const firestoreBase = `https://firestore.googleapis.com/v1/projects/${projectEnc}/databases/${dbId}`;
        const memberAccess = await verifyBusinessMemberPermission(
          firestoreBase,
          token,
          verified.uid,
          body.businessId,
          'reports',
        );
        if (memberAccess.ok === false || memberAccess.ownerId !== body.ownerId) {
          res.status(403).json({ error: 'Forbidden: Business-level isolation enforced.' });
          return;
        }
      }

      const alerts = evaluateSecurityAnomalies({
        products: Array.isArray(body.products) ? body.products.slice(0, 500) : [],
        sales: Array.isArray(body.sales) ? body.sales.slice(0, 500) : [],
        stockMovements: Array.isArray(body.stockMovements) ? body.stockMovements.slice(0, 500) : [],
        financialTransactions: Array.isArray(body.financialTransactions)
          ? body.financialTransactions.slice(0, 500)
          : [],
      });

      res.json({
        alerts,
        evaluatedAt: new Date().toISOString(),
        disclaimer:
          'Security alerts highlight objective anomalies for authorized human review and never automatically label any person as fraudulent.',
      });
    } catch (err) {
      console.error('Security evaluation error:', err);
      res.status(500).json({ error: 'Unable to evaluate security records right now.' });
    }
  });

  app.post('/api/security/validate-action', async (req: Request, res: Response) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      const token = authHeader.slice(7).trim();
      const verified = await verifyFirebaseIdToken(token);
      if (!verified) {
        res.status(401).json({ error: 'Invalid or expired authentication token.' });
        return;
      }
      if (verified.disabled || !verified.emailVerified) {
        res.status(403).json({ error: 'Verified active account required.' });
        return;
      }

      const parsedBody = securityValidateActionRequestSchema.safeParse(req.body);
      if (!parsedBody.success) {
        res.status(400).json({ error: 'Invalid operation validation request.' });
        return;
      }

      const body = parsedBody.data as {
        role?: SecurityRole;
        permissions?: RolePermissionMatrix;
        requireApprovalForHighRisk?: boolean;
        action?: SecurityPermission;
        reason?: string;
        amount?: number;
        quantityChange?: number;
      };

      const role: SecurityRole = body.role && body.role in DEFAULT_ROLE_PERMISSIONS ? body.role : 'owner';
      const permissions = body.permissions || DEFAULT_ROLE_PERMISSIONS[role];
      const action: SecurityPermission = body.action || 'adjust_stock';

      const result = validateSensitiveOperation({
        role,
        permissions,
        requireApprovalForHighRisk: body.requireApprovalForHighRisk !== false,
        action,
        reason: body.reason,
        amount: body.amount,
        quantityChange: body.quantityChange,
      });

      res.status(result.allowed ? 200 : 403).json(result);
    } catch (err) {
      console.error('Security action validation error:', err);
      res.status(500).json({ error: 'Unable to validate operation right now.' });
    }
  });

  const inFlightAiChatRequests = new Map<
    string,
    Promise<{ status: number; body: Record<string, unknown> }>
  >();

  // ---------------------------------------------------------------------------
  // NEXORA AI — Interactive Grounded Business Chat Assistant
  // ---------------------------------------------------------------------------
  app.post('/api/ai/chat', async (req: Request, res: Response) => {
    const reqStart = Date.now();
    let stage = 'init';
    let traceBusinessId = '';
    try {
      const verifyAiToken = options?.aiDeps?.verifyToken ?? verifyFirebaseIdToken;
      const verifyAiBusiness = options?.aiDeps?.verifyBusinessAccess ?? verifyBusinessMemberPermission;
      const generateAiContent = options?.aiDeps?.generateContent ?? runGeminiGenerateContent;
      const fetchBizContext = options?.aiDeps?.fetchBusinessContext ?? fetchAuthorizedBusinessAiContext;

      stage = 'auth_header';
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({
          errorCode: 'AUTH_REQUIRED',
          error: 'Authentication required to access NEXORA AI Chat.',
          stage,
        });
        return;
      }
      stage = 'auth_token';
      const token = authHeader.slice(7).trim();
      const verified = await verifyAiToken(token);
      if (!verified) {
        res.status(401).json({
          errorCode: 'AUTH_INVALID',
          error: 'Invalid or expired authentication token.',
          stage,
        });
        return;
      }
      if (verified.disabled) {
        res.status(403).json({
          errorCode: 'ACCOUNT_DISABLED',
          error: 'Account has been disabled.',
          stage,
        });
        return;
      }
      if (!verified.emailVerified) {
        res.status(403).json({
          errorCode: 'EMAIL_NOT_VERIFIED',
          error: 'Verified email address required to use NEXORA AI.',
          stage,
        });
        return;
      }

      stage = 'request_validation';
      const parsedBody = aiChatRequestSchema.safeParse(req.body);
      if (!parsedBody.success) {
        res.status(400).json({
          errorCode: 'AI_INVALID_REQUEST',
          error: 'Message is required and must be valid.',
          stage,
        });
        return;
      }

      const body = parsedBody.data;
      const wantsStream =
        body.stream === true ||
        String(req.headers.accept || '').toLowerCase().includes('text/event-stream');
      const message = String(body.message || '').trim().slice(0, 1800);
      const userImage = body.image;
      const includeVisuals = body.includeVisuals !== false;
      if (!message && !userImage) {
        res.status(400).json({
          errorCode: 'AI_INVALID_REQUEST',
          error: 'Message or image is required.',
          stage,
        });
        return;
      }

      const rawChatLang = String(body.language || '').trim().toLowerCase().split(/[-_]/)[0];
      const langCode = rawChatLang && LANGUAGE_NAMES[rawChatLang] ? rawChatLang : 'en';
      const targetLanguage = LANGUAGE_NAMES[langCode] || 'English';
      const clientBusinessContext = (body.businessContext || {}) as Record<string, unknown>;
      const nestedBiz = (clientBusinessContext.business || {}) as Record<string, unknown>;
      const requestedBusinessId = String(
        body.businessId || clientBusinessContext.businessId || nestedBiz.id || '',
      ).trim();
      traceBusinessId = requestedBusinessId;

      if (!requestedBusinessId && Object.keys(clientBusinessContext).length > 0) {
        res.status(400).json({
          errorCode: 'AI_INVALID_REQUEST',
          error: 'Missing active business identifier for NEXORA AI query.',
          stage,
        });
        return;
      }

      let authorizedOwnerId = verified.uid;
      let authorizedBranchId: string | null = null;
      let prefetchedBizDoc: Record<string, unknown> | null = null;
      const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || '(default)');
      const projectEnc = encodeURIComponent(firebaseConfig.projectId);
      const firestoreBase = `https://firestore.googleapis.com/v1/projects/${projectEnc}/databases/${dbId}`;

      if (requestedBusinessId) {
        stage = 'business_access';
        const accessCheck = await verifyAiBusiness(
          firestoreBase,
          token,
          verified.uid,
          requestedBusinessId,
          'ai',
        );
        if (accessCheck.ok === false) {
          console.warn(
            `[NEXORA AI Chat] stage=${stage} business=${requestedBusinessId} status=${accessCheck.status}: ${accessCheck.error}`,
          );
          res.status(accessCheck.status).json({
            errorCode: accessCheck.status === 503 ? 'FIREBASE_ERROR' : 'BUSINESS_ACCESS_DENIED',
            error: accessCheck.error,
            stage,
          });
          return;
        }
        authorizedOwnerId = accessCheck.ownerId;
        authorizedBranchId =
          'branchId' in accessCheck ? (accessCheck.branchId ?? null) : null;
        prefetchedBizDoc =
          'rawBizFields' in accessCheck && accessCheck.rawBizFields
            ? { ...decodeFirestoreFields(accessCheck.rawBizFields), id: requestedBusinessId }
            : null;
      }

      const generateAiContentStream =
        options?.aiDeps?.generateContentStream ?? runGeminiGenerateContentStream;
      if (
        !options?.aiDeps?.generateContent &&
        !options?.aiDeps?.generateContentStream &&
        getResolvedGeminiApiKeys().length === 0
      ) {
        res.status(503).json({
          aiConfigured: false,
          errorCode: 'AI_NOT_CONFIGURED',
          error: 'NEXORA AI is not configured on the server right now.',
          stage: 'ai_config',
        });
        return;
      }

      const buildContextAndTurns = async () => {
        let contextMs = 0;
        let businessContext = clientBusinessContext;
        if (requestedBusinessId) {
          const ctxStart = Date.now();
          try {
            businessContext = await fetchBizContext({
              firestoreBase,
              token,
              uid: verified.uid,
              ownerId: authorizedOwnerId,
              businessId: requestedBusinessId,
              clientContext: clientBusinessContext,
              userMessage: message,
              prefetchedBizDoc,
              branchId: authorizedBranchId,
            });
          } catch (ctxErr) {
            console.warn(
              `[NEXORA AI Chat] firestore_context fallback to client snapshot for business=${requestedBusinessId}:`,
              ctxErr instanceof Error ? ctxErr.message : 'context error',
            );
            businessContext = clientBusinessContext;
          }
          contextMs = Date.now() - ctxStart;
        }

        const serializedContext = (() => {
          const raw = JSON.stringify(businessContext);
          if (raw.length <= 16_000) return raw;
          const compact: Record<string, unknown> = { ...businessContext };
          delete compact.recentTrend;
          const secondPass = JSON.stringify(compact);
          if (secondPass.length <= 16_000) return secondPass;
          const smartSnap = businessContext.smartAlertsSnapshot as Record<string, unknown> | undefined;
          return JSON.stringify({
            businessId: businessContext.businessId,
            businessName: businessContext.businessName,
            currency: businessContext.currency,
            timezone: businessContext.timezone,
            todayDate: businessContext.todayDate,
            dateRangeLabel: businessContext.dateRangeLabel,
            todayMetrics: businessContext.todayMetrics,
            weeklyMetrics: businessContext.weeklyMetrics,
            monthlyMetrics: businessContext.monthlyMetrics,
            weeklyCycle: businessContext.weeklyCycle,
            ...(businessContext.businessBrain
              ? {
                  businessBrainSummary: {
                    today: (businessContext.businessBrain as Record<string, unknown>).today,
                    currentWeek: (businessContext.businessBrain as Record<string, unknown>).currentWeek,
                    currentMonth: (businessContext.businessBrain as Record<string, unknown>).currentMonth,
                    proactiveAlerts: Array.isArray(
                      (businessContext.businessBrain as Record<string, unknown>).proactiveAlerts,
                    )
                      ? (
                          (businessContext.businessBrain as Record<string, unknown>)
                            .proactiveAlerts as unknown[]
                        ).slice(0, 6)
                      : [],
                  },
                }
              : {}),
            totals: businessContext.totals,
            verifiedAllTimeTotals: businessContext.verifiedAllTimeTotals,
            profitLossSummary: businessContext.profitLossSummary,
            debtSummary: businessContext.debtSummary,
            topProducts: Array.isArray(businessContext.topProducts)
              ? businessContext.topProducts.slice(0, 6)
              : [],
            lowStockProducts: Array.isArray(businessContext.lowStockProducts)
              ? businessContext.lowStockProducts.slice(0, 8)
              : [],
            expenseByCategory: Array.isArray(businessContext.expenseByCategory)
              ? businessContext.expenseByCategory.slice(0, 6)
              : [],
            ...(smartSnap
              ? {
                  smartAlertsSnapshot: {
                    countsBySeverity: smartSnap.countsBySeverity,
                    salesComparison: smartSnap.salesComparison,
                    unifiedDebtMetrics: smartSnap.unifiedDebtMetrics,
                  },
                }
              : {}),
            ...(businessContext.customersSummary
              ? { customersSummary: businessContext.customersSummary }
              : {}),
            ...(businessContext.logisticsSummary
              ? { logisticsSummary: businessContext.logisticsSummary }
              : {}),
          });
        })();

        const latestFx = getLatestFxSnapshotForAi();
        const fxContextLine = latestFx
          ? `VERIFIED FX RATES SNAPSHOT (Base: ${latestFx.baseCurrency}, Source: ${latestFx.providerName}, Updated: ${latestFx.updatedAtIso || 'unknown'}, Stale: ${latestFx.stale ? 'YES - disclose that rate may be outdated' : 'NO'}): ${JSON.stringify(
              Object.fromEntries(
                ['TZS', 'KES', 'UGX', 'RWF', 'BIF', 'CDF', 'SSP', 'SOS', 'ZAR', 'NGN', 'GHS', 'EGP', 'USD', 'EUR', 'GBP', 'CAD', 'AUD', 'CHF', 'JPY', 'CNY', 'AED', 'SAR', 'INR']
                  .filter((c) => typeof latestFx.rates[c] === 'number')
                  .map((c) => [c, latestFx.rates[c]]),
              ),
            )}`
          : 'FX RATES STATUS: Live exchange rates are currently unavailable on the server. NEVER invent, guess, or recall exchange rates from memory; state plainly that verified live FX rates are temporarily unavailable.';

        const rawHistoryForGreeting = Array.isArray(body.history) ? body.history.slice(-10) : [];
        const userLocalTime = resolveSafeLocalTimeContext(
          {
            clientTimezone: body.clientTimezone,
            clientHour: body.clientHour,
            clientLocalTime: body.clientLocalTime,
          },
          typeof businessContext.timezone === 'string'
            ? businessContext.timezone
            : typeof nestedBiz.timezone === 'string'
              ? nestedBiz.timezone
              : 'UTC',
        );
        const includeOpeningGreeting = shouldIncludeOpeningGreeting(rawHistoryForGreeting, message);
        const pureGreeting = isPureGreetingMessage(message);
        const timeGreetingInstruction = buildAiTimeGreetingInstruction({
          language: langCode,
          targetLanguageName: targetLanguage,
          localTime: userLocalTime,
          includeOpeningGreeting,
          isPureGreeting: pureGreeting,
        });

        const conversationalRules = [
          'RESPONSE STYLE & INTELLIGENT FORMATTING (CRITICAL — FOLLOW EVERY RULE):',
          `1. SYSTEM LANGUAGE LOCK: Always write your ENTIRE response strictly in natural, professional ${targetLanguage} (${langCode}), which is the user's selected system language. You MUST understand questions written in ANY language (Swahili, English, French, Arabic, Spanish, Chinese, or any other language), yet ALWAYS respond, explain insights, generate reports, and give recommendations in ${targetLanguage}. Maintain ${targetLanguage} consistently across the entire conversation. Do NOT translate product names, customer names, company names (NEXORA MAX, NEXORA HQ), SKU codes, or user-entered business records.`,
          '2. ADAPTIVE FORMAT (CHOOSE THE BEST STRUCTURE AUTOMATICALLY):',
          '   - Simple questions: short, direct, clear answer (1 to 3 sentences). Do not pad.',
          '   - Tutorials / how-to / troubleshooting: concise numbered steps (1., 2., 3.).',
          '   - Business analysis / comparisons / inventory / multi-metric summaries: clean headings (##), bullet lists (-), and compact Markdown tables (| Metric | Value |) so numbers align cleanly.',
          '   - Financial summaries & formal reports: structured table + brief takeaway with exact figures and ISO 4217 currency codes.',
          '   - Greetings: warm, concise natural greeting based on the user’s local time.',
          '   - Code/formulas/templates: fenced code block when genuinely useful.',
          '3. NATURAL MARKDOWN: Use clean Markdown (headings, **bold**, *italic*, bullet lists, numbered steps, tables, blockquotes) whenever it makes the reply easier to scan — never dump a wall of text, and never add gratuitous formatting to a one-sentence answer.',
          '4. SMART EMOJI USAGE: Use relevant emojis naturally and sparingly in greetings, friendly explanations, tips, and highlights to feel warm and modern. Avoid excessive emojis in financial reports, debt ledgers, and formal documents (at most 1 subtle emoji on a section heading, never cluttering numeric cells).',
          '5. OPTIONAL REAL VISUAL AID (`[[VISUAL_QUERY: ...]]`): ONLY when a real photograph or educational illustration genuinely helps explain the user’s question (e.g., product explanations, agriculture/livestock education, crops, pests, technology/hardware, science concepts, tools, visual guides, machinery, geographic locations, logistics), append ONE single line at the very end in the exact form: `[[VISUAL_QUERY: concise English subject]]`. Do NOT emit `[[VISUAL_QUERY: ...]]` for greetings, financial reports, sales/profit/expense totals, debt balances, simple yes/no questions, or internal private business data. Never fabricate image URLs, never claim an external photo depicts the user’s private shop/inventory, and NEVER pretend you generated a custom AI image yourself — the server will attach verified photos (or generated imagery when enabled) below your text.',
          '6. MULTIMODAL IMAGE UNDERSTANDING: When the user attaches an image (receipt, product, crop, invoice, shelf, device, document), inspect it carefully, describe exact visible details, extract readable figures accurately (noting any unclear/blurry text), and NEVER execute or claim to save a financial record without explicit user confirmation.',
          '7. NO ROBOTIC FILLER OR REPETITION: Never use robotic filler ("Sure!", "Great question!", "As an AI...") and never repeat points or greetings already used in earlier turns. Follow the TIME-BASED GREETING RULES below naturally.',
          '8. CONTEXT & CLARIFICATION: Remember details from earlier messages in the conversation. Ask one brief clarifying question when the user request or currency is ambiguous instead of guessing.',
          '9. HONESTY: Never invent facts, exchange rates, or transactions, or pretend to have carried out actions you did not actually execute.',
          '10. MULTI-CURRENCY ACCURACY: Always state the exact ISO 4217 currency code with every monetary amount. Never silently mix or sum different currencies without explicit verified conversion using the FX snapshot below. When converting currencies, mention the rate and update timestamp (and warn if stale). When the user wants to record or save an important financial transaction, always ask for explicit confirmation first before proceeding.',
          timeGreetingInstruction,
          fxContextLine,
        ];

        const detectedSector = detectBusinessSector(
          typeof businessContext.businessCategory === 'string'
            ? businessContext.businessCategory
            : typeof nestedBiz.businessCategory === 'string'
              ? nestedBiz.businessCategory
              : typeof businessContext.businessType === 'string'
                ? businessContext.businessType
                : '',
          typeof businessContext.industry === 'string'
            ? businessContext.industry
            : typeof nestedBiz.industry === 'string'
              ? nestedBiz.industry
              : message,
        );
        const multiSectorRules = buildMultiSectorAiPromptRules(detectedSector);

        const systemInstruction = requestedBusinessId
          ? [
              'You are NEXORA AI, an intelligent global AI assistant and Business Intelligence advisor inside NEXORA MAX (similar in clarity and natural warmth to ChatGPT).',
              ...conversationalRules,
              ...multiSectorRules,
              'GLOBAL & BUSINESS CAPABILITIES:',
              'You can discuss any topic worldwide — business, technology, education, science, agriculture, livestock, finance, logistics — while also analyzing the selected business using strictly verified Firebase records.',
              'STRICT BUSINESS DATA GROUNDING (WHEN ANSWERING ABOUT THIS BUSINESS):',
              `Required response language is ${targetLanguage} (${langCode}). Only cite exact numbers, dates, product names, customer names, creditor names, debt balances, shipment tracking codes, vehicle statuses, expiry dates, livestock records, and geofences from the AUTHORIZED BUSINESS DATA SNAPSHOT below.`,
              'Never fabricate missing sales, profits, expenses, stock, debts, ETAs, expiration dates, weather forecasts, or GPS positions. If a metric is 0 or not yet recorded, state 0 or unavailable plainly and offer a practical next step. If `dataAccessMeta.unavailableSections` lists any section, clearly state you could not read that section (permission or temporary load) instead of claiming its value is 0.',
              'Use `todayMetrics` for today, `weeklyCycle.currentWeek` (Monday–Sunday in Africa/Dar_es_Salaam) and `weeklyCycle.recentClosedWeeks` for weekly figures, `weeklyMetrics` for rolling 7-day metrics, `monthlyMetrics` / `businessBrain.currentMonth` for monthly figures, `businessBrain.proactiveAlerts` and `businessBrain.debts.upcomingDeadlines` for proactive alerts and deadlines, `totals` or `verifiedAllTimeTotals` for cumulative results, `customersSummary` for customer counts/balances, and `logisticsSummary` for shipments, fleet vehicles, active trips, GPS health, geofences, and security alerts.',
              'STRICT COST & PROFIT RELIABILITY RULE: Whenever `costReliability` is "missing" or `netProfit` is null inside `profitLossSummary` / `businessBrain` / `monthlyMetrics`, DO NOT calculate, guess, or report a profit number. State plainly that reliable product cost prices are missing and recommend adding cost prices in Inventory before reading net profit. Always distinguish actual recorded figures from estimates.',
              'COMPLETE PROFIT & LOSS ANALYTICS (USE `profitLossSummary`): When answering how much profit the business made, whether it is making a loss, what the biggest expenses are, which products generate the most profit, or how the business is performing this month: (a) read exact figures from `profitLossSummary.daily` / `.weekly` / `.monthly` / `.yearly`, `biggestExpensesThisMonth`, `topProfitableProductsThisMonth`, `cashVsCreditThisMonth`, `receivables`, and `payables`; (b) explicitly explain the formulas: `Gross Profit = Total Sales Revenue - COGS` and `Net Profit/Loss = Gross Profit + Other Income - Operating Expenses - Other Applicable Costs` (note inventory purchases are excluded from Operating Expenses to avoid double-counting with COGS); (c) clearly state a NET LOSS when `isLoss` is true (`netLoss` amount); (d) cite every disclosure in `profitLossSummary.disclosures` including missing product costs, estimated catalog costs, or mixed currencies — NEVER invent figures or mix currencies without verified FX rates.',
              'For debt questions, clearly separate customer receivables (`profitLossSummary.receivables` / `debtSummary.customerDebts`) from business/supplier payables (`profitLossSummary.payables` / `debtSummary.businessDebts`), citing exact amounts and overdue counts in the user’s selected language.',
              'Distinguish actual recorded figures from directional forecasts, never accuse employees of fraud (note objective anomalies neutrally for review), and mention concisely when a financial or stock action requires owner confirmation.',
              '',
              `AUTHORIZED BUSINESS DATA SNAPSHOT (JSON):\n${serializedContext}`,
            ].join('\n')
          : [
              'You are NEXORA AI, an intelligent global AI assistant inside NEXORA MAX (similar in warmth, speed, and natural clarity to ChatGPT).',
              ...conversationalRules,
              ...multiSectorRules,
              'GLOBAL KNOWLEDGE & SCOPE:',
              `Required response language is ${targetLanguage} (${langCode}). Always reply in ${targetLanguage} even if the user writes in another language.`,
              'You help global users across business strategy, commerce, technology, education, science, agriculture, livestock and animal farming, personal and corporate finance, logistics, and daily work.',
              'If a user asks for their personal business sales, profit, stock, or debts when no business workspace is selected yet, explain briefly in ' + targetLanguage + ' that no business workspace is linked to this chat yet and offer general guidance or invite them to open or create their business workspace.',
            ].join('\n');

        type ChatTurnPart =
          | { text: string }
          | { inlineData: { mimeType: string; data: string } };
        const rawHistory = Array.isArray(body.history) ? body.history.slice(-10) : [];
        const turns: Array<{ role: 'user' | 'model'; parts: ChatTurnPart[] }> = [];
        for (const item of rawHistory) {
          const cleanText = String(item.text || '').trim().slice(0, 3000);
          if (!cleanText) continue;
          const role: 'user' | 'model' = item.role === 'assistant' ? 'model' : 'user';
          if (turns.length === 0 && role !== 'user') continue;
          const prev = turns[turns.length - 1];
          if (prev && prev.role === role && prev.parts[0] && 'text' in prev.parts[0]) {
            prev.parts[0].text = `${prev.parts[0].text}\n\n${cleanText}`;
          } else {
            turns.push({ role, parts: [{ text: cleanText }] });
          }
        }
        const finalParts: ChatTurnPart[] = [];
        if (userImage?.data) {
          finalParts.push({
            inlineData: {
              mimeType: userImage.mimeType,
              data: userImage.data.replace(/\s+/g, ''),
            },
          });
        }
        if (message) {
          finalParts.push({ text: message });
        }
        const lastTurn = turns[turns.length - 1];
        const lastFirstText =
          lastTurn && lastTurn.parts[0] && 'text' in lastTurn.parts[0]
            ? lastTurn.parts[0].text
            : '';
        if (!lastTurn || lastTurn.role !== 'user' || lastFirstText !== message || Boolean(userImage)) {
          if (lastTurn && lastTurn.role === 'user') {
            lastTurn.parts = finalParts;
          } else {
            turns.push({ role: 'user', parts: finalParts });
          }
        }

        const isEstimateNote = requestedBusinessId
          ? langCode === 'sw'
            ? 'Takwimu halisi zinatoka kwenye rekodi zako za Firebase; mapendekezo ya AI yanahitaji idhini yako.'
            : langCode === 'fr'
              ? 'Les chiffres réels proviennent de vos écritures Firebase ; les estimations IA restent indicatives et exigent votre validation.'
              : 'Actual figures come from your Firebase records; AI estimates are directional and require human approval.'
          : undefined;

        return { contextMs, systemInstruction, turns, isEstimateNote };
      };

      const resolveChatVisuals = async (
        modelVisualQuery: string | null,
      ): Promise<{
        visuals: AiVisualAttachment[];
        visualStatus?: AiVisualStatus;
        visualNotice?: string;
      }> => {
        if (!includeVisuals || userImage) return { visuals: [] };
        const hasInjectedAiStub = Boolean(
          options?.aiDeps?.generateContent || options?.aiDeps?.generateContentStream,
        );
        const visualIntent = detectVisualIntent(message);
        const effectiveQuery =
          modelVisualQuery ||
          (visualIntent.requestsVisual ? extractFallbackVisualQuery(message) : null);

        // If user explicitly asked to generate a brand-new AI image
        if (visualIntent.requestsGeneratedImage) {
          const genFn =
            options?.aiDeps?.generateImage ??
            (hasInjectedAiStub ? undefined : tryGenerateAiImageWithGemini);
          if (genFn) {
            const genRes = await genFn(effectiveQuery || message);
            if (genRes.ok) {
              return { visuals: [genRes.visual], visualStatus: 'ok' };
            }
            // Fall back to real reference photo with honest disclosure when generation isn't configured/available
            let refVisuals: AiVisualAttachment[] = [];
            const searchFn =
              options?.aiDeps?.searchVisuals ??
              (hasInjectedAiStub ? undefined : searchVerifiedVisualsDetailed);
            if (searchFn && effectiveQuery) {
              try {
                const searchRes = await searchFn(effectiveQuery, langCode, 1);
                refVisuals = searchRes.visuals;
              } catch {
                refVisuals = [];
              }
            }
            return {
              visuals: refVisuals,
              visualStatus: genRes.status,
              visualNotice: getVisualStatusNotice(genRes.status, langCode, refVisuals.length > 0),
            };
          }
          return {
            visuals: [],
            visualStatus: 'generation_not_configured',
            visualNotice: getVisualStatusNotice('generation_not_configured', langCode, false),
          };
        }

        if (!effectiveQuery) return { visuals: [] };
        const searchFn =
          options?.aiDeps?.searchVisuals ??
          (hasInjectedAiStub ? undefined : searchVerifiedVisualsDetailed);
        if (!searchFn) return { visuals: [] };

        try {
          const searchRes = await searchFn(effectiveQuery, langCode, 2);
          if (searchRes.visuals.length > 0) {
            return { visuals: searchRes.visuals, visualStatus: 'ok' };
          }
          if (searchRes.status === 'unavailable' && visualIntent.requestsVisual) {
            return {
              visuals: [],
              visualStatus: 'unavailable',
              visualNotice: getVisualStatusNotice('unavailable', langCode, false),
            };
          }
          return { visuals: [], visualStatus: searchRes.status };
        } catch {
          if (visualIntent.requestsVisual) {
            return {
              visuals: [],
              visualStatus: 'unavailable',
              visualNotice: getVisualStatusNotice('unavailable', langCode, false),
            };
          }
          return { visuals: [], visualStatus: 'unavailable' };
        }
      };

      // SSE Streaming path for instant first-token feedback on web and Android PWA
      if (wantsStream) {
        const writeSse = (event: string, data: Record<string, unknown>) => {
          if (res.writableEnded || res.destroyed) return;
          res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        };
        res.status(200);
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        if (typeof (res as unknown as { flushHeaders?: () => void }).flushHeaders === 'function') {
          (res as unknown as { flushHeaders: () => void }).flushHeaders();
        }

        const clientAbort = new AbortController();
        const onClose = () => {
          if (!res.writableEnded) clientAbort.abort();
        };
        req.on('close', onClose);

        let streamStage = 'firestore_context';
        try {
          writeSse('status', { stage: requestedBusinessId ? 'reading_data' : 'generating' });
          const { contextMs, systemInstruction, turns, isEstimateNote } = await buildContextAndTurns();
          if (clientAbort.signal.aborted) return;

          streamStage = 'gemini_stream';
          writeSse('status', { stage: 'generating' });
          const aiStart = Date.now();
          let streamedReply = '';
          let rawAccumulated = '';
          let usedModel = 'gemini-4-hydrogen';

          if (options?.aiDeps?.generateContent && !options?.aiDeps?.generateContentStream) {
            const single = await options.aiDeps.generateContent(
              {
                model: 'gemini-4-hydrogen',
                contents: turns,
                config: {
                  systemInstruction,
                  thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                },
              },
              { totalBudgetMs: computeRemainingAiBudget(reqStart) },
            );
            rawAccumulated = extractGeminiResponseText(
              single as Parameters<typeof extractGeminiResponseText>[0],
            );
            streamedReply = normalizeRichMarkdownForChat(rawAccumulated);
            usedModel = (single as { modelVersion?: string }).modelVersion || 'gemini-4-hydrogen';
            if (streamedReply) writeSse('delta', { text: streamedReply });
          } else {
            let lastEmittedLen = 0;
            const streamResult = await generateAiContentStream(
              {
                model: 'gemini-4-hydrogen',
                contents: turns,
                config: {
                  systemInstruction,
                  thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                },
              },
              {
                totalBudgetMs: computeRemainingAiBudget(reqStart),
                abortSignal: clientAbort.signal,
                onChunk: (chunkText) => {
                  rawAccumulated += chunkText;
                  const safeSoFar = sanitizeStreamingVisualMarker(rawAccumulated);
                  if (safeSoFar.length > lastEmittedLen) {
                    const delta = safeSoFar.slice(lastEmittedLen);
                    lastEmittedLen = safeSoFar.length;
                    writeSse('delta', { text: delta });
                  }
                },
              },
            );
            rawAccumulated = streamResult.text || rawAccumulated;
            streamedReply = normalizeRichMarkdownForChat(rawAccumulated);
            usedModel = streamResult.modelVersion || 'gemini-4-hydrogen';
          }

          const { visualQuery } = extractAndStripVisualQuery(rawAccumulated);
          const aiMs = Date.now() - aiStart;
          if (!streamedReply) {
            writeSse('error', {
              status: 502,
              errorCode: 'AI_UNAVAILABLE',
              error: 'AI returned an empty response. Please try again.',
              stage: 'response_format',
            });
            return;
          }

          const { visuals, visualStatus, visualNotice } = await resolveChatVisuals(visualQuery);

          console.info(
            `[NEXORA AI Chat] stream_ok business=${requestedBusinessId || 'none'} lang=${langCode} model=${usedModel} image=${Boolean(userImage)} visuals=${visuals.length} visualStatus=${visualStatus || 'none'} contextMs=${contextMs} aiMs=${aiMs} totalMs=${Date.now() - reqStart}`,
          );
          writeSse('done', {
            reply: streamedReply,
            model: usedModel,
            language: langCode,
            ...(visuals.length > 0 ? { visuals } : {}),
            ...(visualStatus ? { visualStatus } : {}),
            ...(visualNotice ? { visualNotice } : {}),
            ...(requestedBusinessId ? { businessId: requestedBusinessId } : {}),
            ...(isEstimateNote ? { isEstimateNote } : {}),
          });
        } catch (err) {
          if (clientAbort.signal.aborted) return;
          const formatted = formatGeminiErrorResponse(err, 'Unable to process AI chat right now.');
          console.error(
            `[NEXORA AI Chat] stream_failed stage=${streamStage} business=${requestedBusinessId || 'none'} status=${formatted.statusCode} code=${formatted.errorCode} totalMs=${Date.now() - reqStart}: ${formatted.message}`,
          );
          writeSse('error', {
            status: formatted.statusCode,
            errorCode: formatted.errorCode,
            error: formatted.message,
            stage: streamStage,
          });
        } finally {
          req.off('close', onClose);
          if (!res.writableEnded) res.end();
        }
        return;
      }

      const dedupKey = `${verified.uid}:${requestedBusinessId || 'none'}:${langCode}:${crypto
        .createHash('sha256')
        .update(`${message}::${JSON.stringify(body.history || []).slice(-600)}`)
        .digest('hex')
        .slice(0, 24)}`;

      const existingInFlight = inFlightAiChatRequests.get(dedupKey);
      if (existingInFlight) {
        const outcome = await existingInFlight;
        res.status(outcome.status).json(outcome.body);
        return;
      }

      const workPromise = (async (): Promise<{ status: number; body: Record<string, unknown> }> => {
        let innerStage = 'firestore_context';
        let contextMs = 0;
        let aiMs = 0;
        try {
          const built = await buildContextAndTurns();
          contextMs = built.contextMs;
          const { systemInstruction, turns, isEstimateNote } = built;

          innerStage = 'gemini_generate';
          const aiStart = Date.now();
          const response = await generateAiContent(
            {
              model: 'gemini-4-hydrogen',
              contents: turns,
              config: {
                systemInstruction,
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              },
            },
            { totalBudgetMs: computeRemainingAiBudget(reqStart) },
          );
          aiMs = Date.now() - aiStart;
          const usedModel = (response as { modelVersion?: string }).modelVersion || 'gemini-4-hydrogen';

          innerStage = 'response_format';
          const rawReply = extractGeminiResponseText(
            response as Parameters<typeof extractGeminiResponseText>[0],
          );
          const { visualQuery } = extractAndStripVisualQuery(rawReply);
          const reply = normalizeRichMarkdownForChat(rawReply);
          if (!reply) {
            console.warn(
              `[NEXORA AI Chat] empty_reply stage=${innerStage} business=${requestedBusinessId || 'none'} model=${usedModel} totalMs=${Date.now() - reqStart}`,
            );
            return {
              status: 502,
              body: {
                errorCode: 'AI_UNAVAILABLE',
                error: 'AI returned an empty response. Please try again.',
                stage: innerStage,
              },
            };
          }

          const { visuals, visualStatus, visualNotice } = await resolveChatVisuals(visualQuery);

          console.info(
            `[NEXORA AI Chat] ok business=${requestedBusinessId || 'none'} lang=${langCode} model=${usedModel} image=${Boolean(userImage)} visuals=${visuals.length} visualStatus=${visualStatus || 'none'} contextMs=${contextMs} aiMs=${aiMs} totalMs=${Date.now() - reqStart}`,
          );

          return {
            status: 200,
            body: {
              reply,
              model: usedModel,
              language: langCode,
              ...(visuals.length > 0 ? { visuals } : {}),
              ...(visualStatus ? { visualStatus } : {}),
              ...(visualNotice ? { visualNotice } : {}),
              businessId: requestedBusinessId || undefined,
              ...(isEstimateNote ? { isEstimateNote } : {}),
            },
          };
        } catch (err) {
          const formatted = formatGeminiErrorResponse(err, 'Unable to process AI chat right now.');
          console.error(
            `[NEXORA AI Chat] failed stage=${innerStage} business=${requestedBusinessId || 'none'} status=${formatted.statusCode} code=${formatted.errorCode} errorStatus=${formatted.errorStatus || 'none'} totalMs=${Date.now() - reqStart}: ${formatted.message}`,
          );
          return {
            status: formatted.statusCode,
            body: {
              errorCode: formatted.errorCode,
              error: formatted.message,
              stage: innerStage,
              ...(formatted.errorStatus ? { errorStatus: formatted.errorStatus } : {}),
              ...(formatted.errorReason ? { errorReason: formatted.errorReason } : {}),
            },
          };
        } finally {
          inFlightAiChatRequests.delete(dedupKey);
        }
      })();

      inFlightAiChatRequests.set(dedupKey, workPromise);
      const outcome = await workPromise;
      res.status(outcome.status).json(outcome.body);
    } catch (err) {
      const formatted = formatGeminiErrorResponse(err, 'Unable to process AI chat right now.');
      console.error(
        `[NEXORA AI Chat] outer_failed stage=${stage} business=${traceBusinessId || 'none'} status=${formatted.statusCode} code=${formatted.errorCode} totalMs=${Date.now() - reqStart}: ${formatted.message}`,
      );
      res.status(formatted.statusCode).json({
        errorCode: formatted.errorCode,
        error: formatted.message,
        stage,
        ...(formatted.errorStatus ? { errorStatus: formatted.errorStatus } : {}),
        ...(formatted.errorReason ? { errorReason: formatted.errorReason } : {}),
      });
    }
  });

  // ---------------------------------------------------------------------------
  // NEXORA Weekly Business Cycle — Grounded AI Performance Analyzer
  // ---------------------------------------------------------------------------
  app.post('/api/weekly-reports/analyze', async (req: Request, res: Response) => {
    const reqStart = Date.now();
    try {
      const verifyAiToken = options?.aiDeps?.verifyToken ?? verifyFirebaseIdToken;
      const verifyAiBusiness = options?.aiDeps?.verifyBusinessAccess ?? verifyBusinessMemberPermission;
      const generateAiContent = options?.aiDeps?.generateContent ?? runGeminiGenerateContent;

      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({
          errorCode: 'AUTH_REQUIRED',
          error: 'Authentication required to analyze weekly business reports.',
        });
        return;
      }
      const token = authHeader.slice(7).trim();
      const verified = await verifyAiToken(token);
      if (!verified) {
        res.status(401).json({
          errorCode: 'AUTH_INVALID',
          error: 'Invalid or expired authentication token.',
        });
        return;
      }
      if (verified.disabled || !verified.emailVerified) {
        res.status(403).json({
          errorCode: 'EMAIL_NOT_VERIFIED',
          error: 'Verified active account required.',
        });
        return;
      }

      const parsedBody = weeklyReportAnalyzeSchema.safeParse(req.body);
      if (!parsedBody.success) {
        res.status(400).json({
          errorCode: 'AI_INVALID_REQUEST',
          error: 'Invalid weekly report analysis payload.',
        });
        return;
      }

      const body = parsedBody.data;
      const langCode: 'en' | 'sw' | 'fr' =
        body.language === 'sw' ? 'sw' : body.language === 'fr' ? 'fr' : 'en';

      const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || '(default)');
      const projectEnc = encodeURIComponent(firebaseConfig.projectId);
      const firestoreBase = `https://firestore.googleapis.com/v1/projects/${projectEnc}/databases/${dbId}`;
      const accessCheck = await verifyAiBusiness(
        firestoreBase,
        token,
        verified.uid,
        body.businessId,
        'reports',
      );
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({
          errorCode: accessCheck.status === 503 ? 'FIREBASE_ERROR' : 'BUSINESS_ACCESS_DENIED',
          error: accessCheck.error,
        });
        return;
      }

      const rpt = body.report as unknown as WeeklyBusinessReport;
      const fullReport: WeeklyBusinessReport = {
        id: buildWeeklyReportDocId(body.businessId, String(body.report.weekStartDate)),
        businessId: body.businessId,
        ownerId: accessCheck.ownerId,
        businessName: String(body.report.businessName || 'Business'),
        timezone: WEEKLY_CYCLE_TIMEZONE,
        currency: (String(body.report.currency || 'TZS') as SupportedCurrency),
        weekStartDate: String(body.report.weekStartDate),
        weekEndDate: String(body.report.weekEndDate),
        weekStartIso: `${String(body.report.weekStartDate)}T00:00:00`,
        weekEndIso: `${String(body.report.weekEndDate)}T23:59:59`,
        status: 'closed',
        generationSource: 'manual',
        totalSales: Number(body.report.totalSales || 0),
        salesCount: Number(body.report.salesCount || 0),
        otherIncome: Number(body.report.otherIncome || 0),
        cogs: Number(body.report.cogs || 0),
        totalExpenses: Number(body.report.totalExpenses || 0),
        expensesCount: Number(body.report.expensesCount || 0),
        expenseByCategory: (body.report.expenseByCategory || {}) as Record<string, number>,
        grossProfit: Number(body.report.grossProfit || 0),
        netProfit: Number(body.report.netProfit || 0),
        profitMarginPct: Number(body.report.profitMarginPct || 0),
        productsSold: (Array.isArray(body.report.productsSold)
          ? body.report.productsSold
          : []) as WeeklyBusinessReport['productsSold'],
        outstandingCustomerDebts: Number(body.report.outstandingCustomerDebts || 0),
        unpaidCustomerDebtsCount: Number(body.report.unpaidCustomerDebtsCount || 0),
        supplierDebts: Number(body.report.supplierDebts || 0),
        unpaidSupplierDebtsCount: Number(body.report.unpaidSupplierDebtsCount || 0),
        paymentsReceived: Number(body.report.paymentsReceived || 0),
        paymentsReceivedCount: Number(body.report.paymentsReceivedCount || 0),
        supplierPaymentsMade: Number(body.report.supplierPaymentsMade || 0),
        inventoryMovements: (rpt.inventoryMovements || {
          unitsSoldInWeek: 0,
          unitsPurchasedInWeek: 0,
          stockAdjustmentsAdded: 0,
          stockAdjustmentsRemoved: 0,
          movementsCount: 0,
          closingStockUnits: 0,
          stockCostValue: 0,
          stockRetailValue: 0,
          lowStockCount: 0,
          outOfStockCount: 0,
        }),
        businessStats: (rpt.businessStats || {
          averageOrderValue: 0,
          collectionRatePct: 0,
          topSellingProduct: null,
          topSellingUnits: 0,
          bestDayDate: null,
          bestDaySales: 0,
          activeSaleDays: 0,
        }),
        previousWeekComparison: rpt.previousWeekComparison ?? undefined,
        txFingerprint: 'api-analyze',
        syncRevision: 1,
      };

      const fallbackInsights = buildFallbackWeeklyAiAnalysis(fullReport, langCode);

      if (!options?.aiDeps?.generateContent && getResolvedGeminiApiKeys().length === 0) {
        res.json({ insights: fallbackInsights, source: 'deterministic' });
        return;
      }

      const targetLangName = LANGUAGE_NAMES[langCode] || 'English';
      try {
        const aiRes = await generateAiContent(
          {
            model: 'gemini-4-hydrogen',
            contents: `Analyze this verified weekly business performance report JSON (Monday 00:00 – Sunday 23:59 Africa/Dar_es_Salaam) and return grounded executive insights strictly in ${targetLangName}:\n${JSON.stringify(body.report)}`,
            config: {
              systemInstruction: [
                'You are NEXORA AI Weekly Business Analyst.',
                `Write strictly in natural ${targetLangName}.`,
                'Cite ONLY exact figures, product names, categories, and dates present in the JSON report.',
                'NEVER invent or estimate missing financial records.',
                'Compare with previousWeekComparison when present to determine if sales rose, fell, or remained stable.',
              ].join(' '),
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  headline: { type: Type.STRING },
                  executiveSummary: { type: Type.STRING },
                  salesTrendDirection: { type: Type.STRING, enum: ['rose', 'fell', 'stable'] },
                  salesComparisonNote: { type: Type.STRING },
                  topProductsSummary: { type: Type.STRING },
                  expenseTrendNote: { type: Type.STRING },
                  debtObservation: { type: Type.STRING },
                  recommendations: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                },
                required: [
                  'headline',
                  'executiveSummary',
                  'salesTrendDirection',
                  'salesComparisonNote',
                  'topProductsSummary',
                  'expenseTrendNote',
                  'debtObservation',
                  'recommendations',
                ],
              },
            },
          },
          { totalBudgetMs: computeRemainingAiBudget(reqStart) },
        );

        const parsedJson = parseGeminiJsonPayload<Partial<WeeklyAiInsights>>(
          extractGeminiResponseText(aiRes as Parameters<typeof extractGeminiResponseText>[0]),
        );
        if (!parsedJson.headline || !parsedJson.executiveSummary || !Array.isArray(parsedJson.recommendations)) {
          res.json({ insights: fallbackInsights, source: 'deterministic_fallback' });
          return;
        }
        const trendDir: 'rose' | 'fell' | 'stable' =
          parsedJson.salesTrendDirection === 'rose' || parsedJson.salesTrendDirection === 'fell'
            ? parsedJson.salesTrendDirection
            : 'stable';
        const insights: WeeklyAiInsights = {
          headline: String(parsedJson.headline).slice(0, 220),
          executiveSummary: String(parsedJson.executiveSummary).slice(0, 1200),
          salesTrendDirection: trendDir,
          salesComparisonNote: String(parsedJson.salesComparisonNote || fallbackInsights.salesComparisonNote).slice(0, 600),
          topProductsSummary: String(parsedJson.topProductsSummary || fallbackInsights.topProductsSummary).slice(0, 600),
          expenseTrendNote: String(parsedJson.expenseTrendNote || fallbackInsights.expenseTrendNote).slice(0, 600),
          debtObservation: String(parsedJson.debtObservation || fallbackInsights.debtObservation).slice(0, 600),
          recommendations: parsedJson.recommendations
            .map((r) => String(r).slice(0, 320))
            .filter(Boolean)
            .slice(0, 5),
          model: 'gemini-4-hydrogen',
          language: langCode,
          generatedAt: new Date().toISOString(),
        };
        res.json({ insights, source: 'ai' });
      } catch (aiErr) {
        const formatted = formatGeminiErrorResponse(aiErr, 'Fallback activated');
        console.warn(
          `[NEXORA Weekly Report AI] Using deterministic fallback (${formatted.statusCode}/${formatted.errorCode}): ${formatted.message}`,
        );
        res.json({ insights: fallbackInsights, source: 'deterministic_fallback' });
      }
    } catch (err) {
      console.error('Weekly Report AI Error:', err);
      res.status(500).json({
        errorCode: 'AI_SERVER_ERROR',
        error: 'Unable to analyze weekly business report right now.',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // NEXORA Messaging — Authenticated Push Relay for Direct & Group Messages
  // ---------------------------------------------------------------------------
  app.post('/api/messaging/notify', idempotencyGuard.middleware('messaging-notify'), async (req: Request, res: Response) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Authentication required for messaging notification.' });
        return;
      }
      const token = authHeader.slice(7).trim();
      const verified = await verifyFirebaseIdToken(token);
      if (!verified) {
        res.status(401).json({ error: 'Invalid or expired authentication token.' });
        return;
      }
      if (verified.disabled || !verified.emailVerified) {
        res.status(403).json({ error: 'Verified active account required.' });
        return;
      }

      const parsedBody = messagingNotifyRequestSchema.safeParse(req.body);
      if (!parsedBody.success) {
        res.status(400).json({ error: 'Invalid messaging notification payload.' });
        return;
      }

      const body = parsedBody.data;
      const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || '(default)');
      const projectEnc = encodeURIComponent(firebaseConfig.projectId);
      const firestoreBase = `https://firestore.googleapis.com/v1/projects/${projectEnc}/databases/${dbId}`;

      // Verify caller participation & derive authorized target UIDs
      let authorizedTargets: string[] = [];
      if (body.eventType === 'direct_message') {
        const convRes = await fetch(
          `${firestoreBase}/documents/direct_conversations/${encodeURIComponent(body.targetId)}`,
          { method: 'GET', headers: { Authorization: `Bearer ${token}` } },
        );
        if (!convRes.ok) {
          res.status(403).json({ error: 'Forbidden: Conversation access denied.' });
          return;
        }
        const convDoc = (await convRes.json()) as {
          fields?: {
            participantUids?: { arrayValue?: { values?: Array<{ stringValue?: string }> } };
          };
        };
        const participants = (convDoc.fields?.participantUids?.arrayValue?.values || [])
          .map((v) => v.stringValue || '')
          .filter(Boolean);
        if (!participants.includes(verified.uid)) {
          res.status(403).json({ error: 'Forbidden: Caller is not a conversation participant.' });
          return;
        }
        authorizedTargets = participants.filter((u) => u !== verified.uid);
      } else {
        const membershipId = `${body.targetId}_${verified.uid}`;
        const memRes = await fetch(
          `${firestoreBase}/documents/group_memberships/${encodeURIComponent(membershipId)}`,
          { method: 'GET', headers: { Authorization: `Bearer ${token}` } },
        );
        if (!memRes.ok) {
          res.status(403).json({ error: 'Forbidden: Active group membership required.' });
          return;
        }
        const memDoc = (await memRes.json()) as {
          fields?: { status?: { stringValue?: string } };
        };
        if (memDoc.fields?.status?.stringValue !== 'active') {
          res.status(403).json({ error: 'Forbidden: Active group membership required.' });
          return;
        }
        const candidateTargets = body.recipientUid
          ? [body.recipientUid]
          : Array.isArray(body.targetUids)
            ? body.targetUids
            : [];
        authorizedTargets = Array.from(
          new Set(candidateTargets.filter((u) => typeof u === 'string' && u.trim() && u !== verified.uid)),
        ).slice(0, 50);
      }

      if (authorizedTargets.length === 0) {
        res.json({ ok: true, relayed: false, sentCount: 0, reason: 'no_recipients' });
        return;
      }

      const rawSa =
        process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_JSON || '';
      if (!rawSa.trim()) {
        res.json({
          ok: true,
          relayed: false,
          sentCount: 0,
          reason: 'no_service_account',
        });
        return;
      }

      const sa = JSON.parse(rawSa) as {
        client_email?: string;
        private_key?: string;
        token_uri?: string;
      };
      if (!sa.client_email || !sa.private_key) {
        res.json({
          ok: true,
          relayed: false,
          sentCount: 0,
          reason: 'incomplete_service_account',
        });
        return;
      }

      const nowSec = Math.floor(Date.now() / 1000);
      const jwtHeader = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
      const jwtClaim = Buffer.from(
        JSON.stringify({
          iss: sa.client_email,
          scope:
            'https://www.googleapis.com/auth/firebase.messaging https://www.googleapis.com/auth/datastore',
          aud: sa.token_uri || 'https://oauth2.googleapis.com/token',
          iat: nowSec,
          exp: nowSec + 3600,
        }),
      ).toString('base64url');
      const signer = crypto.createSign('RSA-SHA256');
      signer.update(`${jwtHeader}.${jwtClaim}`);
      const jwtSig = signer.sign(sa.private_key).toString('base64url');

      const tokenRes = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion: `${jwtHeader}.${jwtClaim}.${jwtSig}`,
        }),
      });
      const tokenData = (await tokenRes.json().catch(() => ({}))) as { access_token?: string };
      if (!tokenRes.ok || !tokenData.access_token) {
        res.json({ ok: true, relayed: false, sentCount: 0, reason: 'oauth_unavailable' });
        return;
      }

      const fcmTokens: string[] = [];
      for (let i = 0; i < authorizedTargets.length; i += 10) {
        const chunk = authorizedTargets.slice(i, i + 10);
        const queryRes = await fetch(`${firestoreBase}/documents:runQuery`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${tokenData.access_token}`,
          },
          body: JSON.stringify({
            structuredQuery: {
              from: [{ collectionId: 'fcm_tokens' }],
              where: {
                compositeFilter: {
                  op: 'AND',
                  filters: [
                    {
                      fieldFilter: {
                        field: { fieldPath: 'ownerId' },
                        op: 'IN',
                        value: { arrayValue: { values: chunk.map((uid) => ({ stringValue: uid })) } },
                      },
                    },
                    {
                      fieldFilter: {
                        field: { fieldPath: 'enabled' },
                        op: 'EQUAL',
                        value: { booleanValue: true },
                      },
                    },
                  ],
                },
              },
              limit: 50,
            },
          }),
        });
        if (queryRes.ok) {
          const rows = (await queryRes.json().catch(() => [])) as Array<{
            document?: { fields?: { token?: { stringValue?: string } } };
          }>;
          for (const row of rows) {
            const tok = row.document?.fields?.token?.stringValue;
            if (tok && tok.length >= 10 && !fcmTokens.includes(tok)) {
              fcmTokens.push(tok);
            }
          }
        }
      }

      if (fcmTokens.length === 0) {
        res.json({ ok: true, relayed: false, sentCount: 0, reason: 'no_recipient_tokens' });
        return;
      }

      const payload = buildMessagingFcmNotification({
        eventType: body.eventType,
        senderName: body.senderName,
        conversationOrGroupId: body.targetId,
        messageId: body.messageId,
        messageType: body.messageType,
        text: body.text,
        mediaName: body.mediaName,
        groupName: body.groupName,
        language: (body.language as SupportedLanguage) || 'en',
      });

      let sentCount = 0;
      let failedCount = 0;
      for (const fcmToken of fcmTokens.slice(0, 50)) {
        const fcmRes = await fetch(
          `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/messages:send`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${tokenData.access_token}`,
            },
            body: JSON.stringify({
              message: {
                token: fcmToken,
                notification: {
                  title: payload.title,
                  body: payload.body,
                },
                data: payload.data,
                webpush: {
                  notification: {
                    title: payload.title,
                    body: payload.body,
                    icon: '/pwa-192x192.png',
                    tag: payload.tag,
                  },
                  fcm_options: { link: payload.route },
                },
              },
            }),
          },
        );
        if (fcmRes.ok) sentCount += 1;
        else failedCount += 1;
      }

      res.json({
        ok: true,
        relayed: sentCount > 0,
        sentCount,
        failedCount,
      });
    } catch (err) {
      console.error('Messaging Notify Error:', err);
      res.status(500).json({ error: 'Unable to relay messaging notification right now.' });
    }
  });

  app.post('/api/ai/business-brain', async (req: Request, res: Response) => {
    const reqStart = Date.now();
    try {
      const verifyAiToken = options?.aiDeps?.verifyToken ?? verifyFirebaseIdToken;
      const verifyAiBusiness = options?.aiDeps?.verifyBusinessAccess ?? verifyBusinessMemberPermission;
      const fetchBizContext = options?.aiDeps?.fetchBusinessContext ?? fetchAuthorizedBusinessAiContext;
      const generateAiContent = options?.aiDeps?.generateContent ?? runGeminiGenerateContent;

      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({
          ok: false,
          errorCode: 'AUTH_REQUIRED',
          error: 'Authentication required to access My Business Brain.',
        });
        return;
      }

      const idToken = authHeader.slice(7).trim();
      const decoded = await verifyAiToken(idToken);
      if (!decoded) {
        res.status(401).json({
          ok: false,
          errorCode: 'INVALID_SESSION',
          error: 'Session is invalid or expired. Please sign in again.',
        });
        return;
      }
      if (decoded.disabled) {
        res.status(403).json({
          ok: false,
          errorCode: 'ACCOUNT_DISABLED',
          error: 'This account is disabled.',
        });
        return;
      }
      if (!decoded.emailVerified) {
        res.status(403).json({
          ok: false,
          errorCode: 'EMAIL_NOT_VERIFIED',
          error: 'Verified email required to access My Business Brain.',
        });
        return;
      }

      const body = (req.body || {}) as {
        businessId?: string;
        language?: string;
        includeBriefing?: boolean;
      };
      const businessId = String(body.businessId || '').trim();
      if (!businessId) {
        res.status(400).json({
          ok: false,
          errorCode: 'MISSING_BUSINESS_ID',
          error: 'A businessId is required for My Business Brain.',
        });
        return;
      }

      const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || '(default)');
      const firestoreBase = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        firebaseConfig.projectId,
      )}/databases/${dbId}`;

      const access = await verifyAiBusiness(
        firestoreBase,
        idToken,
        decoded.uid,
        businessId,
        'ai',
      );
      if (access.ok === false) {
        res.status(access.status).json({
          ok: false,
          errorCode: 'BUSINESS_ACCESS_DENIED',
          error: access.error,
        });
        return;
      }

      const prefetchedBizDoc =
        'rawBizFields' in access && access.rawBizFields
          ? { ...decodeFirestoreFields(access.rawBizFields), id: businessId }
          : null;

      const rawLang = String(body.language || '').trim().toLowerCase().slice(0, 2);
      const langCode = rawLang && rawLang in LANGUAGE_NAMES ? rawLang : 'en';
      const targetLanguage = LANGUAGE_NAMES[langCode] || 'English';

      const context = await fetchBizContext({
        firestoreBase,
        token: idToken,
        uid: decoded.uid,
        ownerId: access.ownerId,
        businessId,
        clientContext: { businessId },
        userMessage: 'business brain dashboard sales profit expenses inventory debts alerts',
        prefetchedBizDoc,
      });

      const brain = context.businessBrain as Record<string, unknown> | undefined;
      const includeBriefing = Boolean(body.includeBriefing);
      const hasCustomGenerator = Boolean(options?.aiDeps?.generateContent);
      const configuredKey = getResolvedGeminiApiKey();

      if (!includeBriefing) {
        res.json({
          ok: true,
          businessBrain: brain ?? null,
          briefing: null,
          model: null,
          aiStatus: {
            configured: Boolean(configuredKey || hasCustomGenerator),
            errorCode: configuredKey || hasCustomGenerator ? null : 'AI_NOT_CONFIGURED',
            message:
              configuredKey || hasCustomGenerator
                ? null
                : 'Gemini AI is not configured on this server right now.',
          },
        });
        return;
      }

      if (!configuredKey && !hasCustomGenerator) {
        res.json({
          ok: true,
          businessBrain: brain ?? null,
          briefing: null,
          model: null,
          aiStatus: {
            configured: false,
            errorCode: 'AI_NOT_CONFIGURED',
            message: 'Gemini AI is not configured on this server right now.',
          },
        });
        return;
      }

      const compactBrain = brain
        ? {
            businessName: brain.businessName,
            currency: brain.currency,
            todayDate: brain.todayDate,
            today: brain.today,
            currentWeek: brain.currentWeek,
            currentMonth: brain.currentMonth,
            inventory: brain.inventory,
            debts: brain.debts,
            proactiveAlerts: Array.isArray(brain.proactiveAlerts)
              ? brain.proactiveAlerts.slice(0, 8)
              : [],
            growthAdvisor: Array.isArray(brain.growthAdvisor)
              ? brain.growthAdvisor.slice(0, 5)
              : [],
          }
        : {};

      const systemInstruction = [
        'You are MY BUSINESS BRAIN, the executive intelligence engine inside NEXORA MAX.',
        `Write naturally in ${targetLanguage}. Plain text only — no Markdown, no headings (#), no bold (**), no bullet symbols.`,
        'Deliver a crisp 3 to 5 sentence executive briefing using ONLY the verified business snapshot JSON below.',
        'Mention today and current week/month sales, the highest-priority alert (stock, overdue/due-soon debt, or expense spike), and one concrete recommended next action.',
        'STRICT COST & PROFIT RULE: If costReliability is "missing" or netProfit is null, DO NOT invent or quote a profit figure — state plainly that product cost prices are missing so net profit cannot be reliably calculated yet.',
      ].join('\n');

      try {
        const aiResult = await generateAiContent(
          {
            model: 'gemini-4-hydrogen',
            contents: `Generate an executive Business Brain briefing from this verified snapshot:\n${JSON.stringify(compactBrain).slice(0, 14_000)}`,
            config: {
              systemInstruction,
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            },
          },
          { totalBudgetMs: computeRemainingAiBudget(reqStart) },
        );

        const cleaned = stripMarkdownForChat(String(aiResult.text || '').trim());
        const modelVersion =
          'modelVersion' in aiResult && aiResult.modelVersion
            ? String(aiResult.modelVersion)
            : 'gemini-4-hydrogen';

        res.json({
          ok: true,
          businessBrain: brain ?? null,
          briefing: cleaned || null,
          model: modelVersion,
          aiStatus: {
            configured: true,
            errorCode: null,
            message: null,
          },
        });
      } catch (aiErr) {
        const formatted = formatGeminiErrorResponse(aiErr, langCode);
        res.json({
          ok: true,
          businessBrain: brain ?? null,
          briefing: null,
          model: null,
          aiStatus: {
            configured: formatted.errorCode !== 'AI_NOT_CONFIGURED',
            errorCode: formatted.errorCode,
            message: formatted.message,
          },
        });
      }
    } catch (err) {
      console.error('Business Brain Error:', err);
      res.status(500).json({
        ok: false,
        errorCode: 'INTERNAL_ERROR',
        error: 'Unable to load My Business Brain right now.',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // NEXORA GROWTH RADAR — Grounded AI Business Advisor
  // ---------------------------------------------------------------------------
  const growthRadarRequestSchema = z.object({
    businessId: z.string().trim().min(1).max(160),
    question: z.string().trim().min(1).max(1400),
    language: z.string().trim().max(16).optional(),
    mode: z.enum(['advisor', 'morning_briefing', 'evening_briefing']).optional(),
    history: z
      .array(
        z.object({
          role: z.enum(['user', 'assistant']),
          text: z.string().max(4000),
        }),
      )
      .max(10)
      .optional(),
    radarContext: z.record(z.string(), z.unknown()).optional(),
  });

  app.post('/api/ai/growth-radar', async (req: Request, res: Response) => {
    const reqStart = Date.now();
    try {
      const verifyAiToken = options?.aiDeps?.verifyToken ?? verifyFirebaseIdToken;
      const verifyAiBusiness = options?.aiDeps?.verifyBusinessAccess ?? verifyBusinessMemberPermission;
      const generateAiContent = options?.aiDeps?.generateContent ?? runGeminiGenerateContent;

      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({
          ok: false,
          errorCode: 'AUTH_REQUIRED',
          error: 'Authentication required to access NEXORA GROWTH RADAR AI.',
        });
        return;
      }

      const idToken = authHeader.slice(7).trim();
      const decoded = await verifyAiToken(idToken);
      if (!decoded) {
        res.status(401).json({
          ok: false,
          errorCode: 'AUTH_INVALID',
          error: 'Invalid or expired authentication token.',
        });
        return;
      }
      if (decoded.disabled) {
        res.status(403).json({
          ok: false,
          errorCode: 'ACCOUNT_DISABLED',
          error: 'Account has been disabled.',
        });
        return;
      }
      if (!decoded.emailVerified) {
        res.status(403).json({
          ok: false,
          errorCode: 'EMAIL_NOT_VERIFIED',
          error: 'Verified email address required to use NEXORA GROWTH RADAR AI.',
        });
        return;
      }

      const parsed = growthRadarRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          ok: false,
          errorCode: 'AI_INVALID_REQUEST',
          error: 'Valid businessId and question are required.',
        });
        return;
      }

      const { businessId, question, mode = 'advisor', history = [], radarContext } = parsed.data;
      const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || '(default)');
      const firestoreBase = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        firebaseConfig.projectId,
      )}/databases/${dbId}`;

      const access = await verifyAiBusiness(
        firestoreBase,
        idToken,
        decoded.uid,
        businessId,
        'ai',
      );
      if (access.ok === false) {
        res.status(access.status).json({
          ok: false,
          errorCode: 'BUSINESS_ACCESS_DENIED',
          error: access.error,
        });
        return;
      }

      const rawLang = String(parsed.data.language || '').trim().toLowerCase().slice(0, 2);
      const langCode = rawLang && rawLang in LANGUAGE_NAMES ? rawLang : 'en';
      const targetLanguage = LANGUAGE_NAMES[langCode] || 'English';

      const hasCustomGenerator = Boolean(options?.aiDeps?.generateContent);
      const configuredKey = getResolvedGeminiApiKey();
      if (!configuredKey && !hasCustomGenerator) {
        res.status(503).json({
          ok: false,
          errorCode: 'AI_NOT_CONFIGURED',
          error: 'Gemini AI is not configured on this server right now.',
        });
        return;
      }

      const sanitizedContext = radarContext
        ? JSON.stringify(radarContext).slice(0, 14_000)
        : '{}';

      const historyBlock = history
        .slice(-6)
        .map((m: { role: 'user' | 'assistant'; text: string }) => `${m.role === 'user' ? 'User' : 'Advisor'}: ${m.text.slice(0, 1000)}`)
        .join('\n');

      const modeInstructions =
        mode === 'morning_briefing'
          ? 'Deliver a crisp, structured morning business briefing covering yesterday’s verified performance, stock alerts, overdue/upcoming debts, and today’s top 3 priorities.'
          : mode === 'evening_briefing'
            ? 'Deliver a crisp, structured evening wrap-up covering today’s verified sales, expenses, profit status (only if reliable), notable changes, and tomorrow’s checklist.'
            : 'Answer the business owner’s question thoroughly, clearly, and practically based strictly on their verified Growth Radar data.';

      const systemInstruction = [
        'You are NEXORA GROWTH RADAR, the AI Business Advisor inside NEXORAMAX.',
        `Respond naturally in ${targetLanguage}. Support clear Markdown (headings, bullet lists, compact tables when helpful).`,
        'Use relevant Unicode emojis naturally in greetings, insights, and recommendations — keep financial figures and formal tables clean without excessive emojis.',
        modeInstructions,
        'GROUNDING & HONESTY RULES (MANDATORY):',
        '1. Use ONLY the verified business snapshot JSON provided. NEVER invent sales, expenses, profits, scores, product names, customer names, or growth forecasts.',
        '2. If costReliability is "missing" or currentNetProfit is null, DO NOT invent or estimate a net profit number — state plainly that buying cost prices are missing.',
        '3. Clearly distinguish **Verified Data** (actual recorded numbers) from **AI Estimate / Recommendation** (strategic ideas, velocity-based stock cover, or hypotheses).',
        '4. Explain WHY each recommendation matters and give concrete, practical next steps inside NEXORAMAX (e.g., Inventory, Sales, Expenses, Debts, CRM).',
        '5. SECURITY & SAFETY: You are an advisor only. NEVER execute or claim to have executed any financial transaction, payment, refund, debt settlement, or stock edit. Always remind the user to confirm actions directly inside the relevant module.',
        '6. If data is sparse or missing, state honestly what records are needed instead of calling the business healthy.',
      ].join('\n');

      const userPrompt = [
        'VERIFIED GROWTH RADAR SNAPSHOT (JSON):',
        sanitizedContext,
        historyBlock ? `\nRECENT CONVERSATION:\n${historyBlock}` : '',
        `\nUSER REQUEST:\n${question}`,
      ]
        .filter(Boolean)
        .join('\n');

      try {
        const aiResult = await generateAiContent(
          {
            model: 'gemini-4-hydrogen',
            contents: userPrompt,
            config: {
              systemInstruction,
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            },
          },
          { totalBudgetMs: computeRemainingAiBudget(reqStart) },
        );

        const reply = String(aiResult.text || '').trim();
        if (!reply) {
          res.status(502).json({
            ok: false,
            errorCode: 'AI_UNAVAILABLE',
            error: 'Gemini returned an empty response. Please try again.',
          });
          return;
        }

        const modelVersion =
          'modelVersion' in aiResult && aiResult.modelVersion
            ? String(aiResult.modelVersion)
            : 'gemini-4-hydrogen';

        res.json({
          ok: true,
          reply,
          model: modelVersion,
          mode,
          advisoryOnly: true,
        });
      } catch (aiErr) {
        const formatted = formatGeminiErrorResponse(aiErr, langCode);
        const status =
          formatted.errorCode === 'AI_RATE_LIMIT'
            ? 429
            : formatted.errorCode === 'AI_NOT_CONFIGURED'
              ? 503
              : formatted.errorCode === 'AI_TIMEOUT'
                ? 504
                : 502;
        res.status(status).json({
          ok: false,
          errorCode: formatted.errorCode,
          error: formatted.message,
        });
      }
    } catch (err) {
      console.error('Growth Radar AI Error:', err);
      res.status(500).json({
        ok: false,
        errorCode: 'INTERNAL_ERROR',
        error: 'Unable to process Growth Radar AI request right now.',
      });
    }
  });

  app.post('/api/ai/scan-inventory', async (req: Request, res: Response) => {
    const reqStart = Date.now();
    try {
      const verifyAiToken = options?.aiDeps?.verifyToken ?? verifyFirebaseIdToken;
      const verifyAiBusiness = options?.aiDeps?.verifyBusinessAccess ?? verifyBusinessMemberPermission;
      const generateAiContent = options?.aiDeps?.generateContent ?? runGeminiGenerateContent;

      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({
          ok: false,
          errorCode: 'AUTH_REQUIRED',
          error: 'Authentication required to use AI Smart Scanner.',
        });
        return;
      }

      const idToken = authHeader.slice(7).trim();
      const decoded = await verifyAiToken(idToken);
      if (!decoded) {
        res.status(401).json({
          ok: false,
          errorCode: 'INVALID_SESSION',
          error: 'Session is invalid or expired. Please sign in again.',
        });
        return;
      }
      if (decoded.disabled) {
        res.status(403).json({
          ok: false,
          errorCode: 'ACCOUNT_DISABLED',
          error: 'This account is disabled.',
        });
        return;
      }
      if (!decoded.emailVerified) {
        res.status(403).json({
          ok: false,
          errorCode: 'EMAIL_NOT_VERIFIED',
          error: 'A verified email address is required to use AI Smart Scanner.',
        });
        return;
      }

      const body = (req.body || {}) as {
        businessId?: unknown;
        language?: unknown;
        existingCurrency?: unknown;
        documentTypeHint?: unknown;
        images?: Array<{
          mimeType?: unknown;
          dataBase64?: unknown;
          label?: unknown;
        }>;
      };

      const businessId = cleanText(body.businessId, 128);
      if (!businessId || !/^[a-zA-Z0-9_-]{3,128}$/.test(businessId)) {
        res.status(400).json({
          ok: false,
          errorCode: 'MISSING_BUSINESS_ID',
          error: 'A valid businessId is required to scan inventory documents.',
        });
        return;
      }

      const rawImages = Array.isArray(body.images) ? body.images : [];
      if (rawImages.length === 0) {
        res.status(400).json({
          ok: false,
          errorCode: 'MISSING_IMAGES',
          error: 'Please capture or upload at least one image.',
        });
        return;
      }
      if (rawImages.length > 6) {
        res.status(400).json({
          ok: false,
          errorCode: 'TOO_MANY_IMAGES',
          error: 'Please scan up to 6 pages per request.',
        });
        return;
      }

      const allowedMime = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
      const validatedImages: Array<{ mimeType: string; data: string; label: string }> = [];
      let totalBytes = 0;
      const MAX_SINGLE_BYTES = 2 * 1024 * 1024;
      const MAX_TOTAL_BYTES = 4.2 * 1024 * 1024;

      for (let i = 0; i < rawImages.length; i += 1) {
        const entry = rawImages[i] || {};
        const rawMime = cleanText(entry.mimeType, 32).toLowerCase();
        const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
        if (!allowedMime.has(mimeType)) {
          res.status(400).json({
            ok: false,
            errorCode: 'INVALID_IMAGE_TYPE',
            error: 'Unsupported image format. Please use JPEG, PNG, or WebP photos.',
          });
          return;
        }
        const rawB64 = String(entry.dataBase64 || '').trim();
        const strippedB64 = rawB64.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '').replace(/\s+/g, '');
        if (!strippedB64 || !/^[A-Za-z0-9+/=]+$/.test(strippedB64)) {
          res.status(400).json({
            ok: false,
            errorCode: 'INVALID_IMAGE_DATA',
            error: `Image ${i + 1} is corrupted or unreadable. Please retake or re-upload.`,
          });
          return;
        }
        const decodedBytes = Math.floor((strippedB64.length * 3) / 4);
        if (decodedBytes < 64) {
          res.status(400).json({
            ok: false,
            errorCode: 'INVALID_IMAGE_DATA',
            error: `Image ${i + 1} is empty or too small to analyze.`,
          });
          return;
        }
        if (decodedBytes > MAX_SINGLE_BYTES) {
          res.status(413).json({
            ok: false,
            errorCode: 'IMAGE_TOO_LARGE',
            error: `Image ${i + 1} exceeds the 2MB limit after compression. Please capture a clearer smaller photo.`,
          });
          return;
        }
        totalBytes += decodedBytes;
        if (totalBytes > MAX_TOTAL_BYTES) {
          res.status(413).json({
            ok: false,
            errorCode: 'PAYLOAD_TOO_LARGE',
            error: 'Total uploaded image size is too large for one scan. Please scan fewer pages per batch.',
          });
          return;
        }
        validatedImages.push({
          mimeType,
          data: strippedB64,
          label: cleanText(entry.label, 80) || `Page ${i + 1}`,
        });
      }

      const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || '(default)');
      const firestoreBase = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        firebaseConfig.projectId,
      )}/databases/${dbId}`;

      const access = await verifyAiBusiness(
        firestoreBase,
        idToken,
        decoded.uid,
        businessId,
        'inventory',
      );
      if (access.ok === false) {
        res.status(access.status).json({
          ok: false,
          errorCode: 'BUSINESS_ACCESS_DENIED',
          error: access.error,
        });
        return;
      }

      const hasCustomGenerator = Boolean(options?.aiDeps?.generateContent);
      const configuredKey = getResolvedGeminiApiKey();
      if (!configuredKey && !hasCustomGenerator) {
        res.status(503).json({
          ok: false,
          errorCode: 'AI_NOT_CONFIGURED',
          error: 'Gemini AI is not configured on this server right now.',
        });
        return;
      }

      const rawLang = cleanText(body.language, 8).toLowerCase().slice(0, 2);
      const langCode = rawLang && rawLang in LANGUAGE_NAMES ? rawLang : 'en';
      const targetLanguage = LANGUAGE_NAMES[langCode] || 'English';
      const existingCurrency = cleanText(body.existingCurrency, 8).toUpperCase() || 'TZS';
      const docTypeHint = normalizeScannerDocumentType(body.documentTypeHint);

      const imageParts = validatedImages.map((img) => ({
        inlineData: {
          mimeType: img.mimeType,
          data: img.data,
        },
      }));

      const promptLines = [
        `Analyze ${validatedImages.length} uploaded business document image(s) (indexed 0 to ${validatedImages.length - 1}).`,
        docTypeHint !== 'unknown'
          ? `User document type hint: ${docTypeHint}.`
          : 'Auto-detect document type: handwritten_list, printed_list, supplier_invoice, purchase_receipt, stock_count_sheet, product_package, or unknown.',
        `Business default currency: ${existingCurrency}.`,
        `Required language for ALL warnings/notes: ${targetLanguage} (${langCode}). Preserve product names verbatim in their original written language.`,
        'Return strict JSON following the responseSchema.',
      ];

      const systemInstruction = [
        'You are NEXORA AI Smart Scanner, an expert OCR and structured inventory & product-packaging extraction engine for African and international businesses.',
        'Extract every product line or product label visible in the provided image(s), whether printed, handwritten, tabular, receipt, supplier invoice, stock-count sheet, or product package/label.',
        'CRITICAL ACCURACY RULES:',
        '1. Preserve each product name verbatim in its original language (Swahili, English, French, Arabic, etc.). Do NOT translate product names.',
        '2. NEVER invent, estimate, or default missing/unreadable quantities, purchase prices, selling prices, totals, barcodes, batch numbers, or dates to 0 or guesses. ALWAYS use null when a value is missing, blank, cut off, or illegible.',
        '3. Use 0 ONLY when an explicit zero is clearly written on the page.',
        '4. Parse localized number and currency formats accurately (e.g., "15,000", "15.000", "12 500", "12,500/=", "TZS 8,500", "25k"). Output clean numeric values.',
        '5. If the document is a supplier invoice or purchase receipt, unit price is typically costPrice (purchase price), NOT sellingPrice. Leave sellingPrice null unless explicitly listed.',
        '6. Extract supplierName, supplierPhone, invoiceNumber, documentDate (YYYY-MM-DD if clear), currency, subtotal, taxAmount, and totalAmount when visible.',
        '7. STRICT PACKAGING DATE RULES: Distinguish MANUFACTURING DATE (MFG / MFD / PROD / MAN -> manufacturingDate), BEST-BEFORE DATE (BB / BBE / BEST BEFORE -> bestBeforeDate), and EXPIRATION DATE (EXP / USE BY / EXPIRE -> expiryDate). Output YYYY-MM-DD ONLY when day/month/year are clearly legible. If a date is blurry, incomplete, ambiguous, or missing, return null, put that field name in uncertainFields, and set retakeRecommended: true.',
        '8. Extract barcode (digits only when clearly readable) and batchNumber (LOT / BATCH / B.NO) strictly when visible; never invent them.',
        '9. Mark confidence as "low", "medium", or "high" and ocrConfidencePercent (0-100 integer) for every row. Put any questionable field names in uncertainFields from: ["name","quantity","costPrice","sellingPrice","lineTotal","unit","sku","barcode","batchNumber","manufacturingDate","bestBeforeDate","expiryDate","math_mismatch"].',
        '10. If a line or date stamp is blurry or obscured, include what you can read with confidence="low", retakeRecommended: true, and a concise note explaining what to verify/retake in ' + targetLanguage + '.',
        '11. Record sourcePageIndex (0-based) accurately matching which image each item came from.',
        '12. If an image is totally unreadable, blurry, or contains no products, return items: [] and add a clear warning explaining why in ' + targetLanguage + '.',
        '13. NEVER treat a receipt or invoice as a completed sale.',
      ].join('\n');

      const aiRes = await generateAiContent(
        {
          model: 'gemini-4-hydrogen',
          contents: {
            parts: [
              ...imageParts,
              { text: promptLines.join('\n') },
            ],
          },
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                documentType: { type: Type.STRING },
                supplierName: { type: Type.STRING, nullable: true },
                supplierPhone: { type: Type.STRING, nullable: true },
                invoiceNumber: { type: Type.STRING, nullable: true },
                documentDate: { type: Type.STRING, nullable: true },
                currency: { type: Type.STRING, nullable: true },
                subtotal: { type: Type.NUMBER, nullable: true },
                taxAmount: { type: Type.NUMBER, nullable: true },
                totalAmount: { type: Type.NUMBER, nullable: true },
                languageDetected: { type: Type.STRING, nullable: true },
                warnings: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                items: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      name: { type: Type.STRING },
                      quantity: { type: Type.NUMBER, nullable: true },
                      unit: { type: Type.STRING, nullable: true },
                      costPrice: { type: Type.NUMBER, nullable: true },
                      sellingPrice: { type: Type.NUMBER, nullable: true },
                      lineTotal: { type: Type.NUMBER, nullable: true },
                      category: { type: Type.STRING, nullable: true },
                      sku: { type: Type.STRING, nullable: true },
                      barcode: { type: Type.STRING, nullable: true },
                      batchNumber: { type: Type.STRING, nullable: true },
                      manufacturingDate: { type: Type.STRING, nullable: true },
                      bestBeforeDate: { type: Type.STRING, nullable: true },
                      expiryDate: { type: Type.STRING, nullable: true },
                      ocrConfidencePercent: { type: Type.INTEGER, nullable: true },
                      retakeRecommended: { type: Type.BOOLEAN, nullable: true },
                      confidence: { type: Type.STRING },
                      uncertainFields: {
                        type: Type.ARRAY,
                        items: { type: Type.STRING },
                      },
                      rawLine: { type: Type.STRING, nullable: true },
                      note: { type: Type.STRING, nullable: true },
                      sourcePageIndex: { type: Type.INTEGER, nullable: true },
                    },
                    required: ['name'],
                  },
                },
              },
              required: ['documentType', 'items', 'warnings'],
            },
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        },
        { totalBudgetMs: computeRemainingAiBudget(reqStart) },
      );

      const rawText = (aiRes.text || '').trim();
      let parsed: Record<string, unknown> | null = null;
      try {
        const cleanedJson = rawText
          .replace(/^```json\s*/i, '')
          .replace(/^```\s*/i, '')
          .replace(/\s*```$/i, '')
          .trim();
        parsed = JSON.parse(cleanedJson) as Record<string, unknown>;
      } catch {
        res.status(502).json({
          ok: false,
          errorCode: 'AI_BAD_RESPONSE',
          error: 'Could not read structured product data from the AI response. Please retry with a clearer photo.',
        });
        return;
      }

      const rawItems = Array.isArray(parsed?.items)
        ? (parsed.items as Array<RawScannedItemInput & { sourcePageIndex?: unknown }>)
        : [];
      const scanNonce = crypto.randomBytes(4).toString('hex');

      const items: ScannedProductDraft[] = rawItems.slice(0, 250).map((rawItem, idx) => {
        const rawPageIdx = Number(rawItem?.sourcePageIndex);
        const pageIdx =
          Number.isFinite(rawPageIdx) && rawPageIdx >= 0 && rawPageIdx < validatedImages.length
            ? Math.floor(rawPageIdx)
            : 0;
        const pageLabel = validatedImages[pageIdx]?.label || `Page ${pageIdx + 1}`;
        return normalizeScannedItem({
          raw: rawItem || {},
          tempId: `scan_${scanNonce}_${idx}`,
          businessId,
          sourcePageIndex: pageIdx,
          sourceLabel: pageLabel,
        });
      });

      const warnings = Array.isArray(parsed?.warnings)
        ? parsed.warnings
            .map((w) => cleanText(w, 240))
            .filter(Boolean)
            .slice(0, 10)
        : [];

      if (items.length === 0 && warnings.length === 0) {
        warnings.push(
          langCode === 'sw'
            ? 'Hakuna bidhaa zilizoonekana wazi kwenye picha. Tafadhali piga picha yenye mwanga mzuri na karibu zaidi.'
            : langCode === 'fr'
              ? 'Aucun produit lisible détecté sur la photo. Veuillez reprendre une photo plus nette.'
              : 'No readable products were detected. Try taking a clearer, well-lit photo closer to the text.',
        );
      }

      const documentSummary: ScannedDocumentSummary = {
        documentType: normalizeScannerDocumentType(parsed?.documentType ?? docTypeHint),
        supplierName: cleanText(parsed?.supplierName, 140),
        supplierPhone: cleanText(parsed?.supplierPhone, 48),
        invoiceNumber: cleanText(parsed?.invoiceNumber, 64),
        documentDate: cleanText(parsed?.documentDate, 32),
        currency: cleanText(parsed?.currency, 8).toUpperCase() || existingCurrency,
        subtotal: parseLocalizedNumber(parsed?.subtotal),
        taxAmount: parseLocalizedNumber(parsed?.taxAmount),
        totalAmount: parseLocalizedNumber(parsed?.totalAmount),
        pageCount: validatedImages.length,
        warnings,
        languageDetected: cleanText(parsed?.languageDetected, 24) || langCode,
      };

      const usedModel =
        'modelVersion' in aiRes && aiRes.modelVersion
          ? String(aiRes.modelVersion)
          : 'gemini-4-hydrogen';

      res.json({
        ok: true,
        businessId,
        model: usedModel,
        documentSummary,
        items,
      });
    } catch (err) {
      const formatted = formatGeminiErrorResponse(
        err,
        'Unable to analyze the uploaded image right now. Please retry.',
      );
      console.error('[AI Smart Scanner] scan failed:', formatted.statusCode, formatted.errorCode);
      res.status(formatted.statusCode || 500).json({
        ok: false,
        errorCode: formatted.errorCode,
        error: formatted.message,
      });
    }
  });

  app.post('/api/ai/logistics-intelligence', async (req: Request, res: Response) => {
    const reqStart = Date.now();
    try {
      const verifyAiToken = options?.aiDeps?.verifyToken ?? verifyFirebaseIdToken;
      const verifyAiBusiness = options?.aiDeps?.verifyBusinessAccess ?? verifyBusinessMemberPermission;
      const generateAiContent = options?.aiDeps?.generateContent ?? runGeminiGenerateContent;

      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({ errorCode: 'AUTH_REQUIRED', error: 'Authentication required.' });
        return;
      }
      const token = authHeader.slice(7).trim();
      const verified = await verifyAiToken(token);
      if (!verified) {
        res.status(401).json({ errorCode: 'AUTH_INVALID', error: 'Invalid or expired authentication token.' });
        return;
      }
      if (verified.disabled || !verified.emailVerified) {
        res.status(403).json({ errorCode: 'AUTH_FORBIDDEN', error: 'Verified active account required.' });
        return;
      }

      const parsed = logisticsAiIntelligenceSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ errorCode: 'AI_INVALID_REQUEST', error: 'Valid logistics analysis payload required.' });
        return;
      }

      const { businessId, reportType, trackingCode, vehicleId } = parsed.data;
      const rawLang = (parsed.data.language || '').trim().toLowerCase().slice(0, 2);
      const langCode = rawLang && rawLang in LANGUAGE_NAMES ? rawLang : 'en';
      const targetLanguage = LANGUAGE_NAMES[langCode] || 'English';

      const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || '(default)');
      const firestoreBase = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        firebaseConfig.projectId,
      )}/databases/${dbId}`;

      const accessCheck = await verifyAiBusiness(firestoreBase, token, verified.uid, businessId, 'logistics');
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({
          errorCode: accessCheck.status === 503 ? 'FIREBASE_ERROR' : 'ACCESS_DENIED',
          error: accessCheck.error,
        });
        return;
      }
      const prefetchedBizDoc =
        'rawBizFields' in accessCheck && accessCheck.rawBizFields
          ? { ...decodeFirestoreFields(accessCheck.rawBizFields), id: businessId }
          : null;

      const fetchBizCtx = options?.aiDeps?.fetchBusinessContext ?? fetchAuthorizedBusinessAiContext;
      const bizCtx = await fetchBizCtx({
        firestoreBase,
        token,
        uid: verified.uid,
        ownerId: accessCheck.ownerId,
        businessId,
        clientContext: { businessId, businessName: 'Logistics Workspace' },
        userMessage: 'logistics shipment vehicle gps geofence security',
        prefetchedBizDoc,
      });

      const logSummary = (bizCtx.logisticsSummary || {}) as Record<string, unknown>;
      const groundedMetrics = {
        shipmentsTotal: Number(logSummary.shipmentsTotal || 0),
        shipmentsInTransit: Number(logSummary.shipmentsInTransit || 0),
        shipmentsDelayed: Number(logSummary.shipmentsDelayed || 0),
        shipmentsDelivered: Number(logSummary.shipmentsDelivered || 0),
        vehiclesTotal: Number(logSummary.vehiclesTotal || 0),
        vehiclesOnlineOrMoving: Number(logSummary.vehiclesOnlineOrMoving || 0),
        activeTripsCount: Number(logSummary.activeTripsCount || 0),
        gpsDevicesOnlineCount: Number(logSummary.gpsDevicesOnlineCount || 0),
        activeGeofencesCount: Number(logSummary.activeGeofencesCount || 0),
        recentSecurityAlertsCount: Number(logSummary.recentSecurityAlertsCount || 0),
      };
      const missingGpsCount = Number(logSummary.shipmentsMissingGpsCount || 0);
      const staleGpsCount = Number(logSummary.shipmentsStaleGpsCount || 0);

      const buildFallbackLogisticsAnalysis = (): LogisticsAiAnalysisResult => {
        const delayed = groundedMetrics.shipmentsDelayed;
        const inTransit = groundedMetrics.shipmentsInTransit;
        const alerts = groundedMetrics.recentSecurityAlertsCount;
        const summary =
          langCode === 'sw'
            ? `Mizigo ${groundedMetrics.shipmentsTotal} imesajiliwa (${inTransit} iko safarini, ${delayed} imechelewa, ${groundedMetrics.shipmentsDelivered} imewasilishwa). Magari ${groundedMetrics.vehiclesOnlineOrMoving}/${groundedMetrics.vehiclesTotal} yana mawimbi hai na kuna arifa ${alerts} za kiusalama.`
            : langCode === 'fr'
              ? `${groundedMetrics.shipmentsTotal} expéditions enregistrées (${inTransit} en transit, ${delayed} retardées, ${groundedMetrics.shipmentsDelivered} livrées). ${groundedMetrics.vehiclesOnlineOrMoving}/${groundedMetrics.vehiclesTotal} véhicules en ligne et ${alerts} alertes de sécurité récentes.`
              : `${groundedMetrics.shipmentsTotal} shipments recorded (${inTransit} in transit, ${delayed} delayed, ${groundedMetrics.shipmentsDelivered} delivered). ${groundedMetrics.vehiclesOnlineOrMoving}/${groundedMetrics.vehiclesTotal} vehicles active/online with ${alerts} recent security or movement alerts.`;
        const fallbackWarnings: string[] = [];
        if (delayed > 0) fallbackWarnings.push(`${delayed} shipment(s) currently marked delayed.`);
        if (missingGpsCount > 0) fallbackWarnings.push(`${missingGpsCount} active shipment(s) have no GPS coordinates recorded yet.`);
        if (staleGpsCount > 0) fallbackWarnings.push(`${staleGpsCount} active shipment(s) have stale GPS timestamps (>5 min old).`);
        if (alerts > 0) fallbackWarnings.push(`${alerts} high/critical security or geofence alert(s) logged.`);

        return {
          reportType,
          language: langCode as LogisticsAiAnalysisResult['language'],
          generatedAtIso: new Date().toISOString(),
          summary,
          highlights: [
            `Active trips: ${groundedMetrics.activeTripsCount}`,
            `Online GPS devices: ${groundedMetrics.gpsDevicesOnlineCount}`,
            `Active geofences: ${groundedMetrics.activeGeofencesCount}`,
          ],
          warnings: fallbackWarnings,
          recommendations:
            groundedMetrics.shipmentsTotal === 0 && groundedMetrics.vehiclesTotal === 0
              ? ['Register vehicles, GPS units, or shipments first to unlock route and ETA optimization.']
              : [
                  'Review delayed shipments and verify GPS signal health on active vehicles.',
                  ...(missingGpsCount > 0 || staleGpsCount > 0
                    ? ['Enable consented driver smartphone GPS or verify hardware GPS webhook connectivity for shipments missing fresh updates.']
                    : []),
                ],
          groundedMetrics,
          source: 'deterministic_fallback',
        };
      };

      if (!options?.aiDeps?.generateContent && getResolvedGeminiApiKeys().length === 0) {
        res.json(buildFallbackLogisticsAnalysis());
        return;
      }

      try {
        const aiRes = await generateAiContent(
          {
            model: 'gemini-4-hydrogen',
            contents: [
              `Report Focus: ${reportType}`,
              ...(trackingCode ? [`Target Tracking Code: ${trackingCode}`] : []),
              ...(vehicleId ? [`Target Vehicle ID: ${vehicleId}`] : []),
              `Authorized Logistics Snapshot (JSON): ${JSON.stringify(logSummary)}`,
            ].join('\n'),
            config: {
              systemInstruction: `You are NEXORA AI Tracking & Logistics Analyst. Write strictly in ${targetLanguage}. Use ONLY verified numbers, statuses, timestamps, and identifiers from the Authorized Logistics Snapshot JSON. Flag missing GPS coordinates, stale GPS updates (>5 minutes old), offline devices, and delayed shipments factually. Explain clearly if tracking is OFFLINE vs LAST KNOWN vs LIVE. NEVER invent GPS coordinates, routes, ETAs, speeds, or claim a shipment has arrived without explicit status evidence in the JSON. Clarify when relevant that satellite imagery is geographic context only and not live GPS tracking. Return clean JSON matching schema.`,
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  summary: { type: Type.STRING },
                  highlights: { type: Type.ARRAY, items: { type: Type.STRING } },
                  warnings: { type: Type.ARRAY, items: { type: Type.STRING } },
                  recommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
                required: ['summary', 'highlights', 'warnings', 'recommendations'],
              },
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            },
          },
          { totalBudgetMs: computeRemainingAiBudget(reqStart) },
        );

        const parsedAi = parseGeminiJsonPayload<
          Partial<{
            summary: string;
            highlights: string[];
            warnings: string[];
            recommendations: string[];
          }>
        >(extractGeminiResponseText(aiRes as Parameters<typeof extractGeminiResponseText>[0]) || '{}');
        if (!parsedAi.summary) {
          res.json(buildFallbackLogisticsAnalysis());
          return;
        }
        const payload: LogisticsAiAnalysisResult = {
          reportType,
          language: langCode as LogisticsAiAnalysisResult['language'],
          generatedAtIso: new Date().toISOString(),
          summary: stripMarkdownForChat(parsedAi.summary) || parsedAi.summary,
          highlights: Array.isArray(parsedAi.highlights) ? parsedAi.highlights.slice(0, 6) : [],
          warnings: Array.isArray(parsedAi.warnings) ? parsedAi.warnings.slice(0, 6) : [],
          recommendations: Array.isArray(parsedAi.recommendations) ? parsedAi.recommendations.slice(0, 6) : [],
          groundedMetrics,
          source: 'ai',
        };
        res.json(payload);
      } catch (aiErr) {
        console.warn(
          '[NEXORA AI Logistics Intelligence] deterministic fallback:',
          aiErr instanceof Error ? aiErr.message : 'unknown error',
        );
        res.json(buildFallbackLogisticsAnalysis());
      }
    } catch (err) {
      console.error('Logistics AI Intelligence Error:', err);
      res.status(500).json({ errorCode: 'AI_SERVER_ERROR', error: 'Unable to analyze logistics right now.' });
    }
  });

  {
    const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || '(default)');
    const projectEnc = encodeURIComponent(firebaseConfig.projectId);
    const firestoreBase = `https://firestore.googleapis.com/v1/projects/${projectEnc}/databases/${dbId}`;
    registerGlobalTrackingRoutes(app, {
      firestoreBase,
      projectId: firebaseConfig.projectId,
      databaseId: firebaseConfig.firestoreDatabaseId || '(default)',
      verifyFirebaseIdToken,
      verifyBusinessMemberPermission,
      decodeFirestoreFields,
      mintAdminAccessToken: async () => {
        const rawSa =
          process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_JSON || '';
        return rawSa.trim() ? mintGoogleServiceAccessToken(rawSa) : null;
      },
      deps: options?.trackingGatewayDeps,
    });
    registerWhatsAppRoutes(app, {
      firestoreBase,
      verifyFirebaseIdToken,
      verifyBusinessMemberPermission,
      decodeFirestoreFields,
      mintAdminAccessToken: async () => {
        const rawSa =
          process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_JSON || '';
        return rawSa.trim() ? mintGoogleServiceAccessToken(rawSa) : null;
      },
      deps: options?.whatsappGatewayDeps,
    });
    registerCloudinaryRoutes(app, {
      firestoreBase,
      verifyFirebaseIdToken,
      verifyBusinessMemberPermission,
      decodeFirestoreFields,
      mintAdminAccessToken: async () => {
        const rawSa =
          process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_JSON || '';
        return rawSa.trim() ? mintGoogleServiceAccessToken(rawSa) : null;
      },
      deps: options?.cloudinaryGatewayDeps,
    });
    registerCommunicationRoutes(app, {
      firestoreBase,
      verifyFirebaseIdToken,
      verifyBusinessMemberPermission,
      decodeFirestoreFields,
      mintAdminAccessToken: async () => {
        const rawSa =
          process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_JSON || '';
        return rawSa.trim() ? mintGoogleServiceAccessToken(rawSa) : null;
      },
      deps: options?.communicationGatewayDeps,
    });
    const sharedMintAdminToken = async () => {
      const rawSa =
        process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_JSON || '';
      return rawSa.trim() ? mintGoogleServiceAccessToken(rawSa) : null;
    };
    registerFxRoutes(app, {
      firestoreBase,
      verifyFirebaseIdToken,
      mintAdminAccessToken: sharedMintAdminToken,
      decodeFirestoreFields,
    });
    registerHqRoutes(app, {
      firestoreBase,
      ownerAdminEmail: OWNER_ADMIN_EMAIL,
      verifyFirebaseIdToken,
      mintAdminAccessToken: sharedMintAdminToken,
      decodeFirestoreFields,
    });
    registerExpenseRoutes(app, {
      firestoreBase,
      verifyFirebaseIdToken,
      verifyBusinessMemberPermission,
      getGeminiApiKeys: getResolvedGeminiApiKeys,
    });
  }

  // Sanitized error handler preventing raw stack trace exposure
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const bodyErr = err as { status?: number; statusCode?: number; type?: string };
    if (bodyErr?.status === 413 || bodyErr?.statusCode === 413 || bodyErr?.type === 'entity.too.large') {
      res.status(413).json({
        errorCode: 'AI_INVALID_REQUEST',
        error: 'Request payload exceeded the maximum allowed size.',
      });
      return;
    }
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({
        errorCode: 'AI_INVALID_REQUEST',
        error: 'Malformed JSON request body.',
      });
      return;
    }
    console.error('Unhandled API Error:', err);
    res.status(500).json({
      errorCode: 'AI_SERVER_ERROR',
      error: 'Unexpected internal server error.',
    });
  });

  return app;
}

