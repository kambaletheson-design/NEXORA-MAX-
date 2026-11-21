import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Check, ShieldCheck, Truck } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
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
      'Agriculture & Fleet Logistics modules',
      'Unlimited multilingual NEXORA AI reports',
    ],
  },
  {
    id: 'enterprise',
    name: 'Enterprise',
    audience: 'For international distributors & logistics networks',
    monthlyUsd: 'Custom',
    limits: [
      'Unlimited workspaces & custom RBAC policies',
      'B2B Trade Marketplace priority verification',
      'Dedicated SLA, ERP webhooks & multi-currency rules',
      'Reduced marketplace & logistics transaction fees',
    ],
  },
] as const;

export function PlansPage() {
  const { t } = useTranslation();
  const { activeBusiness } = useAuth();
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
      <div>
        <h1 className="text-2xl font-display font-bold tracking-tight">
          {t('settings.plansTitle')}
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
          {activeBusiness.name} ·{' '}
          <span className="font-semibold text-slate-900 dark:text-slate-100 capitalize">
            {activeBusiness.subscriptionPlan}
          </span>{' '}
          ·{' '}
          <span className="font-semibold text-emerald-700 dark:text-emerald-400 capitalize">
            {activeBusiness.subscriptionStatus}
          </span>
        </p>
      </div>

      {/* 4-Tier Plan Comparison */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {PLANS.map((plan) => {
          const isCurrent = activeBusiness.subscriptionPlan === plan.id;
          return (
            <div
              key={plan.id}
              className={`bg-white dark:bg-slate-900 rounded-xl p-6 flex flex-col justify-between border ${
                isCurrent
                  ? 'border-teal-600 dark:border-teal-500 ring-1 ring-teal-600/20'
                  : 'border-slate-200 dark:border-slate-800'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-lg font-display font-bold">{plan.name}</h2>
                  {isCurrent && (
                    <span className="text-xs font-semibold text-teal-700 dark:text-teal-400">
                      {t('marketplace.orderStatus')}: {activeBusiness.subscriptionStatus}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{plan.audience}</p>
                <div className="text-2xl font-display font-bold font-mono-tabular mt-4 mb-5">
                  {plan.monthlyUsd}
                </div>

                <ul className="space-y-2.5 text-xs text-slate-600 dark:text-slate-300">
                  {plan.limits.map((line) => (
                    <li key={line} className="flex items-start gap-2">
                      <Check className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0 mt-0.5" />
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

      {/* NEXORA TRACK Plans Section */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Truck className="w-5 h-5 text-teal-700 dark:text-teal-400" />
            <div>
              <h2 className="text-base font-display font-semibold">{t('logistics.nx.plansHeading')}</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t('logistics.nx.billingDormantNotice')}
              </p>
            </div>
          </div>
          <Link
            to="/logistics?tab=settings"
            className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline"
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
                className={`rounded-xl p-4 border ${
                  isSelected
                    ? 'border-teal-600 dark:border-teal-500 bg-teal-50/40 dark:bg-teal-950/20'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display font-bold text-sm">{plan.name}</span>
                  {isSelected && (
                    <span className="text-[11px] font-semibold text-teal-700 dark:text-teal-400">
                      {t('logistics.nx.currentTierBtn')}
                    </span>
                  )}
                </div>
                <div className="text-xl font-display font-bold font-mono-tabular mt-2">
                  ${plan.monthlyUsd}
                  <span className="text-xs font-normal text-slate-500">/mo</span>
                </div>
                <p className="text-xs text-slate-500 mt-1 line-clamp-2">{plan.description}</p>
                <ul className="mt-3 space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                  <li className="flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                    <span className="font-mono-tabular">
                      {plan.maxMonthlyShipments.toLocaleString()} shipments / mo
                    </span>
                  </li>
                  {plan.qrScannerAllowed && (
                    <li className="flex items-center gap-1.5">
                      <Check className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                      <span>QR Labels & Scanner</span>
                    </li>
                  )}
                  {plan.liveGpsAllowed && (
                    <li className="flex items-center gap-1.5">
                      <Check className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                      <span>Consented Live GPS</span>
                    </li>
                  )}
                  {plan.podAllowed && (
                    <li className="flex items-center gap-1.5">
                      <Check className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                      <span>Proof of Delivery (POD)</span>
                    </li>
                  )}
                  {plan.carrierIntegrationAllowed && (
                    <li className="flex items-center gap-1.5">
                      <Check className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                      <span>Global Carrier Connectors</span>
                    </li>
                  )}
                </ul>
              </div>
            );
          })}
        </div>
      </div>

      {/* Payment & Fee Architecture */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="w-5 h-5 text-teal-700 dark:text-teal-400" />
          <h2 className="text-base font-display font-semibold">{t('nav.plans')}</h2>
        </div>
        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          Stripe · Flutterwave · M-Pesa Daraja — Server-verified webhook billing entitlements.
        </p>
      </div>
    </div>
  );
}
