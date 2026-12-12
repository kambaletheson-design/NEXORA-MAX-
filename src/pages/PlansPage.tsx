import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Check, CreditCard, ShieldCheck, Truck } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { FEATURE_FLAGS } from '../config/featureFlags';
import { ModuleHeader, StatusBadge } from '../components/ui/ModuleChrome';
import { getModuleTheme } from '../lib/moduleTheme';
import { DEFAULT_TRACKING_PLANS } from '../../shared/nexoraTrackEngine';
import {
  subscribeTrackingPlanConfigs,
  subscribeTrackingSettings,
} from '../services/nexoraTrackService';
import type { TrackingPlanConfig, TrackingSettings } from '../types/domain';

const PLANS = [
  {
    id: 'free',
    name: 'Free',
    audience: 'For solo founders starting digital bookkeeping',
    monthlyUsd: '$0',
    limits: [
      '1 private business workspace',
      'Up to 100 active SKUs',
      'Core sales, invoicing & expense ledger',
      'Standard Profit & Loss CSV export',
    ],
  },
  {
    id: 'starter',
    name: 'Starter',
    audience: 'For growing retail shops & SMEs',
    monthlyUsd: '$19 / mo',
    limits: [
      'Up to 3 business workspaces',
      'Up to 2,500 active SKUs',
      'Automated low-stock alerts & debt ledger',
      '50 NEXORA AI executive reports / month',
    ],
  },
  {
    id: 'professional',
    name: 'Professional',
    audience: 'For multi-branch trade & agricultural enterprises',
    monthlyUsd: '$49 / mo',
    limits: [
      'Up to 10 workspaces + multi-role staff access',
      'Unlimited SKUs & historical audit logs',
      FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE
        ? 'Agriculture & Fleet Logistics modules'
        : 'Agriculture & Live Tracking modules',
      'Unlimited multilingual NEXORA AI reports',
    ],
  },
  {
    id: 'enterprise',
    name: 'Enterprise',
    audience: FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE
      ? 'For international distributors & logistics networks'
      : 'For international distributors & multi-branch teams',
    monthlyUsd: 'Custom',
    limits: [
      'Unlimited workspaces & custom RBAC policies',
      'B2B Trade Marketplace priority verification',
      'Dedicated SLA, ERP webhooks & multi-currency rules',
      FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE
        ? 'Reduced marketplace & logistics transaction fees'
        : 'Reduced marketplace transaction fees',
    ],
  },
] as const;

