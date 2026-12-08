import {
  collection,
  deleteField,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { generateEntityId, roundCurrency } from '../lib/format';
import {
  computeSha256Hex,
  deriveVehicleOperationalStatus,
} from '../../shared/nexoraTrackEngine';
import type {
  CompanyBranch,
  CustomerDeliveryConfirmation,
  FleetFuelExpense,
  MaintenanceReminder,
  PublicShipmentRecord,
  Shipment,
  SupportedCurrency,
  Vehicle,
  VehicleTrip,
} from '../types/domain';

function clampStr(val: string | undefined | null, max: number): string {
  return (val || '').trim().slice(0, max);
}

function cleanEmail(val: string | undefined | null): string {
  return clampStr(val, 254).toLowerCase();
}

function isValidLatLng(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

// ---------------------------------------------------------------------------
// Subscriptions: Fleet Trips, Fuel, Maintenance, Branches
// ---------------------------------------------------------------------------

export function subscribeVehicleTrips(
  _ownerId: string,
  businessId: string,
  onData: (items: VehicleTrip[]) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'vehicle_trips'),
    where('businessId', '==', businessId),
    limit(200),
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as VehicleTrip)
        .sort((a, b) => (b.startedAtIso || b.tripCode || '').localeCompare(a.startedAtIso || a.tripCode || ''));
      onData(items);
    },
    (err) => {
      console.warn('vehicle_trips subscription warning:', err);
      onData([]);
    },
  );
}

export function subscribeDriverTrips(
  uid: string,
  email: string | null | undefined,
  onData: (items: VehicleTrip[]) => void,
): Unsubscribe {
  const byUidMap = new Map<string, VehicleTrip>();
  const byEmailMap = new Map<string, VehicleTrip>();
  const byWorkspaceMap = new Map<string, VehicleTrip>();
  const normalizedEmail = cleanEmail(email);

  const emitMerged = () => {
    const merged = new Map<string, VehicleTrip>();
    for (const [id, item] of byUidMap) merged.set(id, item);
    for (const [id, item] of byEmailMap) merged.set(id, item);
    for (const [id, item] of byWorkspaceMap) merged.set(id, item);
    onData(
      Array.from(merged.values()).sort((a, b) =>
        (b.startedAtIso || b.tripCode || '').localeCompare(a.startedAtIso || a.tripCode || ''),
      ),
    );
  };

  const unsubs: Unsubscribe[] = [];
  if (uid) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'vehicle_trips'), where('assignedDriverUid', '==', uid), limit(100)),
        (snap) => {
          byUidMap.clear();
          snap.docs.forEach((d) => byUidMap.set(d.id, d.data() as VehicleTrip));
          emitMerged();
        },
        (err) => console.warn('driver vehicle_trips (uid) warning:', err),
      ),
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'vehicle_trips'), where('businessId', '==', `transporter_${uid}`), limit(100)),
        (snap) => {
          byWorkspaceMap.clear();
          snap.docs.forEach((d) => byWorkspaceMap.set(d.id, d.data() as VehicleTrip));
          emitMerged();
        },
        (err) => console.warn('driver vehicle_trips (workspace) warning:', err),
      ),
    );
  }
  if (normalizedEmail) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'vehicle_trips'), where('assignedDriverEmail', '==', normalizedEmail), limit(100)),
        (snap) => {
          byEmailMap.clear();
          snap.docs.forEach((d) => byEmailMap.set(d.id, d.data() as VehicleTrip));
          emitMerged();
        },
        (err) => console.warn('driver vehicle_trips (email) warning:', err),
      ),
    );
  }
  return () => {
    unsubs.forEach((u) => u());
  };
}

export function subscribeFleetFuelExpenses(
  _ownerId: string,
  businessId: string,
  onData: (items: FleetFuelExpense[]) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'fleet_fuel_expenses'),
    where('businessId', '==', businessId),
    limit(200),
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as FleetFuelExpense)
        .sort((a, b) => (b.fuelDate || '').localeCompare(a.fuelDate || ''));
      onData(items);
    },
    (err) => {
      console.warn('fleet_fuel_expenses subscription warning:', err);
      onData([]);
    },
  );
}

