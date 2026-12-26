export type DashboardShortcutId =
  | 'sales'
  | 'inventory'
  | 'debts'
  | 'expenses'
  | 'income'
  | 'purchases'
  | 'tracking'
  | 'customers'
  | 'suppliers'
  | 'agriculture'
  | 'company'
  | 'branches'
  | 'team'
  | 'reports'
  | 'ai';

export interface DashboardPreferences {
  showIndustryOverview: boolean;
  customShortcuts: DashboardShortcutId[] | null;
}

export const ALL_DASHBOARD_SHORTCUTS: readonly DashboardShortcutId[] = [
  'sales',
  'inventory',
  'debts',
  'expenses',
  'income',
  'purchases',
  'tracking',
  'customers',
  'suppliers',
  'agriculture',
  'company',
  'branches',
  'team',
  'reports',
  'ai',
] as const;

export const DEFAULT_DASHBOARD_PREFERENCES: DashboardPreferences = {
  showIndustryOverview: true,
  customShortcuts: null,
};

function getPrefKey(uid: string | undefined, businessId: string | undefined): string | null {
  if (!uid || !businessId) return null;
  return `nexora_dash_prefs_v1_${uid}_${businessId}`;
}

export function loadDashboardPreferences(
  uid: string | undefined,
  businessId: string | undefined,
): DashboardPreferences {
  const key = getPrefKey(uid, businessId);
  if (!key || typeof window === 'undefined') return DEFAULT_DASHBOARD_PREFERENCES;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return DEFAULT_DASHBOARD_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<DashboardPreferences>;
    const validShortcuts = Array.isArray(parsed.customShortcuts)
      ? parsed.customShortcuts.filter((id): id is DashboardShortcutId =>
          ALL_DASHBOARD_SHORTCUTS.includes(id as DashboardShortcutId),
        )
      : null;
    return {
      showIndustryOverview:
        typeof parsed.showIndustryOverview === 'boolean' ? parsed.showIndustryOverview : true,
      customShortcuts: validShortcuts && validShortcuts.length > 0 ? validShortcuts : null,
    };
  } catch {
    return DEFAULT_DASHBOARD_PREFERENCES;
  }
}

export function saveDashboardPreferences(
  uid: string | undefined,
  businessId: string | undefined,
  prefs: DashboardPreferences,
): void {
  const key = getPrefKey(uid, businessId);
  if (!key || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(prefs));
  } catch {
    // Non-blocking UI preference persistence
  }
}
