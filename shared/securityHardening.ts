import type { CurrencyCode, Sale, Expense, Product, Customer, Shipment, Business, LoginActivityRecord } from '../src/types/domain';

export interface PasswordStrengthResult {
  valid: boolean;
  score: number;
  level: 'weak' | 'fair' | 'good' | 'strong';
  checks: {
    minLength: boolean;
    hasUpper: boolean;
    hasLower: boolean;
    hasDigit: boolean;
    hasSymbol: boolean;
    notCommon: boolean;
  };
}

const COMMON_WEAK_PASSWORDS = new Set([
  'password',
  'password1',
  'password123',
  '123456',
  '12345678',
  '123456789',
  '1234567890',
  'qwerty123',
  'qwertyuiop',
  'letmein1',
  'admin123',
  'welcome1',
  'nexora123',
  'nexoramax',
  'abc12345',
  'iloveyou',
  'changeme',
  'passw0rd!',
]);

export function validatePasswordStrength(password: string): PasswordStrengthResult {
  const value = typeof password === 'string' ? password : '';
  const lower = value.trim().toLowerCase();

  const minLength = value.length >= 8 && value.length <= 128;
  const hasUpper = /[A-Z]/.test(value);
  const hasLower = /[a-z]/.test(value);
  const hasDigit = /[0-9]/.test(value);
  const hasSymbol = /[^A-Za-z0-9\s]/.test(value);
  const notCommon =
    value.length > 0 &&
    !COMMON_WEAK_PASSWORDS.has(lower) &&
    !/^(.)\1{5,}$/.test(value);

  const checks = {
    minLength,
    hasUpper,
    hasLower,
    hasDigit,
    hasSymbol,
    notCommon,
  };

  let score = 0;
  if (minLength) score += 25;
  if (value.length >= 12) score += 15;
  if (hasUpper) score += 15;
  if (hasLower) score += 15;
  if (hasDigit) score += 15;
  if (hasSymbol) score += 15;
  if (!notCommon) score = Math.min(score, 20);
  score = Math.max(0, Math.min(100, score));

  const valid = minLength && hasUpper && hasLower && hasDigit && hasSymbol && notCommon;

  let level: PasswordStrengthResult['level'] = 'weak';
  if (valid && score >= 85) {
    level = 'strong';
  } else if (valid || score >= 65) {
    level = 'good';
  } else if (score >= 40) {
    level = 'fair';
  }

  return { valid, score, level, checks };
}

export const COUNTRY_DEFAULT_CURRENCY: Record<string, CurrencyCode> = {
  tanzania: 'TZS',
  tz: 'TZS',
  kenya: 'KES',
  ke: 'KES',
  uganda: 'UGX',
  ug: 'UGX',
  nigeria: 'NGN',
  ng: 'NGN',
  'south africa': 'ZAR',
  za: 'ZAR',
  'united states': 'USD',
  usa: 'USD',
  us: 'USD',
  rwanda: 'USD',
  drcongo: 'USD',
  'dr congo': 'USD',
  'united kingdom': 'GBP',
  uk: 'GBP',
  gb: 'GBP',
  germany: 'EUR',
  france: 'EUR',
  italy: 'EUR',
  spain: 'EUR',
  portugal: 'EUR',
  netherlands: 'EUR',
  belgium: 'EUR',
  ireland: 'EUR',
  india: 'INR',
  in: 'INR',
  china: 'CNY',
  cn: 'CNY',
  japan: 'JPY',
  jp: 'JPY',
  brazil: 'BRL',
  br: 'BRL',
  'united arab emirates': 'AED',
  uae: 'AED',
  'saudi arabia': 'SAR',
  canada: 'CAD',
  australia: 'AUD',
  switzerland: 'CHF',
  mexico: 'MXN',
};

export function suggestCurrencyForCountry(country: string): CurrencyCode {
  const normalized = (country || '').trim().toLowerCase();
  if (!normalized) return 'USD';
  if (COUNTRY_DEFAULT_CURRENCY[normalized]) {
    return COUNTRY_DEFAULT_CURRENCY[normalized];
  }
  for (const [key, currency] of Object.entries(COUNTRY_DEFAULT_CURRENCY)) {
    if (key.length > 2 && normalized.includes(key)) {
      return currency;
    }
  }
  return 'USD';
}

export interface OnboardingChecklistStep {
  id: 'account' | 'business' | 'currency' | 'first_product' | 'first_sale' | 'explore_analytics';
  completed: boolean;
  route: string;
}

