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
    assert.ok(src.includes('px-2.5 min-[360px]:px-3 sm:px-5 lg:px-6'), 'Expected responsive header horizontal padding');
    assert.ok(src.includes('lg:top-16 lg:h-[calc(100vh-4rem)]'), 'Expected desktop sidebar sticky offset matched to lg:h-16');

    // Non-overlapping brand button & drawer header lockup
    assert.ok(src.includes('<NexoraBrandLockup />'), 'Expected NexoraBrandLockup in top header');
    assert.ok(src.includes('<NexoraBrandLockup compact />'), 'Expected compact NexoraBrandLockup in mobile drawer header');

    // Responsive breakpoints keeping 320px-389px uncluttered while >= 390px and >= sm scale cleanly
    assert.ok(src.includes('hidden min-[390px]:flex'), 'Expected theme toggle directly in header from 390px+');
    assert.ok(src.includes('min-[390px]:hidden'), 'Expected theme toggle accessible inside mobile menu under 390px');
    assert.ok(src.includes('hidden sm:flex items-center gap-1.5 sm:gap-2'), 'Expected workspace preferences grouped for tablet/desktop');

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
    assert.ok(notifSrc.includes('w-9 h-9 sm:w-10 sm:h-10'), 'Notification bell must match unified header trigger size');
    assert.ok(notifSrc.includes('top-[60px]'), 'Mobile notification dialog must clear h-14 (56px) header');

    const connSrc = readProjectFile('src/components/offline/ConnectionStatusBadge.tsx');
    assert.ok(connSrc.includes('h-9 sm:h-10 rounded-xl'), 'Connection badge must match unified header height & radius');

    const searchSrc = readProjectFile('src/components/layout/GlobalSearchBar.tsx');
    assert.ok(searchSrc.includes('h-9 sm:h-10 rounded-xl'), 'Search input must match unified header height & radius');

    const pwaSrc = readProjectFile('src/components/offline/PWAInstallButton.tsx');
    assert.ok(pwaSrc.includes('h-9 sm:h-10 rounded-xl'), 'PWA install button must match unified header height & radius');
  });

  console.log(`\nHeader Layout verification tests passed: ${passed}`);
}

runHeaderLayoutTests().catch((err) => {
  console.error('Header layout test failed:', err);
  process.exitCode = 1;
});
