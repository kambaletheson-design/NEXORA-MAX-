import { PDFDocument, StandardFonts, rgb, type PDFImage } from 'pdf-lib';

export interface ReceiptPdfLineItem {
  productName: string;
  sku?: string;
  quantity: number;
  unit?: string;
  unitPriceLabel: string;
  lineTotalLabel: string;
}

export interface GenerateReceiptPdfParams {
  businessName: string;
  businessSubtitle?: string;
  businessPhone?: string;
  businessLocation?: string;
  logoBytes?: Uint8Array | null;
  logoMimeType?: string | null;
  receiptNumber: string;
  saleDate: string;
  saleDateTime?: string;
  timezone?: string;
  customerName: string;
  customerPhone?: string;
  paymentStatus: 'paid' | 'partial' | 'unpaid';
  paymentMethodLabel: string;
  items: ReceiptPdfLineItem[];
  subtotalLabel: string;
  discountLabel?: string;
  taxLabel?: string;
  totalLabel: string;
  amountPaidLabel: string;
  balanceDueLabel?: string;
  dueDate?: string;
  notes?: string;
  language?: string;
}

function sanitizePdfText(raw: string | undefined | null): string {
  // Standard Helvetica uses WinAnsi encoding — strip emojis/unsupported glyphs cleanly
  return String(raw || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^\x20-\xFF]/g, '')
    .trim();
}

