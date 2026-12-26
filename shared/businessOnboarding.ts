export type BusinessCategoryId =
  | 'retail_shop'
  | 'supermarket'
  | 'restaurant_hotel'
  | 'fashion_clothing'
  | 'transport_logistics'
  | 'professional_services'
  | 'manufacturing_industry'
  | 'agriculture'
  | 'wholesale_distribution'
  | 'construction_real_estate'
  | 'technology_it'
  | 'healthcare'
  | 'education'
  | 'other';

export type BusinessStructureId =
  | 'individual'
  | 'registered_company'
  | 'enterprise_multi_branch';

export type DashboardProfileKey =
  | 'retail'
  | 'restaurant'
  | 'transport'
  | 'services'
  | 'operations';

export type DashboardHeroModuleId =
  | 'business'
  | 'sales'
  | 'inventory'
  | 'debts'
  | 'tracking'
  | 'messages';

export type QuickFocusLinkId =
  | 'sales'
  | 'inventory'
  | 'debts'
  | 'expenses'
  | 'tracking'
  | 'customers'
  | 'company'
  | 'branches'
  | 'team'
  | 'reports';

export interface BusinessCategoryOption {
  id: BusinessCategoryId;
  defaultIndustry: string;
  labelKey: string;
  profile: DashboardProfileKey;
  recommendedCardOrder: readonly DashboardHeroModuleId[];
  focusLinkIds: readonly QuickFocusLinkId[];
}

export interface BusinessStructureOption {
  id: BusinessStructureId;
  entityType: 'individual' | 'company';
  labelKey: string;
  descriptionKey: string;
  highlightsKey: string;
  isCompanyWorkspace: boolean;
  isMultiBranch: boolean;
  postOnboardingRoute: '/dashboard' | '/company';
}

export const BUSINESS_CATEGORY_IDS: readonly BusinessCategoryId[] = [
  'retail_shop',
  'supermarket',
  'restaurant_hotel',
  'fashion_clothing',
  'transport_logistics',
  'professional_services',
  'manufacturing_industry',
  'agriculture',
  'wholesale_distribution',
  'construction_real_estate',
  'technology_it',
  'healthcare',
  'education',
  'other',
] as const;

export const BUSINESS_STRUCTURE_IDS: readonly BusinessStructureId[] = [
  'individual',
  'registered_company',
  'enterprise_multi_branch',
] as const;

export const DEFAULT_CARD_ORDER: readonly DashboardHeroModuleId[] = [
  'business',
  'sales',
  'inventory',
  'debts',
  'tracking',
  'messages',
] as const;

