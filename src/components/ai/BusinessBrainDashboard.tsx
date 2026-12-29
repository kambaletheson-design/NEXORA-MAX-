import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  ArrowRight,
  Boxes,
  Brain,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  Lightbulb,
  Loader2,
  Mic,
  RefreshCw,
  ScanLine,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
  Volume2,
} from 'lucide-react';
import type { BrainDataBasis, BrainPeriodMetrics, BusinessBrainSnapshot } from '../../../shared/businessBrainEngine';
import {
  SpeechPlaybackBar,
  speakBusinessText,
  stopSpeakingBusinessText,
  useSpeechPlayback,
} from './VoiceAssistantControls';

const BRAIN_BRIEFING_SPEECH_ID = 'business_brain_briefing';

interface BusinessBrainDashboardProps {
  user: User;
  businessId: string;
  businessName: string;
  currency: string;
  language: string;
  localSnapshot: BusinessBrainSnapshot;
  fmtMoney: (val: number) => string;
  fmtNum: (val: number) => string;
  onAskVoicePrompt: (prompt: string) => void;
  onOpenScanner?: () => void;
}

interface BrainApiResponse {
  ok?: boolean;
  dataSource?: 'firestore_live' | 'firestore_partial' | 'client_snapshot';
  businessBrain?: BusinessBrainSnapshot | null;
  briefing?: string | null;
  model?: string;
  aiStatus?: { configured?: boolean; errorCode?: string; message?: string; };
}

