import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileBarChart2,
  FileSearch,
  Lock,
  MapPin,
  Package,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Truck,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { NexoraAiInsightStrip } from '../components/ai/NexoraAiInsightStrip';
import {
  DEFAULT_ROLE_PERMISSIONS,
  type SecurityPermission,
} from '../../shared/securityEngine';
import {
  recordControlledStockMovement,
  recordDeliveryTrackingEvent,
  recordTrackedFinancialTransaction,
  removeEmployeeAccessControl,
  runBusinessSecurityScan,
  saveEmployeeAccessControl,
  subscribeDeliveryTrackingLogs,
  subscribeEmployeeAccessControls,
  subscribeFinancialTransactions,
  subscribeSecurityAlerts,
  subscribeStockMovements,
  updateSecurityAlertStatus,
} from '../services/securityService';
import type {
  DeliveryTrackingEventType,
  DeliveryTrackingLog,
  EmployeeAccessRecord,
  FinancialTransactionRecord,
  FinancialTxType,
  SecurityAlertRecord,
  SecurityAlertStatus,
  SecurityPermissionMap,
  SecurityRole,
  StockMovementRecord,
  StockMovementType,
} from '../types/domain';

type SecurityTab =
  | 'alerts'
  | 'inventory'
  | 'finance'
  | 'access'
  | 'delivery'
  | 'reports'
  | 'audit';

const PERMISSION_LABELS: Record<SecurityPermission, string> = {
  adjust_stock: 'Adjust Stock',
  void_sale: 'Void / Cancel Sales',
  issue_refund: 'Issue Refunds',
  edit_price: 'Override Catalog Price',
  resolve_alert: 'Investigate & Resolve Alerts',
  manage_access: 'Manage Employee Access',
  view_audit_logs: 'View Audit Trail',
  track_delivery: 'Log Delivery Checkpoints',
};

const ROLES: SecurityRole[] = [
  'owner',
  'manager',
  'cashier',
  'inventory_clerk',
  'driver',
  'auditor',
];