export const BUSINESS_CATEGORIES: readonly BusinessCategoryOption[] = [
  {
    id: 'retail_shop',
    defaultIndustry: 'Retail Shop',
    labelKey: 'onboarding.categories.retail_shop',
    profile: 'retail',
    recommendedCardOrder: ['business', 'sales', 'inventory', 'debts', 'tracking', 'messages'],
    focusLinkIds: ['sales', 'inventory', 'debts', 'expenses'],
  },
  {
    id: 'supermarket',
    defaultIndustry: 'Supermarket',
    labelKey: 'onboarding.categories.supermarket',
    profile: 'retail',
    recommendedCardOrder: ['business', 'sales', 'inventory', 'debts', 'tracking', 'messages'],
    focusLinkIds: ['sales', 'inventory', 'debts', 'expenses'],
  },
  {
    id: 'restaurant_hotel',
    defaultIndustry: 'Restaurant and Hotel',
    labelKey: 'onboarding.categories.restaurant_hotel',
    profile: 'restaurant',
    recommendedCardOrder: ['business', 'sales', 'inventory', 'debts', 'messages', 'tracking'],
    focusLinkIds: ['sales', 'inventory', 'expenses', 'customers'],
  },
  {
    id: 'fashion_clothing',
    defaultIndustry: 'Fashion and Clothing',
    labelKey: 'onboarding.categories.fashion_clothing',
    profile: 'retail',
    recommendedCardOrder: ['business', 'sales', 'inventory', 'debts', 'messages', 'tracking'],
    focusLinkIds: ['sales', 'inventory', 'debts', 'expenses'],
  },
  {
    id: 'transport_logistics',
    defaultIndustry: 'Transport and Logistics',
    labelKey: 'onboarding.categories.transport_logistics',
    profile: 'transport',
    recommendedCardOrder: ['tracking', 'business', 'sales', 'debts', 'messages', 'inventory'],
    focusLinkIds: ['tracking', 'sales', 'debts', 'expenses'],
  },
  {
    id: 'professional_services',
    defaultIndustry: 'Professional Services',
    labelKey: 'onboarding.categories.professional_services',
    profile: 'services',
    recommendedCardOrder: ['business', 'sales', 'debts', 'messages', 'inventory', 'tracking'],
    focusLinkIds: ['customers', 'sales', 'debts', 'expenses'],
  },
  {
    id: 'manufacturing_industry',
    defaultIndustry: 'Manufacturing and Industry',
    labelKey: 'onboarding.categories.manufacturing_industry',
    profile: 'operations',
    recommendedCardOrder: ['business', 'inventory', 'sales', 'debts', 'tracking', 'messages'],
    focusLinkIds: ['inventory', 'sales', 'expenses', 'reports'],
  },
  {
    id: 'agriculture',
    defaultIndustry: 'Agriculture',
    labelKey: 'onboarding.categories.agriculture',
    profile: 'operations',
    recommendedCardOrder: ['business', 'inventory', 'sales', 'tracking', 'debts', 'messages'],
    focusLinkIds: ['inventory', 'sales', 'tracking', 'expenses'],
  },
  {
    id: 'wholesale_distribution',
    defaultIndustry: 'Wholesale and Distribution',
    labelKey: 'onboarding.categories.wholesale_distribution',
    profile: 'retail',
    recommendedCardOrder: ['business', 'sales', 'inventory', 'debts', 'tracking', 'messages'],
    focusLinkIds: ['sales', 'inventory', 'debts', 'tracking'],
  },
  {
    id: 'construction_real_estate',
    defaultIndustry: 'Construction and Real Estate',
    labelKey: 'onboarding.categories.construction_real_estate',
    profile: 'operations',
    recommendedCardOrder: ['business', 'debts', 'sales', 'inventory', 'tracking', 'messages'],
    focusLinkIds: ['customers', 'sales', 'debts', 'expenses'],
  },
  {
    id: 'technology_it',
    defaultIndustry: 'Technology and IT',
    labelKey: 'onboarding.categories.technology_it',
    profile: 'services',
    recommendedCardOrder: ['business', 'sales', 'debts', 'messages', 'inventory', 'tracking'],
    focusLinkIds: ['customers', 'sales', 'expenses', 'reports'],
  },
  {
    id: 'healthcare',
    defaultIndustry: 'Healthcare',
    labelKey: 'onboarding.categories.healthcare',
    profile: 'services',
    recommendedCardOrder: ['business', 'inventory', 'sales', 'debts', 'messages', 'tracking'],
    focusLinkIds: ['customers', 'inventory', 'sales', 'expenses'],
  },
  {
    id: 'education',
    defaultIndustry: 'Education',
    labelKey: 'onboarding.categories.education',
    profile: 'services',
    recommendedCardOrder: ['business', 'sales', 'debts', 'messages', 'inventory', 'tracking'],
    focusLinkIds: ['customers', 'sales', 'debts', 'expenses'],
  },
  {
    id: 'other',
    defaultIndustry: 'Other',
    labelKey: 'onboarding.categories.other',
    profile: 'operations',
    recommendedCardOrder: DEFAULT_CARD_ORDER,
    focusLinkIds: ['sales', 'inventory', 'debts', 'expenses'],
  },
] as const;

