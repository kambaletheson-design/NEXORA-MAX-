import type { Express, Request, Response } from 'express';
import {
  canAssignHqRole,
  canRevokeHqRole,
  getHqPermissionsForRole,
  hasHqPermission,
  HQ_ROLE_DEFINITIONS,
  isHqDepartment,
  isHqRole,
  type HqAuditAction,
  type HqDepartment,
  type HqPermission,
  type HqRole,
} from '../shared/hqRbacEngine.js';
import { CORE_CURRENCY_CODES, normalizeCurrencyCode } from '../shared/currencyEngine.js';

export interface HqRouteContext {
  firestoreBase: string;
  ownerAdminEmail: string;
  verifyFirebaseIdToken: (token: string) => Promise<{
    uid: string;
    email: string;
    emailVerified: boolean;
    disabled: boolean;
    lastLoginAt?: string;
    createdAt?: string;
  } | null>;
  mintAdminAccessToken: () => Promise<string | null>;
  decodeFirestoreFields: (fields: Record<string, Record<string, unknown>> | undefined) => Record<string, unknown>;
}

interface VerifiedHqSession {
  uid: string;
  email: string;
  displayName: string;
  role: HqRole;
  department: HqDepartment;
  permissions: HqPermission[];
  userToken: string;
  firestoreToken: string;
  source: 'owner_email' | 'admins_doc' | 'hq_staff_roles';
}

function toFsValue(val: unknown): Record<string, unknown> {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) return { arrayValue: { values: val.map((item) => toFsValue(item)) } };
  if (typeof val === 'object') {
    const fields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) fields[k] = toFsValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function toFsFields(obj: Record<string, unknown>): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) fields[k] = toFsValue(v);
  }
  return fields;
}

function genId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

async function listCollectionDocs(
  firestoreBase: string,
  token: string,
  collectionName: string,
  pageSize = 200,
  decode: (fields: Record<string, Record<string, unknown>> | undefined) => Record<string, unknown>,
): Promise<{ ok: boolean; docs: Array<Record<string, unknown>>; error?: string }> {
  try {
    const url = `${firestoreBase}/documents/${encodeURIComponent(collectionName)}?pageSize=${pageSize}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      return { ok: false, docs: [], error: `HTTP ${res.status}` };
    }
    const json = (await res.json()) as {
      documents?: Array<{ name?: string; fields?: Record<string, Record<string, unknown>> }>;
    };
    const docs = (json.documents || []).map((d) => {
      const id = (d.name || '').split('/').pop() || '';
      return { id, ...decode(d.fields) };
    });
    return { ok: true, docs };
  } catch (err) {
    return {
      ok: false,
      docs: [],
      error: err instanceof Error ? err.message : 'network error',
    };
  }
}

async function getDocById(
  firestoreBase: string,
  token: string,
  collectionName: string,
  docId: string,
  decode: (fields: Record<string, Record<string, unknown>> | undefined) => Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  try {
    const url = `${firestoreBase}/documents/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { name?: string; fields?: Record<string, Record<string, unknown>> };
    return { id: docId, ...decode(json.fields) };
  } catch {
    return null;
  }
}