function getCopy(language: string) {
  const base = (language || 'en').toLowerCase().split(/[-_]/)[0];
  if (base === 'sw') {
    return {
      heroTitle: 'MY BUSINESS BRAIN',
      heroSubtitle: 'Akili ya biashara inayotegemea taarifa halisi za mauzo, stoo, madeni na matumizi.',
      refreshBtn: 'Sasisha na Uchambuzi wa AI',
      refreshingBtn: 'Inachambua...',
      speakBriefing: 'Sikiliza muhtasari',
      stopSpeaking: 'Acha',
      serverVerified: 'Imethibitishwa na seva (Live)',
      deviceSynced: 'Taarifa za kifaa (Live Sync)',
      aiNotConfiguredTitle: 'Uchambuzi wa maandishi wa Gemini AI haujawashwa kwenye seva hii',
      aiNotConfiguredBody: 'Takwimu zote za biashara, tahadhari, tarehe za madeni na ushauri wa ukuaji hapa chini ni halisi kutoka Firebase. Ili kuwasha majibu ya moja kwa moja ya Gemini AI kwenye uzalishaji, msimamizi anatakiwa kuweka GEMINI_API_KEY kwenye mazingira ya seva ya Vercel kisha kufanya redeploy.',
      todaySales: 'Mauzo ya Leo',
      weekSales: 'Mauzo Wiki Hii',
      monthSales: 'Mauzo Mwezi Huu',
      pnlTitle: 'Faida na Hasara (P&L)',
      costMissingTitle: 'Faida haijahesabiwa — bei ya gharama haipo',
      costMissingBody: 'Ili kuzuia takwimu zisizo sahihi, MY BUSINESS BRAIN haihesabu faida mpaka bei halisi ya kununulia (cost price) irekodiwe kwenye bidhaa zako.',
      addCostBtn: 'Weka bei ya gharama (Stoo)',
      partialCostNote: 'Kadirio kulingana na miamala yenye bei ya gharama pekee.',
      actualBadge: 'HALISI',
      estimatedBadge: 'KADIRIO',
      incompleteBadge: 'DATA HAITOSH',
      inventoryTitle: 'Hali ya Stoo',
      lowStockLabel: 'Stoo ndogo / imeisha',
      unitsLabel: 'Jumla ya vipande',
      retailValueLabel: 'Thamani ya mauzo',
      debtsTitle: 'Madeni na Tarehe za Malipo',
      customerOwes: 'Wateja Wanadaiwa',
      businessOwes: 'Biashara Inadaiwa',
      overdueTag: 'Imechelewa',
      dueTodayTag: 'Leo',
      dueSoonTag: 'Ndani ya siku 7',
      noDueDateTag: 'Hakuna tarehe',
      noOpenDebts: 'Hakuna madeni yaliyo wazi kwa sasa.',
      trendTitle: 'Mwenendo wa Siku 7 Zilizopita',
      salesLegend: 'Mauzo',
      expensesLegend: 'Matumizi',
      alertsTitle: 'Tahadhari Muhimu za Biashara',
      noAlerts: 'Hakuna tahadhari za dharura kwa sasa. Biashara inaenda vizuri.',
      advisorTitle: 'Mshauri wa Ukuaji wa Biashara',
      observationLabel: 'Kilichobainika',
      supportingDataLabel: 'Ushahidi wa takwimu',
      whyLabel: 'Kwa nini ni muhimu',
      actionLabel: 'Hatua inayopendekezwa',
      openModule: 'Fungua',
      topProductsTitle: 'Bidhaa Zinazoongoza (Siku 30)',
      noProductsSold: 'Bado hakuna mauzo ya bidhaa katika siku 30 zilizopita.',
      voicePromptsTitle: 'Uliza MY BUSINESS BRAIN (Sauti au Maandishi)',
      voicePrompts: ['Nimeuza kiasi gani leo?', 'Bidhaa zipi zinauza zaidi?', 'Wateja wananidai kiasi gani?', 'Ni mambo gani ya kuzingatia wiki hii?'],
      netProfitLabel: 'Faida Halisi',
      grossProfitLabel: 'Faida Ghafi',
      expensesLabel: 'Matumizi',
      revenueLabel: 'Mapato',
      salesCountSuffix: 'mauzo',
      invoicesSuffix: 'ankara',
    };
  }
  if (base === 'fr') {
    return {
      heroTitle: 'MY BUSINESS BRAIN',
      heroSubtitle: 'Intelligence commerciale alimentée par vos données réelles de ventes, stock, dettes et dépenses.',
      refreshBtn: 'Actualiser l’analyse IA',
      refreshingBtn: 'Analyse...',
      speakBriefing: 'Écouter le briefing',
      stopSpeaking: 'Arrêter',
      serverVerified: 'Vérifié serveur (Live)',
      deviceSynced: 'Synchronisé (Live)',
      aiNotConfiguredTitle: 'Le service Gemini IA n’est pas encore configuré sur ce serveur',
      aiNotConfiguredBody: 'Toutes les métriques, alertes, échéances et recommandations ci-dessous proviennent réellement de Firebase. Pour activer les réponses Gemini IA en production, l’administrateur doit ajouter GEMINI_API_KEY dans Vercel Production et redéployer.',
      todaySales: 'Ventes du Jour',
      weekSales: 'Ventes cette Semaine',
      monthSales: 'Ventes ce Mois',
      pnlTitle: 'Compte de Résultat (P&L)',
      costMissingTitle: 'Bénéfice masqué — coûts d’achat manquants',
      costMissingBody: 'Pour éviter des chiffres trompeurs, MY BUSINESS BRAIN ne calcule pas de bénéfice tant que les prix de revient ne sont pas renseignés.',
      addCostBtn: 'Ajouter les coûts (Stock)',
      partialCostNote: 'Estimation basée uniquement sur les ventes avec prix de revient.',
      actualBadge: 'RÉEL',
      estimatedBadge: 'ESTIMATION',
      incompleteBadge: 'INCOMPLET',
      inventoryTitle: 'Santé du Stock',
      lowStockLabel: 'Stock faible / épuisé',
      unitsLabel: 'Total unités',
      retailValueLabel: 'Valeur vente',
      debtsTitle: 'Dettes et Échéances',
      customerOwes: 'Clients nous doivent',
      businessOwes: 'Nous devons',
      overdueTag: 'En retard',
      dueTodayTag: 'Aujourd’hui',
      dueSoonTag: 'Sous 7 j',
      noDueDateTag: 'Sans échéance',
      noOpenDebts: 'Aucune dette ouverte actuellement.',
      trendTitle: 'Tendance des 7 Derniers Jours',
      salesLegend: 'Ventes',
      expensesLegend: 'Dépenses',
      alertsTitle: 'Alertes Proactives',
      noAlerts: 'Aucune alerte critique pour le moment.',
      advisorTitle: 'Conseiller Croissance',
      observationLabel: 'Observation',
      supportingDataLabel: 'Données justificatives',
      whyLabel: 'Pourquoi c’est important',
      actionLabel: 'Action recommandée',
      openModule: 'Ouvrir',
      topProductsTitle: 'Meilleures Ventes (30 j)',
      noProductsSold: 'Aucune vente enregistrée sur les 30 derniers jours.',
      voicePromptsTitle: 'Interroger MY BUSINESS BRAIN (Voix ou Texte)',
      voicePrompts: ['Combien ai-je vendu aujourd’hui ?', 'Quels produits se vendent le mieux ?', 'Combien me doivent les clients ?', 'À quoi dois-je faire attention cette semaine ?'],
      netProfitLabel: 'Bénéfice Net',
      grossProfitLabel: 'Marge Brute',
      expensesLabel: 'Dépenses',
      revenueLabel: 'Revenus',
      salesCountSuffix: 'ventes',
      invoicesSuffix: 'dossiers',
    };
  }
  return {
    heroTitle: 'MY BUSINESS BRAIN',
    heroSubtitle: 'Live business intelligence grounded in your real sales, inventory, debts, and expenses.',
    refreshBtn: 'Refresh AI Briefing',
    refreshingBtn: 'Analyzing...',
    speakBriefing: 'Read briefing',
    stopSpeaking: 'Stop',
    serverVerified: 'Server Verified (Live)',
    deviceSynced: 'Live Synced Records',
    aiNotConfiguredTitle: 'Gemini AI narrative briefing is not configured on this server',
    aiNotConfiguredBody: 'All business KPIs, alerts, debt deadlines, and growth recommendations below are real figures from Firebase. To enable live Gemini AI replies in production, the administrator must configure GEMINI_API_KEY in Vercel Production environment variables and redeploy.',
    todaySales: "Today's Sales",
    weekSales: 'This Week (Mon–Sun)',
    monthSales: 'This Month',
    pnlTitle: 'Profit & Loss (Cost-Gated)',
    costMissingTitle: 'Profit withheld — reliable cost data missing',
    costMissingBody: 'To avoid misleading financial numbers, MY BUSINESS BRAIN does not calculate profit until product cost prices are recorded.',
    addCostBtn: 'Add Cost Prices in Inventory',
    partialCostNote: 'Estimated using only the sales that include verified cost data.',
    actualBadge: 'ACTUAL',
    estimatedBadge: 'ESTIMATE',
    incompleteBadge: 'INCOMPLETE',
    inventoryTitle: 'Inventory Snapshot',
    lowStockLabel: 'Low / out of stock',
    unitsLabel: 'Total units',
    retailValueLabel: 'Retail value',
    debtsTitle: 'Debts & Upcoming Deadlines',
    customerOwes: 'Customers Owe You',
    businessOwes: 'Business Owes',
    overdueTag: 'Overdue',
    dueTodayTag: 'Due today',
    dueSoonTag: 'Due ≤7d',
    noDueDateTag: 'No due date',
    noOpenDebts: 'No open debts right now.',
    trendTitle: '7-Day Performance Trend',
    salesLegend: 'Sales',
    expensesLegend: 'Expenses',
    alertsTitle: 'Proactive Business Alerts',
    noAlerts: 'No urgent alerts right now. Operations look steady.',
    advisorTitle: 'Business Growth Advisor',
    observationLabel: 'Observation',
    supportingDataLabel: 'Supporting data',
    whyLabel: 'Why it matters',
    actionLabel: 'Suggested action',
    openModule: 'Open',
    topProductsTitle: 'Top Selling Products (30d)',
    noProductsSold: 'No products sold in the last 30 days yet.',
    voicePromptsTitle: 'Ask MY BUSINESS BRAIN (Voice or Text)',
    voicePrompts: ['How much did I sell today?', 'Which products sell the most?', 'How much money do customers owe me?', 'What should I pay attention to this week?'],
    netProfitLabel: 'Net Profit',
    grossProfitLabel: 'Gross Profit',
    expensesLabel: 'Expenses',
    revenueLabel: 'Revenue',
    salesCountSuffix: 'sales',
    invoicesSuffix: 'open',
  };
}

