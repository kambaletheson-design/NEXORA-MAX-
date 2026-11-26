import type {
  AuditLog,
  Expense,
  Income,
  Purchase,
  Sale,
  SmartScanHistoryRecord,
  SmartScanHistoryTargetForm,
  SupportedCurrency,
  SupportedLanguage,
} from '../src/types/domain.js';

export type SmartScanHistoryFilterGroup =
  | 'all'
  | 'sales_orders'
  | 'stock_purchases'
  | 'expenses_income'
  | 'debts'
  | 'partners';

export interface SmartScanHistoryEntry {
  id: string;
  persistedId?: string;
  scanId?: string;
  source: 'smart_scans' | 'ledger_backfill';
  detectedCategory: string;
  targetForm: SmartScanHistoryTargetForm;
  title: string;
  documentNumber?: string;
  documentDate: string;
  counterpartyName?: string;
  summaryText: string;
  totalAmount: number;
  currency?: SupportedCurrency;
  paymentStatus: 'paid' | 'partial' | 'unpaid' | 'unknown';
  paymentEvidenceFound: boolean;
  itemCount: number;
  itemsSummary?: string;
  imageUrl?: string;
  confirmedBy: string;
  confirmedAtIso: string;
  sortKey: string;
  route: string;
  saleId?: string;
  notes?: string;
}

export function getSmartScanTargetRoute(targetForm: SmartScanHistoryTargetForm): string {
  switch (targetForm) {
    case 'inventory':
      return '/inventory';
    case 'purchase':
      return '/purchases';
    case 'sale':
      return '/sales';
    case 'order':
      return '/sales';
    case 'expense':
      return '/expenses';
    case 'income':
      return '/income';
    case 'debt':
      return '/reports';
    case 'customer':
      return '/partners';
    case 'supplier':
      return '/partners?tab=suppliers';
    default:
      return '/smart-scan';
  }
}

export function getHistoryFilterGroup(
  targetForm: SmartScanHistoryTargetForm,
): Exclude<SmartScanHistoryFilterGroup, 'all'> {
  if (targetForm === 'sale' || targetForm === 'order') return 'sales_orders';
  if (targetForm === 'inventory' || targetForm === 'purchase') return 'stock_purchases';
  if (targetForm === 'expense' || targetForm === 'income') return 'expenses_income';
  if (targetForm === 'debt') return 'debts';
  return 'partners';
}

function toIsoStringSafe(val: unknown, fallbackDate: string): string {
  if (!val) return `${fallbackDate}T00:00:00.000Z`;
  if (typeof val === 'string') return val;
  if (typeof val === 'number') return new Date(val).toISOString();
  if (typeof val === 'object' && val !== null) {
    const maybe = val as { toDate?: () => Date; seconds?: number };
    if (typeof maybe.toDate === 'function') {
      try {
        return maybe.toDate().toISOString();
      } catch {
        return `${fallbackDate}T00:00:00.000Z`;
      }
    }
    if (typeof maybe.seconds === 'number') {
      return new Date(maybe.seconds * 1000).toISOString();
    }
  }
  return `${fallbackDate}T00:00:00.000Z`;
}

function extractConfirmedByLabel(text?: string): string {
  if (!text) return 'Owner';
  const match = text.match(/Confirmed by\s+([^·)\n]+)/i);
  return match ? match[1].trim() : 'Owner';
}

function isSmartScanTrace(text?: string): boolean {
  if (!text) return false;
  return (
    /Confirmed by\s+/i.test(text) ||
    /NEXORA SMART SCAN/i.test(text) ||
    /Scanned Receipt #/i.test(text) ||
    /\[Smart Scan Debt\]/i.test(text) ||
    /\[ORDER - (PENDING|CONFIRMED|CANCELLED)\]/i.test(text)
  );
}

export function formatSmartScanItemsSummary(
  items: Array<{ name: string; quantity: number | null }>,
  maxLength = 300,
): string {
  const clean = items
    .filter((i) => i.name.trim())
    .slice(0, 8)
    .map((i) => (i.quantity !== null && i.quantity > 0 ? `${i.name.trim()} ×${i.quantity}` : i.name.trim()));
  const joined = clean.join(', ');
  const extra = items.filter((i) => i.name.trim()).length - clean.length;
  const full = extra > 0 ? `${joined} +${extra}` : joined;
  return full.slice(0, maxLength);
}