export function subscribeMaintenanceReminders(
  _ownerId: string,
  businessId: string,
  onData: (items: MaintenanceReminder[]) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'maintenance_reminders'),
    where('businessId', '==', businessId),
    limit(200),
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as MaintenanceReminder)
        .sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || ''));
      onData(items);
    },
    (err) => {
      console.warn('maintenance_reminders subscription warning:', err);
      onData([]);
    },
  );
}

export function subscribeCompanyBranches(
  _ownerId: string,
  businessId: string,
  onData: (items: CompanyBranch[]) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'company_branches'),
    where('businessId', '==', businessId),
    limit(100),
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as CompanyBranch)
        .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.name.localeCompare(b.name));
      onData(items);
    },
    (err) => {
      console.warn('company_branches subscription warning:', err);
      onData([]);
    },
  );
}

// ---------------------------------------------------------------------------
// Vehicle Trips (Start / End / GPS Consent Lifecycle)
// ---------------------------------------------------------------------------

export async function createVehicleTripAtomic(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  vehicle: Vehicle;
  driverName: string;
  driverId?: string;
  assignedDriverUid?: string;
  assignedDriverEmail?: string;
  shipmentIds: string[];
  origin: string;
  destination: string;
  branchId?: string;
  branchName?: string;
  startOdometerKm?: number;
  notes?: string;
}): Promise<string> {
  const id = generateEntityId('trp');
  const logId = generateEntityId('log');
  const tripCode = `TRP-${new Date().getFullYear()}-${id.slice(-5).toUpperCase()}`;
  const cleanShipmentIds = Array.from(new Set(params.shipmentIds.map((s) => clampStr(s, 128)).filter(Boolean))).slice(0, 50);

  const batch = writeBatch(db);
  const payload: Record<string, unknown> = {
    id,
    businessId: params.businessId,
    ownerId: params.ownerId,
    createdBy: params.actorUid,
    tripCode,
    vehicleId: params.vehicle.id,
    vehicleReg: clampStr(params.vehicle.registration, 40),
    driverName: clampStr(params.driverName, 120),
    shipmentIds: cleanShipmentIds,
    origin: clampStr(params.origin, 120),
    destination: clampStr(params.destination, 120),
    status: 'scheduled',
    gpsConsentGranted: false,
    liveGpsActive: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (clampStr(params.driverId, 128)) payload.driverId = clampStr(params.driverId, 128);
  if (clampStr(params.assignedDriverUid, 128)) payload.assignedDriverUid = clampStr(params.assignedDriverUid, 128);
  if (cleanEmail(params.assignedDriverEmail)) payload.assignedDriverEmail = cleanEmail(params.assignedDriverEmail);
  if (clampStr(params.branchId, 128)) payload.branchId = clampStr(params.branchId, 128);
  if (clampStr(params.branchName, 120)) payload.branchName = clampStr(params.branchName, 120);
  if (typeof params.startOdometerKm === 'number' && Number.isFinite(params.startOdometerKm) && params.startOdometerKm >= 0) {
    payload.startOdometerKm = Math.round(params.startOdometerKm);
  }
  if (clampStr(params.notes, 400)) payload.notes = clampStr(params.notes, 400);

  batch.set(doc(db, 'vehicle_trips', id), payload);
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: params.businessId,
    ownerId: params.ownerId,
    actorUid: params.actorUid,
    action: 'VEHICLE_TRIP_CREATED',
    entityType: 'vehicle_trip',
    entityId: id,
    details: clampStr(`Trip ${tripCode} for ${params.vehicle.registration} (${params.origin} -> ${params.destination})`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `vehicle_trips/${id}`);
  }
}

