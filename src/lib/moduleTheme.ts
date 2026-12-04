export type ModuleKey =
  | 'dashboard'
  | 'sales'
  | 'inventory'
  | 'tracking'
  | 'finance'
  | 'debts'
  | 'reports'
  | 'ai'
  | 'customers'
  | 'settings'
  | 'marketplace'
  | 'social'
  | 'messages'
  | 'agriculture'
  | 'admin';

export interface ModuleThemeConfig {
  key: ModuleKey;
  /** Primary requested brand/module hex color */
  hex: string;
  /** Secondary paired hex for charts and dual-tone accents */
  secondaryHex: string;
  /** Subtle top accent gradient bar */
  topBarClass: string;
  /** Header subtle gradient surface */
  headerGradient: string;
  /** Icon container surface + border + icon color */
  iconBoxClass: string;
  /** Readable text accent on white/slate-900 card backgrounds */
  accentText: string;
  /** Primary action button styling (WCAG AA compliant) */
  primaryBtn: string;
  /** Secondary subtle tinted button styling */
  softBtn: string;
  /** Active tab / pill button styling */
  activeTab: string;
  /** Active sidebar navigation item styling */
  navActive: string;
  /** Active sidebar icon color */
  navIconActive: string;
  /** Inactive sidebar icon hover/subtle tint */
  navIconIdle: string;
  /** Subtle card border highlight on hover */
  cardHoverBorder: string;
  /** Badge / chip tint */
  badgeClass: string;
  /** Focus ring utility */
  focusRing: string;
}

