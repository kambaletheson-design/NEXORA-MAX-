import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { CompleteProfitLossReport } from '../../shared/profitLossEngine';

function escapeXml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeCsvCell(value: unknown): string {
  let str = String(value ?? '');
  // Prevent CSV formula injection
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

function safePdfText(value: unknown): string {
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

export interface PnlExportLabels {
  reportTitle: string;
  period: string;
  scope: string;
  currency: string;
  reliability: string;
  summarySheet: string;
  cashDebtsSheet: string;
  comparisonSheet: string;
  productsSheet: string;
  expensesSheet: string;
  dataQualitySheet: string;
  totalSales: string;
  otherIncome: string;
  cogs: string;
  grossProfit: string;
  operatingExpenses: string;
  otherCosts: string;
  netProfit: string;
  netLoss: string;
  profitMargin: string;
  cashReceived: string;
  creditSales: string;
  receivables: string;
  payables: string;
  inventoryPurchasesMemo: string;
  incompleteLabel: string;
  previousPeriod: string;
  change: string;
  metric: string;
  amount: string;
  product: string;
  unitsSold: string;
  revenue: string;
  category: string;
  share: string;
  disclosureTitle: string;
}

function buildFileNameBase(report: CompleteProfitLossReport): string {
  const biz = report.businessName.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 32) || 'NEXORA';
  const cur = report.activeCurrency;
  return `${biz}_pnl_${report.granularity}_${report.activeBucket.current.startDate}_${cur}`;
}

export function downloadProfitLossCsv(
  report: CompleteProfitLossReport,
  labels: PnlExportLabels,
): void {
  const st = report.activeBucket.current;
  const rec = report.activeBucket.receivables;
  const pay = report.activeBucket.payables;
  const cmp = report.activeBucket.comparison;
  const incomplete = labels.incompleteLabel;

  const lines: Array<Array<string | number>> = [
    [labels.reportTitle, report.businessName],
    [labels.period, `${st.startDate} to ${st.endDate} (${report.granularity})`],
    [labels.scope, report.branchName || 'All Branches'],
    [labels.currency, report.activeCurrency],
    [labels.reliability, st.reliability],
    [],
    [labels.metric, labels.amount, labels.previousPeriod, labels.change],
    [labels.totalSales, st.totalSales, cmp.totalSales.previous ?? '', cmp.totalSales.delta ?? ''],
    [labels.otherIncome, st.otherIncome, report.activeBucket.previous.otherIncome, ''],
    [labels.cogs, st.cogs ?? incomplete, cmp.cogs.previous ?? incomplete, cmp.cogs.delta ?? ''],
    [labels.grossProfit, st.grossProfit ?? incomplete, cmp.grossProfit.previous ?? incomplete, cmp.grossProfit.delta ?? ''],
    [labels.operatingExpenses, st.coreOperatingExpenses, report.activeBucket.previous.coreOperatingExpenses, ''],
    [labels.otherCosts, st.otherApplicableCosts, report.activeBucket.previous.otherApplicableCosts, ''],
    [
      st.isLoss ? labels.netLoss : labels.netProfit,
      st.netProfit ?? incomplete,
      cmp.netProfit.previous ?? incomplete,
      cmp.netProfit.delta ?? '',
    ],
    [labels.profitMargin, st.netMarginPct !== null ? `${st.netMarginPct}%` : incomplete, '', ''],
    [],
    [labels.cashReceived, st.cashCredit.totalCashReceived, cmp.cashReceived.previous ?? '', cmp.cashReceived.delta ?? ''],
    [labels.creditSales, st.cashCredit.creditSalesIssued, '', ''],
    [labels.receivables, rec.totalOutstanding, '', ''],
    [labels.payables, pay.totalOutstanding, '', ''],
    [labels.inventoryPurchasesMemo, st.inventoryMemo.recordedPurchasesTotal, '', ''],
    [],
    [labels.disclosureTitle],
    ...report.dataQuality.disclosures.map((d) => [d]),
  ];

  const csvBody = '\uFEFF' + lines.map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
  triggerDownload(
    new Blob([csvBody], { type: 'text/csv;charset=utf-8;' }),
    `${buildFileNameBase(report)}.csv`,
  );
}

export function downloadProfitLossExcel(
  report: CompleteProfitLossReport,
  labels: PnlExportLabels,
  resolveExpenseCategory: (category: string) => string,
): void {
  const st = report.activeBucket.current;
  const prev = report.activeBucket.previous;
  const cmp = report.activeBucket.comparison;
  const rec = report.activeBucket.receivables;
  const pay = report.activeBucket.payables;

  const row = (cells: Array<{ v: string | number; type?: 'String' | 'Number'; style?: string }>) =>
    `<Row>${cells
      .map(
        (c) =>
          `<Cell${c.style ? ` ss:StyleID="${c.style}"` : ''}><Data ss:Type="${c.type || 'String'}">${escapeXml(c.v)}</Data></Cell>`,
      )
      .join('')}</Row>`;

  const numOrIncomplete = (v: number | null): { v: string | number; type: 'String' | 'Number' } =>
    v === null ? { v: labels.incompleteLabel, type: 'String' } : { v, type: 'Number' };

  const summaryRows = [
    row([{ v: `${report.businessName} — ${labels.reportTitle}`, style: 'title' }]),
    row([{ v: `${labels.period}: ${st.startDate} to ${st.endDate} (${report.granularity})` }]),
    row([{ v: `${labels.scope}: ${report.branchName || 'All Branches'}` }]),
    row([{ v: `${labels.currency}: ${report.activeCurrency} | ${labels.reliability}: ${st.reliability}` }]),
    row([]),
    row([
      { v: labels.metric, style: 'hdr' },
      { v: labels.amount, style: 'hdr' },
      { v: labels.previousPeriod, style: 'hdr' },
      { v: labels.change, style: 'hdr' },
    ]),
    row([{ v: labels.totalSales }, { v: st.totalSales, type: 'Number' }, { v: prev.totalSales, type: 'Number' }, numOrIncomplete(cmp.totalSales.delta)]),
    row([{ v: labels.otherIncome }, { v: st.otherIncome, type: 'Number' }, { v: prev.otherIncome, type: 'Number' }, { v: st.otherIncome - prev.otherIncome, type: 'Number' }]),
    row([{ v: labels.cogs }, numOrIncomplete(st.cogs), numOrIncomplete(prev.cogs), numOrIncomplete(cmp.cogs.delta)]),
    row([{ v: labels.grossProfit, style: 'sub' }, numOrIncomplete(st.grossProfit), numOrIncomplete(prev.grossProfit), numOrIncomplete(cmp.grossProfit.delta)]),
    row([{ v: labels.operatingExpenses }, { v: st.coreOperatingExpenses, type: 'Number' }, { v: prev.coreOperatingExpenses, type: 'Number' }, { v: st.coreOperatingExpenses - prev.coreOperatingExpenses, type: 'Number' }]),
    row([{ v: labels.otherCosts }, { v: st.otherApplicableCosts, type: 'Number' }, { v: prev.otherApplicableCosts, type: 'Number' }, { v: st.otherApplicableCosts - prev.otherApplicableCosts, type: 'Number' }]),
    row([
      { v: st.isLoss ? labels.netLoss : labels.netProfit, style: st.isLoss ? 'loss' : 'profit' },
      numOrIncomplete(st.netProfit),
      numOrIncomplete(prev.netProfit),
      numOrIncomplete(cmp.netProfit.delta),
    ]),
    row([{ v: labels.profitMargin }, { v: st.netMarginPct !== null ? `${st.netMarginPct}%` : labels.incompleteLabel }]),
    row([]),
    row([{ v: labels.inventoryPurchasesMemo }, { v: st.inventoryMemo.recordedPurchasesTotal, type: 'Number' }]),
  ];

  const cashDebtRows = [
    row([{ v: labels.metric, style: 'hdr' }, { v: labels.amount, style: 'hdr' }]),
    row([{ v: 'Cash from Immediate Sales' }, { v: st.cashCredit.cashFromImmediateSales, type: 'Number' }]),
    row([{ v: 'Down Payments on Credit Sales' }, { v: st.cashCredit.downPaymentsOnCreditSales, type: 'Number' }]),
    row([{ v: 'Standalone Debt Payments Collected' }, { v: st.cashCredit.standaloneDebtPaymentsCollected, type: 'Number' }]),
    row([{ v: labels.otherIncome }, { v: st.cashCredit.otherIncomeCollected, type: 'Number' }]),
    row([{ v: labels.cashReceived, style: 'sub' }, { v: st.cashCredit.totalCashReceived, type: 'Number' }]),
    row([{ v: labels.creditSales }, { v: st.cashCredit.creditSalesIssued, type: 'Number' }]),
    row([{ v: 'Uncollected from Period Sales' }, { v: st.cashCredit.uncollectedFromPeriodSales, type: 'Number' }]),
    row([]),
    row([{ v: labels.receivables, style: 'hdr' }, { v: rec.totalOutstanding, type: 'Number' }]),
    row([{ v: '  From Customer Debt Ledger' }, { v: rec.fromDebtLedger, type: 'Number' }]),
    row([{ v: '  From Unlinked Credit Sales' }, { v: rec.fromUnlinkedCreditSales, type: 'Number' }]),
    row([{ v: '  Overdue Receivables' }, { v: rec.overdueAmount, type: 'Number' }]),
    row([]),
    row([{ v: labels.payables, style: 'hdr' }, { v: pay.totalOutstanding, type: 'Number' }]),
    row([{ v: '  From Business / Supplier Debts' }, { v: pay.fromBusinessDebts, type: 'Number' }]),
    row([{ v: '  From Unpaid Purchases' }, { v: pay.fromUnpaidPurchases, type: 'Number' }]),
    row([{ v: '  From Unpaid / Pending Expenses' }, { v: pay.fromUnpaidExpenses, type: 'Number' }]),
    row([{ v: '  Overdue Payables' }, { v: pay.overdueAmount, type: 'Number' }]),
  ];

  const seriesRows = [
    row([
      { v: labels.period, style: 'hdr' },
      { v: labels.totalSales, style: 'hdr' },
      { v: labels.cogs, style: 'hdr' },
      { v: labels.grossProfit, style: 'hdr' },
      { v: labels.operatingExpenses, style: 'hdr' },
      { v: labels.netProfit, style: 'hdr' },
      { v: labels.cashReceived, style: 'hdr' },
    ]),
    ...report.activeBucket.series.map((pt) =>
      row([
        { v: pt.label },
        { v: pt.totalSales, type: 'Number' },
        numOrIncomplete(pt.cogs),
        numOrIncomplete(pt.grossProfit),
        { v: pt.operatingExpenses, type: 'Number' },
        numOrIncomplete(pt.netProfit),
        { v: pt.cashReceived, type: 'Number' },
      ]),
    ),
  ];

  const productRows = [
    row([
      { v: labels.product, style: 'hdr' },
      { v: 'SKU', style: 'hdr' },
      { v: labels.unitsSold, style: 'hdr' },
      { v: labels.revenue, style: 'hdr' },
      { v: labels.cogs, style: 'hdr' },
      { v: labels.grossProfit, style: 'hdr' },
      { v: labels.profitMargin, style: 'hdr' },
      { v: labels.reliability, style: 'hdr' },
    ]),
    ...st.productProfitability.map((p) =>
      row([
        { v: p.name },
        { v: p.sku },
        { v: p.unitsSold, type: 'Number' },
        { v: p.revenue, type: 'Number' },
        numOrIncomplete(p.cogs),
        numOrIncomplete(p.grossProfit),
        { v: p.marginPct !== null ? `${p.marginPct}%` : labels.incompleteLabel },
        { v: p.reliability },
      ]),
    ),
  ];

  const expenseRows = [
    row([
      { v: labels.category, style: 'hdr' },
      { v: 'Group', style: 'hdr' },
      { v: 'Count', style: 'hdr' },
      { v: labels.amount, style: 'hdr' },
      { v: labels.share, style: 'hdr' },
    ]),
    ...st.expenseCategories.map((c) =>
      row([
        { v: resolveExpenseCategory(c.category) },
        { v: c.group },
        { v: c.count, type: 'Number' },
        { v: c.amount, type: 'Number' },
        { v: `${c.sharePct}%` },
      ]),
    ),
  ];

  const dqRows = [
    row([{ v: labels.disclosureTitle, style: 'hdr' }]),
    row([{ v: `Formula: ${st.formulaExplanation}` }]),
    ...report.dataQuality.disclosures.map((d) => row([{ v: d }])),
  ];

  const xml = `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="title"><Font ss:Bold="1" ss:Size="13" ss:Color="#101B35"/></Style>
  <Style ss:ID="hdr"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#101B35" ss:Pattern="Solid"/></Style>
  <Style ss:ID="sub"><Font ss:Bold="1"/><Interior ss:Color="#EEF2FF" ss:Pattern="Solid"/></Style>
  <Style ss:ID="profit"><Font ss:Bold="1" ss:Color="#047857"/><Interior ss:Color="#ECFDF5" ss:Pattern="Solid"/></Style>
  <Style ss:ID="loss"><Font ss:Bold="1" ss:Color="#BE123C"/><Interior ss:Color="#FFF1F2" ss:Pattern="Solid"/></Style>
 </Styles>
 <Worksheet ss:Name="${escapeXml(labels.summarySheet.slice(0, 31))}"><Table>${summaryRows.join('')}</Table></Worksheet>
 <Worksheet ss:Name="${escapeXml(labels.cashDebtsSheet.slice(0, 31))}"><Table>${cashDebtRows.join('')}</Table></Worksheet>
 <Worksheet ss:Name="${escapeXml(labels.comparisonSheet.slice(0, 31))}"><Table>${seriesRows.join('')}</Table></Worksheet>
 <Worksheet ss:Name="${escapeXml(labels.productsSheet.slice(0, 31))}"><Table>${productRows.join('')}</Table></Worksheet>
 <Worksheet ss:Name="${escapeXml(labels.expensesSheet.slice(0, 31))}"><Table>${expenseRows.join('')}</Table></Worksheet>
 <Worksheet ss:Name="${escapeXml(labels.dataQualitySheet.slice(0, 31))}"><Table>${dqRows.join('')}</Table></Worksheet>
</Workbook>`;

  triggerDownload(
    new Blob([xml], { type: 'application/vnd.ms-excel;charset=utf-8;' }),
    `${buildFileNameBase(report)}.xls`,
  );
}

export async function downloadProfitLossPdf(
  report: CompleteProfitLossReport,
  labels: PnlExportLabels,
  fmtMoney: (amount: number, currency?: string) => string,
): Promise<void> {
  const st = report.activeBucket.current;
  const rec = report.activeBucket.receivables;
  const pay = report.activeBucket.payables;

  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  const navy = rgb(0.063, 0.106, 0.208);
  const teal = rgb(0.027, 0.608, 0.529);
  const emerald = rgb(0.016, 0.471, 0.341);
  const rose = rgb(0.745, 0.071, 0.235);
  const slate = rgb(0.35, 0.39, 0.45);
  const border = rgb(0.85, 0.88, 0.91);

  let page = pdf.addPage([595, 842]);
  const { width, height } = page.getSize();
  let y = height - 48;

  // Header band
  page.drawRectangle({ x: 0, y: height - 92, width, height: 92, color: navy });
  page.drawRectangle({ x: 0, y: height - 96, width, height: 4, color: teal });
  page.drawText(safePdfText(report.businessName), { x: 36, y: height - 42, size: 17, font: bold, color: rgb(1, 1, 1) });
  page.drawText(safePdfText(labels.reportTitle), { x: 36, y: height - 62, size: 11, font, color: rgb(0.82, 0.95, 0.93) });
  page.drawText(
    safePdfText(`${st.startDate} - ${st.endDate} | ${report.branchName || 'All Branches'} | ${report.activeCurrency} | ${st.reliability.toUpperCase()}`),
    { x: 36, y: height - 79, size: 9, font, color: rgb(0.78, 0.83, 0.9) },
  );

  y = height - 122;

  const ensureSpace = (needed: number) => {
    if (y - needed < 44) {
      page = pdf.addPage([595, 842]);
      y = height - 48;
    }
  };

  const drawLineRow = (
    left: string,
    right: string,
    opts?: { bold?: boolean; color?: ReturnType<typeof rgb>; shaded?: boolean },
  ) => {
    ensureSpace(24);
    if (opts?.shaded) {
      page.drawRectangle({ x: 36, y: y - 6, width: width - 72, height: 22, color: rgb(0.95, 0.96, 0.98) });
    }
    const f = opts?.bold ? bold : font;
    const c = opts?.color || navy;
    page.drawText(safePdfText(left), { x: 42, y, size: 10, font: f, color: c });
    const textW = f.widthOfTextAtSize(safePdfText(right), 10);
    page.drawText(safePdfText(right), { x: width - 42 - textW, y, size: 10, font: f, color: c });
    page.drawLine({ start: { x: 36, y: y - 6 }, end: { x: width - 36, y: y - 6 }, thickness: 0.5, color: border });
    y -= 22;
  };

  const fmtOpt = (val: number | null) =>
    val === null ? labels.incompleteLabel : fmtMoney(val, report.activeCurrency);

  page.drawText(safePdfText(labels.summarySheet), { x: 36, y, size: 12, font: bold, color: navy });
  y -= 20;
  drawLineRow(labels.totalSales, fmtMoney(st.totalSales, report.activeCurrency));
  drawLineRow(labels.otherIncome, fmtMoney(st.otherIncome, report.activeCurrency));
  drawLineRow(labels.cogs, fmtOpt(st.cogs));
  drawLineRow(labels.grossProfit, fmtOpt(st.grossProfit), { bold: true, shaded: true });
  drawLineRow(labels.operatingExpenses, fmtMoney(st.coreOperatingExpenses, report.activeCurrency));
  drawLineRow(labels.otherCosts, fmtMoney(st.otherApplicableCosts, report.activeCurrency));
  drawLineRow(
    st.isLoss ? labels.netLoss : labels.netProfit,
    fmtOpt(st.netProfit),
    {
      bold: true,
      shaded: true,
      color: st.netProfit === null ? slate : st.isLoss ? rose : emerald,
    },
  );
  drawLineRow(
    labels.profitMargin,
    st.netMarginPct !== null ? `${st.netMarginPct}%` : labels.incompleteLabel,
  );

  y -= 14;
  ensureSpace(120);
  page.drawText(safePdfText(labels.cashDebtsSheet), { x: 36, y, size: 12, font: bold, color: navy });
  y -= 20;
  drawLineRow(labels.cashReceived, fmtMoney(st.cashCredit.totalCashReceived, report.activeCurrency), { bold: true });
  drawLineRow(labels.creditSales, fmtMoney(st.cashCredit.creditSalesIssued, report.activeCurrency));
  drawLineRow(labels.receivables, fmtMoney(rec.totalOutstanding, report.activeCurrency));
  drawLineRow(labels.payables, fmtMoney(pay.totalOutstanding, report.activeCurrency));
  drawLineRow(labels.inventoryPurchasesMemo, fmtMoney(st.inventoryMemo.recordedPurchasesTotal, report.activeCurrency));

  if (report.dataQuality.disclosures.length > 0) {
    y -= 16;
    ensureSpace(80);
    page.drawText(safePdfText(labels.disclosureTitle), { x: 36, y, size: 11, font: bold, color: navy });
    y -= 16;
    for (const d of report.dataQuality.disclosures.slice(0, 6)) {
      const text = safePdfText(`- ${d}`).slice(0, 110);
      ensureSpace(18);
      page.drawText(text, { x: 42, y, size: 8.5, font, color: slate });
      y -= 14;
    }
  }

  const footer = safePdfText(`NEXORAMAX Verified Financial Statement | Generated ${report.generatedAtIso.slice(0, 19).replace('T', ' ')} UTC`);
  page.drawText(footer, { x: 36, y: 24, size: 8, font, color: slate });

  const bytes = await pdf.save();
  triggerDownload(
    new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], { type: 'application/pdf' }),
    `${buildFileNameBase(report)}.pdf`,
  );
}
