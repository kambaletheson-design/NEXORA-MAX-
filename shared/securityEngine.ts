export type SecurityRole =
  | 'owner'
  | 'manager'
  | 'cashier'
  | 'inventory_clerk'
  | 'driver'
  | 'auditor';

export type SecurityPermission =
  | 'adjust_stock'
  | 'void_sale'
  | 'issue_refund'
  | 'edit_price'
  | 'resolve_alert'
  | 'manage_access'
  | 'view_audit_logs'
  | 'track_delivery';

export type StockMovementType =
  | 'add'
  | 'edit'
  | 'transfer'
  | 'remove'
  | 'adjustment'
  | 'sale'
  | 'purchase';

export type FinancialTxType =
  | 'sale'
  | 'expense'
  | 'payment'
  | 'refund'
  | 'cancellation'
  | 'failed_attempt';

export type SecurityAlertCategory =
  | 'stock_discrepancy'
  | 'duplicate_transaction'
  | 'unusual_cancellation'
  | 'price_change'
  | 'failed_transactions'
  | 'unauthorized_attempt';

export type SecurityAlertSeverity = 'info' | 'warning' | 'high' | 'critical';

export interface RolePermissionMatrix {
  adjust_stock: boolean;
  void_sale: boolean;
  issue_refund: boolean;
  edit_price: boolean;
  resolve_alert: boolean;
  manage_access: boolean;
  view_audit_logs: boolean;
  track_delivery: boolean;
}

export const DEFAULT_ROLE_PERMISSIONS: Record<SecurityRole, RolePermissionMatrix> = {
  owner: {
    adjust_stock: true,
    void_sale: true,
    issue_refund: true,
    edit_price: true,
    resolve_alert: true,
    manage_access: true,
    view_audit_logs: true,
    track_delivery: true,
  },
  manager: {
    adjust_stock: true,
    void_sale: true,
    issue_refund: true,
    edit_price: true,
    resolve_alert: true,
    manage_access: false,
    view_audit_logs: true,
    track_delivery: true,
  },
  cashier: {
    adjust_stock: false,
    void_sale: false,
    issue_refund: false,
    edit_price: false,
    resolve_alert: false,
    manage_access: false,
    view_audit_logs: false,
    track_delivery: false,
  },
  inventory_clerk: {
    adjust_stock: true,
    void_sale: false,
    issue_refund: false,
    edit_price: false,
    resolve_alert: false,
    manage_access: false,
    view_audit_logs: false,
    track_delivery: false,
  },
  driver: {
    adjust_stock: false,
    void_sale: false,
    issue_refund: false,
    edit_price: false,
    resolve_alert: false,
    manage_access: false,
    view_audit_logs: false,
    track_delivery: true,
  },
  auditor: {
    adjust_stock: false,
    void_sale: false,
    issue_refund: false,
    edit_price: false,
    resolve_alert: false,
    manage_access: false,
    view_audit_logs: true,
    track_delivery: false,
  },
};

export function generateUniqueTransactionCode(prefix = 'NX-TXN', now: Date = new Date()): string {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `${prefix}-${y}${m}${d}-${rand}`;
}

export interface EvalStockMovementInput {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  movementType: StockMovementType;
  previousQuantity: number;
  quantityChange: number;
  newQuantity: number;
  reason: string;
  actorUid: string;
  actorName: string;
  createdAtIso?: string;
}

export interface EvalFinancialTxInput {
  id: string;
  transactionCode: string;
  txType: FinancialTxType;
  amount: number;
  currency: string;
  counterparty: string;
  referenceId?: string;
  actorUid: string;
  actorName: string;
  status: 'completed' | 'failed' | 'cancelled' | 'pending_approval';
  txDate: string;
  notes?: string;
}

export interface EvalSalePriceInput {
  id: string;
  invoiceNumber: string;
  saleDate: string;
  totalAmount: number;
  discountAmount?: number;
  createdBy: string;
  items: Array<{
    productId: string;
    productName: string;
    unitPrice: number;
    quantity: number;
  }>;
}

export interface EvalProductCatalogInput {
  id: string;
  name: string;
  sku: string;
  sellingPrice: number;
  quantity: number;
}

export interface DetectedSecurityAlert {
  fingerprint: string;
  category: SecurityAlertCategory;
  severity: SecurityAlertSeverity;
  title: string;
  explanation: string;
  evidence: string;
  relatedEntityType: 'product' | 'sale' | 'expense' | 'transaction' | 'stock_movement' | 'employee';
  relatedEntityId: string;
  actorUid?: string;
  actorName?: string;
}

/**
 * Deterministic Anti-Fraud & Anomaly Evaluation Engine.
 * IMPORTANT: Never labels any individual as fraudulent. Every alert provides
 * objective factual evidence and recommends human review by an authorized owner/admin.
 */
