export const ID_REGEX = /^[a-zA-Z0-9_-]+$/;

export const FIELD_LIMITS = {
  DISPLAY_NAME_MAX: 100,
  BUSINESS_NAME_MAX: 120,
  INDUSTRY_MAX: 80,
  COUNTRY_MAX: 80,
  TIMEZONE_MAX: 64,
  SKU_MAX: 64,
  PRODUCT_NAME_MAX: 140,
  CATEGORY_MAX: 80,
  UNIT_MAX: 32,
  SUPPLIER_NAME_MAX: 120,
  CUSTOMER_NAME_MAX: 120,
  PHONE_MAX: 40,
  INVOICE_NO_MAX: 64,
  EXPENSE_TITLE_MAX: 140,
  VENDOR_MAX: 120,
  REFERENCE_MAX: 80,
  NOTES_MAX: 500,
  AI_PROMPT_MAX: 500,
  AI_SUMMARY_MAX: 12000,
} as const;

export type UserRole =
  | 'business_owner'
  | 'employee'
  | 'farmer'
  | 'buyer'
  | 'supplier'
  | 'driver'
  | 'logistics_manager';

export const USER_ROLES: UserRole[] = [
  'business_owner',
  'employee',
  'farmer',
  'buyer',
  'supplier',
  'driver',
  'logistics_manager',
];

export type SupportedLanguage =
  | 'en'
  | 'sw'
  | 'fr'
  | 'ar'
  | 'es'
  | 'pt'
  | 'de'
  | 'zh'
  | 'ja'
  | 'hi'
  | 'it'
  | 'ru'
  | 'tr'
  | 'id'
  | 'ko';

export interface LanguageOption {
  code: SupportedLanguage;
  nativeName: string;
  englishName: string;
  dir: 'ltr' | 'rtl';
  intlLocale: string;
}

export const RTL_LANGUAGE_CODES: ReadonlySet<SupportedLanguage> = new Set<SupportedLanguage>(['ar']);

export const LANGUAGE_OPTIONS: LanguageOption[] = [
  { code: 'sw', nativeName: 'Kiswahili', englishName: 'Swahili', dir: 'ltr', intlLocale: 'sw-TZ' },
  { code: 'en', nativeName: 'English', englishName: 'English', dir: 'ltr', intlLocale: 'en-US' },
  { code: 'fr', nativeName: 'Français', englishName: 'French', dir: 'ltr', intlLocale: 'fr-FR' },
  { code: 'ar', nativeName: 'العربية', englishName: 'Arabic', dir: 'rtl', intlLocale: 'ar-SA' },
  { code: 'es', nativeName: 'Español', englishName: 'Spanish', dir: 'ltr', intlLocale: 'es-ES' },
  { code: 'pt', nativeName: 'Português', englishName: 'Portuguese', dir: 'ltr', intlLocale: 'pt-BR' },
  { code: 'de', nativeName: 'Deutsch', englishName: 'German', dir: 'ltr', intlLocale: 'de-DE' },
  { code: 'zh', nativeName: '中文', englishName: 'Chinese', dir: 'ltr', intlLocale: 'zh-CN' },
  { code: 'ja', nativeName: '日本語', englishName: 'Japanese', dir: 'ltr', intlLocale: 'ja-JP' },
  { code: 'hi', nativeName: 'हिन्दी', englishName: 'Hindi', dir: 'ltr', intlLocale: 'hi-IN' },
  { code: 'it', nativeName: 'Italiano', englishName: 'Italian', dir: 'ltr', intlLocale: 'it-IT' },
  { code: 'ru', nativeName: 'Русский', englishName: 'Russian', dir: 'ltr', intlLocale: 'ru-RU' },
  { code: 'tr', nativeName: 'Türkçe', englishName: 'Turkish', dir: 'ltr', intlLocale: 'tr-TR' },
  { code: 'id', nativeName: 'Bahasa Indonesia', englishName: 'Indonesian', dir: 'ltr', intlLocale: 'id-ID' },
  { code: 'ko', nativeName: '한국어', englishName: 'Korean', dir: 'ltr', intlLocale: 'ko-KR' },
];

export const SUPPORTED_LANGUAGES: readonly SupportedLanguage[] = LANGUAGE_OPTIONS.map((o) => o.code);

const SUPPORTED_LANGUAGE_SET = new Set<string>(SUPPORTED_LANGUAGES);

const LANGUAGE_ALIASES: Record<string, SupportedLanguage> = {
  in: 'id',
  ind: 'id',
  jpn: 'ja',
  zho: 'zh',
  chi: 'zh',
  ara: 'ar',
  swa: 'sw',
  eng: 'en',
  fra: 'fr',
  fre: 'fr',
  spa: 'es',
  por: 'pt',
  deu: 'de',
  ger: 'de',
  hin: 'hi',
  ita: 'it',
  rus: 'ru',
  tur: 'tr',
  kor: 'ko',
};

export function tryParseSupportedLanguage(raw: unknown): SupportedLanguage | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  const base = trimmed.split(/[-_]/)[0] || '';
  if (SUPPORTED_LANGUAGE_SET.has(base)) {
    return base as SupportedLanguage;
  }
  return LANGUAGE_ALIASES[base] ?? null;
}

export function normalizeSupportedLanguage(
  raw: unknown,
  fallback: SupportedLanguage = 'en',
): SupportedLanguage {
  return tryParseSupportedLanguage(raw) ?? fallback;
}

export function getLanguageDirection(lang: unknown): 'ltr' | 'rtl' {
  const code = tryParseSupportedLanguage(lang);
  return code && RTL_LANGUAGE_CODES.has(code) ? 'rtl' : 'ltr';
}

export function getDefaultLocaleForLanguage(lang: unknown): string {
  const code = tryParseSupportedLanguage(lang);
  const found = code ? LANGUAGE_OPTIONS.find((o) => o.code === code) : undefined;
  return found?.intlLocale || 'en-US';
}

export function detectDeviceLanguage(fallback: SupportedLanguage = 'sw'): SupportedLanguage {
  if (typeof navigator === 'undefined') return fallback;
  const candidates: string[] = [];
  if (Array.isArray(navigator.languages)) {
    candidates.push(...navigator.languages);
  }
  if (navigator.language) {
    candidates.push(navigator.language);
  }
  for (const tag of candidates) {
    const matched = tryParseSupportedLanguage(tag);
    if (matched) return matched;
  }
  return fallback;
}

export type SupportedCurrency =
  | 'TZS'
  | 'KES'
  | 'UGX'
  | 'RWF'
  | 'BIF'
  | 'CDF'
  | 'SSP'
  | 'SOS'
  | 'ZAR'
  | 'NGN'
  | 'GHS'
  | 'EGP'
  | 'USD'
  | 'EUR'
  | 'GBP'
  | 'CAD'
  | 'AUD'
  | 'CHF'
  | 'JPY'
  | 'CNY'
  | 'AED'
  | 'SAR'
  | 'INR'
  | 'BRL'
  | 'MXN';

export type CurrencyCode = SupportedCurrency;

export const SUPPORTED_CURRENCIES: SupportedCurrency[] = [
  'TZS',
  'KES',
  'UGX',
  'RWF',
  'BIF',
  'CDF',
  'SSP',
  'SOS',
  'ZAR',
  'NGN',
  'GHS',
  'EGP',
  'USD',
  'EUR',
  'GBP',
  'CAD',
  'AUD',
  'CHF',
  'JPY',
  'CNY',
  'AED',
  'SAR',
  'INR',
  'BRL',
  'MXN',
];

export const CURRENCY_OPTIONS: Array<{ code: SupportedCurrency; label: string; region: 'africa' | 'international'; symbol: string; countryHint: string }> = [
  { code: 'TZS', label: 'TZS – Tanzanian Shilling', region: 'africa', symbol: 'TSh', countryHint: 'Tanzania' },
  { code: 'KES', label: 'KES – Kenyan Shilling', region: 'africa', symbol: 'KSh', countryHint: 'Kenya' },
  { code: 'UGX', label: 'UGX – Ugandan Shilling', region: 'africa', symbol: 'USh', countryHint: 'Uganda' },
  { code: 'RWF', label: 'RWF – Rwandan Franc', region: 'africa', symbol: 'FRw', countryHint: 'Rwanda' },
  { code: 'BIF', label: 'BIF – Burundian Franc', region: 'africa', symbol: 'FBu', countryHint: 'Burundi' },
  { code: 'CDF', label: 'CDF – Congolese Franc', region: 'africa', symbol: 'FC', countryHint: 'DR Congo' },
  { code: 'SSP', label: 'SSP – South Sudanese Pound', region: 'africa', symbol: 'SSP', countryHint: 'South Sudan' },
  { code: 'SOS', label: 'SOS – Somali Shilling', region: 'africa', symbol: 'Sh.So.', countryHint: 'Somalia' },
  { code: 'ZAR', label: 'ZAR – South African Rand', region: 'africa', symbol: 'R', countryHint: 'South Africa' },
  { code: 'NGN', label: 'NGN – Nigerian Naira', region: 'africa', symbol: '₦', countryHint: 'Nigeria' },
  { code: 'GHS', label: 'GHS – Ghanaian Cedi', region: 'africa', symbol: '₵', countryHint: 'Ghana' },
  { code: 'EGP', label: 'EGP – Egyptian Pound', region: 'africa', symbol: 'E£', countryHint: 'Egypt' },
  { code: 'USD', label: 'USD – US Dollar', region: 'international', symbol: '$', countryHint: 'United States' },
  { code: 'EUR', label: 'EUR – Euro', region: 'international', symbol: '€', countryHint: 'Eurozone' },
  { code: 'GBP', label: 'GBP – British Pound', region: 'international', symbol: '£', countryHint: 'United Kingdom' },
  { code: 'CAD', label: 'CAD – Canadian Dollar', region: 'international', symbol: 'CA$', countryHint: 'Canada' },
  { code: 'AUD', label: 'AUD – Australian Dollar', region: 'international', symbol: 'A$', countryHint: 'Australia' },
  { code: 'CHF', label: 'CHF – Swiss Franc', region: 'international', symbol: 'CHF', countryHint: 'Switzerland' },
  { code: 'JPY', label: 'JPY – Japanese Yen', region: 'international', symbol: '¥', countryHint: 'Japan' },
  { code: 'CNY', label: 'CNY – Chinese Yuan', region: 'international', symbol: 'CN¥', countryHint: 'China' },
  { code: 'AED', label: 'AED – UAE Dirham', region: 'international', symbol: 'AED', countryHint: 'UAE' },
  { code: 'SAR', label: 'SAR – Saudi Riyal', region: 'international', symbol: 'SAR', countryHint: 'Saudi Arabia' },
  { code: 'INR', label: 'INR – Indian Rupee', region: 'international', symbol: '₹', countryHint: 'India' },
  { code: 'BRL', label: 'BRL – Brazilian Real', region: 'international', symbol: 'R$', countryHint: 'Brazil' },
  { code: 'MXN', label: 'MXN – Mexican Peso', region: 'international', symbol: 'MX$', countryHint: 'Mexico' },
];

export type DateFormatOption = 'YYYY-MM-DD' | 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'DD MMM YYYY';
export const DATE_FORMATS: DateFormatOption[] = [
  'YYYY-MM-DD',
  'DD/MM/YYYY',
  'MM/DD/YYYY',
  'DD MMM YYYY',
];

export type NumberFormatLocale = 'en-US' | 'de-DE' | 'fr-FR' | 'en-IN' | 'ar-EG';
export const NUMBER_FORMATS: Array<{ value: NumberFormatLocale; label: string }> = [
  { value: 'en-US', label: '1,234.56 (US / UK / East Africa)' },
  { value: 'de-DE', label: '1.234,56 (Europe / LatAm)' },
  { value: 'fr-FR', label: '1 234,56 (France / West Africa)' },
  { value: 'en-IN', label: '1,23,456.78 (India)' },
  { value: 'ar-EG', label: '1,234.56 (Arabic)' },
];

export const GLOBAL_COUNTRIES: string[] = [
  'Kenya',
  'Tanzania',
  'Uganda',
  'Rwanda',
  'Nigeria',
  'South Africa',
  'Ghana',
  'Egypt',
  'Morocco',
  'United Arab Emirates',
  'Saudi Arabia',
  'United States',
  'United Kingdom',
  'Canada',
  'France',
  'Germany',
  'Spain',
  'Italy',
  'Portugal',
  'Switzerland',
  'Brazil',
  'Mexico',
  'India',
  'China',
  'Japan',
  'Australia',
];

