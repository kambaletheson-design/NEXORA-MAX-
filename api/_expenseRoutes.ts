import type { Express, Request, Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import {
  ALL_EXPENSE_CATEGORIES,
  MAX_RECEIPT_SIZE_BYTES,
  getLocalDateKey,
  normalizeExpenseCategory,
  parseKiswahiliVoiceExpenseFallback,
  validateReceiptUpload,
  type CanonicalExpenseCategory,
  type ParsedExpenseDraft,
} from '../shared/expenseEngine.js';

export interface ExpenseRouteContext {
  firestoreBase: string;
  verifyFirebaseIdToken: (token: string) => Promise<{
    uid: string;
    email: string;
    emailVerified: boolean;
    disabled: boolean;
  } | null>;
  verifyBusinessMemberPermission: (
    firestoreBase: string,
    token: string,
    uid: string,
    businessId: string,
    requiredPerm?: 'finance',
  ) => Promise<
    | { ok: true; ownerId: string; isOwner: boolean }
    | { ok: false; status: number; error: string }
  >;
  getGeminiApiKeys: () => string[];
}

const EXPENSE_PAYMENT_METHODS = [
  'cash',
  'bank_transfer',
  'mpesa',
  'tigo_pesa',
  'mobile_money',
  'card',
  'other',
] as const;
type NormalizedExpensePaymentMethod = (typeof EXPENSE_PAYMENT_METHODS)[number];

const scanRequestSchema = z.object({
  businessId: z.string().min(1).max(120),
  imageBase64: z.string().min(20).max(12_000_000),
  mimeType: z.string().min(3).max(64),
  currency: z.string().min(3).max(6).optional(),
  language: z.string().min(2).max(10).optional(),
  todayDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

const voiceParseRequestSchema = z.object({
  businessId: z.string().min(1).max(120),
  transcript: z.string().min(2).max(1000),
  currency: z.string().min(3).max(6).optional(),
  language: z.string().min(2).max(10).optional(),
  todayDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

const EXPENSE_DRAFT_JSON_SCHEMA = {
  type: 'object',
  properties: {
    title: {
      type: 'string',
      description: 'Concise expense title/description extracted from the receipt or voice command.',
    },
    amount: {
      type: ['number', 'null'],
      description: 'Total numeric expense amount as printed/spoken. Return null if unclear.',
    },
    category: {
      type: 'string',
      enum: [...ALL_EXPENSE_CATEGORIES],
      description: 'Best matching NEXORA business expense category.',
    },
    vendor: {
      type: 'string',
      description: 'Supplier, merchant, utility company, or payee name if present, else empty string.',
    },
    expenseDate: {
      type: ['string', 'null'],
      description: 'ISO date YYYY-MM-DD if clearly stated, else null.',
    },
    paymentMethod: {
      type: 'string',
      enum: [...EXPENSE_PAYMENT_METHODS],
      description: 'Payment method inferred from receipt or command.',
    },
    reference: {
      type: 'string',
      description: 'Receipt number, invoice number, or M-Pesa/transaction reference if present.',
    },
    currency: {
      type: ['string', 'null'],
      description: '3-letter ISO currency code if clearly printed/spoken, else null.',
    },
    notes: {
      type: 'string',
      description: 'Brief line-item summary or helpful note without inventing facts.',
    },
    confidence: {
      type: 'string',
      enum: ['high', 'medium', 'low'],
      description: 'Confidence level in the extracted fields.',
    },
  },
  required: ['title', 'amount', 'category', 'vendor', 'paymentMethod', 'notes', 'confidence'],
};

function sanitizeBase64Payload(raw: string): string {
  const idx = raw.indexOf(',');
  const stripped = raw.startsWith('data:') && idx > 0 ? raw.slice(idx + 1) : raw;
  return stripped.replace(/\s+/g, '');
}

function estimateBase64Bytes(cleanB64: string): number {
  const padding = cleanB64.endsWith('==') ? 2 : cleanB64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((cleanB64.length * 3) / 4) - padding);
}

function normalizePaymentMethod(raw: unknown): NormalizedExpensePaymentMethod {
  const s = String(raw || '').toLowerCase().replace(/[\s-]+/g, '_');
  if (s === 'mpesa' || s === 'm_pesa') return 'mpesa';
  if (s === 'tigo_pesa' || s === 'tigopesa' || s === 'mixx' || s === 'mixx_by_yas') return 'tigo_pesa';
  if (s === 'mobile_money' || s === 'airtel' || s === 'airtel_money' || s === 'halopesa' || s === 'halo_pesa') {
    return 'mobile_money';
  }
  if (s === 'bank_transfer' || s === 'bank' || s === 'crdb' || s === 'nmb' || s === 'nbc') return 'bank_transfer';
  if (s === 'card' || s === 'visa' || s === 'mastercard') return 'card';
  if (s === 'other') return 'other';
  return 'cash';
}

function buildConfirmedDraftFromJson(
  parsed: Record<string, unknown>,
  defaults: { currency: string; todayDate: string; source: 'receipt_scan' | 'voice'; fallbackNotes?: string },
): ParsedExpenseDraft {
  const rawAmt = parsed.amount;
  const amount =
    typeof rawAmt === 'number' && Number.isFinite(rawAmt) && rawAmt > 0
      ? rawAmt
      : null;
  const rawDate = typeof parsed.expenseDate === 'string' ? parsed.expenseDate.trim() : '';
  const expenseDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : defaults.todayDate;
  const rawCurrency = typeof parsed.currency === 'string' ? parsed.currency.trim().toUpperCase() : '';
  const currency = /^[A-Z]{3}$/.test(rawCurrency) ? rawCurrency : defaults.currency;
  const rawConfidence = String(parsed.confidence || 'medium').toLowerCase();
  const confidence: ParsedExpenseDraft['confidence'] =
    rawConfidence === 'high' || rawConfidence === 'low' ? rawConfidence : 'medium';

  const category: CanonicalExpenseCategory = normalizeExpenseCategory(
    typeof parsed.category === 'string' ? parsed.category : 'other',
  );

  return {
    title: String(parsed.title || '').trim().slice(0, 140) || 'Expense',
    amount,
    category,
    paymentMethod: normalizePaymentMethod(parsed.paymentMethod),
    vendor: String(parsed.vendor || '').trim().slice(0, 120),
    expenseDate,
    currency,
    reference: String(parsed.reference || '').trim().slice(0, 80) || undefined,
    notes: String(parsed.notes || defaults.fallbackNotes || '').trim().slice(0, 500),
    confidence: amount === null ? 'low' : confidence,
    needsConfirmation: true,
    source: defaults.source,
  };
}

function createGenAiClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function extractBearerAndAuthorize(
  req: Request,
  res: Response,
  ctx: ExpenseRouteContext,
  businessId: string,
): Promise<{ uid: string; ownerId: string } | null> {
  const authHeader = String(req.headers.authorization || '');
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    res.status(401).json({ errorCode: 'UNAUTHORIZED', error: 'Authentication required.' });
    return null;
  }
  const account = await ctx.verifyFirebaseIdToken(token);
  if (!account || account.disabled) {
    res.status(401).json({ errorCode: 'UNAUTHORIZED', error: 'Invalid or expired session token.' });
    return null;
  }
  if (!account.emailVerified) {
    res.status(403).json({ errorCode: 'EMAIL_NOT_VERIFIED', error: 'Verified email required.' });
    return null;
  }
  const perm = await ctx.verifyBusinessMemberPermission(
    ctx.firestoreBase,
    token,
    account.uid,
    businessId,
    'finance',
  );
  if (!perm.ok) {
    res.status(perm.status || 403).json({
      errorCode: 'FORBIDDEN',
      error: perm.error || 'You do not have permission to record expenses for this business.',
    });
    return null;
  }
  return { uid: account.uid, ownerId: perm.ownerId || account.uid };
}

export function registerExpenseRoutes(app: Express, ctx: ExpenseRouteContext): void {
  // 1) AI Receipt Photo Extraction (STRICT: always returns needsConfirmation: true, never saves automatically)
  app.post('/api/ai/expense-scan', async (req: Request, res: Response) => {
    const parsedBody = scanRequestSchema.safeParse(req.body);
    if (!parsedBody.success) {
      res.status(400).json({
        errorCode: 'INVALID_REQUEST',
        error: 'Valid businessId, mimeType, and receipt imageBase64 are required.',
      });
      return;
    }

    const { businessId, imageBase64, mimeType, currency, language, todayDate } = parsedBody.data;
    const cleanB64 = sanitizeBase64Payload(imageBase64);
    const estimatedBytes = estimateBase64Bytes(cleanB64);
    const check = validateReceiptUpload(mimeType, estimatedBytes);
    if (!check.valid) {
      const msg =
        check.reason === 'too_large'
          ? `Receipt image exceeds maximum allowed size (${Math.round(MAX_RECEIPT_SIZE_BYTES / (1024 * 1024))} MB).`
          : 'Only JPEG, PNG, and WebP receipt images are supported.';
      res.status(400).json({ errorCode: 'INVALID_RECEIPT_IMAGE', error: msg });
      return;
    }

    const auth = await extractBearerAndAuthorize(req, res, ctx, businessId);
    if (!auth) return;

    const apiKeys = ctx.getGeminiApiKeys();
    if (!apiKeys.length) {
      res.status(503).json({
        errorCode: 'AI_NOT_CONFIGURED',
        error: 'Receipt scanning requires a configured Gemini API key on the server.',
      });
      return;
    }

    const safeCurrency = (currency || 'TZS').toUpperCase();
    const safeToday = todayDate || getLocalDateKey(new Date(), 'Africa/Dar_es_Salaam');
    const langHint =
      language === 'sw' ? 'Kiswahili' : language === 'fr' ? 'French' : 'English';

    const prompt = [
      `Extract structured business expense details from this receipt image.`,
      `Reply with JSON strictly matching the schema.`,
      `Write title and notes concisely in ${langHint} (keeping printed vendor names/references intact).`,
      `Business default currency: ${safeCurrency}. Today's date: ${safeToday}.`,
      `STRICT RULES:`,
      `- Extract ONLY facts visibly printed on the receipt.`,
      `- If the total amount is illegible or missing, set amount to null and confidence to "low".`,
      `- NEVER invent or guess numbers, vendors, or receipt numbers.`,
      `- Categorize accurately using one of: ${ALL_EXPENSE_CATEGORIES.join(', ')}.`,
      `- Use "packaging" for bags, boxes, cartons, labels, or wrapping materials (vifungashio/mifuko/emballage).`,
      `- Use "inventory_purchase" only if the receipt clearly shows goods/stock bought for resale.`,
      `- Payment methods: use "mpesa" for M-Pesa, "tigo_pesa" for Tigo Pesa / Mixx by Yas, "mobile_money" for other mobile wallets, "bank_transfer" for bank/CRDB/NMB, "card" for card, "cash" for cash, or "other".`,
    ].join('\n');

    try {
      const ai = createGenAiClient(apiKeys[0]);
      const normalizedMime = mimeType.toLowerCase() === 'image/jpg' ? 'image/jpeg' : mimeType.toLowerCase();
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        input: [
          { type: 'text', text: prompt },
          {
            type: 'image',
            data: cleanB64,
            mime_type: normalizedMime,
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: EXPENSE_DRAFT_JSON_SCHEMA,
        },
      });

      const rawText = (interaction.output_text || '').trim();
      if (!rawText) {
        res.status(502).json({
          errorCode: 'AI_EMPTY_RESPONSE',
          error: 'Could not read details from this receipt image. Please retry with a clearer photo or enter manually.',
        });
        return;
      }

      const jsonObj = JSON.parse(rawText) as Record<string, unknown>;
      const extracted = buildConfirmedDraftFromJson(jsonObj, {
        currency: safeCurrency,
        todayDate: safeToday,
        source: 'receipt_scan',
      });

      res.json({
        ok: true,
        needsConfirmation: true,
        usedFallback: false,
        model: 'gemini-helium',
        extracted,
      });
    } catch (err) {
      console.error('[expense-scan] AI extraction error:', err instanceof Error ? err.message : err);
      res.status(502).json({
        errorCode: 'RECEIPT_SCAN_FAILED',
        error: 'Unable to extract receipt details right now. Please try a clearer image or enter the expense manually.',
      });
    }
  });

  // 2) AI Kiswahili / English / French Voice Expense Parser
  app.post('/api/ai/expense-parse-voice', async (req: Request, res: Response) => {
    const parsedBody = voiceParseRequestSchema.safeParse(req.body);
    if (!parsedBody.success) {
      res.status(400).json({
        errorCode: 'INVALID_REQUEST',
        error: 'Valid businessId and spoken transcript are required.',
      });
      return;
    }

    const { businessId, transcript, currency, language, todayDate } = parsedBody.data;
    const auth = await extractBearerAndAuthorize(req, res, ctx, businessId);
    if (!auth) return;

    const safeCurrency = (currency || 'TZS').toUpperCase();
    const safeToday = todayDate || getLocalDateKey(new Date(), 'Africa/Dar_es_Salaam');
    const langHint =
      language === 'sw' ? 'Kiswahili' : language === 'fr' ? 'French' : 'English';

    const apiKeys = ctx.getGeminiApiKeys();
    if (!apiKeys.length) {
      const fallback = parseKiswahiliVoiceExpenseFallback(transcript, safeCurrency, safeToday);
      res.json({
        ok: true,
        needsConfirmation: true,
        usedFallback: true,
        model: 'deterministic_parser',
        extracted: fallback,
      });
      return;
    }

    const prompt = [
      `Parse this spoken business expense command into structured JSON strictly matching the schema.`,
      `Spoken command (may be in Kiswahili, English, or French): "${transcript}"`,
      `Write title and notes in ${langHint}. Business default currency: ${safeCurrency}. Today's date: ${safeToday}.`,
      `Understand Kiswahili, English, and French numbers and phrasing (e.g., "elfu hamsini" = 50000, "laki mbili" = 200000, "jana" = yesterday, "LUKU/umeme" = electricity, "maji" = water, "kodi ya duka" = rent, "mshahara" = salaries, "mafuta" = fuel, "matangazo" = advertising, "leseni" = licenses, "ukarabati" = repairs, "vifungashio/mifuko/packaging/emballage" = packaging, "mzigo" = inventory_purchase, "M-Pesa" = mpesa, "Tigo Pesa/Mixx" = tigo_pesa, "Airtel Money/HaloPesa" = mobile_money, "benki/CRDB/NMB" = bank_transfer, "taslimu/cash" = cash).`,
      `If no amount is spoken, set amount to null and confidence to "low". NEVER fabricate amounts.`,
    ].join('\n');

    try {
      const ai = createGenAiClient(apiKeys[0]);
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        input: prompt,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: EXPENSE_DRAFT_JSON_SCHEMA,
        },
      });
      const rawText = (interaction.output_text || '').trim();
      if (!rawText) {
        const fallback = parseKiswahiliVoiceExpenseFallback(transcript, safeCurrency, safeToday);
        res.json({
          ok: true,
          needsConfirmation: true,
          usedFallback: true,
          model: 'deterministic_parser',
          extracted: fallback,
        });
        return;
      }
      const jsonObj = JSON.parse(rawText) as Record<string, unknown>;
      const extracted = buildConfirmedDraftFromJson(jsonObj, {
        currency: safeCurrency,
        todayDate: safeToday,
        source: 'voice',
        fallbackNotes: transcript,
      });
      res.json({
        ok: true,
        needsConfirmation: true,
        usedFallback: false,
        model: 'gemini-helium',
        extracted,
      });
    } catch (err) {
      console.warn('[expense-parse-voice] Falling back to deterministic parser:', err instanceof Error ? err.message : err);
      const fallback = parseKiswahiliVoiceExpenseFallback(transcript, safeCurrency, safeToday);
      res.json({
        ok: true,
        needsConfirmation: true,
        usedFallback: true,
        model: 'deterministic_parser',
        extracted: fallback,
      });
    }
  });
}