export const BUSINESS_STRUCTURES: readonly BusinessStructureOption[] = [
  {
    id: 'individual',
    entityType: 'individual',
    labelKey: 'onboarding.structures.individual.title',
    descriptionKey: 'onboarding.structures.individual.description',
    highlightsKey: 'onboarding.structures.individual.highlights',
    isCompanyWorkspace: false,
    isMultiBranch: false,
    postOnboardingRoute: '/dashboard',
  },
  {
    id: 'registered_company',
    entityType: 'company',
    labelKey: 'onboarding.structures.registered_company.title',
    descriptionKey: 'onboarding.structures.registered_company.description',
    highlightsKey: 'onboarding.structures.registered_company.highlights',
    isCompanyWorkspace: true,
    isMultiBranch: false,
    postOnboardingRoute: '/company',
  },
  {
    id: 'enterprise_multi_branch',
    entityType: 'company',
    labelKey: 'onboarding.structures.enterprise_multi_branch.title',
    descriptionKey: 'onboarding.structures.enterprise_multi_branch.description',
    highlightsKey: 'onboarding.structures.enterprise_multi_branch.highlights',
    isCompanyWorkspace: true,
    isMultiBranch: true,
    postOnboardingRoute: '/company',
  },
] as const;

const CATEGORY_MAP = new Map<BusinessCategoryId, BusinessCategoryOption>(
  BUSINESS_CATEGORIES.map((c) => [c.id, c]),
);

const STRUCTURE_MAP = new Map<BusinessStructureId, BusinessStructureOption>(
  BUSINESS_STRUCTURES.map((s) => [s.id, s]),
);

export function isBusinessCategoryId(value: unknown): value is BusinessCategoryId {
  return typeof value === 'string' && CATEGORY_MAP.has(value as BusinessCategoryId);
}

export function isBusinessStructureId(value: unknown): value is BusinessStructureId {
  return typeof value === 'string' && STRUCTURE_MAP.has(value as BusinessStructureId);
}

export function getBusinessCategoryOption(id: BusinessCategoryId): BusinessCategoryOption {
  return CATEGORY_MAP.get(id) ?? CATEGORY_MAP.get('other')!;
}

export function getBusinessStructureOption(id: BusinessStructureId): BusinessStructureOption {
  return STRUCTURE_MAP.get(id) ?? STRUCTURE_MAP.get('individual')!;
}

export function mapStructureToEntityType(structure: BusinessStructureId): 'individual' | 'company' {
  return getBusinessStructureOption(structure).entityType;
}

export function getPostOnboardingRoute(structure: BusinessStructureId): '/dashboard' | '/company' {
  return getBusinessStructureOption(structure).postOnboardingRoute;
}

export function resolveIndustryLabel(
  category: BusinessCategoryId,
  customBusinessType?: string,
): string {
  if (category === 'other') {
    const trimmed = (customBusinessType || '').trim();
    if (trimmed.length >= 2) {
      return trimmed.slice(0, 80);
    }
    return 'Other';
  }
  return getBusinessCategoryOption(category).defaultIndustry;
}

export function resolveBusinessCategoryFromData(input?: {
  businessCategory?: string | null;
  industry?: string | null;
}): BusinessCategoryId | null {
  if (!input) return null;
  if (isBusinessCategoryId(input.businessCategory)) {
    return input.businessCategory;
  }
  const normalized = (input.industry || '').trim().toLowerCase();
  if (!normalized) return null;

  for (const cat of BUSINESS_CATEGORIES) {
    if (cat.id !== 'other' && cat.defaultIndustry.toLowerCase() === normalized) {
      return cat.id;
    }
  }
  if (normalized.includes('supermarket') || normalized.includes('grocery')) return 'supermarket';
  if (normalized.includes('restaurant') || normalized.includes('hotel') || normalized.includes('hospitality') || normalized.includes('food')) {
    return 'restaurant_hotel';
  }
  if (normalized.includes('fashion') || normalized.includes('clothing') || normalized.includes('apparel')) {
    return 'fashion_clothing';
  }
  if (normalized.includes('transport') || normalized.includes('logistics') || normalized.includes('delivery') || normalized.includes('cargo')) {
    return 'transport_logistics';
  }
  if (normalized.includes('wholesale') || normalized.includes('distribution')) {
    return 'wholesale_distribution';
  }
  if (normalized.includes('retail') || normalized.includes('shop') || normalized.includes('store') || normalized.includes('duka')) {
    return 'retail_shop';
  }
  if (normalized.includes('manufactur') || normalized.includes('factory') || normalized.includes('industry')) {
    return 'manufacturing_industry';
  }
  if (normalized.includes('agri') || normalized.includes('farm')) return 'agriculture';
  if (normalized.includes('construct') || normalized.includes('real estate') || normalized.includes('property')) {
    return 'construction_real_estate';
  }
  if (normalized.includes('tech') || normalized.includes('software') || normalized === 'it') {
    return 'technology_it';
  }
  if (normalized.includes('health') || normalized.includes('clinic') || normalized.includes('pharmac') || normalized.includes('medical')) {
    return 'healthcare';
  }
  if (normalized.includes('educat') || normalized.includes('school') || normalized.includes('academy') || normalized.includes('training')) {
    return 'education';
  }
  if (normalized.includes('service') || normalized.includes('consult')) {
    return 'professional_services';
  }
  return null;
}