export async function startVehicleTripAtomic(params: {
  trip: VehicleTrip;
  actorUid: string;
  gpsConsentGranted: boolean;
  latitude?: number;
  longitude?: number;
  speedKmh?: number;
  accuracyMeters?: number;
  startOdometerKm?: number;
}): Promise<void> {
  if (!params.gpsConsentGranted) {
    throw new Error('Explicit driver/operator GPS location consent is required before starting a trip.');
  }
  if (params.trip.status === 'completed' || params.trip.status === 'cancelled') {
    throw new Error('Completed or cancelled trips cannot be started.');
  }

  const nowIso = new Date().toISOString();
  const hasGps = isValidLatLng(params.latitude, params.longitude);
  const safeSpeed =
    hasGps && typeof params.speedKmh === 'number' && Number.isFinite(params.speedKmh)
      ? Math.max(0, Math.min(250, Math.round(params.speedKmh * 10) / 10))
      : undefined;
  const safeAccuracy =
    hasGps && typeof params.accuracyMeters === 'number' && Number.isFinite(params.accuracyMeters)
      ? Math.max(0, Math.min(100000, Math.round(params.accuracyMeters)))
      : undefined;

  const opStatus = deriveVehicleOperationalStatus({
    liveGpsEnabled: true,
    gpsConsentGranted: true,
    lastGpsUpdateAt: hasGps ? nowIso : params.trip.lastGpsUpdateAt,
    speedKmh: safeSpeed,
  });

  const batch = writeBatch(db);
  const tripUpdate: Record<string, unknown> = {
    status: 'active',
    gpsConsentGranted: true,
    liveGpsActive: true,
    startedAtIso: params.trip.startedAtIso || nowIso,
    updatedAt: serverTimestamp(),
  };
  if (hasGps) {
    tripUpdate.currentLat = Number((params.latitude as number).toFixed(6));
    tripUpdate.currentLng = Number((params.longitude as number).toFixed(6));
    tripUpdate.lastGpsUpdateAt = nowIso;
    if (safeSpeed !== undefined) tripUpdate.lastSpeedKmh = safeSpeed;
  }
  if (
    typeof params.startOdometerKm === 'number' &&
    Number.isFinite(params.startOdometerKm) &&
    params.startOdometerKm >= 0
  ) {
    tripUpdate.startOdometerKm = Math.round(params.startOdometerKm);
  }
  batch.update(doc(db, 'vehicle_trips', params.trip.id), tripUpdate);

  const vehicleUpdate: Record<string, unknown> = {
    status: 'in_transit',
    operationalStatus: opStatus,
    activeTripId: params.trip.id,
    updatedAt: serverTimestamp(),
  };
  if (hasGps) {
    vehicleUpdate.currentLat = Number((params.latitude as number).toFixed(6));
    vehicleUpdate.currentLng = Number((params.longitude as number).toFixed(6));
    vehicleUpdate.lastGpsUpdateAt = nowIso;
    if (safeSpeed !== undefined) vehicleUpdate.lastSpeedKmh = safeSpeed;
    if (safeAccuracy !== undefined) vehicleUpdate.gpsAccuracyMeters = safeAccuracy;
  }
  batch.update(doc(db, 'vehicles', params.trip.vehicleId), vehicleUpdate);

  if (params.actorUid === params.trip.ownerId) {
    const logId = generateEntityId('log');
    batch.set(doc(db, 'audit_logs', logId), {
      id: logId,
      businessId: params.trip.businessId,
      ownerId: params.trip.ownerId,
      actorUid: params.actorUid,
      action: 'VEHICLE_TRIP_STARTED',
      entityType: 'vehicle_trip',
      entityId: params.trip.id,
      details: clampStr(`Started trip ${params.trip.tripCode} (${params.trip.vehicleReg})`, 500),
      createdAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `vehicle_trips/${params.trip.id}`);
  }
}

export async function endVehicleTripAtomic(params: {
  trip: VehicleTrip;
  actorUid: string;
  endOdometerKm?: number;
  notes?: string;
}): Promise<void> {
  if (params.trip.status === 'completed' || params.trip.status === 'cancelled') {
    return;
  }
  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);

  const tripUpdate: Record<string, unknown> = {
    status: 'completed',
    liveGpsActive: false,
    endedAtIso: nowIso,
    updatedAt: serverTimestamp(),
  };
  if (
    typeof params.endOdometerKm === 'number' &&
    Number.isFinite(params.endOdometerKm) &&
    params.endOdometerKm >= 0
  ) {
    tripUpdate.endOdometerKm = Math.round(params.endOdometerKm);
  }
  if (clampStr(params.notes, 400)) {
    tripUpdate.notes = clampStr(params.notes, 400);
  }
  batch.update(doc(db, 'vehicle_trips', params.trip.id), tripUpdate);

  const vehicleUpdate: Record<string, unknown> = {
    status: 'available',
    operationalStatus: 'arrived',
    activeTripId: deleteField(),
    updatedAt: serverTimestamp(),
  };
  if (
    typeof params.endOdometerKm === 'number' &&
    Number.isFinite(params.endOdometerKm) &&
    params.endOdometerKm >= 0
  ) {
    vehicleUpdate.odometerKm = Math.round(params.endOdometerKm);
  }
  batch.update(doc(db, 'vehicles', params.trip.vehicleId), vehicleUpdate);

  if (params.actorUid === params.trip.ownerId) {
    const logId = generateEntityId('log');
    batch.set(doc(db, 'audit_logs', logId), {
      id: logId,
      businessId: params.trip.businessId,
      ownerId: params.trip.ownerId,
      actorUid: params.actorUid,
      action: 'VEHICLE_TRIP_ENDED',
      entityType: 'vehicle_trip',
      entityId: params.trip.id,
      details: clampStr(`Ended trip ${params.trip.tripCode} (${params.trip.vehicleReg})`, 500),
      createdAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `vehicle_trips/${params.trip.id}`);
  }
}

// ---------------------------------------------------------------------------
// Fuel Expenses
// ---------------------------------------------------------------------------

export async function createFleetFuelExpenseAtomic(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  vehicle: Vehicle;
  tripId?: string;
  driverName?: string;
  liters: number;
  totalCost: number;
  currency?: SupportedCurrency;
  odometerKm?: number;
  fuelDate: string;
  stationName?: string;
  notes?: string;
}): Promise<string> {
  const id = generateEntityId('fuel');
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  const payload: Record<string, unknown> = {
    id,
    businessId: params.businessId,
    ownerId: params.ownerId,
    createdBy: params.actorUid,
    vehicleId: params.vehicle.id,
    vehicleReg: clampStr(params.vehicle.registration, 40),
    liters: Math.max(0.1, roundCurrency(params.liters)),
    totalCost: Math.max(0, roundCurrency(params.totalCost)),
    fuelDate: clampStr(params.fuelDate, 32),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (clampStr(params.tripId, 128)) payload.tripId = clampStr(params.tripId, 128);
  if (clampStr(params.driverName, 120)) payload.driverName = clampStr(params.driverName, 120);
  if (params.currency) payload.currency = params.currency;
  if (typeof params.odometerKm === 'number' && Number.isFinite(params.odometerKm) && params.odometerKm >= 0) {
    payload.odometerKm = Math.round(params.odometerKm);
  }
  if (clampStr(params.stationName, 120)) payload.stationName = clampStr(params.stationName, 120);
  if (clampStr(params.notes, 300)) payload.notes = clampStr(params.notes, 300);

  batch.set(doc(db, 'fleet_fuel_expenses', id), payload);
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: params.businessId,
    ownerId: params.ownerId,
    actorUid: params.actorUid,
    action: 'FLEET_FUEL_LOGGED',
    entityType: 'fleet_fuel_expense',
    entityId: id,
    details: clampStr(`Fuel ${params.liters}L for ${params.vehicle.registration}`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `fleet_fuel_expenses/${id}`);
  }
}

