import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import './lib/i18n';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { AppShell } from './components/layout/AppShell';
import { AuthPage } from './pages/AuthPage';
import { VerifyEmailPage } from './pages/VerifyEmailPage';
import { OnboardingPage } from './pages/OnboardingPage';
import { DashboardPage } from './pages/DashboardPage';
import { InventoryPage } from './pages/InventoryPage';
import { SalesPage } from './pages/SalesPage';
import { PurchasesPage } from './pages/PurchasesPage';
import { IncomePage } from './pages/IncomePage';
import { ExpensesPage } from './pages/ExpensesPage';
import { PartnersPage } from './pages/PartnersPage';
import { ReportsPage } from './pages/ReportsPage';
import { AgriculturePage } from './pages/AgriculturePage';
import { LogisticsPage } from './pages/LogisticsPage';
import { MarketplacePage } from './pages/MarketplacePage';
import { AiAssistantPage } from './pages/AiAssistantPage';
import { PlansPage } from './pages/PlansPage';
import { AuditLogsPage } from './pages/AuditLogsPage';
import { ProfileSettingsPage } from './pages/ProfileSettingsPage';
import { MorePage } from './pages/MorePage';
import { CommunityPage } from './pages/CommunityPage';

const queryClient = new QueryClient();

function LoadingScreen() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400">
      <div className="flex items-center gap-3 text-sm font-medium">
        <div className="w-7 h-7 rounded-md bg-slate-900 dark:bg-teal-600 text-white flex items-center justify-center font-display font-bold text-sm">
          N
        </div>
        <span>NEXORA MAX</span>
      </div>
    </div>
  );
}

function AppRoutes() {
  const {
    user,
    emailVerified,
    authReady,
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
      <Routes>
        <Route path="/auth" element={<AuthPage />} />
        <Route path="*" element={<Navigate to="/auth" replace />} />
      </Routes>
    );
  }

  if (!emailVerified) {
    return (
      <Routes>
        <Route path="/verify-email" element={<VerifyEmailPage />} />
        <Route path="*" element={<Navigate to="/verify-email" replace />} />
      </Routes>
    );
  }

  if (!profileLoaded || !businessesLoaded) {
    return <LoadingScreen />;
  }

  if (!profile || businesses.length === 0) {
    return (
      <Routes>
        <Route path="/onboarding" element={<OnboardingPage />} />
        <Route path="*" element={<Navigate to="/onboarding" replace />} />
      </Routes>
    );
  }

  return (
    <Routes>
      <Route path="/" element={<Navigate to="/dashboard" replace />} />
      <Route path="/auth" element={<Navigate to="/dashboard" replace />} />
      <Route path="/verify-email" element={<Navigate to="/dashboard" replace />} />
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
            <InventoryPage />
          </AppShell>
        }
      />
      <Route
        path="/sales"
        element={
          <AppShell>
            <SalesPage />
          </AppShell>
        }
      />
      <Route
        path="/purchases"
        element={
          <AppShell>
            <PurchasesPage />
          </AppShell>
        }
      />
      <Route
        path="/income"
        element={
          <AppShell>
            <IncomePage />
          </AppShell>
        }
      />
      <Route
        path="/expenses"
        element={
          <AppShell>
            <ExpensesPage />
          </AppShell>
        }
      />
      <Route
        path="/partners"
        element={
          <AppShell>
            <PartnersPage />
          </AppShell>
        }
      />
      <Route
        path="/reports"
        element={
          <AppShell>
            <ReportsPage />
          </AppShell>
        }
      />
      <Route
        path="/agriculture"
        element={
          <AppShell>
            <AgriculturePage />
          </AppShell>
        }
      />
      <Route
        path="/logistics"
        element={
          <AppShell>
            <LogisticsPage />
          </AppShell>
        }
      />
      <Route
        path="/marketplace"
        element={
          <AppShell>
            <MarketplacePage />
          </AppShell>
        }
      />
      <Route
        path="/community"
        element={
          <AppShell>
            <CommunityPage />
          </AppShell>
        }
      />
      <Route
        path="/ai"
        element={
          <AppShell>
            <AiAssistantPage />
          </AppShell>
        }
      />
      <Route
        path="/plans"
        element={
          <AppShell>
            <PlansPage />
          </AppShell>
        }
      />
      <Route
        path="/audit"
        element={
          <AppShell>
            <AuditLogsPage />
          </AppShell>
        }
      />
      <Route
        path="/settings"
        element={
          <AppShell>
            <ProfileSettingsPage />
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
      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MotionConfig reducedMotion="user">
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <AuthProvider>
              <AppRoutes />
            </AuthProvider>
          </BrowserRouter>
        </QueryClientProvider>
      </MotionConfig>
    </ErrorBoundary>
  );
}