function BasisPill({ basis, copy }: { basis: BrainDataBasis; copy: ReturnType<typeof getCopy> }) {
  if (basis === 'actual') {
    return (
      <span className="inline-flex items-center text-emerald-700 dark:text-emerald-400 text-[10px] font-mono font-semibold tracking-wider uppercase shrink-0">
        {copy.actualBadge}
      </span>
    );
  }
  if (basis === 'estimated') {
    return (
      <span className="inline-flex items-center text-amber-700 dark:text-amber-400 text-[10px] font-mono font-semibold tracking-wider uppercase shrink-0">
        {copy.estimatedBadge}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center text-rose-700 dark:text-rose-400 text-[10px] font-mono font-semibold tracking-wider uppercase shrink-0">
      {copy.incompleteBadge}
    </span>
  );
}

function PeriodMetricCard({ title, period, fmtMoney, fmtNum, copy, accentClass }: { title: string; period: BrainPeriodMetrics; fmtMoney: (val: number) => string; fmtNum: (val: number) => string; copy: ReturnType<typeof getCopy>; accentClass: string; }) {
  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl p-4 space-y-2 shadow-[0_1px_2px_rgba(16,27,53,0.03)]">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 truncate">{title}</span>
        <BasisPill basis={period.basis} copy={copy} />
      </div>
      <div className={`text-xl sm:text-2xl font-display font-bold font-mono-tabular break-words ${accentClass}`}>{fmtMoney(period.salesRevenue)}</div>
      <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
        <span>{fmtNum(period.salesCount)} {copy.salesCountSuffix}</span>
        <span>{copy.expensesLabel}: {fmtMoney(period.expensesTotal)}</span>
      </div>
    </div>
  );
}

