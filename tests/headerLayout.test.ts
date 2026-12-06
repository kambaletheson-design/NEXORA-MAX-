import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NexoraBrandLockup, NexoraLogoMark } from '../src/components/layout/NexoraLogo.js';
import { CurrencySelector } from '../src/components/ui/CurrencySelector.js';

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

async function runHeaderLayoutTests() {
  let passed = 0;
  const test = async (name: string, fn: () => Promise<void> | void) => {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  await test('NexoraLogoMark renders crisp geometric SVG without distortion', () => {
    const html = renderToStaticMarkup(React.createElement(NexoraLogoMark));
    assert.ok(html.includes('<svg'), 'Expected SVG logo mark');
    assert.ok(html.includes('viewBox="0 0 64 64"'), 'Expected fixed viewBox');
    assert.ok(html.includes('#101B35'), 'Expected NEXORA navy surface');
    assert.ok(html.includes('#079B87'), 'Expected NEXORA teal emblem');
    assert.ok(html.includes('shrink-0'), 'Expected shrink-0 on SVG emblem');
  });

  await test('NexoraBrandLockup renders non-overlapping SVG mark + two-tone NEXORA MAX wordmark', () => {
    const html = renderToStaticMarkup(React.createElement(NexoraBrandLockup));
    assert.ok(html.includes('NEXORA'), 'Expected NEXORA text');
    assert.ok(html.includes('MAX'), 'Expected MAX text');
    assert.ok(html.includes('whitespace-nowrap'), 'Expected single-line whitespace-nowrap wordmark');
    assert.ok(html.includes('shrink-0'), 'Expected shrink-0 on lockup');
    assert.ok(!html.includes('absolute'), 'Lockup must never use absolute positioning that can overlap');
    assert.ok(!html.includes('-ms-') && !html.includes('-ml-'), 'Lockup must not use negative margins');
  });

  await test('CurrencySelector compact trigger uses unified h-9 sm:h-10 rounded-xl header dimensions', () => {
    const html = renderToStaticMarkup(
      React.createElement(CurrencySelector, {
        value: 'USD',
        onChange: () => {},
        compact: true,
        align: 'end',
      }),
    );
    assert.ok(html.includes('header-currency-trigger'), 'Expected compact header trigger testid');
    assert.ok(html.includes('h-9 sm:h-10'), 'Expected unified header height classes');
    assert.ok(html.includes('rounded-xl'), 'Expected unified rounded-xl corner radius');
    assert.ok(html.includes('USD'), 'Expected active currency code rendered');
  });

  await test('AppShell header enforces responsive 320px+ spacing, zero horizontal overflow, and preserved handlers', () => {
    const src = readProjectFile('src/components/layout/AppShell.tsx');

    // Outer shell prevents horizontal overflow while preserving sticky positioning
    assert.ok(src.includes('overflow-x-clip'), 'Expected overflow-x-clip on AppShell outer wrapper');

    // Responsive header dimensions & sticky height alignment
    assert.ok(src.includes('h-14 sm:h-[60px] lg:h-16'), 'Expected clean responsive header height');
    assert.ok(src.includes('px-2 min-[360px]:px-3 sm:px-5 lg:px-6'), 'Expected responsive header horizontal padding');
    assert.ok(src.includes('lg:top-16 lg:h-[calc(100vh-4rem)]'), 'Expected desktop sidebar sticky offset matched to lg:h-16');

    // Non-overlapping brand button & drawer header lockup
    assert.ok(src.includes('<NexoraBrandLockup />'), 'Expected NexoraBrandLockup in top header');
    assert.ok(src.includes('<NexoraBrandLockup compact />'), 'Expected compact NexoraBrandLockup in mobile drawer header');

    // Official responsive breakpoints: compact 6-item mobile bar, SW/EN/FR + dark toggle on md+ desktop, mobile quick controls inside profile menu
    assert.ok(src.includes('<HeaderLanguageToggle'), 'Expected HeaderLanguageToggle in AppShell header & mobile drawer/menu');
    assert.ok(src.includes('hidden md:flex items-center gap-2'), 'Expected desktop controls grouped on md+ screens');
    assert.ok(src.includes('hidden md:flex w-10 h-10'), 'Expected desktop dark mode toggle hidden below md');
    assert.ok(src.includes('md:hidden px-3.5 py-2.5'), 'Expected mobile preferences accessible inside profile dropdown below md');
    assert.ok(src.includes('bg-[#F1F5F9] dark:bg-slate-950'), 'Expected soft light-grey section background canvas');

    // Mobile Bottom Navigation links
    assert.ok(src.includes("to: '/dashboard'") && src.includes("to: '/sales'") && src.includes("to: '/inventory'") && src.includes("to: '/logistics'") && src.includes("to: '/more'"), 'Expected all 5 bottom navigation destinations');

    // Preserved essential header handlers
    assert.ok(src.includes('setMobileNavOpen((v) => !v)'), 'Expected mobile nav drawer toggle handler');
    assert.ok(src.includes("navigate('/dashboard')"), 'Expected brand click dashboard navigation handler');
    assert.ok(src.includes('setMobileSearchOpen((v) => !v)'), 'Expected mobile search toggle handler');
    assert.ok(src.includes('handleHeaderCurrencyChange'), 'Expected header currency change handler');
    assert.ok(src.includes('handleHeaderLanguageChange'), 'Expected header language change handler');
    assert.ok(src.includes('toggleTheme'), 'Expected theme toggle handler');
    assert.ok(src.includes('<NotificationCenter />'), 'Expected NotificationCenter rendered');
    assert.ok(src.includes('setProfileMenuOpen((v) => !v)'), 'Expected profile menu toggle handler');
    assert.ok(src.includes('void logout()'), 'Expected logout handler in profile menu');
    assert.ok(src.includes('setDrawerOpen(true)'), 'Expected offline sync drawer handler in mobile account menu');
  });

  await test('NotificationCenter, ConnectionStatusBadge, GlobalSearchBar, and PWAInstallButton share unified header sizing', () => {
    const notifSrc = readProjectFile('src/components/layout/NotificationCenter.tsx');
    assert.ok(notifSrc.includes('w-8 h-8 min-[360px]:w-9 min-[360px]:h-9 sm:w-10 sm:h-10'), 'Notification bell must match unified 320px+ header trigger size');
    assert.ok(notifSrc.includes('top-[60px]'), 'Mobile notification dialog must clear h-14 (56px) header');

    const connSrc = readProjectFile('src/components/offline/ConnectionStatusBadge.tsx');
    assert.ok(connSrc.includes('h-9 sm:h-10 rounded-xl'), 'Connection badge must match unified header height & radius');

    const searchSrc = readProjectFile('src/components/layout/GlobalSearchBar.tsx');
    assert.ok(searchSrc.includes('h-9 sm:h-10 rounded-xl'), 'Search input must match unified header height & radius');

    const pwaSrc = readProjectFile('src/components/offline/PWAInstallButton.tsx');
    assert.ok(pwaSrc.includes('h-9 sm:h-10 rounded-xl'), 'PWA install button must match unified header height & radius');
  });

  await test('ServiceHubPage and DashboardPage implement standardized header, business selection, daily summary, and recent sales history', () => {
    const hubSrc = readProjectFile('src/pages/ServiceHubPage.tsx');
    assert.ok(hubSrc.includes('<NexoraBrandLockup />'), 'ServiceHubPage must use official NexoraBrandLockup');
    assert.ok(hubSrc.includes('<HeaderLanguageToggle'), 'ServiceHubPage must include SW/EN/FR selector');
    assert.ok(hubSrc.includes('<NexoraConnectButton'), 'ServiceHubPage must include NEXORA CONNECT button');
    assert.ok(hubSrc.includes("t('serviceHub.profileCardLabel')"), 'ServiceHubPage must render user profile card');
    assert.ok(hubSrc.includes("t('serviceHub.businessSelectionTitle')"), 'ServiceHubPage must render business selection card');
    assert.ok(hubSrc.includes('serviceHub.biasharaTitle') && hubSrc.includes('serviceHub.mzigoTitle'), 'ServiceHubPage must preserve the two main service cards');

    const dashSrc = readProjectFile('src/pages/DashboardPage.tsx');
    assert.ok(dashSrc.includes("role=\"tablist\""), 'DashboardPage must include Business Overview tabs');
    assert.ok(dashSrc.includes("['7d', '30d', '90d', 'all']"), 'DashboardPage must include reporting period filters');
    assert.ok(dashSrc.includes("t('settings.notificationPreferences.dailySummaryLabel')"), 'DashboardPage must include Daily Business Summary band');
    assert.ok(dashSrc.includes("t('dashboard.recentSalesTitle')"), 'DashboardPage must include Recent Sales History section');
  });

  console.log(`\nHeader Layout verification tests passed: ${passed}`);
}

runHeaderLayoutTests().catch((err) => {
  console.error('Header layout test failed:', err);
  process.exitCode = 1;
});