export const MODULE_THEMES: Record<ModuleKey, ModuleThemeConfig> = {
  dashboard: {
    key: 'dashboard',
    hex: '#079B87',
    secondaryHex: '#101B35',
    topBarClass: 'bg-gradient-to-r from-[#101B35] via-[#079B87] to-teal-400',
    headerGradient:
      'bg-gradient-to-br from-slate-50 via-white to-teal-50/60 dark:from-slate-900 dark:via-slate-900 dark:to-teal-950/30',
    iconBoxClass:
      'bg-[#101B35] text-teal-300 border-[#101B35] dark:bg-teal-950/80 dark:text-teal-300 dark:border-teal-800',
    accentText: 'text-[#079B87] dark:text-teal-400',
    primaryBtn:
      'bg-[#079B87] hover:bg-[#067F6F] text-white shadow-xs',
    softBtn:
      'bg-teal-50 hover:bg-teal-100 text-[#066B5D] border-teal-200 dark:bg-teal-950/50 dark:hover:bg-teal-950/80 dark:text-teal-300 dark:border-teal-800',
    activeTab:
      'bg-[#101B35] text-white border-[#101B35] dark:bg-[#079B87] dark:border-[#079B87]',
    navActive:
      'bg-teal-50/90 text-[#101B35] border border-teal-200/80 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-800/60 font-semibold',
    navIconActive: 'text-[#079B87] dark:text-teal-400',
    navIconIdle: 'text-slate-500 dark:text-slate-400',
    cardHoverBorder: 'hover:border-[#079B87]/50 dark:hover:border-teal-700',
    badgeClass:
      'bg-teal-50 text-[#066B5D] border-teal-200 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-800',
    focusRing: 'focus-visible:ring-[#079B87]',
  },

  sales: {
    key: 'sales',
    hex: '#10B981',
    secondaryHex: '#059669',
    topBarClass: 'bg-gradient-to-r from-[#10B981] to-emerald-400',
    headerGradient:
      'bg-gradient-to-br from-emerald-50/70 via-white to-white dark:from-emerald-950/25 dark:via-slate-900 dark:to-slate-900',
    iconBoxClass:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
    accentText: 'text-emerald-700 dark:text-emerald-400',
    primaryBtn:
      'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs',
    softBtn:
      'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:hover:bg-emerald-950/80 dark:text-emerald-300 dark:border-emerald-800',
    activeTab:
      'bg-emerald-600 text-white border-emerald-600 dark:bg-emerald-600 dark:border-emerald-500',
    navActive:
      'bg-emerald-50 text-emerald-900 border border-emerald-200/80 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60 font-semibold',
    navIconActive: 'text-emerald-600 dark:text-emerald-400',
    navIconIdle: 'text-emerald-600/80 dark:text-emerald-400/75',
    cardHoverBorder: 'hover:border-emerald-300 dark:hover:border-emerald-700',
    badgeClass:
      'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
    focusRing: 'focus-visible:ring-emerald-500',
  },

  inventory: {
    key: 'inventory',
    hex: '#2563EB',
    secondaryHex: '#3B82F6',
    topBarClass: 'bg-gradient-to-r from-[#2563EB] to-blue-400',
    headerGradient:
      'bg-gradient-to-br from-blue-50/75 via-white to-white dark:from-blue-950/25 dark:via-slate-900 dark:to-slate-900',
    iconBoxClass:
      'bg-blue-50 text-[#2563EB] border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800',
    accentText: 'text-[#2563EB] dark:text-blue-400',
    primaryBtn:
      'bg-[#2563EB] hover:bg-blue-700 text-white shadow-xs',
    softBtn:
      'bg-blue-50 hover:bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-950/50 dark:hover:bg-blue-950/80 dark:text-blue-300 dark:border-blue-800',
    activeTab:
      'bg-[#2563EB] text-white border-[#2563EB] dark:bg-blue-600 dark:border-blue-500',
    navActive:
      'bg-blue-50 text-blue-900 border border-blue-200/80 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800/60 font-semibold',
    navIconActive: 'text-[#2563EB] dark:text-blue-400',
    navIconIdle: 'text-blue-600/80 dark:text-blue-400/75',
    cardHoverBorder: 'hover:border-blue-300 dark:hover:border-blue-700',
    badgeClass:
      'bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800',
    focusRing: 'focus-visible:ring-[#2563EB]',
  },

  tracking: {
    key: 'tracking',
    hex: '#F59E0B',
    secondaryHex: '#D97706',
    topBarClass: 'bg-gradient-to-r from-[#F59E0B] to-amber-400',
    headerGradient:
      'bg-gradient-to-br from-amber-50/75 via-white to-white dark:from-amber-950/25 dark:via-slate-900 dark:to-slate-900',
    iconBoxClass:
      'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
    accentText: 'text-amber-700 dark:text-amber-400',
    primaryBtn:
      'bg-[#F59E0B] hover:bg-[#D97706] text-[#101B35] font-semibold shadow-xs',
    softBtn:
      'bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-200 dark:bg-amber-950/50 dark:hover:bg-amber-950/80 dark:text-amber-300 dark:border-amber-800',
    activeTab:
      'bg-[#F59E0B] text-[#101B35] border-[#F59E0B] font-semibold dark:bg-amber-500 dark:text-slate-950',
    navActive:
      'bg-amber-50 text-amber-950 border border-amber-200/90 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60 font-semibold',
    navIconActive: 'text-amber-600 dark:text-amber-400',
    navIconIdle: 'text-amber-600/80 dark:text-amber-400/75',
    cardHoverBorder: 'hover:border-amber-300 dark:hover:border-amber-700',
    badgeClass:
      'bg-amber-50 text-amber-900 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
    focusRing: 'focus-visible:ring-[#F59E0B]',
  },

  finance: {
    key: 'finance',
    hex: '#8B5CF6',
    secondaryHex: '#7C3AED',
    topBarClass: 'bg-gradient-to-r from-[#8B5CF6] to-violet-400',
    headerGradient:
      'bg-gradient-to-br from-violet-50/75 via-white to-white dark:from-violet-950/25 dark:via-slate-900 dark:to-slate-900',
    iconBoxClass:
      'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/60 dark:text-violet-300 dark:border-violet-800',
    accentText: 'text-violet-700 dark:text-violet-400',
    primaryBtn:
      'bg-[#7C3AED] hover:bg-violet-700 text-white shadow-xs',
    softBtn:
      'bg-violet-50 hover:bg-violet-100 text-violet-800 border-violet-200 dark:bg-violet-950/50 dark:hover:bg-violet-950/80 dark:text-violet-300 dark:border-violet-800',
    activeTab:
      'bg-[#7C3AED] text-white border-[#7C3AED] dark:bg-violet-600 dark:border-violet-500',
    navActive:
      'bg-violet-50 text-violet-900 border border-violet-200/80 dark:bg-violet-950/50 dark:text-violet-300 dark:border-violet-800/60 font-semibold',
    navIconActive: 'text-[#8B5CF6] dark:text-violet-400',
    navIconIdle: 'text-violet-600/80 dark:text-violet-400/75',
    cardHoverBorder: 'hover:border-violet-300 dark:hover:border-violet-700',
    badgeClass:
      'bg-violet-50 text-violet-800 border-violet-200 dark:bg-violet-950/60 dark:text-violet-300 dark:border-violet-800',
    focusRing: 'focus-visible:ring-[#8B5CF6]',
  },

  debts: {
    key: 'debts',
    hex: '#EA580C',
    secondaryHex: '#C2410C',
    topBarClass: 'bg-gradient-to-r from-[#EA580C] to-amber-500',
    headerGradient:
      'bg-gradient-to-br from-orange-50/75 via-white to-amber-50/40 dark:from-orange-950/25 dark:via-slate-900 dark:to-slate-900',
    iconBoxClass:
      'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/60 dark:text-orange-300 dark:border-orange-800',
    accentText: 'text-orange-700 dark:text-orange-400',
    primaryBtn:
      'bg-[#EA580C] hover:bg-orange-700 text-white shadow-xs',
    softBtn:
      'bg-orange-50 hover:bg-orange-100 text-orange-800 border-orange-200 dark:bg-orange-950/50 dark:hover:bg-orange-950/80 dark:text-orange-300 dark:border-orange-800',
    activeTab:
      'bg-[#EA580C] text-white border-[#EA580C] dark:bg-orange-600 dark:border-orange-500',
    navActive:
      'bg-orange-50 text-orange-950 border border-orange-200/80 dark:bg-orange-950/50 dark:text-orange-300 dark:border-orange-800/60 font-semibold',
    navIconActive: 'text-[#EA580C] dark:text-orange-400',
    navIconIdle: 'text-orange-600/80 dark:text-orange-400/75',
    cardHoverBorder: 'hover:border-orange-300 dark:hover:border-orange-700',
    badgeClass:
      'bg-orange-50 text-orange-800 border-orange-200 dark:bg-orange-950/60 dark:text-orange-300 dark:border-orange-800',
    focusRing: 'focus-visible:ring-[#EA580C]',
  },

  reports: {
    key: 'reports',
    hex: '#6366F1',
    secondaryHex: '#4F46E5',
    topBarClass: 'bg-gradient-to-r from-[#6366F1] to-indigo-400',
    headerGradient:
      'bg-gradient-to-br from-indigo-50/75 via-white to-white dark:from-indigo-950/25 dark:via-slate-900 dark:to-slate-900',
    iconBoxClass:
      'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800',
    accentText: 'text-indigo-700 dark:text-indigo-400',
    primaryBtn:
      'bg-[#4F46E5] hover:bg-indigo-700 text-white shadow-xs',
    softBtn:
      'bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border-indigo-200 dark:bg-indigo-950/50 dark:hover:bg-indigo-950/80 dark:text-indigo-300 dark:border-indigo-800',
    activeTab:
      'bg-[#4F46E5] text-white border-[#4F46E5] dark:bg-indigo-600 dark:border-indigo-500',
    navActive:
      'bg-indigo-50 text-indigo-950 border border-indigo-200/80 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800/60 font-semibold',
    navIconActive: 'text-[#6366F1] dark:text-indigo-400',
    navIconIdle: 'text-indigo-600/80 dark:text-indigo-400/75',
    cardHoverBorder: 'hover:border-indigo-300 dark:hover:border-indigo-700',
    badgeClass:
      'bg-indigo-50 text-indigo-800 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800',
    focusRing: 'focus-visible:ring-[#6366F1]',
  },

  ai: {
    key: 'ai',
    hex: '#06B6D4',
    secondaryHex: '#079B87',
    topBarClass: 'bg-gradient-to-r from-[#06B6D4] to-[#079B87]',
    headerGradient:
      'bg-gradient-to-br from-cyan-50/75 via-white to-teal-50/60 dark:from-cyan-950/25 dark:via-slate-900 dark:to-teal-950/20',
    iconBoxClass:
      'bg-cyan-50 text-cyan-800 border-cyan-200 dark:bg-cyan-950/60 dark:text-cyan-300 dark:border-cyan-800',
    accentText: 'text-cyan-700 dark:text-cyan-400',
    primaryBtn:
      'bg-gradient-to-r from-[#0891B2] to-[#079B87] hover:from-cyan-700 hover:to-[#067F6F] text-white shadow-xs',
    softBtn:
      'bg-cyan-50 hover:bg-cyan-100 text-cyan-900 border-cyan-200 dark:bg-cyan-950/50 dark:hover:bg-cyan-950/80 dark:text-cyan-300 dark:border-cyan-800',
    activeTab:
      'bg-cyan-700 text-white border-cyan-700 dark:bg-cyan-600 dark:border-cyan-500',
    navActive:
      'bg-cyan-50 text-cyan-950 border border-cyan-200/80 dark:bg-cyan-950/50 dark:text-cyan-300 dark:border-cyan-800/60 font-semibold',
    navIconActive: 'text-[#0891B2] dark:text-cyan-400',
    navIconIdle: 'text-cyan-600/80 dark:text-cyan-400/75',
    cardHoverBorder: 'hover:border-cyan-300 dark:hover:border-cyan-700',
    badgeClass:
      'bg-cyan-50 text-cyan-900 border-cyan-200 dark:bg-cyan-950/60 dark:text-cyan-300 dark:border-cyan-800',
    focusRing: 'focus-visible:ring-[#06B6D4]',
  },

  customers: {
    key: 'customers',
    hex: '#0EA5E9',
    secondaryHex: '#0284C7',
    topBarClass: 'bg-gradient-to-r from-[#0EA5E9] to-sky-400',
    headerGradient:
      'bg-gradient-to-br from-sky-50/75 via-white to-white dark:from-sky-950/25 dark:via-slate-900 dark:to-slate-900',
    iconBoxClass:
      'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800',
    accentText: 'text-sky-700 dark:text-sky-400',
    primaryBtn:
      'bg-[#0284C7] hover:bg-sky-700 text-white shadow-xs',
    softBtn:
      'bg-sky-50 hover:bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-950/50 dark:hover:bg-sky-950/80 dark:text-sky-300 dark:border-sky-800',
    activeTab:
      'bg-[#0284C7] text-white border-[#0284C7] dark:bg-sky-600 dark:border-sky-500',
    navActive:
      'bg-sky-50 text-sky-950 border border-sky-200/80 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800/60 font-semibold',
    navIconActive: 'text-[#0EA5E9] dark:text-sky-400',
    navIconIdle: 'text-sky-600/80 dark:text-sky-400/75',
    cardHoverBorder: 'hover:border-sky-300 dark:hover:border-sky-700',
    badgeClass:
      'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800',
    focusRing: 'focus-visible:ring-[#0EA5E9]',
  },

  settings: {
    key: 'settings',
    hex: '#64748B',
    secondaryHex: '#101B35',
    topBarClass: 'bg-gradient-to-r from-[#101B35] to-[#64748B]',
    headerGradient:
      'bg-gradient-to-br from-slate-100/80 via-white to-white dark:from-slate-800/40 dark:via-slate-900 dark:to-slate-900',
    iconBoxClass:
      'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
    accentText: 'text-slate-700 dark:text-slate-300',
    primaryBtn:
      'bg-[#101B35] hover:bg-slate-800 dark:bg-slate-700 dark:hover:bg-slate-600 text-white shadow-xs',
    softBtn:
      'bg-slate-100 hover:bg-slate-200 text-slate-800 border-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-slate-700',
    activeTab:
      'bg-[#475569] text-white border-[#475569] dark:bg-slate-700 dark:border-slate-600',
    navActive:
      'bg-slate-100 text-[#101B35] border border-slate-300/80 dark:bg-slate-800 dark:text-slate-100 dark:border-slate-700 font-semibold',
    navIconActive: 'text-[#64748B] dark:text-slate-300',
    navIconIdle: 'text-slate-500 dark:text-slate-400',
    cardHoverBorder: 'hover:border-slate-300 dark:hover:border-slate-600',
    badgeClass:
      'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
    focusRing: 'focus-visible:ring-[#64748B]',
  },

  marketplace: {
    key: 'marketplace',
    hex: '#079B87',
    secondaryHex: '#2563EB',
    topBarClass: 'bg-gradient-to-r from-[#101B35] via-[#079B87] to-blue-500',
    headerGradient:
      'bg-gradient-to-br from-teal-50/60 via-white to-blue-50/40 dark:from-teal-950/20 dark:via-slate-900 dark:to-slate-900',
    iconBoxClass:
      'bg-teal-50 text-[#079B87] border-teal-200 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-800',
    accentText: 'text-[#079B87] dark:text-teal-400',
    primaryBtn:
      'bg-[#079B87] hover:bg-[#067F6F] text-white shadow-xs',
    softBtn:
      'bg-teal-50 hover:bg-teal-100 text-[#066B5D] border-teal-200 dark:bg-teal-950/50 dark:text-teal-300 dark:border-teal-800',
    activeTab:
      'bg-[#079B87] text-white border-[#079B87]',
    navActive:
      'bg-teal-50 text-[#101B35] border border-teal-200/80 dark:bg-teal-950/50 dark:text-teal-300 dark:border-teal-800/60 font-semibold',
    navIconActive: 'text-[#079B87] dark:text-teal-400',
    navIconIdle: 'text-teal-600/80 dark:text-teal-400/75',
    cardHoverBorder: 'hover:border-teal-300 dark:hover:border-teal-700',
    badgeClass:
      'bg-teal-50 text-[#066B5D] border-teal-200 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-800',
    focusRing: 'focus-visible:ring-[#079B87]',
  },

  social: {
    key: 'social',
    hex: '#0EA5E9',
    secondaryHex: '#079B87',
    topBarClass: 'bg-gradient-to-r from-[#0EA5E9] to-[#079B87]',
    headerGradient:
      'bg-gradient-to-br from-sky-50/65 via-white to-teal-50/40 dark:from-sky-950/20 dark:via-slate-900 dark:to-slate-900',
    iconBoxClass:
      'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800',
    accentText: 'text-sky-700 dark:text-sky-400',
    primaryBtn:
      'bg-[#0284C7] hover:bg-sky-700 text-white shadow-xs',
    softBtn:
      'bg-sky-50 hover:bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800',
    activeTab:
      'bg-[#0284C7] text-white border-[#0284C7]',
    navActive:
      'bg-sky-50 text-sky-950 border border-sky-200/80 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800/60 font-semibold',
    navIconActive: 'text-[#0EA5E9] dark:text-sky-400',
    navIconIdle: 'text-sky-600/80 dark:text-sky-400/75',
    cardHoverBorder: 'hover:border-sky-300 dark:hover:border-sky-700',
    badgeClass:
      'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800',
    focusRing: 'focus-visible:ring-[#0EA5E9]',
  },

  messages: {
    key: 'messages',
    hex: '#079B87',
    secondaryHex: '#101B35',
    topBarClass: 'bg-gradient-to-r from-[#101B35] via-[#079B87] to-teal-400',
    headerGradient:
      'bg-gradient-to-br from-teal-50/75 via-white to-slate-50 dark:from-teal-950/25 dark:via-slate-900 dark:to-slate-900',
    iconBoxClass:
      'bg-teal-50 text-[#079B87] border-teal-200 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-800',
    accentText: 'text-[#079B87] dark:text-teal-400',
    primaryBtn:
      'bg-[#079B87] hover:bg-[#067F6F] text-white shadow-xs',
    softBtn:
      'bg-teal-50 hover:bg-teal-100 text-[#066B5D] border-teal-200 dark:bg-teal-950/50 dark:hover:bg-teal-950/80 dark:text-teal-300 dark:border-teal-800',
    activeTab:
      'bg-[#101B35] text-white border-[#101B35] dark:bg-[#079B87] dark:border-[#079B87]',
    navActive:
      'bg-teal-50 text-[#101B35] border border-teal-200/80 dark:bg-teal-950/50 dark:text-teal-300 dark:border-teal-800/60 font-semibold',
    navIconActive: 'text-[#079B87] dark:text-teal-400',
    navIconIdle: 'text-teal-600/80 dark:text-teal-400/75',
    cardHoverBorder: 'hover:border-teal-300 dark:hover:border-teal-700',
    badgeClass:
      'bg-teal-50 text-[#066B5D] border-teal-200 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-800',
    focusRing: 'focus-visible:ring-[#079B87]',
  },

  agriculture: {
    key: 'agriculture',
    hex: '#10B981',
    secondaryHex: '#079B87',
    topBarClass: 'bg-gradient-to-r from-emerald-600 to-[#079B87]',
    headerGradient:
      'bg-gradient-to-br from-emerald-50/70 via-white to-teal-50/40 dark:from-emerald-950/25 dark:via-slate-900 dark:to-slate-900',
    iconBoxClass:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
    accentText: 'text-emerald-700 dark:text-emerald-400',
    primaryBtn:
      'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs',
    softBtn:
      'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800',
    activeTab:
      'bg-emerald-600 text-white border-emerald-600',
    navActive:
      'bg-emerald-50 text-emerald-900 border border-emerald-200/80 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60 font-semibold',
    navIconActive: 'text-emerald-600 dark:text-emerald-400',
    navIconIdle: 'text-emerald-600/80 dark:text-emerald-400/75',
    cardHoverBorder: 'hover:border-emerald-300 dark:hover:border-emerald-700',
    badgeClass:
      'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
    focusRing: 'focus-visible:ring-emerald-500',
  },

  admin: {
    key: 'admin',
    hex: '#101B35',
    secondaryHex: '#6366F1',
    topBarClass: 'bg-gradient-to-r from-[#101B35] to-[#6366F1]',
    headerGradient:
      'bg-gradient-to-br from-slate-100/80 via-white to-indigo-50/40 dark:from-slate-800/40 dark:via-slate-900 dark:to-indigo-950/20',
    iconBoxClass:
      'bg-[#101B35] text-white border-[#101B35] dark:bg-indigo-950/70 dark:text-indigo-300 dark:border-indigo-800',
    accentText: 'text-[#101B35] dark:text-indigo-300',
    primaryBtn:
      'bg-[#101B35] hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500 text-white shadow-xs',
    softBtn:
      'bg-slate-100 hover:bg-slate-200 text-[#101B35] border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700',
    activeTab:
      'bg-[#101B35] text-white border-[#101B35] dark:bg-indigo-600',
    navActive:
      'bg-slate-100 text-[#101B35] border border-slate-300/80 dark:bg-slate-800 dark:text-slate-100 dark:border-slate-700 font-semibold',
    navIconActive: 'text-[#101B35] dark:text-indigo-400',
    navIconIdle: 'text-slate-500 dark:text-slate-400',
    cardHoverBorder: 'hover:border-indigo-300 dark:hover:border-indigo-700',
    badgeClass:
      'bg-slate-100 text-[#101B35] border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700',
    focusRing: 'focus-visible:ring-[#101B35]',
  },
};

export function getModuleTheme(key: ModuleKey): ModuleThemeConfig {
  return MODULE_THEMES[key] ?? MODULE_THEMES.dashboard;
}
