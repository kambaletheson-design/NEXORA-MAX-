import { Suspense, useEffect, useState, type ReactNode } from 'react';
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useSearchParams,
} from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Ban, LogOut, Shield } from 'lucide-react';
import './lib/i18n';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { OfflineProvider } from './contexts/OfflineContext';
import { SocialUploadProvider } from './contexts/SocialUploadContext';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { AppShell } from './components/layout/AppShell';
import { FEATURE_FLAGS } from './config/featureFlags';
import { lazyWithRetry } from './lib/lazyWithRetry';
import { capturePendingReferralFromUrl } from './lib/referral';
import type { BusinessModulePermission } from './types/domain';

function LogisticsRedirect() {
  const [params] = useSearchParams();
  const trackCode = (params.get('track') || '').trim();
  const registerMode = params.get('new') === '1' || params.get('register') === '1';
  if (trackCode) {
    return <Navigate to={`/track/${encodeURIComponent(trackCode)}`} replace />;
  }
  return <Navigate to={registerMode ? '/track?register=1' : '/track'} replace />;
}
const AuthPage = lazyWithRetry(() =>
  import('./pages/AuthPage').then((m) => ({ default: m.AuthPage })),
);
const WelcomePage = lazyWithRetry(() =>
  import('./pages/WelcomePage').then((m) => ({ default: m.WelcomePage })),
);
const VerifyEmailPage = lazyWithRetry(() =>
  import('./pages/VerifyEmailPage').then((m) => ({ default: m.VerifyEmailPage })),
);
const OnboardingPage = lazyWithRetry(() =>
  import('./pages/OnboardingPage').then((m) => ({ default: m.OnboardingPage })),
);
const DashboardPage = lazyWithRetry(() =>
  import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })),
);

