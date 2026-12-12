import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  AI_CONVERSATION_MESSAGE_MAX,
  AI_CONVERSATION_PREVIEW_MAX,
  AI_CONVERSATION_TITLE_MAX,
  buildConversationTitle,
  buildMessagePreview,
  sanitizeConversationText,
  sortConversationMessages,
} from '../shared/aiConversationHelpers.js';
import { buildPrivacyExportBundle } from '../shared/securityHardening.js';
import type {
  AiConversation,
  AiConversationMessage,
  AiReport,
  AuditLog,
  Business,
  Customer,
  DebtPaymentRecord,
  DebtRecord,
  Employee,
  Expense,
  Income,
  LoginActivityRecord,
  Product,
  Purchase,
  Sale,
  Shipment,
  SocialBusinessProfile,
  SocialPost,
  StockMovementRecord,
  Supplier,
} from '../src/types/domain.js';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

test('buildConversationTitle trims whitespace, defaults empty, and truncates safely', () => {
  assert.equal(buildConversationTitle('   '), 'New AI Chat');
  assert.equal(buildConversationTitle('  Mauzo   ya   leo?  '), 'Mauzo ya leo?');
  const long = 'A'.repeat(AI_CONVERSATION_TITLE_MAX + 30);
  const title = buildConversationTitle(long);
  assert.equal(title.length, AI_CONVERSATION_TITLE_MAX);
  assert.ok(title.endsWith('…'));
});

test('buildMessagePreview and sanitizeConversationText enforce bounds', () => {
  const longPreview = buildMessagePreview('word '.repeat(60));
  assert.ok(longPreview.length <= AI_CONVERSATION_PREVIEW_MAX);
  assert.ok(longPreview.endsWith('…'));

  const huge = 'x'.repeat(AI_CONVERSATION_MESSAGE_MAX + 500);
  assert.equal(sanitizeConversationText(huge).length, AI_CONVERSATION_MESSAGE_MAX);
  assert.equal(sanitizeConversationText('   '), '');
});

test('sortConversationMessages sorts chronologically without mutating input', () => {
  const input: AiConversationMessage[] = [
    {
      id: 'm2',
      conversationId: 'c1',
      ownerId: 'u1',
      role: 'assistant',
      text: 'Hi!',
      createdAtIso: '2026-12-12T10:00:02.000Z',
    },
    {
      id: 'm1',
      conversationId: 'c1',
      ownerId: 'u1',
      role: 'user',
      text: 'Hello',
      createdAtIso: '2026-12-12T10:00:01.000Z',
    },
  ];
  const sorted = sortConversationMessages(input);
  assert.deepEqual(
    sorted.map((m) => m.id),
    ['m1', 'm2'],
  );
  assert.deepEqual(
    input.map((m) => m.id),
    ['m2', 'm1'],
  );
});