export function BusinessBrainDashboard({ user, businessId, businessName, currency, language, localSnapshot, fmtMoney, fmtNum, onAskVoicePrompt, onOpenScanner }: BusinessBrainDashboardProps) {
  const navigate = useNavigate();
  const copy = getCopy(language);
  const [serverBrain, setServerBrain] = useState<BusinessBrainSnapshot | null>(null);
  const [briefing, setBriefing] = useState<string | null>(null);
  const [briefingModel, setBriefingModel] = useState<string | null>(null);
  const [loadingBriefing, setLoadingBriefing] = useState(false);
  const [aiConfigured, setAiConfigured] = useState<boolean | null>(null);
  const [aiNotice, setAiNotice] = useState<string | null>(null);
  const speech = useSpeechPlayback();
  const isSpeechSelected =
    speech.activeId === BRAIN_BRIEFING_SPEECH_ID && speech.status !== 'idle';
  const isSpeaking =
    speech.activeId === BRAIN_BRIEFING_SPEECH_ID &&
    (speech.status === 'loading' || speech.status === 'playing');

  const brain = serverBrain || localSnapshot;

  const fetchBrain = useCallback(async (includeBriefing: boolean) => {
    if (!user || !businessId) return;
    setLoadingBriefing(true);
    setAiNotice(null);
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/ai/business-brain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ businessId, language, includeBriefing }),
      });
      const data = (await res.json().catch(() => null)) as BrainApiResponse | null;
      if (res.ok && data?.ok) {
        if (data.businessBrain) setServerBrain(data.businessBrain);
        if (typeof data.aiStatus?.configured === 'boolean') setAiConfigured(data.aiStatus.configured);
        if (data.briefing) {
          stopSpeakingBusinessText();
          setBriefing(data.briefing);
          setBriefingModel(data.model || 'gemini-4-hydrogen');
        } else if (includeBriefing && data.aiStatus?.configured === true && data.aiStatus?.message) {
          setAiNotice(data.aiStatus.message);
        }
      }
    } catch {
      // Keep local live Firestore snapshot displayed cleanly
    } finally {
      setLoadingBriefing(false);
    }
  }, [user, businessId, language]);

  useEffect(() => {
    setServerBrain(null);
    setBriefing(null);
    setBriefingModel(null);
    setAiNotice(null);
    void fetchBrain(false);
    return () => { stopSpeakingBusinessText(); };
  }, [businessId, fetchBrain]);

  const activePnl = brain.currentMonth;
  const maxTrendVal = Math.max(1, ...brain.salesTrend.daily7d.map((d) => Math.max(d.salesRevenue, d.expensesTotal)));

  const toggleSpeakBriefing = () => {
    if (!briefing) return;
    if (isSpeaking) {
      stopSpeakingBusinessText();
      return;
    }
    speakBusinessText(briefing, language, undefined, { id: BRAIN_BRIEFING_SPEECH_ID });
  };

  return (
    <div className="space-y-5">
      <section className="rounded-2xl bg-[#101B35] text-white p-4 sm:p-6 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-[#079B87] text-white flex items-center justify-center shrink-0">
              <Brain className="w-5 h-5" />
            </div>
            <div className="min-w-0 space-y-1">
              <h2 className="text-base sm:text-lg font-display font-bold tracking-tight leading-tight">{copy.heroTitle}</h2>
              <p className="text-xs sm:text-[13px] text-slate-300 leading-relaxed">{copy.heroSubtitle}</p>
              <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] font-mono text-slate-400">
                <span>{businessName}</span>
                <span aria-hidden="true">·</span>
                <span>{currency}</span>
                <span aria-hidden="true">·</span>
                <span>{brain.todayDate}</span>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 text-teal-300 font-medium">
                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                  <span>{serverBrain ? copy.serverVerified : copy.deviceSynced}</span>
                </span>
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onOpenScanner && (
              <button
                type="button"
                onClick={onOpenScanner}
                className="inline-flex items-center gap-1.5 px-3.5 min-h-[42px] rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-white text-xs font-semibold transition-colors whitespace-nowrap"
              >
                <ScanLine className="w-3.5 h-3.5" />
                <span>{(language || 'en').toLowerCase().startsWith('sw') ? 'Skani Stoo' : (language || 'en').toLowerCase().startsWith('fr') ? 'Scanner Stock' : 'AI Smart Scanner'}</span>
              </button>
            )}
            {briefing && (
              <button type="button" onClick={toggleSpeakBriefing} className="inline-flex items-center gap-1.5 px-3.5 min-h-[42px] rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold transition-colors whitespace-nowrap">
                <Volume2 className="w-3.5 h-3.5" />
                <span>{isSpeaking ? copy.stopSpeaking : copy.speakBriefing}</span>
              </button>
            )}
            <button type="button" disabled={loadingBriefing} onClick={() => void fetchBrain(true)} className="inline-flex items-center gap-1.5 px-4 min-h-[42px] rounded-xl bg-[#079B87] hover:bg-[#068271] text-white text-xs font-semibold transition-colors disabled:opacity-60 whitespace-nowrap">
              {loadingBriefing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              <span>{loadingBriefing ? copy.refreshingBtn : copy.refreshBtn}</span>
            </button>
          </div>
        </div>

        {aiConfigured === false && (
          <div className="rounded-xl bg-amber-500/12 border border-amber-400/35 p-3.5 flex items-start gap-2.5 text-xs text-amber-100">
            <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
            <div className="space-y-0.5 min-w-0">
              <div className="font-semibold text-amber-200">{copy.aiNotConfiguredTitle}</div>
              <p className="text-amber-100/90 leading-relaxed">{copy.aiNotConfiguredBody}</p>
            </div>
          </div>
        )}
        {aiNotice && <div className="rounded-xl bg-amber-500/12 border border-amber-400/35 p-3 text-xs text-amber-100">{aiNotice}</div>}
        {briefing && (
          <div className="rounded-xl bg-white/8 border border-white/12 p-4 space-y-3">
            <p className="text-sm leading-[1.68] text-white whitespace-pre-line break-words [overflow-wrap:anywhere]">{briefing}</p>
            {isSpeechSelected && (
              <SpeechPlaybackBar
                speech={speech}
                language={language}
                variant="dark"
                onPlayFromStart={() =>
                  speakBusinessText(briefing, language, undefined, {
                    id: BRAIN_BRIEFING_SPEECH_ID,
                  })
                }
              />
            )}
            {briefingModel && <div className="text-[10px] font-mono text-teal-200/80">{briefingModel} · {brain.todayDate}</div>}
          </div>
        )}
        <div className="space-y-2 pt-0.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-teal-200">
            <Mic className="w-3.5 h-3.5" />
            <span>{copy.voicePromptsTitle}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {copy.voicePrompts.map((q) => (
              <button key={q} type="button" onClick={() => onAskVoicePrompt(q)} className="px-3.5 min-h-[42px] rounded-xl bg-white/8 hover:bg-white/16 border border-white/12 text-xs text-white text-start transition-colors">{q}</button>
            ))}
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <PeriodMetricCard title={copy.todaySales} period={brain.today} fmtMoney={fmtMoney} fmtNum={fmtNum} copy={copy} accentClass="text-[#079B87] dark:text-teal-400" />
        <PeriodMetricCard title={copy.weekSales} period={brain.currentWeek} fmtMoney={fmtMoney} fmtNum={fmtNum} copy={copy} accentClass="text-[#0891B2] dark:text-cyan-400" />
        <PeriodMetricCard title={copy.monthSales} period={brain.currentMonth} fmtMoney={fmtMoney} fmtNum={fmtNum} copy={copy} accentClass="text-[#101B35] dark:text-white" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <section className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-display font-bold text-[#101B35] dark:text-white">{copy.pnlTitle}</h3>
            <BasisPill basis={activePnl.basis} copy={copy} />
          </div>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60">
              <div className="text-slate-500 dark:text-slate-400">{copy.revenueLabel}</div>
              <div className="mt-1 font-display font-bold text-sm font-mono-tabular text-[#101B35] dark:text-white break-words">{fmtMoney(activePnl.totalRevenue)}</div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60">
              <div className="text-slate-500 dark:text-slate-400">{copy.expensesLabel}</div>
              <div className="mt-1 font-display font-bold text-sm font-mono-tabular text-rose-600 dark:text-rose-400 break-words">{fmtMoney(activePnl.expensesTotal)}</div>
            </div>
          </div>
          {activePnl.costReliability === 'missing' || activePnl.netProfit === null ? (
            <div className="p-3.5 rounded-xl border border-amber-300/80 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 space-y-2.5">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="text-xs font-semibold text-amber-950 dark:text-amber-100">{copy.costMissingTitle}</div>
                  <p className="text-[11px] text-amber-900/90 dark:text-amber-200 leading-relaxed">{copy.costMissingBody}</p>
                </div>
              </div>
              <button type="button" onClick={() => navigate('/inventory')} className="inline-flex items-center gap-1.5 px-3.5 min-h-[42px] rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold transition-colors">
                <span>{copy.addCostBtn}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-xs py-1.5 border-b border-slate-100 dark:border-slate-800">
                <span className="text-slate-600 dark:text-slate-400">{copy.grossProfitLabel}</span>
                <span className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100">{fmtMoney(activePnl.grossProfit ?? 0)}</span>
              </div>
              <div className="flex items-center justify-between text-sm">
                <span className="font-semibold text-[#101B35] dark:text-white">{copy.netProfitLabel}</span>
                <span className={`font-display font-bold font-mono-tabular ${(activePnl.netProfit ?? 0) >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>{fmtMoney(activePnl.netProfit ?? 0)}</span>
              </div>
              {activePnl.costReliability === 'partial' && (
                <p className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/30 rounded-lg px-2.5 py-1.5 border border-amber-200 dark:border-amber-900">{copy.partialCostNote} ({activePnl.costCoveragePct}%)</p>
              )}
            </div>
          )}
        </section>

        <section className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-display font-bold text-[#101B35] dark:text-white">{copy.trendTitle}</h3>
            <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-xs bg-[#079B87]" />{copy.salesLegend}</span>
              <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-xs bg-rose-400" />{copy.expensesLegend}</span>
              {brain.salesTrend.changePct !== null && (
                <span className={`inline-flex items-center gap-0.5 font-mono-tabular font-semibold ${brain.salesTrend.changePct >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                  {brain.salesTrend.changePct >= 0 ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                  {brain.salesTrend.changePct > 0 ? '+' : ''}{brain.salesTrend.changePct}%
                </span>
              )}
            </div>
          </div>
          <div className="grid grid-cols-7 gap-2 items-end h-36 pt-2">
            {brain.salesTrend.daily7d.map((day) => {
              const sPct = Math.round((day.salesRevenue / maxTrendVal) * 100);
              const ePct = Math.round((day.expensesTotal / maxTrendVal) * 100);
              return (
                <div key={day.date} className="flex flex-col items-center gap-1.5 h-full justify-end">
                  <div className="flex items-end justify-center gap-1 w-full h-28">
                    <div title={`${day.date} · ${copy.salesLegend}: ${fmtMoney(day.salesRevenue)}`} className="w-2.5 sm:w-3.5 rounded-t bg-[#079B87]" style={{ height: `${Math.max(day.salesRevenue > 0 ? 6 : 2, sPct)}%` }} />
                    <div title={`${day.date} · ${copy.expensesLegend}: ${fmtMoney(day.expensesTotal)}`} className="w-2.5 sm:w-3.5 rounded-t bg-rose-400/90" style={{ height: `${Math.max(day.expensesTotal > 0 ? 6 : 2, ePct)}%` }} />
                  </div>
                  <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">{day.date.slice(5)}</span>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2"><Boxes className="w-4 h-4 text-[#0891B2]" /><h3 className="text-sm font-display font-bold text-[#101B35] dark:text-white">{copy.inventoryTitle}</h3></div>
            <button type="button" onClick={() => navigate('/inventory')} className="text-xs font-semibold text-[#0891B2] dark:text-cyan-400 hover:underline inline-flex items-center gap-1"><span>{copy.openModule}</span><ArrowRight className="w-3 h-3" /></button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60"><div className="text-slate-500 dark:text-slate-400">{copy.unitsLabel}</div><div className="mt-1 font-display font-bold text-base font-mono-tabular">{fmtNum(brain.inventory.totalUnitsInStock)}</div></div>
            <div className="p-3 rounded-lg bg-amber-50/60 dark:bg-amber-950/25"><div className="text-amber-700 dark:text-amber-300">{copy.lowStockLabel}</div><div className="mt-1 font-display font-bold text-base font-mono-tabular text-amber-800 dark:text-amber-200">{fmtNum(brain.inventory.lowStockCount)}</div></div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 col-span-2 sm:col-span-1"><div className="text-slate-500 dark:text-slate-400">{copy.retailValueLabel}</div><div className="mt-1 font-display font-bold text-sm font-mono-tabular break-words">{fmtMoney(brain.inventory.stockRetailValue)}</div></div>
          </div>
          {brain.inventory.lowStockItems.length > 0 && (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {brain.inventory.lowStockItems.slice(0, 4).map((item) => (
                <div key={item.productId} className="py-2 flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-slate-800 dark:text-slate-100 truncate">{item.name}</span>
                  <span className={`font-mono-tabular font-semibold shrink-0 ${item.quantity <= 0 ? 'text-rose-600 dark:text-rose-400' : 'text-amber-700 dark:text-amber-400'}`}>{item.quantity} / {item.minStockLevel} {item.unit}</span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2"><CreditCard className="w-4 h-4 text-[#079B87]" /><h3 className="text-sm font-display font-bold text-[#101B35] dark:text-white">{copy.debtsTitle}</h3></div>
            <button type="button" onClick={() => navigate('/debts')} className="text-xs font-semibold text-[#0891B2] dark:text-cyan-400 hover:underline inline-flex items-center gap-1"><span>{copy.openModule}</span><ArrowRight className="w-3 h-3" /></button>
          </div>
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="p-3 rounded-lg bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-200/60 dark:border-emerald-900/60">
              <div className="text-emerald-800 dark:text-emerald-300">{copy.customerOwes}</div>
              <div className="mt-1 font-display font-bold text-sm font-mono-tabular text-emerald-900 dark:text-emerald-200 break-words">{fmtMoney(brain.debts.customerReceivablesTotal)}</div>
              <div className="text-[10px] text-slate-500 mt-0.5">{brain.debts.customerOpenCount} {copy.invoicesSuffix}</div>
            </div>
            <div className="p-3 rounded-lg bg-rose-50/50 dark:bg-rose-950/20 border border-rose-200/60 dark:border-rose-900/60">
              <div className="text-rose-800 dark:text-rose-300">{copy.businessOwes}</div>
              <div className="mt-1 font-display font-bold text-sm font-mono-tabular text-rose-900 dark:text-rose-200 break-words">{fmtMoney(brain.debts.businessPayablesTotal)}</div>
              <div className="text-[10px] text-slate-500 mt-0.5">{brain.debts.businessOpenCount} {copy.invoicesSuffix}</div>
            </div>
          </div>
          {brain.debts.upcomingDeadlines.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">{copy.noOpenDebts}</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {brain.debts.upcomingDeadlines.slice(0, 5).map((d) => {
                const urgencyColor = d.urgency === 'overdue' || d.urgency === 'due_today' ? 'text-rose-700 dark:text-rose-400' : d.urgency === 'due_soon' ? 'text-amber-700 dark:text-amber-400' : 'text-slate-500 dark:text-slate-400';
                const tag = d.urgency === 'overdue' ? copy.overdueTag : d.urgency === 'due_today' ? copy.dueTodayTag : d.urgency === 'due_soon' ? copy.dueSoonTag : d.dueDate || copy.noDueDateTag;
                return (
                  <div key={d.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-800 dark:text-slate-100 truncate">{d.counterpartyName}</div>
                      <div className="flex items-center gap-1.5 mt-0.5 text-[10px]">
                        <span className={`inline-flex items-center gap-1 font-semibold uppercase tracking-wide ${urgencyColor}`}><CalendarClock className="w-3 h-3 shrink-0" />{tag}</span>
                        {d.dueDate && d.urgency !== 'upcoming' && <span className="font-mono text-slate-400">· {d.dueDate}</span>}
                      </div>
                    </div>
                    <span className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100 shrink-0">{fmtMoney(d.remainingBalance)}</span>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <section className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2"><ShieldAlert className="w-4 h-4 text-amber-600" /><h3 className="text-sm font-display font-bold text-[#101B35] dark:text-white">{copy.alertsTitle}</h3></div>
          {brain.proactiveAlerts.length === 0 ? (
            <p className="text-xs text-emerald-700 dark:text-emerald-400">{copy.noAlerts}</p>
          ) : (
            <div className="space-y-2.5">
              {brain.proactiveAlerts.map((alert) => {
                const style = alert.severity === 'critical' ? 'border-rose-200 bg-rose-50/60 dark:border-rose-900 dark:bg-rose-950/25' : alert.severity === 'warning' ? 'border-amber-200 bg-amber-50/60 dark:border-amber-900 dark:bg-amber-950/25' : 'border-cyan-200/70 bg-cyan-50/40 dark:border-slate-700 dark:bg-slate-800/40';
                return (
                  <div key={alert.id} className={`p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${style}`}>
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">{alert.title}</div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">{alert.detail}</p>
                    </div>
                    <button type="button" onClick={() => navigate(alert.route)} className="inline-flex items-center gap-1 px-3 min-h-[38px] rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0 self-start sm:self-center"><span>{copy.openModule}</span><ArrowRight className="w-3.5 h-3.5" /></button>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-display font-bold text-[#101B35] dark:text-white">{copy.topProductsTitle}</h3>
          {brain.topProducts30d.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">{copy.noProductsSold}</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {brain.topProducts30d.slice(0, 6).map((p) => (
                <div key={p.productId} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-800 dark:text-slate-100 truncate">{p.name}</div>
                    <div className="text-[11px] text-slate-500 font-mono-tabular">{fmtNum(p.unitsSold)} {p.unit}</div>
                  </div>
                  <div className="text-end font-mono-tabular font-semibold text-[#079B87] dark:text-teal-400 shrink-0">{fmtMoney(p.revenue)}</div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <section className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2"><Lightbulb className="w-4 h-4 text-[#0891B2]" /><h3 className="text-sm font-display font-bold text-[#101B35] dark:text-white">{copy.advisorTitle}</h3></div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {brain.growthAdvisor.map((rec) => (
            <article key={rec.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/35 p-4 space-y-2.5 flex flex-col justify-between">
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <h4 className="text-xs sm:text-sm font-semibold text-[#101B35] dark:text-white leading-snug">{rec.title}</h4>
                  <BasisPill basis={rec.basis} copy={copy} />
                </div>
                <div className="space-y-1.5 text-xs">
                  <p className="text-slate-700 dark:text-slate-200"><span className="font-semibold text-slate-900 dark:text-white">{copy.observationLabel}: </span>{rec.observation}</p>
                  <p className="text-slate-600 dark:text-slate-300 font-mono-tabular text-[11px]"><span className="font-sans font-semibold text-slate-800 dark:text-slate-200">{copy.supportingDataLabel}: </span>{rec.supportingData}</p>
                  <p className="text-slate-600 dark:text-slate-300"><span className="font-semibold text-slate-800 dark:text-slate-200">{copy.whyLabel}: </span>{rec.whyItMatters}</p>
                  <p className="text-[#0891B2] dark:text-cyan-400 font-medium"><span className="font-semibold">{copy.actionLabel}: </span>{rec.suggestedAction}</p>
                </div>
              </div>
              <button type="button" onClick={() => navigate(rec.route)} className="inline-flex items-center gap-1 text-xs font-semibold text-[#079B87] dark:text-teal-400 hover:underline self-start pt-1"><span>{copy.openModule}</span><ArrowRight className="w-3 h-3" /></button>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
