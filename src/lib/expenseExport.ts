import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { ExpensePeriodReport } from '../../shared/expenseEngine';
import type { Expense } from '../types/domain';

function escapeXml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function safePdfText(value: unknown): string {
  // Standard Helvetica supports Latin-1 / WinAnsi characters; strip unsupported glyphs cleanly
  return String(value ?? '')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export interface ExpenseReportExportInput {
  businessName: string;
  currency: string;
  periodReport: ExpensePeriodReport;
  expenses: readonly Expense[];
  resolveCategoryLabel: (exp: Expense) => string;
  resolveCategoryKeyLabel: (category: string) => string;
  resolveMethodLabel: (method: string) => string;
  fmtMoney: (amount: number, currency?: string) => string;
  labels: {
    title: string;
    period: string;
    summarySheet: string;
    categoriesSheet: string;
    ledgerSheet: string;
    income: string;
    operatingExpenses: string;
    inventoryPurchases: string;
    salesCogs: string;
    netProfit: string;
    totalExpenses: string;
    changeVsPrevious: string;
    noDoubleCountNote: string;
    date: string;
    time: string;
    description: string;
    category: string;
    vendor: string;
    method: string;
    reference: string;
    status: string;
    amount: string;
    share: string;
    count: string;
    previous: string;
    missingCostNote: string;
  };
}

/**
 * Generates and downloads a real multi-sheet Excel workbook (.xls SpreadsheetML XML)
 * containing Summary, Category Breakdown (with % change vs previous period), and Expenses Ledger.
 */
export function downloadExpenseExcelReport(input: ExpenseReportExportInput): void {
  const { businessName, currency, periodReport, expenses, labels } = input;
  const safeBase = businessName.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40) || 'NEXORA';
  const fileName = `${safeBase}_matumizi_${periodReport.startDateIso}_${periodReport.endDateIso}.xls`;

  const row = (cells: Array<{ v: string | number; type?: 'String' | 'Number'; style?: string }>) =>
    `<Row>${cells
      .map(
        (c) =>
          `<Cell${c.style ? ` ss:StyleID="${c.style}"` : ''}><Data ss:Type="${c.type || 'String'}">${escapeXml(c.v)}</Data></Cell>`,
      )
      .join('')}</Row>`;

  const summaryRows = [
    row([{ v: `${businessName} — ${labels.title}`, style: 'title' }]),
    row([{ v: `${labels.period}: ${periodReport.startDateIso} to ${periodReport.endDateIso}` }]),
    row([{ v: `Currency: ${currency}` }]),
    row([]),
    row([{ v: labels.income, style: 'hdr' }, { v: periodReport.totalIncome, type: 'Number' }]),
    row([{ v: labels.operatingExpenses, style: 'hdr' }, { v: periodReport.operatingExpenses, type: 'Number' }]),
    row([{ v: labels.inventoryPurchases, style: 'hdr' }, { v: periodReport.inventoryPurchases, type: 'Number' }]),
    row([{ v: labels.salesCogs, style: 'hdr' }, { v: periodReport.costReliability === 'missing' ? labels.missingCostNote : periodReport.salesCogs, type: periodReport.costReliability === 'missing' ? 'String' : 'Number' }]),
    row([{ v: labels.totalExpenses, style: 'hdr' }, { v: periodReport.totalExpenses, type: 'Number' }]),
    row([{ v: labels.changeVsPrevious, style: 'hdr' }, { v: periodReport.expenseChangePct === null ? '—' : `${periodReport.expenseChangePct > 0 ? '+' : ''}${periodReport.expenseChangePct}%` }]),
    row([{ v: labels.netProfit, style: 'hdr' }, { v: periodReport.estimatedNetProfit === null ? labels.missingCostNote : periodReport.estimatedNetProfit, type: periodReport.estimatedNetProfit === null ? 'String' : 'Number' }]),
    row([]),
    row([{ v: labels.noDoubleCountNote }]),
  ];

  const categoryRows = [
    row([
      { v: labels.category, style: 'hdr' },
      { v: labels.count, style: 'hdr' },
      { v: labels.amount, style: 'hdr' },
      { v: labels.share, style: 'hdr' },
      { v: labels.previous, style: 'hdr' },
      { v: labels.changeVsPrevious, style: 'hdr' },
    ]),
    ...periodReport.categoryBreakdown.map((c) =>
      row([
        { v: input.resolveCategoryKeyLabel(c.category) },
        { v: c.count, type: 'Number' },
        { v: c.total, type: 'Number' },
        { v: `${c.shareOfAllPct}%` },
        { v: c.previousTotal, type: 'Number' },
        { v: c.changePct === null ? '—' : `${c.changePct > 0 ? '+' : ''}${c.changePct}%` },
      ]),
    ),
  ];

  const ledgerRows = [
    row([
      { v: labels.date, style: 'hdr' },
      { v: labels.time, style: 'hdr' },
      { v: labels.description, style: 'hdr' },
      { v: labels.category, style: 'hdr' },
      { v: labels.vendor, style: 'hdr' },
      { v: labels.method, style: 'hdr' },
      { v: labels.reference, style: 'hdr' },
      { v: labels.status, style: 'hdr' },
      { v: 'Currency', style: 'hdr' },
      { v: labels.amount, style: 'hdr' },
    ]),
    ...expenses.map((e) =>
      row([
        { v: e.expenseDate },
        { v: e.expenseTime || '' },
        { v: e.title },
        { v: input.resolveCategoryLabel(e) },
        { v: e.vendor || '' },
        { v: input.resolveMethodLabel(e.paymentMethod) },
        { v: e.reference || '' },
        { v: e.paymentStatus || 'paid' },
        { v: e.currency || currency },
        { v: Number(e.amount || 0), type: 'Number' },
      ]),
    ),
  ];

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
  xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
  <Styles>
    <Style ss:ID="title"><Font ss:Bold="1" ss:Size="14"/></Style>
    <Style ss:ID="hdr"><Font ss:Bold="1"/><Interior ss:Color="#EDE9FE" ss:Pattern="Solid"/></Style>
  </Styles>
  <Worksheet ss:Name="${escapeXml(labels.summarySheet.slice(0, 30))}"><Table>${summaryRows.join('')}</Table></Worksheet>
  <Worksheet ss:Name="${escapeXml(labels.categoriesSheet.slice(0, 30))}"><Table>${categoryRows.join('')}</Table></Worksheet>
  <Worksheet ss:Name="${escapeXml(labels.ledgerSheet.slice(0, 30))}"><Table>${ledgerRows.join('')}</Table></Worksheet>
</Workbook>`;

  triggerDownload(
    new Blob([xml], { type: 'application/vnd.ms-excel;charset=utf-8;' }),
    fileName,
  );
}

/**
 * Generates and downloads a real formatted PDF expense report using pdf-lib.
 */
export async function downloadExpensePdfReport(input: ExpenseReportExportInput): Promise<void> {
  const { businessName, currency, periodReport, expenses, labels } = input;
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = 595.28; // A4
  const pageHeight = 841.89;
  const margin = 40;
  let page = pdf.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;

  const ensureSpace = (needed: number) => {
    if (y - needed < margin + 20) {
      page = pdf.addPage([pageWidth, pageHeight]);
      y = pageHeight - margin;
    }
  };

  // Top accent bar
  page.drawRectangle({
    x: 0,
    y: pageHeight - 10,
    width: pageWidth,
    height: 10,
    color: rgb(0.545, 0.36, 0.965),
  });

  page.drawText(safePdfText(`${businessName} — ${labels.title}`), {
    x: margin,
    y: y - 14,
    size: 16,
    font: bold,
    color: rgb(0.063, 0.106, 0.208),
  });
  y -= 32;

  page.drawText(
    safePdfText(`${labels.period}: ${periodReport.startDateIso} to ${periodReport.endDateIso}   |   ${currency}`),
    { x: margin, y, size: 9.5, font, color: rgb(0.39, 0.45, 0.55) },
  );
  y -= 24;

  // Summary block
  const summaryLines: Array<[string, string]> = [
    [labels.income, input.fmtMoney(periodReport.totalIncome, currency)],
    [labels.operatingExpenses, input.fmtMoney(periodReport.operatingExpenses, currency)],
    [labels.inventoryPurchases, input.fmtMoney(periodReport.inventoryPurchases, currency)],
    [
      labels.salesCogs,
      periodReport.costReliability === 'missing'
        ? labels.missingCostNote.slice(0, 48)
        : input.fmtMoney(periodReport.salesCogs, currency),
    ],
    [labels.totalExpenses, input.fmtMoney(periodReport.totalExpenses, currency)],
    [
      labels.changeVsPrevious,
      periodReport.expenseChangePct === null
        ? '—'
        : `${periodReport.expenseChangePct > 0 ? '+' : ''}${periodReport.expenseChangePct}%`,
    ],
    [
      labels.netProfit,
      periodReport.estimatedNetProfit === null
        ? '—'
        : input.fmtMoney(periodReport.estimatedNetProfit, currency),
    ],
  ];

  const boxHeight = summaryLines.length * 16 + 18;
  page.drawRectangle({
    x: margin,
    y: y - boxHeight,
    width: pageWidth - margin * 2,
    height: boxHeight,
    color: rgb(0.965, 0.96, 1),
    borderColor: rgb(0.86, 0.84, 0.96),
    borderWidth: 1,
  });

  let sy = y - 16;
  for (const [k, v] of summaryLines) {
    page.drawText(safePdfText(k), { x: margin + 12, y: sy, size: 9.5, font: bold, color: rgb(0.15, 0.2, 0.3) });
    page.drawText(safePdfText(v), { x: margin + 230, y: sy, size: 9.5, font, color: rgb(0.06, 0.1, 0.2) });
    sy -= 16;
  }
  y -= boxHeight + 14;

  page.drawText(safePdfText(labels.noDoubleCountNote).slice(0, 108), {
    x: margin,
    y,
    size: 7.5,
    font,
    color: rgb(0.45, 0.45, 0.55),
  });
  y -= 20;

  // Categories breakdown
  if (periodReport.categoryBreakdown.length > 0) {
    ensureSpace(40);
    page.drawText(safePdfText(labels.categoriesSheet), {
      x: margin,
      y,
      size: 11,
      font: bold,
      color: rgb(0.063, 0.106, 0.208),
    });
    y -= 16;
    for (const c of periodReport.categoryBreakdown.slice(0, 12)) {
      ensureSpace(16);
      const changeStr = c.changePct === null ? '' : `  (${c.changePct > 0 ? '+' : ''}${c.changePct}%)`;
      const left = `${input.resolveCategoryKeyLabel(c.category)} (${c.count})`;
      const right = `${input.fmtMoney(c.total, currency)} · ${c.shareOfAllPct}%${changeStr}`;
      page.drawText(safePdfText(left).slice(0, 42), { x: margin + 6, y, size: 9, font, color: rgb(0.15, 0.2, 0.3) });
      page.drawText(safePdfText(right), { x: margin + 280, y, size: 9, font, color: rgb(0.15, 0.2, 0.3) });
      y -= 14;
    }
    y -= 12;
  }

  // Ledger header
  ensureSpace(40);
  page.drawText(safePdfText(`${labels.ledgerSheet} (${expenses.length})`), {
    x: margin,
    y,
    size: 11,
    font: bold,
    color: rgb(0.063, 0.106, 0.208),
  });
  y -= 16;

  page.drawRectangle({
    x: margin,
    y: y - 4,
    width: pageWidth - margin * 2,
    height: 16,
    color: rgb(0.92, 0.91, 0.98),
  });
  page.drawText(safePdfText(labels.date), { x: margin + 4, y, size: 8, font: bold, color: rgb(0.2, 0.2, 0.35) });
  page.drawText(safePdfText(labels.description), { x: margin + 74, y, size: 8, font: bold, color: rgb(0.2, 0.2, 0.35) });
  page.drawText(safePdfText(labels.category), { x: margin + 245, y, size: 8, font: bold, color: rgb(0.2, 0.2, 0.35) });
  page.drawText(safePdfText(labels.method), { x: margin + 355, y, size: 8, font: bold, color: rgb(0.2, 0.2, 0.35) });
  page.drawText(safePdfText(labels.amount), { x: margin + 440, y, size: 8, font: bold, color: rgb(0.2, 0.2, 0.35) });
  y -= 16;

  for (const e of expenses) {
    ensureSpace(16);
    page.drawText(safePdfText(`${e.expenseDate}${e.expenseTime ? ` ${e.expenseTime}` : ''}`).slice(0, 16), {
      x: margin + 4,
      y,
      size: 7.5,
      font,
      color: rgb(0.3, 0.35, 0.45),
    });
    page.drawText(safePdfText(e.title).slice(0, 34), { x: margin + 74, y, size: 7.5, font, color: rgb(0.1, 0.12, 0.2) });
    page.drawText(safePdfText(input.resolveCategoryLabel(e)).slice(0, 20), { x: margin + 245, y, size: 7.5, font, color: rgb(0.25, 0.25, 0.4) });
    page.drawText(safePdfText(input.resolveMethodLabel(e.paymentMethod)).slice(0, 16), { x: margin + 355, y, size: 7.5, font, color: rgb(0.3, 0.35, 0.45) });
    page.drawText(safePdfText(input.fmtMoney(e.amount, e.currency || currency)), {
      x: margin + 440,
      y,
      size: 7.5,
      font: bold,
      color: rgb(0.1, 0.12, 0.2),
    });
    y -= 13;
  }

  const bytes = await pdf.save();
  const safeBase = businessName.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40) || 'NEXORA';
  const fileName = `${safeBase}_matumizi_${periodReport.startDateIso}_${periodReport.endDateIso}.pdf`;
  triggerDownload(
    new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], {
      type: 'application/pdf',
    }),
    fileName,
  );
}
