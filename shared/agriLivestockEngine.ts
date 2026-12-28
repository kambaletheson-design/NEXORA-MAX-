import { computeDaysUntilDate } from './expiryEngine';

export const AGRI_SELLER_ROLE_TYPES = [
  'crop_farmer',
  'livestock_keeper',
  'input_supplier',
  'produce_wholesaler',
  'retail_trader',
  'livestock_trader',
  'transport_logistics',
] as const;

export type AgriSellerRoleType = (typeof AGRI_SELLER_ROLE_TYPES)[number];

export const EAST_AFRICA_MARKETS = [
  { code: 'TZ', name: 'Tanzania', currency: 'TZS', regions: ['Dar es Salaam', 'Arusha', 'Mwanza', 'Dodoma', 'Mbeya', 'Morogoro', 'Kilimanjaro', 'Tanga', 'Iringa', 'Ruvuma', 'Tabora', 'Kagera'] },
  { code: 'KE', name: 'Kenya', currency: 'KES', regions: ['Nairobi', 'Mombasa', 'Nakuru', 'Kisumu', 'Eldoret', 'Kiambu', 'Meru', 'Machakos', 'Nyeri'] },
  { code: 'UG', name: 'Uganda', currency: 'UGX', regions: ['Kampala', 'Wakiso', 'Mbarara', 'Jinja', 'Gulu', 'Mbale', 'Masaka'] },
  { code: 'RW', name: 'Rwanda', currency: 'RWF', regions: ['Kigali', 'Northern', 'Southern', 'Eastern', 'Western'] },
  { code: 'BI', name: 'Burundi', currency: 'BIF', regions: ['Bujumbura', 'Gitega', 'Ngozi', 'Muyinga'] },
  { code: 'CD', name: 'DR Congo', currency: 'CDF', regions: ['Kinshasa', 'Goma', 'Lubumbashi', 'Bukavu'] },
  { code: 'SS', name: 'South Sudan', currency: 'SSP', regions: ['Juba', 'Wau', 'Malakal'] },
  { code: 'ET', name: 'Ethiopia', currency: 'USD', regions: ['Addis Ababa', 'Oromia', 'Amhara', 'Tigray', 'SNNPR'] },
  { code: 'SO', name: 'Somalia', currency: 'SOS', regions: ['Mogadishu', 'Hargeisa', 'Kismayo', 'Garowe'] },
] as const;

export const LIVESTOCK_SPECIES = [
  'cattle',
  'goats',
  'sheep',
  'poultry',
  'pigs',
  'dairy',
  'other',
] as const;

export type LivestockSpecies = (typeof LIVESTOCK_SPECIES)[number];

export const LIVESTOCK_HEALTH_STATUSES = [
  'healthy',
  'monitoring',
  'treatment',
  'vet_required',
] as const;

export type LivestockHealthStatus = (typeof LIVESTOCK_HEALTH_STATUSES)[number];