const InventoryPage = lazyWithRetry(() =>
  import('./pages/InventoryPage').then((m) => ({ default: m.InventoryPage })),
);
const SalesPage = lazyWithRetry(() =>
  import('./pages/SalesPage').then((m) => ({ default: m.SalesPage })),
);
const DebtsPage = lazyWithRetry(() =>
  import('./pages/DebtsPage').then((m) => ({ default: m.DebtsPage })),
);
const PurchasesPage = lazyWithRetry(() =>
  import('./pages/PurchasesPage').then((m) => ({ default: m.PurchasesPage })),
);
const IncomePage = lazyWithRetry(() =>
  import('./pages/IncomePage').then((m) => ({ default: m.IncomePage })),
);
const ExpensesPage = lazyWithRetry(() =>
  import('./pages/ExpensesPage').then((m) => ({ default: m.ExpensesPage })),
);
const PartnersPage = lazyWithRetry(() =>
  import('./pages/PartnersPage').then((m) => ({ default: m.PartnersPage })),
);
const ReportsPage = lazyWithRetry(() =>
  import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage })),
);
const AgriculturePage = lazyWithRetry(() =>
  import('./pages/AgriculturePage').then((m) => ({ default: m.AgriculturePage })),
);
const LogisticsPage = lazyWithRetry(() =>
  import('./pages/LogisticsPage').then((m) => ({ default: m.LogisticsPage })),
);
const MarketplacePage = lazyWithRetry(() =>
  import('./pages/MarketplacePage').then((m) => ({ default: m.MarketplacePage })),
);
const AiAssistantPage = lazyWithRetry(() =>
  import('./pages/AiAssistantPage').then((m) => ({ default: m.AiAssistantPage })),
);
const GrowthEnginePage = lazyWithRetry(() =>
  import('./pages/GrowthEnginePage').then((m) => ({ default: m.GrowthEnginePage })),
);
const PlansPage = lazyWithRetry(() =>
  import('./pages/PlansPage').then((m) => ({ default: m.PlansPage })),
);
const AuditLogsPage = lazyWithRetry(() =>
  import('./pages/AuditLogsPage').then((m) => ({ default: m.AuditLogsPage })),
);
const ProfileSettingsPage = lazyWithRetry(() =>
  import('./pages/ProfileSettingsPage').then((m) => ({ default: m.ProfileSettingsPage })),
);
const CompanyManagementPage = lazyWithRetry(() =>
  import('./pages/CompanyManagementPage').then((m) => ({ default: m.CompanyManagementPage })),
);
const MorePage = lazyWithRetry(() =>
  import('./pages/MorePage').then((m) => ({ default: m.MorePage })),
);
const FeedbackPage = lazyWithRetry(() =>
  import('./pages/FeedbackPage').then((m) => ({ default: m.FeedbackPage })),
);
const PrivacyPolicyPage = lazyWithRetry(() =>
  import('./pages/PrivacyPolicyPage').then((m) => ({ default: m.PrivacyPolicyPage })),
);
const CommunityPage = lazyWithRetry(() =>
  import('./pages/CommunityPage').then((m) => ({ default: m.CommunityPage })),
);
const AdminLoginPage = lazyWithRetry(() =>
  import('./pages/AdminLoginPage').then((m) => ({ default: m.AdminLoginPage })),
);
const AdminDashboardPage = lazyWithRetry(() =>
  import('./pages/AdminDashboardPage').then((m) => ({ default: m.AdminDashboardPage })),
);
const HqPortalPage = lazyWithRetry(() =>
  import('./pages/HqPortalPage').then((m) => ({ default: m.HqPortalPage })),
);
const DailyNotificationsPage = lazyWithRetry(() =>
  import('./pages/DailyNotificationsPage').then((m) => ({ default: m.DailyNotificationsPage })),
);
const NotificationSettingsPage = lazyWithRetry(() =>
  import('./pages/NotificationSettingsPage').then((m) => ({ default: m.NotificationSettingsPage })),
);
const SecurityDashboardPage = lazyWithRetry(() =>
  import('./pages/SecurityDashboardPage').then((m) => ({ default: m.SecurityDashboardPage })),
);
const CrmPage = lazyWithRetry(() =>
  import('./pages/CrmPage').then((m) => ({ default: m.CrmPage })),
);
const PublicTrackPage = lazyWithRetry(() =>
  import('./pages/PublicTrackPage').then((m) => ({ default: m.PublicTrackPage })),
);
const DriverPortalPage = lazyWithRetry(() =>
  import('./pages/DriverPortalPage').then((m) => ({ default: m.DriverPortalPage })),
);
const SocialPage = lazyWithRetry(() =>
  import('./pages/SocialPage').then((m) => ({ default: m.SocialPage })),
);
const ServiceHubPage = lazyWithRetry(() =>
  import('./pages/ServiceHubPage').then((m) => ({ default: m.ServiceHubPage })),
);
const MessagesPage = lazyWithRetry(() =>
  import('./pages/MessagesPage').then((m) => ({ default: m.MessagesPage })),
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 2 * 60_000,
      gcTime: 10 * 60_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

function LoadingScreen() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400">
      <div className="flex items-center gap-3 text-sm font-medium">
        <div className="w-8 h-8 rounded-lg bg-[#101B35] text-[#079B87] border border-[#079B87]/40 flex items-center justify-center font-display font-bold text-sm shadow-xs">
          N
        </div>
        <span className="font-display font-bold tracking-tight">
          <span className="text-[#101B35] dark:text-white">NEXORA</span>{' '}
          <span className="text-[#079B87] dark:text-teal-400">MAX</span>
        </span>
      </div>
    </div>
  );
}