function truncateToWidth(text: string, maxChars: number): string {
  const clean = sanitizePdfText(text);
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(1, maxChars - 3))}...`;
}

export async function generateBrandedReceiptPdf(
  params: GenerateReceiptPdfParams,
): Promise<Uint8Array> {
  const langBase = String(params.language || 'en')
    .trim()
    .toLowerCase()
    .split(/[-_]/)[0];

  const labels =
    langBase === 'sw'
      ? {
          docTitle: 'RISITI YA BIASHARA',
          receiptNo: 'Namba ya Risiti',
          date: 'Tarehe',
          customer: 'Mteja',
          payment: 'Malipo',
          dueDate: 'Mwisho wa Kulipa',
          item: 'Bidhaa',
          qty: 'Idadi',
          unitPrice: 'Bei',
          total: 'Jumla',
          subtotal: 'Jumla Ndogo',
          discount: 'Punguzo',
          tax: 'Kodi',
          amountPaid: 'Kiasi Kilicholipwa',
          balanceDue: 'Baki Linalodaiwa',
          notes: 'Maelezo',
          footer: 'Risiti Rasmi ya Kidijitali — Imetengenezwa na NEXORA MAX',
          paid: 'IMELIPWA KAMILI',
          partial: 'IMELIPWA NUSU',
          unpaid: 'HAIJALIPWA',
        }
      : langBase === 'fr'
        ? {
            docTitle: 'RECU COMMERCIAL',
            receiptNo: 'N° Reçu',
            date: 'Date',
            customer: 'Client',
            payment: 'Paiement',
            dueDate: 'Échéance',
            item: 'Article',
            qty: 'Qté',
            unitPrice: 'P.U.',
            total: 'Total',
            subtotal: 'Sous-total',
            discount: 'Remise',
            tax: 'Taxe',
            amountPaid: 'Montant payé',
            balanceDue: 'Solde dû',
            notes: 'Notes',
            footer: 'Reçu numérique officiel — Propulsé par NEXORA MAX',
            paid: 'PAYÉ',
            partial: 'PARTIEL',
            unpaid: 'IMPAYÉ',
          }
        : {
            docTitle: 'BUSINESS RECEIPT',
            receiptNo: 'Receipt No',
            date: 'Date',
            customer: 'Customer',
            payment: 'Payment',
            dueDate: 'Due Date',
            item: 'Item',
            qty: 'Qty',
            unitPrice: 'Unit Price',
            total: 'Total',
            subtotal: 'Subtotal',
            discount: 'Discount',
            tax: 'Tax',
            amountPaid: 'Amount Paid',
            balanceDue: 'Balance Due',
            notes: 'Notes',
            footer: 'Verified Digital Business Receipt — Powered by NEXORA MAX',
            paid: 'PAID IN FULL',
            partial: 'PARTIALLY PAID',
            unpaid: 'UNPAID',
          };

  const doc = await PDFDocument.create();
  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = 595.28; // A4 width pt
  const pageHeight = 841.89; // A4 height pt
  const marginX = 42;
  const contentWidth = pageWidth - marginX * 2;

  let embeddedLogo: PDFImage | null = null;
  if (params.logoBytes && params.logoBytes.byteLength > 0) {
    try {
      const mime = String(params.logoMimeType || '').toLowerCase();
      const isPng =
        mime.includes('png') ||
        (params.logoBytes[0] === 0x89 && params.logoBytes[1] === 0x50);
      embeddedLogo = isPng
        ? await doc.embedPng(params.logoBytes)
        : await doc.embedJpg(params.logoBytes);
    } catch {
      embeddedLogo = null;
    }
  }

  let page = doc.addPage([pageWidth, pageHeight]);

  // Colors
  const navy = rgb(0.063, 0.106, 0.208); // #101B35
  const teal = rgb(0.027, 0.608, 0.529); // #079B87
  const slateDark = rgb(0.118, 0.161, 0.231);
  const slateMuted = rgb(0.392, 0.455, 0.545);
  const borderGray = rgb(0.886, 0.91, 0.941);
  const softBg = rgb(0.969, 0.976, 0.988);
  const emerald = rgb(0.02, 0.588, 0.412);
  const amber = rgb(0.706, 0.325, 0.035);
  const rose = rgb(0.745, 0.071, 0.235);
  const white = rgb(1, 1, 1);

  // Header Banner
  const headerH = 104;
  page.drawRectangle({
    x: 0,
    y: pageHeight - headerH,
    width: pageWidth,
    height: headerH,
    color: navy,
  });
  page.drawRectangle({
    x: 0,
    y: pageHeight - headerH - 4,
    width: pageWidth,
    height: 4,
    color: teal,
  });

  // Logo or Monogram
  const logoSize = 46;
  const logoX = marginX;
  const logoY = pageHeight - headerH + 29;
  if (embeddedLogo) {
    page.drawRectangle({
      x: logoX - 2,
      y: logoY - 2,
      width: logoSize + 4,
      height: logoSize + 4,
      color: white,
    });
    page.drawImage(embeddedLogo, {
      x: logoX,
      y: logoY,
      width: logoSize,
      height: logoSize,
    });
  } else {
    page.drawRectangle({
      x: logoX,
      y: logoY,
      width: logoSize,
      height: logoSize,
      color: teal,
    });
    const initials = sanitizePdfText(params.businessName || 'NX')
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0] || '')
      .join('')
      .toUpperCase() || 'NX';
    page.drawText(initials, {
      x: logoX + (initials.length > 1 ? 11 : 17),
      y: logoY + 17,
      size: 16,
      font: fontBold,
      color: white,
    });
  }

  const bizTextX = logoX + logoSize + 14;
  page.drawText(truncateToWidth(params.businessName || 'NEXORA MAX Business', 32), {
    x: bizTextX,
    y: pageHeight - 48,
    size: 16,
    font: fontBold,
    color: white,
  });
  const subParts = [params.businessSubtitle, params.businessLocation, params.businessPhone]
    .map((v) => sanitizePdfText(v))
    .filter(Boolean);
  if (subParts.length > 0) {
    page.drawText(truncateToWidth(subParts.join('  |  '), 56), {
      x: bizTextX,
      y: pageHeight - 66,
      size: 9,
      font: fontRegular,
      color: rgb(0.79, 0.85, 0.92),
    });
  }
  page.drawText('NEXORA MAX', {
    x: bizTextX,
    y: pageHeight - 84,
    size: 8.5,
    font: fontBold,
    color: rgb(0.45, 0.92, 0.85),
  });

  // Right side Receipt badge
  const rightAnchor = pageWidth - marginX;
  const docTitleText = labels.docTitle;
  const docTitleWidth = fontBold.widthOfTextAtSize(docTitleText, 11);
  page.drawText(docTitleText, {
    x: rightAnchor - docTitleWidth,
    y: pageHeight - 42,
    size: 11,
    font: fontBold,
    color: rgb(0.45, 0.92, 0.85),
  });

  const recNoText = truncateToWidth(params.receiptNumber, 24);
  const recNoWidth = fontBold.widthOfTextAtSize(recNoText, 14);
  page.drawText(recNoText, {
    x: rightAnchor - recNoWidth,
    y: pageHeight - 62,
    size: 14,
    font: fontBold,
    color: white,
  });

  const dateLine = sanitizePdfText(
    `${params.saleDateTime || params.saleDate}${params.timezone ? ` (${params.timezone})` : ''}`,
  );
  const dateWidth = fontRegular.widthOfTextAtSize(dateLine, 8.5);
  page.drawText(dateLine, {
    x: rightAnchor - dateWidth,
    y: pageHeight - 80,
    size: 8.5,
    font: fontRegular,
    color: rgb(0.79, 0.85, 0.92),
  });

  // Metadata Box (Customer & Payment Status)
  let cursorY = pageHeight - headerH - 28;
  page.drawRectangle({
    x: marginX,
    y: cursorY - 56,
    width: contentWidth,
    height: 62,
    color: softBg,
    borderColor: borderGray,
    borderWidth: 1,
  });

  page.drawText(labels.customer.toUpperCase(), {
    x: marginX + 14,
    y: cursorY - 12,
    size: 8,
    font: fontBold,
    color: slateMuted,
  });
  page.drawText(truncateToWidth(params.customerName || 'Walk-in Customer', 36), {
    x: marginX + 14,
    y: cursorY - 28,
    size: 11.5,
    font: fontBold,
    color: slateDark,
  });
  if (params.customerPhone) {
    page.drawText(truncateToWidth(params.customerPhone, 30), {
      x: marginX + 14,
      y: cursorY - 43,
      size: 9,
      font: fontRegular,
      color: slateMuted,
    });
  }

  const statusText =
    params.paymentStatus === 'paid'
      ? labels.paid
      : params.paymentStatus === 'partial'
        ? labels.partial
        : labels.unpaid;
  const statusColor =
    params.paymentStatus === 'paid'
      ? emerald
      : params.paymentStatus === 'partial'
        ? amber
        : rose;

  const statusLabelHdr = labels.payment.toUpperCase();
  const statusLabelHdrW = fontBold.widthOfTextAtSize(statusLabelHdr, 8);
  page.drawText(statusLabelHdr, {
    x: rightAnchor - 14 - statusLabelHdrW,
    y: cursorY - 12,
    size: 8,
    font: fontBold,
    color: slateMuted,
  });
  const stW = fontBold.widthOfTextAtSize(statusText, 11);
  page.drawText(statusText, {
    x: rightAnchor - 14 - stW,
    y: cursorY - 28,
    size: 11,
    font: fontBold,
    color: statusColor,
  });
  const methodText = sanitizePdfText(params.paymentMethodLabel);
  const methodW = fontRegular.widthOfTextAtSize(methodText, 9);
  page.drawText(methodText, {
    x: rightAnchor - 14 - methodW,
    y: cursorY - 43,
    size: 9,
    font: fontRegular,
    color: slateMuted,
  });

  cursorY -= 78;

  // Table Header helper
  const drawTableHeader = (yPos: number) => {
    page.drawRectangle({
      x: marginX,
      y: yPos - 22,
      width: contentWidth,
      height: 24,
      color: navy,
    });
    page.drawText(labels.item, {
      x: marginX + 10,
      y: yPos - 14,
      size: 9,
      font: fontBold,
      color: white,
    });
    page.drawText(labels.qty, {
      x: marginX + 275,
      y: yPos - 14,
      size: 9,
      font: fontBold,
      color: white,
    });
    const upHdrW = fontBold.widthOfTextAtSize(labels.unitPrice, 9);
    page.drawText(labels.unitPrice, {
      x: marginX + 410 - upHdrW,
      y: yPos - 14,
      size: 9,
      font: fontBold,
      color: white,
    });
    const totHdrW = fontBold.widthOfTextAtSize(labels.total, 9);
    page.drawText(labels.total, {
      x: rightAnchor - 10 - totHdrW,
      y: yPos - 14,
      size: 9,
      font: fontBold,
      color: white,
    });
    return yPos - 24;
  };

  cursorY = drawTableHeader(cursorY);

  // Rows
  for (let idx = 0; idx < params.items.length; idx += 1) {
    const item = params.items[idx];
    if (cursorY < 165) {
      page = doc.addPage([pageWidth, pageHeight]);
      cursorY = pageHeight - 54;
      cursorY = drawTableHeader(cursorY);
    }

    const rowHeight = 24;
    if (idx % 2 === 1) {
      page.drawRectangle({
        x: marginX,
        y: cursorY - rowHeight,
        width: contentWidth,
        height: rowHeight,
        color: softBg,
      });
    }
    page.drawLine({
      start: { x: marginX, y: cursorY - rowHeight },
      end: { x: rightAnchor, y: cursorY - rowHeight },
      thickness: 0.5,
      color: borderGray,
    });

    const nameStr = truncateToWidth(`${idx + 1}. ${item.productName}`, 40);
    page.drawText(nameStr, {
      x: marginX + 10,
      y: cursorY - 15,
      size: 9.5,
      font: fontRegular,
      color: slateDark,
    });

    const qtyStr = truncateToWidth(`${item.quantity}${item.unit ? ` ${item.unit}` : ''}`, 14);
    page.drawText(qtyStr, {
      x: marginX + 275,
      y: cursorY - 15,
      size: 9.5,
      font: fontRegular,
      color: slateDark,
    });

    const upStr = truncateToWidth(item.unitPriceLabel, 18);
    const upW = fontRegular.widthOfTextAtSize(upStr, 9.5);
    page.drawText(upStr, {
      x: marginX + 410 - upW,
      y: cursorY - 15,
      size: 9.5,
      font: fontRegular,
      color: slateDark,
    });

    const lineStr = truncateToWidth(item.lineTotalLabel, 20);
    const lineW = fontBold.widthOfTextAtSize(lineStr, 9.5);
    page.drawText(lineStr, {
      x: rightAnchor - 10 - lineW,
      y: cursorY - 15,
      size: 9.5,
      font: fontBold,
      color: slateDark,
    });

    cursorY -= rowHeight;
  }

  if (cursorY < 170) {
    page = doc.addPage([pageWidth, pageHeight]);
    cursorY = pageHeight - 60;
  }

  // Summary Totals Box
  cursorY -= 16;
  const summaryWidth = 240;
  const summaryX = rightAnchor - summaryWidth;

  const drawSummaryRow = (
    label: string,
    val: string,
    opts?: { bold?: boolean; color?: ReturnType<typeof rgb>; topBorder?: boolean },
  ) => {
    if (opts?.topBorder) {
      page.drawLine({
        start: { x: summaryX, y: cursorY + 8 },
        end: { x: rightAnchor, y: cursorY + 8 },
        thickness: 1,
        color: borderGray,
      });
      cursorY -= 6;
    }
    const f = opts?.bold ? fontBold : fontRegular;
    const sz = opts?.bold ? 11 : 9.5;
    const col = opts?.color || slateDark;
    page.drawText(sanitizePdfText(label), {
      x: summaryX,
      y: cursorY - 6,
      size: sz,
      font: f,
      color: col,
    });
    const cleanVal = sanitizePdfText(val);
    const vw = f.widthOfTextAtSize(cleanVal, sz);
    page.drawText(cleanVal, {
      x: rightAnchor - vw,
      y: cursorY - 6,
      size: sz,
      font: f,
      color: col,
    });
    cursorY -= opts?.bold ? 20 : 16;
  };

  drawSummaryRow(labels.subtotal, params.subtotalLabel, { color: slateMuted });
  if (params.discountLabel) {
    drawSummaryRow(labels.discount, params.discountLabel, { color: slateMuted });
  }
  if (params.taxLabel) {
    drawSummaryRow(labels.tax, params.taxLabel, { color: slateMuted });
  }
  drawSummaryRow(labels.total, params.totalLabel, { bold: true, topBorder: true });
  drawSummaryRow(labels.amountPaid, params.amountPaidLabel, { color: emerald });
  if (params.balanceDueLabel) {
    drawSummaryRow(labels.balanceDue, params.balanceDueLabel, { bold: true, color: amber });
  }

  if (params.dueDate && params.balanceDueLabel) {
    page.drawText(sanitizePdfText(`${labels.dueDate}: ${params.dueDate}`), {
      x: marginX,
      y: cursorY + 28,
      size: 9,
      font: fontBold,
      color: amber,
    });
  }

  if (params.notes) {
    page.drawText(truncateToWidth(`${labels.notes}: ${params.notes}`, 85), {
      x: marginX,
      y: Math.max(76, cursorY - 10),
      size: 8.5,
      font: fontRegular,
      color: slateMuted,
    });
  }

  // Branded Footer on last page
  page.drawLine({
    start: { x: marginX, y: 52 },
    end: { x: rightAnchor, y: 52 },
    thickness: 0.75,
    color: borderGray,
  });
  page.drawText(labels.footer, {
    x: marginX,
    y: 36,
    size: 8.5,
    font: fontBold,
    color: teal,
  });
  const genText = sanitizePdfText(`ID: ${params.receiptNumber}`);
  const genW = fontRegular.widthOfTextAtSize(genText, 8);
  page.drawText(genText, {
    x: rightAnchor - genW,
    y: 36,
    size: 8,
    font: fontRegular,
    color: slateMuted,
  });

  return doc.save();
}
