import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { collection, doc, getDocFromServer, limit, onSnapshot, query, where } from 'firebase/firestore';
import { useQueryClient } from '@tanstack/react-query';
import i18n, { isSupportedLanguage, setAppLanguage, syncDocumentDirection } from '../lib/i18n';
import { auth, db } from '../lib/firebase';
import { logDevWarn } from '../lib/friendlyError';
import {
  formatCurrency,
  formatDateShort,
  formatDateTime,
  formatNumber,
  todayIsoDate,
  type RegionalFormatOptions,
} from '../lib/format';
import {
  recordReferralSignup,
  recordUserLogin,
  setActiveBusiness,
  createBusinessWorkspace,
  updateBusinessSettingsPartial,
  updateUserLanguage,
  upsertUserProfile,
} from '../services/firestoreService';
import { clearPendingReferralUid, getPendingReferralUid } from '../lib/referral';
import {
  acceptBusinessInvite,
  DEFAULT_BUSINESS_MEMBER_PERMISSIONS,
  FULL_OWNER_PERMISSIONS,
} from '../services/businessMemberService';
import { mergeSalesRecords } from '../../shared/salesAggregation';
import { checkIsAdminUser } from '../services/communityService';
import { FEATURE_FLAGS } from '../config/featureFlags';
import {
  disablePushTokensForUser,
  generateAndPersistDailyReport,
  getPreferenceDocId,
  markAllBusinessNotificationsAsRead,
  markBusinessNotificationAsRead,
  refreshPushTokenIfGranted,
  registerWebPushDevice,
  showBrowserNotificationSafe,
  subscribeForegroundPushMessages,
  upsertNotificationPreferences,
  type EnablePushResult,
} from '../services/dailyNotificationService';
import { DEFAULT_DAILY_NOTIFICATION_TIME, isScheduleDue } from '../../shared/dailyReportCalculator';
import {
  buildBrandedFcmPayload,
  DEFAULT_TIMEZONE,
} from '../../shared/pushNotificationEngine';
import { evaluateSmartBusinessAlerts } from '../../shared/smartAlertsEngine';
import {
  deleteBusinessNotification,
  dismissBusinessNotification,
  markNotificationPushDelivered,
  reconcileAndPersistSmartAlerts,
  resolveBusinessNotification,
} from '../services/smartAlertsService';
import {
  computeWeeklyBusinessReport,
  getWeeklyCycleBounds,
  resolveWeeklyCycleTimezone,
} from '../../shared/weeklyCycleEngine';
import {
  requestWeeklyAiAnalysis,
  syncBusinessWeeklyCycle,
} from '../services/weeklyCycleService';
import {
  clearAllNexoraDrafts,
} from '../lib/draftStorage';
import {
  clearOfflineSessionCacheOnSignOut,
  listMessagingOutboxForUser,
  listQueuedOperationsForScope,
  loadWorkspaceSnapshot,
  resetStaleSyncingMessagingOutbox,
  saveWorkspaceSnapshot,
} from '../lib/offlineDb';
import {
  dedupeRecordsById,
  overlayPendingOperationsOnWorkspaceData,
  type OfflinePendingSummary,
  type OfflineQueuedOperation,
} from '../../shared/offlineSyncEngine';
import {
  computeDebtDashboardMetrics,
  generateDebtReminders,
} from '../../shared/debtEngine';
import {
  computeMessagingUnreadSummary,
  isMessagingOutboxItemDueForSync,
  MESSAGING_OUTBOX_MAX_AUTO_RETRIES,
} from '../../shared/messagingEngine';
import {
  emitMessagingOutboxEvent,
  flushMessagingOutbox,
  subscribeDirectConversations,
  subscribeGroupMemberships,
  subscribeMessagingBlocks,
  subscribeMessagingProfiles,
  subscribeMyGroupInvites,
  syncMessagingProfilePresence,
} from '../services/messagingService';
import { performanceMonitor } from '../lib/performanceMonitor';
import { clearDriverOfflineStorage } from '../services/nexoraTrackService';
import {
  recordLoginActivity,
  subscribeLoginActivity,
  updateUserIdleTimeout,
} from '../services/privacyService';
import {
  DEFAULT_NOTIFICATION_CATEGORIES,
  USER_ROLES,
  detectDeviceLanguage,
  normalizeSupportedLanguage,
  type AiReport,
  AuditLog,
  Business,
  BusinessInvite,
  BusinessMember,
  BusinessMemberPermissions,
  BusinessMemberRole,
  BusinessModulePermission,
  BusinessNotification,
  BusinessNotifications,
  BusinessSmartAlertEvaluation,
  BusinessStatus,
  Crop,
  Customer,
  DailyBusinessReport,
  DailyReportGenerationSource,
  DateFormatOption,
  DebtDashboardMetrics,
  DebtPaymentRecord,
  DebtRecord,
  DebtReminderItem,
  DirectConversation,
  Driver,
  Employee,
  Expense,
  Farm,
  FcmDeviceToken,
  GroupInvite,
  GroupMembershipLink,
  Harvest,
  Income,
  LoginActivityRecord,
  MarketplaceListing,
  MarketplaceOrder,
  MessagingBlock,
  MessagingProfile,
  NotificationCategoriesConfig,
  NotificationPreferences,
  NumberFormatLocale,
  Product,
  Purchase,
  Sale,
  Shipment,
  StockMovementRecord,
  Supplier,
  SupportedCurrency,
  SupportedLanguage,
  UserPrivate,
  UserPublic,
  UserRole,
  Vehicle,
  WeeklyAiInsights,
  WeeklyBusinessReport,
  WeeklyReportGenerationSource,
} from '../types/domain';

interface AuthContextValue {
  user: User | null;
  emailVerified: boolean;
  authReady: boolean;
  isAdmin: boolean;
  adminReady: boolean;
  profile: UserPublic | null;
  privateInfo: UserPrivate | null;
  profileLoaded: boolean;
  businesses: Business[];
  businessesLoaded: boolean;
  activeBusiness: Business | null;
  isActiveBusinessOwner: boolean;
  activeBusinessRole: 'owner' | BusinessMemberRole | null;
  activeBusinessPermissions: BusinessMemberPermissions;
  activeMembership: BusinessMember | null;
  activeMemberships: BusinessMember[];
  pendingBusinessInvites: BusinessInvite[];
  canAccessModule: (module: BusinessModulePermission) => boolean;
  acceptPendingInvite: (invite: BusinessInvite) => Promise<void>;
  createBusiness: (input: {
    name: string;
    industry: string;
    country?: string;
    currency?: SupportedCurrency;
    language?: SupportedLanguage;
    timezone?: string;
    dateFormat?: DateFormatOption;
    numberFormat?: NumberFormatLocale;
    taxRate?: number;
    lowStockThreshold?: number;
    phone?: string;
    location?: string;
    logoUrl?: string;
    status?: BusinessStatus;
    businessEntityType?: 'individual' | 'company';
    businessCategory?: string;
    customBusinessType?: string;
    businessStructure?: 'individual' | 'registered_company' | 'enterprise_multi_branch';
    region?: string;
    legalName?: string;
    tradingName?: string;
    registrationNumber?: string;
    taxId?: string;
    switchOnCreate?: boolean;
  }) => Promise<Business>;
  regionalFormat: RegionalFormatOptions;
  fmtMoney: (amount: number, txCurrency?: SupportedCurrency) => string;
  fmtNum: (value: number) => string;
  fmtDate: (isoDate: string) => string;
  fmtDateTime: (val: unknown) => string;
  todayBizDate: string;
  products: Product[];
  sales: Sale[];
  debts: DebtRecord[];
  debtPayments: DebtPaymentRecord[];
  debtMetrics: DebtDashboardMetrics;
  debtReminders: DebtReminderItem[];
  purchases: Purchase[];
  incomes: Income[];
  expenses: Expense[];
  customers: Customer[];
  suppliers: Supplier[];
  employees: Employee[];
  farms: Farm[];
  crops: Crop[];
  harvests: Harvest[];
  vehicles: Vehicle[];
  drivers: Driver[];
  shipments: Shipment[];
  marketplaceListings: MarketplaceListing[];
  marketplaceOrders: MarketplaceOrder[];
  aiReports: AiReport[];
  auditLogs: AuditLog[];
  verifiedWorkspace: {
    products: Product[];
    sales: Sale[];
    debts: DebtRecord[];
    debtPayments: DebtPaymentRecord[];
    expenses: Expense[];
    customers: Customer[];
    incomes: Income[];
    purchases: Purchase[];
    shipments: Shipment[];
    marketplaceOrders: MarketplaceOrder[];
    duplicateCount: number;
  };
  workspaceDataLoading: boolean;
  notificationPreferences: NotificationPreferences | null;
  dailyReports: DailyBusinessReport[];
  weeklyReports: WeeklyBusinessReport[];
  currentWeekPreview: WeeklyBusinessReport | null;
  stockMovements: StockMovementRecord[];
  weeklyClosingBusy: boolean;
  refreshWeeklyCycleNow: (source?: WeeklyReportGenerationSource) => Promise<void>;
  runWeeklyAiAnalysis: (report: WeeklyBusinessReport) => Promise<WeeklyAiInsights>;
  businessNotifications: BusinessNotification[];
  smartAlertEvaluation: BusinessSmartAlertEvaluation | null;
  fcmTokens: FcmDeviceToken[];
  unreadBusinessNotifCount: number;
  generatingDailyReport: boolean;
  pushPermissionState: NotificationPermission | 'unsupported';
  foregroundPushToast: { title: string; body: string; route: string; businessId?: string } | null;
  saveNotificationPreferences: (patch: {
    enabled: boolean;
    preferredTime: string;
    pushEnabled: boolean;
    categories: NotificationCategoriesConfig;
    monthlyExpenseBudget?: number;
    expiryAlertDays?: number;
    paymentReminderDays?: number;
    salesDropThresholdPct?: number;
    timezone?: string;
    language?: SupportedLanguage;
    morningEnabled?: boolean;
    morningTime?: string;
    eveningEnabled?: boolean;
    eveningTime?: string;
    quietHours?: { enabled: boolean; start: string; end: string };
    instantEvents?: NotificationPreferences['instantEvents'];
  }) => Promise<void>;
  generateDailyReportNow: (
    source?: DailyReportGenerationSource,
  ) => Promise<{ report: DailyBusinessReport; notifications: BusinessNotification[] } | null>;
  markBusinessNotificationRead: (notif: BusinessNotification) => Promise<void>;
  markAllBusinessNotificationsRead: () => Promise<void>;
  resolveAlert: (notifId: string) => Promise<void>;
  dismissAlert: (notifId: string) => Promise<void>;
  deleteAlert: (notifId: string) => Promise<void>;
  enablePushNotifications: () => Promise<EnablePushResult>;
  disablePushNotifications: () => Promise<void>;
  dismissForegroundPushToast: () => void;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  language: SupportedLanguage;
  changeLanguage: (lang: SupportedLanguage) => Promise<void>;
  switchBusiness: (businessId: string) => Promise<void>;
  updateActiveBusinessSettings: (
    patch: Partial<{
      name: string;
      industry: string;
      country: string;
      currency: SupportedCurrency;
      language: SupportedLanguage;
      timezone: string;
      dateFormat: DateFormatOption;
      numberFormat: NumberFormatLocale;
      taxRate: number;
      lowStockThreshold: number;
      monthlyExpenseBudget: number;
      phone: string;
      location: string;
      logoUrl: string;
      status: BusinessStatus;
      notifications: BusinessNotifications;
    }>,
  ) => Promise<void>;
  isOnline: boolean;
  pendingRecordIds: Set<string>;
  offlinePendingSummary: OfflinePendingSummary;
  cachedAtIso: string | null;
  lastLiveSyncAtIso: string | null;
  dataFreshnessMode: 'live' | 'cached';
  idleTimeoutMinutes: number;
  idleWarningSecondsLeft: number | null;
  setIdleTimeoutMinutes: (minutes: number) => Promise<void>;
  extendActiveSession: () => void;
  loginActivity: LoginActivityRecord[];
  messagingProfiles: MessagingProfile[];
  directConversations: DirectConversation[];
  groupMemberships: GroupMembershipLink[];
  pendingGroupInvites: GroupInvite[];
  messagingBlocks: MessagingBlock[];
  messagingUnreadCount: number;
  messagingUnreadSummary: {
    unreadDirectCount: number;
    unreadGroupCount: number;
    pendingInvitesCount: number;
    totalUnread: number;
  };
  logout: () => Promise<void>;
  refreshAuthUser: () => Promise<boolean>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<User | null>(null);
  const [emailVerified, setEmailVerified] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [adminReady, setAdminReady] = useState(false);
  const loginRecordedUidRef = useRef<string | null>(null);
  const autoInitProfileUidRef = useRef<string | null>(null);
  const profileFromCacheRef = useRef<boolean>(false);
  const logoutRef = useRef<() => Promise<void>>(async () => {});

  const [profile, setProfile] = useState<UserPublic | null>(null);
  const [privateInfo, setPrivateInfo] = useState<UserPrivate | null>(null);
  const [profileLoaded, setProfileLoaded] = useState(false);

  const [ownedBusinesses, setOwnedBusinesses] = useState<Business[]>([]);
  const [ownedBusinessesLoaded, setOwnedBusinessesLoaded] = useState(false);
  const [activeMemberships, setActiveMemberships] = useState<BusinessMember[]>([]);
  const [membershipsLoaded, setMembershipsLoaded] = useState(false);
  const [memberBusinesses, setMemberBusinesses] = useState<Business[]>([]);
  const [memberBusinessesLoaded, setMemberBusinessesLoaded] = useState(false);
  const [pendingBusinessInvites, setPendingBusinessInvites] = useState<BusinessInvite[]>([]);
  const [optimisticActiveBizId, setOptimisticActiveBizId] = useState<string | null>(null);
  const [businessesSynced, setBusinessesSynced] = useState(false);