function SuspendedAccountScreen() {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 p-6">
      <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-7 space-y-5">
        <div className="w-11 h-11 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 flex items-center justify-center">
          <Ban className="w-6 h-6" />
        </div>
        <div>
          <h1 className="text-xl font-display font-bold">{t('admin.suspendedBanner.title')}</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-1.5 leading-relaxed">
            {t('admin.suspendedBanner.body')}
          </p>
          {user?.email && (
            <div className="mt-3 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-600 dark:text-slate-300">
              {user.email}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={() => void logout()}
          className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
        >
          <LogOut className="w-4 h-4" />
          <span>{t('common.signOut')}</span>
        </button>
      </div>
    </div>
  );
}

function ModuleRouteGuard({
  perm,
  children,
}: {
  perm: BusinessModulePermission;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { canAccessModule } = useAuth();

  if (canAccessModule(perm)) {
    return <>{children}</>;
  }

  return (
    <div className="max-w-lg mx-auto my-12 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 text-center space-y-4">
      <div className="w-12 h-12 mx-auto rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-600 dark:text-amber-400 flex items-center justify-center">
        <Shield className="w-6 h-6" />
      </div>
      <div className="space-y-1.5">
        <h2 className="text-lg font-display font-bold text-[#101B35] dark:text-white">
          {t('multiBusiness.accessRestrictedTitle')}
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
          {t('multiBusiness.accessRestrictedBody')}
        </p>
      </div>
      <button
        type="button"
        onClick={() => navigate('/dashboard')}
        className="px-5 min-h-[42px] rounded-xl bg-[#101B35] hover:bg-slate-800 dark:bg-[#079B87] dark:hover:bg-[#067F6F] text-white text-xs font-semibold transition-colors"
      >
        {t('multiBusiness.backToDashboard')}
      </button>
    </div>
  );
}

function AlertsRouteGuard({ children }: { children: ReactNode }) {
  const { canAccessModule } = useAuth();
  const hasAnyAlertAccess =
    canAccessModule('reports') ||
    canAccessModule('sales') ||
    canAccessModule('inventory') ||
    canAccessModule('finance') ||
    canAccessModule('logistics');

  if (hasAnyAlertAccess) {
    return <>{children}</>;
  }
  return <ModuleRouteGuard perm="reports">{children}</ModuleRouteGuard>;
}

function DebtsRouteGuard({ children }: { children: ReactNode }) {
  const { canAccessModule } = useAuth();
  const hasDebtAccess =
    canAccessModule('sales') ||
    canAccessModule('finance') ||
    canAccessModule('reports') ||
    canAccessModule('customers');

  if (hasDebtAccess) {
    return <>{children}</>;
  }
  return <ModuleRouteGuard perm="sales">{children}</ModuleRouteGuard>;
}

function GrowthEngineRouteGuard({ children }: { children: ReactNode }) {
  const { canAccessModule } = useAuth();
  const hasGrowthAccess =
    canAccessModule('reports') ||
    canAccessModule('ai') ||
    canAccessModule('sales') ||
    canAccessModule('inventory') ||
    canAccessModule('finance');

  if (hasGrowthAccess) {
    return <>{children}</>;
  }
  return <ModuleRouteGuard perm="reports">{children}</ModuleRouteGuard>;
}

function AppRoutes() {
  const {
    user,
    emailVerified,
    authReady,
    isAdmin,
    adminReady,
    profile,
    profileLoaded,
    businesses,
    businessesLoaded,
  } = useAuth();

  if (!authReady) {
    return <LoadingScreen />;
  }

  if (!user) {
    return (
      <Suspense fallback={<LoadingScreen />}>
        <Routes>
          <Route path="/" element={<WelcomePage />} />
          <Route path="/welcome" element={<WelcomePage />} />
          <Route path="/auth" element={<AuthPage />} />
          <Route path="/track" element={<PublicTrackPage />} />
          <Route path="/track/:trackingNumber" element={<PublicTrackPage />} />
          <Route path="/privacy-policy" element={<PrivacyPolicyPage />} />
          <Route path="/admin/login" element={<AdminLoginPage />} />
          <Route path="/admin" element={<Navigate to="/admin/login" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    );
  }

  if (!emailVerified) {
    return (
      <Suspense fallback={<LoadingScreen />}>
        <Routes>
          <Route path="/track" element={<PublicTrackPage />} />
          <Route path="/track/:trackingNumber" element={<PublicTrackPage />} />
          <Route path="/privacy-policy" element={<PrivacyPolicyPage />} />
          <Route path="/verify-email" element={<VerifyEmailPage />} />
          <Route path="*" element={<Navigate to="/verify-email" replace />} />
        </Routes>
      </Suspense>
    );
  }

  if (!profileLoaded || !businessesLoaded) {
    return <LoadingScreen />;
  }

  const requiresAdminCheckBeforeRoute =
    profile?.accountStatus === 'suspended' || !profile || businesses.length === 0;
  if (requiresAdminCheckBeforeRoute && !adminReady) {
    return <LoadingScreen />;
  }

  if (profile?.accountStatus === 'suspended' && !isAdmin) {
    return <SuspendedAccountScreen />;
  }

  if (!profile || businesses.length === 0) {
    return (
      <Suspense fallback={<LoadingScreen />}>
        <Routes>
          <Route path="/hub" element={<ServiceHubPage />} />
          <Route path="/ai" element={<AiAssistantPage />} />
          {FEATURE_FLAGS.ENABLE_MARKETPLACE ? (
            <Route path="/marketplace" element={<MarketplacePage standalone />} />
          ) : (
            <Route path="/marketplace" element={<Navigate to="/hub" replace />} />
          )}
          <Route path="/messages" element={<MessagesPage standalone />} />
          <Route path="/feedback" element={<FeedbackPage standalone />} />
          <Route path="/privacy-policy" element={<PrivacyPolicyPage />} />
          <Route path="/track" element={<PublicTrackPage />} />
          <Route path="/track/:trackingNumber" element={<PublicTrackPage />} />
          <Route
            path="/logistics"
            element={
              FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE || FEATURE_FLAGS.ENABLE_DELIVERY_MODULE
                ? <Navigate to="/onboarding" replace />
                : <LogisticsRedirect />
            }
          />
          <Route
            path="/driver"
            element={
              FEATURE_FLAGS.ENABLE_TRANSPORTATION_MODULE
                ? <DriverPortalPage standalone />
                : <Navigate to="/track" replace />
            }
          />
          <Route path="/admin/login" element={<AdminLoginPage />} />
          <Route path="/admin" element={<AdminDashboardPage />} />
          <Route path="/hq/*" element={<HqPortalPage />} />
          <Route path="/onboarding" element={<OnboardingPage />} />
          <Route
            path="*"
            element={
              <Navigate
                to={isAdmin ? '/admin' : '/hub'}
                replace
              />
            }
          />
        </Routes>
      </Suspense>
    );
  }

  return (
    <Suspense fallback={<LoadingScreen />}>
      <Routes>
      <Route path="/" element={<Navigate to="/hub" replace />} />
      <Route path="/hub" element={<ServiceHubPage />} />
      <Route path="/welcome" element={<WelcomePage />} />
      <Route path="/track" element={<PublicTrackPage />} />
      <Route path="/track/:trackingNumber" element={<PublicTrackPage />} />
      <Route path="/auth" element={<Navigate to="/hub" replace />} />
      <Route path="/verify-email" element={<Navigate to="/hub" replace />} />
      <Route
        path="/admin/login"
        element={isAdmin ? <Navigate to="/admin" replace /> : <AdminLoginPage />}
      />
      <Route path="/admin" element={<AdminDashboardPage />} />
      <Route path="/hq/*" element={<HqPortalPage />} />
      <Route path="/onboarding" element={<OnboardingPage />} />
      <Route
        path="/dashboard"
        element={
          <AppShell>
            <DashboardPage />
          </AppShell>
        }
      />
      <Route
        path="/inventory"
        element={
          <AppShell>
            <ModuleRouteGuard perm="inventory">
              <InventoryPage />
            </ModuleRouteGuard>
          </AppShell>
        }
      />
      <Route
        path="/sales"
        element={
          <AppShell>
            <ModuleRouteGuard perm="sales">
              <SalesPage />
            </ModuleRouteGuard>
          </AppShell>
        }
      />
      <Route
        path="/debts"
        element={
          <AppShell>
            <DebtsRouteGuard>
              <DebtsPage />
            </DebtsRouteGuard>
          </AppShell>
        }
      />
      <Route
        path="/purchases"
        element={
          <AppShell>
            <ModuleRouteGuard perm="finance">
              <PurchasesPage />
            </ModuleRouteGuard>
          </AppShell>
        }
      />
      <Route
        path="/income"
        element={
          <AppShell>
            <ModuleRouteGuard perm="finance">
              <IncomePage />
            </ModuleRouteGuard>
          </AppShell>
        }
      />
      <Route
        path="/expenses"
        element={
          <AppShell>
            <ModuleRouteGuard perm="finance">
              <ExpensesPage />
            </ModuleRouteGuard>
          </AppShell>
        }
      />
      <Route
        path="/partners"
        element={
          <AppShell>
            <ModuleRouteGuard perm="customers">
              <PartnersPage />
            </ModuleRouteGuard>
          </AppShell>
        }
      />
      <Route
        path="/reports"
        element={
          <AppShell>
            <ModuleRouteGuard perm="reports">
              <ReportsPage />
            </ModuleRouteGuard>
          </AppShell>
        }
      />
      <Route
        path="/agriculture"
        element={
          FEATURE_FLAGS.ENABLE_AGRICULTURE_MODULE ? (
            <AppShell>
              <ModuleRouteGuard perm="inventory">
                <AgriculturePage />
              </ModuleRouteGuard>
            </AppShell>
          ) : (
            <Navigate to="/dashboard" replace />
          )
        }
      />
      <Route
        path="/logistics"
        element={
          FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE || FEATURE_FLAGS.ENABLE_DELIVERY_MODULE ? (
            <AppShell>
              <ModuleRouteGuard perm="logistics">
                <LogisticsPage />
              </ModuleRouteGuard>
            </AppShell>
          ) : (
            <LogisticsRedirect />
          )
        }
      />
      <Route
        path="/driver"
        element={
          FEATURE_FLAGS.ENABLE_TRANSPORTATION_MODULE ? (
            <AppShell>
              <ModuleRouteGuard perm="logistics">
                <DriverPortalPage />
              </ModuleRouteGuard>
            </AppShell>
          ) : (
            <Navigate to="/track" replace />
          )
        }
      />
      <Route
        path="/marketplace"
        element={
          FEATURE_FLAGS.ENABLE_MARKETPLACE ? (
            <AppShell>
              <ModuleRouteGuard perm="sales">
                <MarketplacePage />
              </ModuleRouteGuard>
            </AppShell>
          ) : (
            <Navigate to="/dashboard" replace />
          )
        }
      />
      <Route
        path="/social"
        element={
          FEATURE_FLAGS.ENABLE_NEXORA_SOCIAL ? (
            <AppShell>
              <SocialPage />
            </AppShell>
          ) : (
            <Navigate to="/dashboard" replace />
          )
        }
      />
      <Route
        path="/messages"
        element={
          <AppShell>
            <MessagesPage />
          </AppShell>
        }
      />
      <Route
        path="/crm"
        element={
          <AppShell>
            <ModuleRouteGuard perm="customers">
              <CrmPage />
            </ModuleRouteGuard>
          </AppShell>
        }
      />
      <Route
        path="/community"
        element={
          FEATURE_FLAGS.ENABLE_COMMUNITY ? (
            <AppShell>
              <CommunityPage />
            </AppShell>
          ) : (
            <Navigate to="/dashboard" replace />
          )
        }
      />
      <Route
        path="/ai"
        element={
          <AppShell>
            <ModuleRouteGuard perm="ai">
              <AiAssistantPage />
            </ModuleRouteGuard>
          </AppShell>
        }
      />
      <Route
        path="/growth-engine"
        element={
          <AppShell>
            <GrowthEngineRouteGuard>
              <GrowthEnginePage />
            </GrowthEngineRouteGuard>
          </AppShell>
        }
      />
      <Route
        path="/growth-radar"
        element={
          <AppShell>
            <GrowthEngineRouteGuard>
              <GrowthEnginePage />
            </GrowthEngineRouteGuard>
          </AppShell>
        }
      />
      <Route
        path="/notifications/settings"
        element={
          <AppShell>
            <AlertsRouteGuard>
              <NotificationSettingsPage />
            </AlertsRouteGuard>
          </AppShell>
        }
      />
      <Route
        path="/notifications"
        element={
          <AppShell>
            <AlertsRouteGuard>
              <DailyNotificationsPage />
            </AlertsRouteGuard>
          </AppShell>
        }
      />
      <Route
        path="/alerts"
        element={
          <AppShell>
            <AlertsRouteGuard>
              <DailyNotificationsPage />
            </AlertsRouteGuard>
          </AppShell>
        }
      />
      <Route
        path="/communications"
        element={<Navigate to="/notifications/settings" replace />}
      />
      <Route
        path="/plans"
        element={
          <AppShell>
            <ModuleRouteGuard perm="finance">
              <PlansPage />
            </ModuleRouteGuard>
          </AppShell>
        }
      />
      <Route
        path="/audit"
        element={
          <AppShell>
            <ModuleRouteGuard perm="reports">
              <AuditLogsPage />
            </ModuleRouteGuard>
          </AppShell>
        }
      />
      <Route
        path="/security"
        element={
          <AppShell>
            <ModuleRouteGuard perm="settings">
              <SecurityDashboardPage />
            </ModuleRouteGuard>
          </AppShell>
        }
      />
      <Route
        path="/company"
        element={
          <AppShell>
            <CompanyManagementPage />
          </AppShell>
        }
      />
      <Route
        path="/settings"
        element={
          <AppShell>
            <ModuleRouteGuard perm="settings">
              <ProfileSettingsPage />
            </ModuleRouteGuard>
          </AppShell>
        }
      />
      <Route
        path="/more"
        element={
          <AppShell>
            <MorePage />
          </AppShell>
        }
      />
      <Route
        path="/feedback"
        element={
          <AppShell>
            <FeedbackPage />
          </AppShell>
        }
      />
      <Route
        path="/privacy-policy"
        element={
          <AppShell>
            <PrivacyPolicyPage embedded />
          </AppShell>
        }
      />
      <Route path="*" element={<Navigate to="/hub" replace />} />
      </Routes>
    </Suspense>
  );
}

function GmpQuotaBanner({ onDismiss }: { onDismiss: () => void }) {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      className="sticky top-0 z-50 w-full bg-amber-100 border-b border-amber-300 text-amber-950 px-4 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 shadow-sm"
    >
      <div className="flex items-center gap-2 font-medium">
        <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
        <span>{t('errors.mapsQuotaExceeded')}</span>
        <a
          href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
          target="_blank"
          rel="noopener noreferrer"
          className="underline font-semibold text-amber-900 hover:text-amber-950"
        >
          {t('errors.mapsQuotaGuide')}
        </a>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        className="px-2.5 py-1 rounded-md border border-amber-400/70 bg-amber-50 hover:bg-amber-200 text-[11px] font-semibold"
      >
        {t('errors.dismiss')}
      </button>
    </div>
  );
}

function ReferralCaptureEffect() {
  const { search } = useLocation();
  useEffect(() => {
    capturePendingReferralFromUrl();
  }, [search]);
  return null;
}

export default function App() {
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState(false);

  useEffect(() => {
    const onQuotaExceeded = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  return (
    <ErrorBoundary>
      <MotionConfig reducedMotion="user">
        {gmpQuotaExceeded && <GmpQuotaBanner onDismiss={() => setGmpQuotaExceeded(false)} />}
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <ReferralCaptureEffect />
            <AuthProvider>
              <OfflineProvider>
                <SocialUploadProvider>
                  <AppRoutes />
                </SocialUploadProvider>
              </OfflineProvider>
            </AuthProvider>
          </BrowserRouter>
        </QueryClientProvider>
      </MotionConfig>
    </ErrorBoundary>
  );
}