function normalizeLookupKey(targetForm: string, docNumber?: string, date?: string, amount?: number): string {
  const num = (docNumber || '').trim().toLowerCase();
  if (num && num.length >= 3) {
    return `ref:${targetForm}:${num}`;
  }
  return `meta:${targetForm}:${(date || '').slice(0, 10)}:${Math.round(Number(amount || 0))}`;
}

export function buildSmartScanHistoryEntries(params: {
  smartScans?: SmartScanHistoryRecord[];
  auditLogs?: AuditLog[];
  sales?: Sale[];
  purchases?: Purchase[];
  expenses?: Expense[];
  incomes?: Income[];
  language?: SupportedLanguage;
}): SmartScanHistoryEntry[] {
  const {
    smartScans = [],
    auditLogs = [],
    sales = [],
    purchases = [],
    expenses = [],
    incomes = [],
    language = 'en',
  } = params;
  const isSw = language === 'sw';

  const entries: SmartScanHistoryEntry[] = [];
  const seenKeys = new Set<string>();
  const seenEntityIds = new Set<string>();

  // 1. Primary persisted Smart Scan History records (rich metadata)
  for (const rec of smartScans) {
    const confirmedIso = rec.confirmedAtIso || toIsoStringSafe(rec.createdAt, rec.documentDate);
    const route = getSmartScanTargetRoute(rec.targetForm);
    entries.push({
      id: rec.id,
      persistedId: rec.id,
      scanId: rec.scanId,
      source: 'smart_scans',
      detectedCategory: rec.detectedCategory,
      targetForm: rec.targetForm,
      title: rec.title,
      documentNumber: rec.documentNumber,
      documentDate: rec.documentDate,
      counterpartyName: rec.counterpartyName,
      summaryText: rec.summaryText,
      totalAmount: Number(rec.totalAmount || 0),
      currency: rec.currency,
      paymentStatus: rec.paymentStatus,
      paymentEvidenceFound: Boolean(rec.paymentEvidenceFound),
      itemCount: Number(rec.itemCount || 0),
      itemsSummary: rec.itemsSummary,
      imageUrl: rec.imageUrl,
      confirmedBy: rec.confirmedBy,
      confirmedAtIso: confirmedIso,
      sortKey: confirmedIso,
      route,
      notes: rec.notes,
    });
    seenKeys.add(normalizeLookupKey(rec.targetForm, rec.documentNumber, rec.documentDate, rec.totalAmount));
  }

  // 2. Backfill confirmed scans recorded directly in ledgers prior to `smart_scans` collection
  for (const s of sales) {
    if (!isSmartScanTrace(s.notes)) continue;
    const isDebt = s.items.some((i) => i.productId === 'debt_receivable_ledger') || (s.notes || '').includes('[Smart Scan Debt]');
    const isOrder = (s.notes || '').includes('[ORDER -');
    const targetForm: SmartScanHistoryTargetForm = isDebt ? 'debt' : isOrder ? 'order' : 'sale';
    const key = normalizeLookupKey(targetForm, s.invoiceNumber, s.saleDate, s.totalAmount);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    seenEntityIds.add(s.id);

    const confirmedAtIso = toIsoStringSafe(s.createdAt, s.saleDate || '2026-01-01');
    entries.push({
      id: `hist_sale_${s.id}`,
      source: 'ledger_backfill',
      detectedCategory: isDebt ? 'debts' : isOrder ? 'orders' : 'sales',
      targetForm,
      title: `${s.customerName || (isSw ? 'Mteja' : 'Customer')} · ${s.invoiceNumber}`,
      documentNumber: s.invoiceNumber,
      documentDate: s.saleDate,
      counterpartyName: s.customerName,
      summaryText: isDebt
        ? isSw
          ? `Deni limehifadhiwa (${s.invoiceNumber})`
          : `Receivable debt recorded (${s.invoiceNumber})`
        : isOrder
          ? isSw
            ? `Oda imehifadhiwa (${s.invoiceNumber})`
            : `Order recorded (${s.invoiceNumber})`
          : isSw
            ? `Mauzo yamehifadhiwa (${s.invoiceNumber})`
            : `Sale recorded (${s.invoiceNumber})`,
      totalAmount: Number(s.totalAmount || 0),
      currency: s.currency,
      paymentStatus: s.paymentStatus,
      paymentEvidenceFound: s.paymentStatus === 'paid',
      itemCount: s.items.length,
      itemsSummary: formatSmartScanItemsSummary(
        s.items.map((i) => ({ name: i.productName, quantity: i.quantity })),
      ),
      confirmedBy: extractConfirmedByLabel(s.notes),
      confirmedAtIso,
      sortKey: confirmedAtIso,
      route: getSmartScanTargetRoute(targetForm),
      saleId: s.id,
      notes: s.notes,
    });
  }

  for (const p of purchases) {
    if (!isSmartScanTrace(p.notes)) continue;
    const isDebt = p.productId === 'debt_payable_ledger' || (p.notes || '').includes('[Smart Scan Debt]');
    const targetForm: SmartScanHistoryTargetForm = isDebt ? 'debt' : 'purchase';
    const key = normalizeLookupKey(targetForm, p.orderNumber, p.purchaseDate, p.totalCost);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    seenEntityIds.add(p.id);

    const confirmedAtIso = toIsoStringSafe(p.createdAt, p.purchaseDate || '2026-01-01');
    entries.push({
      id: `hist_po_${p.id}`,
      source: 'ledger_backfill',
      detectedCategory: isDebt ? 'debts' : 'purchases',
      targetForm,
      title: `${p.supplierName} · ${p.orderNumber}`,
      documentNumber: p.orderNumber,
      documentDate: p.purchaseDate,
      counterpartyName: p.supplierName,
      summaryText: isDebt
        ? isSw
          ? `Deni la kulipa limehifadhiwa (${p.orderNumber})`
          : `Payable debt recorded (${p.orderNumber})`
        : isSw
          ? `Manunuzi yamehifadhiwa (${p.orderNumber})`
          : `Purchase recorded (${p.orderNumber})`,
      totalAmount: Number(p.totalCost || 0),
      currency: p.currency,
      paymentStatus: p.paymentStatus,
      paymentEvidenceFound: p.paymentStatus === 'paid',
      itemCount: 1,
      itemsSummary: `${p.productName} ×${p.quantity}`,
      confirmedBy: extractConfirmedByLabel(p.notes),
      confirmedAtIso,
      sortKey: confirmedAtIso,
      route: getSmartScanTargetRoute(targetForm),
      notes: p.notes,
    });
  }

  for (const e of expenses) {
    if (!isSmartScanTrace(e.notes)) continue;
    const key = normalizeLookupKey('expense', e.reference, e.expenseDate, e.amount);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    seenEntityIds.add(e.id);

    const confirmedAtIso = toIsoStringSafe(e.createdAt, e.expenseDate || '2026-01-01');
    entries.push({
      id: `hist_exp_${e.id}`,
      source: 'ledger_backfill',
      detectedCategory: 'expenses',
      targetForm: 'expense',
      title: e.vendor ? `${e.title} · ${e.vendor}` : e.title,
      documentNumber: e.reference,
      documentDate: e.expenseDate,
      counterpartyName: e.vendor,
      summaryText: isSw ? `Matumizi: ${e.title}` : `Expense "${e.title}" saved`,
      totalAmount: Number(e.amount || 0),
      currency: e.currency,
      paymentStatus: 'paid',
      paymentEvidenceFound: true,
      itemCount: 0,
      confirmedBy: extractConfirmedByLabel(e.notes),
      confirmedAtIso,
      sortKey: confirmedAtIso,
      route: '/expenses',
      notes: e.notes,
    });
  }

  for (const inc of incomes) {
    if (!isSmartScanTrace(inc.notes)) continue;
    const refMatch = (inc.notes || '').match(/Ref #([^\s·]+)/i);
    const docNum = refMatch ? refMatch[1] : undefined;
    const key = normalizeLookupKey('income', docNum, inc.incomeDate, inc.amount);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    seenEntityIds.add(inc.id);

    const confirmedAtIso = toIsoStringSafe(inc.createdAt, inc.incomeDate || '2026-01-01');
    entries.push({
      id: `hist_inc_${inc.id}`,
      source: 'ledger_backfill',
      detectedCategory: 'income',
      targetForm: 'income',
      title: inc.payer ? `${inc.title} · ${inc.payer}` : inc.title,
      documentNumber: docNum,
      documentDate: inc.incomeDate,
      counterpartyName: inc.payer,
      summaryText: isSw ? `Kipato: ${inc.title}` : `Income "${inc.title}" saved`,
      totalAmount: Number(inc.amount || 0),
      currency: inc.currency,
      paymentStatus: 'paid',
      paymentEvidenceFound: true,
      itemCount: 0,
      confirmedBy: extractConfirmedByLabel(inc.notes),
      confirmedAtIso,
      sortKey: confirmedAtIso,
      route: '/income',
      notes: inc.notes,
    });
  }

  // 3. Backfill inventory/stock adjustments or Smart Scan audit logs not covered above
  for (const log of auditLogs) {
    if (seenEntityIds.has(log.entityId)) continue;
    const isScanAudit =
      log.action.startsWith('SMART_SCAN_') ||
      isSmartScanTrace(log.details);
    if (!isScanAudit) continue;

    let targetForm: SmartScanHistoryTargetForm = 'inventory';
    let detectedCategory = 'inventory';
    if (log.action === 'SMART_SCAN_RECEIVABLE_DEBT' || log.action === 'SMART_SCAN_PAYABLE_DEBT') {
      targetForm = 'debt';
      detectedCategory = 'debts';
    } else if (log.action === 'SMART_SCAN_ORDER_RECORDED') {
      targetForm = 'order';
      detectedCategory = 'orders';
    } else if (log.entityType === 'sale') {
      targetForm = 'sale';
      detectedCategory = 'sales';
    } else if (log.entityType === 'purchase') {
      targetForm = 'purchase';
      detectedCategory = 'purchases';
    } else if (log.entityType === 'expense') {
      targetForm = 'expense';
      detectedCategory = 'expenses';
    } else if (log.entityType === 'income') {
      targetForm = 'income';
      detectedCategory = 'income';
    } else if (log.entityType === 'customer') {
      targetForm = 'customer';
      detectedCategory = 'customers';
    } else if (log.entityType === 'supplier') {
      targetForm = 'supplier';
      detectedCategory = 'suppliers';
    }

    const confirmedAtIso = toIsoStringSafe(log.createdAt, '2026-01-01');
    entries.push({
      id: `hist_log_${log.id}`,
      source: 'ledger_backfill',
      detectedCategory,
      targetForm,
      title: log.details.split('·')[0]?.trim() || log.details.slice(0, 80),
      documentDate: confirmedAtIso.slice(0, 10),
      summaryText: log.details.slice(0, 160),
      totalAmount: 0,
      paymentStatus: 'unknown',
      paymentEvidenceFound: false,
      itemCount: 0,
      confirmedBy: extractConfirmedByLabel(log.details),
      confirmedAtIso,
      sortKey: confirmedAtIso,
      route: getSmartScanTargetRoute(targetForm),
      notes: log.details,
    });
  }

  entries.sort((a, b) => b.sortKey.localeCompare(a.sortKey));
  return entries;
}

export function filterSmartScanHistoryEntries(
  entries: SmartScanHistoryEntry[],
  options: {
    group: SmartScanHistoryFilterGroup;
    query: string;
  },
): SmartScanHistoryEntry[] {
  const q = options.query.trim().toLowerCase();
  return entries.filter((entry) => {
    if (options.group !== 'all' && getHistoryFilterGroup(entry.targetForm) !== options.group) {
      return false;
    }
    if (!q) return true;
    const haystack = [
      entry.title,
      entry.documentNumber,
      entry.counterpartyName,
      entry.summaryText,
      entry.itemsSummary,
      entry.confirmedBy,
      entry.detectedCategory,
      entry.targetForm,
      entry.notes,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}
