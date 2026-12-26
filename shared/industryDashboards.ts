import {
  getDashboardPersonalization,
  resolveBusinessCategoryFromData,
  resolveBusinessStructureFromData,
  type BusinessCategoryId,
  type BusinessStructureId,
} from './businessOnboarding';
import type {
  CompanyBranch,
  CompanyDepartment,
  Crop,
  Customer,
  DebtRecord,
  Driver,
  Employee,
  Expense,
  Farm,
  Harvest,
  Income,
  Product,
  Purchase,
  Sale,
  Shipment,
  Supplier,
  Vehicle,
} from '../src/types/domain';

export type IndustryDashboardKind =
  | 'retail'
  | 'supermarket'
  | 'restaurant'
  | 'transport'
  | 'company'
  | 'services'
  | 'manufacturing'
  | 'agriculture'
  | 'wholesale';

export interface GenuineShipmentGpsSnapshot {
  totalShipments: number;
  activeShipments: number;
  deliveredShipments: number;
  pendingShipments: number;
  delayedOrFailedShipments: number;
  assignedDriversCount: number;
  genuineLiveGpsCount: number;
  withoutGpsCount: number;
  vehiclesCount: number;
  logisticsExpensesTotal: number;
  recentDeliveries: Array<{
    id: string;
    trackingCode: string;
    destination: string;
    status: string;
    driverName: string;
    hasGenuineGps: boolean;
    lastGpsUpdateAt?: string;
    deliveredAt?: string;
  }>;
}

export interface PaymentBreakdownRow {
  method: string;
  count: number;
  total: number;
}

export interface IndustryDashboardMetrics {
  kind: IndustryDashboardKind;
  categoryId: BusinessCategoryId | null;
  structureId: BusinessStructureId;
  businessId: string;
  todaySalesTotal: number;
  todayTransactionsCount: number;
  periodSalesTotal: number;
  periodSalesCount: number;
  periodExpensesTotal: number;
  todayExpensesTotal: number;
  periodIncomesTotal: number;
  netProfitEstimate: number;
  activeProductsCount: number;
  lowStockCount: number;
  outOfStockCount: number;
  stockCostValue: number;
  stockRetailValue: number;
  outstandingDebtsTotal: number;
  activeDebtsCount: number;
  customersCount: number;
  suppliersCount: number;
  employeesCount: number;
  purchasesCount: number;
  purchasesTotal: number;
  // Supermarket
  paymentBreakdown: PaymentBreakdownRow[];
  // Transport (strictly genuine GPS)
  transport: GenuineShipmentGpsSnapshot;
  // Agriculture
  farmsCount: number;
  cropsCount: number;
  harvestsCount: number;
  totalHarvestQty: number;
  // Company / multi-branch
  branchesCount: number;
  activeBranchesCount: number;
  departmentsCount: number;
  // Low stock preview
  lowStockItems: Array<{
    id: string;
    name: string;
    sku: string;
    quantity: number;
    minStockLevel: number;
    unit: string;
  }>;
  // Recent customer activity
  recentActivity: Array<{
    id: string;
    title: string;
    subtitle: string;
    amount: number;
    date: string;
    currency?: string;
  }>;
}

export function resolveIndustryDashboardKind(business?: {
  businessCategory?: string | null;
  businessStructure?: string | null;
  businessEntityType?: string | null;
  industry?: string | null;
} | null): IndustryDashboardKind {
  const structure = resolveBusinessStructureFromData(business ?? undefined);
  if (structure === 'registered_company' || structure === 'enterprise_multi_branch') {
    return 'company';
  }
  const cat = resolveBusinessCategoryFromData(business ?? undefined);
  switch (cat) {
    case 'supermarket':
      return 'supermarket';
    case 'restaurant_hotel':
      return 'restaurant';
    case 'transport_logistics':
      return 'transport';
    case 'professional_services':
    case 'technology_it':
    case 'healthcare':
    case 'education':
      return 'services';
    case 'manufacturing_industry':
      return 'manufacturing';
    case 'agriculture':
      return 'agriculture';
    case 'wholesale_distribution':
      return 'wholesale';
    case 'retail_shop':
    case 'fashion_clothing':
    case 'construction_real_estate':
    case 'other':
    default:
      return 'retail';
  }
}