export function evaluateSecurityAnomalies(input: {
  products: EvalProductCatalogInput[];
  sales: EvalSalePriceInput[];
  stockMovements: EvalStockMovementInput[];
  financialTransactions: EvalFinancialTxInput[];
}): DetectedSecurityAlert[] {
  const alerts: DetectedSecurityAlert[] = [];
  const seen = new Set<string>();
  const pushAlert = (alert: DetectedSecurityAlert) => {
    if (seen.has(alert.fingerprint)) return;
    seen.add(alert.fingerprint);
    alerts.push(alert);
  };

  // 1. Unusual Stock Adjustments & Discrepancies
  const negativeAdjustmentsBySku = new Map<string, number>();
  for (const mv of input.stockMovements) {
    const isRemovalOrAdjust = mv.movementType === 'remove' || mv.movementType === 'adjustment';
    const absDrop = mv.quantityChange < 0 ? Math.abs(mv.quantityChange) : 0;
    const pctDrop =
      mv.previousQuantity > 0 && mv.quantityChange < 0
        ? Math.round((absDrop / mv.previousQuantity) * 100)
        : 0;

    if (isRemovalOrAdjust && absDrop > 0) {
      negativeAdjustmentsBySku.set(
        mv.productId,
        (negativeAdjustmentsBySku.get(mv.productId) || 0) + 1,
      );

      if (absDrop >= 20 || pctDrop >= 25) {
        pushAlert({
          fingerprint: `stock_drop_${mv.id}`,
          category: 'stock_discrepancy',
          severity: pctDrop >= 50 || absDrop >= 50 ? 'critical' : 'high',
          title: `Large stock reduction on ${mv.productName}`,
          explanation: `A ${mv.movementType} reduced ${mv.productName} (${mv.sku}) by ${absDrop} units (${pctDrop}% of prior stock). Please verify physical count and supporting documentation.`,
          evidence: `Previous: ${mv.previousQuantity} -> New: ${mv.newQuantity} | Reason: "${mv.reason}" | Recorded by: ${mv.actorName}`,
          relatedEntityType: 'stock_movement',
          relatedEntityId: mv.id,
          actorUid: mv.actorUid,
          actorName: mv.actorName,
        });
      }
    }
  }

  for (const [productId, count] of negativeAdjustmentsBySku.entries()) {
    if (count >= 3) {
      const prod = input.products.find((p) => p.id === productId);
      pushAlert({
        fingerprint: `repeated_stock_adj_${productId}_${count}`,
        category: 'stock_discrepancy',
        severity: 'warning',
        title: `Repeated negative stock adjustments (${prod?.name || productId})`,
        explanation: `${count} separate negative stock adjustments were recorded for ${prod?.name || productId}. Repeated manual reductions may indicate shrinkage, counting errors, or unrecorded sales and warrant a physical audit.`,
        evidence: `Count of negative adjustments: ${count} | Current stock: ${prod?.quantity ?? 'N/A'}`,
        relatedEntityType: 'product',
        relatedEntityId: productId,
      });
    }
  }

  // 2. Unexpected Price Changes (Sale unit price deviates >= 20% from catalog sellingPrice)
  const productMap = new Map(input.products.map((p) => [p.id, p]));
  for (const sale of input.sales) {
    for (const item of sale.items || []) {
      const catalog = productMap.get(item.productId);
      if (!catalog || catalog.sellingPrice <= 0 || item.unitPrice <= 0) continue;
      const diffPct = Math.round(
        (Math.abs(item.unitPrice - catalog.sellingPrice) / catalog.sellingPrice) * 100,
      );
      if (diffPct >= 20) {
        pushAlert({
          fingerprint: `price_dev_${sale.id}_${item.productId}`,
          category: 'price_change',
          severity: diffPct >= 40 ? 'high' : 'warning',
          title: `Unexpected price variance on ${sale.invoiceNumber}`,
          explanation: `${item.productName} was billed at ${item.unitPrice} vs catalog price ${catalog.sellingPrice} (${diffPct}% variance). Review whether this price override or discount was authorized.`,
          evidence: `Invoice: ${sale.invoiceNumber} | Date: ${sale.saleDate} | Qty: ${item.quantity} | Billed: ${item.unitPrice} vs Catalog: ${catalog.sellingPrice}`,
          relatedEntityType: 'sale',
          relatedEntityId: sale.id,
          actorUid: sale.createdBy,
        });
      }
    }
  }

  // 3. Duplicate Financial Transactions (same type, amount, counterparty, date)
  const txGroups = new Map<string, EvalFinancialTxInput[]>();
  for (const tx of input.financialTransactions) {
    if (tx.status === 'failed') continue;
    const key = `${tx.txType}|${tx.amount}|${tx.counterparty.trim().toLowerCase()}|${tx.txDate.slice(0, 10)}`;
    const list = txGroups.get(key) || [];
    list.push(tx);
    txGroups.set(key, list);
  }
  for (const [, group] of txGroups.entries()) {
    if (group.length >= 2) {
      const first = group[0];
      pushAlert({
        fingerprint: `dup_tx_${first.txType}_${first.amount}_${first.txDate.slice(0, 10)}_${group.length}`,
        category: 'duplicate_transaction',
        severity: 'high',
        title: `Potential duplicate ${first.txType} (${first.currency} ${first.amount})`,
        explanation: `${group.length} matching ${first.txType} transactions for ${first.counterparty} of ${first.currency} ${first.amount} were logged on ${first.txDate.slice(0, 10)}. Verify whether these were separate legitimate payments or accidental duplicates.`,
        evidence: `Transaction IDs: ${group.map((g) => g.transactionCode).join(', ')}`,
        relatedEntityType: 'transaction',
        relatedEntityId: first.id,
        actorUid: first.actorUid,
        actorName: first.actorName,
      });
    }
  }

  // 4. Unusual Sales Cancellations & Refunds
  const cancellations = input.financialTransactions.filter(
    (t) => t.txType === 'cancellation' || t.txType === 'refund' || t.status === 'cancelled',
  );
  if (cancellations.length >= 3) {
    const totalVal = cancellations.reduce((acc, c) => acc + Number(c.amount || 0), 0);
    const sample = cancellations[0];
    pushAlert({
      fingerprint: `unusual_cancellations_${cancellations.length}`,
      category: 'unusual_cancellation',
      severity: cancellations.length >= 5 ? 'critical' : 'high',
      title: `Elevated sales cancellations & refunds (${cancellations.length} records)`,
      explanation: `${cancellations.length} cancellations or refunds totaling ${sample.currency} ${totalVal} have been logged. High cancellation frequency requires supervisory review of receipts and returned stock.`,
      evidence: `Recent IDs: ${cancellations.slice(0, 4).map((c) => c.transactionCode).join(', ')}`,
      relatedEntityType: 'transaction',
      relatedEntityId: sample.id,
      actorUid: sample.actorUid,
      actorName: sample.actorName,
    });
  }

  // 5. Repeated Failed Transactions
  const failedTxs = input.financialTransactions.filter(
    (t) => t.txType === 'failed_attempt' || t.status === 'failed',
  );
  if (failedTxs.length >= 3) {
    const sample = failedTxs[0];
    pushAlert({
      fingerprint: `failed_txs_${failedTxs.length}`,
      category: 'failed_transactions',
      severity: failedTxs.length >= 5 ? 'high' : 'warning',
      title: `Repeated failed transactions detected (${failedTxs.length} attempts)`,
      explanation: `${failedTxs.length} failed payment or transaction attempts were recorded. Review payment terminal connectivity, customer card/mobile money limits, or unauthorized retry patterns.`,
      evidence: `Transaction IDs: ${failedTxs.slice(0, 5).map((f) => f.transactionCode).join(', ')}`,
      relatedEntityType: 'transaction',
      relatedEntityId: sample.id,
      actorUid: sample.actorUid,
      actorName: sample.actorName,
    });
  }

  return alerts;
}

