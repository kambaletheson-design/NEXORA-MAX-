import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const firebaseConfig = JSON.parse(
  readFileSync(path.resolve(__dirname, 'firebase-applet-config.json'), 'utf8'),
) as { projectId: string; apiKey: string };

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const LANGUAGE_NAMES: Record<string, string> = {
  en: 'English',
  sw: 'Kiswahili (Swahili)',
  fr: 'French (Français)',
  ar: 'Arabic (العربية)',
  es: 'Spanish (Español)',
  pt: 'Portuguese (Português)',
  de: 'German (Deutsch)',
  zh: 'Simplified Chinese (中文)',
  hi: 'Hindi (हिन्दी)',
  it: 'Italian (Italiano)',
};

interface BusinessAiSnapshot {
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
    cogs: number;
    grossProfit: number;
    expenses: number;
    purchasesTotal?: number;
    netProfit: number;
    outstandingDebts: number;
    stockCostValue: number;
    stockRetailValue: number;
    salesCount: number;
    productCount: number;
    lowStockCount: number;
  };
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
  reportType?: string;
  language?: string;
  prompt?: string;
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

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function decodeJwtClaims(token: string): { sub?: string; email_verified?: boolean; aud?: string } | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const payload = Buffer.from(parts[1], 'base64url').toString('utf8');
    return JSON.parse(payload) as { sub?: string; email_verified?: boolean; aud?: string };
  } catch {
    return null;
  }
}

async function verifyFirebaseIdToken(
  token: string,
): Promise<{ uid: string; emailVerified: boolean; disabled: boolean } | null> {
  const claims = decodeJwtClaims(token);
  if (!claims?.sub || claims.aud !== firebaseConfig.projectId) {
    return null;
  }
  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: token }),
      },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      users?: Array<{ localId?: string; emailVerified?: boolean; disabled?: boolean }>;
    };
    const account = data.users?.[0];
    if (!account?.localId) return null;
    return {
      uid: account.localId,
      emailVerified: Boolean(account.emailVerified),
      disabled: Boolean(account.disabled),
    };
  } catch {
    return null;
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      service: 'nexora-max-api',
      firebaseProjectId: firebaseConfig.projectId,
      aiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
      supportedLanguages: Object.keys(LANGUAGE_NAMES),
      timestamp: new Date().toISOString(),
    });
  });

  app.post('/api/ai/analyze', async (req: Request, res: Response) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Authentication required to access NEXORA AI.' });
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
        res.status(403).json({ error: 'Please verify your email address before running NEXORA AI reports.' });
        return;
      }

      const body = req.body as AnalyzeRequestBody;
      const reportType = body.reportType || 'daily_brief';
      const langCode = body.language && LANGUAGE_NAMES[body.language] ? body.language : 'en';
      const targetLanguage = LANGUAGE_NAMES[langCode];
      const userPrompt = (body.prompt || '').trim().slice(0, 500);
      const businessContext = body.businessContext;

      if (!businessContext || !businessContext.businessName) {
        res.status(400).json({ error: 'Missing authorized business context.' });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'GEMINI_API_KEY is not configured in Settings > Secrets. Add your Gemini API key to enable live AI analysis.',
        });
        return;
      }

      const systemInstruction = [
        'You are NEXORA AI, the international multilingual enterprise intelligence advisor inside NEXORA MAX.',
        `LANGUAGE REQUIREMENT: Understand user questions in any supported language and write your ENTIRE response in natural, executive ${targetLanguage} using accurate regional accounting and business terminology.`,
        'STRICT GROUNDING RULE: You must ONLY cite numbers, product names, categories, farms, shipments, and metrics explicitly present in the provided JSON businessContext.',
        'NEVER fabricate, invent, or guess financial numbers, dates, or transactions that are not in the data.',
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
          'Audit operating expense categories and purchase volume relative to revenue and gross profit, highlighting key cost drivers and savings levers.',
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

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: fullPrompt,
        config: {
          systemInstruction,
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.LOW,
          },
        },
      });

      const summaryText = (response.text || '').trim();
      if (!summaryText) {
        res.status(502).json({ error: 'NEXORA AI returned an empty response. Please try again.' });
        return;
      }

      res.json({
        summary: summaryText,
        model: 'gemini-4-hydrogen',
        language: langCode,
        generatedAt: new Date().toISOString(),
      });
    } catch (error) {
      console.error('NEXORA AI Error:', error);
      const message = error instanceof Error ? error.message : 'Unexpected server error while generating AI analysis.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/ai/community', async (req: Request, res: Response) => {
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

      const body = req.body as CommunityAiRequestBody;
      const action = body.action || 'ask';
      const langCode = body.language && LANGUAGE_NAMES[body.language] ? body.language : 'en';
      const targetLanguage = LANGUAGE_NAMES[langCode];
      const category = (body.category || 'Entrepreneurship').slice(0, 80);
      const country = (body.country || 'Global').slice(0, 80);
      const userPrompt = (body.prompt || '').trim().slice(0, 800);
      const contextText = (body.contextText || '').trim().slice(0, 6000);

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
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

        const response = await ai.models.generateContent({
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
        });

        const raw = (response.text || '').trim();
        let parsed: { title?: string; content?: string } = {};
        try {
          parsed = JSON.parse(raw) as { title?: string; content?: string };
        } catch {
          parsed = { title: '', content: raw };
        }

        res.json({
          reply: parsed.content || raw,
          suggestedTitle: (parsed.title || '').slice(0, 180),
          suggestedContent: (parsed.content || raw).slice(0, 4000),
          model: 'gemini-4-hydrogen',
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

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: taskPrompts[action] || taskPrompts.ask,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      const replyText = (response.text || '').trim();
      if (!replyText) {
        res.status(502).json({ error: 'Community AI returned an empty response.' });
        return;
      }

      res.json({
        reply: replyText,
        model: 'gemini-4-hydrogen',
        language: langCode,
        generatedAt: new Date().toISOString(),
      });
    } catch (error) {
      console.error('Community AI Error:', error);
      const message = error instanceof Error ? error.message : 'Unexpected server error in Community AI.';
      res.status(500).json({ error: message });
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NEXORA MAX server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start NEXORA MAX server:', err);
  process.exit(1);
});