export function SecurityDashboardPage() {
  const { t } = useTranslation();
  const {
    user,
    profile,
    activeBusiness,
    products,
    sales,
    shipments,
    vehicles,
    auditLogs,
    fmtMoney,
    fmtDateTime,
    todayBizDate,
  } = useAuth();

  const [activeTab, setActiveTab] = useState<SecurityTab>('alerts');
  const [stockMovements, setStockMovements] = useState<StockMovementRecord[]>([]);
  const [transactions, setTransactions] = useState<FinancialTransactionRecord[]>([]);
  const [alerts, setAlerts] = useState<SecurityAlertRecord[]>([]);
  const [accessControls, setAccessControls] = useState<EmployeeAccessRecord[]>([]);
  const [trackingLogs, setTrackingLogs] = useState<DeliveryTrackingLog[]>([]);

  const [scanning, setScanning] = useState(false);
  const [guardMode, setGuardMode] = useState<'production' | 'training'>('production');
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Alert resolution modal state
  const [resolvingAlert, setResolvingAlert] = useState<SecurityAlertRecord | null>(null);
  const [resolutionStatus, setResolutionStatus] = useState<SecurityAlertStatus>('resolved');
  const [resolutionNotes, setResolutionNotes] = useState('');
  const [savingResolution, setSavingResolution] = useState(false);

  // Inventory movement form state
  const [mvProductId, setMvProductId] = useState('');
  const [mvType, setMvType] = useState<StockMovementType>('adjustment');
  const [mvDelta, setMvDelta] = useState('');
  const [mvReason, setMvReason] = useState('');
  const [savingMovement, setSavingMovement] = useState(false);

  // Financial transaction form state
  const [txType, setTxType] = useState<FinancialTxType>('payment');
  const [txAmount, setTxAmount] = useState('');
  const [txCounterparty, setTxCounterparty] = useState('');
  const [txStatus, setTxStatus] = useState<'completed' | 'failed' | 'cancelled' | 'pending_approval'>('completed');
  const [txNotes, setTxNotes] = useState('');
  const [savingTx, setSavingTx] = useState(false);

  // Employee access control form state
  const [empName, setEmpName] = useState('');
  const [empEmail, setEmpEmail] = useState('');
  const [empRole, setEmpRole] = useState<SecurityRole>('cashier');
  const [empPerms, setEmpPerms] = useState<SecurityPermissionMap>({ ...DEFAULT_ROLE_PERMISSIONS.cashier });
  const [empRequireApproval, setEmpRequireApproval] = useState(true);
  const [savingEmp, setSavingEmp] = useState(false);

  // Delivery tracking form state (explicit informed consent required for GPS)
  const [trkShipmentId, setTrkShipmentId] = useState('');
  const [trkDriverName, setTrkDriverName] = useState('');
  const [trkEventType, setTrkEventType] = useState<DeliveryTrackingEventType>('departure');
  const [trkLocationNote, setTrkLocationNote] = useState('');
  const [gpsConsent, setGpsConsent] = useState(false);
  const [gpsCoords, setGpsCoords] = useState<{ lat: number; lng: number; accuracy: number } | null>(null);
  const [gpsStatusText, setGpsStatusText] = useState('');
  const [capturingGps, setCapturingGps] = useState(false);
  const [savingTrack, setSavingTrack] = useState(false);

  // Audit & Security Reports search filters
  const [auditQuery, setAuditQuery] = useState('');
  const [reportQuery, setReportQuery] = useState('');
  const [reportTypeFilter, setReportTypeFilter] = useState<'all' | 'alert' | 'stock' | 'finance' | 'delivery'>('all');

  useEffect(() => {
    if (!user || !activeBusiness) return;
    const unsubs = [
      subscribeStockMovements(activeBusiness.ownerId, activeBusiness.id, setStockMovements),
      subscribeFinancialTransactions(activeBusiness.ownerId, activeBusiness.id, setTransactions),
      subscribeSecurityAlerts(activeBusiness.ownerId, activeBusiness.id, setAlerts),
      subscribeEmployeeAccessControls(activeBusiness.ownerId, activeBusiness.id, setAccessControls),
      subscribeDeliveryTrackingLogs(activeBusiness.ownerId, activeBusiness.id, setTrackingLogs),
    ];
    return () => {
      unsubs.forEach((u) => u());
    };
  }, [user, activeBusiness]);

  const openAlertsCount = useMemo(
    () => alerts.filter((a) => a.status === 'open' || a.status === 'investigating').length,
    [alerts],
  );
  const stockAlertsCount = useMemo(
    () => alerts.filter((a) => a.category === 'stock_discrepancy' && a.status !== 'resolved').length,
    [alerts],
  );
  const financeAlertsCount = useMemo(
    () =>
      alerts.filter(
        (a) =>
          (a.category === 'duplicate_transaction' ||
            a.category === 'unusual_cancellation' ||
            a.category === 'price_change' ||
            a.category === 'failed_transactions') &&
          a.status !== 'resolved',
      ).length,
    [alerts],
  );

  const unauthorizedAlertsCount = useMemo(
    () =>
      alerts.filter(
        (a) => a.category === 'unauthorized_attempt' && a.status !== 'resolved',
      ).length,
    [alerts],
  );
  const activeDeliveriesCount = useMemo(
    () =>
      trackingLogs.filter(
        (l) => l.eventType === 'departure' || l.eventType === 'checkpoint',
      ).length,
    [trackingLogs],
  );

  const historicalReportRows = useMemo(() => {
    const rows: Array<{
      id: string;
      type: 'alert' | 'stock' | 'finance' | 'delivery';
      timestamp: unknown;
      sortKey: string;
      reference: string;
      summary: string;
      actor: string;
      status: string;
    }> = [];

    for (const a of alerts) {
      rows.push({
        id: `alert-${a.id}`,
        type: 'alert',
        timestamp: a.createdAt,
        sortKey: fmtDateTime(a.createdAt),
        reference: a.category,
        summary: `${a.title} — ${a.explanation}`,
        actor: a.actorUid || 'system',
        status: `${a.severity.toUpperCase()} · ${a.status}`,
      });
    }
    for (const m of stockMovements) {
      rows.push({
        id: `stock-${m.id}`,
        type: 'stock',
        timestamp: m.createdAt,
        sortKey: fmtDateTime(m.createdAt),
        reference: m.productName,
        summary: `${m.movementType} (${m.quantityChange > 0 ? `+${m.quantityChange}` : m.quantityChange} units, ${m.previousQuantity} -> ${m.newQuantity}): ${m.reason}`,
        actor: m.actorName,
        status: m.approvedBy ? 'approved' : 'recorded',
      });
    }
    for (const tx of transactions) {
      rows.push({
        id: `fin-${tx.id}`,
        type: 'finance',
        timestamp: tx.createdAt,
        sortKey: fmtDateTime(tx.createdAt),
        reference: tx.transactionCode,
        summary: `${tx.txType} · ${tx.counterparty || 'General'} · ${fmtMoney(tx.amount)}${tx.notes ? ` — ${tx.notes}` : ''}`,
        actor: tx.actorName,
        status: tx.status,
      });
    }
    for (const trk of trackingLogs) {
      rows.push({
        id: `del-${trk.id}`,
        type: 'delivery',
        timestamp: trk.createdAt,
        sortKey: fmtDateTime(trk.createdAt),
        reference: trk.trackingCode,
        summary: `${trk.eventType} · ${trk.vehiclePlate || 'Vehicle'} · ${trk.locationNote || 'Checkpoint'}${trk.consentGranted && typeof trk.latitude === 'number' ? ` (GPS ${trk.latitude.toFixed(4)}, ${trk.longitude?.toFixed(4)})` : ''}`,
        actor: trk.driverName,
        status: trk.consentGranted ? 'gps_consented' : 'manual_log',
      });
    }

    rows.sort((a, b) => b.sortKey.localeCompare(a.sortKey));

    const q = reportQuery.trim().toLowerCase();
    return rows.filter((r) => {
      if (reportTypeFilter !== 'all' && r.type !== reportTypeFilter) return false;
      if (!q) return true;
      return (
        r.reference.toLowerCase().includes(q) ||
        r.summary.toLowerCase().includes(q) ||
        r.actor.toLowerCase().includes(q) ||
        r.status.toLowerCase().includes(q)
      );
    });
  }, [alerts, stockMovements, transactions, trackingLogs, reportQuery, reportTypeFilter, fmtMoney, fmtDateTime]);

  const filteredAuditLogs = useMemo(() => {
    const q = auditQuery.trim().toLowerCase();
    if (!q) return auditLogs;
    return auditLogs.filter(
      (log) =>
        log.action.toLowerCase().includes(q) ||
        log.entityType.toLowerCase().includes(q) ||
        log.details.toLowerCase().includes(q) ||
        log.actorUid.toLowerCase().includes(q),
    );
  }, [auditLogs, auditQuery]);

  if (!user || !activeBusiness) return null;

  const actorName = profile?.displayName || user.displayName || user.email || 'Business Owner';

  const handleRunSecurityScan = async () => {
    setScanning(true);
    setBanner(null);
    try {
      const idToken = await user.getIdToken();
      const res = await runBusinessSecurityScan({
        businessId: activeBusiness.id,
        ownerId: activeBusiness.ownerId,
        actorUid: user.uid,
        idToken,
        products,
        sales,
        stockMovements,
        financialTransactions: transactions,
        existingAlerts: alerts,
      });
      setBanner({
        type: 'ok',
        text:
          res.newlyCreatedCount > 0
            ? `Security scan completed: ${res.newlyCreatedCount} new alert(s) flagged for review (${res.detectedCount} total).`
            : `Security scan completed: ${res.detectedCount} active pattern(s) checked, no new unresolved alerts.`,
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to run security scan.',
      });
    } finally {
      setScanning(false);
    }
  };

  const handleSaveStockMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    const prod = products.find((p) => p.id === mvProductId);
    if (!prod) {
      setBanner({ type: 'err', text: 'Select a product before recording a stock movement.' });
      return;
    }
    const deltaNum = Number(mvDelta);
    if (!Number.isFinite(deltaNum) || deltaNum === 0) {
      setBanner({ type: 'err', text: 'Enter a non-zero quantity change (use negative for removals).' });
      return;
    }
    if (mvReason.trim().length < 3) {
      setBanner({ type: 'err', text: 'A clear reason (at least 3 characters) is required for stock adjustments.' });
      return;
    }

    setSavingMovement(true);
    try {
      await recordControlledStockMovement({
        businessId: activeBusiness.id,
        ownerId: activeBusiness.ownerId,
        actorUid: user.uid,
        actorName,
        product: prod,
        movementType: mvType,
        quantityChange: deltaNum,
        reason: mvReason.trim(),
      });
      setMvDelta('');
      setMvReason('');
      setBanner({
        type: 'ok',
        text: `Permanent stock movement logged for ${prod.name}. Audit trail updated.`,
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to record stock movement.',
      });
    } finally {
      setSavingMovement(false);
    }
  };

  const handleSaveTransaction = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    const amountNum = Number(txAmount);
    if (!Number.isFinite(amountNum) || amountNum < 0) {
      setBanner({ type: 'err', text: 'Enter a valid transaction amount.' });
      return;
    }
    if (!txCounterparty.trim()) {
      setBanner({ type: 'err', text: 'Enter a customer, supplier, or payee name.' });
      return;
    }

    setSavingTx(true);
    try {
      const res = await recordTrackedFinancialTransaction({
        businessId: activeBusiness.id,
        ownerId: activeBusiness.ownerId,
        actorUid: user.uid,
        actorName,
        txType,
        amount: amountNum,
        currency: activeBusiness.currency,
        counterparty: txCounterparty.trim(),
        status: txStatus,
        txDate: todayBizDate,
        notes: txNotes.trim() || undefined,
      });
      setTxAmount('');
      setTxCounterparty('');
      setTxNotes('');
      setBanner({
        type: 'ok',
        text: `Transaction ${res.transactionCode} recorded permanently in the financial ledger.`,
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to record transaction.',
      });
    } finally {
      setSavingTx(false);
    }
  };

  const handleSaveEmployeeAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    if (!empName.trim() || !empEmail.trim()) {
      setBanner({ type: 'err', text: 'Employee name and email address are required.' });
      return;
    }
    setSavingEmp(true);
    try {
      await saveEmployeeAccessControl({
        businessId: activeBusiness.id,
        ownerId: activeBusiness.ownerId,
        actorUid: user.uid,
        employeeName: empName.trim(),
        employeeEmail: empEmail.trim(),
        role: empRole,
        permissions: empPerms,
        requireApprovalForHighRisk: empRequireApproval,
        status: 'active',
      });
      setEmpName('');
      setEmpEmail('');
      setBanner({
        type: 'ok',
        text: 'Employee role and permission profile saved to Firestore.',
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save employee access profile.',
      });
    } finally {
      setSavingEmp(false);
    }
  };

  const handleCaptureGps = () => {
    if (!gpsConsent) {
      setGpsStatusText('Please confirm informed consent before requesting device GPS.');
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsStatusText('Device Geolocation API is not supported in this browser.');
      return;
    }
    setCapturingGps(true);
    setGpsStatusText('Requesting device location permission...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsCoords({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        });
        setGpsStatusText(
          `GPS captured: ${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)} (±${Math.round(pos.coords.accuracy)}m)`,
        );
        setCapturingGps(false);
      },
      (geoErr) => {
        setGpsCoords(null);
        setGpsStatusText(
          geoErr.code === 1
            ? 'Location permission denied by device/browser. You can still log a manual checkpoint without GPS.'
            : 'Unable to read GPS signal right now. You can log a manual checkpoint note.',
        );
        setCapturingGps(false);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
    );
  };

  const handleSaveTrackingEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    const selectedShipment = shipments.find((s) => s.id === trkShipmentId);
    const shipmentId = selectedShipment?.id || `manual_${Date.now()}`;
    const trackingCode = selectedShipment?.trackingCode || `DEL-${Date.now().toString().slice(-6)}`;
    const matchedVehicle = selectedShipment?.vehicleReg
      ? vehicles.find((v) => v.registration === selectedShipment.vehicleReg)
      : undefined;

    if (!trkDriverName.trim() || !trkLocationNote.trim()) {
      setBanner({ type: 'err', text: 'Driver name and checkpoint location note are required.' });
      return;
    }

    setSavingTrack(true);
    try {
      await recordDeliveryTrackingEvent({
        businessId: activeBusiness.id,
        ownerId: activeBusiness.ownerId,
        actorUid: user.uid,
        actorName,
        shipmentId,
        trackingCode,
        vehicleId: matchedVehicle?.id,
        vehiclePlate: matchedVehicle?.registration || selectedShipment?.vehicleReg,
        driverName: trkDriverName.trim(),
        eventType: trkEventType,
        consentGranted: gpsConsent,
        latitude: gpsConsent && gpsCoords ? gpsCoords.lat : undefined,
        longitude: gpsConsent && gpsCoords ? gpsCoords.lng : undefined,
        accuracyMeters: gpsConsent && gpsCoords ? gpsCoords.accuracy : undefined,
        locationNote: trkLocationNote.trim(),
      });
      setTrkLocationNote('');
      setGpsCoords(null);
      setGpsStatusText('');
      setBanner({
        type: 'ok',
        text: `Delivery checkpoint logged for ${trackingCode}.`,
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to record delivery tracking event.',
      });
    } finally {
      setSavingTrack(false);
    }
  };

  const handleResolveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resolvingAlert) return;
    setSavingResolution(true);
    try {
      await updateSecurityAlertStatus({
        alert: resolvingAlert,
        actorUid: user.uid,
        status: resolutionStatus,
        resolutionNotes: resolutionNotes.trim() || `Marked as ${resolutionStatus} after review.`,
      });
      setResolvingAlert(null);
      setResolutionNotes('');
      setBanner({ type: 'ok', text: 'Alert investigation status updated and logged to Audit Trail.' });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to update alert status.',
      });
    } finally {
      setSavingResolution(false);
    }
  };

  const handleExportSecurityCsv = () => {
    const escapeCsv = (val: string) => `"${String(val || '').replace(/"/g, '""')}"`;
    const headers = ['Timestamp', 'Record Type', 'Reference', 'Summary', 'Actor', 'Status'];
    const lines = [
      headers.join(','),
      ...historicalReportRows.map((row) =>
        [
          escapeCsv(row.sortKey),
          escapeCsv(row.type),
          escapeCsv(row.reference),
          escapeCsv(row.summary),
          escapeCsv(row.actor),
          escapeCsv(row.status),
        ].join(','),
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nexora-guard-report-${todayBizDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const tabs: Array<{ id: SecurityTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'alerts', label: t('guard.tabs.alerts'), icon: ShieldAlert },
    { id: 'inventory', label: t('guard.tabs.inventory'), icon: Package },
    { id: 'finance', label: t('guard.tabs.finance'), icon: Wallet },
    { id: 'access', label: t('guard.tabs.access'), icon: Users },
    { id: 'delivery', label: t('guard.tabs.delivery'), icon: Truck },
    { id: 'reports', label: t('guard.tabs.reports'), icon: FileBarChart2 },
    { id: 'audit', label: t('guard.tabs.audit'), icon: FileSearch },
  ];

  return (
    <div className="space-y-6">
      <NexoraAiInsightStrip
        context="guard"
        securityAlerts={alerts}
        stockMovements={stockMovements}
      />
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {t('guard.fullTitle')}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            {activeBusiness.name} · {t('guard.subtitle')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center p-0.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900">
            <button
              type="button"
              onClick={() => setGuardMode('production')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                guardMode === 'production'
                  ? 'bg-white dark:bg-slate-800 text-emerald-700 dark:text-emerald-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {t('guard.mode.production')}
            </button>
            <button
              type="button"
              onClick={() => setGuardMode('training')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                guardMode === 'training'
                  ? 'bg-white dark:bg-slate-800 text-amber-700 dark:text-amber-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {t('guard.mode.training')}
            </button>
          </div>

          <button
            type="button"
            disabled={scanning || guardMode === 'training'}
            onClick={() => void handleRunSecurityScan()}
            className="inline-flex items-center justify-center gap-2 px-4 min-h-[42px] rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold hover:opacity-90 disabled:opacity-60 transition-opacity whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${scanning ? 'animate-spin' : ''}`} />
            <span>{scanning ? t('guard.scanning') : t('guard.runScan')}</span>
          </button>
        </div>
      </div>

      {/* Mode Clarity Banner */}
      <div
        className={`px-4 py-2.5 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2 ${
          guardMode === 'production'
            ? 'bg-emerald-50/70 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-300'
            : 'bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200'
        }`}
      >
        <span className="font-medium">
          {guardMode === 'production' ? t('guard.mode.productionDesc') : t('guard.mode.trainingDesc')}
        </span>
        <span className="font-mono text-[11px] uppercase tracking-wider font-semibold">
          {guardMode === 'production' ? 'LIVE · FIREBASE' : 'SANDBOX · NO WRITE'}
        </span>
      </div>

      {banner && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs font-medium flex items-center justify-between gap-3 ${
            banner.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-xs underline shrink-0"
          >
            {t('guard.modal.dismiss')}
          </button>
        </div>
      )}

      {/* 5-Card Security Overview KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">{t('guard.kpis.totalAlerts')}</div>
          <div className="text-2xl font-mono-tabular font-bold text-slate-900 dark:text-slate-100 mt-1">
            {openAlertsCount}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {alerts.length} {t('guard.kpiSub.totalRecorded')}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">{t('guard.kpis.stockDiscrepancies')}</div>
          <div className="text-2xl font-mono-tabular font-bold text-slate-900 dark:text-slate-100 mt-1">
            {stockAlertsCount}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {stockMovements.length} {t('guard.kpiSub.permanentMovements')}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">{t('guard.kpis.suspiciousTx')}</div>
          <div className="text-2xl font-mono-tabular font-bold text-slate-900 dark:text-slate-100 mt-1">
            {financeAlertsCount}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {transactions.length} {t('guard.kpiSub.trackedTransactions')}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">{t('guard.kpis.unauthorizedAttempts')}</div>
          <div className="text-2xl font-mono-tabular font-bold text-slate-900 dark:text-slate-100 mt-1">
            {unauthorizedAlertsCount}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {accessControls.length} {t('guard.kpiSub.staffProfiles')}
          </div>
        </div>
        <div className="col-span-2 lg:col-span-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">{t('guard.kpis.deliveryStatus')}</div>
          <div className="text-2xl font-mono-tabular font-bold text-slate-900 dark:text-slate-100 mt-1">
            {activeDeliveriesCount} / {trackingLogs.length}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {t('guard.kpiSub.activeCheckpoints')}
          </div>
        </div>
      </div>

      {/* Tab Navigation */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-slate-900 dark:bg-teal-600 text-white border-transparent'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: SECURITY ALERTS */}
      {activeTab === 'alerts' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-display font-semibold text-slate-900 dark:text-slate-100">
                Anti-Fraud Alert Queue
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Alerts highlight objective anomalies for authorized human review and never automatically label any person as fraudulent.
              </p>
            </div>
          </div>

          {alerts.length === 0 ? (
            <div className="px-5 py-10 text-center space-y-2">
              <ShieldCheck className="w-8 h-8 text-emerald-600 dark:text-emerald-400 mx-auto" />
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                No security alerts flagged
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Run an Anti-Fraud Scan anytime to inspect stock adjustments, price variances, duplicate transactions, cancellations, and failed attempts.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {alerts.map((alert) => (
                <div key={alert.id} className="p-5 flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span
                        className={`font-semibold uppercase ${
                          alert.severity === 'critical' || alert.severity === 'high'
                            ? 'text-rose-600 dark:text-rose-400'
                            : alert.severity === 'warning'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {alert.severity}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{alert.category.replace(/_/g, ' ')}</span>
                      <span aria-hidden="true">·</span>
                      <span>Status: {alert.status}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">{fmtDateTime(alert.createdAt)}</span>
                    </div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {alert.title}
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed max-w-3xl">
                      {alert.explanation}
                    </p>
                    <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                      Evidence: {alert.evidence}
                    </p>
                    {alert.resolutionNotes && (
                      <p className="text-xs text-emerald-700 dark:text-emerald-400">
                        Resolution note: {alert.resolutionNotes}
                      </p>
                    )}
                  </div>

                  <div className="shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setResolvingAlert(alert);
                        setResolutionStatus(alert.status === 'open' ? 'investigating' : 'resolved');
                        setResolutionNotes(alert.resolutionNotes || '');
                      }}
                      className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      Investigate / Resolve
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: INVENTORY SECURITY */}
      {activeTab === 'inventory' && (
        <div className="space-y-6">
          <form
            onSubmit={(e) => void handleSaveStockMovement(e)}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
          >
            <div>
              <h2 className="text-sm font-display font-semibold text-slate-900 dark:text-slate-100">
                Record Controlled Stock Movement
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Every stock addition, transfer, removal, or adjustment requires a mandatory reason and is stored permanently.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <select
                value={mvProductId}
                onChange={(e) => setMvProductId(e.target.value)}
                required
                className="px-3 min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              >
                <option value="">Select Product...</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.sku}) · Qty: {p.quantity}
                  </option>
                ))}
              </select>

              <select
                value={mvType}
                onChange={(e) => setMvType(e.target.value as StockMovementType)}
                className="px-3 min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              >
                <option value="adjustment">Adjustment</option>
                <option value="add">Stock Addition</option>
                <option value="transfer">Transfer</option>
                <option value="remove">Removal / Damage</option>
                <option value="edit">Manual Correction</option>
              </select>

              <input
                type="number"
                step="any"
                value={mvDelta}
                onChange={(e) => setMvDelta(e.target.value)}
                placeholder="Qty Change (e.g. -5 or +20)"
                required
                className="px-3 min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono-tabular"
              />

              <input
                type="text"
                value={mvReason}
                onChange={(e) => setMvReason(e.target.value)}
                placeholder="Mandatory reason (min 3 chars)"
                required
                minLength={3}
                maxLength={300}
                className="px-3 min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingMovement}
                className="px-4 min-h-[40px] rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold hover:opacity-90 disabled:opacity-60"
              >
                {savingMovement ? 'Saving...' : 'Log Permanent Movement'}
              </button>
            </div>
          </form>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 text-sm font-display font-semibold">
              Permanent Stock Movement History ({stockMovements.length})
            </div>
            {stockMovements.length === 0 ? (
              <div className="px-5 py-8 text-center text-xs text-slate-500">
                No controlled stock movements logged yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Product</th>
                      <th className="px-4 py-2.5 font-medium">Type</th>
                      <th className="px-4 py-2.5 font-medium text-right">Change</th>
                      <th className="px-4 py-2.5 font-medium">Reason</th>
                      <th className="px-4 py-2.5 font-medium">Recorded By</th>
                      <th className="px-4 py-2.5 font-medium">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {stockMovements.map((mv) => (
                      <tr key={mv.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-3 font-medium text-slate-900 dark:text-slate-100">
                          {mv.productName} <span className="text-slate-400 font-mono">({mv.sku})</span>
                        </td>
                        <td className="px-4 py-3 capitalize text-slate-600 dark:text-slate-300">
                          {mv.movementType}
                        </td>
                        <td
                          className={`px-4 py-3 text-right font-mono-tabular font-semibold ${
                            mv.quantityChange < 0
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {mv.previousQuantity} → {mv.newQuantity} ({mv.quantityChange >= 0 ? '+' : ''}
                          {mv.quantityChange})
                        </td>
                        <td className="px-4 py-3 text-slate-600 dark:text-slate-300 max-w-xs truncate">
                          {mv.reason}
                        </td>
                        <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{mv.actorName}</td>
                        <td className="px-4 py-3 font-mono-tabular text-slate-500">
                          {fmtDateTime(mv.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: FINANCIAL TRACKING */}
      {activeTab === 'finance' && (
        <div className="space-y-6">
          <form
            onSubmit={(e) => void handleSaveTransaction(e)}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
          >
            <div>
              <h2 className="text-sm font-display font-semibold text-slate-900 dark:text-slate-100">
                Log Tracked Financial Event (Unique Transaction ID)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Assigns a permanent NX-TXN code for payments, refunds, cancellations, or failed transaction attempts.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <select
                value={txType}
                onChange={(e) => setTxType(e.target.value as FinancialTxType)}
                className="px-3 min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              >
                <option value="payment">Payment</option>
                <option value="sale">Sale</option>
                <option value="expense">Expense</option>
                <option value="refund">Refund</option>
                <option value="cancellation">Sale Cancellation</option>
                <option value="failed_attempt">Failed Attempt</option>
              </select>
              <input
                type="number"
                step="any"
                min="0"
                value={txAmount}
                onChange={(e) => setTxAmount(e.target.value)}
                placeholder={`Amount (${activeBusiness.currency})`}
                required
                className="px-3 min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono-tabular"
              />
              <input
                type="text"
                value={txCounterparty}
                onChange={(e) => setTxCounterparty(e.target.value)}
                placeholder="Customer / Payee"
                required
                className="px-3 min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
              <select
                value={txStatus}
                onChange={(e) =>
                  setTxStatus(e.target.value as 'completed' | 'failed' | 'cancelled' | 'pending_approval')
                }
                className="px-3 min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              >
                <option value="completed">Completed</option>
                <option value="failed">Failed</option>
                <option value="cancelled">Cancelled</option>
                <option value="pending_approval">Pending Approval</option>
              </select>
              <input
                type="text"
                value={txNotes}
                onChange={(e) => setTxNotes(e.target.value)}
                placeholder="Notes / Reference"
                className="px-3 min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingTx}
                className="px-4 min-h-[40px] rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold hover:opacity-90 disabled:opacity-60"
              >
                {savingTx ? 'Recording...' : 'Record Transaction'}
              </button>
            </div>
          </form>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 text-sm font-display font-semibold">
              Immutable Financial Transaction Ledger ({transactions.length})
            </div>
            {transactions.length === 0 ? (
              <div className="px-5 py-8 text-center text-xs text-slate-500">
                No tracked financial events recorded yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Transaction ID</th>
                      <th className="px-4 py-2.5 font-medium">Type</th>
                      <th className="px-4 py-2.5 font-medium">Counterparty</th>
                      <th className="px-4 py-2.5 font-medium text-right">Amount</th>
                      <th className="px-4 py-2.5 font-medium">Status</th>
                      <th className="px-4 py-2.5 font-medium">User</th>
                      <th className="px-4 py-2.5 font-medium">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {transactions.map((tx) => (
                      <tr key={tx.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-3 font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {tx.transactionCode}
                        </td>
                        <td className="px-4 py-3 capitalize text-slate-600 dark:text-slate-300">
                          {tx.txType.replace('_', ' ')}
                        </td>
                        <td className="px-4 py-3 text-slate-900 dark:text-slate-100">{tx.counterparty}</td>
                        <td className="px-4 py-3 text-right font-mono-tabular font-semibold">
                          {fmtMoney(tx.amount)}
                        </td>
                        <td className="px-4 py-3 capitalize text-slate-600 dark:text-slate-300">
                          {tx.status.replace('_', ' ')}
                        </td>
                        <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{tx.actorName}</td>
                        <td className="px-4 py-3 font-mono-tabular text-slate-500">
                          {fmtDateTime(tx.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: EMPLOYEE ACCESS CONTROL */}
      {activeTab === 'access' && (
        <div className="space-y-6">
          <form
            onSubmit={(e) => void handleSaveEmployeeAccess(e)}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
          >
            <div>
              <h2 className="text-sm font-display font-semibold text-slate-900 dark:text-slate-100">
                Assign Employee Role & Granular Permissions
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Restrict sensitive financial and inventory operations and enforce owner approval on high-risk actions.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                value={empName}
                onChange={(e) => setEmpName(e.target.value)}
                placeholder="Employee full name"
                required
                className="px-3 min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
              <input
                type="email"
                value={empEmail}
                onChange={(e) => setEmpEmail(e.target.value)}
                placeholder="Employee email address"
                required
                className="px-3 min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
              <select
                value={empRole}
                onChange={(e) => {
                  const nextRole = e.target.value as SecurityRole;
                  setEmpRole(nextRole);
                  setEmpPerms({ ...DEFAULT_ROLE_PERMISSIONS[nextRole] });
                }}
                className="px-3 min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r.replace('_', ' ')}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 pt-1">
              {(Object.keys(PERMISSION_LABELS) as SecurityPermission[]).map((perm) => (
                <label
                  key={perm}
                  className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={empPerms[perm]}
                    onChange={(e) =>
                      setEmpPerms((prev) => ({ ...prev, [perm]: e.target.checked }))
                    }
                    className="rounded border-slate-300 text-teal-600 focus:ring-teal-600"
                  />
                  <span>{PERMISSION_LABELS[perm]}</span>
                </label>
              ))}
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={empRequireApproval}
                  onChange={(e) => setEmpRequireApproval(e.target.checked)}
                  className="rounded border-slate-300 text-teal-600 focus:ring-teal-600"
                />
                <span>Require owner authorization for high-risk actions (refunds, voids, large stock drops)</span>
              </label>
              <button
                type="submit"
                disabled={savingEmp}
                className="px-4 min-h-[40px] rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold hover:opacity-90 disabled:opacity-60 whitespace-nowrap"
              >
                {savingEmp ? 'Saving...' : 'Save Access Profile'}
              </button>
            </div>
          </form>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 text-sm font-display font-semibold">
              Authorized Employee Access Profiles ({accessControls.length})
            </div>
            {accessControls.length === 0 ? (
              <div className="px-5 py-8 text-center text-xs text-slate-500">
                No individual employee access profiles configured yet.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {accessControls.map((acc) => (
                  <div key={acc.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {acc.employeeName} ·{' '}
                        <span className="text-xs font-normal text-slate-500">{acc.employeeEmail}</span>
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        Role: <span className="capitalize font-medium text-slate-700 dark:text-slate-200">{acc.role.replace('_', ' ')}</span> · Status:{' '}
                        <span className={acc.status === 'active' ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                          {acc.status}
                        </span>{' '}
                        · High-risk approval: {acc.requireApprovalForHighRisk ? 'Required' : 'Off'}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          void saveEmployeeAccessControl({
                            id: acc.id,
                            businessId: acc.businessId,
                            ownerId: acc.ownerId,
                            actorUid: user.uid,
                            employeeName: acc.employeeName,
                            employeeEmail: acc.employeeEmail,
                            role: acc.role,
                            permissions: acc.permissions,
                            requireApprovalForHighRisk: acc.requireApprovalForHighRisk,
                            status: acc.status === 'active' ? 'suspended' : 'active',
                          })
                        }
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        {acc.status === 'active' ? 'Suspend' : 'Reactivate'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void removeEmployeeAccessControl(acc, user.uid)}
                        className="px-3 py-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: DELIVERY & VEHICLE TRACKING (CONSENT-FIRST GPS) */}
      {activeTab === 'delivery' && (
        <div className="space-y-6">
          <form
            onSubmit={(e) => void handleSaveTrackingEvent(e)}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
          >
            <div>
              <h2 className="text-sm font-display font-semibold text-slate-900 dark:text-slate-100">
                Authorized Delivery & Vehicle Checkpoint (Informed Consent GPS)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Covert tracking is strictly disabled. GPS coordinates are only read from the device browser API after explicit driver/operator consent.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <select
                value={trkShipmentId}
                onChange={(e) => setTrkShipmentId(e.target.value)}
                className="px-3 min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              >
                <option value="">Manual Delivery Reference</option>
                {shipments.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.trackingCode} ({s.origin} → {s.destination})
                  </option>
                ))}
              </select>

              <input
                type="text"
                value={trkDriverName}
                onChange={(e) => setTrkDriverName(e.target.value)}
                placeholder="Authorized Driver Name"
                required
                className="px-3 min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />

              <select
                value={trkEventType}
                onChange={(e) => setTrkEventType(e.target.value as DeliveryTrackingEventType)}
                className="px-3 min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              >
                <option value="departure">Departure</option>
                <option value="checkpoint">Route Checkpoint</option>
                <option value="arrival">Arrival</option>
                <option value="delivery_confirmed">Delivery Confirmed</option>
              </select>

              <input
                type="text"
                value={trkLocationNote}
                onChange={(e) => setTrkLocationNote(e.target.value)}
                placeholder="Location / Delivery confirmation note"
                required
                className="px-3 min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
            </div>

            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-2.5">
              <label className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={gpsConsent}
                  onChange={(e) => {
                    setGpsConsent(e.target.checked);
                    if (!e.target.checked) {
                      setGpsCoords(null);
                      setGpsStatusText('');
                    }
                  }}
                  className="mt-0.5 rounded border-slate-300 text-teal-600 focus:ring-teal-600"
                />
                <span>
                  I confirm the driver/operator has given explicit informed consent to share their current device GPS coordinates for this delivery checkpoint.
                </span>
              </label>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={!gpsConsent || capturingGps}
                  onClick={handleCaptureGps}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  <MapPin className="w-3.5 h-3.5 text-teal-600" />
                  <span>{capturingGps ? 'Reading GPS...' : 'Capture Device GPS'}</span>
                </button>
                {gpsStatusText && (
                  <span className="text-xs font-mono-tabular text-slate-600 dark:text-slate-300">
                    {gpsStatusText}
                  </span>
                )}
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingTrack}
                className="px-4 min-h-[40px] rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold hover:opacity-90 disabled:opacity-60"
              >
                {savingTrack ? 'Saving...' : 'Log Delivery Event'}
              </button>
            </div>
          </form>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 text-sm font-display font-semibold">
              Route History & Delivery Confirmations ({trackingLogs.length})
            </div>
            {trackingLogs.length === 0 ? (
              <div className="px-5 py-8 text-center text-xs text-slate-500">
                No delivery checkpoints recorded yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Tracking Code</th>
                      <th className="px-4 py-2.5 font-medium">Event</th>
                      <th className="px-4 py-2.5 font-medium">Driver</th>
                      <th className="px-4 py-2.5 font-medium">Location / Note</th>
                      <th className="px-4 py-2.5 font-medium">GPS Coordinates</th>
                      <th className="px-4 py-2.5 font-medium">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {trackingLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-3 font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {log.trackingCode}
                          {log.vehiclePlate ? ` · ${log.vehiclePlate}` : ''}
                        </td>
                        <td className="px-4 py-3 capitalize text-slate-700 dark:text-slate-200">
                          {log.eventType.replace('_', ' ')}
                        </td>
                        <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{log.driverName}</td>
                        <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{log.locationNote}</td>
                        <td className="px-4 py-3 font-mono-tabular text-slate-500">
                          {typeof log.latitude === 'number' && typeof log.longitude === 'number'
                            ? `${log.latitude.toFixed(5)}, ${log.longitude.toFixed(5)}`
                            : 'Manual (no GPS)'}
                        </td>
                        <td className="px-4 py-3 font-mono-tabular text-slate-500">
                          {fmtDateTime(log.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 6: IMMUTABLE AUDIT LOGS */}
      {activeTab === 'audit' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-display font-semibold text-slate-900 dark:text-slate-100">
                Immutable Security & Activity Audit Log
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Protected by Firestore rules: ordinary users cannot modify or delete historical audit entries.
              </p>
            </div>
            <input
              type="text"
              value={auditQuery}
              onChange={(e) => setAuditQuery(e.target.value)}
              placeholder="Filter by action, entity, or user..."
              className="px-3 min-h-[38px] w-full sm:w-64 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
            />
          </div>

          {filteredAuditLogs.length === 0 ? (
            <div className="px-5 py-8 text-center text-xs text-slate-500">
              No audit records match your filter.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Action</th>
                    <th className="px-4 py-2.5 font-medium">Entity</th>
                    <th className="px-4 py-2.5 font-medium">Details</th>
                    <th className="px-4 py-2.5 font-medium">Actor UID</th>
                    <th className="px-4 py-2.5 font-medium">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredAuditLogs.slice(0, 100).map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3 font-mono font-medium text-slate-900 dark:text-slate-100">
                        {log.action}
                      </td>
                      <td className="px-4 py-3 capitalize text-slate-600 dark:text-slate-300">
                        {log.entityType}
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300 max-w-md">
                        {log.details}
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-500">{log.actorUid.slice(0, 10)}…</td>
                      <td className="px-4 py-3 font-mono-tabular text-slate-500">
                        {fmtDateTime(log.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 7: SECURITY REPORTS */}
      {activeTab === 'reports' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-display font-semibold text-slate-900 dark:text-slate-100">
                {t('guard.reportsTitle')}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {t('guard.reportsSubtitle')}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={reportTypeFilter}
                onChange={(e) =>
                  setReportTypeFilter(e.target.value as 'all' | 'alert' | 'stock' | 'finance' | 'delivery')
                }
                className="px-3 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              >
                <option value="all">{t('guard.reportsFilter.allRecords')} ({historicalReportRows.length})</option>
                <option value="alert">{t('guard.reportsFilter.alerts')}</option>
                <option value="stock">{t('guard.reportsFilter.stock')}</option>
                <option value="finance">{t('guard.reportsFilter.finance')}</option>
                <option value="delivery">{t('guard.reportsFilter.delivery')}</option>
              </select>
              <input
                type="search"
                value={reportQuery}
                onChange={(e) => setReportQuery(e.target.value)}
                placeholder={t('guard.searchPlaceholder')}
                className="w-full sm:w-64 px-3 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
              <button
                type="button"
                onClick={handleExportSecurityCsv}
                disabled={historicalReportRows.length === 0}
                className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{t('guard.exportCsv')}</span>
              </button>
            </div>
          </div>

          {historicalReportRows.length === 0 ? (
            <div className="px-5 py-10 text-center text-xs text-slate-500">
              {t('guard.reportsFilter.empty')}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">{t('guard.reportsFilter.colType')}</th>
                    <th className="px-4 py-2.5 font-medium">{t('guard.reportsFilter.colRef')}</th>
                    <th className="px-4 py-2.5 font-medium">{t('guard.reportsFilter.colSummary')}</th>
                    <th className="px-4 py-2.5 font-medium">{t('guard.reportsFilter.colActor')}</th>
                    <th className="px-4 py-2.5 font-medium">{t('guard.reportsFilter.colStatus')}</th>
                    <th className="px-4 py-2.5 font-medium">{t('guard.reportsFilter.colTime')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {historicalReportRows.slice(0, 150).map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3 font-medium uppercase text-[11px] text-slate-600 dark:text-slate-300">
                        {row.type}
                      </td>
                      <td className="px-4 py-3 font-mono font-medium text-slate-900 dark:text-slate-100">
                        {row.reference}
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300 max-w-md">
                        {row.summary}
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{row.actor}</td>
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-500">{row.status}</td>
                      <td className="px-4 py-3 font-mono-tabular text-slate-500 whitespace-nowrap">
                        {fmtDateTime(row.timestamp)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Investigate / Resolve Modal */}
      {resolvingAlert && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleResolveSubmit(e)}
            className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-base font-display font-bold text-slate-900 dark:text-slate-100">
                  {t('guard.modal.title')}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {resolvingAlert.title}
                </p>
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {t('guard.modal.statusLabel')}
                </label>
                <select
                  value={resolutionStatus}
                  onChange={(e) => setResolutionStatus(e.target.value as SecurityAlertStatus)}
                  className="w-full px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                >
                  <option value="investigating">{t('guard.modal.statusInvestigating')}</option>
                  <option value="resolved">{t('guard.modal.statusResolved')}</option>
                  <option value="dismissed">{t('guard.modal.statusDismissed')}</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {t('guard.modal.notesLabel')}
                </label>
                <textarea
                  value={resolutionNotes}
                  onChange={(e) => setResolutionNotes(e.target.value)}
                  rows={3}
                  required
                  placeholder={t('guard.modal.notesPlaceholder')}
                  className="w-full p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setResolvingAlert(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
              >
                {t('guard.modal.cancel')}
              </button>
              <button
                type="submit"
                disabled={savingResolution}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold hover:opacity-90 disabled:opacity-60"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{savingResolution ? t('guard.modal.saving') : t('guard.modal.save')}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
