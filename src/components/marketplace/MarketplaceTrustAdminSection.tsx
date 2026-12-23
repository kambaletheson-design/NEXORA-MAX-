import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  History,
  Loader2,
  RefreshCw,
  Scale,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  fetchAllProductReviewsAdmin,
  fetchAllTrustAppealsAdmin,
  fetchAllTrustReportsAdmin,
  fetchAllVerificationRequestsAdmin,
  fetchTrustAuditLogsAdmin,
  getVerificationDocumentDownloadUrl,
  moderateProductReviewAdmin,
  resolveTrustAppealAdmin,
  reviewSellerVerificationAdmin,
  updateTrustReportAdmin,
} from '../../services/marketplaceTrustService';
import type {
  ProductReview,
  SellerVerificationRequest,
  TrustAppeal,
  TrustAuditLog,
  TrustModerationAction,
  TrustReport,
  TrustReportStatus,
  VerificationStatus,
} from '../../types/domain';
import { StatusBadge } from '../ui/ModuleChrome';

type TrustSubTab = 'verifications' | 'reports' | 'appeals' | 'reviews' | 'audit';

export function MarketplaceTrustAdminSection() {
  const { user } = useAuth();
  const [subTab, setSubTab] = useState<TrustSubTab>('verifications');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [toastMsg, setToastMsg] = useState('');

  const [verifications, setVerifications] = useState<SellerVerificationRequest[]>([]);
  const [reports, setReports] = useState<TrustReport[]>([]);
  const [appeals, setAppeals] = useState<TrustAppeal[]>([]);
  const [reviews, setReviews] = useState<ProductReview[]>([]);
  const [auditLogs, setAuditLogs] = useState<TrustAuditLog[]>([]);

  const [notesById, setNotesById] = useState<Record<string, string>>({});
  const [expiryById, setExpiryById] = useState<Record<string, string>>({});
  const [actionByReportId, setActionByReportId] = useState<Record<string, TrustModerationAction>>({});

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((c) => (c === msg ? '' : c)), 3500);
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const [vers, reps, apps, revs, logs] = await Promise.all([
        fetchAllVerificationRequestsAdmin().catch(() => [] as SellerVerificationRequest[]),
        fetchAllTrustReportsAdmin().catch(() => [] as TrustReport[]),
        fetchAllTrustAppealsAdmin().catch(() => [] as TrustAppeal[]),
        fetchAllProductReviewsAdmin(100).catch(() => [] as ProductReview[]),
        fetchTrustAuditLogsAdmin(60).catch(() => [] as TrustAuditLog[]),
      ]);
      setVerifications(vers);
      setReports(reps);
      setAppeals(apps);
      setReviews(revs);
      setAuditLogs(logs);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not load trust moderation queues.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleOpenDoc = async (storagePath: string) => {
    setErrorMsg('');
    try {
      const url = await getVerificationDocumentDownloadUrl(storagePath);
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.click();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to access private verification file.');
    }
  };

  const handleDecision = async (
    req: SellerVerificationRequest,
    decision: Exclude<VerificationStatus, 'pending'>,
  ) => {
    if (!user?.uid) return;
    setBusyId(req.id);
    setErrorMsg('');
    try {
      const rawExpiry = expiryById[req.id];
      const expiresAtIso =
        rawExpiry && !Number.isNaN(Date.parse(rawExpiry))
          ? new Date(rawExpiry).toISOString()
          : decision === 'verified'
            ? new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString()
            : undefined;
      await reviewSellerVerificationAdmin({
        request: req,
        decision,
        reviewNotes: notesById[req.id] || '',
        expiresAtIso,
        adminUid: user.uid,
      });
      showToast(`Verification marked ${decision}.`);
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Verification decision failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleReportUpdate = async (rep: TrustReport, status: TrustReportStatus) => {
    if (!user?.uid) return;
    setBusyId(rep.id);
    setErrorMsg('');
    try {
      await updateTrustReportAdmin({
        report: rep,
        status,
        actionTaken: actionByReportId[rep.id] || 'none',
        moderatorNotes: notesById[rep.id] || '',
        adminUid: user.uid,
      });
      showToast(`Report updated to ${status}.`);
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update trust report.');
    } finally {
      setBusyId(null);
    }
  };

  const handleAppealDecision = async (app: TrustAppeal, status: TrustAppeal['status']) => {
    if (!user?.uid) return;
    setBusyId(app.id);
    setErrorMsg('');
    try {
      await resolveTrustAppealAdmin({
        appealId: app.id,
        status,
        moderatorNotes: notesById[app.id] || '',
        adminUid: user.uid,
      });
      showToast(`Appeal marked ${status}.`);
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to resolve appeal.');
    } finally {
      setBusyId(null);
    }
  };

  const handleReviewMod = async (rev: ProductReview, next: 'active' | 'hidden') => {
    if (!user?.uid) return;
    setBusyId(rev.id);
    setErrorMsg('');
    try {
      await moderateProductReviewAdmin({
        reviewId: rev.id,
        moderationStatus: next,
        moderationNotes: next === 'hidden' ? 'Hidden by human moderator' : 'Restored by moderator',
        adminUid: user.uid,
      });
      showToast(next === 'hidden' ? 'Review hidden.' : 'Review restored.');
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Review moderation failed.');
    } finally {
      setBusyId(null);
    }
  };

  const pendingVerifications = verifications.filter((v) => v.status === 'pending').length;
  const openReports = reports.filter((r) => r.status === 'open' || r.status === 'investigating').length;
  const openAppeals = appeals.filter((a) => a.status === 'submitted' || a.status === 'under_review').length;

  return (
    <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#079B87]" />
          <h3 className="text-sm font-bold text-[#101B35] dark:text-white">
            Trust, Verification &amp; Moderation Center
          </h3>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1"
        >
          <RefreshCw className="w-3 h-3" /> Refresh
        </button>
      </div>

      {/* Sub-navigation */}
      <div className="px-4 pt-3 pb-2 border-b border-slate-100 dark:border-slate-800 flex flex-wrap gap-1.5">
        {(
          [
            { id: 'verifications', label: `Verification (${pendingVerifications} pending)`, icon: ShieldCheck },
            { id: 'reports', label: `Trust Reports (${openReports} open)`, icon: ShieldAlert },
            { id: 'appeals', label: `Appeals (${openAppeals})`, icon: Scale },
            { id: 'reviews', label: `Reviews (${reviews.length})`, icon: Eye },
            { id: 'audit', label: `Audit Logs (${auditLogs.length})`, icon: History },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = subTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSubTab(item.id)}
              className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors ${
                active
                  ? 'border-[#079B87] bg-[#079B87]/10 text-[#079B87]'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      <div className="p-4 space-y-3">
        {errorMsg && (
          <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
            {errorMsg}
          </div>
        )}
        {toastMsg && (
          <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{toastMsg}</span>
          </div>
        )}

        {loading ? (
          <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading trust queues...
          </div>
        ) : subTab === 'verifications' ? (
          verifications.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500">
              No seller verification requests yet.
            </div>
          ) : (
            <div className="space-y-3">
              {verifications.map((req) => (
                <div
                  key={req.id}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-[#101B35] dark:text-white">
                          {req.businessName} ({req.legalName})
                        </span>
                        <StatusBadge
                          tone={
                            req.status === 'verified'
                              ? 'success'
                              : req.status === 'pending'
                                ? 'warning'
                                : 'danger'
                          }
                        >
                          {req.status}
                        </StatusBadge>
                        <span className="text-[11px] text-slate-500 capitalize">{req.entityType}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono-tabular">
                        {req.country}{req.city ? `, ${req.city}` : ''} · {req.phone}
                        {req.registrationNumber ? ` · Reg: ${req.registrationNumber}` : ''}
                        {req.taxId ? ` · TIN: ${req.taxId}` : ''}
                      </div>
                    </div>
                  </div>

                  {/* Confidential Supporting Documents */}
                  <div className="flex flex-wrap gap-2">
                    {req.documents.map((d, idx) => (
                      <button
                        key={`${d.storagePath}-${idx}`}
                        type="button"
                        onClick={() => void handleOpenDoc(d.storagePath)}
                        className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[11px] font-medium inline-flex items-center gap-1.5 hover:border-[#079B87]"
                      >
                        <FileText className="w-3.5 h-3.5 text-[#079B87]" />
                        <span>{d.type.replace(/_/g, ' ')}: {d.fileName}</span>
                        <ExternalLink className="w-3 h-3 text-slate-400" />
                      </button>
                    ))}
                  </div>

                  {/* Human Review Controls */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                    <input
                      type="text"
                      value={notesById[req.id] ?? req.reviewNotes ?? ''}
                      onChange={(e) => setNotesById((p) => ({ ...p, [req.id]: e.target.value }))}
                      placeholder="Reviewer notes (required for rejection)"
                      className="sm:col-span-2 min-h-[36px] px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    <input
                      type="date"
                      value={expiryById[req.id] ?? (req.expiresAtIso ? req.expiresAtIso.slice(0, 10) : '')}
                      onChange={(e) => setExpiryById((p) => ({ ...p, [req.id]: e.target.value }))}
                      aria-label="Badge expiry date"
                      className="min-h-[36px] px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busyId === req.id}
                      onClick={() => void handleDecision(req, 'verified')}
                      className="min-h-[36px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
                    >
                      Approve &amp; Issue Badge
                    </button>
                    <button
                      type="button"
                      disabled={busyId === req.id}
                      onClick={() => void handleDecision(req, 'rejected')}
                      className="min-h-[36px] px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-50"
                    >
                      Reject
                    </button>
                    <button
                      type="button"
                      disabled={busyId === req.id}
                      onClick={() => void handleDecision(req, 'expired')}
                      className="min-h-[36px] px-3 rounded-lg border border-slate-300 dark:border-slate-600 text-xs font-semibold disabled:opacity-50"
                    >
                      Mark Expired
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )
        ) : subTab === 'reports' ? (
          reports.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500">
              No confidential trust reports submitted.
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-[11px] text-slate-500">
                Policy: Unverified reports never automatically ban or accuse accounts. Human investigation is required.
              </p>
              {reports.map((rep) => (
                <div
                  key={rep.id}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
                      <span className="uppercase text-[10px] px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800">
                        {rep.targetType}
                      </span>
                      <span>{rep.category.replace(/_/g, ' ')}</span>
                      <StatusBadge
                        tone={
                          rep.status === 'resolved'
                            ? 'success'
                            : rep.status === 'dismissed'
                              ? 'neutral'
                              : 'warning'
                        }
                      >
                        {rep.status}
                      </StatusBadge>
                    </div>
                    <span className="text-[11px] text-slate-400">
                      Target: {rep.targetPreview}
                    </span>
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                    {rep.description}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <select
                      value={actionByReportId[rep.id] ?? rep.actionTaken ?? 'none'}
                      onChange={(e) =>
                        setActionByReportId((p) => ({
                          ...p,
                          [rep.id]: e.target.value as TrustModerationAction,
                        }))
                      }
                      className="min-h-[36px] px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="none">No enforcement action</option>
                      <option value="warning">Warning recorded</option>
                      <option value="listing_hidden">Hide product listing</option>
                      <option value="review_hidden">Hide review</option>
                      <option value="verification_revoked">Revoke seller badge</option>
                    </select>
                    <input
                      type="text"
                      value={notesById[rep.id] ?? rep.moderatorNotes ?? ''}
                      onChange={(e) => setNotesById((p) => ({ ...p, [rep.id]: e.target.value }))}
                      placeholder="Investigation notes"
                      className="sm:col-span-2 min-h-[36px] px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busyId === rep.id}
                      onClick={() => void handleReportUpdate(rep, 'investigating')}
                      className="min-h-[34px] px-3 rounded-lg border border-slate-300 dark:border-slate-600 text-xs font-semibold"
                    >
                      Investigating
                    </button>
                    <button
                      type="button"
                      disabled={busyId === rep.id}
                      onClick={() => void handleReportUpdate(rep, 'resolved')}
                      className="min-h-[34px] px-3 rounded-lg bg-[#079B87] text-white text-xs font-semibold"
                    >
                      Resolve
                    </button>
                    <button
                      type="button"
                      disabled={busyId === rep.id}
                      onClick={() => void handleReportUpdate(rep, 'dismissed')}
                      className="min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )
        ) : subTab === 'appeals' ? (
          appeals.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500">No appeals submitted.</div>
          ) : (
            <div className="space-y-3">
              {appeals.map((app) => (
                <div
                  key={app.id}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold">{app.appellantName}</span>
                    <StatusBadge tone={app.status === 'overturned' ? 'success' : app.status === 'upheld' ? 'danger' : 'warning'}>
                      {app.status}
                    </StatusBadge>
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300">{app.reason}</p>
                  <input
                    type="text"
                    value={notesById[app.id] ?? app.moderatorNotes ?? ''}
                    onChange={(e) => setNotesById((p) => ({ ...p, [app.id]: e.target.value }))}
                    placeholder="Appeal review notes"
                    className="w-full min-h-[36px] px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busyId === app.id}
                      onClick={() => void handleAppealDecision(app, 'under_review')}
                      className="min-h-[34px] px-3 rounded-lg border border-slate-300 dark:border-slate-600 text-xs font-semibold"
                    >
                      Under review
                    </button>
                    <button
                      type="button"
                      disabled={busyId === app.id}
                      onClick={() => void handleAppealDecision(app, 'overturned')}
                      className="min-h-[34px] px-3 rounded-lg bg-emerald-600 text-white text-xs font-semibold"
                    >
                      Overturn
                    </button>
                    <button
                      type="button"
                      disabled={busyId === app.id}
                      onClick={() => void handleAppealDecision(app, 'upheld')}
                      className="min-h-[34px] px-3 rounded-lg bg-rose-600 text-white text-xs font-semibold"
                    >
                      Uphold
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )
        ) : subTab === 'reviews' ? (
          reviews.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500">No product reviews yet.</div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {reviews.map((rev) => (
                <div key={rev.id} className="py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 font-semibold">
                      <span>{rev.reviewerName}</span>
                      <span className="text-amber-500">{rev.rating}★</span>
                      {rev.verifiedPurchase && <StatusBadge tone="success">verified</StatusBadge>}
                      {rev.moderationStatus === 'hidden' && <StatusBadge tone="danger">hidden</StatusBadge>}
                    </div>
                    <div className="text-slate-600 dark:text-slate-300 truncate max-w-xl">
                      {rev.comment || '—'}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busyId === rev.id}
                    onClick={() =>
                      void handleReviewMod(rev, rev.moderationStatus === 'hidden' ? 'active' : 'hidden')
                    }
                    className="min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1"
                  >
                    {rev.moderationStatus === 'hidden' ? (
                      <>
                        <Eye className="w-3.5 h-3.5" /> Restore
                      </>
                    ) : (
                      <>
                        <EyeOff className="w-3.5 h-3.5" /> Hide
                      </>
                    )}
                  </button>
                </div>
              ))}
            </div>
          )
        ) : auditLogs.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-500">No audit log entries yet.</div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-80 overflow-y-auto">
            {auditLogs.map((log) => (
              <div key={log.id} className="py-2.5 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                <div className="min-w-0">
                  <span className="font-mono font-semibold text-[#079B87]">{log.action}</span>{' '}
                  <span className="text-slate-500">({log.entityType})</span> —{' '}
                  <span className="text-slate-700 dark:text-slate-300">{log.details}</span>
                </div>
                <span className="text-[10px] font-mono text-slate-400 shrink-0">
                  actor: {log.actorUid.slice(0, 8)}…
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