export const GLOBAL_TIMEZONES: string[] = [
  'Africa/Nairobi',
  'Africa/Dar_es_Salaam',
  'Africa/Kampala',
  'Africa/Lagos',
  'Africa/Johannesburg',
  'Africa/Cairo',
  'Asia/Dubai',
  'Asia/Riyadh',
  'Asia/Kolkata',
  'Asia/Shanghai',
  'Asia/Tokyo',
  'Europe/London',
  'Europe/Paris',
  'Europe/Berlin',
  'Europe/Madrid',
  'Europe/Rome',
  'Europe/Lisbon',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'America/Sao_Paulo',
  'America/Mexico_City',
  'Australia/Sydney',
  'UTC',
];

export type SubscriptionPlan = 'free' | 'starter' | 'professional' | 'enterprise';

export type PaymentMethod = 'cash' | 'mobile_money' | 'bank_transfer' | 'card' | 'credit';

export type IncomePaymentMethod = 'cash' | 'mobile_money' | 'bank_transfer' | 'card';

export type ExpensePaymentMethod =
  | 'cash'
  | 'bank_transfer'
  | 'mpesa'
  | 'tigo_pesa'
  | 'mobile_money'
  | 'card'
  | 'other';

export const EXPENSE_PAYMENT_METHOD_OPTIONS: ExpensePaymentMethod[] = [
  'cash',
  'bank_transfer',
  'mpesa',
  'tigo_pesa',
  'mobile_money',
  'card',
  'other',
];

export type ExpensePaymentStatus = 'paid' | 'pending' | 'unpaid';

export type ExpenseObligationType = 'rent' | 'loan' | 'supplier' | 'tax' | 'utility' | 'other';

export type ExpenseInputSource = 'manual' | 'receipt_scan' | 'voice';

export type ExpenseCategory =
  | 'rent'
  | 'salaries'
  | 'payroll'
  | 'electricity'
  | 'water'
  | 'internet'
  | 'transport'
  | 'fuel'
  | 'advertising'
  | 'marketing'
  | 'supplies'
  | 'repairs'
  | 'taxes'
  | 'taxes_fees'
  | 'tax_payment'
  | 'licenses'
  | 'packaging'
  | 'utilities'
  | 'equipment'
  | 'inventory_purchase'
  | 'other';

export const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'rent',
  'salaries',
  'electricity',
  'water',
  'internet',
  'transport',
  'fuel',
  'advertising',
  'supplies',
  'repairs',
  'taxes',
  'licenses',
  'packaging',
  'inventory_purchase',
  'equipment',
  'other',
];

export const ALL_EXPENSE_FILTER_CATEGORIES: ExpenseCategory[] = [
  'rent',
  'salaries',
  'payroll',
  'electricity',
  'water',
  'internet',
  'transport',
  'fuel',
  'advertising',
  'marketing',
  'supplies',
  'repairs',
  'taxes',
  'taxes_fees',
  'tax_payment',
  'licenses',
  'packaging',
  'utilities',
  'equipment',
  'inventory_purchase',
  'other',
];

export type IncomeSource =
  | 'service_fee'
  | 'commission'
  | 'grant_subsidy'
  | 'investment'
  | 'rental'
  | 'other';

export const INCOME_SOURCES: IncomeSource[] = [
  'service_fee',
  'commission',
  'grant_subsidy',
  'investment',
  'rental',
  'other',
];

export type AiReportType =
  | 'daily_brief'
  | 'financial_analysis'
  | 'sales_predictions'
  | 'stock_predictions'
  | 'expense_audit'
  | 'custom_query';

export type UserAccountStatus = 'active' | 'suspended';