async function writeDoc(
  firestoreBase: string,
  token: string,
  collectionName: string,
  docId: string,
  data: Record<string, unknown>,
): Promise<boolean> {
  try {
    const url = `${firestoreBase}/documents/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}`;
    const res = await fetch(url, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ fields: toFsFields(data) }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function appendAuditLog(
  ctx: HqRouteContext,
  session: VerifiedHqSession,
  action: HqAuditAction,
  summary: string,
  targetId?: string,
  targetLabel?: string,
  metadata?: Record<string, string | number | boolean | null>,
): Promise<void> {
  const id = genId('hqlog');
  await writeDoc(ctx.firestoreBase, session.firestoreToken, 'hq_audit_logs', id, {
    id,
    action,
    actorUid: session.uid,
    actorEmail: session.email,
    actorRole: session.role,
    targetId: targetId || '',
    targetLabel: targetLabel || '',
    summary: summary.slice(0, 300),
    metadata: metadata || {},
    createdAtIso: new Date().toISOString(),
  });
}

async function verifyHqSession(
  ctx: HqRouteContext,
  authHeader: string | undefined,
): Promise<{ ok: true; session: VerifiedHqSession } | { ok: false; status: number; error: string }> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Authentication required to access NEXORA HQ.' };
  }
  const userToken = authHeader.slice(7).trim();
  const account = await ctx.verifyFirebaseIdToken(userToken);
  if (!account) {
    return { ok: false, status: 401, error: 'Invalid or expired authentication session.' };
  }
  if (account.disabled) {
    return { ok: false, status: 403, error: 'Account has been disabled.' };
  }
  if (!account.emailVerified) {
    return { ok: false, status: 403, error: 'Verified email address required for NEXORA HQ.' };
  }

  const adminToken = await ctx.mintAdminAccessToken().catch(() => null);
  const firestoreToken = adminToken || userToken;

  // 1. Check explicit internal HQ staff assignment
  const staffDoc = await getDocById(
    ctx.firestoreBase,
    firestoreToken,
    'hq_staff_roles',
    account.uid,
    ctx.decodeFirestoreFields,
  );
  if (staffDoc && staffDoc.status === 'active' && isHqRole(staffDoc.role)) {
    const role = staffDoc.role;
    return {
      ok: true,
      session: {
        uid: account.uid,
        email: account.email,
        displayName: String(staffDoc.displayName || account.email.split('@')[0]),
        role,
        department: isHqDepartment(staffDoc.department)
          ? staffDoc.department
          : HQ_ROLE_DEFINITIONS[role].department,
        permissions: getHqPermissionsForRole(role),
        userToken,
        firestoreToken,
        source: 'hq_staff_roles',
      },
    };
  }

  // 2. Owner admin bootstrap (never public default account)
  if (account.email.trim().toLowerCase() === ctx.ownerAdminEmail.trim().toLowerCase()) {
    return {
      ok: true,
      session: {
        uid: account.uid,
        email: account.email,
        displayName: 'CEO / Super Admin',
        role: 'ceo_super_admin',
        department: 'executive',
        permissions: getHqPermissionsForRole('ceo_super_admin'),
        userToken,
        firestoreToken,
        source: 'owner_email',
      },
    };
  }

  // 3. Legacy admins/{uid} doc maps to ceo_super_admin for backward compatibility
  const legacyAdminDoc = await getDocById(
    ctx.firestoreBase,
    firestoreToken,
    'admins',
    account.uid,
    ctx.decodeFirestoreFields,
  );
  if (legacyAdminDoc) {
    return {
      ok: true,
      session: {
        uid: account.uid,
        email: account.email,
        displayName: String(legacyAdminDoc.displayName || account.email.split('@')[0]),
        role: 'ceo_super_admin',
        department: 'executive',
        permissions: getHqPermissionsForRole('ceo_super_admin'),
        userToken,
        firestoreToken,
        source: 'admins_doc',
      },
    };
  }

  return {
    ok: false,
    status: 403,
    error: 'Forbidden: Authorized NEXORA HQ internal personnel only.',
  };
}

function requirePerm(
  res: Response,
  session: VerifiedHqSession,
  permission: HqPermission,
): boolean {
  if (!hasHqPermission(session.role, permission)) {
    res.status(403).json({
      error: `Forbidden: Missing required HQ permission (${permission}).`,
    });
    return false;
  }
  return true;
}

function parseIsoMs(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const ms = Date.parse(val);
    return Number.isNaN(ms) ? null : ms;
  }
  return null;
}