  const [products, setProducts] = useState<Product[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [debts, setDebts] = useState<DebtRecord[]>([]);
  const [debtPayments, setDebtPayments] = useState<DebtPaymentRecord[]>([]);
  const [incomes, setIncomes] = useState<Income[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [farms, setFarms] = useState<Farm[]>([]);
  const [crops, setCrops] = useState<Crop[]>([]);
  const [harvests, setHarvests] = useState<Harvest[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [shipments, setShipments] = useState<Shipment[]>([]);
  const [activePublicListings, setActivePublicListings] = useState<MarketplaceListing[]>([]);
  const [ownListings, setOwnListings] = useState<MarketplaceListing[]>([]);
  const [marketplaceOrders, setMarketplaceOrders] = useState<MarketplaceOrder[]>([]);
  const [aiReports, setAiReports] = useState<AiReport[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [notificationPreferences, setNotificationPreferences] =
    useState<NotificationPreferences | null>(null);
  const [notificationPrefLoaded, setNotificationPrefLoaded] = useState(false);
  const [dailyReports, setDailyReports] = useState<DailyBusinessReport[]>([]);
  const [weeklyReports, setWeeklyReports] = useState<WeeklyBusinessReport[]>([]);
  const [stockMovements, setStockMovements] = useState<StockMovementRecord[]>([]);
  const [weeklyClosingBusy, setWeeklyClosingBusy] = useState(false);
  const [businessNotifications, setBusinessNotifications] = useState<BusinessNotification[]>([]);
  const [fcmTokens, setFcmTokens] = useState<FcmDeviceToken[]>([]);
  const [generatingDailyReport, setGeneratingDailyReport] = useState(false);
  const [pushPermissionState, setPushPermissionState] = useState<
    NotificationPermission | 'unsupported'
  >(() => {
    if (typeof window === 'undefined' || typeof Notification === 'undefined') return 'unsupported';
    return Notification.permission;
  });

  // Keep notification permission state accurate in Android TWA when user returns from OS settings
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncPermission = () => {
      if (typeof Notification === 'undefined') {
        setPushPermissionState('unsupported');
        return;
      }
      setPushPermissionState(Notification.permission);
    };
    syncPermission();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') syncPermission();
    };
    window.addEventListener('focus', syncPermission);
    document.addEventListener('visibilitychange', onVisibility);

    let permStatus: PermissionStatus | null = null;
    let cancelled = false;
    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      void navigator.permissions
        .query({ name: 'notifications' as PermissionName })
        .then((status) => {
          if (cancelled) return;
          permStatus = status;
          syncPermission();
          status.onchange = syncPermission;
        })
        .catch(() => {
          // Permissions API unavailable in some runtimes
        });
    }

    return () => {
      cancelled = true;
      window.removeEventListener('focus', syncPermission);
      document.removeEventListener('visibilitychange', onVisibility);
      if (permStatus) {
        permStatus.onchange = null;
      }
    };
  }, []);
  const [foregroundPushToast, setForegroundPushToast] = useState<{
    title: string;
    body: string;
    route: string;
    businessId?: string;
  } | null>(null);
  const [loginActivity, setLoginActivity] = useState<LoginActivityRecord[]>([]);
  const [messagingProfiles, setMessagingProfiles] = useState<MessagingProfile[]>([]);
  const [directConversations, setDirectConversations] = useState<DirectConversation[]>([]);
  const [groupMemberships, setGroupMemberships] = useState<GroupMembershipLink[]>([]);
  const [pendingGroupInvites, setPendingGroupInvites] = useState<GroupInvite[]>([]);
  const [messagingBlocks, setMessagingBlocks] = useState<MessagingBlock[]>([]);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [idleTimeoutMinutesState, setIdleTimeoutMinutesState] = useState<number>(() => {
    if (typeof window !== 'undefined') {
      const saved = Number(localStorage.getItem('nexora_idle_timeout_min'));
      if (Number.isFinite(saved) && saved >= 0 && saved <= 240) return saved;
    }
    return 30;
  });
  const [idleWarningSecondsLeft, setIdleWarningSecondsLeft] = useState<number | null>(null);
  const lastActivityAtRef = useRef<number>(Date.now());
  const autoCatchupRunKeyRef = useRef<string>('');
  const seededPrefBizRef = useRef<string>('');
  const autoCloseWeeklyKeyRef = useRef<string>('');
  const inFlightWeeklySyncRef = useRef<Promise<void> | null>(null);
  const inFlightDailyReportRef = useRef<Promise<{
    report: DailyBusinessReport;
    notifications: BusinessNotification[];
  } | null> | null>(null);
  const [workspaceDataLoading, setWorkspaceDataLoading] = useState(false);
  const [pendingQueueOps, setPendingQueueOps] = useState<OfflineQueuedOperation[]>([]);
  const [cachedAtIso, setCachedAtIso] = useState<string | null>(null);
  const [lastLiveSyncAtIso, setLastLiveSyncAtIso] = useState<string | null>(null);
  const lastLiveSyncUpdateMsRef = useRef<number>(0);
  const [dataFreshnessMode, setDataFreshnessMode] = useState<'live' | 'cached'>(() =>
    typeof navigator !== 'undefined' && !navigator.onLine ? 'cached' : 'live',
  );
  const snapshotHydratedRef = useRef<string>('');

  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('nexora_theme') === 'dark' ? 'dark' : 'light';
    }
    return 'light';
  });

  const [language, setLanguage] = useState<SupportedLanguage>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('nexora_lang');
      if (saved && isSupportedLanguage(saved)) return saved;
    }
    return isSupportedLanguage(i18n.language) ? i18n.language : detectDeviceLanguage('sw');
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    localStorage.setItem('nexora_theme', theme);
  }, [theme]);

  useEffect(() => {
    syncDocumentDirection(language);
    try {
      auth.languageCode = language;
    } catch {
      // Ignore if auth instance is not writable in tests
    }
  }, [language]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncNetworkState = () => {
      if (typeof navigator !== 'undefined') {
        setIsOnline(navigator.onLine);
      }
    };
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('focus', syncNetworkState);
    document.addEventListener('visibilitychange', syncNetworkState);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('focus', syncNetworkState);
      document.removeEventListener('visibilitychange', syncNetworkState);
    };
  }, []);

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  };

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setEmailVerified(Boolean(firebaseUser?.emailVerified));
      setAuthReady(true);
      if (!firebaseUser) {
        queryClient.clear();
        setIsAdmin(false);
        setAdminReady(true);
        loginRecordedUidRef.current = null;
        autoInitProfileUidRef.current = null;
        profileFromCacheRef.current = false;
        setProfile(null);
        setPrivateInfo(null);
        setProfileLoaded(false);
        setOwnedBusinesses([]);
        setOwnedBusinessesLoaded(false);
        setActiveMemberships([]);
        setMembershipsLoaded(false);
        setMemberBusinesses([]);
        setMemberBusinessesLoaded(false);
        setPendingBusinessInvites([]);
        setOptimisticActiveBizId(null);
        setBusinessesSynced(false);
        setProducts([]);
        setSales([]);
        setDebts([]);
        setDebtPayments([]);
        setPurchases([]);
        setIncomes([]);
        setExpenses([]);
        setCustomers([]);
        setSuppliers([]);
        setEmployees([]);
        setFarms([]);
        setCrops([]);
        setHarvests([]);
        setVehicles([]);
        setDrivers([]);
        setShipments([]);
        setActivePublicListings([]);
        setOwnListings([]);
        setMarketplaceOrders([]);
        setAiReports([]);
        setAuditLogs([]);
        setNotificationPreferences(null);
        setNotificationPrefLoaded(false);
        setDailyReports([]);
        setBusinessNotifications([]);
        setFcmTokens([]);
        setLoginActivity([]);
        setMessagingProfiles([]);
        setDirectConversations([]);
        setGroupMemberships([]);
        setPendingGroupInvites([]);
        setMessagingBlocks([]);
        setIdleWarningSecondsLeft(null);
        setPendingQueueOps([]);
        setCachedAtIso(null);
        setLastLiveSyncAtIso(null);
      }
    });
    return () => unsub();
  }, [queryClient]);

  // Verify admin role strictly via Firestore /admins or authorized owner email
  useEffect(() => {
    let active = true;
    if (!authReady) return;
    if (!user || !emailVerified) {
      setIsAdmin(false);
      setAdminReady(true);
      return;
    }

    setAdminReady(false);
    void checkIsAdminUser(user.uid, user.email)
      .then((allowed) => {
        if (active) {
          setIsAdmin(allowed);
          setAdminReady(true);
        }
      })
      .catch(() => {
        if (active) {
          setIsAdmin(false);
          setAdminReady(true);
        }
      });

    return () => {
      active = false;
    };
  }, [authReady, user, emailVerified]);

  // Ensure every newly verified user is registered in /users/{uid} and track login timestamps
  useEffect(() => {
    if (!authReady || !user || !emailVerified || !profileLoaded) return;

    if (!profile) {
      if (autoInitProfileUidRef.current === user.uid) return;
      // Avoid overwriting an existing account when local cache returns !exists() offline
      if (profileFromCacheRef.current && !isOnline) return;

      let cancelled = false;
      autoInitProfileUidRef.current = user.uid;

      const ensureProfileExists = async () => {
        if (profileFromCacheRef.current) {
          try {
            const serverSnap = await getDocFromServer(doc(db, 'users', user.uid));
            if (cancelled) return;
            if (serverSnap.exists()) {
              setProfile(serverSnap.data() as UserPublic);
              localStorage.removeItem('nexora_pending_role');
              localStorage.removeItem('nexora_pending_name');
              return;
            }
          } catch {
            // Transient server check error — allow retry once online/next snapshot
            if (!cancelled) {
              autoInitProfileUidRef.current = null;
            }
            return;
          }
        }

        const pendingRoleRaw = localStorage.getItem('nexora_pending_role') as UserRole | null;
        const role: UserRole =
          pendingRoleRaw && USER_ROLES.includes(pendingRoleRaw) ? pendingRoleRaw : 'business_owner';
        const pendingLangRaw = localStorage.getItem('nexora_pending_lang');
        const resolvedRegLanguage: SupportedLanguage =
          pendingLangRaw && isSupportedLanguage(pendingLangRaw) ? pendingLangRaw : language;
        const displayName =
          localStorage.getItem('nexora_pending_name') ||
          user.displayName ||
          user.email?.split('@')[0] ||
          'Nexora User';
        await upsertUserProfile({
          uid: user.uid,
          displayName,
          email: user.email || '',
          role,
          language: resolvedRegLanguage,
          isNewUser: true,
        });
        const pendingRef = getPendingReferralUid();
        if (pendingRef && pendingRef !== user.uid) {
          void recordReferralSignup({
            referrerUid: pendingRef,
            referredUid: user.uid,
            referredDisplayName: displayName,
          })
            .then(() => clearPendingReferralUid())
            .catch(() => undefined);
        }
        if (resolvedRegLanguage !== language) {
          setLanguage(resolvedRegLanguage);
          localStorage.setItem('nexora_lang', resolvedRegLanguage);
          void setAppLanguage(resolvedRegLanguage);
        }
        localStorage.removeItem('nexora_pending_role');
        localStorage.removeItem('nexora_pending_name');
        localStorage.removeItem('nexora_pending_lang');
      };

      void ensureProfileExists().catch(() => {
        if (!cancelled) {
          autoInitProfileUidRef.current = null;
        }
      });

      return () => {
        cancelled = true;
      };
    }

    localStorage.removeItem('nexora_pending_role');
    localStorage.removeItem('nexora_pending_name');

    if (loginRecordedUidRef.current !== user.uid) {
      loginRecordedUidRef.current = user.uid;
      void recordUserLogin(user.uid);
      const sessionKey = `nexora_login_logged_${user.uid}`;
      const alreadyLoggedSession =
        typeof window !== 'undefined' && window.sessionStorage.getItem(sessionKey) === '1';
      if (!alreadyLoggedSession) {
        if (typeof window !== 'undefined') {
          window.sessionStorage.setItem(sessionKey, '1');
        }
        void recordLoginActivity({
          uid: user.uid,
          eventType: 'login',
          language,
        });
      }
    }
  }, [authReady, user, emailVerified, profileLoaded, profile, language, isOnline]);

  // Listen to user public + private profile + businesses when verified
  useEffect(() => {
    if (!authReady || !user || !emailVerified) {
      profileFromCacheRef.current = false;
      setProfile(null);
      setPrivateInfo(null);
      setProfileLoaded(false);
      setOwnedBusinesses([]);
      setOwnedBusinessesLoaded(false);
      setActiveMemberships([]);
      setMembershipsLoaded(false);
      setMemberBusinesses([]);
      setMemberBusinessesLoaded(false);
      setPendingBusinessInvites([]);
      setOptimisticActiveBizId(null);
      setLoginActivity([]);
      return;
    }

    const userPath = `users/${user.uid}`;
    const unsubProfile = onSnapshot(
      doc(db, 'users', user.uid),
      (snap) => {
        profileFromCacheRef.current = Boolean(snap.metadata.fromCache);
        if (snap.exists()) {
          const data = snap.data() as UserPublic;
          setProfile(data);
          localStorage.removeItem('nexora_pending_role');
          localStorage.removeItem('nexora_pending_name');
          setOptimisticActiveBizId((prev) =>
            prev && data.activeBusinessId === prev ? null : prev,
          );
          if (typeof data.idleTimeoutMinutes === 'number') {
            setIdleTimeoutMinutesState(data.idleTimeoutMinutes);
            localStorage.setItem('nexora_idle_timeout_min', String(data.idleTimeoutMinutes));
          }
          if (data.language && isSupportedLanguage(data.language)) {
            setLanguage((prev) => {
              if (prev !== data.language) {
                localStorage.setItem('nexora_lang', data.language);
                void setAppLanguage(data.language);
                return data.language;
              }
              return prev;
            });
          }
        } else {
          setProfile(null);
        }
        setProfileLoaded(true);
      },
      (error) => {
        logDevWarn(`Firestore read fallback for ${userPath}`, error);
        profileFromCacheRef.current = true;
        setProfile(null);
        setProfileLoaded(true);
      },
    );

    const privatePath = `users/${user.uid}/private/info`;
    const unsubPrivate = onSnapshot(
      doc(db, 'users', user.uid, 'private', 'info'),
      (snap) => {
        setPrivateInfo(snap.exists() ? (snap.data() as UserPrivate) : null);
      },
      (error) => {
        logDevWarn(`Firestore read fallback for ${privatePath}`, error);
        setPrivateInfo(null);
      },
    );

    const bizQuery = query(collection(db, 'businesses'), where('ownerId', '==', user.uid));
    const unsubBusinesses = onSnapshot(
      bizQuery,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as Business);
        setOwnedBusinesses(list);
        setOwnedBusinessesLoaded(true);
        if (!snap.metadata.fromCache) {
          setBusinessesSynced(true);
        }
      },
      (error) => {
        logDevWarn('Firestore read fallback for businesses', error);
        setOwnedBusinesses([]);
        setOwnedBusinessesLoaded(true);
        setBusinessesSynced(false);
      },
    );

    const memberQuery = query(
      collection(db, 'business_members'),
      where('memberUid', '==', user.uid),
      where('status', '==', 'active'),
    );
    const unsubMembers = onSnapshot(
      memberQuery,
      (snap) => {
        setActiveMemberships(snap.docs.map((d) => d.data() as BusinessMember));
        setMembershipsLoaded(true);
      },
      (error) => {
        logDevWarn('Firestore read fallback for business_members', error);
        setActiveMemberships([]);
        setMembershipsLoaded(true);
      },
    );

    let unsubInvites = () => {};
    const emailLower = (user.email || '').trim().toLowerCase();
    if (emailLower) {
      unsubInvites = onSnapshot(
        query(
          collection(db, 'business_invites'),
          where('memberEmail', '==', emailLower),
          where('status', '==', 'pending'),
        ),
        (snap) => {
          setPendingBusinessInvites(snap.docs.map((d) => d.data() as BusinessInvite));
        },
        (error) => {
          logDevWarn('Firestore read fallback for business_invites', error);
          setPendingBusinessInvites([]);
        },
      );
    } else {
      setPendingBusinessInvites([]);
    }

    const unsubLoginActivity = subscribeLoginActivity(user.uid, setLoginActivity);
    const unsubMsgProfiles = subscribeMessagingProfiles(setMessagingProfiles);
    const unsubDirectConvs = subscribeDirectConversations(user.uid, setDirectConversations);
    const unsubGroupMemberships = subscribeGroupMemberships(user.uid, setGroupMemberships);
    const unsubGroupInvites = subscribeMyGroupInvites(user.uid, setPendingGroupInvites);
    const unsubMsgBlocks = subscribeMessagingBlocks(user.uid, setMessagingBlocks);

    return () => {
      unsubProfile();
      unsubPrivate();
      unsubBusinesses();
      unsubMembers();
      unsubInvites();
      unsubLoginActivity();
      unsubMsgProfiles();
      unsubDirectConvs();
      unsubGroupMemberships();
      unsubGroupInvites();
      unsubMsgBlocks();
    };
  }, [authReady, user, emailVerified]);

  const memberBusinessIdsKey = useMemo(() => {
    const ownedIds = new Set(ownedBusinesses.map((b) => b.id));
    const ids = Array.from(
      new Set(
        activeMemberships
          .filter((m) => m.status === 'active' && !ownedIds.has(m.businessId))
          .map((m) => m.businessId),
      ),
    ).sort();
    return ids.join(',');
  }, [ownedBusinesses, activeMemberships]);

  // Listen to shared business records where the user is an active staff member
  useEffect(() => {
    if (!authReady || !user || !emailVerified || !membershipsLoaded) {
      setMemberBusinesses([]);
      setMemberBusinessesLoaded(false);
      return;
    }

    const ids = memberBusinessIdsKey ? memberBusinessIdsKey.split(',').filter(Boolean) : [];
    if (ids.length === 0) {
      setMemberBusinesses([]);
      setMemberBusinessesLoaded(true);
      return;
    }

    setMemberBusinessesLoaded(false);
    const resolvedMap = new Map<string, Business>();
    const settledIds = new Set<string>();
    const markSettled = (bizId: string) => {
      settledIds.add(bizId);
      if (settledIds.size >= ids.length) {
        setMemberBusinessesLoaded(true);
      }
    };

    const unsubs = ids.map((bizId) =>
      onSnapshot(
        doc(db, 'businesses', bizId),
        (snap) => {
          if (snap.exists()) {
            resolvedMap.set(bizId, snap.data() as Business);
          } else {
            resolvedMap.delete(bizId);
          }
          setMemberBusinesses(Array.from(resolvedMap.values()));
          markSettled(bizId);
        },
        (error) => {
          logDevWarn(`Firestore read fallback for shared business ${bizId}`, error);
          markSettled(bizId);
        },
      ),
    );

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [authReady, user?.uid, emailVerified, membershipsLoaded, memberBusinessIdsKey]);

  const businessesLoaded = ownedBusinessesLoaded && membershipsLoaded && memberBusinessesLoaded;

  const businesses = useMemo(() => {
    const map = new Map<string, Business>();
    for (const b of ownedBusinesses) {
      map.set(b.id, b);
    }
    for (const b of memberBusinesses) {
      if (!map.has(b.id)) {
        map.set(b.id, b);
      }
    }
    const uid = user?.uid;
    return Array.from(map.values()).sort((a, b) => {
      const aOwned = uid && a.ownerId === uid ? 0 : 1;
      const bOwned = uid && b.ownerId === uid ? 0 : 1;
      if (aOwned !== bOwned) return aOwned - bOwned;
      return a.name.localeCompare(b.name);
    });
  }, [ownedBusinesses, memberBusinesses, user?.uid]);

  const activeBusiness = useMemo(() => {
    if (businesses.length === 0) return null;
    if (optimisticActiveBizId) {
      const opt = businesses.find((b) => b.id === optimisticActiveBizId);
      if (opt) return opt;
    }
    if (profile?.activeBusinessId) {
      const found = businesses.find((b) => b.id === profile.activeBusinessId);
      if (found) return found;
    }
    return businesses[0];
  }, [businesses, optimisticActiveBizId, profile?.activeBusinessId]);

  const activeMembership = useMemo(() => {
    if (!activeBusiness) return null;
    return activeMemberships.find((m) => m.businessId === activeBusiness.id && m.status === 'active') ?? null;
  }, [activeBusiness?.id, activeMemberships]);

  const isActiveBusinessOwner = Boolean(
    activeBusiness && user && activeBusiness.ownerId === user.uid,
  );

  const activeBusinessRole: 'owner' | BusinessMemberRole | null = useMemo(() => {
    if (!activeBusiness || !user) return null;
    if (activeBusiness.ownerId === user.uid) return 'owner';
    return activeMembership?.role ?? null;
  }, [activeBusiness?.id, activeBusiness?.ownerId, user?.uid, activeMembership]);

  const activeBusinessPermissions: BusinessMemberPermissions = useMemo(() => {
    if (!activeBusiness || !user) return DEFAULT_BUSINESS_MEMBER_PERMISSIONS;
    if (activeBusiness.ownerId === user.uid || isAdmin) return FULL_OWNER_PERMISSIONS;
    return activeMembership?.permissions ?? DEFAULT_BUSINESS_MEMBER_PERMISSIONS;
  }, [activeBusiness?.id, activeBusiness?.ownerId, user?.uid, isAdmin, activeMembership]);

  const canAccessModule = useCallback(
    (module: BusinessModulePermission): boolean => {
      if (!activeBusiness || !user) return false;
      if (activeBusiness.ownerId === user.uid || isAdmin) return true;
      return Boolean(activeBusinessPermissions[module]);
    },
    [activeBusiness, user, isAdmin, activeBusinessPermissions],
  );

  const regionalFormat = useMemo<RegionalFormatOptions>(
    () => ({
      numberFormat: activeBusiness?.numberFormat || 'en-US',
      dateFormat: activeBusiness?.dateFormat || 'DD MMM YYYY',
      timezone: activeBusiness?.timezone || DEFAULT_TIMEZONE,
      language,
    }),
    [activeBusiness?.numberFormat, activeBusiness?.dateFormat, activeBusiness?.timezone, language],
  );

  const fmtMoney = useMemo(
    () => (amount: number, txCurrency?: SupportedCurrency) =>
      formatCurrency(amount, txCurrency || activeBusiness?.currency || 'TZS', regionalFormat),
    [activeBusiness?.currency, regionalFormat],
  );

  const fmtNum = useMemo(
    () => (value: number) => formatNumber(value, regionalFormat),
    [regionalFormat],
  );

  const fmtDate = useMemo(
    () => (isoDate: string) => formatDateShort(isoDate, regionalFormat),
    [regionalFormat],
  );

  const fmtDateTime = useMemo(
    () => (val: unknown) => formatDateTime(val, regionalFormat),
    [regionalFormat],
  );

  const [liveDateTick, setLiveDateTick] = useState<string>(() =>
    todayIsoDate(resolveWeeklyCycleTimezone(activeBusiness?.timezone)),
  );

  useEffect(() => {
    const tz = resolveWeeklyCycleTimezone(activeBusiness?.timezone);
    const checkDateRollover = () => {
      const next = todayIsoDate(tz);
      setLiveDateTick((prev) => (prev === next ? prev : next));
    };
    checkDateRollover();
    const timer = window.setInterval(checkDateRollover, 30_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        checkDateRollover();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', checkDateRollover);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', checkDateRollover);
    };
  }, [activeBusiness?.timezone]);

  const todayBizDate = useMemo(
    () => liveDateTick || todayIsoDate(resolveWeeklyCycleTimezone(activeBusiness?.timezone)),
    [liveDateTick, activeBusiness?.timezone],
  );

  const marketplaceListings = useMemo(() => {
    const map = new Map<string, MarketplaceListing>();
    for (const item of activePublicListings) map.set(item.id, item);
    for (const item of ownListings) map.set(item.id, item);
    return Array.from(map.values()).sort((a, b) => b.id.localeCompare(a.id));
  }, [activePublicListings, ownListings]);

  // Listen to active business collections with offline IndexedDB snapshot hydration
  useEffect(() => {
    if (!authReady || !user || !emailVerified || !activeBusiness) {
      setProducts([]);
      setSales([]);
      setDebts([]);
      setDebtPayments([]);
      setPurchases([]);
      setIncomes([]);
      setExpenses([]);
      setCustomers([]);
      setSuppliers([]);
      setEmployees([]);
      setFarms([]);
      setCrops([]);
      setHarvests([]);
      setVehicles([]);
      setDrivers([]);
      setShipments([]);
      setOwnListings([]);
      setMarketplaceOrders([]);
      setAiReports([]);
      setAuditLogs([]);
      setNotificationPreferences(null);
      setNotificationPrefLoaded(false);
      setDailyReports([]);
      setWeeklyReports([]);
      setStockMovements([]);
      setBusinessNotifications([]);
      setFcmTokens([]);
      setWorkspaceDataLoading(false);
      setPendingQueueOps([]);
      return;
    }

    let cancelled = false;
    const tier1StartedMs = Date.now();
    let tier1Recorded = false;
    setWorkspaceDataLoading(true);
    setNotificationPrefLoaded(false);
    // Tier 1 core business streams unlock the interactive workspace immediately
    let pendingTier1 = 8;
    const markTier1Loaded = () => {
      pendingTier1 -= 1;
      if (pendingTier1 <= 0) {
        setWorkspaceDataLoading(false);
        if (!tier1Recorded) {
          tier1Recorded = true;
          performanceMonitor.recordTier1BootTime(Date.now() - tier1StartedMs);
        }
      }
    };

    const bizId = activeBusiness.id;
    const actorUid = user.uid;
    const bizOwnerId = activeBusiness.ownerId;
    const isOwner = bizOwnerId === actorUid || isAdmin;
    const perms = isOwner ? FULL_OWNER_PERMISSIONS : activeBusinessPermissions;
    const hasPerm = (...keys: BusinessModulePermission[]) =>
      isOwner || keys.some((k) => Boolean(perms[k]));
    const scopeKey = `${actorUid}::${bizId}`;
    snapshotHydratedRef.current = '';

    // 1. Immediately hydrate IndexedDB snapshot for instant offline startup & weak-network shell
    void loadWorkspaceSnapshot(actorUid, bizId).then((snap) => {
      if (cancelled || !snap) return;
      snapshotHydratedRef.current = scopeKey;
      setCachedAtIso(snap.cachedAtIso);
      if (snap.lastVerifiedSyncAtIso) {
        setLastLiveSyncAtIso(snap.lastVerifiedSyncAtIso);
      }
      if (!navigator.onLine) {
        setDataFreshnessMode('cached');
      }
      setProducts((prev) => (prev.length === 0 ? snap.data.products || [] : prev));
      setSales((prev) => (prev.length === 0 ? snap.data.sales || [] : prev));
      setDebts((prev) => (prev.length === 0 ? snap.data.debts || [] : prev));
      setDebtPayments((prev) => (prev.length === 0 ? snap.data.debtPayments || [] : prev));
      setExpenses((prev) => (prev.length === 0 ? snap.data.expenses || [] : prev));
      setCustomers((prev) => (prev.length === 0 ? snap.data.customers || [] : prev));
      setMarketplaceOrders((prev) => (prev.length === 0 ? snap.data.marketplaceOrders || [] : prev));
      setShipments((prev) => (prev.length === 0 ? snap.data.shipments || [] : prev));
      setDailyReports((prev) => (prev.length === 0 ? snap.data.dailyReports || [] : prev));
      setWeeklyReports((prev) => (prev.length === 0 ? snap.data.weeklyReports || [] : prev));
      setWorkspaceDataLoading(false);
    });

    // Offline / weak-network failsafe so cached or empty shell renders within 1.5s
    const offlineGraceTimer = window.setTimeout(() => {
      if (!cancelled) setWorkspaceDataLoading(false);
    }, 1500);

    const unsubs: Array<() => void> = [];
    const initializedStreams = new Set<string>();
    const streamAttachTimeMs = new Map<string, number>();

    const listenBizCollection = <T extends { businessId: string; id: string }>(
      colName: string,
      setter: React.Dispatch<React.SetStateAction<T[]>>,
      sorter?: (a: T, b: T) => number,
      limitCount?: number,
      isTier1 = false,
      allowed = true,
      extraFilters: Array<ReturnType<typeof where>> = [],
    ) => {
      if (!allowed) {
        setter([]);
        if (isTier1) markTier1Loaded();
        return;
      }
      const queryCap = limitCount ? Math.max(limitCount * 2, 100) : 500;
      streamAttachTimeMs.set(colName, Date.now());
      const unsub = onSnapshot(
        query(collection(db, colName), where('businessId', '==', bizId), ...extraFilters, limit(queryCap)),
        (snap) => {
          const alreadyInit = initializedStreams.has(colName);
          if (alreadyInit && snap.docChanges().length === 0) {
            return;
          }
          if (!alreadyInit) {
            initializedStreams.add(colName);
            const attachedAt = streamAttachTimeMs.get(colName);
            if (attachedAt && !snap.metadata.fromCache) {
              performanceMonitor.recordFirestoreRead(Date.now() - attachedAt);
            }
          }

          const rawList = snap.docs
            .map((d) => d.data() as T)
            .filter((item) => item.businessId === bizId);
          const { items: list } = dedupeRecordsById(rawList);
          if (sorter) list.sort(sorter);
          setter(limitCount ? list.slice(0, limitCount) : list);

          if (!snap.metadata.fromCache && navigator.onLine) {
            setDataFreshnessMode((prev) => (prev === 'live' ? prev : 'live'));
            const nowMs = Date.now();
            if (nowMs - lastLiveSyncUpdateMsRef.current >= 5000) {
              lastLiveSyncUpdateMsRef.current = nowMs;
              setLastLiveSyncAtIso(new Date(nowMs).toISOString());
            }
          } else if (!navigator.onLine) {
            setDataFreshnessMode((prev) => (prev === 'cached' ? prev : 'cached'));
          }
          if (isTier1) markTier1Loaded();
        },
        (error) => {
          logDevWarn(`Firestore read fallback for ${colName}`, error);
          setDataFreshnessMode((prev) => (prev === 'cached' ? prev : 'cached'));
          if (isTier1) markTier1Loaded();
        },
      );
      unsubs.push(unsub);
    };

    // Tier 1: Core operational + Business Intelligence streams
    listenBizCollection<Product>(
      'products',
      setProducts,
      (a, b) => a.name.localeCompare(b.name),
      undefined,
      true,
      hasPerm('inventory', 'sales', 'reports', 'ai'),
    );

    // Dual-source real-time sales listener: businesses/{bizId}/sales + legacy top-level sales
    if (hasPerm('sales', 'reports', 'finance', 'ai', 'logistics')) {
      let subSalesCache: Sale[] = [];
      let topSalesCache: Sale[] = [];
      let salesTier1Settled = false;
      const settleSalesTier1 = () => {
        if (!salesTier1Settled) {
          salesTier1Settled = true;
          markTier1Loaded();
        }
      };
      const applyMergedSales = (fromCache: boolean) => {
        const merged = mergeSalesRecords(subSalesCache, topSalesCache).filter(
          (item) => item.businessId === bizId,
        );
        merged.sort((a, b) => b.saleDate.localeCompare(a.saleDate) || b.id.localeCompare(a.id));
        setSales(merged);
        if (!fromCache && navigator.onLine) {
          setDataFreshnessMode((prev) => (prev === 'live' ? prev : 'live'));
          const nowMs = Date.now();
          if (nowMs - lastLiveSyncUpdateMsRef.current >= 5000) {
            lastLiveSyncUpdateMsRef.current = nowMs;
            setLastLiveSyncAtIso(new Date(nowMs).toISOString());
          }
        } else if (!navigator.onLine) {
          setDataFreshnessMode((prev) => (prev === 'cached' ? prev : 'cached'));
        }
        settleSalesTier1();
      };

      unsubs.push(
        onSnapshot(
          query(collection(db, 'businesses', bizId, 'sales'), limit(500)),
          (snap) => {
            subSalesCache = snap.docs.map((d) => d.data() as Sale);
            applyMergedSales(snap.metadata.fromCache);
          },
          (error) => {
            logDevWarn('Firestore read fallback for business sales subcollection', error);
            settleSalesTier1();
          },
        ),
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'sales'), where('businessId', '==', bizId), limit(500)),
          (snap) => {
            topSalesCache = snap.docs.map((d) => d.data() as Sale);
            applyMergedSales(snap.metadata.fromCache);
          },
          (error) => {
            logDevWarn('Firestore read fallback for legacy sales collection', error);
            settleSalesTier1();
          },
        ),
      );
    } else {
      setSales([]);
      markTier1Loaded();
    }

    listenBizCollection<DebtRecord>(
      'debts',
      setDebts,
      (a, b) => a.dueDate.localeCompare(b.dueDate) || b.debtDate.localeCompare(a.debtDate),
      400,
      true,
      hasPerm('finance', 'sales', 'customers', 'reports', 'ai'),
    );
    listenBizCollection<Expense>(
      'expenses',
      setExpenses,
      (a, b) => b.expenseDate.localeCompare(a.expenseDate) || b.id.localeCompare(a.id),
      undefined,
      true,
      hasPerm('finance', 'reports'),
      bizOwnerId ? [where('ownerId', '==', bizOwnerId)] : [],
    );
    listenBizCollection<Customer>(
      'customers',
      setCustomers,
      (a, b) => a.name.localeCompare(b.name),
      undefined,
      true,
      hasPerm('customers', 'sales', 'reports'),
    );
    listenBizCollection<DailyBusinessReport>(
      'daily_business_reports',
      setDailyReports,
      (a, b) => b.reportDate.localeCompare(a.reportDate),
      60,
      true,
      hasPerm('reports'),
    );
    listenBizCollection<BusinessNotification>(
      'business_notifications',
      setBusinessNotifications,
      (a, b) => b.reportDate.localeCompare(a.reportDate) || b.id.localeCompare(a.id),
      150,
      true,
      hasPerm('reports', 'sales', 'inventory', 'finance', 'logistics'),
    );

    if (hasPerm('reports')) {
      const prefDocId = getPreferenceDocId(bizOwnerId, bizId);
      unsubs.push(
        onSnapshot(
          doc(db, 'notification_preferences', prefDocId),
          (snap) => {
            setNotificationPreferences(snap.exists() ? (snap.data() as NotificationPreferences) : null);
            setNotificationPrefLoaded(true);
            markTier1Loaded();
          },
          (error) => {
            logDevWarn('Firestore read fallback for notification_preferences', error);
            setNotificationPrefLoaded(true);
            markTier1Loaded();
          },
        ),
      );
    } else {
      setNotificationPreferences(null);
      setNotificationPrefLoaded(true);
      markTier1Loaded();
    }

    // Tier 2: Deferred secondary operational modules to avoid listener congestion on low-end Android startup
    const attachTier2Listeners = () => {
      if (cancelled) return;
      listenBizCollection<DebtPaymentRecord>(
        'debt_payments',
        setDebtPayments,
        (a, b) => b.paymentDate.localeCompare(a.paymentDate) || b.id.localeCompare(a.id),
        500,
        false,
        hasPerm('finance', 'sales', 'customers', 'reports'),
      );
      listenBizCollection<Purchase>(
        'purchases',
        setPurchases,
        (a, b) => b.purchaseDate.localeCompare(a.purchaseDate) || b.id.localeCompare(a.id),
        undefined,
        false,
        hasPerm('finance', 'reports', 'ai'),
      );
      listenBizCollection<Income>(
        'incomes',
        setIncomes,
        (a, b) => b.incomeDate.localeCompare(a.incomeDate) || b.id.localeCompare(a.id),
        undefined,
        false,
        hasPerm('finance', 'reports', 'ai'),
      );
      listenBizCollection<Supplier>(
        'suppliers',
        setSuppliers,
        (a, b) => a.name.localeCompare(b.name),
        undefined,
        false,
        hasPerm('customers', 'inventory', 'finance'),
      );
      listenBizCollection<Employee>(
        'employees',
        setEmployees,
        (a, b) => a.fullName.localeCompare(b.fullName),
        undefined,
        false,
        hasPerm('customers', 'finance'),
      );
      listenBizCollection<Farm>(
        'farms',
        setFarms,
        (a, b) => a.name.localeCompare(b.name),
        undefined,
        false,
        hasPerm('inventory', 'reports', 'ai'),
      );
      listenBizCollection<Crop>(
        'crops',
        setCrops,
        (a, b) => b.plantedDate.localeCompare(a.plantedDate),
        undefined,
        false,
        hasPerm('inventory', 'reports', 'ai'),
      );
      listenBizCollection<Harvest>(
        'harvests',
        setHarvests,
        (a, b) => b.harvestDate.localeCompare(a.harvestDate),
        undefined,
        false,
        hasPerm('inventory', 'reports', 'ai'),
      );
      listenBizCollection<Vehicle>(
        'vehicles',
        setVehicles,
        (a, b) => a.registration.localeCompare(b.registration),
        undefined,
        false,
        hasPerm('logistics'),
      );
      listenBizCollection<Driver>(
        'drivers',
        setDrivers,
        (a, b) => a.fullName.localeCompare(b.fullName),
        undefined,
        false,
        hasPerm('logistics'),
      );
      listenBizCollection<Shipment>(
        'shipments',
        setShipments,
        (a, b) => b.scheduledDate.localeCompare(a.scheduledDate),
        undefined,
        false,
        hasPerm('logistics', 'sales', 'reports'),
      );
      if (FEATURE_FLAGS.ENABLE_MARKETPLACE) {
        listenBizCollection<MarketplaceOrder>(
          'marketplace_orders',
          setMarketplaceOrders,
          (a, b) => b.orderDate.localeCompare(a.orderDate),
          undefined,
          false,
          hasPerm('sales'),
        );
      } else {
        setMarketplaceOrders([]);
      }
      listenBizCollection<AiReport>(
        'ai_reports',
        setAiReports,
        (a, b) => b.id.localeCompare(a.id),
        undefined,
        false,
        hasPerm('ai'),
      );
      listenBizCollection<AuditLog>(
        'audit_logs',
        setAuditLogs,
        (a, b) => b.id.localeCompare(a.id),
        150,
        false,
        hasPerm('settings', 'reports'),
      );
      listenBizCollection<FcmDeviceToken>(
        'fcm_tokens',
        setFcmTokens,
        (a, b) => b.id.localeCompare(a.id),
        20,
        false,
        true,
        [where('ownerId', '==', actorUid)],
      );
      listenBizCollection<WeeklyBusinessReport>(
        'weekly_business_reports',
        setWeeklyReports,
        (a, b) => b.weekStartDate.localeCompare(a.weekStartDate),
        52,
        false,
        hasPerm('reports', 'ai'),
      );
      listenBizCollection<StockMovementRecord>(
        'stock_movements',
        setStockMovements,
        (a, b) => b.id.localeCompare(a.id),
        400,
        false,
        hasPerm('inventory', 'reports', 'ai'),
      );

      if (FEATURE_FLAGS.ENABLE_MARKETPLACE && hasPerm('sales')) {
        unsubs.push(
          onSnapshot(
            query(collection(db, 'marketplace_listings'), where('businessId', '==', bizId), limit(100)),
            (snap) => {
              if (initializedStreams.has('mkt_own') && snap.docChanges().length === 0) return;
              initializedStreams.add('mkt_own');
              setOwnListings(
                dedupeRecordsById(
                  snap.docs
                    .map((d) => d.data() as MarketplaceListing)
                    .filter((l) => l.businessId === bizId),
                ).items,
              );
            },
            (error) => {
              logDevWarn('Firestore read fallback for own marketplace_listings', error);
            },
          ),
        );
      } else {
        setOwnListings([]);
      }
    };

    const tier2Timer = window.setTimeout(attachTier2Listeners, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(offlineGraceTimer);
      window.clearTimeout(tier2Timer);
      unsubs.forEach((fn) => fn());
    };
  }, [authReady, user?.uid, emailVerified, activeBusiness?.id, activeBusiness?.ownerId, activeBusinessRole, activeBusinessPermissions, isAdmin]);

  // Public NEXORA MARKET discovery feed (paused while ENABLE_MARKETPLACE is false)
  useEffect(() => {
    if (!FEATURE_FLAGS.ENABLE_MARKETPLACE || !authReady || !user || !emailVerified) {
      setActivePublicListings([]);
      return;
    }
    let initialized = false;
    const unsub = onSnapshot(
      query(collection(db, 'marketplace_listings'), where('status', '==', 'active'), limit(120)),
      (snap) => {
        if (initialized && snap.docChanges().length === 0) return;
        initialized = true;
        setActivePublicListings(
          dedupeRecordsById(snap.docs.map((d) => d.data() as MarketplaceListing)).items,
        );
      },
      (error) => {
        logDevWarn('Firestore read fallback for active marketplace_listings', error);
      },
    );
    return () => unsub();
  }, [authReady, user?.uid, emailVerified]);

  // Keep queued offline operations loaded & reactive for instant UI overlay
  useEffect(() => {
    if (!user || !activeBusiness?.id) {
      setPendingQueueOps([]);
      return;
    }
    let mounted = true;
    const refresh = () => {
      void listQueuedOperationsForScope(user.uid, activeBusiness.id).then((ops) => {
        if (mounted) setPendingQueueOps(ops);
      });
    };
    refresh();
    window.addEventListener('nexora:offline-queue-updated', refresh);
    return () => {
      mounted = false;
      window.removeEventListener('nexora:offline-queue-updated', refresh);
    };
  }, [user?.uid, activeBusiness?.id]);

  // Debounce-save IndexedDB snapshot when live workspace data updates
  useEffect(() => {
    if (!user || !activeBusiness || workspaceDataLoading || !isOnline) return;
    if (
      products.length === 0 &&
      sales.length === 0 &&
      debts.length === 0 &&
      expenses.length === 0 &&
      customers.length === 0 &&
      shipments.length === 0 &&
      dailyReports.length === 0
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      void saveWorkspaceSnapshot({
        uid: user.uid,
        businessId: activeBusiness.id,
        data: {
          business: activeBusiness,
          products,
          sales,
          debts,
          debtPayments,
          expenses,
          customers,
          marketplaceOrders,
          shipments,
          dailyReports,
          weeklyReports,
        },
        lastVerifiedSyncAtIso: lastLiveSyncAtIso || undefined,
      }).then(() => {
        setCachedAtIso(new Date().toISOString());
      });
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [
    user?.uid,
    activeBusiness,
    workspaceDataLoading,
    isOnline,
    products,
    sales,
    debts,
    debtPayments,
    expenses,
    customers,
    marketplaceOrders,
    shipments,
    dailyReports,
    weeklyReports,
    lastLiveSyncAtIso,
  ]);

  const verifiedWorkspace = useMemo(() => {
    const pRes = dedupeRecordsById(products);
    const sRes = dedupeRecordsById(sales);
    const dRes = dedupeRecordsById(debts);
    const dpRes = dedupeRecordsById(debtPayments);
    const eRes = dedupeRecordsById(expenses);
    const cRes = dedupeRecordsById(customers);
    const iRes = dedupeRecordsById(incomes);
    const purRes = dedupeRecordsById(purchases);
    const shpRes = dedupeRecordsById(shipments);
    const ordRes = dedupeRecordsById(marketplaceOrders);
    const duplicateCount =
      pRes.duplicateCount +
      sRes.duplicateCount +
      dRes.duplicateCount +
      dpRes.duplicateCount +
      eRes.duplicateCount +
      cRes.duplicateCount +
      iRes.duplicateCount +
      purRes.duplicateCount +
      shpRes.duplicateCount +
      ordRes.duplicateCount;
    if (duplicateCount > 0) {
      performanceMonitor.recordDedupedDuplicate(duplicateCount);
    }
    return {
      products: pRes.items,
      sales: sRes.items,
      debts: dRes.items,
      debtPayments: dpRes.items,
      expenses: eRes.items,
      customers: cRes.items,
      incomes: iRes.items,
      purchases: purRes.items,
      shipments: shpRes.items,
      marketplaceOrders: ordRes.items,
      duplicateCount,
    };
  }, [products, sales, debts, debtPayments, expenses, customers, incomes, purchases, shipments, marketplaceOrders]);

  const overlaidWorkspace = useMemo(
    () =>
      overlayPendingOperationsOnWorkspaceData({
        products: verifiedWorkspace.products,
        sales: verifiedWorkspace.sales,
        debts: verifiedWorkspace.debts,
        debtPayments: verifiedWorkspace.debtPayments,
        expenses: verifiedWorkspace.expenses,
        customers: verifiedWorkspace.customers,
        marketplaceOrders: verifiedWorkspace.marketplaceOrders,
        shipments: verifiedWorkspace.shipments,
        queue: pendingQueueOps,
        activeUid: user?.uid,
        activeBusinessId: activeBusiness?.id,
      }),
    [
      verifiedWorkspace.products,
      verifiedWorkspace.sales,
      verifiedWorkspace.debts,
      verifiedWorkspace.debtPayments,
      verifiedWorkspace.expenses,
      verifiedWorkspace.customers,
      verifiedWorkspace.marketplaceOrders,
      verifiedWorkspace.shipments,
      pendingQueueOps,
      user?.uid,
      activeBusiness?.id,
    ],
  );

  const debtMetrics = useMemo(
    () =>
      computeDebtDashboardMetrics(overlaidWorkspace.debts, overlaidWorkspace.debtPayments, {
        todayIso: todayBizDate,
        businessId: activeBusiness?.id,
      }),
    [overlaidWorkspace.debts, overlaidWorkspace.debtPayments, todayBizDate, activeBusiness?.id],
  );

  const currentWeekPreview = useMemo<WeeklyBusinessReport | null>(() => {
    if (!activeBusiness) return null;
    const tz = resolveWeeklyCycleTimezone(activeBusiness.timezone);
    const bounds = getWeeklyCycleBounds(todayBizDate, tz);
    const prevClosed =
      weeklyReports.find(
        (r) =>
          r.businessId === activeBusiness.id &&
          r.status === 'closed' &&
          r.weekStartDate === bounds.previousWeekStartDate,
      ) || null;
    return computeWeeklyBusinessReport({
      businessId: activeBusiness.id,
      ownerId: activeBusiness.ownerId,
      businessName: activeBusiness.name,
      currency: activeBusiness.currency,
      timezone: tz,
      weekStartDate: bounds.weekStartDate,
      status: 'open',
      generationSource: 'manual',
      sales: overlaidWorkspace.sales,
      expenses: overlaidWorkspace.expenses,
      incomes: verifiedWorkspace.incomes,
      purchases: verifiedWorkspace.purchases,
      products: overlaidWorkspace.products,
      debts: overlaidWorkspace.debts,
      debtPayments: overlaidWorkspace.debtPayments,
      stockMovements,
      previousWeekReport: prevClosed,
    });
  }, [
    activeBusiness,
    weeklyReports,
    overlaidWorkspace.sales,
    overlaidWorkspace.expenses,
    overlaidWorkspace.products,
    overlaidWorkspace.debts,
    overlaidWorkspace.debtPayments,
    verifiedWorkspace.incomes,
    verifiedWorkspace.purchases,
    stockMovements,
  ]);

  const debtReminders = useMemo(
    () =>
      generateDebtReminders(overlaidWorkspace.debts, {
        todayIso: todayBizDate,
        currency: activeBusiness?.currency || 'TZS',
        language,
        businessId: activeBusiness?.id,
      }),
    [overlaidWorkspace.debts, todayBizDate, activeBusiness?.currency, activeBusiness?.id, language],
  );

  // Listen for FCM foreground messages
  useEffect(() => {
    let cleanup = () => {};
    let active = true;
    void subscribeForegroundPushMessages((payload) => {
      if (!active) return;
      setForegroundPushToast({
        title: payload.title,
        body: payload.body,
        route: payload.route,
        businessId: payload.businessId,
      });
      showBrowserNotificationSafe(payload.title, payload.body, payload.route, payload.notificationId);
    }).then((unsub) => {
      if (active) cleanup = unsub;
      else unsub();
    });
    return () => {
      active = false;
      cleanup();
    };
  }, []);

  // Silently refresh FCM token when permission is granted and push notifications are enabled
  const refreshedTokenBizRef = useRef<string>('');
  useEffect(() => {
    if (
      !authReady ||
      !user ||
      !emailVerified ||
      !activeBusiness ||
      !notificationPrefLoaded ||
      !notificationPreferences?.pushEnabled
    ) {
      return;
    }
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    const key = `${user.uid}:${activeBusiness.id}`;
    if (refreshedTokenBizRef.current === key) return;
    refreshedTokenBizRef.current = key;
    void refreshPushTokenIfGranted({
      ownerId: user.uid,
      businessId: activeBusiness.id,
    });
  }, [
    authReady,
    user,
    emailVerified,
    activeBusiness?.id,
    notificationPrefLoaded,
    notificationPreferences?.pushEnabled,
  ]);

  const unreadBusinessNotifCount = useMemo(
    () =>
      businessNotifications.filter(
        (n) => !n.isRead && n.status !== 'resolved' && n.status !== 'dismissed',
      ).length,
    [businessNotifications],
  );

  const smartAlertEvaluation = useMemo<BusinessSmartAlertEvaluation | null>(() => {
    if (!activeBusiness) return null;
    const latestReport = dailyReports[0] || null;
    const latestClosedWeeklyReport =
      weeklyReports
        .filter((r) => r.businessId === activeBusiness.id && r.status === 'closed')
        .sort((a, b) => (b.weekStartDate || '').localeCompare(a.weekStartDate || ''))[0] || null;
    return evaluateSmartBusinessAlerts({
      business: activeBusiness,
      ownerId: activeBusiness.ownerId,
      products: verifiedWorkspace.products,
      sales: verifiedWorkspace.sales,
      debts: verifiedWorkspace.debts,
      debtPayments: verifiedWorkspace.debtPayments,
      purchases: verifiedWorkspace.purchases,
      expenses: verifiedWorkspace.expenses,
      incomes: verifiedWorkspace.incomes,
      shipments: verifiedWorkspace.shipments,
      customers: verifiedWorkspace.customers,
      latestReport,
      latestWeeklyReport: latestClosedWeeklyReport,
      preferences: notificationPreferences,
      language,
    });
  }, [
    activeBusiness,
    dailyReports,
    weeklyReports,
    verifiedWorkspace.products,
    verifiedWorkspace.sales,
    verifiedWorkspace.debts,
    verifiedWorkspace.debtPayments,
    verifiedWorkspace.purchases,
    verifiedWorkspace.expenses,
    verifiedWorkspace.incomes,
    verifiedWorkspace.shipments,
    verifiedWorkspace.customers,
    notificationPreferences,
    language,
  ]);

  const lastSmartReconcileSigRef = useRef<string>('');
  const notifiedPushKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (
      !authReady ||
      !user ||
      !emailVerified ||
      !activeBusiness ||
      workspaceDataLoading ||
      !smartAlertEvaluation ||
      !isOnline ||
      profile?.accountStatus === 'suspended'
    ) {
      return;
    }

    const canWriteAlerts =
      isActiveBusinessOwner ||
      isAdmin ||
      canAccessModule('reports') ||
      canAccessModule('sales') ||
      canAccessModule('inventory') ||
      canAccessModule('finance') ||
      canAccessModule('logistics');
    if (!canWriteAlerts) return;

    const sig = [
      activeBusiness.id,
      smartAlertEvaluation.reportDate,
      smartAlertEvaluation.alerts
        .map((a) => `${a.id}:${a.fingerprint || ''}:${a.severity}`)
        .join(','),
      businessNotifications
        .filter((n) => n.id.startsWith(`smart_${activeBusiness.id}_`) && n.status !== 'resolved' && n.status !== 'dismissed')
        .map((n) => `${n.id}:${n.status || 'active'}:${n.fingerprint || ''}`)
        .join(','),
    ].join('|');

    if (lastSmartReconcileSigRef.current === sig) return;

    const timer = window.setTimeout(() => {
      lastSmartReconcileSigRef.current = sig;
      void reconcileAndPersistSmartAlerts({
        businessId: activeBusiness.id,
        candidates: smartAlertEvaluation.alerts,
        existing: businessNotifications.filter((n) => n.businessId === activeBusiness.id),
      });
    }, 1800);

    return () => window.clearTimeout(timer);
  }, [
    authReady,
    user?.uid,
    emailVerified,
    activeBusiness?.id,
    workspaceDataLoading,
    smartAlertEvaluation,
    businessNotifications,
    isOnline,
    profile?.accountStatus,
    isActiveBusinessOwner,
    isAdmin,
    canAccessModule,
  ]);

  // Trigger browser notification once per newly persisted unread critical/warning smart alert
  useEffect(() => {
    if (
      !authReady ||
      !user ||
      !emailVerified ||
      !activeBusiness ||
      !notificationPreferences?.pushEnabled ||
      typeof Notification === 'undefined' ||
      Notification.permission !== 'granted'
    ) {
      return;
    }

    const pendingPush = businessNotifications.find(
      (n) =>
        n.businessId === activeBusiness.id &&
        n.status !== 'resolved' &&
        n.status !== 'dismissed' &&
        !n.isRead &&
        !n.pushDelivered &&
        (n.severity === 'critical' || n.severity === 'warning'),
    );
    if (!pendingPush) return;

    const memKey = `${pendingPush.id}:${pendingPush.fingerprint || pendingPush.reportDate}`;
    if (notifiedPushKeysRef.current.has(memKey)) return;
    notifiedPushKeysRef.current.add(memKey);

    const matchingReminder =
      pendingPush.relatedEntityType === 'debt' && pendingPush.relatedEntityId
        ? debtReminders.find((r) => r.debtId === pendingPush.relatedEntityId)
        : undefined;
    const branded = buildBrandedFcmPayload({
      notification: {
        ...pendingPush,
        businessName: pendingPush.businessName || activeBusiness.name,
      },
      pushBodyOverride: matchingReminder?.pushBody,
      language,
    });

    showBrowserNotificationSafe(branded.title, branded.body, branded.route);
    setForegroundPushToast({
      title: branded.title,
      body: branded.body,
      route: branded.route,
      businessId: activeBusiness.id,
    });
    void markNotificationPushDelivered(pendingPush.id);
  }, [
    authReady,
    user?.uid,
    emailVerified,
    activeBusiness?.id,
    activeBusiness?.name,
    notificationPreferences?.pushEnabled,
    businessNotifications,
    debtReminders,
    language,
  ]);

  const saveNotificationPreferences = async (patch: {
    enabled: boolean;
    preferredTime: string;
    pushEnabled: boolean;
    categories: NotificationCategoriesConfig;
    monthlyExpenseBudget?: number;
    expiryAlertDays?: number;
    paymentReminderDays?: number;
    salesDropThresholdPct?: number;
    timezone?: string;
    language?: SupportedLanguage;
    morningEnabled?: boolean;
    morningTime?: string;
    eveningEnabled?: boolean;
    eveningTime?: string;
    quietHours?: { enabled: boolean; start: string; end: string };
    instantEvents?: NotificationPreferences['instantEvents'];
  }) => {
    if (!user || !activeBusiness) return;
    const effectiveBusiness =
      patch.timezone && patch.timezone !== activeBusiness.timezone
        ? { ...activeBusiness, timezone: patch.timezone }
        : activeBusiness;
    await upsertNotificationPreferences({
      ownerId: activeBusiness.ownerId,
      business: effectiveBusiness,
      language: patch.language || language,
      enabled: patch.enabled,
      preferredTime: patch.preferredTime,
      pushEnabled: patch.pushEnabled,
      categories: patch.categories,
      monthlyExpenseBudget: patch.monthlyExpenseBudget,
      expiryAlertDays: patch.expiryAlertDays,
      paymentReminderDays: patch.paymentReminderDays,
      salesDropThresholdPct: patch.salesDropThresholdPct,
      lastSentDate: notificationPreferences?.lastSentDate,
      morningEnabled: patch.morningEnabled,
      morningTime: patch.morningTime,
      eveningEnabled: patch.eveningEnabled,
      eveningTime: patch.eveningTime,
      quietHours: patch.quietHours,
      instantEvents: patch.instantEvents,
    });
  };

  const generateDailyReportNow = useCallback(
    async (source: DailyReportGenerationSource = 'manual') => {
      if (!user || !emailVerified || !activeBusiness) return null;
      if (inFlightDailyReportRef.current) {
        return inFlightDailyReportRef.current;
      }
      const runPromise = (async () => {
        setGeneratingDailyReport(true);
        try {
          const idToken = await user.getIdToken();
          const result = await generateAndPersistDailyReport({
            idToken,
            ownerId: activeBusiness.ownerId,
            business: activeBusiness,
            language,
            preferences: notificationPreferences,
            source,
            products: verifiedWorkspace.products,
            sales: verifiedWorkspace.sales,
            expenses: verifiedWorkspace.expenses,
            incomes: verifiedWorkspace.incomes,
            purchases: verifiedWorkspace.purchases,
            shipments: verifiedWorkspace.shipments,
            crops,
          });

          const leadNotif = result.notifications[0];
          if (
            leadNotif &&
            (notificationPreferences?.pushEnabled ?? false) &&
            typeof Notification !== 'undefined' &&
            Notification.permission === 'granted'
          ) {
            showBrowserNotificationSafe(leadNotif.title, leadNotif.message, leadNotif.route, leadNotif.id);
          }

          if (leadNotif) {
            setForegroundPushToast({
              title: leadNotif.title,
              body: leadNotif.message,
              route: leadNotif.route,
            });
          }

          return result;
        } finally {
          inFlightDailyReportRef.current = null;
          setGeneratingDailyReport(false);
        }
      })();
      inFlightDailyReportRef.current = runPromise;
      return runPromise;
    },
    [
      user,
      emailVerified,
      activeBusiness,
      language,
      notificationPreferences,
      verifiedWorkspace,
      crops,
    ],
  );

  // Seed default notification preferences for a newly opened workspace
  useEffect(() => {
    if (
      !authReady ||
      !user ||
      !emailVerified ||
      !activeBusiness ||
      workspaceDataLoading ||
      !notificationPrefLoaded ||
      notificationPreferences ||
      !canAccessModule('reports')
    ) {
      return;
    }
    if (seededPrefBizRef.current === activeBusiness.id) return;
    seededPrefBizRef.current = activeBusiness.id;
    const bizNotifs = activeBusiness.notifications;
    void upsertNotificationPreferences({
      ownerId: activeBusiness.ownerId,
      business: activeBusiness,
      language,
      enabled: bizNotifs?.dailyDigest ?? true,
      preferredTime: DEFAULT_DAILY_NOTIFICATION_TIME,
      pushEnabled: false,
      categories: {
        dailySummary: bizNotifs?.dailyDigest ?? true,
        salesReports: true,
        lowStock: bizNotifs?.lowStock ?? true,
        expenseAlerts: true,
        payments: bizNotifs?.debts ?? true,
      },
    }).catch(() => {
      seededPrefBizRef.current = '';
    });
  }, [
    authReady,
    user,
    emailVerified,
    activeBusiness,
    workspaceDataLoading,
    notificationPrefLoaded,
    notificationPreferences,
    language,
    canAccessModule,
  ]);

  // Automatic catch-up execution when user opens app past their preferred daily schedule time
  useEffect(() => {
    if (
      !authReady ||
      !user ||
      !emailVerified ||
      !activeBusiness ||
      !businessesSynced ||
      workspaceDataLoading ||
      !notificationPrefLoaded ||
      !notificationPreferences ||
      !notificationPreferences.enabled ||
      generatingDailyReport
    ) {
      return;
    }
    if (!isOnline || profile?.accountStatus === 'suspended') return;

    const tz = notificationPreferences.timezone || activeBusiness.timezone || DEFAULT_TIMEZONE;
    const due = isScheduleDue(
      notificationPreferences.preferredTime || DEFAULT_DAILY_NOTIFICATION_TIME,
      tz,
      notificationPreferences.lastSentDate,
    );
    if (!due) return;

    const runKey = `${activeBusiness.id}:${todayBizDate}`;
    if (autoCatchupRunKeyRef.current === runKey) return;
    autoCatchupRunKeyRef.current = runKey;

    void generateDailyReportNow('auto_catchup').catch((err) => {
      logDevWarn('Auto daily catch-up report skipped', err);
    });
  }, [
    authReady,
    user,
    emailVerified,
    activeBusiness,
    businessesSynced,
    workspaceDataLoading,
    notificationPrefLoaded,
    notificationPreferences,
    generatingDailyReport,
    isOnline,
    profile?.accountStatus,
    todayBizDate,
    generateDailyReportNow,
  ]);

  const refreshWeeklyCycleNow = useCallback(
    async (source: WeeklyReportGenerationSource = 'manual') => {
      if (!user || !emailVerified || !activeBusiness || !isOnline) return;
      if (!canAccessModule('reports')) return;
      if (inFlightWeeklySyncRef.current) {
        return inFlightWeeklySyncRef.current;
      }

      const task = (async () => {
        setWeeklyClosingBusy(true);
        try {
          const result = await syncBusinessWeeklyCycle({
            business: activeBusiness,
            sales: verifiedWorkspace.sales,
            expenses: verifiedWorkspace.expenses,
            incomes: verifiedWorkspace.incomes,
            purchases: verifiedWorkspace.purchases,
            products: verifiedWorkspace.products,
            debts: verifiedWorkspace.debts,
            debtPayments: verifiedWorkspace.debtPayments,
            stockMovements,
            existingReports: weeklyReports,
            source,
          });
          if (result.createdReports.length > 0 || result.reconciledReports.length > 0) {
            setWeeklyReports(result.allClosedReports);
          }
        } catch (err) {
          logDevWarn('Weekly cycle sync skipped', err);
        } finally {
          setWeeklyClosingBusy(false);
          inFlightWeeklySyncRef.current = null;
        }
      })();

      inFlightWeeklySyncRef.current = task;
      return task;
    },
    [
      user,
      emailVerified,
      activeBusiness,
      isOnline,
      canAccessModule,
      verifiedWorkspace.sales,
      verifiedWorkspace.expenses,
      verifiedWorkspace.incomes,
      verifiedWorkspace.purchases,
      verifiedWorkspace.products,
      verifiedWorkspace.debts,
      verifiedWorkspace.debtPayments,
      stockMovements,
      weeklyReports,
    ],
  );

  const runWeeklyAiAnalysis = useCallback(
    async (report: WeeklyBusinessReport): Promise<WeeklyAiInsights> => {
      if (!user) {
        throw new Error('Authentication required');
      }
      const insights = await requestWeeklyAiAnalysis({
        user,
        report,
        language,
        persistToFirestore: report.status === 'closed' && isOnline,
      });
      if (report.status === 'closed') {
        setWeeklyReports((prev) =>
          prev.map((item) => (item.id === report.id ? { ...item, aiInsights: insights } : item)),
        );
      }
      return insights;
    },
    [user, language, isOnline],
  );

  useEffect(() => {
    if (
      !authReady ||
      !user ||
      !emailVerified ||
      !activeBusiness ||
      !businessesSynced ||
      workspaceDataLoading ||
      !isOnline ||
      profile?.accountStatus === 'suspended' ||
      !canAccessModule('reports')
    ) {
      return;
    }
    const tz = resolveWeeklyCycleTimezone(activeBusiness.timezone);
    const bounds = getWeeklyCycleBounds(todayBizDate, tz);
    const salesTotalCents = Math.round(
      verifiedWorkspace.sales.reduce((acc, s) => acc + Number(s.totalAmount || 0) + Number(s.amountPaid || 0), 0) * 100,
    );
    const expensesTotalCents = Math.round(
      verifiedWorkspace.expenses.reduce((acc, e) => acc + Number(e.amount || 0), 0) * 100,
    );
    const paymentsTotalCents = Math.round(
      verifiedWorkspace.debtPayments.reduce((acc, dp) => acc + Number(dp.amountPaid || 0), 0) * 100,
    );
    const sig = [
      activeBusiness.id,
      bounds.weekStartDate,
      verifiedWorkspace.sales.length,
      salesTotalCents,
      verifiedWorkspace.expenses.length,
      expensesTotalCents,
      verifiedWorkspace.incomes.length,
      verifiedWorkspace.purchases.length,
      verifiedWorkspace.debtPayments.length,
      paymentsTotalCents,
      stockMovements.length,
      weeklyReports.length,
    ].join('|');

    if (autoCloseWeeklyKeyRef.current === sig) return;
    autoCloseWeeklyKeyRef.current = sig;

    const timer = window.setTimeout(() => {
      void refreshWeeklyCycleNow('auto_catchup');
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [
    authReady,
    user,
    emailVerified,
    activeBusiness,
    businessesSynced,
    workspaceDataLoading,
    isOnline,
    profile?.accountStatus,
    canAccessModule,
    todayBizDate,
    verifiedWorkspace.sales,
    verifiedWorkspace.expenses,
    verifiedWorkspace.incomes.length,
    verifiedWorkspace.purchases.length,
    verifiedWorkspace.debtPayments,
    stockMovements.length,
    weeklyReports.length,
    refreshWeeklyCycleNow,
  ]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let reconcileTimer: number | undefined;
    const onOfflineSyncCompleted = () => {
      if (!authReady || !user || !emailVerified || !activeBusiness || !isOnline || !canAccessModule('reports')) {
        return;
      }
      if (reconcileTimer) window.clearTimeout(reconcileTimer);
      reconcileTimer = window.setTimeout(() => {
        void refreshWeeklyCycleNow('offline_reconcile');
      }, 1200);
    };
    window.addEventListener('nexora:offline-sync-completed', onOfflineSyncCompleted);
    return () => {
      if (reconcileTimer) window.clearTimeout(reconcileTimer);
      window.removeEventListener('nexora:offline-sync-completed', onOfflineSyncCompleted);
    };
  }, [authReady, user, emailVerified, activeBusiness, isOnline, canAccessModule, refreshWeeklyCycleNow]);

  // Debounced verified-change BI alert refresh: refreshes today's daily business alerts
  // strictly when server-confirmed business records change (ignores unconfirmed offline queue items).
  const verifiedBiSignature = useMemo(() => {
    if (!activeBusiness) return '';
    const todaySalesSum = verifiedWorkspace.sales
      .filter((s) => s.saleDate === todayBizDate)
      .reduce((acc, s) => acc + s.totalAmount, 0);
    const todayExpensesSum = verifiedWorkspace.expenses
      .filter((e) => e.expenseDate === todayBizDate)
      .reduce((acc, e) => acc + e.amount, 0);
    const unpaidSum = verifiedWorkspace.sales.reduce((acc, s) => acc + Math.max(0, s.balanceDue), 0);
    const lowStockCount = verifiedWorkspace.products.filter(
      (p) => p.status === 'active' && p.quantity <= p.minStockLevel,
    ).length;
    return [
      activeBusiness.id,
      todayBizDate,
      verifiedWorkspace.sales.length,
      Math.round(todaySalesSum * 100),
      verifiedWorkspace.expenses.length,
      Math.round(todayExpensesSum * 100),
      Math.round(unpaidSum * 100),
      lowStockCount,
    ].join('|');
  }, [activeBusiness, todayBizDate, verifiedWorkspace]);

  const prevBiSignatureRef = useRef<string>('');
  const lastBiAutoRefreshMsRef = useRef<number>(0);

  useEffect(() => {
    if (
      !authReady ||
      !user ||
      !emailVerified ||
      !activeBusiness ||
      workspaceDataLoading ||
      !notificationPrefLoaded ||
      !notificationPreferences?.enabled ||
      !isOnline ||
      generatingDailyReport ||
      profile?.accountStatus === 'suspended'
    ) {
      return;
    }

    if (!prevBiSignatureRef.current || !prevBiSignatureRef.current.startsWith(`${activeBusiness.id}|`)) {
      prevBiSignatureRef.current = verifiedBiSignature;
      return;
    }

    if (prevBiSignatureRef.current === verifiedBiSignature) return;
    prevBiSignatureRef.current = verifiedBiSignature;

    const todayReportExists = dailyReports.some((r) => r.reportDate === todayBizDate);
    if (!todayReportExists) return;

    const nowMs = Date.now();
    if (nowMs - lastBiAutoRefreshMsRef.current < 15_000) return;

    const timer = window.setTimeout(() => {
      lastBiAutoRefreshMsRef.current = Date.now();
      void generateDailyReportNow('auto_catchup').catch((err) => {
        logDevWarn('Verified BI auto-refresh skipped', err);
      });
    }, 3500);

    return () => window.clearTimeout(timer);
  }, [
    authReady,
    user,
    emailVerified,
    activeBusiness,
    workspaceDataLoading,
    notificationPrefLoaded,
    notificationPreferences?.enabled,
    isOnline,
    generatingDailyReport,
    profile?.accountStatus,
    verifiedBiSignature,
    dailyReports,
    todayBizDate,
    generateDailyReportNow,
  ]);

  const markBusinessNotificationRead = async (notif: BusinessNotification) => {
    await markBusinessNotificationAsRead(notif);
  };

  const markAllBusinessNotificationsRead = async () => {
    await markAllBusinessNotificationsAsRead(businessNotifications);
  };

  const resolveAlert = async (notifId: string) => {
    await resolveBusinessNotification(notifId, user?.uid);
  };

  const dismissAlert = async (notifId: string) => {
    await dismissBusinessNotification(notifId, user?.uid);
  };

  const deleteAlert = async (notifId: string) => {
    await deleteBusinessNotification(notifId);
  };

  const enablePushNotifications = async () => {
    if (!user || !activeBusiness) {
      return {
        permission: pushPermissionState,
        fcmToken: null,
        vapidConfigured: false,
        message: 'Sign in with a verified workspace first.',
      };
    }
    const res = await registerWebPushDevice({
      ownerId: user.uid,
      businessId: activeBusiness.id,
    });
    setPushPermissionState(res.permission);
    if (
      res.permission === 'granted' &&
      Boolean(res.fcmToken) &&
      res.errorCode !== 'firestore_save_failed' &&
      canAccessModule('reports')
    ) {
      await upsertNotificationPreferences({
        ownerId: activeBusiness.ownerId,
        business: activeBusiness,
        language,
        enabled: notificationPreferences?.enabled ?? true,
        preferredTime: notificationPreferences?.preferredTime || DEFAULT_DAILY_NOTIFICATION_TIME,
        pushEnabled: true,
        categories: notificationPreferences?.categories || DEFAULT_NOTIFICATION_CATEGORIES,
        lastSentDate: notificationPreferences?.lastSentDate,
        morningEnabled: notificationPreferences?.morningEnabled,
        morningTime: notificationPreferences?.morningTime,
        eveningEnabled: notificationPreferences?.eveningEnabled,
        eveningTime: notificationPreferences?.eveningTime,
        quietHours: notificationPreferences?.quietHours,
        instantEvents: notificationPreferences?.instantEvents,
      });
    }
    return res;
  };

  const disablePushNotifications = async () => {
    if (!user || !activeBusiness) return;
    await disablePushTokensForUser(fcmTokens);
    if (canAccessModule('reports')) {
      await upsertNotificationPreferences({
        ownerId: activeBusiness.ownerId,
        business: activeBusiness,
        language,
        enabled: notificationPreferences?.enabled ?? true,
        preferredTime: notificationPreferences?.preferredTime || DEFAULT_DAILY_NOTIFICATION_TIME,
        pushEnabled: false,
        categories: notificationPreferences?.categories || DEFAULT_NOTIFICATION_CATEGORIES,
        lastSentDate: notificationPreferences?.lastSentDate,
        morningEnabled: notificationPreferences?.morningEnabled,
        morningTime: notificationPreferences?.morningTime,
        eveningEnabled: notificationPreferences?.eveningEnabled,
        eveningTime: notificationPreferences?.eveningTime,
        quietHours: notificationPreferences?.quietHours,
        instantEvents: notificationPreferences?.instantEvents,
      });
    }
  };

  const dismissForegroundPushToast = () => {
    setForegroundPushToast(null);
  };

  const changeLanguage = async (lang: SupportedLanguage) => {
    const normalized = normalizeSupportedLanguage(lang, 'en');
    setLanguage(normalized);
    localStorage.setItem('nexora_lang', normalized);
    await setAppLanguage(normalized);
    if (user && emailVerified && profile) {
      await updateUserLanguage(user.uid, normalized);
    }
  };

  const resetActiveWorkspaceStreams = () => {
    setProducts([]);
    setSales([]);
    setPurchases([]);
    setIncomes([]);
    setExpenses([]);
    setCustomers([]);
    setSuppliers([]);
    setEmployees([]);
    setFarms([]);
    setCrops([]);
    setHarvests([]);
    setVehicles([]);
    setDrivers([]);
    setShipments([]);
    setOwnListings([]);
    setMarketplaceOrders([]);
    setAiReports([]);
    setAuditLogs([]);
    setNotificationPreferences(null);
    setNotificationPrefLoaded(false);
    setDailyReports([]);
    setBusinessNotifications([]);
    setFcmTokens([]);
  };

  const switchBusiness = async (businessId: string) => {
    if (!user || !profile) return;
    if (activeBusiness?.id === businessId) return;
    resetActiveWorkspaceStreams();
    setOptimisticActiveBizId(businessId);
    try {
      await setActiveBusiness(user.uid, businessId);
    } catch (err) {
      logDevWarn('switchBusiness persisted locally, cloud update skipped', err);
    }
  };

  // Auto-switch business when opening a deep-linked push URL (?businessId=...) or receiving SW postMessage
  useEffect(() => {
    if (typeof window === 'undefined' || !authReady || !user || !emailVerified || !profile) return;

    const applyBusinessFromUrl = () => {
      const targetBizId = new URLSearchParams(window.location.search).get('businessId');
      if (
        targetBizId &&
        targetBizId !== activeBusiness?.id &&
        businesses.some((b) => b.id === targetBizId)
      ) {
        void switchBusiness(targetBizId);
      }
    };

    applyBusinessFromUrl();
    window.addEventListener('popstate', applyBusinessFromUrl);

    const handleSwMessage = (event: MessageEvent) => {
      const msg = event.data;
      if (!msg) return;
      if (msg.type === 'NEXORA_PUSH_TOKEN_REFRESH') {
        if (
          user &&
          activeBusiness &&
          typeof Notification !== 'undefined' &&
          Notification.permission === 'granted' &&
          notificationPreferences?.pushEnabled
        ) {
          void refreshPushTokenIfGranted({
            ownerId: user.uid,
            businessId: activeBusiness.id,
          });
        }
        return;
      }
      if (msg.type !== 'NEXORA_PUSH_NAVIGATE') return;
      if (
        typeof msg.businessId === 'string' &&
        msg.businessId &&
        msg.businessId !== activeBusiness?.id &&
        businesses.some((b) => b.id === msg.businessId)
      ) {
        void switchBusiness(msg.businessId);
      }
      if (typeof msg.route === 'string' && msg.route.startsWith('/') && !msg.route.startsWith('//')) {
        window.history.pushState({}, '', msg.route);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleSwMessage);
    }

    return () => {
      window.removeEventListener('popstate', applyBusinessFromUrl);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', handleSwMessage);
      }
    };
  }, [authReady, user?.uid, emailVerified, profile?.uid, businesses, activeBusiness?.id]);

  const createBusiness = async (input: {
    name: string;
    industry: string;
    country?: string;
    currency?: SupportedCurrency;
    language?: SupportedLanguage;
    timezone?: string;
    dateFormat?: DateFormatOption;
    numberFormat?: NumberFormatLocale;
    taxRate?: number;
    lowStockThreshold?: number;
    phone?: string;
    location?: string;
    logoUrl?: string;
    status?: BusinessStatus;
    businessEntityType?: 'individual' | 'company';
    businessCategory?: string;
    customBusinessType?: string;
    businessStructure?: 'individual' | 'registered_company' | 'enterprise_multi_branch';
    region?: string;
    legalName?: string;
    tradingName?: string;
    registrationNumber?: string;
    taxId?: string;
    switchOnCreate?: boolean;
  }): Promise<Business> => {
    if (!user) {
      throw new Error('Authentication required');
    }
    const shouldSwitch = input.switchOnCreate !== false;
    if (shouldSwitch) {
      resetActiveWorkspaceStreams();
    }
    const resolvedCurrency = input.currency || 'TZS';
    const resolvedTimezone = input.timezone || 'Africa/Dar_es_Salaam';
    const resolvedCountry = input.country || activeBusiness?.country || 'Tanzania';
    const resolvedLanguage = input.language || language;
    const resolvedDateFormat = input.dateFormat || activeBusiness?.dateFormat || 'DD MMM YYYY';
    const resolvedNumberFormat = input.numberFormat || activeBusiness?.numberFormat || 'en-US';
    const resolvedTaxRate = typeof input.taxRate === 'number' ? input.taxRate : 0;
    const resolvedLowStock =
      typeof input.lowStockThreshold === 'number'
        ? input.lowStockThreshold
        : activeBusiness?.lowStockThreshold ?? 10;
    const resolvedStatus: BusinessStatus = input.status || 'active';
    const resolvedEntityType =
      input.businessEntityType === 'company' ||
      input.businessStructure === 'registered_company' ||
      input.businessStructure === 'enterprise_multi_branch'
        ? 'company'
        : 'individual';

    const createdId = await createBusinessWorkspace({
      uid: user.uid,
      name: input.name,
      industry: input.industry,
      country: resolvedCountry,
      currency: resolvedCurrency,
      language: resolvedLanguage,
      timezone: resolvedTimezone,
      dateFormat: resolvedDateFormat,
      numberFormat: resolvedNumberFormat,
      taxRate: resolvedTaxRate,
      lowStockThreshold: resolvedLowStock,
      phone: input.phone,
      location: input.location,
      region: input.region,
      logoUrl: input.logoUrl,
      status: resolvedStatus,
      businessEntityType: resolvedEntityType,
      businessCategory: input.businessCategory,
      customBusinessType: input.customBusinessType,
      businessStructure: input.businessStructure,
      legalName: input.legalName,
      tradingName: input.tradingName,
      registrationNumber: input.registrationNumber,
      taxId: input.taxId,
      switchOnCreate: shouldSwitch,
    });

    const createdBiz: Business = {
      id: createdId,
      name: input.name.trim(),
      industry: input.industry.trim(),
      country: resolvedCountry,
      currency: resolvedCurrency,
      language: resolvedLanguage,
      timezone: resolvedTimezone,
      dateFormat: resolvedDateFormat,
      numberFormat: resolvedNumberFormat,
      taxRate: resolvedTaxRate,
      lowStockThreshold: resolvedLowStock,
      ownerId: user.uid,
      status: resolvedStatus,
      registeredAt: todayIsoDate(resolvedTimezone),
      businessEntityType: resolvedEntityType,
      ...(input.businessCategory?.trim() ? { businessCategory: input.businessCategory.trim() } : {}),
      ...(input.businessCategory === 'other' && input.customBusinessType?.trim()
        ? { customBusinessType: input.customBusinessType.trim() }
        : {}),
      ...(input.businessStructure ? { businessStructure: input.businessStructure } : {}),
      ...(resolvedEntityType === 'company'
        ? {
            companyId: createdId,
            legalName: (input.legalName || input.name).trim(),
            tradingName: (input.tradingName || input.name).trim(),
            companyVerificationStatus: 'unverified' as const,
            ...(input.registrationNumber?.trim()
              ? { registrationNumber: input.registrationNumber.trim() }
              : {}),
            ...(input.taxId?.trim() ? { taxId: input.taxId.trim() } : {}),
          }
        : {}),
      subscriptionPlan: 'free',
      subscriptionStatus: 'active',
      ...(input.phone?.trim() ? { phone: input.phone.trim() } : {}),
      ...(input.location?.trim() ? { location: input.location.trim() } : {}),
      ...(input.region?.trim() ? { region: input.region.trim() } : {}),
      ...(input.logoUrl?.trim() ? { logoUrl: input.logoUrl.trim() } : {}),
    };

    setOwnedBusinesses((prev) =>
      prev.some((b) => b.id === createdBiz.id) ? prev : [...prev, createdBiz],
    );
    if (shouldSwitch) {
      setOptimisticActiveBizId(createdBiz.id);
    }
    return createdBiz;
  };

  const acceptPendingInvite = async (invite: BusinessInvite) => {
    if (!user || !emailVerified) return;
    await acceptBusinessInvite({
      invite,
      uid: user.uid,
      userEmail: user.email || '',
      userName:
        profile?.displayName || user.displayName || user.email?.split('@')[0] || 'Staff',
    });
    setPendingBusinessInvites((prev) => prev.filter((item) => item.id !== invite.id));
    if (!activeBusiness) {
      setOptimisticActiveBizId(invite.businessId);
      await setActiveBusiness(user.uid, invite.businessId).catch(() => {});
    }
  };

  const updateActiveBusinessSettings = async (
    patch: Partial<{
      name: string;
      industry: string;
      country: string;
      currency: SupportedCurrency;
      language: SupportedLanguage;
      timezone: string;
      dateFormat: DateFormatOption;
      numberFormat: NumberFormatLocale;
      taxRate: number;
      lowStockThreshold: number;
      monthlyExpenseBudget: number;
      phone: string;
      location: string;
      logoUrl: string;
      status: BusinessStatus;
      notifications: BusinessNotifications;
    }>,
  ) => {
    if (!user || !activeBusiness) return;
    await updateBusinessSettingsPartial(activeBusiness, patch, user.uid);
    if (
      patch.timezone &&
      patch.timezone !== activeBusiness.timezone &&
      notificationPreferences &&
      canAccessModule('reports')
    ) {
      await upsertNotificationPreferences({
        ownerId: activeBusiness.ownerId,
        business: { ...activeBusiness, timezone: patch.timezone },
        language,
        enabled: notificationPreferences.enabled,
        preferredTime: notificationPreferences.preferredTime || DEFAULT_DAILY_NOTIFICATION_TIME,
        pushEnabled: notificationPreferences.pushEnabled,
        categories: notificationPreferences.categories || DEFAULT_NOTIFICATION_CATEGORIES,
        lastSentDate: notificationPreferences.lastSentDate,
      });
    }
  };

  const setIdleTimeoutMinutes = async (minutes: number) => {
    const clamped = Math.max(0, Math.min(240, Math.round(minutes)));
    setIdleTimeoutMinutesState(clamped);
    lastActivityAtRef.current = Date.now();
    setIdleWarningSecondsLeft(null);
    localStorage.setItem('nexora_idle_timeout_min', String(clamped));
    if (user && emailVerified && profile) {
      await updateUserIdleTimeout(user.uid, clamped);
    }
  };

  const extendActiveSession = () => {
    lastActivityAtRef.current = Date.now();
    setIdleWarningSecondsLeft(null);
  };

  const messagingUnreadSummary = useMemo(
    () =>
      user
        ? computeMessagingUnreadSummary({
            currentUid: user.uid,
            directConversations,
            groupMemberships,
            groupInvites: pendingGroupInvites,
            blocks: messagingBlocks,
          })
        : {
            unreadDirectCount: 0,
            unreadGroupCount: 0,
            pendingInvitesCount: 0,
            totalUnread: 0,
          },
    [user?.uid, directConversations, groupMemberships, pendingGroupInvites, messagingBlocks],
  );

  // Sync messaging presence (online status + last seen) & flush IndexedDB messaging outbox automatically
  useEffect(() => {
    if (!authReady || !user || !emailVerified || !profile) return;

    let retryTimer: number | null = null;
    const clearRetryTimer = () => {
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
    };

    const scheduleOutboxRetryIfNeeded = async () => {
      clearRetryTimer();
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const items = await listMessagingOutboxForUser(user.uid);
      if (items.length === 0) return;

      const nowMs = Date.now();
      const hasImmediatePending = items.some((i) =>
        isMessagingOutboxItemDueForSync(i, { nowMs, force: false }),
      );
      if (hasImmediatePending) {
        retryTimer = window.setTimeout(() => {
          void flushMessagingOutbox(user.uid, { force: false }).then(() => {
            void scheduleOutboxRetryIfNeeded();
          });
        }, 550);
        return;
      }

      const nextBackoffMs = items
        .filter(
          (i) =>
            !i.permanentFailure &&
            i.status === 'failed' &&
            i.attemptCount < MESSAGING_OUTBOX_MAX_AUTO_RETRIES &&
            typeof i.nextRetryAtMs === 'number',
        )
        .map((i) => i.nextRetryAtMs as number)
        .sort((a, b) => a - b)[0];

      if (nextBackoffMs) {
        const delayMs = Math.max(1500, Math.min(60_000, nextBackoffMs - nowMs));
        retryTimer = window.setTimeout(() => {
          void flushMessagingOutbox(user.uid, { force: false }).then(() => {
            void scheduleOutboxRetryIfNeeded();
          });
        }, delayMs);
      }
    };

    const pushPresence = (onlineFlag: boolean) => {
      void syncMessagingProfilePresence({
        uid: user.uid,
        displayName:
          profile.displayName || user.displayName || user.email?.split('@')[0] || 'NEXORA User',
        photoUrl: profile.photoUrl || user.photoURL || undefined,
        role: profile.role,
        businessName: activeBusiness?.name,
        country: activeBusiness?.country,
        isOnline: onlineFlag,
      });
    };

    if (isOnline) {
      pushPresence(true);
      void flushMessagingOutbox(user.uid, { force: true }).then(() => {
        void scheduleOutboxRetryIfNeeded();
      });
    } else {
      void resetStaleSyncingMessagingOutbox(user.uid).then((changed) => {
        if (changed > 0) emitMessagingOutboxEvent();
      });
    }

    const heartbeat = window.setInterval(() => {
      if (navigator.onLine && document.visibilityState === 'visible') {
        pushPresence(true);
      }
    }, 90_000);

    const handleVisibility = () => {
      if (!navigator.onLine) return;
      if (document.visibilityState === 'visible') {
        pushPresence(true);
        void flushMessagingOutbox(user.uid, { force: true }).then(() => {
          void scheduleOutboxRetryIfNeeded();
        });
      }
    };

    const handleOutboxUpdated = () => {
      if (navigator.onLine) {
        void scheduleOutboxRetryIfNeeded();
      }
    };

    const handlePageHide = () => {
      pushPresence(false);
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('nexora:messaging-outbox-updated', handleOutboxUpdated);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      clearRetryTimer();
      window.clearInterval(heartbeat);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('nexora:messaging-outbox-updated', handleOutboxUpdated);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [
    authReady,
    user?.uid,
    emailVerified,
    profile?.displayName,
    profile?.photoUrl,
    profile?.role,
    user?.photoURL,
    activeBusiness?.name,
    activeBusiness?.country,
    isOnline,
  ]);

  const logout = async () => {
    const signingOutUid = user?.uid;
    if (signingOutUid && profile) {
      await syncMessagingProfilePresence({
        uid: signingOutUid,
        displayName: profile.displayName || 'NEXORA User',
        photoUrl: profile.photoUrl || user?.photoURL || undefined,
        role: profile.role,
        businessName: activeBusiness?.name,
        country: activeBusiness?.country,
        isOnline: false,
      }).catch(() => {});
    }
    if (signingOutUid && typeof window !== 'undefined') {
      window.sessionStorage.removeItem(`nexora_login_logged_${signingOutUid}`);
      clearDriverOfflineStorage(signingOutUid);
      try {
        const prefix = `nexora_social_cache_v1_${signingOutUid}_`;
        const keysToRemove: string[] = [];
        for (let i = 0; i < window.localStorage.length; i += 1) {
          const k = window.localStorage.key(i);
          if (k && k.startsWith(prefix)) keysToRemove.push(k);
        }
        for (const k of keysToRemove) window.localStorage.removeItem(k);
      } catch {
        // Ignore storage access failures
      }
      try {
        await clearOfflineSessionCacheOnSignOut(signingOutUid);
      } catch {
        // Non-fatal IndexedDB cleanup failure
      }
    }
    if (typeof window !== 'undefined') {
      window.sessionStorage.removeItem('nexora_verify_status');
      window.sessionStorage.removeItem('nexora_google_redirect_pending');
    }
    clearAllNexoraDrafts();
    lastActivityAtRef.current = Date.now();
    setIdleWarningSecondsLeft(null);
    queryClient.clear();
    await signOut(auth);
  };

  logoutRef.current = logout;

  // Automatic inactivity timeout & 60-second pre-expiry warning countdown
  useEffect(() => {
    if (typeof window === 'undefined' || !authReady || !user || !emailVerified || idleTimeoutMinutesState <= 0) {
      setIdleWarningSecondsLeft(null);
      return;
    }

    lastActivityAtRef.current = Date.now();
    let lastEventUpdate = 0;

    const recordActivity = () => {
      const now = Date.now();
      if (now - lastEventUpdate < 1000) return;
      lastEventUpdate = now;
      lastActivityAtRef.current = now;
      setIdleWarningSecondsLeft((prev) => (prev !== null ? null : prev));
    };

    const events = ['mousemove', 'keydown', 'mousedown', 'touchstart', 'scroll'] as const;
    for (const ev of events) {
      window.addEventListener(ev, recordActivity, { passive: true });
    }

    const timeoutMs = idleTimeoutMinutesState * 60 * 1000;
    const timer = window.setInterval(() => {
      const elapsed = Date.now() - lastActivityAtRef.current;
      const remaining = timeoutMs - elapsed;
      if (remaining <= 0) {
        setIdleWarningSecondsLeft((prev) => (prev === null ? prev : null));
        void logoutRef.current();
      } else if (remaining <= 60_000) {
        const nextSec = Math.ceil(remaining / 1000);
        setIdleWarningSecondsLeft((prev) => (prev === nextSec ? prev : nextSec));
      } else {
        setIdleWarningSecondsLeft((prev) => (prev === null ? prev : null));
      }
    }, 1000);

    return () => {
      for (const ev of events) {
        window.removeEventListener(ev, recordActivity);
      }
      window.clearInterval(timer);
    };
  }, [authReady, user, emailVerified, idleTimeoutMinutesState]);

  const refreshAuthUser = async (): Promise<boolean> => {
    if (!auth.currentUser) return false;
    await auth.currentUser.reload();
    await auth.currentUser.getIdToken(true);
    const verified = Boolean(auth.currentUser.emailVerified);
    setUser(auth.currentUser);
    setEmailVerified(verified);
    return verified;
  };

  const contextValue = useMemo<AuthContextValue>(
    () => ({
      user,
      emailVerified,
      authReady,
      isAdmin,
      adminReady,
      profile,
      privateInfo,
      profileLoaded,
      businesses,
      businessesLoaded,
      activeBusiness,
      isActiveBusinessOwner,
      activeBusinessRole,
      activeBusinessPermissions,
      activeMembership,
      activeMemberships,
      pendingBusinessInvites,
      canAccessModule,
      acceptPendingInvite,
      createBusiness,
      regionalFormat,
      fmtMoney,
      fmtNum,
      fmtDate,
      fmtDateTime,
      todayBizDate,
      products: overlaidWorkspace.products,
      sales: overlaidWorkspace.sales,
      debts: overlaidWorkspace.debts,
      debtPayments: overlaidWorkspace.debtPayments,
      debtMetrics,
      debtReminders,
      purchases: verifiedWorkspace.purchases,
      incomes: verifiedWorkspace.incomes,
      expenses: overlaidWorkspace.expenses,
      customers: overlaidWorkspace.customers,
      suppliers,
      employees,
      farms,
      crops,
      harvests,
      vehicles,
      drivers,
      shipments: overlaidWorkspace.shipments,
      marketplaceListings,
      marketplaceOrders: overlaidWorkspace.marketplaceOrders,
      aiReports,
      auditLogs,
      verifiedWorkspace,
      workspaceDataLoading,
      notificationPreferences,
      dailyReports,
      weeklyReports,
      currentWeekPreview,
      stockMovements,
      weeklyClosingBusy,
      refreshWeeklyCycleNow,
      runWeeklyAiAnalysis,
      businessNotifications,
      smartAlertEvaluation,
      fcmTokens,
      unreadBusinessNotifCount,
      generatingDailyReport,
      pushPermissionState,
      foregroundPushToast,
      saveNotificationPreferences,
      generateDailyReportNow,
      markBusinessNotificationRead,
      markAllBusinessNotificationsRead,
      resolveAlert,
      dismissAlert,
      deleteAlert,
      enablePushNotifications,
      disablePushNotifications,
      dismissForegroundPushToast,
      theme,
      toggleTheme,
      language,
      changeLanguage,
      switchBusiness,
      updateActiveBusinessSettings,
      isOnline,
      pendingRecordIds: overlaidWorkspace.pendingRecordIds,
      offlinePendingSummary: overlaidWorkspace.summary,
      cachedAtIso,
      lastLiveSyncAtIso,
      dataFreshnessMode: !isOnline ? 'cached' : dataFreshnessMode,
      idleTimeoutMinutes: idleTimeoutMinutesState,
      idleWarningSecondsLeft,
      setIdleTimeoutMinutes,
      extendActiveSession,
      loginActivity,
      messagingProfiles,
      directConversations,
      groupMemberships,
      pendingGroupInvites,
      messagingBlocks,
      messagingUnreadCount: messagingUnreadSummary.totalUnread,
      messagingUnreadSummary,
      logout,
      refreshAuthUser,
    }),
    [
      user,
      emailVerified,
      authReady,
      isAdmin,
      adminReady,
      profile,
      privateInfo,
      profileLoaded,
      businesses,
      businessesLoaded,
      activeBusiness,
      isActiveBusinessOwner,
      activeBusinessRole,
      activeBusinessPermissions,
      activeMembership,
      activeMemberships,
      pendingBusinessInvites,
      canAccessModule,
      regionalFormat,
      fmtMoney,
      fmtNum,
      fmtDate,
      fmtDateTime,
      todayBizDate,
      overlaidWorkspace,
      debtMetrics,
      debtReminders,
      verifiedWorkspace,
      suppliers,
      employees,
      farms,
      crops,
      harvests,
      vehicles,
      drivers,
      marketplaceListings,
      aiReports,
      auditLogs,
      workspaceDataLoading,
      notificationPreferences,
      dailyReports,
      weeklyReports,
      currentWeekPreview,
      stockMovements,
      weeklyClosingBusy,
      refreshWeeklyCycleNow,
      runWeeklyAiAnalysis,
      businessNotifications,
      smartAlertEvaluation,
      fcmTokens,
      unreadBusinessNotifCount,
      generatingDailyReport,
      pushPermissionState,
      foregroundPushToast,
      generateDailyReportNow,
      theme,
      language,
      isOnline,
      cachedAtIso,
      lastLiveSyncAtIso,
      dataFreshnessMode,
      idleTimeoutMinutesState,
      idleWarningSecondsLeft,
      loginActivity,
      messagingProfiles,
      directConversations,
      groupMemberships,
      pendingGroupInvites,
      messagingBlocks,
      messagingUnreadSummary,
    ],
  );

  return (
    <AuthContext.Provider value={contextValue}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