export interface OnboardingChecklistResult {
  steps: OnboardingChecklistStep[];
  completedCount: number;
  totalCount: number;
  percentage: number;
  allDone: boolean;
}

export function computeOnboardingChecklist(input: {
  uid?: string | null;
  emailVerified?: boolean;
  businessId?: string | null;
  businessName?: string | null;
  currency?: string | null;
  productsCount: number;
  salesCount: number;
  exploredAnalytics?: boolean;
}): OnboardingChecklistResult {
  const steps: OnboardingChecklistStep[] = [
    {
      id: 'account',
      completed: Boolean(input.uid && input.emailVerified),
      route: '/settings',
    },
    {
      id: 'business',
      completed: Boolean(input.businessId && input.businessName),
      route: '/settings',
    },
    {
      id: 'currency',
      completed: Boolean(input.currency),
      route: '/settings',
    },
    {
      id: 'first_product',
      completed: input.productsCount > 0,
      route: '/inventory',
    },
    {
      id: 'first_sale',
      completed: input.salesCount > 0,
      route: '/sales',
    },
    {
      id: 'explore_analytics',
      completed: Boolean(input.exploredAnalytics),
      route: '/analytics',
    },
  ];

  const completedCount = steps.filter((s) => s.completed).length;
  const totalCount = steps.length;
  const percentage = Math.round((completedCount / totalCount) * 100);

  return {
    steps,
    completedCount,
    totalCount,
    percentage,
    allDone: completedCount === totalCount,
  };
}

export interface SanitizedPublicShipmentPayload {
  trackingCode: string;
  shipmentId: string;
  status: string;
  origin: string;
  destination: string;
  latestLocation: string;
  estimatedDeliveryDate?: string;
  carrierName?: string;
  externalTrackingNumber?: string;
  originLat?: number;
  originLng?: number;
  destinationLat?: number;
  destinationLng?: number;
  currentLat?: number;
  currentLng?: number;
  liveGpsActive?: boolean;
  lastGpsUpdateAt?: string;
  deliveredAt?: string;
  events: Array<{
    id: string;
    status: string;
    location: string;
    description: string;
    timestampIso: string;
  }>;
  updatedAtIso: string;
}

export function sanitizePublicShipmentData(
  raw: Record<string, unknown>,
): SanitizedPublicShipmentPayload {
  const rawEvents = Array.isArray(raw.events) ? raw.events : [];
  const safeEvents = rawEvents.slice(0, 25).map((item, idx) => {
    const ev = (item || {}) as Record<string, unknown>;
    return {
      id: String(ev.id || `evt_${idx}`).slice(0, 128),
      status: String(ev.status || 'in_transit').slice(0, 64),
      location: String(ev.location || '').slice(0, 140),
      description: String(ev.description || '').slice(0, 400),
      timestampIso: String(ev.timestampIso || new Date().toISOString()).slice(0, 40),
    };
  });

  const payload: SanitizedPublicShipmentPayload = {
    trackingCode: String(raw.trackingCode || '').slice(0, 64),
    shipmentId: String(raw.shipmentId || '').slice(0, 128),
    status: String(raw.status || 'shipment_created').slice(0, 64),
    origin: String(raw.origin || '').slice(0, 120),
    destination: String(raw.destination || '').slice(0, 120),
    latestLocation: String(raw.latestLocation || '').slice(0, 140),
    events: safeEvents,
    updatedAtIso: String(raw.updatedAtIso || new Date().toISOString()).slice(0, 40),
  };

  if (typeof raw.estimatedDeliveryDate === 'string' && raw.estimatedDeliveryDate) {
    payload.estimatedDeliveryDate = raw.estimatedDeliveryDate.slice(0, 32);
  }
  if (typeof raw.carrierName === 'string' && raw.carrierName) {
    payload.carrierName = raw.carrierName.slice(0, 120);
  }
  if (typeof raw.externalTrackingNumber === 'string' && raw.externalTrackingNumber) {
    payload.externalTrackingNumber = raw.externalTrackingNumber.slice(0, 80);
  }
  if (typeof raw.originLat === 'number' && Number.isFinite(raw.originLat)) {
    payload.originLat = raw.originLat;
  }
  if (typeof raw.originLng === 'number' && Number.isFinite(raw.originLng)) {
    payload.originLng = raw.originLng;
  }
  if (typeof raw.destinationLat === 'number' && Number.isFinite(raw.destinationLat)) {
    payload.destinationLat = raw.destinationLat;
  }
  if (typeof raw.destinationLng === 'number' && Number.isFinite(raw.destinationLng)) {
    payload.destinationLng = raw.destinationLng;
  }
  if (typeof raw.currentLat === 'number' && Number.isFinite(raw.currentLat)) {
    payload.currentLat = raw.currentLat;
  }
  if (typeof raw.currentLng === 'number' && Number.isFinite(raw.currentLng)) {
    payload.currentLng = raw.currentLng;
  }
  if (typeof raw.liveGpsActive === 'boolean') {
    payload.liveGpsActive = raw.liveGpsActive;
  }
  if (typeof raw.lastGpsUpdateAt === 'string' && raw.lastGpsUpdateAt) {
    payload.lastGpsUpdateAt = raw.lastGpsUpdateAt.slice(0, 40);
  }
  if (typeof raw.deliveredAt === 'string' && raw.deliveredAt) {
    payload.deliveredAt = raw.deliveredAt.slice(0, 40);
  }

  return payload;
}