export function isGenuineLiveGpsShipment(shipment: Shipment): boolean {
  if (!shipment.liveGpsEnabled || !shipment.gpsConsentGranted) return false;
  if (typeof shipment.currentLat !== 'number' || !Number.isFinite(shipment.currentLat)) return false;
  if (typeof shipment.currentLng !== 'number' || !Number.isFinite(shipment.currentLng)) return false;
  if (Math.abs(shipment.currentLat) > 90 || Math.abs(shipment.currentLng) > 180) return false;
  if (shipment.currentLat === 0 && shipment.currentLng === 0) return false;
  if (!shipment.lastGpsUpdateAt) return false;
  return true;
}

const ACTIVE_SHIPMENT_STATUSES = new Set([
  'in_transit',
  'picked_up',
  'at_checkpoint',
  'dispatched',
  'arrived_at_facility',
  'out_for_delivery',
]);

const PENDING_SHIPMENT_STATUSES = new Set([
  'pending',
  'shipment_created',
  'awaiting_pickup',
  'package_received',
  'processing',
  'at_origin_warehouse',
]);

const LOGISTICS_EXPENSE_RE = /(fuel|mafuta|carburant|diesel|petrol|driver|dereva|vehicle|truck|tire|tyre|toll|logistics|transport|freight|delivery|shipping|maintenance|repair)/i;

function belongsToBusiness(row: { businessId?: string }, businessId: string): boolean {
  return !businessId || !row.businessId || row.businessId === businessId;
}