export function validateSensitiveOperation(params: {
  role: SecurityRole;
  permissions: RolePermissionMatrix;
  requireApprovalForHighRisk: boolean;
  action: SecurityPermission;
  reason?: string;
  amount?: number;
  quantityChange?: number;
}): {
  allowed: boolean;
  requiresOwnerApproval: boolean;
  warnings: string[];
} {
  const warnings: string[] = [];
  const hasPerm = params.role === 'owner' || Boolean(params.permissions[params.action]);

  if (!hasPerm) {
    return {
      allowed: false,
      requiresOwnerApproval: true,
      warnings: [`Role "${params.role}" does not have permission for "${params.action}".`],
    };
  }

  if (params.action === 'adjust_stock' && (!params.reason || params.reason.trim().length < 3)) {
    return {
      allowed: false,
      requiresOwnerApproval: false,
      warnings: ['A clear reason (minimum 3 characters) is mandatory for every stock adjustment.'],
    };
  }

  const isHighRisk =
    params.action === 'void_sale' ||
    params.action === 'issue_refund' ||
    params.action === 'edit_price' ||
    (params.action === 'adjust_stock' && Math.abs(params.quantityChange || 0) >= 20) ||
    (typeof params.amount === 'number' && params.amount >= 500000);

  const requiresOwnerApproval =
    params.role !== 'owner' && params.requireApprovalForHighRisk && isHighRisk;

  if (requiresOwnerApproval) {
    warnings.push('This high-risk operation requires authorized business owner approval.');
  }

  return {
    allowed: true,
    requiresOwnerApproval,
    warnings,
  };
}