export async function deleteFleetFuelExpenseAtomic(item: FleetFuelExpense, actorUid: string): Promise<void> {
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  batch.delete(doc(db, 'fleet_fuel_expenses', item.id));
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: item.businessId,
    ownerId: item.ownerId,
    actorUid,
    action: 'FLEET_FUEL_DELETED',
    entityType: 'fleet_fuel_expense',
    entityId: item.id,
    details: clampStr(`Deleted fuel log ${item.vehicleReg} (${item.fuelDate})`, 500),
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `fleet_fuel_expenses/${item.id}`);
  }
}

// ---------------------------------------------------------------------------
// Maintenance Reminders
// ---------------------------------------------------------------------------

export async function createMaintenanceReminderAtomic(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  vehicle: Vehicle;
  title: string;
  maintenanceType: MaintenanceReminder['maintenanceType'];
  dueDate: string;
  dueOdometerKm?: number;
  estimatedCost?: number;
  currency?: SupportedCurrency;
  notes?: string;
}): Promise<string> {
  const id = generateEntityId('mnt');
  const logId = generateEntityId('log');
  const today = new Date().toISOString().slice(0, 10);
  const diffDays = Math.ceil((Date.parse(params.dueDate) - Date.parse(today)) / 86_400_000);
  const initialStatus: MaintenanceReminder['status'] =
    diffDays < 0 ? 'overdue' : diffDays <= 7 ? 'due_soon' : 'scheduled';

  const batch = writeBatch(db);
  const payload: Record<string, unknown> = {
    id,
    businessId: params.businessId,
    ownerId: params.ownerId,
    createdBy: params.actorUid,
    vehicleId: params.vehicle.id,
    vehicleReg: clampStr(params.vehicle.registration, 40),
    title: clampStr(params.title, 140),
    maintenanceType: params.maintenanceType,
    dueDate: clampStr(params.dueDate, 32),
    status: initialStatus,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (typeof params.dueOdometerKm === 'number' && Number.isFinite(params.dueOdometerKm) && params.dueOdometerKm >= 0) {
    payload.dueOdometerKm = Math.round(params.dueOdometerKm);
  }
  if (typeof params.estimatedCost === 'number' && Number.isFinite(params.estimatedCost) && params.estimatedCost >= 0) {
    payload.estimatedCost = roundCurrency(params.estimatedCost);
  }
  if (params.currency) payload.currency = params.currency;
  if (clampStr(params.notes, 400)) payload.notes = clampStr(params.notes, 400);

  batch.set(doc(db, 'maintenance_reminders', id), payload);
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: params.businessId,
    ownerId: params.ownerId,
    actorUid: params.actorUid,
    action: 'MAINTENANCE_SCHEDULED',
    entityType: 'maintenance_reminder',
    entityId: id,
    details: clampStr(`${params.vehicle.registration}: ${params.title} due ${params.dueDate}`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `maintenance_reminders/${id}`);
  }
}