export function registerHqRoutes(app: Express, ctx: HqRouteContext): void {
  // ── Session Verification ────────────────────────────────────────────────────
  app.get('/api/hq/me', async (req: Request, res: Response) => {
    const authCheck = await verifyHqSession(ctx, req.headers.authorization);
    if (authCheck.ok === false) {
      res.status(authCheck.status).json({ authorized: false, error: authCheck.error });
      return;
    }
    const { session } = authCheck;
    res.json({
      authorized: true,
      uid: session.uid,
      email: session.email,
      displayName: session.displayName,
      role: session.role,
      department: session.department,
      permissions: session.permissions,
      source: session.source,
      verifiedAtIso: new Date().toISOString(),
    });
  });

  // ── Executive Overview (Authentic Firestore Data Only) ──────────────────────
  app.get('/api/hq/overview', async (req: Request, res: Response) => {
    const authCheck = await verifyHqSession(ctx, req.headers.authorization);
    if (authCheck.ok === false) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const { session } = authCheck;
    if (!requirePerm(res, session, 'hq.overview.read')) return;

    const nowMs = Date.now();
    const dayAgo = nowMs - 24 * 60 * 60 * 1000;
    const weekAgo = nowMs - 7 * 24 * 60 * 60 * 1000;
    const monthAgo = nowMs - 30 * 24 * 60 * 60 * 1000;

    const [usersRes, bizRes, ticketsRes, expensesRes, campaignsRes, auditRes, staffRes] =
      await Promise.all([
        listCollectionDocs(ctx.firestoreBase, session.firestoreToken, 'users', 300, ctx.decodeFirestoreFields),
        listCollectionDocs(ctx.firestoreBase, session.firestoreToken, 'businesses', 300, ctx.decodeFirestoreFields),
        listCollectionDocs(ctx.firestoreBase, session.firestoreToken, 'hq_support_tickets', 100, ctx.decodeFirestoreFields),
        listCollectionDocs(ctx.firestoreBase, session.firestoreToken, 'hq_expenses', 200, ctx.decodeFirestoreFields),
        listCollectionDocs(ctx.firestoreBase, session.firestoreToken, 'hq_campaigns', 100, ctx.decodeFirestoreFields),
        listCollectionDocs(ctx.firestoreBase, session.firestoreToken, 'hq_audit_logs', 50, ctx.decodeFirestoreFields),
        listCollectionDocs(ctx.firestoreBase, session.firestoreToken, 'hq_staff_roles', 100, ctx.decodeFirestoreFields),
      ]);

    const users = usersRes.docs;
    const businesses = bizRes.docs;
    const tickets = ticketsRes.docs;
    const expenses = expensesRes.docs;
    const campaigns = campaignsRes.docs;

    let activeUsers = 0;
    let suspendedUsers = 0;
    let newToday = 0;
    let newThisWeek = 0;
    let newThisMonth = 0;
    let dailyActiveUsers = 0;
    let weeklyActiveUsers = 0;
    let monthlyActiveUsers = 0;

    for (const u of users) {
      if (u.accountStatus === 'suspended') suspendedUsers += 1;
      else activeUsers += 1;

      const createdMs = parseIsoMs(u.createdAt);
      if (createdMs !== null) {
        if (createdMs >= dayAgo) newToday += 1;
        if (createdMs >= weekAgo) newThisWeek += 1;
        if (createdMs >= monthAgo) newThisMonth += 1;
      }
      const loginMs = parseIsoMs(u.lastLoginAt) ?? parseIsoMs(u.updatedAt);
      if (loginMs !== null) {
        if (loginMs >= dayAgo) dailyActiveUsers += 1;
        if (loginMs >= weekAgo) weeklyActiveUsers += 1;
        if (loginMs >= monthAgo) monthlyActiveUsers += 1;
      }
    }

    const plansBreakdown: Record<string, number> = {
      free: 0,
      starter: 0,
      professional: 0,
      enterprise: 0,
    };
    const statusBreakdown: Record<string, number> = {
      active: 0,
      trialing: 0,
      past_due: 0,
    };
    const currencyDistribution: Record<string, number> = {};
    const countryDistribution: Record<string, number> = {};

    for (const b of businesses) {
      const plan = typeof b.subscriptionPlan === 'string' ? b.subscriptionPlan : 'free';
      plansBreakdown[plan] = (plansBreakdown[plan] || 0) + 1;
      const st = typeof b.subscriptionStatus === 'string' ? b.subscriptionStatus : 'active';
      statusBreakdown[st] = (statusBreakdown[st] || 0) + 1;
      const cur = typeof b.currency === 'string' ? b.currency.toUpperCase() : 'UNKNOWN';
      currencyDistribution[cur] = (currencyDistribution[cur] || 0) + 1;
      const country = typeof b.country === 'string' && b.country.trim() ? b.country.trim() : 'Unspecified';
      countryDistribution[country] = (countryDistribution[country] || 0) + 1;
    }

    const openTickets = tickets.filter((t) => t.status === 'open' || t.status === 'in_progress').length;
    const resolvedTickets = tickets.filter((t) => t.status === 'resolved' || t.status === 'closed').length;

    const expensesByCurrency: Record<string, number> = {};
    for (const e of expenses) {
      const amt = Number(e.amount || 0);
      const cur = normalizeCurrencyCode(e.currency) || 'USD';
      if (Number.isFinite(amt) && amt >= 0) {
        expensesByCurrency[cur] = (expensesByCurrency[cur] || 0) + amt;
      }
    }

    const recentAuditLogs = auditRes.docs
      .sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')))
      .slice(0, 15);

    const activeStaffCount = staffRes.docs.filter((s) => s.status === 'active').length;

    res.json({
      generatedAtIso: new Date(nowMs).toISOString(),
      dataSources: {
        usersLoaded: usersRes.ok,
        businessesLoaded: bizRes.ok,
        ticketsLoaded: ticketsRes.ok,
        expensesLoaded: expensesRes.ok,
        campaignsLoaded: campaignsRes.ok,
      },
      users: {
        total: users.length,
        active: activeUsers,
        suspended: suspendedUsers,
        newToday,
        newThisWeek,
        newThisMonth,
        dailyActive: dailyActiveUsers,
        weeklyActive: weeklyActiveUsers,
        monthlyActive: monthlyActiveUsers,
      },
      businesses: {
        total: businesses.length,
        plansBreakdown,
        statusBreakdown,
        currencyDistribution,
        countryDistribution,
      },
      support: {
        totalTickets: tickets.length,
        openTickets,
        resolvedTickets,
      },
      companyFinance: {
        verifiedPlatformRevenue: null,
        revenueNote: 'Connect a verified payment processor webhook to track settled subscription revenue automatically.',
        expensesByCurrency,
        expenseCount: expenses.length,
      },
      marketing: {
        totalCampaigns: campaigns.length,
        activeCampaigns: campaigns.filter((c) => c.status === 'active').length,
      },
      staff: {
        activeInternalStaff: activeStaffCount,
      },
      systemHealth: {
        firebaseProjectConfigured: Boolean(ctx.firestoreBase),
        geminiConfigured: Boolean(
          (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim(),
        ),
        fxProviderConfigured: Boolean(
          (process.env.FX_RATE_PROVIDER_URL || '').trim() || true,
        ),
        cloudinaryConfigured: Boolean(
          (process.env.CLOUDINARY_CLOUD_NAME || '').trim() &&
            (process.env.CLOUDINARY_API_KEY || '').trim(),
        ),
        whatsappTrackingConfigured: Boolean(
          (process.env.WHATSAPP_ACCESS_TOKEN || '').trim() &&
            (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim(),
        ),
      },
      recentAuditLogs,
    });
  });

  // ── Internal Staff Management (CEO / Security Admin only) ───────────────────
  app.get('/api/hq/staff', async (req: Request, res: Response) => {
    const authCheck = await verifyHqSession(ctx, req.headers.authorization);
    if (authCheck.ok === false) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const { session } = authCheck;
    if (!requirePerm(res, session, 'hq.staff.read')) return;

    const listRes = await listCollectionDocs(
      ctx.firestoreBase,
      session.firestoreToken,
      'hq_staff_roles',
      150,
      ctx.decodeFirestoreFields,
    );
    const staff = listRes.docs.sort((a, b) =>
      String(b.updatedAtIso || '').localeCompare(String(a.updatedAtIso || '')),
    );
    res.json({ staff });
  });

  app.post('/api/hq/staff', async (req: Request, res: Response) => {
    const authCheck = await verifyHqSession(ctx, req.headers.authorization);
    if (authCheck.ok === false) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const { session } = authCheck;
    if (!requirePerm(res, session, 'hq.staff.manage')) return;

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const targetUid = String(body.uid || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const displayName = String(body.displayName || '').trim().slice(0, 100);
    const roleRaw = body.role;

    if (!/^[a-zA-Z0-9_-]{3,128}$/.test(targetUid)) {
      res.status(400).json({ error: 'Valid Firebase user UID is required.' });
      return;
    }
    if (!email || !email.includes('@') || email.length > 160) {
      res.status(400).json({ error: 'Valid staff email address is required.' });
      return;
    }
    if (!isHqRole(roleRaw)) {
      res.status(400).json({ error: 'Invalid NEXORA HQ internal role.' });
      return;
    }
    if (!canAssignHqRole(session.role, roleRaw)) {
      res.status(403).json({
        error: 'Your role does not have permission to assign this privilege level.',
      });
      return;
    }

    const department: HqDepartment = isHqDepartment(body.department)
      ? body.department
      : HQ_ROLE_DEFINITIONS[roleRaw].department;
    const nowIso = new Date().toISOString();
    const record = {
      uid: targetUid,
      email,
      displayName: displayName || email.split('@')[0],
      role: roleRaw,
      department,
      status: 'active',
      assignedByUid: session.uid,
      assignedByEmail: session.email,
      assignedAtIso: nowIso,
      updatedAtIso: nowIso,
    };

    const ok = await writeDoc(
      ctx.firestoreBase,
      session.firestoreToken,
      'hq_staff_roles',
      targetUid,
      record,
    );
    if (!ok) {
      res.status(502).json({ error: 'Failed to persist staff role in Firestore.' });
      return;
    }

    await appendAuditLog(
      ctx,
      session,
      'staff_role_assigned',
      `Assigned ${roleRaw} role (${department}) to ${email}`,
      targetUid,
      email,
      { role: roleRaw, department },
    );

    res.status(201).json({ staff: record });
  });

  app.delete('/api/hq/staff/:uid', async (req: Request, res: Response) => {
    const authCheck = await verifyHqSession(ctx, req.headers.authorization);
    if (authCheck.ok === false) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const { session } = authCheck;
    if (!requirePerm(res, session, 'hq.staff.manage')) return;

    const targetUid = String(req.params.uid || '').trim();
    if (!/^[a-zA-Z0-9_-]{3,128}$/.test(targetUid)) {
      res.status(400).json({ error: 'Invalid staff UID.' });
      return;
    }

    const existing = await getDocById(
      ctx.firestoreBase,
      session.firestoreToken,
      'hq_staff_roles',
      targetUid,
      ctx.decodeFirestoreFields,
    );
    if (!existing) {
      res.status(404).json({ error: 'Staff record not found.' });
      return;
    }
    const targetRole = isHqRole(existing.role) ? existing.role : 'customer_support_agent';
    const check = canRevokeHqRole(session.uid, targetUid, session.role, targetRole);
    if (!check.allowed) {
      res.status(403).json({ error: check.reason || 'Cannot revoke this role.' });
      return;
    }

    const updated = {
      ...existing,
      status: 'revoked',
      updatedAtIso: new Date().toISOString(),
    };
    const ok = await writeDoc(
      ctx.firestoreBase,
      session.firestoreToken,
      'hq_staff_roles',
      targetUid,
      updated,
    );
    if (!ok) {
      res.status(502).json({ error: 'Failed to revoke staff role.' });
      return;
    }

    await appendAuditLog(
      ctx,
      session,
      'staff_role_revoked',
      `Revoked ${targetRole} access for ${String(existing.email || targetUid)}`,
      targetUid,
      String(existing.email || targetUid),
      { previousRole: targetRole },
    );

    res.json({ ok: true, uid: targetUid, status: 'revoked' });
  });

  // ── Company Finance & Expenses ──────────────────────────────────────────────
  app.get('/api/hq/finance/summary', async (req: Request, res: Response) => {
    const authCheck = await verifyHqSession(ctx, req.headers.authorization);
    if (authCheck.ok === false) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const { session } = authCheck;
    if (!requirePerm(res, session, 'hq.finance.read')) return;

    const [expensesRes, bizRes] = await Promise.all([
      listCollectionDocs(ctx.firestoreBase, session.firestoreToken, 'hq_expenses', 300, ctx.decodeFirestoreFields),
      listCollectionDocs(ctx.firestoreBase, session.firestoreToken, 'businesses', 300, ctx.decodeFirestoreFields),
    ]);

    const expenses = expensesRes.docs.sort((a, b) =>
      String(b.expenseDate || b.createdAtIso || '').localeCompare(String(a.expenseDate || a.createdAtIso || '')),
    );
    const expensesByCurrency: Record<string, number> = {};
    for (const e of expenses) {
      const cur = normalizeCurrencyCode(e.currency) || 'USD';
      const amt = Number(e.amount || 0);
      if (Number.isFinite(amt) && amt >= 0) {
        expensesByCurrency[cur] = (expensesByCurrency[cur] || 0) + amt;
      }
    }

    const planCounts: Record<string, number> = {
      free: 0,
      starter: 0,
      professional: 0,
      enterprise: 0,
    };
    for (const b of bizRes.docs) {
      const plan = typeof b.subscriptionPlan === 'string' ? b.subscriptionPlan : 'free';
      planCounts[plan] = (planCounts[plan] || 0) + 1;
    }

    res.json({
      expenses,
      expensesByCurrency,
      planCounts,
      subscriptionPaymentsConnected: false,
      revenueNote: 'Company subscription revenue is separated from customer business sales. No live payment gateway settlement feed is connected yet.',
    });
  });

  app.post('/api/hq/finance/expenses', async (req: Request, res: Response) => {
    const authCheck = await verifyHqSession(ctx, req.headers.authorization);
    if (authCheck.ok === false) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const { session } = authCheck;
    if (!requirePerm(res, session, 'hq.finance.manage')) return;

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const title = String(body.title || '').trim().slice(0, 140);
    const amount = Number(body.amount);
    const currency = normalizeCurrencyCode(body.currency);
    const category = String(body.category || 'operations');
    const validCategories = ['infrastructure', 'payroll', 'marketing', 'operations', 'legal', 'software', 'other'];

    if (!title || title.length < 2) {
      res.status(400).json({ error: 'Expense title is required.' });
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000_000_000) {
      res.status(400).json({ error: 'Expense amount must be a positive number.' });
      return;
    }
    if (!currency) {
      res.status(400).json({ error: 'Valid 3-letter ISO currency code is required.' });
      return;
    }

    const id = genId('hqexp');
    const nowIso = new Date().toISOString();
    const record = {
      id,
      title,
      category: validCategories.includes(category) ? category : 'other',
      amount,
      currency,
      expenseDate: String(body.expenseDate || nowIso.slice(0, 10)).slice(0, 10),
      vendor: String(body.vendor || '').trim().slice(0, 120),
      notes: String(body.notes || '').trim().slice(0, 400),
      recordedByUid: session.uid,
      createdAtIso: nowIso,
    };

    const ok = await writeDoc(ctx.firestoreBase, session.firestoreToken, 'hq_expenses', id, record);
    if (!ok) {
      res.status(502).json({ error: 'Failed to save company expense.' });
      return;
    }

    await appendAuditLog(
      ctx,
      session,
      'hq_expense_recorded',
      `Recorded company expense: ${title} (${currency} ${amount})`,
      id,
      title,
      { amount, currency, category: record.category },
    );

    res.status(201).json({ expense: record });
  });

  // ── Customer Support Tickets ────────────────────────────────────────────────
  app.get('/api/hq/support/tickets', async (req: Request, res: Response) => {
    const authCheck = await verifyHqSession(ctx, req.headers.authorization);
    if (authCheck.ok === false) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const { session } = authCheck;
    if (!requirePerm(res, session, 'hq.support.read')) return;

    const listRes = await listCollectionDocs(
      ctx.firestoreBase,
      session.firestoreToken,
      'hq_support_tickets',
      150,
      ctx.decodeFirestoreFields,
    );
    const tickets = listRes.docs.sort((a, b) =>
      String(b.updatedAtIso || '').localeCompare(String(a.updatedAtIso || '')),
    );
    res.json({ tickets });
  });

  app.post('/api/hq/support/tickets', async (req: Request, res: Response) => {
    const authCheck = await verifyHqSession(ctx, req.headers.authorization);
    if (authCheck.ok === false) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const { session } = authCheck;
    if (!requirePerm(res, session, 'hq.support.manage')) return;

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const subject = String(body.subject || '').trim().slice(0, 160);
    if (!subject) {
      res.status(400).json({ error: 'Ticket subject is required.' });
      return;
    }
    const id = genId('hqtkt');
    const nowIso = new Date().toISOString();
    const record = {
      id,
      subject,
      customerEmail: String(body.customerEmail || '').trim().slice(0, 160),
      businessName: String(body.businessName || '').trim().slice(0, 120),
      department: isHqDepartment(body.department) ? body.department : 'customer_success',
      priority: ['low', 'medium', 'high', 'urgent'].includes(String(body.priority))
        ? String(body.priority)
        : 'medium',
      status: ['open', 'in_progress', 'resolved', 'closed'].includes(String(body.status))
        ? String(body.status)
        : 'open',
      notes: String(body.notes || '').trim().slice(0, 600),
      assignedToUid: session.uid,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };

    const ok = await writeDoc(
      ctx.firestoreBase,
      session.firestoreToken,
      'hq_support_tickets',
      id,
      record,
    );
    if (!ok) {
      res.status(502).json({ error: 'Failed to create support ticket.' });
      return;
    }

    await appendAuditLog(ctx, session, 'support_ticket_updated', `Created ticket: ${subject}`, id, subject);
    res.status(201).json({ ticket: record });
  });

  app.patch('/api/hq/support/tickets/:id', async (req: Request, res: Response) => {
    const authCheck = await verifyHqSession(ctx, req.headers.authorization);
    if (authCheck.ok === false) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const { session } = authCheck;
    if (!requirePerm(res, session, 'hq.support.manage')) return;

    const id = String(req.params.id || '').trim();
    const existing = await getDocById(
      ctx.firestoreBase,
      session.firestoreToken,
      'hq_support_tickets',
      id,
      ctx.decodeFirestoreFields,
    );
    if (!existing) {
      res.status(404).json({ error: 'Support ticket not found.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const nextStatus = ['open', 'in_progress', 'resolved', 'closed'].includes(String(body.status))
      ? String(body.status)
      : String(existing.status || 'open');
    const updated = {
      ...existing,
      status: nextStatus,
      notes: body.notes !== undefined ? String(body.notes).trim().slice(0, 600) : existing.notes,
      updatedAtIso: new Date().toISOString(),
    };

    const ok = await writeDoc(
      ctx.firestoreBase,
      session.firestoreToken,
      'hq_support_tickets',
      id,
      updated,
    );
    if (!ok) {
      res.status(502).json({ error: 'Failed to update ticket.' });
      return;
    }
    await appendAuditLog(
      ctx,
      session,
      'support_ticket_updated',
      `Updated ticket ${id} status to ${nextStatus}`,
      id,
      String(existing.subject || id),
    );
    res.json({ ticket: updated });
  });

  // ── Marketing Campaigns ─────────────────────────────────────────────────────
  app.get('/api/hq/marketing/campaigns', async (req: Request, res: Response) => {
    const authCheck = await verifyHqSession(ctx, req.headers.authorization);
    if (authCheck.ok === false) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const { session } = authCheck;
    if (!requirePerm(res, session, 'hq.marketing.read')) return;

    const listRes = await listCollectionDocs(
      ctx.firestoreBase,
      session.firestoreToken,
      'hq_campaigns',
      100,
      ctx.decodeFirestoreFields,
    );
    res.json({
      campaigns: listRes.docs.sort((a, b) =>
        String(b.updatedAtIso || '').localeCompare(String(a.updatedAtIso || '')),
      ),
    });
  });

  app.post('/api/hq/marketing/campaigns', async (req: Request, res: Response) => {
    const authCheck = await verifyHqSession(ctx, req.headers.authorization);
    if (authCheck.ok === false) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const { session } = authCheck;
    if (!requirePerm(res, session, 'hq.marketing.manage')) return;

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const name = String(body.name || '').trim().slice(0, 120);
    if (!name) {
      res.status(400).json({ error: 'Campaign name is required.' });
      return;
    }
    const budgetAmount = Number(body.budgetAmount || 0);
    const budgetCurrency = normalizeCurrencyCode(body.budgetCurrency) || 'USD';
    const id = genId('hqcmp');
    const nowIso = new Date().toISOString();
    const record = {
      id,
      name,
      channel: ['organic', 'referral', 'social', 'partnership', 'event', 'paid'].includes(String(body.channel))
        ? String(body.channel)
        : 'organic',
      status: ['planned', 'active', 'paused', 'completed'].includes(String(body.status))
        ? String(body.status)
        : 'planned',
      budgetAmount: Number.isFinite(budgetAmount) && budgetAmount >= 0 ? budgetAmount : 0,
      budgetCurrency,
      startDate: String(body.startDate || nowIso.slice(0, 10)).slice(0, 10),
      notes: String(body.notes || '').trim().slice(0, 400),
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };

    const ok = await writeDoc(ctx.firestoreBase, session.firestoreToken, 'hq_campaigns', id, record);
    if (!ok) {
      res.status(502).json({ error: 'Failed to save campaign.' });
      return;
    }
    await appendAuditLog(ctx, session, 'hq_campaign_updated', `Saved campaign: ${name}`, id, name);
    res.status(201).json({ campaign: record });
  });

  // ── Currency & FX Administration ────────────────────────────────────────────
  app.get('/api/hq/currency-config', async (req: Request, res: Response) => {
    const authCheck = await verifyHqSession(ctx, req.headers.authorization);
    if (authCheck.ok === false) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const { session } = authCheck;
    if (!requirePerm(res, session, 'hq.currency.read')) return;

    const stored = await getDocById(
      ctx.firestoreBase,
      session.firestoreToken,
      'hq_fx_config',
      'platform_default',
      ctx.decodeFirestoreFields,
    );
    res.json({
      defaultDisplayCurrency: normalizeCurrencyCode(stored?.defaultDisplayCurrency) || 'TZS',
      enabledCurrencies: Array.isArray(stored?.enabledCurrencies) && stored.enabledCurrencies.length > 0
        ? stored.enabledCurrencies
        : [...CORE_CURRENCY_CODES],
      providerConfigured: Boolean((process.env.FX_RATE_PROVIDER_URL || '').trim()),
      providerHost: (process.env.FX_RATE_PROVIDER_URL || '').trim()
        ? (() => {
            try {
              return new URL(String(process.env.FX_RATE_PROVIDER_URL)).hostname;
            } catch {
              return 'custom';
            }
          })()
        : 'open.er-api.com',
      apiKeyConfigured: Boolean((process.env.FX_RATE_API_KEY || '').trim()),
      updatedAtIso: String(stored?.updatedAtIso || ''),
      updatedByEmail: String(stored?.updatedByEmail || ''),
    });
  });

  app.put('/api/hq/currency-config', async (req: Request, res: Response) => {
    const authCheck = await verifyHqSession(ctx, req.headers.authorization);
    if (authCheck.ok === false) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const { session } = authCheck;
    if (!requirePerm(res, session, 'hq.currency.manage')) return;

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const defaultDisplayCurrency = normalizeCurrencyCode(body.defaultDisplayCurrency) || 'TZS';
    const rawList = Array.isArray(body.enabledCurrencies) ? body.enabledCurrencies : [...CORE_CURRENCY_CODES];
    const enabledCurrencies = Array.from(
      new Set(rawList.map((c) => normalizeCurrencyCode(c)).filter((c): c is string => Boolean(c))),
    );
    const nowIso = new Date().toISOString();
    const record = {
      id: 'platform_default',
      defaultDisplayCurrency,
      enabledCurrencies: enabledCurrencies.length > 0 ? enabledCurrencies : [...CORE_CURRENCY_CODES],
      updatedAtIso: nowIso,
      updatedByUid: session.uid,
      updatedByEmail: session.email,
    };

    const ok = await writeDoc(
      ctx.firestoreBase,
      session.firestoreToken,
      'hq_fx_config',
      'platform_default',
      record,
    );
    if (!ok) {
      res.status(502).json({ error: 'Failed to update FX configuration.' });
      return;
    }
    await appendAuditLog(
      ctx,
      session,
      'fx_config_updated',
      `Updated platform default currency to ${defaultDisplayCurrency} (${record.enabledCurrencies.length} enabled)`,
      'platform_default',
      defaultDisplayCurrency,
    );
    res.json({ config: record });
  });

  // ── Audit Logs ──────────────────────────────────────────────────────────────
  app.get('/api/hq/audit-logs', async (req: Request, res: Response) => {
    const authCheck = await verifyHqSession(ctx, req.headers.authorization);
    if (authCheck.ok === false) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const { session } = authCheck;
    if (!requirePerm(res, session, 'hq.audit.read')) return;

    const listRes = await listCollectionDocs(
      ctx.firestoreBase,
      session.firestoreToken,
      'hq_audit_logs',
      200,
      ctx.decodeFirestoreFields,
    );
    const logs = listRes.docs.sort((a, b) =>
      String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')),
    );
    res.json({ logs });
  });
}