export function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  const formulaSafe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  const escaped = formulaSafe.replace(/"/g, '""');
  return `"${escaped}"`;
}

export interface PrivacyExportInput {
  exportedAtIso?: string;
  user: {
    uid: string;
    displayName: string;
    email: string;
    role: string;
    language: string;
  };
  businesses: Business[];
  activeBusinessId: string | null;
  products: Product[];
  sales: Sale[];
  expenses: Expense[];
  customers: Customer[];
  shipments: Shipment[];
  loginActivity: LoginActivityRecord[];
}

export function buildPrivacyExportBundle(input: PrivacyExportInput): {
  jsonString: string;
  csvString: string;
} {
  const exportedAt = input.exportedAtIso || new Date().toISOString();
  const payload = {
    schemaVersion: '1.0',
    exportedAt,
    account: input.user,
    activeBusinessId: input.activeBusinessId,
    workspaces: input.businesses,
    counts: {
      businesses: input.businesses.length,
      products: input.products.length,
      sales: input.sales.length,
      expenses: input.expenses.length,
      customers: input.customers.length,
      shipments: input.shipments.length,
      loginActivity: input.loginActivity.length,
    },
    data: {
      products: input.products,
      sales: input.sales,
      expenses: input.expenses,
      customers: input.customers,
      shipments: input.shipments,
      loginActivity: input.loginActivity,
    },
  };

  const rows: string[] = [
    ['Section', 'ID', 'Date', 'Label', 'Status', 'Amount_Or_Qty', 'Currency_Or_Unit', 'Details']
      .map(escapeCsvCell)
      .join(','),
  ];

  for (const b of input.businesses) {
    rows.push(
      ['Business', b.id, exportedAt.slice(0, 10), b.name, b.subscriptionStatus, b.taxRate, b.currency, `${b.industry} (${b.country})`]
        .map(escapeCsvCell)
        .join(','),
    );
  }
  for (const p of input.products) {
    rows.push(
      ['Product', p.id, p.sku, p.name, p.status, p.quantity, p.unit, `${p.category} | Price ${p.sellingPrice}`]
        .map(escapeCsvCell)
        .join(','),
    );
  }
  for (const s of input.sales) {
    rows.push(
      ['Sale', s.id, s.saleDate, `${s.invoiceNumber} - ${s.customerName}`, s.paymentStatus, s.totalAmount, s.currency || '', `Paid ${s.amountPaid} | Due ${s.balanceDue}`]
        .map(escapeCsvCell)
        .join(','),
    );
  }
  for (const e of input.expenses) {
    rows.push(
      ['Expense', e.id, e.expenseDate, e.title, e.category, e.amount, e.currency || '', e.vendor || '']
        .map(escapeCsvCell)
        .join(','),
    );
  }
  for (const c of input.customers) {
    rows.push(
      ['Customer', c.id, '', c.name, 'active', c.outstandingBalance, '', c.phone || c.email || c.location || '']
        .map(escapeCsvCell)
        .join(','),
    );
  }
  for (const sh of input.shipments) {
    rows.push(
      ['Shipment', sh.id, sh.estimatedDeliveryDate || '', sh.trackingCode, sh.status, sh.deliveryFee, '', `${sh.origin} -> ${sh.destination}`]
        .map(escapeCsvCell)
        .join(','),
    );
  }
  for (const l of input.loginActivity) {
    rows.push(
      ['LoginActivity', l.id, l.timestampIso, l.deviceLabel, l.eventType, '', l.language, l.timezone]
        .map(escapeCsvCell)
        .join(','),
    );
  }

  return {
    jsonString: JSON.stringify(payload, null, 2),
    csvString: rows.join('\n'),
  };
}