export function PlansPage() {
  const { t } = useTranslation();
  const { activeBusiness } = useAuth();
  const trackingTheme = getModuleTheme('tracking');
  const [trackingPlans, setTrackingPlans] = useState<TrackingPlanConfig[]>(DEFAULT_TRACKING_PLANS);
  const [trackingSettings, setTrackingSettings] = useState<TrackingSettings | null>(null);

  useEffect(() => {
    const unsubPlans = subscribeTrackingPlanConfigs(setTrackingPlans);
    return () => unsubPlans();
  }, []);

  useEffect(() => {
    if (!activeBusiness) return;
    const unsubSettings = subscribeTrackingSettings(
      activeBusiness.ownerId,
      activeBusiness.id,
      setTrackingSettings,
    );
    return () => unsubSettings();
  }, [activeBusiness]);

  if (!activeBusiness) return null;

  const activeTrackingTier = trackingSettings?.selectedPlan || 'FREE';

  return (
    <div className="space-y-6">
      <ModuleHeader
        module="finance"
        icon={CreditCard}
        title={t('settings.plansTitle')}
        subtitle={`${activeBusiness.name} · ${activeBusiness.subscriptionPlan} · ${activeBusiness.subscriptionStatus}`}
        badge={
          <StatusBadge tone="purple" className="capitalize">
            {activeBusiness.subscriptionPlan}
          </StatusBadge>
        }
      />

      {/* 4-Tier Plan Comparison */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {PLANS.map((plan) => {
          const isCurrent = activeBusiness.subscriptionPlan === plan.id;
          return (
            <div
              key={plan.id}
              className={`relative overflow-hidden bg-white dark:bg-slate-900 rounded-xl p-6 flex flex-col justify-between border nx-card-hover ${
                isCurrent
                  ? 'border-[#8B5CF6] dark:border-violet-500 ring-1 ring-[#8B5CF6]/20'
                  : 'border-slate-200 dark:border-slate-800 hover:border-violet-300 dark:hover:border-violet-700'
              }`}
            >
              {isCurrent && (
                <div aria-hidden="true" className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-[#8B5CF6] to-violet-400" />
              )}
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-lg font-display font-bold text-[#101B35] dark:text-white">{plan.name}</h2>
                  {isCurrent && (
                    <StatusBadge tone="purple" className="capitalize">
                      {activeBusiness.subscriptionStatus}
                    </StatusBadge>
                  )}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{plan.audience}</p>
                <div className="text-2xl font-display font-bold font-mono-tabular text-[#101B35] dark:text-white mt-4 mb-5">
                  {plan.monthlyUsd}
                </div>

                <ul className="space-y-2.5 text-xs text-slate-600 dark:text-slate-300">
                  {plan.limits.map((line) => (
                    <li key={line} className="flex items-start gap-2">
                      <Check className="w-4 h-4 text-[#7C3AED] dark:text-violet-400 shrink-0 mt-0.5" />
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="pt-6 mt-6 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                {activeBusiness.currency} · {activeBusiness.country}
              </div>
            </div>
          );
        })}
      </div>

      {/* NEXORA TRACK Plans Section (controlled by Logistics feature flag) */}
      {FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE && (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className={`h-1 w-full ${trackingTheme.topBarClass}`} />
        <div className="p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${trackingTheme.iconBoxClass}`}>
                <Truck className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-base font-display font-semibold text-[#101B35] dark:text-white">
                  {t('logistics.nx.plansHeading')}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {t('logistics.nx.billingDormantNotice')}
                </p>
              </div>
            </div>
            <Link
              to="/logistics?tab=settings"
              className="text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline"
            >
              {t('logistics.nx.tabSettings')} →
            </Link>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {trackingPlans.map((plan) => {
              const isSelected = activeTrackingTier === plan.tier;
              return (
                <div
                  key={plan.tier}
                  className={`rounded-xl p-4 border transition-colors ${
                    isSelected
                      ? 'border-[#F59E0B] dark:border-amber-500 bg-amber-50/40 dark:bg-amber-950/20'
                      : 'border-slate-200 dark:border-slate-800 hover:border-amber-300 dark:hover:border-amber-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display font-bold text-sm text-[#101B35] dark:text-white">{plan.name}</span>
                    {isSelected && (
                      <StatusBadge tone="warning">
                        {t('logistics.nx.currentTierBtn')}
                      </StatusBadge>
                    )}
                  </div>
                  <div className="text-xl font-display font-bold font-mono-tabular text-[#101B35] dark:text-white mt-2">
                    ${plan.monthlyUsd}
                    <span className="text-xs font-normal text-slate-500">/mo</span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1 line-clamp-2">{plan.description}</p>
                  <ul className="mt-3 space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                    <li className="flex items-center gap-1.5">
                      <Check className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                      <span className="font-mono-tabular">
                        {plan.maxMonthlyShipments.toLocaleString()} shipments / mo
                      </span>
                    </li>
                    {plan.qrScannerAllowed && (
                      <li className="flex items-center gap-1.5">
                        <Check className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                        <span>QR Labels & Scanner</span>
                      </li>
                    )}
                    {plan.liveGpsAllowed && (
                      <li className="flex items-center gap-1.5">
                        <Check className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                        <span>Consented Live GPS</span>
                      </li>
                    )}
                    {plan.podAllowed && (
                      <li className="flex items-center gap-1.5">
                        <Check className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                        <span>Proof of Delivery (POD)</span>
                      </li>
                    )}
                    {plan.carrierIntegrationAllowed && (
                      <li className="flex items-center gap-1.5">
                        <Check className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                        <span>Global Carrier Connectors</span>
                      </li>
                    )}
                  </ul>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      )}

      {/* Payment & Fee Architecture */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-violet-50 border border-violet-200 dark:bg-violet-950/60 dark:border-violet-800 flex items-center justify-center">
            <ShieldCheck className="w-4 h-4 text-[#7C3AED] dark:text-violet-400" />
          </div>
          <h2 className="text-base font-display font-semibold text-[#101B35] dark:text-white">{t('nav.plans')}</h2>
        </div>
        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          Stripe · Flutterwave · M-Pesa Daraja — Server-verified webhook billing entitlements.
        </p>
      </div>
    </div>
  );
}