export interface UserPublic {
  uid: string;
  displayName: string;
  role: UserRole;
  language: SupportedLanguage;
  photoUrl?: string;
  tagline?: string;
  businessName?: string;
  activeBusinessId?: string;
  accountStatus?: UserAccountStatus;
  idleTimeoutMinutes?: number;
  mfaEnrolled?: boolean;
  lastLoginAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

// ---------------------------------------------------------------------------
// AUTOMATIC WEEKLY BUSINESS CYCLE (Africa/Dar_es_Salaam · Mon 00:00 – Sun 23:59)
// ---------------------------------------------------------------------------

export type WeeklyReportGenerationSource =
  | 'auto_catchup'
  | 'manual'
  | 'scheduled_cron'
  | 'scheduled_cloud_function'
  | 'offline_reconcile';

export interface WeeklyProductSoldSummary {
  productId: string;
  productName: string;
  sku?: string;
  unit?: string;
  unitsSold: number;
  revenue: number;
  cogs: number;
  remainingStock: number;
}

export interface WeeklyInventoryMovements {
  unitsSoldInWeek: number;
  unitsPurchasedInWeek: number;
  stockAdjustmentsAdded: number;
  stockAdjustmentsRemoved: number;
  movementsCount: number;
  closingStockUnits: number;
  stockCostValue: number;
  stockRetailValue: number;
  lowStockCount: number;
  outOfStockCount: number;
}

export interface WeeklyBusinessStats {
  averageOrderValue: number;
  collectionRatePct: number;
  topSellingProduct: string | null;
  topSellingUnits: number;
  bestDayDate: string | null;
  bestDaySales: number;
  activeSaleDays: number;
}

export interface WeeklyPreviousComparisonSummary {
  previousWeekStartDate: string;
  previousWeekEndDate: string;
  salesDelta: number;
  salesChangePct: number;
  expensesDelta: number;
  expensesChangePct: number;
  netProfitDelta: number;
  netProfitChangePct: number;
  salesCountDelta: number;
  paymentsReceivedDelta: number;
}

export interface WeeklyAiInsights {
  headline: string;
  executiveSummary: string;
  salesTrendDirection: 'rose' | 'fell' | 'stable';
  salesComparisonNote: string;
  topProductsSummary: string;
  expenseTrendNote: string;
  debtObservation: string;
  recommendations: string[];
  model: string;
  language: 'en' | 'sw' | 'fr';
  generatedAt: string;
}

export interface WeeklyBusinessReport {
  id: string;
  businessId: string;
  ownerId: string;
  businessName: string;
  timezone: string;
  currency: SupportedCurrency;
  weekStartDate: string; // Monday YYYY-MM-DD
  weekEndDate: string; // Sunday YYYY-MM-DD
  weekStartIso: string;
  weekEndIso: string;
  status: 'open' | 'closed';
  generationSource: WeeklyReportGenerationSource;
  totalSales: number;
  salesCount: number;
  otherIncome: number;
  cogs: number;
  totalExpenses: number;
  expensesCount: number;
  expenseByCategory: Record<string, number>;
  grossProfit: number;
  netProfit: number;
  profitMarginPct: number;
  productsSold: WeeklyProductSoldSummary[];
  outstandingCustomerDebts: number;
  unpaidCustomerDebtsCount: number;
  supplierDebts: number;
  unpaidSupplierDebtsCount: number;
  paymentsReceived: number;
  paymentsReceivedCount: number;
  supplierPaymentsMade: number;
  inventoryMovements: WeeklyInventoryMovements;
  businessStats: WeeklyBusinessStats;
  previousWeekComparison?: WeeklyPreviousComparisonSummary;
  aiInsights?: WeeklyAiInsights;
  txFingerprint: string;
  syncRevision: number;
  closedAtIso?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WeeklyComparisonResult {
  primaryWeekStart: string;
  primaryWeekEnd: string;
  baselineWeekStart: string;
  baselineWeekEnd: string;
  salesDelta: number;
  salesChangePct: number;
  expensesDelta: number;
  expensesChangePct: number;
  netProfitDelta: number;
  netProfitChangePct: number;
  salesCountDelta: number;
  salesCountChangePct: number;
  paymentsReceivedDelta: number;
  paymentsReceivedChangePct: number;
  customerDebtsDelta: number;
  supplierDebtsDelta: number;
  unitsSoldDelta: number;
}


export interface UserPrivate {
  uid: string;
  email: string;
  phone?: string;
  updatedAt?: unknown;
}

export interface BusinessNotifications {
  lowStock: boolean;
  debts: boolean;
  orders: boolean;
  dailyDigest: boolean;
}

export const DEFAULT_BUSINESS_NOTIFICATIONS: BusinessNotifications = {
  lowStock: true,
  debts: true,
  orders: true,
  dailyDigest: false,
};

export type BusinessStatus = 'active' | 'inactive' | 'archived';

export type BusinessEntityType = 'individual' | 'company';

export type CompanyVerificationStatus =
  | 'unverified'
  | 'pending_review'
  | 'verified'
  | 'rejected';

export type BusinessMemberRole =
  | 'owner'
  | 'company_admin'
  | 'general_manager'
  | 'branch_manager'
  | 'sales_manager'
  | 'inventory_manager'
  | 'logistics_manager'
  | 'employee'
  | 'manager'
  | 'cashier'
  | 'inventory_clerk'
  | 'accountant'
  | 'viewer';

export type BusinessModulePermission =
  | 'sales'
  | 'inventory'
  | 'finance'
  | 'customers'
  | 'reports'
  | 'logistics'
  | 'ai'
  | 'settings';

export type BusinessMemberPermissions = Record<BusinessModulePermission, boolean>;

export interface BusinessMember {
  id: string; // `${businessId}_${memberUid}`
  businessId: string;
  businessName: string;
  companyId?: string;
  ownerId: string;
  memberUid: string;
  memberName: string;
  memberEmail: string;
  role: BusinessMemberRole;
  permissions: BusinessMemberPermissions;
  branchId?: string;
  branchName?: string;
  departmentId?: string;
  departmentName?: string;
  status: 'active' | 'suspended';
  invitedBy: string;
  inviteId?: string;
  joinedAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BusinessInvite {
  id: string;
  businessId: string;
  businessName: string;
  companyId?: string;
  ownerId: string;
  memberEmail: string;
  memberName?: string;
  role: Exclude<BusinessMemberRole, 'owner'>;
  permissions: BusinessMemberPermissions;
  branchId?: string;
  branchName?: string;
  departmentId?: string;
  departmentName?: string;
  status: 'pending' | 'accepted' | 'revoked';
  invitedBy: string;
  invitedByName: string;
  acceptedUid?: string;
  acceptedAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BusinessPortfolioRow {
  business: Business;
  role: BusinessMemberRole;
  revenue: number;
  otherIncome: number;
  expenses: number;
  cogs: number;
  netProfit: number;
  inventoryValue: number;
  productCount: number;
  salesCount: number;
  receivables: number;
}

export interface BusinessPortfolioCurrencyGroup {
  currency: SupportedCurrency;
  businessCount: number;
  totalRevenue: number;
  totalOtherIncome: number;
  totalExpenses: number;
  totalNetProfit: number;
  totalInventoryValue: number;
  totalReceivables: number;
  totalSalesCount: number;
}

export interface BusinessPortfolioSummary {
  rows: BusinessPortfolioRow[];
  currencyGroups: BusinessPortfolioCurrencyGroup[];
  totalBusinesses: number;
  activeBusinesses: number;
  generatedAtIso: string;
}

export interface Business {
  id: string;
  name: string;
  industry: string;
  country: string;
  currency: SupportedCurrency;
  language?: SupportedLanguage;
  timezone?: string;
  dateFormat?: DateFormatOption;
  numberFormat?: NumberFormatLocale;
  taxRate: number;
  lowStockThreshold: number;
  monthlyExpenseBudget?: number;
  phone?: string;
  location?: string;
  logoUrl?: string;
  status?: BusinessStatus;
  registeredAt?: string;
  notifications?: BusinessNotifications;
  // Optional Business/Company Management & Onboarding fields (missing defaults safely to 'individual')
  businessEntityType?: BusinessEntityType;
  businessCategory?: string;
  customBusinessType?: string;
  businessStructure?: 'individual' | 'registered_company' | 'enterprise_multi_branch';
  companyId?: string;
  legalName?: string;
  tradingName?: string;
  companyDescription?: string;
  region?: string;
  address?: string;
  officialEmail?: string;
  officialPhone?: string;
  website?: string;
  registrationNumber?: string;
  taxId?: string;
  companyVerificationStatus?: CompanyVerificationStatus;
  verificationSubmittedAtIso?: string;
  verificationEvidenceUrl?: string;
  verificationNotes?: string;
  ownerId: string;
  subscriptionPlan: SubscriptionPlan;
  subscriptionStatus: 'active' | 'trialing' | 'past_due';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Product {
  id: string;
  businessId: string;
  ownerId: string;
  createdBy: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  costPrice: number;
  sellingPrice: number;
  quantity: number;
  minStockLevel: number;
  supplierName?: string;
  imageUrl?: string;
  dateAdded?: string;
  expiryDate?: string;
  manufacturingDate?: string;
  bestBeforeDate?: string;
  batchNumber?: string;
  barcode?: string;
  expiryReviewed?: boolean;
  companyId?: string;
  branchId?: string;
  departmentId?: string;
  status: 'active' | 'archived';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SaleLineItem {
  productId: string;
  sku: string;
  productName: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  costPrice: number;
  lineTotal: number;
}

export interface Sale {
  id: string;
  businessId: string;
  ownerId: string;
  createdBy: string;
  invoiceNumber: string;
  customerName: string;
  customerPhone?: string;
  items: SaleLineItem[];
  subtotal: number;
  taxAmount: number;
  discountAmount: number;
  totalAmount: number;
  totalCost: number;
  amountPaid: number;
  balanceDue: number;
  paymentMethod: PaymentMethod;
  paymentStatus: 'paid' | 'partial' | 'unpaid';
  currency?: SupportedCurrency;
  saleDate: string;
  dueDate?: string;
  linkedDebtId?: string;
  notes?: string;
  receiptNumber?: string;
  receiptWhatsAppStatus?: WhatsAppMessageStatus;
  companyId?: string;
  branchId?: string;
  departmentId?: string;
  receiptWhatsAppSentAtIso?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Purchase {
  id: string;
  businessId: string;
  ownerId: string;
  createdBy: string;
  orderNumber: string;
  supplierName: string;
  productId: string;
  productName: string;
  quantity: number;
  unitCost: number;
  totalCost: number;
  paymentStatus: 'paid' | 'unpaid';
  status: 'ordered' | 'received';
  currency?: SupportedCurrency;
  purchaseDate: string;
  dueDate?: string;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Income {
  id: string;
  businessId: string;
  ownerId: string;
  createdBy: string;
  title: string;
  source: IncomeSource;
  amount: number;
  payer?: string;
  paymentMethod: IncomePaymentMethod;
  currency?: SupportedCurrency;
  incomeDate: string;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ExpenseCustomCategory {
  id: string;
  businessId: string;
  ownerId: string;
  createdBy: string;
  name: string;
  createdAt?: unknown;
}

export interface Expense {
  id: string;
  businessId: string;
  ownerId: string;
  createdBy: string;
  title: string;
  category: ExpenseCategory;
  customCategoryLabel?: string;
  amount: number;
  vendor?: string;
  paymentMethod: ExpensePaymentMethod;
  reference?: string;
  currency?: SupportedCurrency;
  expenseDate: string;
  expenseTime?: string;
  dueDate?: string;
  paymentStatus?: ExpensePaymentStatus;
  obligationType?: ExpenseObligationType;
  notes?: string;
  receiptUrl?: string;
  receiptPublicId?: string;
  companyId?: string;
  branchId?: string;
  departmentId?: string;
  inputSource?: ExpenseInputSource;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Customer {
  id: string;
  businessId: string;
  ownerId: string;
  createdBy: string;
  name: string;
  phone?: string;
  email?: string;
  location?: string;
  creditLimit: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Supplier {
  id: string;
  businessId: string;
  ownerId: string;
  createdBy: string;
  name: string;
  category: string;
  phone?: string;
  email?: string;
  country?: string;
  verified: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Employee {
  id: string;
  businessId: string;
  ownerId: string;
  createdBy: string;
  fullName: string;
  jobTitle: string;
  department: string;
  phone?: string;
  monthlySalary: number;
  status: 'active' | 'inactive';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Farm {
  id: string;
  businessId: string;
  ownerId: string;
  createdBy: string;
  name: string;
  location: string;
  size: number;
  sizeUnit: 'acres' | 'hectares';
  managerName?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Crop {
  id: string;
  businessId: string;
  ownerId: string;
  createdBy: string;
  farmId: string;
  farmName: string;
  cropName: string;
  variety?: string;
  areaPlanted: number;
  plantedDate: string;
  expectedHarvestDate: string;
  status: 'growing' | 'ready' | 'harvested';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Harvest {
  id: string;
  businessId: string;
  ownerId: string;
  createdBy: string;
  farmName: string;
  cropName: string;
  quantity: number;
  unit: string;
  qualityGrade: 'Grade A' | 'Grade B' | 'Grade C';
  estimatedValue: number;
  currency?: SupportedCurrency;
  harvestDate: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type VehicleOperationalStatus = 'moving' | 'stopped' | 'offline' | 'arrived' | 'gps_signal_lost';

export type GpsSignalHealthState = 'live' | 'gps_signal_lost' | 'offline';

export type LogisticsRole = 'logistics_admin' | 'dispatcher' | 'driver';

export type FleetRbacRole =
  | 'owner'
  | 'administrator'
  | 'fleet_manager'
  | 'dispatcher'
  | 'driver'
  | 'read_only';

export type ShipmentPrivacyMode = 'authorized_only' | 'public_with_consent';
export type DriverGpsConsentStatus = 'pending' | 'accepted' | 'declined' | 'revoked';
export type TrackingSessionStatus =
  | 'idle'
  | 'pending_consent'
  | 'active'
  | 'paused'
  | 'stopped'
  | 'completed'
  | 'cancelled';

export type SatelliteProviderCategory =
  | 'gnss_positioning'
  | 'satellite_iot'
  | 'satellite_imagery'
  | 'satellite_geospatial';

export type GnssConstellation = 'GPS' | 'Galileo' | 'GLONASS' | 'BeiDou' | 'Multi-GNSS';

export type GpsAdapterKey =
  | 'teltonika_json'
  | 'traccar_osmand'
  | 'queclink_json'
  | 'concox_json'
  | 'custom_fleet_webhook'
  | 'satellite_iot_iridium'
  | 'satellite_iot_orbcomm'
  | 'satellite_iot_swarm';

export type GpsDistanceUnit = 'km' | 'mi';

export interface Vehicle {
  id: string;
  businessId: string;
  ownerId: string;
  createdBy: string;
  registration: string;
  vehicleType: string;
  capacityKg: number;
  status: 'available' | 'in_transit' | 'maintenance';
  operationalStatus?: VehicleOperationalStatus;
  gpsSignalHealth?: GpsSignalHealthState;
  branchId?: string;
  branchName?: string;
  currentLat?: number;
  currentLng?: number;
  lastGpsUpdateAt?: string;
  lastSpeedKmh?: number;
  gpsAccuracyMeters?: number;
  activeTripId?: string;
  assignedDriverUid?: string;
  assignedDriverName?: string;
  gpsDeviceId?: string;
  gpsDeviceName?: string;
  gpsAdapter?: GpsAdapterKey;
  gpsSourceType?: 'smartphone' | 'gps_hardware' | 'fleet_webhook';
  lastTelemetryError?: string;
  odometerKm?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Driver {
  id: string;
  businessId: string;
  ownerId: string;
  createdBy: string;
  fullName: string;
  phone: string;
  licenseNo: string;
  driverEmail?: string;
  accountUid?: string;
  status: 'active' | 'on_route' | 'off_duty';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type NxShipmentStatus =
  | 'shipment_created'
  | 'awaiting_pickup'
  | 'package_received'
  | 'processing'
  | 'at_origin_warehouse'
  | 'picked_up'
  | 'dispatched'
  | 'in_transit'
  | 'at_checkpoint'
  | 'arrived_at_facility'
  | 'out_for_delivery'
  | 'delivered'
  | 'delivery_attempt_failed'
  | 'delayed'
  | 'returned'
  | 'cancelled';

export type ShipmentStatus = NxShipmentStatus | 'pending';

export interface ShipmentDimensions {
  lengthCm: number;
  widthCm: number;
  heightCm: number;
}

export interface ShipmentProofOfDelivery {
  recipientConfirmed: boolean;
  confirmedByName: string;
  deliveredAt: string;
  authorizedUserUid: string;
  authorizedUserName: string;
  notes?: string;
  signatureDataUrl?: string;
  photoDataUrl?: string;
  photoConsentGranted?: boolean;
}

export interface Shipment {
  id: string;
  businessId: string;
  ownerId: string;
  createdBy: string;
  trackingCode: string;
  shipmentName?: string;
  cargoDescription: string;
  weightKg: number;
  dimensionsCm?: ShipmentDimensions;
  senderName?: string;
  senderPhone?: string;
  senderAddress?: string;
  recipientName?: string;
  recipientPhone?: string;
  recipientAddress?: string;
  origin: string;
  destination: string;
  originLat?: number;
  originLng?: number;
  destinationLat?: number;
  destinationLng?: number;
  currentLat?: number;
  currentLng?: number;
  latestLocation?: string;
  vehicleReg?: string;
  driverName?: string;
  driverId?: string;
  assignedDriverUid?: string;
  assignedDriverEmail?: string;
  carrierId?: string;
  carrierName?: string;
  externalTrackingNumber?: string;
  deliveryFee: number;
  currency?: SupportedCurrency;
  status: ShipmentStatus;
  scheduledDate: string;
  estimatedDeliveryDate?: string;
  createdAtIso?: string;
  liveGpsEnabled?: boolean;
  gpsConsentGranted?: boolean;
  driverConsentStatus?: DriverGpsConsentStatus;
  consentAt?: string;
  revokedAt?: string;
  trackingSessionStatus?: TrackingSessionStatus;
  gpsRetentionExpiresAtIso?: string;
  lastGpsUpdateAt?: string;
  gpsAccuracyMeters?: number;
  gpsSpeedKmh?: number;
  proofOfDelivery?: ShipmentProofOfDelivery;
  deliveredAt?: string;
  branchId?: string;
  tripId?: string;
  recipientConfirmCodeHash?: string;
  customerConfirmedAt?: string;
  customerConfirmationNote?: string;
  shipmentType?: 'personal' | 'business';
  gpsPrivacyMode?: ShipmentPrivacyMode;
  recipientUid?: string;
  recipientEmail?: string;
  senderDialCode?: string;
  recipientDialCode?: string;
  gpsDeviceId?: string;
  gpsSourceType?: 'smartphone' | 'gps_hardware' | 'fleet_webhook';
  accessTokenExpiresAtIso?: string;
  whatsappConsentGranted?: boolean;
  whatsappConsentUpdatedAtIso?: string;
  // East Africa structured logistics extensions (optional for full backward compatibility)
  pickupLocation?: StructuredLocationRef;
  destinationLocation?: StructuredLocationRef;
  pickupContactName?: string;
  pickupContactPhone?: string;
  deliveryType?: DeliveryScopeTypeRef;
  packageCount?: number;
  deliveryInstructions?: string;
  photoUrl?: string;
  requiresHub?: boolean;
  suggestedHubId?: string;
  hubOptional?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type MarketplaceAvailability = 'in_stock' | 'low_stock' | 'out_of_stock' | 'made_to_order';

export interface MarketplaceListing {
  id: string;
  businessId: string;
  ownerId: string;
  createdBy: string;
  title: string;
  category: string;
  listingType: 'agricultural' | 'wholesale' | 'industrial';
  unit: string;
  unitPrice: number;
  availableQty: number;
  minOrderQty: number;
  sellerName: string;
  originCountry: string;
  currency?: SupportedCurrency;
  status: 'active' | 'paused' | 'sold_out';
  description?: string;
  imageUrls?: string[];
  thumbnailUrl?: string;
  videoUrl?: string;
  videoPosterUrl?: string;
  city?: string;
  contactPhone?: string;
  contactEmail?: string;
  contactWhatsApp?: string;
  availability?: MarketplaceAvailability;
  sellerRoleType?: string;
  region?: string;
  district?: string;
  negotiable?: boolean;
  deliveryOptions?: string;
  agriSubcategory?: string;
  moderationStatus?: 'active' | 'removed';
  avgRating?: number;
  reviewCount?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MarketplaceCategory {
  id: string;
  name: string;
  slug: string;
  description?: string;
  active: boolean;
  sortOrder: number;
  updatedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SellerReview {
  id: string;
  businessId: string;
  businessOwnerId: string;
  reviewerUid: string;
  reviewerName: string;
  rating: number;
  comment: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type VerificationEntityType = 'individual' | 'business';
export type VerificationStatus = 'pending' | 'verified' | 'rejected' | 'expired';
export type VerificationDocumentType =
  | 'national_id'
  | 'passport'
  | 'business_registration'
  | 'tax_certificate'
  | 'trade_license'
  | 'address_proof';

export interface SellerVerificationDocument {
  type: VerificationDocumentType;
  fileName: string;
  storagePath: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAtIso: string;
}

export interface SellerVerificationRequest {
  id: string;
  businessId: string;
  businessName: string;
  ownerId: string;
  entityType: VerificationEntityType;
  legalName: string;
  country: string;
  city?: string;
  phone: string;
  registrationNumber?: string;
  taxId?: string;
  documents: SellerVerificationDocument[];
  status: VerificationStatus;
  submittedAtIso: string;
  reviewedBy?: string;
  reviewedAtIso?: string;
  reviewNotes?: string;
  expiresAtIso?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface VerifiedSellerBadge {
  businessId: string;
  ownerId: string;
  businessName: string;
  entityType: VerificationEntityType;
  country: string;
  status: VerificationStatus;
  verifiedAtIso?: string;
  expiresAtIso?: string;
  verifiedBy?: string;
  updatedAt?: unknown;
}

export interface ProductReview {
  id: string;
  listingId: string;
  businessId: string;
  sellerOwnerId: string;
  reviewerUid: string;
  reviewerName: string;
  rating: number;
  comment: string;
  orderId?: string;
  verifiedPurchase: boolean;
  sellerResponse?: string;
  sellerRespondedAtIso?: string;
  moderationStatus: 'active' | 'hidden';
  moderationNotes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MarketplaceWishlistItem {
  id: string;
  userId: string;
  listingId: string;
  businessId: string;
  titleSnapshot: string;
  currencySnapshot?: string;
  unitPriceSnapshot?: number;
  thumbnailSnapshot?: string;
  createdAt?: unknown;
}

export type TrustReportTargetType = 'seller' | 'product' | 'account' | 'review';
export type TrustReportCategory =
  | 'suspected_fraud'
  | 'counterfeit_goods'
  | 'misleading_description'
  | 'suspicious_behavior'
  | 'harassment'
  | 'fake_review'
  | 'other';
export type TrustReportStatus = 'open' | 'investigating' | 'resolved' | 'dismissed' | 'appealed';
export type TrustModerationAction =
  | 'none'
  | 'warning'
  | 'listing_hidden'
  | 'review_hidden'
  | 'verification_revoked'
  | 'temporary_suspension';

export interface TrustReport {
  id: string;
  reporterUid: string;
  reporterName: string;
  targetType: TrustReportTargetType;
  targetId: string;
  targetOwnerId?: string;
  targetPreview: string;
  category: TrustReportCategory;
  description: string;
  evidenceUrls?: string[];
  status: TrustReportStatus;
  actionTaken?: TrustModerationAction;
  moderatorNotes?: string;
  reviewedBy?: string;
  reviewedAtIso?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TrustAppeal {
  id: string;
  reportId?: string;
  verificationRequestId?: string;
  appellantUid: string;
  appellantName: string;
  reason: string;
  status: 'submitted' | 'under_review' | 'upheld' | 'overturned';
  moderatorNotes?: string;
  reviewedBy?: string;
  reviewedAtIso?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TrustAuditLog {
  id: string;
  actorUid: string;
  action: string;
  entityType: 'verification' | 'badge' | 'review' | 'report' | 'appeal' | 'wishlist';
  entityId: string;
  details: string;
  createdAt?: unknown;
}

export interface MarketplaceOrder {
  id: string;
  businessId: string;
  ownerId: string;
  createdBy: string;
  orderNumber: string;
  listingId: string;
  productTitle: string;
  buyerName: string;
  supplierName: string;
  quantity: number;
  unitPrice: number;
  totalAmount: number;
  currency?: SupportedCurrency;
  paymentStatus: 'pending' | 'paid' | 'escrow';
  orderStatus: 'pending' | 'confirmed' | 'shipped' | 'completed' | 'cancelled';
  orderDate: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AiReport {
  id: string;
  businessId: string;
  ownerId: string;
  createdBy: string;
  reportType: AiReportType;
  prompt: string;
  summary: string;
  model: string;
  createdAt?: unknown;
}

export interface AiConversation {
  id: string;
  ownerId: string;
  businessId?: string;
  title: string;
  language: SupportedLanguage;
  messageCount: number;
  lastMessagePreview: string;
  lastMessageAtIso: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AiConversationMessage {
  id: string;
  conversationId: string;
  ownerId: string;
  role: 'user' | 'assistant';
  text: string;
  note?: string;
  createdAtIso: string;
  createdAt?: unknown;
}

export interface AuditLog {
  id: string;
  businessId: string;
  ownerId: string;
  actorUid: string;
  action: string;
  entityType:
    | 'business'
    | 'product'
    | 'sale'
    | 'debt'
    | 'debt_payment'
    | 'purchase'
    | 'income'
    | 'expense'
    | 'customer'
    | 'supplier'
    | 'employee'
    | 'farm'
    | 'crop'
    | 'harvest'
    | 'vehicle'
    | 'driver'
    | 'shipment'
    | 'shipment_event'
    | 'delivery_assignment'
    | 'carrier_integration'
    | 'tracking_settings'
    | 'tracking_plan'
    | 'vehicle_trip'
    | 'fleet_fuel_expense'
    | 'maintenance_reminder'
    | 'company_branch'
    | 'listing'
    | 'order'
    | 'ai_report'
    | 'user';
  entityId: string;
  details: string;
  createdAt?: unknown;
}

export type DateRangePreset = 'week' | '7d' | '30d' | '90d' | 'all';

export type DailyAiFocusArea = 'all' | 'cashflow' | 'inventory' | 'operations';

export interface DailyAiFinancialTrend {
  title: string;
  metricSummary: string;
  direction: 'up' | 'down' | 'stable' | 'attention';
  insight: string;
}

export interface DailyAiOperationalSuggestion {
  priority: 'high' | 'medium' | 'low';
  area: 'inventory' | 'sales' | 'cashflow' | 'expenses' | 'logistics' | 'agriculture';
  action: string;
  expectedImpact: string;
}

export interface DailyAiSummaryResult {
  headline: string;
  executiveOverview: string;
  financialTrends: DailyAiFinancialTrend[];
  operationalSuggestions: DailyAiOperationalSuggestion[];
  watchouts: string[];
  model: string;
  language: string;
  todayDate: string;
  focusArea: DailyAiFocusArea;
  generatedAt: string;
}

// ---------------------------------------------------------------------------
// NEXORA MAX COMMUNITY — GLOBAL BUSINESS NETWORK
// ---------------------------------------------------------------------------

export type CommunityCategory =
  | 'Agriculture'
  | 'Transport'
  | 'Logistics'
  | 'Retail'
  | 'Wholesale'
  | 'Technology'
  | 'Finance'
  | 'Entrepreneurship';

export const COMMUNITY_CATEGORIES: CommunityCategory[] = [
  'Agriculture',
  'Transport',
  'Logistics',
  'Retail',
  'Wholesale',
  'Technology',
  'Finance',
  'Entrepreneurship',
];

export type CommunityPostType = 'discussion' | 'partnership' | 'qa';

export type CommunityReportReason =
  | 'spam'
  | 'harassment'
  | 'fraud'
  | 'inappropriate'
  | 'misinformation';

export type CommunityReportStatus = 'open' | 'reviewed' | 'resolved' | 'dismissed';

export interface CommunityProfile {
  uid: string;
  displayName: string;
  role: UserRole;
  country: string;
  businessName?: string;
  bio?: string;
  expertise?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CommunityPost {
  id: string;
  authorUid: string;
  authorName: string;
  authorRole: UserRole;
  authorBusinessName?: string;
  category: CommunityCategory;
  postType: CommunityPostType;
  country: string;
  groupId?: string;
  groupName?: string;
  title: string;
  content: string;
  imageUrl?: string;
  partnershipNeed?: string;
  likesCount: number;
  commentsCount: number;
  sharesCount: number;
  isResolved: boolean;
  acceptedCommentId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CommunityLike {
  id: string;
  postId: string;
  userId: string;
  createdAt?: unknown;
}

export interface CommunityComment {
  id: string;
  postId: string;
  parentCommentId?: string;
  authorUid: string;
  authorName: string;
  authorRole: UserRole;
  content: string;
  isAcceptedAnswer: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CommunityGroup {
  id: string;
  name: string;
  description: string;
  category: CommunityCategory;
  country: string;
  createdBy: string;
  creatorName: string;
  membersCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CommunityGroupMember {
  id: string;
  groupId: string;
  userId: string;
  userName: string;
  userRole: UserRole;
  joinedAt?: unknown;
}

export interface CommunityConversationParticipant {
  displayName: string;
  role: UserRole;
  country: string;
  businessName?: string;
}

export interface CommunityConversation {
  id: string;
  participants: string[];
  participantProfiles: Record<string, CommunityConversationParticipant>;
  lastMessage: string;
  lastSenderUid: string;
  lastMessageAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CommunityMessage {
  id: string;
  conversationId: string;
  senderUid: string;
  senderName: string;
  recipientUid: string;
  text: string;
  createdAt?: unknown;
}

export interface CommunityNotification {
  id: string;
  recipientUid: string;
  actorUid: string;
  actorName: string;
  type:
    | 'comment'
    | 'reply'
    | 'like'
    | 'follow'
    | 'group_activity'
    | 'message'
    | 'qa_accepted';
  entityId: string;
  preview: string;
  isRead: boolean;
  createdAt?: unknown;
}

export interface CommunityFollow {
  id: string;
  followerUid: string;
  followerName: string;
  followingUid: string;
  followingName: string;
  createdAt?: unknown;
}

export interface CommunitySuspension {
  uid: string;
  displayName: string;
  reason: string;
  suspendedBy: string;
  createdAt?: unknown;
}

export interface CommunityBlock {
  id: string;
  blockerUid: string;
  blockedUid: string;
  blockedName: string;
  createdAt?: unknown;
}

export interface CommunityReport {
  id: string;
  reporterUid: string;
  reporterName: string;
  targetType: 'post' | 'comment' | 'user';
  targetId: string;
  targetAuthorUid?: string;
  targetPreview: string;
  reason: CommunityReportReason;
  details?: string;
  status: CommunityReportStatus;
  moderatorNotes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

// ---------------------------------------------------------------------------
// NEXORA MAX GLOBAL TRACKING PLATFORM & GPS HARDWARE GATEWAY
// ---------------------------------------------------------------------------

export interface ShipmentParticipant {
  id: string;
  shipmentId: string;
  trackingCode: string;
  businessId: string;
  ownerId: string;
  uid: string;
  email?: string;
  phone?: string;
  displayName: string;
  role: 'sender' | 'recipient' | 'driver' | 'dispatcher';
  status: 'invited' | 'accepted' | 'declined' | 'revoked';
  canViewLiveGps: boolean;
  canConfirmDelivery: boolean;
  invitedByUid: string;
  acceptedAtIso?: string;
  revokedAtIso?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TrackingInvite {
  id: string;
  shipmentId: string;
  trackingCode: string;
  businessId: string;
  ownerId: string;
  inviterUid: string;
  inviterName: string;
  origin: string;
  destination: string;
  recipientName: string;
  recipientEmail?: string;
  recipientPhone?: string;
  recipientUid?: string;
  tokenHash: string;
  expiresAtIso: string;
  status: 'pending' | 'accepted' | 'declined' | 'revoked' | 'expired';
  respondedAtIso?: string;
  respondedByUid?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TrackingPermission {
  id: string;
  shipmentId: string;
  trackingCode: string;
  businessId: string;
  ownerId: string;
  subjectType: 'driver' | 'vehicle' | 'recipient' | 'share_link';
  subjectUid?: string;
  tokenHash?: string;
  consentGranted: boolean;
  active: boolean;
  expiresAtIso?: string;
  revokedAtIso?: string;
  revokedByUid?: string;
  reason?: string;
  updatedByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface GpsProvider {
  id: string;
  businessId: string;
  ownerId: string;
  name: string;
  adapter: GpsAdapterKey;
  webhookPath: string;
  apiEndpoint?: string;
  authMode: 'bearer_token' | 'hmac_sha256';
  secretHash: string;
  secretPreview: string;
  status: 'active' | 'paused' | 'disconnected';
  lastCommunicationAtIso?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface GpsDevice {
  id: string;
  businessId: string;
  ownerId: string;
  providerId?: string;
  adapter: GpsAdapterKey;
  deviceName: string;
  hardwareImeiOrSerial: string;
  assignedVehicleId?: string;
  assignedVehicleReg?: string;
  ingestTokenHash: string;
  tokenPreview: string;
  connectionStatus: 'online' | 'gps_signal_lost' | 'offline' | 'disconnected';
  lastCommunicationAtIso?: string;
  lastValidFixAtIso?: string;
  lastLat?: number;
  lastLng?: number;
  lastSpeedKmh?: number;
  lastHeadingDeg?: number;
  lastAccuracyMeters?: number;
  batteryPct?: number;
  gnssConstellation?: GnssConstellation;
  satellitesCount?: number;
  hdop?: number;
  altitudeMeters?: number;
  lastAnomalyReason?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TrackingSession {
  id: string;
  businessId: string;
  ownerId: string;
  shipmentId?: string;
  trackingCode?: string;
  vehicleId?: string;
  tripId?: string;
  driverUid?: string;
  deviceId?: string;
  sourceType: 'smartphone' | 'gps_hardware' | 'fleet_webhook';
  consentGranted: boolean;
  status: 'active' | 'paused' | 'ended' | 'revoked';
  tokenHash?: string;
  expiresAtIso?: string;
  startedAtIso: string;
  endedAtIso?: string;
  lastHeartbeatAtIso?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface LiveLocationRecord {
  id: string;
  entityType: 'shipment' | 'vehicle';
  shipmentId?: string;
  vehicleId?: string;
  deviceId?: string;
  businessId: string;
  ownerId: string;
  assignedDriverUid?: string;
  lat: number;
  lng: number;
  speedKmh?: number;
  headingDeg?: number;
  accuracyMeters?: number;
  batteryPct?: number;
  gnssConstellation?: GnssConstellation;
  satellitesCount?: number;
  hdop?: number;
  altitudeMeters?: number;
  sourceType: 'smartphone' | 'gps_hardware' | 'fleet_webhook';
  signalHealth: GpsSignalHealthState;
  operationalStatus: VehicleOperationalStatus;
  consentGranted: boolean;
  timestampUtc: string;
  updatedAt?: unknown;
}

export interface GpsTelemetryPoint {
  id: string;
  entityId: string;
  entityType: 'shipment' | 'vehicle';
  businessId: string;
  ownerId: string;
  lat: number;
  lng: number;
  speedKmh?: number;
  headingDeg?: number;
  accuracyMeters?: number;
  batteryPct?: number;
  gnssConstellation?: GnssConstellation;
  satellitesCount?: number;
  hdop?: number;
  altitudeMeters?: number;
  sourceType: 'smartphone' | 'gps_hardware' | 'fleet_webhook';
  timestampUtc: string;
  createdAt?: unknown;
}

export interface GeofenceZone {
  id: string;
  businessId: string;
  ownerId: string;
  name: string;
  centerLat: number;
  centerLng: number;
  radiusMeters: number;
  alertOnEntry: boolean;
  alertOnExit: boolean;
  active: boolean;
  corridorOriginLat?: number;
  corridorOriginLng?: number;
  corridorDestLat?: number;
  corridorDestLng?: number;
  maxRouteDeviationMeters?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface GeofenceAlertEvent {
  geofenceId: string;
  geofenceName: string;
  entityId: string;
  eventType: 'geofence_entry' | 'geofence_exit' | 'route_deviation';
  severity: 'low' | 'medium' | 'high' | 'critical';
  message: string;
  distanceMeters: number;
  timestampUtc: string;
}

export type LogisticsAiReportType =
  | 'route_analysis'
  | 'eta_analysis'
  | 'unusual_movement'
  | 'shipment_status'
  | 'vehicle_activity'
  | 'delivery_performance';

export interface LogisticsAiAnalysisResult {
  reportType: LogisticsAiReportType;
  language: string;
  generatedAtIso: string;
  summary: string;
  highlights: string[];
  warnings: string[];
  recommendations: string[];
  groundedMetrics: {
    shipmentsTotal: number;
    shipmentsInTransit: number;
    shipmentsDelayed: number;
    shipmentsDelivered: number;
    vehiclesTotal: number;
    vehiclesOnlineOrMoving: number;
    activeTripsCount: number;
    gpsDevicesOnlineCount: number;
    activeGeofencesCount: number;
    recentSecurityAlertsCount: number;
  };
  source: 'ai' | 'deterministic_fallback';
}

export interface SecurityAuditLogRecord {
  id: string;
  businessId: string;
  ownerId: string;
  actorUid?: string;
  eventType:
    | 'invalid_device_auth'
    | 'replay_blocked'
    | 'gps_spoofing_flagged'
    | 'unauthorized_tracking_attempt'
    | 'expired_token_rejected'
    | 'revoked_access_rejected'
    | 'gps_consent_requested'
    | 'gps_consent_accepted'
    | 'gps_consent_declined'
    | 'gps_consent_revoked'
    | 'device_registered'
    | 'device_disconnected'
    | 'geofence_breach'
    | 'route_deviation'
    | 'unusual_movement';
  severity: 'low' | 'medium' | 'high' | 'critical';
  targetId?: string;
  details: string;
  timestampUtc: string;
  createdAt?: unknown;
}


export interface AdminUserRecord {
  uid: string;
  displayName: string;
  email: string;
  phone?: string;
  role: UserRole;
  language: SupportedLanguage;
  activeBusinessId?: string;
  accountStatus: UserAccountStatus;
  createdAtMs: number | null;
  lastLoginAtMs: number | null;
  updatedAtMs: number | null;
  businesses: Business[];
  primaryBusinessName: string;
  isOwnerAccount: boolean;
}

export interface AdminDashboardStats {
  totalUsers: number;
  newUsersToday: number;
  newUsersThisMonth: number;
  activeUsers: number;
  totalBusinesses: number;
  suspendedUsers: number;
}

export interface NotificationCategoriesConfig {
  dailySummary: boolean;
  salesReports: boolean;
  lowStock: boolean;
  expenseAlerts: boolean;
  payments: boolean;
  expiringStock?: boolean;
  salesPerformance?: boolean;
  expenseBudget?: boolean;
  keyActivities?: boolean;
  aiInsights?: boolean;
  liveTracking?: boolean;
  systemAnnouncements?: boolean;
}

export const DEFAULT_NOTIFICATION_CATEGORIES: NotificationCategoriesConfig = {
  dailySummary: true,
  salesReports: true,
  lowStock: true,
  expenseAlerts: true,
  payments: true,
  expiringStock: true,
  salesPerformance: true,
  expenseBudget: true,
  keyActivities: true,
  aiInsights: true,
  liveTracking: true,
  systemAnnouncements: true,
};

export interface NotificationPreferences {
  id: string;
  ownerId: string;
  businessId: string;
  businessName: string;
  timezone: string;
  language: SupportedLanguage;
  currency: SupportedCurrency;
  enabled: boolean;
  preferredTime: string; // HH:MM 24h in business timezone
  pushEnabled: boolean;
  categories: NotificationCategoriesConfig;
  monthlyExpenseBudget?: number;
  expiryAlertDays?: number;
  paymentReminderDays?: number;
  salesDropThresholdPct?: number;
  lastSentDate?: string; // YYYY-MM-DD in business timezone
  /** Morning business briefing toggle (default true) and HH:MM 24h local time (default 07:00). */
  morningEnabled?: boolean;
  morningTime?: string;
  lastMorningSentDate?: string;
  /** Evening business summary toggle (default true) and HH:MM 24h local time (default 20:00). */
  eveningEnabled?: boolean;
  eveningTime?: string;
  lastEveningSentDate?: string;
  /** Optional quiet hours window in user's local timezone (e.g. 22:00 – 06:00). */
  quietHours?: {
    enabled: boolean;
    start: string;
    end: string;
  };
  /** Individual instant event-driven notification toggles. */
  instantEvents?: {
    debt_payment_received?: boolean;
    low_stock_reached?: boolean;
    new_order_received?: boolean;
    shipment_status_changed?: boolean;
    debt_deadline_approaching?: boolean;
    important_business_activity?: boolean;
  };
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DailyProductSoldSummary {
  productId: string;
  name: string;
  sku: string;
  unitsSold: number;
  revenue: number;
  remainingStock: number;
  unit: string;
}

export interface DailyLowStockItem {
  productId: string;
  name: string;
  sku: string;
  quantity: number;
  minStockLevel: number;
  unit: string;
}

export interface DailyBusinessAiInsights {
  headline: string;
  dailyInsight: string;
  salesAnalysis: string;
  expenseAnalysis: string;
  stockRecommendations: string[];
  suggestions: string[];
}

export type DailyReportGenerationSource =
  | 'manual'
  | 'auto_catchup'
  | 'scheduled_cloud_function'
  | 'scheduled_cron';

export type BusinessAlertPriority = 'high' | 'medium' | 'low';

export interface DailyDebtAlertItem {
  saleId: string;
  invoiceNumber: string;
  customerName: string;
  customerPhone?: string;
  amountDue: number;
  saleDate: string;
  dueDate: string | null;
  status: 'overdue' | 'due_today' | 'approaching' | 'no_due_date';
  daysDelta: number;
  priority: BusinessAlertPriority;
  recommendedAction: string;
  route: string;
}

export interface DailyDebtSummary {
  totalOutstandingDebt: number;
  openInvoicesCount: number;
  overdueCount: number;
  overdueAmount: number;
  dueTodayCount: number;
  dueTodayAmount: number;
  approachingCount: number;
  approachingAmount: number;
  noDueDateCount: number;
  noDueDateAmount: number;
  alerts: DailyDebtAlertItem[];
}

export interface DailyStockForecastItem {
  productId: string;
  name: string;
  sku: string;
  unit: string;
  currentStock: number;
  minStockLevel: number;
  unitsSold30d: number;
  activeSaleDays30d: number;
  avgDailyUnitsSold: number | null;
  estimatedDaysRemaining: number | null;
  suggestedRestockQty: number | null;
  dataSufficiency: 'sufficient' | 'insufficient_history';
  status:
    | 'out_of_stock'
    | 'low_stock'
    | 'running_out_soon'
    | 'approaching_low'
    | 'slow_moving'
    | 'healthy';
  isApproachingLow: boolean;
  isRunningOutSoon: boolean;
  isSlowMoving: boolean;
  lastSoldDate: string | null;
  priority: BusinessAlertPriority;
  note: string;
  route: string;
}

export interface DailyPreviousDaySummary {
  reportDate: string;
  totalSales: number;
  salesCount: number;
  otherIncome: number;
  cogs: number;
  totalExpenses: number;
  expensesCount: number;
  profitOrLoss: number;
  salesDelta: number;
  salesChangePct: number | null;
  expensesDelta: number;
  expensesChangePct: number | null;
  profitDelta: number;
}

export interface DailyStockForecastSummary {
  sufficientHistoryProductsCount: number;
  insufficientHistoryProductsCount: number;
  approachingLowCount: number;
  runningOutSoonCount: number;
  slowMovingCount: number;
  hasSufficientHistoryForSlowMovers: boolean;
}

export interface DailyBusinessReport {
  id: string;
  businessId: string;
  ownerId: string;
  reportDate: string; // YYYY-MM-DD
  reportPeriod?: string;
  timezone: string;
  currency: SupportedCurrency;
  totalDailySales: number;
  salesCount: number;
  otherDailyIncome: number;
  dailyCogs: number;
  totalDailyExpenses: number;
  expensesCount: number;
  dailyProfitOrLoss: number;
  previousDaySummary?: DailyPreviousDaySummary;
  productsSold: DailyProductSoldSummary[];
  lowStockProducts: DailyLowStockItem[];
  totalRemainingStockUnits: number;
  availableStockValue?: number | null;
  productsWithCostCount?: number;
  hasReliableStockCostData?: boolean;
  activeProductCount: number;
  outOfStockCount: number;
  baselineDailyExpenseAvg: number;
  expenseChangePct: number;
  outstandingDebts: number;
  unpaidSalesCount: number;
  debtSummary?: DailyDebtSummary;
  stockForecasts?: DailyStockForecastItem[];
  slowMovingProducts?: DailyStockForecastItem[];
  stockForecastSummary?: DailyStockForecastSummary;
  importantChanges: string[];
  aiInsights: DailyBusinessAiInsights;
  model: string;
  generationSource: DailyReportGenerationSource;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type SmartAlertCategory =
  | 'customer_debt'
  | 'payable_debt'
  | 'low_stock'
  | 'sales_performance'
  | 'expense_budget'
  | 'expiring_stock'
  | 'upcoming_payment'
  | 'business_report'
  | 'key_activity';

export type BusinessNotificationCategory =
  | SmartAlertCategory
  | 'daily_summary'
  | 'sales_report'
  | 'stock_forecast'
  | 'expense_alert'
  | 'payment_alert'
  | 'debt_alert'
  | 'shipment_update'
  | 'ai_insight'
  | 'system_announcement';

export type BusinessNotificationSeverity =
  | 'critical'
  | 'warning'
  | 'upcoming'
  | 'info'
  | 'success';

export type BusinessNotificationStatus = 'active' | 'resolved' | 'dismissed';

export type BusinessNotificationEntityType =
  | 'customer'
  | 'sale'
  | 'debt'
  | 'product'
  | 'purchase'
  | 'expense'
  | 'shipment'
  | 'report'
  | 'business';

export interface BusinessNotification {
  id: string;
  ownerId: string;
  businessId: string;
  reportId: string;
  reportDate: string;
  reportPeriod?: string;
  shipmentId?: string;
  category: BusinessNotificationCategory;
  severity: BusinessNotificationSeverity;
  priority?: BusinessAlertPriority;
  status?: BusinessNotificationStatus;
  resolvedAtIso?: string;
  resolvedBy?: string;
  relatedEntityType?: BusinessNotificationEntityType;
  relatedEntityId?: string;
  businessName?: string;
  recommendedAction?: string;
  aiExplanation?: string;
  fingerprint?: string;
  metricValue?: number;
  currency?: SupportedCurrency;
  dueDate?: string;
  title: string;
  message: string;
  route: string;
  isRead: boolean;
  pushDelivered: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SmartAlertDebtorRow {
  customerKey: string;
  customerName: string;
  customerPhone?: string;
  totalBalance: number;
  overdueBalance: number;
  dueSoonBalance: number;
  noDueDateBalance: number;
  invoiceCount: number;
  overdueInvoicesCount: number;
  nextDueDate: string | null;
  oldestDueDate: string | null;
  invoiceIds: string[];
  status: 'overdue' | 'due_today' | 'approaching' | 'no_due_date';
  route: string;
}

export interface CustomerDebtPortfolio {
  totalCustomerDebts: number;
  openDebtsCount: number;
  overdueAmount: number;
  overdueCount: number;
  dueTodayAmount: number;
  dueTodayCount: number;
  approachingAmount: number;
  approachingCount: number;
  noDueDateAmount: number;
  noDueDateCount: number;
  paidDebtsAmount: number;
  paidInvoicesCount: number;
  debtors: SmartAlertDebtorRow[];
}

export interface ObligationReminderItem {
  id: string;
  sourceType: 'purchase' | 'expense' | 'debt';
  obligationType: ExpenseObligationType;
  title: string;
  counterparty: string;
  amount: number;
  dueDate: string | null;
  daysDelta: number | null;
  status: 'overdue' | 'due_today' | 'upcoming' | 'unscheduled_unpaid';
  route: string;
}

export interface ExpiringProductItem {
  productId: string;
  name: string;
  sku: string;
  quantity: number;
  unit: string;
  expiryDate: string;
  daysRemaining: number;
  status: 'expired' | 'expiring_critical' | 'expiring_soon';
  route: string;
}

export interface ExpenseBudgetStatus {
  monthKey: string;
  currentMonthExpenses: number;
  monthlyBudget: number | null;
  budgetUtilizationPct: number | null;
  baselineDailyAvg: number;
  todayExpenses: number;
  isBudgetExceeded: boolean;
  isBudgetApproaching: boolean;
}

export type SimpleAlertCategory = 'attention' | 'reminder' | 'update' | 'success';

export interface BusinessSmartAlertEvaluation {
  businessId: string;
  businessName: string;
  currency: SupportedCurrency;
  timezone: string;
  reportDate: string;
  alerts: BusinessNotification[];
  debtPortfolio: CustomerDebtPortfolio;
  obligationsSummary: {
    totalPayableAmount: number;
    overdueCount: number;
    overdueAmount: number;
    upcomingCount: number;
    upcomingAmount: number;
    items: ObligationReminderItem[];
  };
  expiringProducts: ExpiringProductItem[];
  lowStockProducts: DailyLowStockItem[];
  budgetStatus: ExpenseBudgetStatus;
  salesComparison: {
    hasSufficientHistory: boolean;
    recentWindowRevenue: number;
    previousWindowRevenue: number;
    changePct: number | null;
    activeSaleDays: number;
  };
  countsBySeverity: Record<BusinessNotificationSeverity, number>;
  countsBySimpleGroup?: Record<SimpleAlertCategory, number>;
  debtReminders?: DebtReminderItem[];
  unifiedDebtMetrics?: DebtDashboardMetrics;
  evaluatedAtIso: string;
}

export type DebtType = 'customer' | 'business';

export type DebtStatus =
  | 'new'
  | 'pending'
  | 'due_soon'
  | 'overdue'
  | 'partial'
  | 'paid';

export type DebtPaymentMethod = 'cash' | 'mobile_money' | 'bank_transfer' | 'card';

export interface DebtRecord {
  id: string;
  businessId: string;
  ownerId: string;
  createdBy: string;
  debtType: DebtType;
  counterpartyName: string;
  phone?: string;
  originalAmount: number;
  amountPaid: number;
  remainingBalance: number;
  currency?: SupportedCurrency;
  debtDate: string;
  dueDate: string;
  status: DebtStatus;
  notes?: string;
  saleId?: string;
  invoiceNumber?: string;
  registeredAtIso?: string;
  lastPaymentDate?: string;
  lastPaymentMethod?: DebtPaymentMethod;
  whatsappReminderOptIn?: boolean;
  autoReminderEnabled?: boolean;
  lastWhatsappReminderAtIso?: string;
  lastWhatsappStatus?: WhatsAppMessageStatus;
  companyId?: string;
  branchId?: string;
  departmentId?: string;
  lastWhatsappPaymentConfirmAtIso?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DebtPaymentRecord {
  id: string;
  debtId: string;
  businessId: string;
  ownerId: string;
  createdBy: string;
  debtType: DebtType;
  counterpartyName: string;
  amountPaid: number;
  currency?: SupportedCurrency;
  paymentDate: string;
  paymentMethod: DebtPaymentMethod;
  remainingBalanceAfter: number;
  saleId?: string;
  notes?: string;
  recordedAtIso?: string;
  createdAt?: unknown;
}

export type DebtReminderUrgency = 'overdue' | 'due_today' | 'due_1_day' | 'due_3_days' | 'due_7_days';

export interface DebtReminderItem {
  id: string;
  debtId: string;
  businessId: string;
  debtType: DebtType;
  counterpartyName: string;
  phone?: string;
  remainingBalance: number;
  currency: SupportedCurrency;
  dueDate: string;
  daysRemaining: number;
  urgency: DebtReminderUrgency;
  severity: BusinessNotificationSeverity;
  title: string;
  message: string;
  pushBody?: string;
  detailText: string;
  route: string;
}

export interface DebtDashboardMetrics {
  totalCustomerDebts: number;
  openCustomerDebtsCount: number;
  totalBusinessDebts: number;
  openBusinessDebtsCount: number;
  overdueCount: number;
  overdueAmount: number;
  dueSoonCount: number;
  dueSoonAmount: number;
  paidCount: number;
  paidAmount: number;
  paymentsReceivedTodayAmount: number;
  paymentsReceivedTodayCount: number;
}

export interface MultiBusinessCurrencyAlertGroup {
  currency: SupportedCurrency;
  businessCount: number;
  totalCustomerDebts: number;
  overdueCustomerDebts: number;
  paidCustomerDebts: number;
  totalPayablesAndObligations: number;
  currentMonthExpenses: number;
}

export interface MultiBusinessSmartAlertPortfolio {
  evaluations: BusinessSmartAlertEvaluation[];
  allAlerts: BusinessNotification[];
  currencyGroups: MultiBusinessCurrencyAlertGroup[];
  countsBySeverity: Record<BusinessNotificationSeverity, number>;
  totalBusinesses: number;
  businessesWithCriticalAlerts: number;
  generatedAtIso: string;
}

export interface FcmDeviceToken {
  id: string;
  ownerId: string;
  businessId: string;
  token: string;
  platform: 'web' | 'mobile_web';
  userAgent?: string;
  enabled: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface NotificationDeliveryLog {
  id: string;
  ownerId: string;
  businessId: string;
  businessName?: string;
  notificationId: string;
  relatedEntityId?: string;
  category: BusinessNotificationCategory;
  severity: BusinessNotificationSeverity;
  title: string;
  body: string;
  route: string;
  channel: 'fcm_web' | 'in_app';
  status: 'sent' | 'partial' | 'failed' | 'skipped';
  tokensTargeted: number;
  tokensSucceeded: number;
  tokensFailed: number;
  tokensPruned: number;
  attempts: number;
  errorSummary?: string;
  createdAtIso: string;
  createdAt?: unknown;
}

// ---------------------------------------------------------------------------
// SECURITY, TRACKING & ANTI-FRAUD MODULE
// ---------------------------------------------------------------------------

export type SecurityRole =
  | 'owner'
  | 'manager'
  | 'cashier'
  | 'inventory_clerk'
  | 'driver'
  | 'auditor';

export interface SecurityPermissionMap {
  adjust_stock: boolean;
  void_sale: boolean;
  issue_refund: boolean;
  edit_price: boolean;
  resolve_alert: boolean;
  manage_access: boolean;
  view_audit_logs: boolean;
  track_delivery: boolean;
}

export type StockMovementType =
  | 'add'
  | 'edit'
  | 'transfer'
  | 'remove'
  | 'adjustment'
  | 'sale'
  | 'purchase';

export interface StockMovementRecord {
  id: string;
  businessId: string;
  ownerId: string;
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
  requiresApproval: boolean;
  approvedBy?: string;
  createdAt?: unknown;
}

export type FinancialTxType =
  | 'sale'
  | 'expense'
  | 'payment'
  | 'refund'
  | 'cancellation'
  | 'failed_attempt';

export interface FinancialTransactionRecord {
  id: string;
  transactionCode: string;
  businessId: string;
  ownerId: string;
  txType: FinancialTxType;
  amount: number;
  currency: SupportedCurrency;
  counterparty: string;
  referenceId?: string;
  actorUid: string;
  actorName: string;
  status: 'completed' | 'failed' | 'cancelled' | 'pending_approval';
  txDate: string;
  notes?: string;
  createdAt?: unknown;
}

export type SecurityAlertCategory =
  | 'stock_discrepancy'
  | 'duplicate_transaction'
  | 'unusual_cancellation'
  | 'price_change'
  | 'failed_transactions'
  | 'unauthorized_attempt';

export type SecurityAlertSeverity = 'info' | 'warning' | 'high' | 'critical';
export type SecurityAlertStatus = 'open' | 'investigating' | 'resolved' | 'dismissed';

export interface SecurityAlertRecord {
  id: string;
  businessId: string;
  ownerId: string;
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
  status: SecurityAlertStatus;
  resolutionNotes?: string;
  resolvedBy?: string;
  resolvedAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface EmployeeAccessRecord {
  id: string;
  businessId: string;
  ownerId: string;
  employeeName: string;
  employeeEmail: string;
  role: SecurityRole;
  permissions: SecurityPermissionMap;
  requireApprovalForHighRisk: boolean;
  status: 'active' | 'suspended';
  lastActivityAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type DeliveryTrackingEventType =
  | 'consent_granted'
  | 'departure'
  | 'checkpoint'
  | 'arrival'
  | 'delivery_confirmed';

export interface DeliveryTrackingLog {
  id: string;
  businessId: string;
  ownerId: string;
  shipmentId: string;
  trackingCode: string;
  assignedDriverUid?: string;
  assignedDriverEmail?: string;
  vehicleId?: string;
  vehiclePlate?: string;
  driverName: string;
  eventType: DeliveryTrackingEventType;
  consentGranted: boolean;
  consentTimestamp: string;
  latitude?: number;
  longitude?: number;
  accuracyMeters?: number;
  locationNote: string;
  actorUid: string;
  actorName: string;
  createdAt?: unknown;
}

// ---------------------------------------------------------------------------
// NEXORA TRACK — GLOBAL SHIPMENT TRACKING & LOGISTICS ECOSYSTEM
// ---------------------------------------------------------------------------

export type TrackingPlanTier = 'FREE' | 'PRO' | 'BUSINESS' | 'ENTERPRISE';

export interface ShipmentEvent {
  id: string;
  businessId: string;
  ownerId: string;
  shipmentId: string;
  trackingCode: string;
  assignedDriverUid?: string;
  assignedDriverEmail?: string;
  status: NxShipmentStatus;
  location: string;
  description: string;
  source: 'manual' | 'qr_scan' | 'gps_update' | 'carrier_sync' | 'pod';
  actorUid: string;
  actorName: string;
  latitude?: number;
  longitude?: number;
  consentGranted?: boolean;
  timestampIso: string;
  createdAt?: unknown;
}

export interface PublicShipmentEvent {
  status: NxShipmentStatus;
  location: string;
  description: string;
  timestampIso: string;
}

export interface PublicShipmentRecord {
  trackingCode: string;
  shipmentId: string;
  status: NxShipmentStatus;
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
  gpsSpeedKmh?: number;
  vehicleOperationalStatus?: VehicleOperationalStatus;
  gpsSignalHealth?: GpsSignalHealthState;
  gpsAccessRequiresAuthorization?: boolean;
  deliveredAt?: string;
  customerConfirmed?: boolean;
  customerConfirmedAt?: string;
  // Non-PII route classification & regional summaries (never street address or phone)
  deliveryType?: DeliveryScopeTypeRef;
  pickupSummary?: string;
  destinationSummary?: string;
  hubOptional?: boolean;
  events: PublicShipmentEvent[];
  updatedAtIso: string;
  updatedAt?: unknown;
}

export type DeliveryAssignmentStatus =
  | 'scheduled'
  | 'accepted'
  | 'dispatched'
  | 'out_for_delivery'
  | 'attempted'
  | 'delivered'
  | 'failed';

export interface DeliveryAssignment {
  id: string;
  businessId: string;
  ownerId: string;
  shipmentId: string;
  trackingCode: string;
  driverId?: string;
  driverName: string;
  assignedDriverUid?: string;
  assignedDriverEmail?: string;
  vehicleId?: string;
  vehicleReg?: string;
  scheduledWindowStart: string;
  scheduledWindowEnd?: string;
  attemptCount: number;
  status: DeliveryAssignmentStatus;
  lastAttemptNotes?: string;
  podCompleted: boolean;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type CarrierMode = 'manual_verified' | 'api_ready';

export interface CarrierIntegration {
  id: string;
  businessId: string;
  ownerId: string;
  carrierCode: string;
  carrierName: string;
  mode: CarrierMode;
  supportedRegions: string;
  trackingUrlTemplate?: string;
  apiEndpoint?: string;
  status: 'active' | 'inactive';
  notes?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TrackingSettings {
  id: string;
  businessId: string;
  ownerId: string;
  selectedPlan: TrackingPlanTier;
  defaultGpsIntervalSec: 30 | 60 | 180;
  gpsStaleThresholdSec: number;
  notifyOnMilestones: boolean;
  autoPublishPublicTracking: boolean;
  defaultOriginHub?: string;
  activeBranchId?: string;
  additionalVehiclesPaid?: number;
  enforceVehicleQuota?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TrackingPlanConfig {
  id: TrackingPlanTier;
  tier: TrackingPlanTier;
  name: string;
  monthlyUsd: number;
  perVehicleMonthlyUsd?: number;
  includedVehicles?: number;
  maxVehicles?: number;
  maxMonthlyShipments: number;
  liveGpsAllowed: boolean;
  carrierIntegrationAllowed: boolean;
  qrScannerAllowed: boolean;
  podAllowed: boolean;
  paymentCollectionEnabled: boolean;
  description: string;
  updatedBy?: string;
  updatedAt?: unknown;
}

export type VehicleTripStatus = 'scheduled' | 'active' | 'completed' | 'cancelled';

export interface VehicleTrip {
  id: string;
  businessId: string;
  ownerId: string;
  createdBy: string;
  tripCode: string;
  vehicleId: string;
  vehicleReg: string;
  driverId?: string;
  driverName: string;
  assignedDriverUid?: string;
  assignedDriverEmail?: string;
  branchId?: string;
  branchName?: string;
  shipmentIds: string[];
  origin: string;
  destination: string;
  status: VehicleTripStatus;
  startOdometerKm?: number;
  endOdometerKm?: number;
  gpsConsentGranted: boolean;
  liveGpsActive: boolean;
  currentLat?: number;
  currentLng?: number;
  lastGpsUpdateAt?: string;
  lastSpeedKmh?: number;
  startedAtIso?: string;
  endedAtIso?: string;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FleetFuelExpense {
  id: string;
  businessId: string;
  ownerId: string;
  createdBy: string;
  vehicleId: string;
  vehicleReg: string;
  tripId?: string;
  driverName?: string;
  liters: number;
  totalCost: number;
  currency?: SupportedCurrency;
  odometerKm?: number;
  stationName?: string;
  fuelDate: string;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type MaintenanceReminderStatus = 'scheduled' | 'due_soon' | 'overdue' | 'completed';

export interface MaintenanceReminder {
  id: string;
  businessId: string;
  ownerId: string;
  createdBy: string;
  vehicleId: string;
  vehicleReg: string;
  title: string;
  maintenanceType: 'service' | 'tires' | 'brakes' | 'oil_change' | 'insurance' | 'inspection' | 'other';
  dueDate: string;
  dueOdometerKm?: number;
  estimatedCost?: number;
  currency?: SupportedCurrency;
  status: MaintenanceReminderStatus;
  completedAtIso?: string;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CompanyBranch {
  id: string;
  businessId: string;
  companyId?: string;
  ownerId: string;
  createdBy: string;
  name: string;
  code: string;
  city: string;
  region?: string;
  country: string;
  address?: string;
  managerName?: string;
  managerUid?: string;
  managerEmail?: string;
  phone?: string;
  isPrimary: boolean;
  status: 'active' | 'inactive';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CompanyDepartment {
  id: string;
  businessId: string;
  companyId: string;
  ownerId: string;
  createdBy: string;
  name: string;
  code?: string;
  description?: string;
  branchId?: string;
  branchName?: string;
  managerName?: string;
  managerUid?: string;
  status: 'active' | 'inactive';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CustomerDeliveryConfirmation {
  id: string;
  trackingCode: string;
  shipmentId: string;
  confirmedByUid: string;
  confirmationNote?: string;
  confirmPinHash?: string;
  confirmedAtIso: string;
  createdAt?: unknown;
}

export interface LoginActivityRecord {
  id: string;
  ownerId: string;
  eventType: 'login' | 'session_resumed' | 'mfa_verified' | 'logout';
  deviceLabel: string;
  timezone: string;
  language: string;
  timestampIso: string;
  createdAt?: unknown;
}

// ---------------------------------------------------------------------------
// NEXORA SOCIAL — SOCIAL COMMERCE, VIDEO FEED, STATUSES & DISCOVERY
// ---------------------------------------------------------------------------

export type SocialPostType = 'video' | 'photo' | 'product_list' | 'update';
export type SocialVisibility = 'public' | 'followers';
export type SocialModerationStatus = 'active' | 'removed';
export type SocialStatusType = 'photo' | 'video' | 'text';
export type SocialInquiryStatus = 'pending' | 'replied' | 'closed';

export interface SocialProductItem {
  id: string;
  name: string;
  price: number;
  currency: SupportedCurrency;
  availableQty: number;
  description: string;
  category: string;
  imageUrl?: string;
  location: string;
}

export interface SocialBusinessProfile {
  id: string;
  businessId: string;
  ownerId: string;
  businessName: string;
  logoUrl?: string;
  coverUrl?: string;
  bio: string;
  category: string;
  location: string;
  country: string;
  currency: SupportedCurrency;
  contactPhone?: string;
  contactWhatsApp?: string;
  contactEmail?: string;
  showContactPublicly?: boolean;
  followerCount: number;
  postCount: number;
  videoCount: number;
  verified: boolean;
  inquiryEnabled: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SocialPost {
  id: string;
  businessId: string;
  ownerId: string;
  authorUid: string;
  businessName: string;
  businessLogoUrl?: string;
  businessVerified: boolean;
  type: SocialPostType;
  category: string;
  location: string;
  country: string;
  caption: string;
  description?: string;
  mediaUrl?: string;
  mediaUrls?: string[];
  posterUrl?: string;
  mediaMimeType?: string;
  mediaSizeBytes?: number;
  videoDurationSec?: number;
  products: SocialProductItem[];
  likesCount: number;
  commentsCount: number;
  savesCount: number;
  sharesCount: number;
  viewsCount: number;
  shareCode: string;
  visibility: SocialVisibility;
  moderationStatus: SocialModerationStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SocialLike {
  id: string;
  postId: string;
  userId: string;
  createdAt?: unknown;
}

export interface SocialSave {
  id: string;
  postId: string;
  userId: string;
  createdAt?: unknown;
}

export interface SocialFollow {
  id: string;
  businessId: string;
  businessName: string;
  businessOwnerId: string;
  followerUid: string;
  followerName: string;
  targetType?: 'business' | 'user';
  targetId?: string;
  createdAt?: unknown;
}

export type SocialNotificationType =
  | 'follow'
  | 'connect_request'
  | 'connect_accepted'
  | 'post_update'
  | 'like'
  | 'comment'
  | 'reply'
  | 'message'
  | 'group';

export interface SocialNotification {
  id: string;
  recipientUid: string;
  actorUid: string;
  actorName: string;
  type: SocialNotificationType;
  postId?: string;
  businessId?: string;
  preview: string;
  isRead: boolean;
  createdAtIso: string;
  createdAt?: unknown;
}

export interface SocialComment {
  id: string;
  postId: string;
  parentCommentId?: string;
  authorUid: string;
  authorName: string;
  authorBusinessName?: string;
  content: string;
  moderationStatus: SocialModerationStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SocialStatus {
  id: string;
  businessId: string;
  ownerId: string;
  authorUid: string;
  businessName: string;
  businessLogoUrl?: string;
  statusType: SocialStatusType;
  mediaUrl?: string;
  posterUrl?: string;
  caption: string;
  textBgColor?: string;
  privacy: SocialVisibility;
  expiresAtIso?: string;
  viewsCount: number;
  moderationStatus: SocialModerationStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SocialStatusView {
  id: string;
  statusId: string;
  viewerUid: string;
  createdAt?: unknown;
}

export interface SocialInquiry {
  id: string;
  postId?: string;
  productId?: string;
  productName: string;
  requestedQty: number;
  unitPrice?: number;
  currency: SupportedCurrency;
  businessId: string;
  recipientOwnerId: string;
  businessName: string;
  senderUid: string;
  senderName: string;
  senderLocation?: string;
  message: string;
  status: SocialInquiryStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SocialReport {
  id: string;
  reporterUid: string;
  reporterName: string;
  targetType: 'post' | 'comment' | 'status' | 'business' | 'listing';
  targetId: string;
  targetOwnerId?: string;
  targetPreview: string;
  reason: CommunityReportReason;
  details?: string;
  status: CommunityReportStatus;
  moderatorNotes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SocialBlock {
  id: string;
  blockerUid: string;
  blockedOwnerUid: string;
  blockedBusinessName: string;
  createdAt?: unknown;
}

// ---------------------------------------------------------------------------
// REAL-TIME MESSAGING & BUSINESS GROUPS
// ---------------------------------------------------------------------------

export type ChatMessageType = 'text' | 'image' | 'document' | 'voice' | 'video';
export type ChatDeliveryStatusType = 'sending' | 'sent' | 'delivered' | 'read';
export type BusinessGroupMemberRole = 'admin' | 'member';
export type GroupInviteStatus = 'pending' | 'accepted' | 'declined' | 'revoked';

export interface MessagingProfile {
  uid: string;
  displayName: string;
  displayNameLower: string;
  photoUrl?: string;
  role: UserRole;
  businessName?: string;
  tagline?: string;
  country?: string;
  city?: string;
  industry?: string;
  services?: string;
  accountType?: 'business' | 'individual';
  followerCount?: number;
  isOnline: boolean;
  lastSeenAtIso: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DirectConversationParticipantSnapshot {
  uid: string;
  displayName: string;
  photoUrl?: string;
  businessName?: string;
  role?: UserRole;
}

export interface DirectConversation {
  id: string;
  participantUids: string[];
  participantProfiles: Record<string, DirectConversationParticipantSnapshot>;
  lastMessage: string;
  lastMessageType: ChatMessageType;
  lastSenderUid: string;
  lastMessageAtIso: string;
  unreadByUid: Record<string, number>;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ChatReplySnapshot {
  messageId: string;
  senderUid: string;
  senderName: string;
  messageType: ChatMessageType;
  preview: string;
}

export interface ChatSharedBusinessRef {
  entityType: 'product' | 'sale' | 'shipment' | 'debt';
  entityId: string;
  businessId: string;
  businessName: string;
  title: string;
  subtitle?: string;
  amountLabel?: string;
}

export interface ChatMessage {
  id: string;
  clientMessageId?: string;
  conversationId: string;
  scope: 'direct' | 'group';
  senderUid: string;
  senderName: string;
  senderPhotoUrl?: string;
  recipientUid?: string;
  messageType: ChatMessageType;
  text: string;
  mediaUrl?: string;
  mediaName?: string;
  mediaMimeType?: string;
  mediaSizeBytes?: number;
  voiceDurationSec?: number;
  replyTo?: ChatReplySnapshot;
  sharedBusinessRef?: ChatSharedBusinessRef;
  status: ChatDeliveryStatusType;
  deliveredAtIso?: string;
  readAtIso?: string;
  readByUids?: string[];
  isDeleted: boolean;
  pendingOffline?: boolean;
  offlineSyncStatus?: 'pending' | 'syncing' | 'failed';
  offlineAttemptCount?: number;
  offlineError?: string;
  localObjectUrl?: string;
  createdAtIso: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BusinessGroup {
  id: string;
  name: string;
  description: string;
  photoUrl?: string;
  businessId?: string;
  createdBy: string;
  creatorName: string;
  membersCount: number;
  adminCount: number;
  lastMessage: string;
  lastMessageType: ChatMessageType;
  lastSenderUid: string;
  lastSenderName: string;
  lastMessageAtIso: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BusinessGroupMember {
  uid: string;
  groupId: string;
  displayName: string;
  photoUrl?: string;
  businessName?: string;
  role: BusinessGroupMemberRole;
  addedByUid: string;
  lastReadAtIso?: string;
  joinedAt?: unknown;
  updatedAt?: unknown;
}

export interface GroupMembershipLink {
  id: string;
  groupId: string;
  uid: string;
  groupName: string;
  groupPhotoUrl?: string;
  role: BusinessGroupMemberRole;
  unreadCount: number;
  lastMessage: string;
  lastMessageType: ChatMessageType;
  lastMessageAtIso: string;
  joinedAtIso: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface GroupInvite {
  id: string;
  groupId: string;
  groupName: string;
  groupDescription?: string;
  groupPhotoUrl?: string;
  inviterUid: string;
  inviterName: string;
  inviteeUid: string;
  inviteeName: string;
  inviteePhotoUrl?: string;
  status: GroupInviteStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MessagingBlock {
  id: string;
  blockerUid: string;
  blockedUid: string;
  blockedName: string;
  createdAt?: unknown;
}

export interface MessagingReport {
  id: string;
  reporterUid: string;
  reporterName: string;
  targetUid?: string;
  targetType: 'user' | 'direct_message' | 'group_message' | 'group';
  targetId: string;
  conversationOrGroupId?: string;
  targetPreview: string;
  reason: CommunityReportReason;
  details?: string;
  status: CommunityReportStatus;
  moderatorNotes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type WhatsAppMessageStatus =
  | 'queued'
  | 'sent'
  | 'delivered'
  | 'read'
  | 'failed'
  | 'opted_out_blocked';

export type WhatsAppMilestoneKey =
  | 'shipment_created'
  | 'picked_up'
  | 'in_transit'
  | 'out_for_delivery'
  | 'delayed'
  | 'delivered';

export type WhatsAppMessageCategory =
  | 'tracking_link'
  | 'tracking_milestone'
  | 'receipt'
  | 'debt_reminder'
  | 'debt_payment_confirmation'
  | 'inventory_share'
  | 'connect_message'
  | 'inbound';

export interface WhatsAppMessageRecord {
  id: string;
  businessId: string;
  ownerId: string;
  category?: WhatsAppMessageCategory;
  direction?: 'outbound' | 'inbound';
  conversationId?: string;
  relatedEntityType?: 'shipment' | 'sale' | 'debt' | 'inventory' | 'conversation';
  relatedEntityId?: string;
  shipmentId?: string;
  trackingCode?: string;
  milestone?: WhatsAppMilestoneKey;
  recipientName?: string;
  recipientPhoneE164: string;
  recipientPhoneHash: string;
  templateName: string;
  messageType: 'template' | 'text' | 'document' | 'image';
  bodyText?: string;
  mediaUrl?: string;
  mediaType?: 'document' | 'image' | 'audio' | 'video';
  mediaId?: string;
  filename?: string;
  receiptNumber?: string;
  amountLabel?: string;
  wamid?: string;
  status: WhatsAppMessageStatus;
  consentGranted: boolean;
  withinServiceWindow?: boolean;
  sentByUid: string;
  publicUrl?: string;
  retryCount?: number;
  errorCode?: string;
  errorMessage?: string;
  createdAtIso: string;
  updatedAtIso: string;
  deliveredAtIso?: string;
  readAtIso?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WhatsAppConversationRecord {
  id: string;
  businessId: string;
  ownerId: string;
  customerPhoneE164: string;
  customerPhoneHash: string;
  customerName: string;
  optedOut: boolean;
  lastInboundAtIso?: string;
  lastMessageAtIso: string;
  lastMessagePreview: string;
  lastDirection: 'outbound' | 'inbound';
  lastCategory?: WhatsAppMessageCategory;
  lastStatus?: WhatsAppMessageStatus;
  unreadCount: number;
  linkedCustomerId?: string;
  updatedAtIso: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WhatsAppContactRecord {
  id: string;
  businessId?: string;
  ownerId?: string;
  phoneE164: string;
  phoneHash: string;
  customerName?: string;
  optedOut: boolean;
  optedOutAtIso?: string;
  optedOutReason?: string;
  lastInboundAtIso?: string;
  updatedAtIso: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WhatsAppConfigStatus {
  /** True when outgoing sending credentials (access token + phone number ID) are present. */
  configured: boolean;
  sendingConfigured: boolean;
  businessAccountConfigured: boolean;
  webhookConfigured: boolean;
  webhookVerifyConfigured: boolean;
  signatureVerificationConfigured: boolean;
  apiVersion: string;
  missingVars: string[];
  missingSendingVars: string[];
  missingWebhookVars: string[];
  webhookPath: string;
  /** True when WhatsApp is temporarily restricted strictly to shipment tracking links. */
  trackingOnlyMode?: boolean;
  generalMessagingEnabled?: boolean;
  variables: {
    WHATSAPP_ACCESS_TOKEN: boolean;
    WHATSAPP_PHONE_NUMBER_ID: boolean;
    WHATSAPP_BUSINESS_ACCOUNT_ID: boolean;
    WHATSAPP_APP_SECRET: boolean;
    WHATSAPP_WEBHOOK_VERIFY_TOKEN: boolean;
  };
}

export interface WhatsAppDiagnosticsResponse extends WhatsAppConfigStatus {
  ok: boolean;
  checkedAtIso: string;
  runtime: {
    isVercel: boolean;
    vercelEnv: string;
    nodeEnv: string;
    region: string;
  };
  caseMismatchHints: string[];
}

export interface ReferralRecord {
  id: string;
  referrerUid: string;
  referredUid: string;
  referralCode: string;
  status: 'signed_up' | 'business_created';
  businessCreated: boolean;
  businessId?: string;
  referredDisplayName?: string;
  createdAtIso: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

// ---------------------------------------------------------------------------
// CENTRAL MEDIA SYSTEM (CLOUDINARY + REFERENCE COUNTING) & MUTUAL CONNECT
// ---------------------------------------------------------------------------

export type MediaAssetEntityType =
  | 'user_avatar'
  | 'business_logo'
  | 'business_cover'
  | 'social_post'
  | 'social_status'
  | 'marketplace_listing'
  | 'chat_message';

export interface MediaAssetReference {
  entityType: MediaAssetEntityType;
  entityId: string;
}

export interface MediaAssetRecord {
  id: string;
  publicId: string;
  url: string;
  resourceType: 'image' | 'video' | 'raw';
  scope: string;
  ownerId: string;
  businessId?: string;
  mimeType?: string;
  sizeBytes: number;
  refCount: number;
  references: MediaAssetReference[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type ConnectRequestStatus = 'pending' | 'accepted' | 'declined';

export interface ConnectRequestRecord {
  id: string;
  participantUids: string[];
  requesterUid: string;
  requesterName: string;
  requesterPhotoUrl?: string;
  requesterBusinessName?: string;
  recipientUid: string;
  recipientName: string;
  recipientPhotoUrl?: string;
  recipientBusinessName?: string;
  status: ConnectRequestStatus;
  note?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

// ---------------------------------------------------------------------------
// UNIFIED WHATSAPP & SMS COMMUNICATION SYSTEM
// ---------------------------------------------------------------------------

export type CommunicationChannel = 'whatsapp' | 'sms';

export type CommunicationDeliveryMode =
  | 'whatsapp_only'
  | 'sms_only'
  | 'whatsapp_first_sms_fallback'
  | 'both';

export type CommunicationCategory =
  | 'sale_receipt'
  | 'receipt_correction'
  | 'payment_confirmation'
  | 'debt_created'
  | 'debt_reminder'
  | 'debt_payment_confirmation'
  | 'inventory_share'
  | 'scan_orodha_share'
  | 'marketplace_order_new'
  | 'marketplace_order_status'
  | 'tracking_link'
  | 'tracking_milestone'
  | 'connect_message'
  | 'new_customer'
  | 'business_announcement'
  | 'promotional_update'
  | 'business_event';

export type CommunicationMessageStatus =
  | 'queued'
  | 'pending'
  | 'sent'
  | 'delivered'
  | 'read'
  | 'failed'
  | 'opted_out_blocked';

export type SmsProviderKey = 'beem' | 'africastalking' | 'twilio' | 'none';

export interface CommunicationMessageRecord {
  id: string;
  businessId: string;
  ownerId: string;
  createdBy: string;
  channel: CommunicationChannel;
  deliveryMode: CommunicationDeliveryMode;
  fallbackUsed?: boolean;
  fallbackFromLogId?: string;
  provider: 'meta_whatsapp_cloud' | 'beem' | 'africastalking' | 'twilio' | 'none';
  category: CommunicationCategory;
  isPromotional?: boolean;
  recipientPhoneE164: string;
  recipientPhoneMasked?: string;
  recipientPhoneHash: string;
  recipientName?: string;
  bodyText: string;
  segments?: number;
  encoding?: 'gsm7' | 'ucs2';
  costAmount?: number;
  costCurrency?: string;
  status: CommunicationMessageStatus;
  providerMessageId?: string;
  conversationId?: string;
  whatsappMessageId?: string;
  templateName?: string;
  withinServiceWindow?: boolean;
  pdfAttached?: boolean;
  relatedEntityType?: string;
  relatedEntityId?: string;
  consentGranted: boolean;
  idempotencyKey?: string;
  errorCode?: string;
  errorMessage?: string;
  retryCount: number;
  language?: string;
  sentAtIso?: string;
  deliveredAtIso?: string;
  readAtIso?: string;
  failedAtIso?: string;
  createdAtIso: string;
  updatedAtIso: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CustomerCommunicationPreference {
  id: string;
  businessId: string;
  ownerId: string;
  phoneE164: string;
  phoneMasked?: string;
  phoneHash: string;
  customerId?: string;
  customerName?: string;
  preferredChannel: 'whatsapp' | 'sms' | 'both';
  allowTransactional: boolean;
  allowPromotional: boolean;
  whatsappOptedOut: boolean;
  smsOptedOut: boolean;
  optOutReason?: string;
  updatedBy?: string;
  createdAtIso: string;
  updatedAtIso: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BusinessCommunicationSettings {
  id: string;
  businessId: string;
  ownerId: string;
  defaultDeliveryMode: CommunicationDeliveryMode;
  enableSmsFallback: boolean;
  autoSendReceipts: boolean;
  autoSendDebtAlerts: boolean;
  autoSendOrderUpdates: boolean;
  autoSendTrackingLinks: boolean;
  smsSenderIdLabel?: string;
  updatedBy?: string;
  createdAtIso: string;
  updatedAtIso: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SmsConfigStatus {
  configured: boolean;
  disabled?: boolean;
  activeProvider: SmsProviderKey;
  availableProviders: SmsProviderKey[];
  senderId?: string;
  webhookSecretConfigured: boolean;
  missingVars: string[];
  mode: 'live' | 'sandbox' | 'unconfigured';
}

export interface CommunicationConfigStatus {
  whatsapp: WhatsAppConfigStatus;
  sms: SmsConfigStatus;
  unifiedReady: boolean;
}

export interface CommunicationDashboardStats {
  totalSent: number;
  whatsappCount: number;
  smsCount: number;
  deliveredCount: number;
  readCount: number;
  failedCount: number;
  pendingCount: number;
  optedOutBlockedCount: number;
  fallbackUsedCount: number;
  totalSegments: number;
  costByCurrency: Record<string, number>;
  byCategory: Record<string, number>;
  recentTotal24h: number;
}

// ---------------------------------------------------------------------------
// EAST AFRICA LOGISTICS & STRUCTURED LOCATION SYSTEM (NEXORA TRACK)
// ---------------------------------------------------------------------------

export type DeliveryScopeTypeRef =
  | 'same_city'
  | 'same_region'
  | 'inter_district'
  | 'inter_regional'
  | 'cross_border'
  | 'international';

export interface StructuredLocationRef {
  countryCode: string;
  countryName: string;
  region: string;
  district?: string;
  city?: string;
  ward?: string;
  street?: string;
  isManualEntry?: boolean;
  lat?: number;
  lng?: number;
}

export type LogisticsHubType =
  | 'local_depot'
  | 'regional_hub'
  | 'border_gateway'
  | 'port_hub'
  | 'airport_hub';

export interface LogisticsHubRecord {
  id: string;
  name: string;
  code: string;
  countryCode: string;
  countryName: string;
  region: string;
  district?: string;
  city: string;
  address?: string;
  hubType: LogisticsHubType;
  supportedCorridors?: string[];
  lat?: number;
  lng?: number;
  phone?: string;
  active: boolean;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CustomLocationRecord {
  id: string;
  countryCode: string;
  countryName?: string;
  region: string;
  district?: string;
  city?: string;
  ward?: string;
  lat?: number;
  lng?: number;
  active: boolean;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AuthorizedTransportCompanyRecord {
  id: string;
  name: string;
  code: string;
  countryCodes: string[];
  licenseNumber?: string;
  contactEmail?: string;
  contactPhone?: string;
  websiteUrl?: string;
  serviceTypes?: DeliveryScopeTypeRef[];
  status: 'active' | 'suspended' | 'pending_review';
  notes?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}



