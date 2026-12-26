import { Fragment, lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { MAX_FINANCIAL_AMOUNT } from '../../shared/inventoryHelpers';
import {
  Activity,
  Building2,
  CheckCircle2,
  ClipboardList,
  Clock,
  Copy,
  ExternalLink,
  LayoutDashboard,
  Map as MapIcon,
  MapPin,
  MessageCircle,
  Navigation,
  Package,
  PackageCheck,
  Plus,
  QrCode,
  Radio,
  Satellite,
  ScanLine,
  Search,
  Send,
  Settings,
  Share2,
  ShieldCheck,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import {
  buildCustomerTrackingWhatsAppHref,
  buildPublicTrackingUrl,
  copyTextSafe,
  shareTrackingDetails,
} from '../lib/trackingShare';
import { sendTrackingLinkWhatsAppApi } from '../services/whatsappService';
import {
  WhatsAppDispatchModal,
  type WhatsAppDispatchModalConfig,
} from '../components/whatsapp/WhatsAppDispatchModal';
import { getFriendlyErrorMessage } from '../lib/friendlyError';
import { useAuth } from '../contexts/AuthContext';
import {
  createDriver,
  createVehicle,
  deleteDriver,
  deleteVehicle,
  updateDriverStatus,
  updateShipmentCoordinates,
  updateVehicleStatus,
} from '../services/firestoreService';
import {
  cancelShipmentAtomic,
  completeProofOfDeliveryAtomic,
  createTrackedShipmentAtomic,
  deleteCarrierIntegration,
  deleteTrackedShipmentAtomic,
  recordConsentedGpsPingAtomic,
  saveCarrierIntegration,
  saveDeliveryAssignment,
  saveTrackingSettings,
  subscribeCarrierIntegrations,
  subscribeDeliveryAssignments,
  subscribeShipmentEvents,
  subscribeTrackingPlanConfigs,
  subscribeTrackingSettings,
  syncShipmentPublicRecord,
  toggleLiveGpsTracking,
  transitionShipmentStatusAtomic,
  updateShipmentDriverAssignmentAtomic,
} from '../services/nexoraTrackService';
import { subscribeDeliveryTrackingLogs } from '../services/securityService';
import {
  subscribeGeofences,
  subscribeGpsDevices,
  subscribeGpsProviders,
  subscribeLiveLocations,
  subscribeSecurityAuditLogs,
} from '../services/gpsGatewayService';
import {
  subscribeCompanyBranches,
  subscribeVehicleTrips,
} from '../services/fleetManagementService';
import { getFleetRoleCapabilities } from '../../shared/personalTrackingEngine';
import { roundCurrency } from '../lib/format';
import { clearFormDraft, loadFormDraft, saveFormDraft } from '../lib/draftStorage';
import {
  hasAnyCoordinate,
  isValidLat,
  isValidLng,
  parseOptionalCoord,
  resolveShipmentCoordinates,
} from '../lib/shipmentGeo';
import {
  computeLogisticsDashboardKpis,
  DEFAULT_GPS_STALE_THRESHOLD_SEC,
  DEFAULT_TRACKING_PLANS,
  evaluateGpsSignal,
  getLocalizedStatusLabel,
  getStatusMeta,
  isTerminalShipmentStatus,
  NX_SHIPMENT_STATUS_LIST,
} from '../../shared/nexoraTrackEngine';
import { CoordinateFieldGroup } from '../components/logistics/PlaceCoordPicker';
import { ShipmentQrModal, ShipmentQrScanner } from '../components/logistics/ShipmentQrTools';
import { ProofOfDeliveryModal } from '../components/logistics/ProofOfDeliveryModal';
import { CarrierAndSettingsPanel } from '../components/logistics/CarrierAndSettingsPanel';
import { ShipmentDetailDrawer } from '../components/logistics/ShipmentDetailDrawer';
import { NexoraConnectButton } from '../components/messaging/NexoraConnectButton';
import { buildNexoraConnectUrl } from '../../shared/messagingEngine';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { TableSkeleton } from '../components/ui/LoadingSkeleton';
import {
  ModuleBarDistributionChart,
  ModuleHeader,
  ModuleStatCard,
  StatusBadge,
} from '../components/ui/ModuleChrome';
import { getModuleTheme } from '../lib/moduleTheme';
import type {
  CarrierIntegration,
  CompanyBranch,
  DeliveryAssignment,
  DeliveryAssignmentStatus,
  DeliveryTrackingLog,
  Driver,
  FleetRbacRole,
  GeofenceZone,
  GpsDevice,
  GpsProvider,
  LiveLocationRecord,
  NxShipmentStatus,
  SecurityAuditLogRecord,
  Shipment,
  ShipmentEvent,
  TrackingPlanConfig,
  TrackingSettings,
  Vehicle,
  VehicleTrip,
} from '../types/domain';

type MainTab = 'dashboard' | 'shipments' | 'map' | 'scanner' | 'deliveries' | 'settings';
type FleetSubTab = 'assignments' | 'vehicles' | 'drivers' | 'gps_devices';

const TransitRouteMap = lazy(() =>
  import('../components/logistics/TransitRouteMap').then((m) => ({
    default: m.TransitRouteMap,
  })),
);

const GpsDeviceGatewayPanel = lazy(() =>
  import('../components/logistics/GpsDeviceGatewayPanel').then((m) => ({
    default: m.GpsDeviceGatewayPanel,
  })),
);

const SHIPMENTS_PAGE_SIZE = 20;

const shipmentSchema = z.object({
  shipmentName: z.string().trim().max(120).optional(),
  cargoDescription: z.string().trim().min(1).max(140),
  weightKg: z.number().positive().max(10000000),
  lengthCm: z.number().min(0).max(10000).optional(),
  widthCm: z.number().min(0).max(10000).optional(),
  heightCm: z.number().min(0).max(10000).optional(),
  senderName: z.string().max(120).optional(),
  senderPhone: z.string().max(40).optional(),
  senderAddress: z.string().max(200).optional(),
  recipientName: z.string().max(120).optional(),
  recipientPhone: z.string().max(40).optional(),
  recipientAddress: z.string().max(200).optional(),
  origin: z.string().trim().min(1).max(120),
  destination: z.string().trim().min(1).max(120),
  vehicleReg: z.string().max(40).optional(),
  driverName: z.string().max(120).optional(),
  assignedDriverEmail: z.string().trim().email().or(z.literal('')).optional(),
  carrierId: z.string().max(128).optional(),
  externalTrackingNumber: z.string().max(80).optional(),
  deliveryFee: z.number().min(0).max(MAX_FINANCIAL_AMOUNT),
  scheduledDate: z.string().min(8).max(32),
  estimatedDeliveryDate: z.string().max(32).optional(),
});

const vehicleSchema = z.object({
  registration: z.string().trim().min(1).max(40),
  vehicleType: z.string().trim().min(1).max(60),
  capacityKg: z.number().positive().max(10000000),
});

const driverSchema = z.object({
  fullName: z.string().trim().min(1).max(120),
  phone: z.string().trim().min(3).max(40),
  licenseNo: z.string().trim().min(2).max(60),
  driverEmail: z.string().trim().email().or(z.literal('')).optional(),
});

interface CoordInputState {
  originLat: string;
  originLng: string;
  destinationLat: string;
  destinationLng: string;
  currentLat: string;
  currentLng: string;
}

const EMPTY_COORDS: CoordInputState = {
  originLat: '',
  originLng: '',
  destinationLat: '',
  destinationLng: '',
  currentLat: '',
  currentLng: '',
};

function validateCoordInputState(state: CoordInputState): {
  valid: boolean;
  error?: string;
  parsed: {
    originLat?: number;
    originLng?: number;
    destinationLat?: number;
    destinationLng?: number;
    currentLat?: number;
    currentLng?: number;
  };
} {
  const oLat = parseOptionalCoord(state.originLat);
  const oLng = parseOptionalCoord(state.originLng);
  const dLat = parseOptionalCoord(state.destinationLat);
  const dLng = parseOptionalCoord(state.destinationLng);
  const cLat = parseOptionalCoord(state.currentLat);
  const cLng = parseOptionalCoord(state.currentLng);

  const checkPair = (
    rawA: string,
    rawB: string,
    lat: number | undefined,
    lng: number | undefined,
    label: string,
  ): string | null => {
    const hasA = Boolean(rawA.trim());
    const hasB = Boolean(rawB.trim());
    if (!hasA && !hasB) return null;
    if (hasA !== hasB) return `${label}: provide both latitude and longitude.`;
    if (!isValidLat(lat) || !isValidLng(lng)) {
      return `${label}: latitude must be -90..90 and longitude -180..180.`;
    }
    return null;
  };

  const err =
    checkPair(state.originLat, state.originLng, oLat, oLng, 'Origin') ||
    checkPair(state.destinationLat, state.destinationLng, dLat, dLng, 'Destination') ||
    checkPair(state.currentLat, state.currentLng, cLat, cLng, 'Current Checkpoint');

  if (err) {
    return { valid: false, error: err, parsed: {} };
  }

  return {
    valid: true,
    parsed: {
      originLat: oLat,
      originLng: oLng,
      destinationLat: dLat,
      destinationLng: dLng,
      currentLat: cLat,
      currentLng: cLng,
    },
  };
}

export function LogisticsPage() {
  const { t, i18n } = useTranslation();
  const trackingTheme = getModuleTheme('tracking');
  const {
    user,
    profile,
    activeBusiness,
    shipments,
    vehicles,
    drivers,
    workspaceDataLoading,
    notificationPreferences,
    fcmTokens,
    messagingUnreadCount,
    fmtMoney,
    fmtNum,
    fmtDate,
    todayBizDate,
    language,
  } = useAuth();

  const [searchParams, setSearchParams] = useSearchParams();

  const parseTabParam = (qp: string | null): { main: MainTab; fleet: FleetSubTab } => {
    if (qp === 'dashboard' || qp === 'shipments' || qp === 'map' || qp === 'scanner' || qp === 'settings') {
      return { main: qp, fleet: 'assignments' };
    }
    if (qp === 'vehicles') return { main: 'deliveries', fleet: 'vehicles' };
    if (qp === 'drivers') return { main: 'deliveries', fleet: 'drivers' };
    if (qp === 'gps_devices') return { main: 'deliveries', fleet: 'gps_devices' };
    if (qp === 'deliveries') return { main: 'deliveries', fleet: 'assignments' };
    return { main: 'dashboard', fleet: 'assignments' };
  };

  const initial = parseTabParam(searchParams.get('tab'));
  const [tab, setTab] = useState<MainTab>(initial.main);
  const [fleetSubTab, setFleetSubTab] = useState<FleetSubTab>(initial.fleet);

  useEffect(() => {
    const parsed = parseTabParam(searchParams.get('tab'));
    if (searchParams.get('tab')) {
      setTab(parsed.main);
      setFleetSubTab(parsed.fleet);
    }
  }, [searchParams]);

  const selectTab = (next: MainTab, nextFleet?: FleetSubTab) => {
    setTab(next);
    if (nextFleet) setFleetSubTab(nextFleet);
    setSearchParams({ tab: nextFleet && next === 'deliveries' && nextFleet !== 'assignments' ? nextFleet : next }, { replace: true });
  };

  // NEXORA TRACK & Global Gateway subscriptions
  const [trackingLogs, setTrackingLogs] = useState<DeliveryTrackingLog[]>([]);
  const [shipmentEvents, setShipmentEvents] = useState<ShipmentEvent[]>([]);
  const [deliveryAssignments, setDeliveryAssignments] = useState<DeliveryAssignment[]>([]);
  const [carriers, setCarriers] = useState<CarrierIntegration[]>([]);
  const [trackingSettings, setTrackingSettings] = useState<TrackingSettings | null>(null);
  const [trackingPlans, setTrackingPlans] = useState<TrackingPlanConfig[]>(DEFAULT_TRACKING_PLANS);
  const [gpsProviders, setGpsProviders] = useState<GpsProvider[]>([]);
  const [gpsDevices, setGpsDevices] = useState<GpsDevice[]>([]);
  const [liveLocations, setLiveLocations] = useState<LiveLocationRecord[]>([]);
  const [securityAuditLogs, setSecurityAuditLogs] = useState<SecurityAuditLogRecord[]>([]);
  const [geofences, setGeofences] = useState<GeofenceZone[]>([]);
  const [branches, setBranches] = useState<CompanyBranch[]>([]);
  const [vehicleTrips, setVehicleTrips] = useState<VehicleTrip[]>([]);

  useEffect(() => {
    if (!user || !activeBusiness) {
      setTrackingLogs([]);
      setShipmentEvents([]);
      setDeliveryAssignments([]);
      setCarriers([]);
      setTrackingSettings(null);
      setGpsProviders([]);
      setGpsDevices([]);
      setLiveLocations([]);
      setSecurityAuditLogs([]);
      setGeofences([]);
      setBranches([]);
      setVehicleTrips([]);
      return;
    }
    const ownerId = activeBusiness.ownerId || user.uid;
    const u1 = subscribeDeliveryTrackingLogs(ownerId, activeBusiness.id, setTrackingLogs);
    const u2 = subscribeShipmentEvents(ownerId, activeBusiness.id, setShipmentEvents);
    const u3 = subscribeDeliveryAssignments(ownerId, activeBusiness.id, setDeliveryAssignments);
    const u4 = subscribeCarrierIntegrations(ownerId, activeBusiness.id, setCarriers);
    const u5 = subscribeTrackingSettings(ownerId, activeBusiness.id, setTrackingSettings);
    const u6 = subscribeTrackingPlanConfigs(setTrackingPlans);
    const u7 = subscribeGpsProviders(activeBusiness.id, setGpsProviders);
    const u8 = subscribeGpsDevices(activeBusiness.id, setGpsDevices);
    const u9 = subscribeLiveLocations(activeBusiness.id, setLiveLocations);
    const u10 = subscribeSecurityAuditLogs(activeBusiness.id, setSecurityAuditLogs);
    const u11 = subscribeGeofences(activeBusiness.id, setGeofences);
    const u12 = subscribeCompanyBranches(ownerId, activeBusiness.id, setBranches);
    const u13 = subscribeVehicleTrips(ownerId, activeBusiness.id, setVehicleTrips);
    return () => {
      u1();
      u2();
      u3();
      u4();
      u5();
      u6();
      u7();
      u8();
      u9();
      u10();
      u11();
      u12();
      u13();
    };
  }, [user, activeBusiness]);

  // Role & Branch Context + Filters & Selections
  const [fleetRbacRole, setFleetRbacRole] = useState<FleetRbacRole>('owner');
  const [selectedBranchId, setSelectedBranchId] = useState<string>('all');
  const fleetCapabilities = useMemo(
    () => getFleetRoleCapabilities(fleetRbacRole),
    [fleetRbacRole],
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [shipmentsPage, setShipmentsPage] = useState(1);
  const [selectedShipmentId, setSelectedShipmentId] = useState<string | null>(null);

  // Modals & Drawers
  const [createModalKind, setCreateModalKind] = useState<'shipment' | 'vehicle' | 'driver' | null>(null);
  const [createCoords, setCreateCoords] = useState<CoordInputState>(EMPTY_COORDS);
  const [createGpsConsent, setCreateGpsConsent] = useState(false);
  const [createWhatsappConsent, setCreateWhatsappConsent] = useState(true);
  const [coordModalShipment, setCoordModalShipment] = useState<Shipment | null>(null);
  const [editCoords, setEditCoords] = useState<CoordInputState>(EMPTY_COORDS);
  const [coordError, setCoordError] = useState<string | null>(null);

  const [detailShipmentId, setDetailShipmentId] = useState<string | null>(null);
  const [expandedDriverId, setExpandedDriverId] = useState<string | null>(null);
  const [qrModalShipment, setQrModalShipment] = useState<Shipment | null>(null);
  const [podModalShipment, setPodModalShipment] = useState<Shipment | null>(null);
  const [trackCommConfig, setTrackCommConfig] = useState<WhatsAppDispatchModalConfig | null>(null);

  // Delivery Assignment Modal
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [editingAssignment, setEditingAssignment] = useState<DeliveryAssignment | undefined>(undefined);
  const [assignShipmentId, setAssignShipmentId] = useState('');
  const [assignDriverName, setAssignDriverName] = useState('');
  const [assignDriverEmail, setAssignDriverEmail] = useState('');
  const [assignVehicleReg, setAssignVehicleReg] = useState('');
  const [assignWindowStart, setAssignWindowStart] = useState(todayBizDate);
  const [assignStatus, setAssignStatus] = useState<DeliveryAssignmentStatus>('scheduled');
  const [assignNotes, setAssignNotes] = useState('');

  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [recentlyCreatedTracking, setRecentlyCreatedTracking] = useState<{
    shipmentId: string;
    trackingCode: string;
    routeLabel: string;
    shipmentName?: string;
    recipientPhone?: string;
  } | null>(null);
  const [bannerCopiedKind, setBannerCopiedKind] = useState<'code' | 'link' | 'share' | null>(null);
  const [copiedRowShipmentId, setCopiedRowShipmentId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<
    | { kind: 'shipment'; item: Shipment }
    | { kind: 'vehicle'; item: Vehicle }
    | { kind: 'driver'; item: Driver }
    | null
  >(null);

  // Handle ?track=NXR-... deep links from notifications
  useEffect(() => {
    const trackParam = searchParams.get('track');
    if (trackParam && shipments.length > 0) {
      const found = shipments.find(
        (s) => s.trackingCode.toUpperCase() === trackParam.trim().toUpperCase(),
      );
      if (found) {
        setDetailShipmentId(found.id);
      }
    }
  }, [searchParams, shipments]);

  // Handle ?new=1 quick action deep link from Home Feed
  useEffect(() => {
    if (!user || !activeBusiness) return;
    if (searchParams.get('new') !== '1') return;

    setFormError(null);
    setCreateCoords(EMPTY_COORDS);
    setCreateGpsConsent(false);
    setCreateWhatsappConsent(true);
    setCreateModalKind('shipment');

    const next = new URLSearchParams(searchParams);
    next.delete('new');
    setSearchParams(next, { replace: true });
  }, [user, activeBusiness, searchParams, setSearchParams]);

  const detailShipment = useMemo(
    () => shipments.find((s) => s.id === detailShipmentId) || null,
    [shipments, detailShipmentId],
  );

  const shpForm = useForm<z.infer<typeof shipmentSchema>>({
    resolver: zodResolver(shipmentSchema),
    defaultValues: {
      shipmentName: '',
      cargoDescription: '',
      weightKg: 500,
      origin: '',
      destination: '',
      senderAddress: '',
      recipientAddress: '',
      vehicleReg: '',
      driverName: '',
      assignedDriverEmail: '',
      carrierId: '',
      externalTrackingNumber: '',
      deliveryFee: 0,
      scheduledDate: todayBizDate,
      estimatedDeliveryDate: todayBizDate,
    },
  });

  const vehForm = useForm<z.infer<typeof vehicleSchema>>({
    resolver: zodResolver(vehicleSchema),
    defaultValues: { registration: '', vehicleType: 'Box Truck', capacityKg: 5000 },
  });

  const drvForm = useForm<z.infer<typeof driverSchema>>({
    resolver: zodResolver(driverSchema),
    defaultValues: { fullName: '', phone: '', licenseNo: '', driverEmail: '' },
  });

  const kpis = useMemo(
    () => computeLogisticsDashboardKpis(shipments, vehicles, todayBizDate.slice(0, 7)),
    [shipments, vehicles, todayBizDate],
  );

  const totalFees = useMemo(
    () => roundCurrency(shipments.reduce((acc, s) => acc + s.deliveryFee, 0)),
    [shipments],
  );

  const branchScopedShipments = useMemo(() => {
    if (selectedBranchId === 'all') return shipments;
    return shipments.filter((s) => s.branchId === selectedBranchId);
  }, [shipments, selectedBranchId]);

  const filteredShipments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return branchScopedShipments.filter((s) => {
      const meta = getStatusMeta(s.status);
      if (statusFilter !== 'all') {
        if (statusFilter === 'group_transit' && meta.group !== 'transit') return false;
        else if (statusFilter === 'group_pending' && meta.group !== 'pending') return false;
        else if (statusFilter === 'group_delivered' && meta.group !== 'delivered') return false;
        else if (statusFilter === 'group_exception' && meta.group !== 'exception') return false;
        else if (
          !statusFilter.startsWith('group_') &&
          meta.code !== statusFilter
        ) {
          return false;
        }
      }
      if (dateFrom && s.scheduledDate < dateFrom) return false;
      if (dateTo && s.scheduledDate > dateTo) return false;
      if (q) {
        const hay = [
          s.trackingCode,
          s.cargoDescription,
          s.origin,
          s.destination,
          s.senderName || '',
          s.recipientName || '',
          s.driverName || '',
          s.vehicleReg || '',
          s.carrierName || '',
          s.latestLocation || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [branchScopedShipments, searchQuery, statusFilter, dateFrom, dateTo]);

  useEffect(() => {
    setShipmentsPage(1);
  }, [searchQuery, statusFilter, dateFrom, dateTo]);

  const totalShipmentsPages = Math.max(1, Math.ceil(filteredShipments.length / SHIPMENTS_PAGE_SIZE));
  const safeShipmentsPage = Math.min(shipmentsPage, totalShipmentsPages);
  const pagedShipments = useMemo(() => {
    const start = (safeShipmentsPage - 1) * SHIPMENTS_PAGE_SIZE;
    return filteredShipments.slice(start, start + SHIPMENTS_PAGE_SIZE);
  }, [filteredShipments, safeShipmentsPage]);

  const shipmentDraftKey = activeBusiness ? `shipment_${activeBusiness.id}` : '';

  useEffect(() => {
    if (createModalKind !== 'shipment' || !shipmentDraftKey) return;
    const sub = shpForm.watch((values) => {
      saveFormDraft(shipmentDraftKey, values);
    });
    return () => sub.unsubscribe();
  }, [createModalKind, shipmentDraftKey, shpForm]);

  const notifyCtx = useMemo(
    () => ({
      language,
      notificationPreferences,
      fcmTokens,
      notifyOnMilestones: trackingSettings?.notifyOnMilestones ?? true,
    }),
    [language, notificationPreferences, fcmTokens, trackingSettings?.notifyOnMilestones],
  );

  const actorDisplayName = profile?.displayName || user?.displayName || user?.email || 'NEXORA Staff';

  const openCreateModal = (kind: 'shipment' | 'vehicle' | 'driver') => {
    setFormError(null);
    setCreateCoords(EMPTY_COORDS);
    setCreateGpsConsent(false);
    setCreateWhatsappConsent(true);
    if (kind === 'shipment') {
      const savedDraft = shipmentDraftKey
        ? loadFormDraft<Partial<z.infer<typeof shipmentSchema>>>(shipmentDraftKey)
        : null;
      shpForm.reset({
        shipmentName: savedDraft?.data?.shipmentName || '',
        cargoDescription: savedDraft?.data?.cargoDescription || '',
        weightKg: typeof savedDraft?.data?.weightKg === 'number' ? savedDraft.data.weightKg : 250,
        origin: savedDraft?.data?.origin || trackingSettings?.defaultOriginHub || '',
        destination: savedDraft?.data?.destination || '',
        vehicleReg: savedDraft?.data?.vehicleReg || vehicles[0]?.registration || '',
        driverName: savedDraft?.data?.driverName || drivers[0]?.fullName || '',
        assignedDriverEmail:
          savedDraft?.data?.assignedDriverEmail || drivers[0]?.driverEmail || '',
        carrierId: savedDraft?.data?.carrierId || '',
        externalTrackingNumber: savedDraft?.data?.externalTrackingNumber || '',
        deliveryFee: typeof savedDraft?.data?.deliveryFee === 'number' ? savedDraft.data.deliveryFee : 0,
        scheduledDate: savedDraft?.data?.scheduledDate || todayBizDate,
        estimatedDeliveryDate: savedDraft?.data?.estimatedDeliveryDate || todayBizDate,
        senderName: savedDraft?.data?.senderName || '',
        senderPhone: savedDraft?.data?.senderPhone || '',
        senderAddress: savedDraft?.data?.senderAddress || '',
        recipientName: savedDraft?.data?.recipientName || '',
        recipientPhone: savedDraft?.data?.recipientPhone || '',
        recipientAddress: savedDraft?.data?.recipientAddress || '',
      });
    } else if (kind === 'vehicle') {
      vehForm.reset({ registration: '', vehicleType: 'Box Truck', capacityKg: 5000 });
    } else {
      drvForm.reset({ fullName: '', phone: '', licenseNo: '', driverEmail: '' });
    }
    setCreateModalKind(kind);
  };

  const openEditCoordsModal = (shipment: Shipment) => {
    setCoordError(null);
    setCoordModalShipment(shipment);
    setEditCoords({
      originLat: typeof shipment.originLat === 'number' ? String(shipment.originLat) : '',
      originLng: typeof shipment.originLng === 'number' ? String(shipment.originLng) : '',
      destinationLat:
        typeof shipment.destinationLat === 'number' ? String(shipment.destinationLat) : '',
      destinationLng:
        typeof shipment.destinationLng === 'number' ? String(shipment.destinationLng) : '',
      currentLat: typeof shipment.currentLat === 'number' ? String(shipment.currentLat) : '',
      currentLng: typeof shipment.currentLng === 'number' ? String(shipment.currentLng) : '',
    });
  };

  const handleSaveEditCoords = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !coordModalShipment) return;
    const validation = validateCoordInputState(editCoords);
    if (!validation.valid) {
      setCoordError(validation.error || t('common.errorOccurred'));
      return;
    }
    setCoordError(null);
    setBusy(true);
    try {
      await updateShipmentCoordinates(coordModalShipment, validation.parsed, user.uid);
      await syncShipmentPublicRecord(
        { ...coordModalShipment, ...validation.parsed },
        shipmentEvents,
      );
      setSelectedShipmentId(coordModalShipment.id);
      setCoordModalShipment(null);
    } catch (err) {
      setCoordError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const onCreateShipment = async (vals: z.infer<typeof shipmentSchema>) => {
    if (!user || !activeBusiness) return;
    const coordCheck = validateCoordInputState(createCoords);
    if (!coordCheck.valid) {
      setFormError(coordCheck.error || t('common.errorOccurred'));
      return;
    }
    setFormError(null);
    setBusy(true);
    try {
      const selectedCarrier = carriers.find((c) => c.id === vals.carrierId);
      const hasDims =
        typeof vals.lengthCm === 'number' &&
        vals.lengthCm > 0 &&
        typeof vals.widthCm === 'number' &&
        vals.widthCm > 0 &&
        typeof vals.heightCm === 'number' &&
        vals.heightCm > 0;

      const matchedDriver = drivers.find(
        (d) =>
          (vals.assignedDriverEmail &&
            d.driverEmail?.toLowerCase() === vals.assignedDriverEmail.trim().toLowerCase()) ||
          (vals.driverName && d.fullName.toLowerCase() === vals.driverName.trim().toLowerCase()),
      );
      const resolvedDriverEmail =
        vals.assignedDriverEmail?.trim().toLowerCase() ||
        matchedDriver?.driverEmail?.trim().toLowerCase() ||
        undefined;

      const { shipmentId, trackingCode } = await createTrackedShipmentAtomic({
        businessId: activeBusiness.id,
        ownerId: activeBusiness.ownerId,
        actorUid: user.uid,
        actorName: actorDisplayName,
        existingShipments: shipments,
        shipmentName: vals.shipmentName,
        cargoDescription: vals.cargoDescription,
        weightKg: vals.weightKg,
        ...(hasDims
          ? {
              dimensionsCm: {
                lengthCm: vals.lengthCm as number,
                widthCm: vals.widthCm as number,
                heightCm: vals.heightCm as number,
              },
            }
          : {}),
        senderName: vals.senderName,
        senderPhone: vals.senderPhone,
        senderAddress: vals.senderAddress,
        recipientName: vals.recipientName,
        recipientPhone: vals.recipientPhone,
        recipientAddress: vals.recipientAddress,
        origin: vals.origin,
        destination: vals.destination,
        ...coordCheck.parsed,
        vehicleReg: vals.vehicleReg,
        driverName: vals.driverName,
        assignedDriverEmail: resolvedDriverEmail,
        assignedDriverUid: matchedDriver?.accountUid,
        carrierId: selectedCarrier?.id,
        carrierName: selectedCarrier?.carrierName,
        externalTrackingNumber: vals.externalTrackingNumber,
        deliveryFee: vals.deliveryFee,
        currency: activeBusiness.currency,
        scheduledDate: vals.scheduledDate,
        estimatedDeliveryDate: vals.estimatedDeliveryDate,
        gpsConsentGranted: createGpsConsent,
        whatsappConsentGranted: createWhatsappConsent,
        liveGpsEnabled: createGpsConsent && coordCheck.parsed.currentLat !== undefined,
        publishPublicTracking: trackingSettings?.autoPublishPublicTracking ?? true,
        notifyCtx,
      });

      const recipientPhoneClean = vals.recipientPhone?.trim() || undefined;
      if (createWhatsappConsent && recipientPhoneClean) {
        void sendTrackingLinkWhatsAppApi({
          businessId: activeBusiness.id,
          shipmentId,
          trackingCode,
          customerPhone: recipientPhoneClean,
          recipientName: vals.recipientName?.trim(),
          businessName: activeBusiness.name,
          routeLabel: `${vals.origin} → ${vals.destination}`,
          publicUrl: buildPublicTrackingUrl(trackingCode, { canonicalOrigin: true }),
          consentGranted: true,
          language,
        }).catch(() => undefined);
      }

      if (
        coordCheck.parsed.originLat !== undefined ||
        coordCheck.parsed.destinationLat !== undefined ||
        coordCheck.parsed.currentLat !== undefined
      ) {
        setSelectedShipmentId(shipmentId);
      }
      if (shipmentDraftKey) {
        clearFormDraft(shipmentDraftKey);
      }
      setRecentlyCreatedTracking({
        shipmentId,
        trackingCode,
        routeLabel: `${vals.origin} → ${vals.destination}`,
        shipmentName: vals.shipmentName?.trim() || undefined,
        recipientPhone: recipientPhoneClean,
      });
      setBannerCopiedKind(null);
      setCreateModalKind(null);
      setDetailShipmentId(shipmentId);
    } catch (err) {
      setFormError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const onCreateVehicle = async (vals: z.infer<typeof vehicleSchema>) => {
    if (!user || !activeBusiness) return;
    setFormError(null);
    setBusy(true);
    try {
      await createVehicle({
        businessId: activeBusiness.id,
        ownerId: activeBusiness.ownerId,
        actorUid: user.uid,
        registration: vals.registration,
        vehicleType: vals.vehicleType,
        capacityKg: vals.capacityKg,
      });
      setCreateModalKind(null);
    } catch (err) {
      setFormError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const onCreateDriver = async (vals: z.infer<typeof driverSchema>) => {
    if (!user || !activeBusiness) return;
    setFormError(null);
    setBusy(true);
    try {
      await createDriver({
        businessId: activeBusiness.id,
        ownerId: activeBusiness.ownerId,
        actorUid: user.uid,
        fullName: vals.fullName,
        phone: vals.phone,
        licenseNo: vals.licenseNo,
        driverEmail: vals.driverEmail?.trim().toLowerCase() || undefined,
      });
      setCreateModalKind(null);
    } catch (err) {
      setFormError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleQuickStatusChange = async (s: Shipment, nextStatus: NxShipmentStatus) => {
    if (!user) return;
    setPageError(null);
    setBusy(true);
    try {
      const loc = s.latestLocation || (nextStatus === 'delivered' ? s.destination : s.origin);
      await transitionShipmentStatusAtomic({
        shipment: s,
        existingEvents: shipmentEvents,
        nextStatus,
        location: loc,
        description: `${getStatusMeta(nextStatus).enLabel} (${loc})`,
        source: 'manual',
        actorUid: user.uid,
        actorName: actorDisplayName,
        publishPublicTracking: trackingSettings?.autoPublishPublicTracking ?? true,
        notifyCtx,
      });
    } catch (err) {
      setPageError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const openAssignmentModal = (existing?: DeliveryAssignment, presetDriver?: Driver) => {
    setEditingAssignment(existing);
    const activeCandidate =
      shipments.find((s) => !isTerminalShipmentStatus(s.status)) || shipments[0];
    const targetShipmentId = existing?.shipmentId || activeCandidate?.id || '';
    const linkedShipment = shipments.find((s) => s.id === targetShipmentId);
    const defaultDriverName =
      existing?.driverName ||
      presetDriver?.fullName ||
      linkedShipment?.driverName ||
      drivers[0]?.fullName ||
      '';
    const matchedDriver =
      presetDriver || drivers.find((d) => d.fullName === defaultDriverName);
    setAssignShipmentId(targetShipmentId);
    setAssignDriverName(defaultDriverName);
    setAssignDriverEmail(
      existing?.assignedDriverEmail ||
        presetDriver?.driverEmail ||
        linkedShipment?.assignedDriverEmail ||
        matchedDriver?.driverEmail ||
        '',
    );
    setAssignVehicleReg(existing?.vehicleReg || vehicles[0]?.registration || '');
    setAssignWindowStart(existing?.scheduledWindowStart || todayBizDate);
    setAssignStatus(existing?.status || 'scheduled');
    setAssignNotes(existing?.lastAttemptNotes || '');
    setAssignModalOpen(true);
  };

  const handleSaveAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !activeBusiness) return;
    const shipment = shipments.find((s) => s.id === assignShipmentId);
    if (!shipment || !assignDriverName.trim()) {
      setPageError(t('common.required'));
      return;
    }
    const matchedDriver = drivers.find(
      (d) =>
        (assignDriverEmail &&
          d.driverEmail?.toLowerCase() === assignDriverEmail.trim().toLowerCase()) ||
        d.fullName.toLowerCase() === assignDriverName.trim().toLowerCase(),
    );
    const matchedVehicle = vehicles.find((v) => v.registration === assignVehicleReg.trim());
    const normalizedEmail =
      assignDriverEmail.trim().toLowerCase() ||
      matchedDriver?.driverEmail?.trim().toLowerCase() ||
      undefined;
    setBusy(true);
    setPageError(null);
    try {
      await saveDeliveryAssignment({
        existing: editingAssignment,
        businessId: activeBusiness.id,
        ownerId: activeBusiness.ownerId,
        actorUid: user.uid,
        shipment,
        driverId: matchedDriver?.id,
        driverName: assignDriverName.trim(),
        assignedDriverUid: matchedDriver?.accountUid,
        assignedDriverEmail: normalizedEmail,
        vehicleId: matchedVehicle?.id,
        vehicleReg: assignVehicleReg.trim() || undefined,
        scheduledWindowStart: assignWindowStart,
        status: assignStatus,
        lastAttemptNotes: assignNotes.trim() || undefined,
        incrementAttempt:
          Boolean(editingAssignment) &&
          (assignStatus === 'attempted' || assignStatus === 'failed'),
      });
      await updateShipmentDriverAssignmentAtomic({
        shipment,
        linkedAssignments: deliveryAssignments.filter((a) => a.shipmentId === shipment.id),
        driverName: assignDriverName.trim(),
        assignedDriverEmail: normalizedEmail,
        assignedDriverUid: matchedDriver?.accountUid,
        vehicleReg: assignVehicleReg.trim() || undefined,
        actorUid: user.uid,
        notifyCtx,
      });
      setAssignModalOpen(false);
    } catch (err) {
      setPageError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!user || !deleteTarget) return;
    setPageError(null);
    setBusy(true);
    try {
      if (deleteTarget.kind === 'shipment') {
        await deleteTrackedShipmentAtomic(deleteTarget.item, user.uid);
        if (selectedShipmentId === deleteTarget.item.id) setSelectedShipmentId(null);
        if (detailShipmentId === deleteTarget.item.id) setDetailShipmentId(null);
      }
      if (deleteTarget.kind === 'vehicle') await deleteVehicle(deleteTarget.item, user.uid);
      if (deleteTarget.kind === 'driver') await deleteDriver(deleteTarget.item, user.uid);
      setDeleteTarget(null);
    } catch (err) {
      setPageError(getFriendlyErrorMessage(err));
      setDeleteTarget(null);
    } finally {
      setBusy(false);
    }
  };

  const focusShipmentOnMap = (shipmentId: string) => {
    setSelectedShipmentId(shipmentId);
    selectTab('map');
  };

  const renderStatusBadge = (s: Shipment) => {
    const meta = getStatusMeta(s.status);
    const label = getLocalizedStatusLabel(meta, i18n.language);
    const tone =
      meta.group === 'delivered'
        ? 'success'
        : meta.group === 'exception'
          ? 'danger'
          : meta.group === 'transit'
            ? 'warning'
            : 'neutral';

    return <StatusBadge tone={tone}>{label}</StatusBadge>;
  };

  const renderSearchFilterBar = () => (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 flex flex-col lg:flex-row lg:items-center gap-2.5">
      <div className="relative flex-1 min-w-[200px]">
        <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={t('logistics.nx.searchPlaceholder')}
          className="w-full ps-9 pe-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
        />
      </div>

      <select
        value={statusFilter}
        onChange={(e) => setStatusFilter(e.target.value)}
        className="px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium"
      >
        <option value="all">{t('logistics.nx.allStatusesFilter')}</option>
        <option value="group_pending">{t('logistics.nx.groupPending')}</option>
        <option value="group_transit">{t('logistics.nx.groupTransit')}</option>
        <option value="group_delivered">{t('logistics.nx.groupDelivered')}</option>
        <option value="group_exception">{t('logistics.nx.groupException')}</option>
        {NX_SHIPMENT_STATUS_LIST.map((st) => (
          <option key={st.code} value={st.code}>
            {st.stage}. {getLocalizedStatusLabel(st, i18n.language)}
          </option>
        ))}
      </select>

      <div className="flex items-center gap-2">
        <input
          type="date"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          aria-label="From date"
          className="px-2.5 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
        />
        <span className="text-xs text-slate-400">–</span>
        <input
          type="date"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          aria-label="To date"
          className="px-2.5 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
        />
        {(searchQuery || statusFilter !== 'all' || dateFrom || dateTo) && (
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setStatusFilter('all');
              setDateFrom('');
              setDateTo('');
            }}
            className="px-2.5 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300"
          >
            {t('common.cancel')}
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      <ModuleHeader
        module="tracking"
        icon={Truck}
        title="NEXORA TRACK"
        subtitle={t('logistics.nx.moduleSubtitle')}
        badge={
          <StatusBadge tone="warning">
            {trackingSettings?.selectedPlan || 'FREE'}
          </StatusBadge>
        }
        actions={
          <>
            <NexoraConnectButton
              to={buildNexoraConnectUrl({ from: 'logistics' })}
              unreadCount={messagingUnreadCount}
              ariaLabel={t('nexoraConnect.openAria')}
            />
            <Link
              to="/driver"
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-[#101B35] dark:text-slate-100 hover:bg-amber-50/70 dark:hover:bg-slate-800 transition-colors"
            >
              <Navigation className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              <span>{t('logistics.nx.openDriverConsole')}</span>
            </Link>

            <Link
              to="/nearby"
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-[#101B35] dark:text-slate-100 hover:bg-teal-50/70 dark:hover:bg-slate-800 transition-colors"
            >
              <MapPin className="w-3.5 h-3.5 text-[#079B87]" />
              <span>{t('nearby.navLabel')}</span>
            </Link>

            <Link
              to="/track"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-[#101B35] dark:text-slate-100 hover:bg-amber-50/70 dark:hover:bg-slate-800 transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              <span>{t('logistics.nx.publicPortalBtn')}</span>
            </Link>

            <button
              type="button"
              onClick={() => selectTab('scanner')}
              className={`inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-lg border text-xs font-medium transition-colors ${trackingTheme.softBtn}`}
            >
              <ScanLine className="w-3.5 h-3.5" />
              <span>{t('logistics.nx.tabScanner')}</span>
            </button>

            {fleetCapabilities.canDispatch && (
              <button
                type="button"
                onClick={() => openCreateModal('shipment')}
                className={`inline-flex items-center gap-2 px-4 min-h-[40px] rounded-lg text-xs transition-colors ${trackingTheme.primaryBtn}`}
              >
                <Plus className="w-4 h-4" />
                <span>{t('logistics.addShipment')}</span>
              </button>
            )}
          </>
        }
      />

      {/* Fleet RBAC Role & Regional Branch Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-600 dark:text-slate-300">
            <ShieldCheck className="w-3.5 h-3.5 text-[#079B87]" />
            <span>{t('logistics.nx.fleetRbacRoleLabel')}:</span>
          </span>
          <select
            value={fleetRbacRole}
            onChange={(e) => setFleetRbacRole(e.target.value as FleetRbacRole)}
            className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-medium"
          >
            <option value="owner">{t('logistics.nx.rbacRoleOwner')}</option>
            <option value="administrator">{t('logistics.nx.rbacRoleAdmin')}</option>
            <option value="fleet_manager">{t('logistics.nx.rbacRoleFleetManager')}</option>
            <option value="dispatcher">{t('logistics.nx.rbacRoleDispatcher')}</option>
            <option value="driver">{t('logistics.nx.rbacRoleDriver')}</option>
            <option value="read_only">{t('logistics.nx.rbacRoleReadOnly')}</option>
          </select>

          {branches.length > 0 && (
            <div className="inline-flex items-center gap-1.5 ms-1">
              <Building2 className="w-3.5 h-3.5 text-slate-400" />
              <select
                value={selectedBranchId}
                onChange={(e) => setSelectedBranchId(e.target.value)}
                className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-medium"
              >
                <option value="all">{t('logistics.nx.branchFilterAll')}</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.code})
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-500">
          <span>
            {t('logistics.nx.fleetDevicesConnected')}:{' '}
            <strong className="text-slate-800 dark:text-slate-200">{gpsDevices.length}</strong>
          </span>
          <span>
            {t('logistics.nx.liveFleetVehiclesLabel')}:{' '}
            <strong className="text-emerald-700 dark:text-emerald-400">{liveLocations.length}</strong>
          </span>
          <span>
            {t('logistics.nx.fleetGpsLostCount')}:{' '}
            <strong className="text-rose-600 dark:text-rose-400">
              {vehicles.filter((v) => v.operationalStatus === 'gps_signal_lost').length}
            </strong>
          </span>
        </div>
      </div>

      {pageError && (
        <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
          <span>{pageError}</span>
          <button type="button" onClick={() => setPageError(null)} className="p-1 hover:opacity-75">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {recentlyCreatedTracking && (
        <div className="p-4 sm:p-5 rounded-xl bg-emerald-50/85 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-800 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-emerald-800 dark:text-emerald-300 text-xs font-semibold">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{t('logistics.nx.shipmentCreatedTitle')}</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {t('logistics.nx.shipmentCreatedSubtitle')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setRecentlyCreatedTracking(null)}
              aria-label={t('common.close')}
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <div className="space-y-0.5">
              <div className="font-mono text-lg sm:text-xl font-bold tracking-wide text-slate-900 dark:text-white select-all">
                {recentlyCreatedTracking.trackingCode}
              </div>
              <div className="text-xs text-slate-600 dark:text-slate-300">
                {recentlyCreatedTracking.shipmentName
                  ? `${recentlyCreatedTracking.shipmentName} · `
                  : ''}
                {recentlyCreatedTracking.routeLabel}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  const ok = await copyTextSafe(recentlyCreatedTracking.trackingCode);
                  if (ok) {
                    setBannerCopiedKind('code');
                    window.setTimeout(() => setBannerCopiedKind(null), 2000);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-emerald-100/60 dark:hover:bg-slate-800"
              >
                {bannerCopiedKind === 'code' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-teal-600" />
                )}
                <span>
                  {bannerCopiedKind === 'code'
                    ? t('logistics.nx.copiedCode')
                    : t('logistics.nx.copyCode')}
                </span>
              </button>

              <button
                type="button"
                onClick={async () => {
                  const ok = await copyTextSafe(
                    buildPublicTrackingUrl(recentlyCreatedTracking.trackingCode),
                  );
                  if (ok) {
                    setBannerCopiedKind('link');
                    window.setTimeout(() => setBannerCopiedKind(null), 2000);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {bannerCopiedKind === 'link' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>
                  {bannerCopiedKind === 'link'
                    ? t('logistics.nx.copiedCode')
                    : t('logistics.nx.copyLink')}
                </span>
              </button>

              <button
                type="button"
                onClick={async () => {
                  const result = await shareTrackingDetails({
                    trackingCode: recentlyCreatedTracking.trackingCode,
                    routeLabel: recentlyCreatedTracking.routeLabel,
                    language: i18n.language,
                  });
                  if (result === 'shared' || result === 'copied') {
                    setBannerCopiedKind('share');
                    window.setTimeout(() => setBannerCopiedKind(null), 2200);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold"
              >
                {bannerCopiedKind === 'share' ? (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                ) : (
                  <Share2 className="w-3.5 h-3.5" />
                )}
                <span>
                  {bannerCopiedKind === 'share'
                    ? t('logistics.nx.sharedTracking')
                    : t('logistics.nx.shareTracking')}
                </span>
              </button>

              <a
                href={buildCustomerTrackingWhatsAppHref({
                  trackingCode: recentlyCreatedTracking.trackingCode,
                  trackingUrl: buildPublicTrackingUrl(recentlyCreatedTracking.trackingCode, {
                    canonicalOrigin: true,
                  }),
                  routeLabel: recentlyCreatedTracking.routeLabel,
                  language: i18n.language,
                  customerPhone: recentlyCreatedTracking.recipientPhone,
                })}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#25D366] hover:bg-[#1FB857] text-slate-950 text-xs font-semibold"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>{t('trackPublic.shareWhatsAppCustomerBtn')}</span>
              </a>

              <Link
                to={`/track/${encodeURIComponent(recentlyCreatedTracking.trackingCode)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>{t('logistics.nx.openPublicPage')}</span>
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* 6 Module Tabs */}
      <div className="flex flex-wrap rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1 gap-1">
        {(
          [
            { key: 'dashboard', label: t('logistics.nx.tabDashboard'), icon: LayoutDashboard },
            { key: 'shipments', label: t('logistics.shipmentsTab'), icon: Package },
            { key: 'map', label: t('logistics.nx.tabMap'), icon: MapIcon },
            { key: 'scanner', label: t('logistics.nx.tabScanner'), icon: ScanLine },
            { key: 'deliveries', label: t('logistics.nx.tabDeliveriesFleet'), icon: Truck },
            { key: 'settings', label: t('logistics.nx.tabSettings'), icon: Settings },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.key;
          return (
              <button
                key={item.key}
                type="button"
                onClick={() => selectTab(item.key)}
                className={`inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-lg text-xs font-medium transition-colors ${
                  active
                    ? trackingTheme.activeTab
                    : 'text-slate-600 dark:text-slate-300 hover:bg-amber-50/70 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {workspaceDataLoading ? (
          <TableSkeleton />
        ) : tab === 'dashboard' ? (
          <div className="space-y-5">
            {/* 6 Color-Coded Logistics KPI Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3.5">
              <ModuleStatCard
                module="tracking"
                icon={Package}
                label={t('logistics.nx.kpiTotal')}
                value={fmtNum(kpis.totalShipments)}
              />
              <ModuleStatCard
                module="tracking"
                icon={Truck}
                label={t('logistics.in_transit')}
                value={fmtNum(kpis.inTransitCount)}
                valueClassName="text-amber-700 dark:text-amber-400"
              />
              <ModuleStatCard
                module="customers"
                icon={Clock}
                label={t('logistics.pending')}
                value={fmtNum(kpis.pendingCount)}
              />
              <ModuleStatCard
                module="sales"
                icon={CheckCircle2}
                label={t('logistics.delivered')}
                value={fmtNum(kpis.deliveredCount)}
                valueClassName="text-emerald-700 dark:text-emerald-400"
              />
              <ModuleStatCard
                module="finance"
                icon={Activity}
                label={t('logistics.nx.kpiDelayed')}
                value={fmtNum(kpis.delayedCount)}
                valueClassName={kpis.delayedCount > 0 ? 'text-rose-600 dark:text-rose-400' : ''}
              />
              <ModuleStatCard
                module="tracking"
                icon={Navigation}
                label={t('logistics.nx.kpiActiveVehicles')}
                value={fmtNum(kpis.activeVehiclesCount)}
                subtext={fmtMoney(totalFees)}
              />
            </div>

            {shipments.length > 0 && (
              <ModuleBarDistributionChart
                module="tracking"
                title={t('logistics.shipmentsTab')}
                subtitle={`${fmtNum(kpis.totalShipments)} · ${fmtMoney(totalFees)}`}
                items={[
                  { label: t('logistics.pending'), value: kpis.pendingCount, displayValue: fmtNum(kpis.pendingCount), hex: '#0EA5E9' },
                  { label: t('logistics.in_transit'), value: kpis.inTransitCount, displayValue: fmtNum(kpis.inTransitCount), hex: '#F59E0B' },
                  { label: t('logistics.delivered'), value: kpis.deliveredCount, displayValue: fmtNum(kpis.deliveredCount), hex: '#10B981' },
                  { label: t('logistics.nx.kpiDelayed'), value: kpis.delayedCount, displayValue: fmtNum(kpis.delayedCount), hex: '#EF4444' },
                ]}
              />
            )}

            {renderSearchFilterBar()}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Filtered Shipments Quick Table */}
              <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                    {t('logistics.shipmentsTab')} ({filteredShipments.length})
                  </h2>
                  <button
                    type="button"
                    onClick={() => selectTab('shipments')}
                    className="text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline"
                  >
                    {t('common.viewAll')}
                  </button>
                </div>
              {filteredShipments.length === 0 ? (
                <LogisticsEmpty text={t('common.noData')} />
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {filteredShipments.slice(0, 8).map((s) => (
                    <div
                      key={s.id}
                      onClick={() => setDetailShipmentId(s.id)}
                      className="p-3.5 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-xs font-bold">{s.trackingCode}</span>
                          {renderStatusBadge(s)}
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 truncate">
                          {s.origin} → {s.destination} · {s.cargoDescription}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setQrModalShipment(s);
                          }}
                          className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 hover:text-teal-700"
                          title={t('logistics.nx.qrLabelBtn')}
                        >
                          <QrCode className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Recent Shipment Activities Timeline */}
            <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
                <Activity className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                  {t('logistics.nx.recentActivities')}
                </h2>
              </div>
              {shipmentEvents.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  {t('logistics.nx.noEventsYet')}
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-[380px] overflow-y-auto">
                  {shipmentEvents.slice(0, 12).map((ev) => {
                    const evMeta = getStatusMeta(ev.status);
                    const evLabel = getLocalizedStatusLabel(evMeta, i18n.language);
                    return (
                      <div
                        key={ev.id}
                        onClick={() => setDetailShipmentId(ev.shipmentId)}
                        className="p-3.5 hover:bg-amber-50/40 dark:hover:bg-slate-800/50 cursor-pointer space-y-0.5 text-xs transition-colors"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-bold text-amber-700 dark:text-amber-400">
                            {ev.trackingCode}
                          </span>
                          <span className="font-mono text-[11px] text-slate-400">
                            {ev.timestampIso.slice(0, 16).replace('T', ' ')}
                          </span>
                        </div>
                        <p className="font-medium text-slate-800 dark:text-slate-200">
                          {evLabel} — {ev.location}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">{ev.description}</p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : tab === 'shipments' ? (
        <div className="space-y-4">
          {renderSearchFilterBar()}

          {filteredShipments.length === 0 ? (
            <LogisticsEmpty text={t('common.noData')} />
          ) : (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
              <table className="w-full text-start border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="py-3 px-4 text-start">{t('logistics.trackingCode')}</th>
                    <th className="py-3 px-4 text-start">{t('logistics.cargo')}</th>
                    <th className="py-3 px-4 text-start">
                      {t('logistics.origin')} → {t('logistics.destination')}
                    </th>
                    <th className="py-3 px-4 text-start">{t('logistics.nx.carrierDriverCol')}</th>
                    <th className="py-3 px-4 text-end">{t('logistics.deliveryFee')}</th>
                    <th className="py-3 px-4 text-start">{t('common.status')}</th>
                    <th className="py-3 px-4 text-end">{t('common.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {pagedShipments.map((s) => {
                    const resolvedCoords = resolveShipmentCoordinates(s, trackingLogs);
                    const hasCoords = hasAnyCoordinate(resolvedCoords);
                    const terminal = isTerminalShipmentStatus(s.status);
                    const gpsEval = evaluateGpsSignal({
                      liveGpsEnabled: s.liveGpsEnabled,
                      gpsConsentGranted: s.gpsConsentGranted,
                      lastGpsUpdateAt: s.lastGpsUpdateAt,
                      hasCurrentCoords: Boolean(resolvedCoords.current),
                      staleThresholdSec:
                        trackingSettings?.gpsStaleThresholdSec || DEFAULT_GPS_STALE_THRESHOLD_SEC,
                    });

                    return (
                      <tr key={s.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                        <td className="py-3 px-4">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setDetailShipmentId(s.id)}
                              className="font-mono text-xs font-bold text-amber-700 dark:text-amber-400 hover:underline text-start"
                            >
                              {s.trackingCode}
                            </button>
                            <button
                              type="button"
                              title={t('logistics.nx.copyCode')}
                              onClick={async () => {
                                const ok = await copyTextSafe(s.trackingCode);
                                if (ok) {
                                  setCopiedRowShipmentId(s.id);
                                  window.setTimeout(() => setCopiedRowShipmentId(null), 1800);
                                }
                              }}
                              className="p-1 rounded text-slate-400 hover:text-teal-700 dark:hover:text-teal-400"
                            >
                              {copiedRowShipmentId === s.id ? (
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            {fmtDate(s.scheduledDate)}
                            {s.estimatedDeliveryDate ? ` · ETA ${s.estimatedDeliveryDate}` : ''}
                          </div>
                        </td>

                        <td className="py-3 px-4">
                          <div className="font-medium text-xs sm:text-sm">{s.cargoDescription}</div>
                          <div className="text-[11px] text-slate-400">
                            {fmtNum(s.weightKg)} kg
                            {s.dimensionsCm
                              ? ` · ${s.dimensionsCm.lengthCm}×${s.dimensionsCm.widthCm}×${s.dimensionsCm.heightCm} cm`
                              : ''}
                          </div>
                        </td>

                        <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                          <div className="font-medium">
                            {s.origin} → {s.destination}
                          </div>
                          {s.latestLocation && (
                            <div className="text-[11px] text-slate-400">{s.latestLocation}</div>
                          )}
                          {gpsEval.isLive && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-mono text-emerald-700 dark:text-emerald-400 font-semibold mt-0.5">
                              <Radio className="w-3 h-3" />
                              LIVE GPS
                            </span>
                          )}
                        </td>

                        <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                          <div>{s.carrierName || 'Internal Fleet'}</div>
                          <div className="text-[11px] text-slate-400">
                            {[s.vehicleReg, s.driverName].filter(Boolean).join(' • ') || '—'}
                          </div>
                        </td>

                        <td className="py-3 px-4 text-end tabular-nums font-semibold text-xs sm:text-sm">
                          {fmtMoney(s.deliveryFee, s.currency)}
                        </td>

                        <td className="py-3 px-4">
                          {terminal ? (
                            renderStatusBadge(s)
                          ) : (
                            <select
                              value={getStatusMeta(s.status).code}
                              disabled={busy}
                              onChange={(e) =>
                                void handleQuickStatusChange(
                                  s,
                                  e.target.value as NxShipmentStatus,
                                )
                              }
                              className="text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 disabled:opacity-50 max-w-[165px]"
                            >
                              {NX_SHIPMENT_STATUS_LIST.map((st) => (
                                <option key={st.code} value={st.code}>
                                  {st.stage}. {getLocalizedStatusLabel(st, i18n.language)}
                                </option>
                              ))}
                            </select>
                          )}
                        </td>

                        <td className="py-3 px-4 text-end">
                          <div className="inline-flex items-center justify-end gap-1">
                            <button
                              type="button"
                              title={t('logistics.nx.viewTimeline')}
                              onClick={() => setDetailShipmentId(s.id)}
                              className="p-1.5 rounded-lg text-slate-600 hover:text-teal-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <Clock className="w-4 h-4" />
                            </button>
                            <a
                              href={buildCustomerTrackingWhatsAppHref({
                                trackingCode: s.trackingCode,
                                trackingUrl: buildPublicTrackingUrl(s.trackingCode, {
                                  canonicalOrigin: true,
                                }),
                                routeLabel: `${s.origin} → ${s.destination}`,
                                language: i18n.language,
                                customerPhone: s.recipientPhone,
                              })}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={t('trackPublic.shareWhatsAppCustomerBtn')}
                              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-[#25D366]/15 text-emerald-800 dark:text-emerald-300 hover:bg-[#25D366]/25 text-[11px] font-semibold"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                              <span className="hidden xl:inline">{t('trackPublic.shareWhatsAppCustomerShort')}</span>
                            </a>
                            <button
                              type="button"
                              title={t('communications.modal.trackingTitle', { defaultValue: 'Send Tracking Link via WhatsApp' })}
                              onClick={() => {
                                if (!activeBusiness) return;
                                setTrackCommConfig({
                                  mode: 'tracking_link',
                                  customerName: s.recipientName || '',
                                  initialPhone: s.recipientPhone || '',
                                  initialDialCode: s.recipientDialCode || '+255',
                                  payload: {
                                    businessId: activeBusiness.id,
                                    businessName: activeBusiness.name,
                                    shipmentId: s.id,
                                    trackingCode: s.trackingCode,
                                    trackingUrl: buildPublicTrackingUrl(s.trackingCode, {
                                      canonicalOrigin: true,
                                    }),
                                    routeLabel: `${s.origin} → ${s.destination}`,
                                    milestone: s.status,
                                    locationLabel: s.destination,
                                    language: i18n.language || 'en',
                                  },
                                });
                              }}
                              className="p-1.5 rounded-lg text-[#079B87] hover:bg-teal-50 dark:hover:bg-teal-950/40"
                            >
                              <Send className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              title={t('logistics.nx.qrLabelBtn')}
                              onClick={() => setQrModalShipment(s)}
                              className="p-1.5 rounded-lg text-slate-600 hover:text-teal-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <QrCode className="w-4 h-4" />
                            </button>
                            {!terminal && (
                              <button
                                type="button"
                                title={t('logistics.nx.capturePodBtn')}
                                onClick={() => setPodModalShipment(s)}
                                className="p-1.5 rounded-lg text-emerald-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                              >
                                <PackageCheck className="w-4 h-4" />
                              </button>
                            )}
                            {hasCoords && (
                              <button
                                type="button"
                                title={t('logistics.locateOnMap')}
                                onClick={() => focusShipmentOnMap(s.id)}
                                className="p-1.5 rounded-lg text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/40"
                              >
                                <MapPin className="w-4 h-4" />
                              </button>
                            )}
                            {!terminal && (
                              <button
                                type="button"
                                title={t('logistics.editCoordinates')}
                                onClick={() => openEditCoordsModal(s)}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-teal-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                <Navigation className="w-4 h-4" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setDeleteTarget({ kind: 'shipment', item: s })}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {totalShipmentsPages > 1 && (
                <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-300">
                  <span className="font-mono-tabular">
                    {t('common.pageOf', { page: safeShipmentsPage, total: totalShipmentsPages })} · {fmtNum(filteredShipments.length)}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={safeShipmentsPage <= 1}
                      onClick={() => setShipmentsPage((p) => Math.max(1, p - 1))}
                      className="px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      {t('common.previousPage')}
                    </button>
                    <button
                      type="button"
                      disabled={safeShipmentsPage >= totalShipmentsPages}
                      onClick={() => setShipmentsPage((p) => Math.min(totalShipmentsPages, p + 1))}
                      className="px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      {t('common.nextPage')}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      ) : tab === 'map' ? (
        <div className="space-y-4">
          <Suspense fallback={<TableSkeleton rows={4} />}>
            <TransitRouteMap
              shipments={branchScopedShipments}
              trackingLogs={trackingLogs}
              liveLocations={liveLocations}
              vehicles={vehicles}
              trips={vehicleTrips}
              geofences={geofences}
              businessId={activeBusiness?.id}
              selectedShipmentId={selectedShipmentId}
              onSelectShipment={setSelectedShipmentId}
              onEditCoordinates={openEditCoordsModal}
            />
          </Suspense>
        </div>
      ) : tab === 'scanner' ? (
        <ShipmentQrScanner
          shipments={shipments}
          shipmentEvents={shipmentEvents}
          busy={busy}
          onCommitScanUpdate={async ({ shipment, nextStatus, location, description }) => {
            if (!user) return;
            setBusy(true);
            try {
              await transitionShipmentStatusAtomic({
                shipment,
                existingEvents: shipmentEvents,
                nextStatus,
                location,
                description,
                source: 'qr_scan',
                actorUid: user.uid,
                actorName: actorDisplayName,
                publishPublicTracking: trackingSettings?.autoPublishPublicTracking ?? true,
                notifyCtx,
              });
            } finally {
              setBusy(false);
            }
          }}
          onOpenShipmentDetail={(s) => setDetailShipmentId(s.id)}
        />
      ) : tab === 'deliveries' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex flex-wrap rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1 gap-1">
              {(
                [
                  { key: 'assignments', label: t('more.items.deliveries') },
                  { key: 'vehicles', label: t('logistics.vehiclesTab') },
                  { key: 'drivers', label: t('logistics.driversTab') },
                  { key: 'gps_devices', label: t('logistics.nx.subTabGpsDevices') },
                ] as const
              ).map((sub) => (
                <button
                  key={sub.key}
                  type="button"
                  onClick={() => selectTab('deliveries', sub.key)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                    fleetSubTab === sub.key
                      ? trackingTheme.activeTab
                      : 'text-slate-600 dark:text-slate-300 hover:bg-amber-50/70 dark:hover:bg-slate-800'
                  }`}
                >
                  {sub.key === 'gps_devices' && <Satellite className="w-3.5 h-3.5" />}
                  <span>{sub.label}</span>
                </button>
              ))}
            </div>

            {fleetSubTab === 'assignments' && fleetCapabilities.canDispatch ? (
              <button
                type="button"
                onClick={() => openAssignmentModal()}
                disabled={shipments.length === 0}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs disabled:opacity-50 ${trackingTheme.primaryBtn}`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t('logistics.nx.assignDeliveryBtn')}</span>
              </button>
            ) : fleetSubTab === 'vehicles' && fleetCapabilities.canManageFleet ? (
              <button
                type="button"
                onClick={() => openCreateModal('vehicle')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs ${trackingTheme.primaryBtn}`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t('logistics.addVehicle')}</span>
              </button>
            ) : fleetSubTab === 'drivers' && fleetCapabilities.canManageFleet ? (
              <button
                type="button"
                onClick={() => openCreateModal('driver')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs ${trackingTheme.primaryBtn}`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t('logistics.addDriver')}</span>
              </button>
            ) : null}
          </div>

          {fleetSubTab === 'gps_devices' ? (
            <Suspense fallback={<TableSkeleton rows={4} />}>
              <GpsDeviceGatewayPanel
                businessId={activeBusiness?.id || ''}
                providers={gpsProviders}
                devices={gpsDevices}
                vehicles={vehicles}
                geofences={geofences}
                securityLogs={securityAuditLogs}
                canManageDevices={fleetCapabilities.canManageDevices}
              />
            </Suspense>
          ) : fleetSubTab === 'assignments' ? (
            deliveryAssignments.length === 0 ? (
              <LogisticsEmpty text={t('logistics.nx.noAssignmentsYet')} />
            ) : (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
                <table className="w-full text-start border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <th className="py-3 px-4 text-start">{t('logistics.trackingCode')}</th>
                      <th className="py-3 px-4 text-start">{t('logistics.driversTab')}</th>
                      <th className="py-3 px-4 text-start">{t('common.date')}</th>
                      <th className="py-3 px-4 text-start">{t('logistics.nx.attemptsCol')}</th>
                      <th className="py-3 px-4 text-start">{t('common.status')}</th>
                      <th className="py-3 px-4 text-end">{t('common.actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {deliveryAssignments.map((a) => {
                      const linkedShipment = shipments.find((s) => s.id === a.shipmentId);
                      return (
                        <tr key={a.id}>
                          <td className="py-3 px-4 font-mono text-xs font-bold">{a.trackingCode}</td>
                          <td className="py-3 px-4 text-xs">
                            <div className="font-semibold">{a.driverName}</div>
                            {a.vehicleReg && <div className="text-slate-400">{a.vehicleReg}</div>}
                          </td>
                          <td className="py-3 px-4 text-xs">{fmtDate(a.scheduledWindowStart)}</td>
                          <td className="py-3 px-4 text-xs font-mono">
                            {a.attemptCount} {a.podCompleted ? '· POD ✓' : ''}
                          </td>
                          <td className="py-3 px-4 text-xs capitalize">{a.status.replace(/_/g, ' ')}</td>
                          <td className="py-3 px-4 text-end">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openAssignmentModal(a)}
                                className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-medium"
                              >
                                {t('common.edit')}
                              </button>
                              {linkedShipment && !isTerminalShipmentStatus(linkedShipment.status) && (
                                <button
                                  type="button"
                                  onClick={() => setPodModalShipment(linkedShipment)}
                                  className="px-2.5 py-1 rounded bg-emerald-700 text-white text-[11px] font-semibold"
                                >
                                  POD
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )
          ) : fleetSubTab === 'vehicles' ? (
            vehicles.length === 0 ? (
              <LogisticsEmpty text={t('common.noData')} />
            ) : (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
                <table className="w-full text-start border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <th className="py-3 px-4 text-start">{t('logistics.registration')}</th>
                      <th className="py-3 px-4 text-start">{t('logistics.vehicleType')}</th>
                      <th className="py-3 px-4 text-end">{t('logistics.capacityKg')}</th>
                      <th className="py-3 px-4 text-start">{t('common.status')}</th>
                      <th className="py-3 px-4 text-end">{t('common.actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                    {vehicles.map((v) => (
                      <tr key={v.id}>
                        <td className="py-3 px-4 font-mono font-semibold">{v.registration}</td>
                        <td className="py-3 px-4">{v.vehicleType}</td>
                        <td className="py-3 px-4 text-end tabular-nums">{fmtNum(v.capacityKg)} kg</td>
                        <td className="py-3 px-4">
                          <select
                            value={v.status}
                            disabled={busy}
                            onChange={(e) =>
                              void updateVehicleStatus(v, e.target.value as Vehicle['status'])
                            }
                            className="text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1"
                          >
                            <option value="available">{t('logistics.available')}</option>
                            <option value="in_transit">{t('logistics.in_transit')}</option>
                            <option value="maintenance">{t('logistics.maintenance')}</option>
                          </select>
                        </td>
                        <td className="py-3 px-4 text-end">
                          <button
                            type="button"
                            onClick={() => setDeleteTarget({ kind: 'vehicle', item: v })}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : drivers.length === 0 ? (
            <LogisticsEmpty text={t('common.noData')} />
          ) : (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
              <table className="w-full text-start border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="py-3 px-4 text-start">{t('auth.fullName')}</th>
                    <th className="py-3 px-4 text-start">{t('sales.customerPhone')}</th>
                    <th className="py-3 px-4 text-start">{t('logistics.licenseNo')}</th>
                    <th className="py-3 px-4 text-start">{t('logistics.nx.availabilityCol')}</th>
                    <th className="py-3 px-4 text-start">{t('logistics.nx.assignedShipmentsCol')}</th>
                    <th className="py-3 px-4 text-start">{t('common.status')}</th>
                    <th className="py-3 px-4 text-end">{t('common.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {drivers.map((d) => {
                    const assignedToDriver = shipments.filter(
                      (s) =>
                        (d.accountUid && s.assignedDriverUid === d.accountUid) ||
                        (d.driverEmail &&
                          s.assignedDriverEmail?.toLowerCase() === d.driverEmail.toLowerCase()) ||
                        s.driverName?.trim().toLowerCase() === d.fullName.trim().toLowerCase(),
                    );
                    const activeAssigned = assignedToDriver.filter(
                      (s) => !isTerminalShipmentStatus(s.status),
                    );
                    const isExpanded = expandedDriverId === d.id;
                    const availabilityLabel =
                      d.status === 'off_duty'
                        ? t('partners.inactive')
                        : activeAssigned.length > 0 || d.status === 'on_route'
                          ? t('logistics.nx.driverBusyCount', { count: activeAssigned.length })
                          : t('logistics.nx.driverAvailable');
                    const availabilityCls =
                      d.status === 'off_duty'
                        ? 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                        : activeAssigned.length > 0 || d.status === 'on_route'
                          ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                          : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800';

                    return (
                      <Fragment key={d.id}>
                        <tr>
                          <td className="py-3 px-4">
                            <div className="font-semibold">{d.fullName}</div>
                            {d.driverEmail && (
                              <div className="text-[11px] font-mono text-slate-500">
                                {d.driverEmail}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-slate-600 dark:text-slate-300">{d.phone}</td>
                          <td className="py-3 px-4 font-mono text-xs">{d.licenseNo}</td>
                          <td className="py-3 px-4">
                            <span
                              className={`inline-block px-2 py-0.5 rounded border text-[11px] font-semibold whitespace-nowrap ${availabilityCls}`}
                            >
                              {availabilityLabel}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-xs">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedDriverId(isExpanded ? null : d.id)
                              }
                              className="inline-flex items-center gap-1.5 font-mono font-semibold text-teal-700 dark:text-teal-400 hover:underline"
                            >
                              <span>
                                {activeAssigned.length} {t('logistics.nx.activeShort')} ·{' '}
                                {assignedToDriver.length} {t('common.total')}
                              </span>
                            </button>
                          </td>
                          <td className="py-3 px-4">
                            <select
                              value={d.status}
                              disabled={busy}
                              onChange={(e) =>
                                void updateDriverStatus(d, e.target.value as Driver['status'])
                              }
                              className="text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1"
                            >
                              <option value="active">{t('partners.active')}</option>
                              <option value="on_route">{t('logistics.in_transit')}</option>
                              <option value="off_duty">{t('partners.inactive')}</option>
                            </select>
                          </td>
                          <td className="py-3 px-4 text-end">
                            <div className="inline-flex items-center gap-1.5">
                              {shipments.length > 0 && d.status !== 'off_duty' && (
                                <button
                                  type="button"
                                  onClick={() => openAssignmentModal(undefined, d)}
                                  className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                                >
                                  {t('logistics.nx.assignShipmentShort')}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setDeleteTarget({ kind: 'driver', item: d })}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                        {isExpanded && (
                          <tr key={`${d.id}-expanded`} className="bg-slate-50/70 dark:bg-slate-950/60">
                            <td colSpan={7} className="px-4 py-3 text-xs">
                              {assignedToDriver.length === 0 ? (
                                <p className="text-slate-500">
                                  {t('logistics.nx.noDriverShipments')}
                                </p>
                              ) : (
                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                                  {assignedToDriver.map((s) => {
                                    const sMeta = getStatusMeta(s.status);
                                    return (
                                      <button
                                        key={s.id}
                                        type="button"
                                        onClick={() => setDetailShipmentId(s.id)}
                                        className="text-start p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-teal-600 space-y-0.5"
                                      >
                                        <div className="flex items-center justify-between gap-2">
                                          <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                                            {s.trackingCode}
                                          </span>
                                          <span className="text-[10px] font-semibold text-teal-700 dark:text-teal-400">
                                            {getLocalizedStatusLabel(sMeta, i18n.language)}
                                          </span>
                                        </div>
                                        <p className="text-slate-600 dark:text-slate-300 truncate">
                                          {s.origin} → {s.destination}
                                        </p>
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <CarrierAndSettingsPanel
          settings={trackingSettings}
          plans={trackingPlans}
          carriers={carriers}
          monthlyShipmentsCount={kpis.monthlyShipmentsCount}
          busy={busy}
          onSaveSettings={async (payload) => {
            if (!user || !activeBusiness) return;
            setBusy(true);
            try {
              await saveTrackingSettings({
                existing: trackingSettings,
                businessId: activeBusiness.id,
                ownerId: activeBusiness.ownerId,
                actorUid: user.uid,
                ...payload,
              });
            } finally {
              setBusy(false);
            }
          }}
          onSaveCarrier={async (payload) => {
            if (!user || !activeBusiness) return;
            setBusy(true);
            try {
              await saveCarrierIntegration({
                businessId: activeBusiness.id,
                ownerId: activeBusiness.ownerId,
                actorUid: user.uid,
                ...payload,
              });
            } finally {
              setBusy(false);
            }
          }}
          onDeleteCarrier={async (carrier) => {
            if (!user) return;
            setBusy(true);
            try {
              await deleteCarrierIntegration(carrier, user.uid);
            } finally {
              setBusy(false);
            }
          }}
        />
      )}

      {/* Create Shipment / Vehicle / Driver Modal */}
      {createModalKind && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl my-auto max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-display font-bold">
                {createModalKind === 'shipment'
                  ? t('logistics.addShipment')
                  : createModalKind === 'vehicle'
                    ? t('logistics.addVehicle')
                    : t('logistics.addDriver')}
              </h2>
              <button
                type="button"
                onClick={() => setCreateModalKind(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {formError && (
              <div className="mb-4 p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
                {formError}
              </div>
            )}

            {createModalKind === 'shipment' && (
              <form onSubmit={shpForm.handleSubmit(onCreateShipment)} className="space-y-3.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {t('logistics.nx.shipmentNameLabel')}
                    </label>
                    <input
                      type="text"
                      placeholder={t('logistics.nx.shipmentNamePlaceholder')}
                      {...shpForm.register('shipmentName')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('logistics.cargo')}</label>
                    <input
                      type="text"
                      {...shpForm.register('cargoDescription')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('logistics.origin')}</label>
                    <input
                      type="text"
                      {...shpForm.register('origin')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {t('logistics.destination')}
                    </label>
                    <input
                      type="text"
                      {...shpForm.register('destination')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                </div>

                {/* Private Sender & Recipient Details (Never leaked on public portal) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold uppercase text-slate-500">
                      {t('logistics.nx.senderDetails')}
                    </p>
                    <input
                      type="text"
                      placeholder={t('logistics.nx.senderNamePlaceholder')}
                      {...shpForm.register('senderName')}
                      className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                    <input
                      type="text"
                      placeholder={t('logistics.nx.senderPhonePlaceholder')}
                      {...shpForm.register('senderPhone')}
                      className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                    <input
                      type="text"
                      placeholder={t('logistics.nx.senderAddressPlaceholder')}
                      {...shpForm.register('senderAddress')}
                      className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold uppercase text-slate-500">
                      {t('logistics.nx.recipientDetails')}
                    </p>
                    <input
                      type="text"
                      placeholder={t('logistics.nx.recipientNamePlaceholder')}
                      {...shpForm.register('recipientName')}
                      className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                    <input
                      type="text"
                      placeholder={t('logistics.nx.recipientPhonePlaceholder')}
                      {...shpForm.register('recipientPhone')}
                      className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                    <input
                      type="text"
                      placeholder={t('logistics.nx.recipientAddressPlaceholder')}
                      {...shpForm.register('recipientAddress')}
                      className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                </div>

                {/* Dimensions & Weight */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('logistics.weightKg')}</label>
                    <input
                      type="number"
                      step="0.1"
                      {...shpForm.register('weightKg', { valueAsNumber: true })}
                      className="w-full px-2.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">L (cm)</label>
                    <input
                      type="number"
                      step="1"
                      {...shpForm.register('lengthCm', { valueAsNumber: true })}
                      className="w-full px-2.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">W (cm)</label>
                    <input
                      type="number"
                      step="1"
                      {...shpForm.register('widthCm', { valueAsNumber: true })}
                      className="w-full px-2.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">H (cm)</label>
                    <input
                      type="number"
                      step="1"
                      {...shpForm.register('heightCm', { valueAsNumber: true })}
                      className="w-full px-2.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                </div>

                {/* Coordinates */}
                <div className="space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <CoordinateFieldGroup
                      label={t('logistics.originCoords')}
                      latValue={createCoords.originLat}
                      lngValue={createCoords.originLng}
                      onLatChange={(val) => setCreateCoords((c) => ({ ...c, originLat: val }))}
                      onLngChange={(val) => setCreateCoords((c) => ({ ...c, originLng: val }))}
                      onPlaceNameSelected={(name) => {
                        if (!shpForm.getValues('origin').trim()) {
                          shpForm.setValue('origin', name.slice(0, 120));
                        }
                      }}
                    />
                    <CoordinateFieldGroup
                      label={t('logistics.destinationCoords')}
                      latValue={createCoords.destinationLat}
                      lngValue={createCoords.destinationLng}
                      onLatChange={(val) => setCreateCoords((c) => ({ ...c, destinationLat: val }))}
                      onLngChange={(val) => setCreateCoords((c) => ({ ...c, destinationLng: val }))}
                      onPlaceNameSelected={(name) => {
                        if (!shpForm.getValues('destination').trim()) {
                          shpForm.setValue('destination', name.slice(0, 120));
                        }
                      }}
                    />
                  </div>
                </div>

                {/* Fees & Dates */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {t('logistics.deliveryFee')}
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      {...shpForm.register('deliveryFee', { valueAsNumber: true })}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('common.date')}</label>
                    <input
                      type="date"
                      {...shpForm.register('scheduledDate')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {t('logistics.nx.etaLabel')}
                    </label>
                    <input
                      type="date"
                      {...shpForm.register('estimatedDeliveryDate')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                </div>

                {/* Carrier, Vehicle, Driver */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {t('logistics.nx.carrierName')}
                    </label>
                    <select
                      {...shpForm.register('carrierId')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="">Internal Fleet</option>
                      {carriers
                        .filter((c) => c.status === 'active')
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.carrierName}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {t('logistics.registration')}
                    </label>
                    <input
                      type="text"
                      list="logistics-vehicles-list"
                      {...shpForm.register('vehicleReg')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    <datalist id="logistics-vehicles-list">
                      {vehicles.map((v) => (
                        <option key={v.id} value={v.registration} />
                      ))}
                    </datalist>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {t('logistics.driversTab')}
                    </label>
                    <input
                      type="text"
                      list="logistics-drivers-list"
                      {...shpForm.register('driverName', {
                        onChange: (e) => {
                          const typed = String(e.target.value || '').trim().toLowerCase();
                          const match = drivers.find((d) => d.fullName.toLowerCase() === typed);
                          if (match?.driverEmail) {
                            shpForm.setValue('assignedDriverEmail', match.driverEmail);
                          }
                        },
                      })}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    <datalist id="logistics-drivers-list">
                      {drivers.map((d) => (
                        <option key={d.id} value={d.fullName} />
                      ))}
                    </datalist>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium mb-1">
                    {t('logistics.nx.assignDriverEmail')}
                  </label>
                  <input
                    type="email"
                    placeholder="driver@company.com"
                    {...shpForm.register('assignedDriverEmail')}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                  />
                </div>

                <label className="flex items-start gap-2 text-xs cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={createGpsConsent}
                    onChange={(e) => setCreateGpsConsent(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-teal-600"
                  />
                  <span className="text-slate-600 dark:text-slate-300">
                    {t('logistics.nx.gpsConsentLabel')}
                  </span>
                </label>

                <label className="flex items-start gap-2 text-xs cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={createWhatsappConsent}
                    onChange={(e) => setCreateWhatsappConsent(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-emerald-600"
                  />
                  <span className="text-slate-600 dark:text-slate-300">
                    {t('trackPublic.waConsentPrompt')}
                  </span>
                </label>

                <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <span className="text-[11px] font-mono text-slate-500">
                    {t('logistics.nx.createdDateLabel')}: {todayBizDate}
                  </span>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setCreateModalKind(null)}
                      className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs"
                    >
                      {t('common.cancel')}
                    </button>
                    <button
                      type="submit"
                      disabled={busy}
                      className={`px-4 py-2 rounded-lg text-xs disabled:opacity-50 ${trackingTheme.primaryBtn}`}
                    >
                      {busy ? '...' : t('common.save')}
                    </button>
                  </div>
                </div>
              </form>
            )}

            {createModalKind === 'vehicle' && (
              <form onSubmit={vehForm.handleSubmit(onCreateVehicle)} className="space-y-3">
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {t('logistics.registration')}
                  </label>
                  <input
                    type="text"
                    {...vehForm.register('registration')}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {t('logistics.vehicleType')}
                    </label>
                    <input
                      type="text"
                      {...vehForm.register('vehicleType')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {t('logistics.capacityKg')}
                    </label>
                    <input
                      type="number"
                      {...vehForm.register('capacityKg', { valueAsNumber: true })}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setCreateModalKind(null)}
                    className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className={`px-4 py-2 rounded-lg text-xs disabled:opacity-50 ${trackingTheme.primaryBtn}`}
                  >
                    {busy ? '...' : t('common.save')}
                  </button>
                </div>
              </form>
            )}

            {createModalKind === 'driver' && (
              <form onSubmit={drvForm.handleSubmit(onCreateDriver)} className="space-y-3">
                <div>
                  <label className="block text-xs font-medium mb-1">{t('auth.fullName')}</label>
                  <input
                    type="text"
                    {...drvForm.register('fullName')}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {t('sales.customerPhone')}
                    </label>
                    <input
                      type="text"
                      {...drvForm.register('phone')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {t('logistics.licenseNo')}
                    </label>
                    <input
                      type="text"
                      {...drvForm.register('licenseNo')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {t('logistics.nx.driverEmailLabel')}
                  </label>
                  <input
                    type="email"
                    placeholder="driver@company.com"
                    {...drvForm.register('driverEmail')}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setCreateModalKind(null)}
                    className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className={`px-4 py-2 rounded-lg text-xs disabled:opacity-50 ${trackingTheme.primaryBtn}`}
                  >
                    {busy ? '...' : t('common.save')}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Delivery Assignment Modal */}
      {assignModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-display font-bold flex items-center gap-2">
                <ClipboardList className="w-4 h-4 text-teal-600" />
                <span>{t('logistics.nx.assignDeliveryBtn')}</span>
              </h3>
              <button
                type="button"
                onClick={() => setAssignModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSaveAssignment(e)} className="space-y-3">
              <div>
                <label className="block text-xs font-medium mb-1">{t('logistics.trackingCode')}</label>
                <select
                  disabled={Boolean(editingAssignment)}
                  value={assignShipmentId}
                  onChange={(e) => setAssignShipmentId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
                >
                  {shipments.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.trackingCode} — {s.origin} → {s.destination}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">{t('logistics.driversTab')}</label>
                  <input
                    type="text"
                    required
                    list="logistics-drivers-list"
                    value={assignDriverName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setAssignDriverName(val);
                      const match = drivers.find(
                        (d) => d.fullName.toLowerCase() === val.trim().toLowerCase(),
                      );
                      if (match?.driverEmail) {
                        setAssignDriverEmail(match.driverEmail);
                      }
                    }}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">{t('logistics.registration')}</label>
                  <input
                    type="text"
                    list="logistics-vehicles-list"
                    value={assignVehicleReg}
                    onChange={(e) => setAssignVehicleReg(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">
                  {t('logistics.nx.assignDriverEmail')}
                </label>
                <input
                  type="email"
                  placeholder="driver@company.com"
                  value={assignDriverEmail}
                  onChange={(e) => setAssignDriverEmail(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">{t('common.date')}</label>
                  <input
                    type="date"
                    required
                    value={assignWindowStart}
                    onChange={(e) => setAssignWindowStart(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">{t('common.status')}</label>
                  <select
                    value={assignStatus}
                    onChange={(e) => setAssignStatus(e.target.value as DeliveryAssignmentStatus)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="scheduled">{t('uiLabels.statusScheduled')}</option>
                    <option value="dispatched">{t('uiLabels.statusDispatched')}</option>
                    <option value="out_for_delivery">{t('uiLabels.statusOutForDelivery')}</option>
                    <option value="attempted">{t('uiLabels.statusAttempted')}</option>
                    <option value="delivered">{t('uiLabels.statusDelivered')}</option>
                    <option value="failed">{t('uiLabels.statusFailed')}</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">{t('common.notes')}</label>
                <input
                  type="text"
                  value={assignNotes}
                  onChange={(e) => setAssignNotes(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAssignModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className={`px-4 py-2 rounded-lg text-xs disabled:opacity-50 ${trackingTheme.primaryBtn}`}
                >
                  {busy ? '...' : t('common.save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Route Coordinates Modal */}
      {coordModalShipment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl my-auto max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 className="text-base font-display font-bold">
                  {t('logistics.editCoordinates')} — {coordModalShipment.trackingCode}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {coordModalShipment.origin} → {coordModalShipment.destination}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCoordModalShipment(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {coordError && (
              <div className="mb-3 p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
                {coordError}
              </div>
            )}

            <form onSubmit={(e) => void handleSaveEditCoords(e)} className="space-y-3">
              <CoordinateFieldGroup
                label={t('logistics.originCoords')}
                latValue={editCoords.originLat}
                lngValue={editCoords.originLng}
                onLatChange={(val) => setEditCoords((c) => ({ ...c, originLat: val }))}
                onLngChange={(val) => setEditCoords((c) => ({ ...c, originLng: val }))}
              />
              <CoordinateFieldGroup
                label={t('logistics.destinationCoords')}
                latValue={editCoords.destinationLat}
                lngValue={editCoords.destinationLng}
                onLatChange={(val) => setEditCoords((c) => ({ ...c, destinationLat: val }))}
                onLngChange={(val) => setEditCoords((c) => ({ ...c, destinationLng: val }))}
              />
              <CoordinateFieldGroup
                label={t('logistics.currentCoords')}
                latValue={editCoords.currentLat}
                lngValue={editCoords.currentLng}
                onLatChange={(val) => setEditCoords((c) => ({ ...c, currentLat: val }))}
                onLngChange={(val) => setEditCoords((c) => ({ ...c, currentLng: val }))}
                allowGpsCapture
                gpsLabel={t('logistics.useCurrentGps')}
              />
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCoordModalShipment(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className={`px-4 py-2 rounded-lg text-xs disabled:opacity-50 ${trackingTheme.primaryBtn}`}
                >
                  {busy ? '...' : t('common.save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Detail Timeline Drawer */}
      {detailShipment && (
        <ShipmentDetailDrawer
          shipment={detailShipment}
          events={shipmentEvents}
          drivers={drivers}
          busy={busy}
          staleThresholdSec={trackingSettings?.gpsStaleThresholdSec}
          gpsIntervalSec={trackingSettings?.defaultGpsIntervalSec}
          fmtMoney={fmtMoney}
          fmtDate={fmtDate}
          onClose={() => setDetailShipmentId(null)}
          onOpenQr={(s) => setQrModalShipment(s)}
          onOpenPod={(s) => setPodModalShipment(s)}
          onFocusMap={focusShipmentOnMap}
          onSyncPublic={async (s) => {
            setBusy(true);
            try {
              await syncShipmentPublicRecord(s, shipmentEvents);
            } finally {
              setBusy(false);
            }
          }}
          onAssignDriver={async (params) => {
            if (!user) return;
            setPageError(null);
            setBusy(true);
            try {
              await updateShipmentDriverAssignmentAtomic({
                ...params,
                linkedAssignments: deliveryAssignments.filter(
                  (a) => a.shipmentId === params.shipment.id,
                ),
                actorUid: user.uid,
                notifyCtx,
              });
            } catch (err) {
              setPageError(getFriendlyErrorMessage(err));
            } finally {
              setBusy(false);
            }
          }}
          onCancelShipment={async ({ shipment, reason }) => {
            if (!user) return;
            setPageError(null);
            setBusy(true);
            try {
              await cancelShipmentAtomic({
                shipment,
                existingEvents: shipmentEvents,
                reason,
                actorUid: user.uid,
                actorName: actorDisplayName,
                publishPublicTracking: trackingSettings?.autoPublishPublicTracking ?? true,
                notifyCtx,
              });
            } catch (err) {
              setPageError(getFriendlyErrorMessage(err));
            } finally {
              setBusy(false);
            }
          }}
          onTransitionStatus={async ({ shipment, nextStatus, location, description }) => {
            if (!user) return;
            setBusy(true);
            try {
              await transitionShipmentStatusAtomic({
                shipment,
                existingEvents: shipmentEvents,
                nextStatus,
                location,
                description,
                source: 'manual',
                actorUid: user.uid,
                actorName: actorDisplayName,
                publishPublicTracking: trackingSettings?.autoPublishPublicTracking ?? true,
                notifyCtx,
              });
            } finally {
              setBusy(false);
            }
          }}
          onRecordGpsPing={async ({
            shipment,
            latitude,
            longitude,
            accuracyMeters,
            locationNote,
            gpsConsentGranted,
          }) => {
            if (!user) return;
            await recordConsentedGpsPingAtomic({
              shipment,
              existingEvents: shipmentEvents,
              latitude,
              longitude,
              accuracyMeters,
              locationNote,
              actorUid: user.uid,
              actorName: actorDisplayName,
              gpsConsentGranted,
              publishPublicTracking: trackingSettings?.autoPublishPublicTracking ?? true,
            });
          }}
          onToggleLiveGps={async ({ shipment, liveGpsEnabled, gpsConsentGranted }) => {
            if (!user) return;
            await toggleLiveGpsTracking({
              shipment,
              existingEvents: shipmentEvents,
              liveGpsEnabled,
              gpsConsentGranted,
              actorUid: user.uid,
            });
          }}
        />
      )}

      {/* QR Label Modal */}
      {qrModalShipment && (
        <ShipmentQrModal shipment={qrModalShipment} onClose={() => setQrModalShipment(null)} />
      )}

      {/* Proof of Delivery Modal */}
      {podModalShipment && (
        <ProofOfDeliveryModal
          shipment={podModalShipment}
          busy={busy}
          onClose={() => setPodModalShipment(null)}
          onSubmit={async (payload) => {
            if (!user) return;
            setBusy(true);
            try {
              await completeProofOfDeliveryAtomic({
                shipment: podModalShipment,
                existingEvents: shipmentEvents,
                linkedAssignments: deliveryAssignments.filter(
                  (a) => a.shipmentId === podModalShipment.id,
                ),
                confirmedByName: payload.confirmedByName,
                location: payload.location,
                notes: payload.notes,
                signatureDataUrl: payload.signatureDataUrl,
                photoDataUrl: payload.photoDataUrl,
                photoConsentGranted: payload.photoConsentGranted,
                actorUid: user.uid,
                actorName: actorDisplayName,
                notifyCtx,
              });
              setPodModalShipment(null);
            } finally {
              setBusy(false);
            }
          }}
        />
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={t('common.delete')}
        description={t('common.confirmDelete')}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        busy={busy}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleDelete()}
      />

      <WhatsAppDispatchModal
        open={Boolean(trackCommConfig)}
        config={trackCommConfig}
        onClose={() => setTrackCommConfig(null)}
      />
    </div>
  );
}

function LogisticsEmpty({ text }: { text: string }) {
  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center">
      <Truck className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto mb-2" />
      <p className="text-sm text-slate-500">{text}</p>
    </div>
  );
}