export function computeIndustryDashboardMetrics(input: {
  business?: {
    id: string;
    businessCategory?: string | null;
    businessStructure?: string | null;
    businessEntityType?: string | null;
    industry?: string | null;
    lowStockThreshold?: number;
  } | null;
  todayBizDate: string;
  sales: Sale[];
  expenses: Expense[];
  incomes: Income[];
  products: Product[];
  debts: DebtRecord[];
  purchases: Purchase[];
  customers: Customer[];
  suppliers: Supplier[];
  employees: Employee[];
  shipments: Shipment[];
  drivers: Driver[];
  vehicles: Vehicle[];
  farms: Farm[];
  crops: Crop[];
  harvests: Harvest[];
  branches?: CompanyBranch[];
  departments?: CompanyDepartment[];
  membersCount?: number;
}): IndustryDashboardMetrics {
  const businessId = input.business?.id || '';
  const personalization = getDashboardPersonalization(input.business ?? undefined);
  const kind = resolveIndustryDashboardKind(input.business ?? undefined);
  const todayPrefix = (input.todayBizDate || '').slice(0, 10);
  const defaultThreshold = input.business?.lowStockThreshold ?? 5;

  const bizSales = input.sales.filter((s) => belongsToBusiness(s, businessId));
  const bizExpenses = input.expenses.filter((e) => belongsToBusiness(e, businessId));
  const bizIncomes = input.incomes.filter((i) => belongsToBusiness(i, businessId));
  const bizProducts = input.products.filter(
    (p) => belongsToBusiness(p, businessId) && p.status !== 'archived',
  );
  const bizDebts = input.debts.filter((d) => belongsToBusiness(d, businessId));
  const bizPurchases = input.purchases.filter((p) => belongsToBusiness(p, businessId));
  const bizCustomers = input.customers.filter((c) => belongsToBusiness(c, businessId));
  const bizSuppliers = input.suppliers.filter((s) => belongsToBusiness(s, businessId));
  const bizEmployees = input.employees.filter((e) => belongsToBusiness(e, businessId));
  const bizShipments = input.shipments.filter((s) => belongsToBusiness(s, businessId));
  const bizDrivers = input.drivers.filter((d) => belongsToBusiness(d, businessId));
  const bizVehicles = input.vehicles.filter((v) => belongsToBusiness(v, businessId));
  const bizFarms = input.farms.filter((f) => belongsToBusiness(f, businessId));
  const bizCrops = input.crops.filter((c) => belongsToBusiness(c, businessId));
  const bizHarvests = input.harvests.filter((h) => belongsToBusiness(h, businessId));
  const bizBranches = (input.branches || []).filter((b) => belongsToBusiness(b, businessId));
  const bizDepartments = (input.departments || []).filter((d) => belongsToBusiness(d, businessId));

  // Sales & payment breakdown
  let todaySalesTotal = 0;
  let todayTransactionsCount = 0;
  let periodSalesTotal = 0;
  let totalCogs = 0;
  const paymentMap = new Map<string, { count: number; total: number }>();

  for (const s of bizSales) {
    const amt = Number(s.totalAmount) || 0;
    const cost = Number(s.totalCost) || 0;
    periodSalesTotal += amt;
    totalCogs += cost;
    const saleDay = (s.saleDate || '').slice(0, 10);
    if (todayPrefix && saleDay === todayPrefix) {
      todaySalesTotal += amt;
      todayTransactionsCount += 1;
    }
    const method = s.paymentMethod || 'cash';
    const prev = paymentMap.get(method) || { count: 0, total: 0 };
    paymentMap.set(method, { count: prev.count + 1, total: prev.total + amt });
  }

  const paymentBreakdown: PaymentBreakdownRow[] = Array.from(paymentMap.entries())
    .map(([method, data]) => ({ method, count: data.count, total: data.total }))
    .sort((a, b) => b.total - a.total);

  // Expenses & incomes
  let todayExpensesTotal = 0;
  let periodExpensesTotal = 0;
  let logisticsExpensesTotal = 0;
  for (const exp of bizExpenses) {
    const amt = Number(exp.amount) || 0;
    periodExpensesTotal += amt;
    if (todayPrefix && (exp.expenseDate || '').slice(0, 10) === todayPrefix) {
      todayExpensesTotal += amt;
    }
    if (LOGISTICS_EXPENSE_RE.test(`${exp.category || ''} ${exp.customCategoryLabel || ''} ${exp.title || ''} ${exp.notes || ''}`)) {
      logisticsExpensesTotal += amt;
    }
  }

  const periodIncomesTotal = bizIncomes.reduce((sum, i) => sum + (Number(i.amount) || 0), 0);
  const netProfitEstimate = periodSalesTotal + periodIncomesTotal - totalCogs - periodExpensesTotal;

  // Inventory & low-stock
  let stockCostValue = 0;
  let stockRetailValue = 0;
  let outOfStockCount = 0;
  const lowStockItems: IndustryDashboardMetrics['lowStockItems'] = [];

  for (const p of bizProducts) {
    const qty = Number(p.quantity) || 0;
    const minLevel =
      typeof p.minStockLevel === 'number' && p.minStockLevel >= 0
        ? p.minStockLevel
        : defaultThreshold;
    stockCostValue += Math.max(0, qty) * (Number(p.costPrice) || 0);
    stockRetailValue += Math.max(0, qty) * (Number(p.sellingPrice) || 0);
    if (qty <= 0) {
      outOfStockCount += 1;
    }
    if (qty <= minLevel) {
      lowStockItems.push({
        id: p.id,
        name: p.name,
        sku: p.sku || '',
        quantity: qty,
        minStockLevel: minLevel,
        unit: p.unit || 'pcs',
      });
    }
  }
  lowStockItems.sort((a, b) => a.quantity - b.quantity);

  // Debts
  let outstandingDebtsTotal = 0;
  let activeDebtsCount = 0;
  for (const d of bizDebts) {
    if (d.status === 'paid') continue;
    const bal = Number(d.remainingBalance ?? 0);
    if (bal > 0) {
      outstandingDebtsTotal += bal;
      activeDebtsCount += 1;
    }
  }

  // Purchases
  const purchasesTotal = bizPurchases.reduce((sum, p) => sum + (Number(p.totalCost) || 0), 0);

  // Transport (STRICTLY genuine GPS — never simulated)
  let activeShipments = 0;
  let deliveredShipments = 0;
  let pendingShipments = 0;
  let delayedOrFailedShipments = 0;
  let genuineLiveGpsCount = 0;
  const assignedDriverKeys = new Set<string>();

  for (const sh of bizShipments) {
    if (sh.status === 'delivered') deliveredShipments += 1;
    else if (ACTIVE_SHIPMENT_STATUSES.has(sh.status)) activeShipments += 1;
    else if (PENDING_SHIPMENT_STATUSES.has(sh.status)) pendingShipments += 1;
    else if (sh.status === 'delayed' || sh.status === 'delivery_attempt_failed') {
      delayedOrFailedShipments += 1;
    }

    if (sh.driverId || sh.assignedDriverUid || sh.driverName?.trim()) {
      assignedDriverKeys.add(sh.driverId || sh.assignedDriverUid || sh.driverName!.trim());
    }
    if (isGenuineLiveGpsShipment(sh)) {
      genuineLiveGpsCount += 1;
    }
  }

  const recentDeliveries = [...bizShipments]
    .sort((a, b) => {
      const da = String(b.deliveredAt || b.lastGpsUpdateAt || b.scheduledDate || '');
      const db = String(a.deliveredAt || a.lastGpsUpdateAt || a.scheduledDate || '');
      return da.localeCompare(db);
    })
    .slice(0, 5)
    .map((sh) => ({
      id: sh.id,
      trackingCode: sh.trackingCode,
      destination: sh.destination || sh.origin || '—',
      status: sh.status,
      driverName: sh.driverName || '',
      hasGenuineGps: isGenuineLiveGpsShipment(sh),
      lastGpsUpdateAt: sh.lastGpsUpdateAt ? String(sh.lastGpsUpdateAt) : undefined,
      deliveredAt: sh.deliveredAt ? String(sh.deliveredAt) : undefined,
    }));

  // Harvests
  const totalHarvestQty = bizHarvests.reduce((sum, h) => sum + (Number(h.quantity) || 0), 0);

  // Recent sales / customer activity
  const recentActivity = [...bizSales]
    .sort((a, b) => (b.saleDate || '').localeCompare(a.saleDate || ''))
    .slice(0, 5)
    .map((s) => ({
      id: s.id,
      title: s.customerName || s.invoiceNumber,
      subtitle: s.invoiceNumber,
      amount: Number(s.totalAmount) || 0,
      date: (s.saleDate || '').slice(0, 10),
      currency: s.currency,
    }));

  return {
    kind,
    categoryId: personalization.categoryId,
    structureId: personalization.structureId,
    businessId,
    todaySalesTotal,
    todayTransactionsCount,
    periodSalesTotal,
    periodSalesCount: bizSales.length,
    periodExpensesTotal,
    todayExpensesTotal,
    periodIncomesTotal,
    netProfitEstimate,
    activeProductsCount: bizProducts.length,
    lowStockCount: lowStockItems.length,
    outOfStockCount,
    stockCostValue,
    stockRetailValue,
    outstandingDebtsTotal,
    activeDebtsCount,
    customersCount: bizCustomers.length,
    suppliersCount: bizSuppliers.length,
    employeesCount: Math.max(bizEmployees.length, input.membersCount || 0),
    purchasesCount: bizPurchases.length,
    purchasesTotal,
    paymentBreakdown,
    transport: {
      totalShipments: bizShipments.length,
      activeShipments,
      deliveredShipments,
      pendingShipments,
      delayedOrFailedShipments,
      assignedDriversCount: Math.max(assignedDriverKeys.size, bizDrivers.length),
      genuineLiveGpsCount,
      withoutGpsCount: Math.max(0, activeShipments - genuineLiveGpsCount),
      vehiclesCount: bizVehicles.length,
      logisticsExpensesTotal,
      recentDeliveries,
    },
    farmsCount: bizFarms.length,
    cropsCount: bizCrops.length,
    harvestsCount: bizHarvests.length,
    totalHarvestQty,
    branchesCount: bizBranches.length,
    activeBranchesCount: bizBranches.filter((b) => b.status === 'active').length,
    departmentsCount: bizDepartments.length,
    lowStockItems: lowStockItems.slice(0, 5),
    recentActivity,
  };
}