export async function markMaintenanceCompletedAtomic(
  reminder: MaintenanceReminder,
  actorUid: string,
): Promise<void> {
  const nowIso = new Date().toISOString();
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  batch.update(doc(db, 'maintenance_reminders', reminder.id), {
    status: 'completed',
    completedAtIso: nowIso,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: reminder.businessId,
    ownerId: reminder.ownerId,
    actorUid,
    action: 'MAINTENANCE_COMPLETED',
    entityType: 'maintenance_reminder',
    entityId: reminder.id,
    details: clampStr(`Completed maintenance: ${reminder.vehicleReg} - ${reminder.title}`, 500),
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `maintenance_reminders/${reminder.id}`);
  }
}

export async function deleteMaintenanceReminderAtomic(
  reminder: MaintenanceReminder,
  actorUid: string,
): Promise<void> {
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  batch.delete(doc(db, 'maintenance_reminders', reminder.id));
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: reminder.businessId,
    ownerId: reminder.ownerId,
    actorUid,
    action: 'MAINTENANCE_DELETED',
    entityType: 'maintenance_reminder',
    entityId: reminder.id,
    details: clampStr(`Removed maintenance ${reminder.vehicleReg} - ${reminder.title}`, 500),
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `maintenance_reminders/${reminder.id}`);
  }
}