test('buildPrivacyExportBundle v2.0 exports all business, AI, social, and audit records', () => {
  const biz = {
    id: 'b1',
    name: 'Nexora Shop',
    industry: 'Retail',
    country: 'Tanzania',
    currency: 'TZS',
    taxRate: 0,
    lowStockThreshold: 5,
    ownerId: 'u1',
    subscriptionPlan: 'free',
    subscriptionStatus: 'active',
  } as Business;

  const bundle = buildPrivacyExportBundle({
    exportedAtIso: '2026-12-12T10:00:00.000Z',
    user: { uid: 'u1', displayName: 'Owner', email: 'o@example.com', role: 'business_owner', language: 'en' },
    businesses: [biz],
    activeBusinessId: 'b1',
    products: [{ id: 'p1', name: 'Rice', sku: 'R-1', category: 'Food', quantity: 10, unit: 'bag', sellingPrice: 50000, status: 'active' } as Product],
    sales: [{ id: 's1', invoiceNumber: 'INV-1', customerName: 'Ali', saleDate: '2026-12-12', paymentStatus: 'paid', totalAmount: 50000, amountPaid: 50000, balanceDue: 0, currency: 'TZS' } as Sale],
    debts: [{ id: 'd1', businessId: 'b1', ownerId: 'u1', createdBy: 'u1', counterpartyName: 'Juma', debtType: 'customer', status: 'partial', originalAmount: 100000, amountPaid: 40000, remainingBalance: 60000, debtDate: '2026-12-10', dueDate: '2026-12-20', currency: 'TZS' } as DebtRecord],
    debtPayments: [{ id: 'dp1', debtId: 'd1', businessId: 'b1', ownerId: 'u1', createdBy: 'u1', debtType: 'customer', counterpartyName: 'Juma', amountPaid: 40000, remainingBalanceAfter: 60000, paymentDate: '2026-12-11', paymentMethod: 'cash', currency: 'TZS' } as DebtPaymentRecord],
    incomes: [{ id: 'i1', businessId: 'b1', ownerId: 'u1', createdBy: 'u1', title: 'Consultancy', source: 'service_fee', amount: 25000, paymentMethod: 'cash', incomeDate: '2026-12-12', currency: 'TZS' } as Income],
    expenses: [{ id: 'e1', title: 'VAT Payment', category: 'tax_payment', amount: 15000, expenseDate: '2026-12-12', currency: 'TZS' } as Expense],
    purchases: [{ id: 'pu1', supplierName: 'Alpha Ltd', quantity: 20, totalCost: 400000, purchaseDate: '2026-12-09', paymentStatus: 'paid', currency: 'TZS' } as Purchase],
    customers: [{ id: 'c1', name: 'Ali', creditLimit: 200000 } as Customer],
    suppliers: [{ id: 'sup1', name: 'Alpha Ltd', country: 'Tanzania' } as Supplier],
    employees: [{ id: 'emp1', businessId: 'b1', ownerId: 'u1', createdBy: 'u1', fullName: 'Neema', jobTitle: 'cashier', department: 'Sales', status: 'active', monthlySalary: 350000 } as Employee],
    stockMovements: [{ id: 'sm1' } as StockMovementRecord],
    shipments: [{ id: 'sh1', trackingCode: 'NX-123', status: 'in_transit', origin: 'Dar', destination: 'Arusha', deliveryFee: 30000 } as Shipment],
    aiReports: [{ id: 'ar1', reportType: 'daily_brief', model: 'gemini', prompt: 'Brief' } as AiReport],
    aiConversations: [{ id: 'aic1', ownerId: 'u1', title: 'Profit check', language: 'sw', messageCount: 2, lastMessagePreview: 'Faida yako...', lastMessageAtIso: '2026-12-12T09:00:00.000Z' } as AiConversation],
    socialPosts: [{ id: 'sp1', caption: 'New rice bags', moderationStatus: 'active', likesCount: 4, type: 'photo', businessName: 'Nexora Shop' } as SocialPost],
    socialBusinessProfiles: [{ businessId: 'b1' } as SocialBusinessProfile],
    auditLogs: [{ id: 'al1' } as AuditLog],
    loginActivity: [{ id: 'l1', timestampIso: '2026-12-12T08:00:00.000Z', deviceLabel: 'Chrome · Android', eventType: 'login', language: 'sw', timezone: 'Africa/Dar_es_Salaam' } as LoginActivityRecord],
  });

  const parsed = JSON.parse(bundle.jsonString);
  assert.equal(parsed.schemaVersion, '2.0');
  assert.equal(parsed.counts.debts, 1);
  assert.equal(parsed.counts.debtPayments, 1);
  assert.equal(parsed.counts.aiConversations, 1);
  assert.equal(parsed.counts.socialPosts, 1);
  assert.equal(parsed.counts.auditLogs, 1);
  assert.equal(parsed.data.debts.length, 1);
  assert.equal(parsed.data.aiConversations.length, 1);
  assert.ok(bundle.csvString.includes('"Debt"'));
  assert.ok(bundle.csvString.includes('"AiConversation"'));
  assert.ok(bundle.csvString.includes('"SocialPost"'));
  assert.ok(bundle.csvString.includes('"tax_payment"'));
});

test('firestore.rules and firebase-blueprint.json stay synced for ai_conversations and social_notifications', () => {
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  const bp = JSON.parse(fs.readFileSync('firebase-blueprint.json', 'utf8'));

  assert.ok(rules.includes('match /ai_conversations/{conversationId}'));
  assert.ok(rules.includes('match /messages/{messageId}'));
  assert.ok(rules.includes('getAfter(/databases/$(database)/documents/ai_conversations/$(conversationId)).data.ownerId == request.auth.uid'));
  assert.ok(rules.includes('match /social_notifications/{notificationId}'));
  assert.ok(rules.includes('incoming().recipientUid != request.auth.uid'));

  assert.ok(bp.entities.AiConversation);
  assert.ok(bp.entities.AiConversationMessage);
  assert.ok(bp.entities.SocialNotification);
  assert.ok(bp.firestore['/ai_conversations/{conversationId}']);
  assert.ok(bp.firestore['/ai_conversations/{conversationId}/messages/{messageId}']);
  assert.ok(bp.firestore['/social_notifications/{notificationId}']);
});

test('all 12 locale files include aiHistory keys and full schemas include social notifications & backupNote', () => {
  const allLangs = ['en', 'sw', 'fr', 'ar', 'de', 'es', 'hi', 'it', 'pt', 'ru', 'tr', 'zh'];
  for (const lang of allLangs) {
    const content = fs.readFileSync(`src/locales/${lang}.ts`, 'utf8');
    assert.ok(content.includes('aiHistory: {'), `Missing aiHistory in ${lang}.ts`);
  }
  for (const lang of ['en', 'sw', 'fr', 'ru', 'tr']) {
    const content = fs.readFileSync(`src/locales/${lang}.ts`, 'utf8');
    assert.ok(content.includes('backupNote:'), `Missing backupNote in ${lang}.ts`);
    assert.ok(content.includes('followersList:'), `Missing followersList in ${lang}.ts`);
    assert.ok(content.includes('notifications: {'), `Missing social notifications in ${lang}.ts`);
  }
});

console.log(`\nALL ${passed} TESTS PASSED`);