export function resolveBusinessStructureFromData(input?: {
  businessStructure?: string | null;
  businessEntityType?: string | null;
}): BusinessStructureId {
  if (isBusinessStructureId(input?.businessStructure)) {
    return input!.businessStructure;
  }
  if (input?.businessEntityType === 'company') {
    return 'registered_company';
  }
  return 'individual';
}

export interface DashboardPersonalization {
  categoryId: BusinessCategoryId | null;
  structureId: BusinessStructureId;
  profile: DashboardProfileKey;
  cardOrder: readonly DashboardHeroModuleId[];
  focusLinkIds: readonly QuickFocusLinkId[];
  highlightCompanyManagement: boolean;
  isMultiBranch: boolean;
  /** True only when user explicitly selected a category or industry matches a known non-default profile. */
  hasPersonalizedFocus: boolean;
}

export function getDashboardPersonalization(business?: {
  businessCategory?: string | null;
  customBusinessType?: string | null;
  businessStructure?: string | null;
  businessEntityType?: string | null;
  industry?: string | null;
} | null): DashboardPersonalization {
  const structureId = resolveBusinessStructureFromData(business ?? undefined);
  const structureOpt = getBusinessStructureOption(structureId);
  const categoryId = resolveBusinessCategoryFromData(business ?? undefined);

  if (!categoryId) {
    return {
      categoryId: null,
      structureId,
      profile: 'operations',
      cardOrder: DEFAULT_CARD_ORDER,
      focusLinkIds: structureOpt.isCompanyWorkspace
        ? ['company', 'branches', 'team', 'reports']
        : ['sales', 'inventory', 'debts', 'expenses'],
      highlightCompanyManagement: structureOpt.isCompanyWorkspace,
      isMultiBranch: structureOpt.isMultiBranch,
      hasPersonalizedFocus: structureOpt.isCompanyWorkspace,
    };
  }

  const categoryOpt = getBusinessCategoryOption(categoryId);
  const focusLinkIds: readonly QuickFocusLinkId[] = structureOpt.isCompanyWorkspace
    ? ['company', 'branches', 'team', 'reports']
    : categoryOpt.focusLinkIds;

  return {
    categoryId,
    structureId,
    profile: categoryOpt.profile,
    cardOrder: categoryOpt.recommendedCardOrder,
    focusLinkIds,
    highlightCompanyManagement: structureOpt.isCompanyWorkspace,
    isMultiBranch: structureOpt.isMultiBranch,
    hasPersonalizedFocus: true,
  };
}

export function validateCategoryStep(
  category: BusinessCategoryId | '',
  customBusinessType: string,
): { valid: boolean; reason?: 'category_required' | 'custom_type_required' } {
  if (!category || !isBusinessCategoryId(category)) {
    return { valid: false, reason: 'category_required' };
  }
  if (category === 'other' && customBusinessType.trim().length < 2) {
    return { valid: false, reason: 'custom_type_required' };
  }
  return { valid: true };
}

export function validateStructureStep(
  structure: BusinessStructureId | '',
): { valid: boolean; reason?: 'structure_required' } {
  if (!structure || !isBusinessStructureId(structure)) {
    return { valid: false, reason: 'structure_required' };
  }
  return { valid: true };
}