// ---------------------------------------------------------------------------
// Commercial Platform: Company Branches
// ---------------------------------------------------------------------------

export async function createCompanyBranchAtomic(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  name: string;
  code: string;
  city: string;
  country: string;
  address?: string;
  managerName?: string;
  phone?: string;
  isPrimary?: boolean;
}): Promise<string> {
  const id = generateEntityId('brn');
  const logId = generateEntityId('log');
  const cleanCode = clampStr(params.code.toUpperCase().replace(/[^A-Z0-9_-]/g, ''), 20) || 'HQ';
  const batch = writeBatch(db);
  const payload: Record<string, unknown> = {
    id,
    businessId: params.businessId,
    ownerId: params.ownerId,
    createdBy: params.actorUid,
    name: clampStr(params.name, 120),
    code: cleanCode,
    city: clampStr(params.city, 100),
    country: clampStr(params.country, 80),
    isPrimary: Boolean(params.isPrimary),
    status: 'active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (clampStr(params.address, 200)) payload.address = clampStr(params.address, 200);
  if (clampStr(params.managerName, 120)) payload.managerName = clampStr(params.managerName, 120);
  if (clampStr(params.phone, 40)) payload.phone = clampStr(params.phone, 40);

  batch.set(doc(db, 'company_branches', id), payload);
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: params.businessId,
    ownerId: params.ownerId,
    actorUid: params.actorUid,
    action: 'BRANCH_CREATED',
    entityType: 'company_branch',
    entityId: id,
    details: clampStr(`Created branch ${params.name} [${cleanCode}] in ${params.city}`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `company_branches/${id}`);
  }
}

export async function deleteCompanyBranchAtomic(
  branch: CompanyBranch,
  actorUid: string,
): Promise<void> {
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  batch.delete(doc(db, 'company_branches', branch.id));
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: branch.businessId,
    ownerId: branch.ownerId,
    actorUid,
    action: 'BRANCH_DELETED',
    entityType: 'company_branch',
    entityId: branch.id,
    details: clampStr(`Deleted branch ${branch.name} [${branch.code}]`, 500),
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `company_branches/${branch.id}`);
  }
}

// ---------------------------------------------------------------------------
// Customer Recipient Delivery Confirmation (Zero PII leak)
// ---------------------------------------------------------------------------

export async function getCustomerConfirmationByTrackingCode(
  trackingCode: string,
): Promise<CustomerDeliveryConfirmation | null> {
  const cleanCode = trackingCode.trim().toUpperCase();
  if (!cleanCode) return null;
  const snap = await getDoc(doc(db, 'customer_confirmations', cleanCode));
  if (!snap.exists()) return null;
  return snap.data() as CustomerDeliveryConfirmation;
}

export async function confirmCustomerDeliveryAtomic(params: {
  publicRecord: PublicShipmentRecord;
  actorUid: string;
  pin?: string;
  confirmationNote?: string;
}): Promise<CustomerDeliveryConfirmation> {
  const trackingCodeUpper = params.publicRecord.trackingCode.trim().toUpperCase();
  const cleanPin = clampStr(params.pin || '', 32);
  const confirmPinHash = cleanPin
    ? await computeSha256Hex(`${trackingCodeUpper}:${cleanPin}`)
    : undefined;
  const nowIso = new Date().toISOString();

  const confirmation: CustomerDeliveryConfirmation = {
    id: trackingCodeUpper,
    trackingCode: trackingCodeUpper,
    shipmentId: params.publicRecord.shipmentId,
    confirmedByUid: params.actorUid,
    confirmedAtIso: nowIso,
    ...(clampStr(params.confirmationNote, 300)
      ? { confirmationNote: clampStr(params.confirmationNote, 300) }
      : {}),
    ...(confirmPinHash ? { confirmPinHash } : {}),
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'customer_confirmations', trackingCodeUpper), {
    ...confirmation,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return confirmation;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `customer_confirmations/${trackingCodeUpper}`);
  }
}