export interface LivestockRecord {
  id: string;
  businessId: string;
  ownerId: string;
  createdBy: string;
  name: string;
  species: LivestockSpecies;
  breed?: string;
  count: number;
  tagOrBatch?: string;
  feedingPlan?: string;
  healthStatus: LivestockHealthStatus;
  vaccinationDueDate?: string;
  nextVetVisitDate?: string;
  breedingNotes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface LivestockAlertItem {
  recordId: string;
  name: string;
  species: LivestockSpecies;
  kind: 'vaccination_overdue' | 'vaccination_due_soon' | 'vet_visit_due' | 'vet_required';
  dateIso?: string;
  daysRemaining: number | null;
}

export function computeLivestockAlerts(
  records: LivestockRecord[],
  todayIso: string,
  upcomingWindowDays = 14,
): LivestockAlertItem[] {
  const alerts: LivestockAlertItem[] = [];
  for (const r of records) {
    if (r.healthStatus === 'vet_required') {
      alerts.push({
        recordId: r.id,
        name: r.name,
        species: r.species,
        kind: 'vet_required',
        daysRemaining: null,
      });
    }

    const vaxDays = computeDaysUntilDate(r.vaccinationDueDate, todayIso);
    if (vaxDays !== null) {
      if (vaxDays < 0) {
        alerts.push({
          recordId: r.id,
          name: r.name,
          species: r.species,
          kind: 'vaccination_overdue',
          dateIso: r.vaccinationDueDate,
          daysRemaining: vaxDays,
        });
      } else if (vaxDays <= upcomingWindowDays) {
        alerts.push({
          recordId: r.id,
          name: r.name,
          species: r.species,
          kind: 'vaccination_due_soon',
          dateIso: r.vaccinationDueDate,
          daysRemaining: vaxDays,
        });
      }
    }

    const vetDays = computeDaysUntilDate(r.nextVetVisitDate, todayIso);
    if (vetDays !== null && vetDays <= upcomingWindowDays) {
      alerts.push({
        recordId: r.id,
        name: r.name,
        species: r.species,
        kind: 'vet_visit_due',
        dateIso: r.nextVetVisitDate,
        daysRemaining: vetDays,
      });
    }
  }

  return alerts.sort((a, b) => {
    const rank = (k: LivestockAlertItem['kind']) =>
      k === 'vet_required'
        ? 0
        : k === 'vaccination_overdue'
          ? 1
          : k === 'vaccination_due_soon'
            ? 2
            : 3;
    const diff = rank(a.kind) - rank(b.kind);
    if (diff !== 0) return diff;
    return (a.daysRemaining ?? 999) - (b.daysRemaining ?? 999);
  });
}

export function normalizeListingFingerprint(title: string, category: string, unit: string): string {
  return `${title}|${category}|${unit}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function findPossibleDuplicateListing<
  T extends { id: string; businessId: string; title: string; category: string; unit: string; status: string },
>(
  existingListings: T[],
  candidate: { businessId: string; title: string; category: string; unit: string; excludeId?: string },
): T | null {
  const target = normalizeListingFingerprint(candidate.title, candidate.category, candidate.unit);
  if (target.length < 4) return null;
  for (const l of existingListings) {
    if (l.businessId !== candidate.businessId) continue;
    if (candidate.excludeId && l.id === candidate.excludeId) continue;
    if (l.status !== 'active') continue;
    const fp = normalizeListingFingerprint(l.title, l.category, l.unit);
    if (fp === target) return l;
  }
  return null;
}

export function detectBusinessSector(
  businessCategory?: string | null,
  industry?: string | null,
): 'agriculture' | 'livestock' | 'business' {
  const text = `${businessCategory || ''} ${industry || ''}`.toLowerCase();
  if (/livestock|poultry|dairy|cattle|goat|animal|vet|ufugaji|mifugo/.test(text)) {
    return 'livestock';
  }
  if (/agri|farm|crop|kilimo|produce|seed|grain|harvest/.test(text)) {
    return 'agriculture';
  }
  return 'business';
}

export function buildMultiSectorAiPromptRules(sector: 'agriculture' | 'livestock' | 'business'): string[] {
  const common = [
    'MULTI-SECTOR INTELLIGENCE (AGRICULTURE, LIVESTOCK & BUSINESS):',
    'Tailor your advice naturally to the user’s registered business category/sector while accurately answering questions across Agriculture, Livestock & Animal Farming, and Business Management.',
    '1. AGRICULTURE: Provide practical crop management, planting/harvest schedules, soil & irrigation guidance, and harvest-to-market planning (linking to NEXORA AGRI CONNECT). For plant-health photos or symptoms, describe visible signs objectively and suggest safe agronomic next steps — avoid guaranteeing a diagnosis from a single photo. When asked about local weather, state clearly if live weather data is not connected in the current request and never invent forecasts.',
    '2. LIVESTOCK & ANIMAL FARMING: Provide feeding, housing, breeding, farm record management, vaccination scheduling, and general animal-health guidance. When a user shares symptoms or images, list possible warning signs cautiously and ALWAYS recommend consulting a qualified veterinarian promptly for serious, worsening, contagious, or uncertain cases. Never prescribe restricted veterinary drug dosages from a photo.',
    '3. BUSINESS MANAGEMENT: When asked "How is my business doing?" (or equivalents in Swahili/French), retrieve and summarize strictly the user’s authorized Firebase records (sales, expenses, inventory, debts, profit, expiry alerts, farm/crop/livestock records). Never invent sales, profit, stock, expenses, expiry dates, or GPS coordinates. Clearly disclose any unavailable/restricted data sections based on userId, businessId, companyId, branchId, and role permissions.',
  ];
  if (sector === 'agriculture') {
    common.push('PRIMARY REGISTERED SECTOR: Agriculture / Crop Farming — prioritize practical farm, crop, harvest, expiry, and market insights.');
  } else if (sector === 'livestock') {
    common.push('PRIMARY REGISTERED SECTOR: Livestock & Animal Farming — prioritize herd care, feeding, vaccinations, vet reminders, breeding records, and veterinary safety.');
  }
  return common;
}
