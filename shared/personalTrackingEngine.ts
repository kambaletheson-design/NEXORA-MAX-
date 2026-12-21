import type {
  FleetRbacRole,
  GpsDistanceUnit,
  Shipment,
  ShipmentParticipant,
  TrackingInvite,
  TrackingPermission,
} from '../src/types/domain.js';
import { canCollectDriverGps } from './driverGpsConsent.js';

export interface CountryDialOption {
  code: string;
  name: string;
  dialCode: string;
}

export const COUNTRY_DIAL_CODES: readonly CountryDialOption[] = [
  { code: 'TZ', name: 'Tanzania', dialCode: '+255' },
  { code: 'KE', name: 'Kenya', dialCode: '+254' },
  { code: 'UG', name: 'Uganda', dialCode: '+256' },
  { code: 'RW', name: 'Rwanda', dialCode: '+250' },
  { code: 'BI', name: 'Burundi', dialCode: '+257' },
  { code: 'CD', name: 'DR Congo', dialCode: '+243' },
  { code: 'ZM', name: 'Zambia', dialCode: '+260' },
  { code: 'MW', name: 'Malawi', dialCode: '+265' },
  { code: 'ZA', name: 'South Africa', dialCode: '+27' },
  { code: 'NG', name: 'Nigeria', dialCode: '+234' },
  { code: 'GH', name: 'Ghana', dialCode: '+233' },
  { code: 'ET', name: 'Ethiopia', dialCode: '+251' },
  { code: 'AE', name: 'UAE', dialCode: '+971' },
  { code: 'SA', name: 'Saudi Arabia', dialCode: '+966' },
  { code: 'GB', name: 'United Kingdom', dialCode: '+44' },
  { code: 'US', name: 'United States / Canada', dialCode: '+1' },
  { code: 'FR', name: 'France', dialCode: '+33' },
  { code: 'DE', name: 'Germany', dialCode: '+49' },
  { code: 'CN', name: 'China', dialCode: '+86' },
  { code: 'IN', name: 'India', dialCode: '+91' },
];

export const DEFAULT_ACCESS_TOKEN_TTL_HOURS = 168; // 7 days

export function formatInternationalPhone(dialCode: string, localOrFullPhone: string): string {
  const cleanPhone = localOrFullPhone.trim().replace(/\s+/g, '');
  if (!cleanPhone) return '';
  if (cleanPhone.startsWith('+')) return cleanPhone;
  const cleanDial = dialCode.trim().startsWith('+') ? dialCode.trim() : `+${dialCode.trim()}`;
  const stripped = cleanPhone.replace(/^0+/, '');
  return `${cleanDial}${stripped}`;
}

export function detectDefaultDialCode(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    if (tz.includes('Dar_es_Salaam')) return '+255';
    if (tz.includes('Nairobi')) return '+254';
    if (tz.includes('Kampala')) return '+256';
    if (tz.includes('Kigali')) return '+250';
    if (tz.includes('Bujumbura')) return '+257';
    if (tz.includes('Kinshasa') || tz.includes('Lubumbashi')) return '+243';
    if (tz.includes('Lusaka')) return '+260';
    if (tz.includes('Johannesburg')) return '+27';
    if (tz.includes('Lagos')) return '+234';
    if (tz.includes('Dubai')) return '+971';
    if (tz.includes('London')) return '+44';
    if (tz.includes('Paris')) return '+33';
    if (tz.includes('America/')) return '+1';
  } catch {
    // ignore Intl unavailable
  }
  return '+255';
}

export function formatDistanceWithUnit(distanceKm: number, unit: GpsDistanceUnit = 'km'): string {
  if (!Number.isFinite(distanceKm) || distanceKm < 0) return unit === 'mi' ? '0 mi' : '0 km';
  if (unit === 'mi') {
    const miles = distanceKm * 0.621371;
    return `${miles >= 10 ? miles.toFixed(0) : miles.toFixed(1)} mi`;
  }
  return `${distanceKm >= 10 ? distanceKm.toFixed(0) : distanceKm.toFixed(1)} km`;
}

export function formatSpeedWithUnit(speedKmh: number, unit: GpsDistanceUnit = 'km'): string {
  if (!Number.isFinite(speedKmh) || speedKmh < 0) return unit === 'mi' ? '0 mph' : '0 km/h';
  if (unit === 'mi') {
    return `${Math.round(speedKmh * 0.621371)} mph`;
  }
  return `${Math.round(speedKmh)} km/h`;
}

export function formatUtcToLocalTimestamp(
  utcIso?: string | null,
  locale?: string,
): string {
  if (!utcIso) return '—';
  const parsed = Date.parse(utcIso);
  if (Number.isNaN(parsed)) return utcIso;
  try {
    return new Intl.DateTimeFormat(locale || undefined, {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      timeZoneName: 'short',
    }).format(new Date(parsed));
  } catch {
    return new Date(parsed).toLocaleString();
  }
}

export function isInviteOrTokenActive(params: {
  status?: string;
  expiresAtIso?: string;
  revokedAtIso?: string;
  active?: boolean;
  nowMs?: number;
}): { valid: boolean; reason: 'active' | 'expired' | 'revoked' | 'declined' | 'inactive' } {
  if (params.revokedAtIso || params.status === 'revoked') {
    return { valid: false, reason: 'revoked' };
  }
  if (params.status === 'declined') {
    return { valid: false, reason: 'declined' };
  }
  if (params.active === false || params.status === 'expired') {
    return { valid: false, reason: params.status === 'expired' ? 'expired' : 'inactive' };
  }
  if (params.expiresAtIso) {
    const expMs = Date.parse(params.expiresAtIso);
    const nowMs = params.nowMs ?? Date.now();
    if (Number.isNaN(expMs) || expMs <= nowMs) {
      return { valid: false, reason: 'expired' };
    }
  }
  return { valid: true, reason: 'active' };
}

export interface LiveGpsAuthorizationCheck {
  allowed: boolean;
  reason:
    | 'owner'
    | 'staff'
    | 'driver'
    | 'participant'
    | 'valid_token'
    | 'unauthorized_bare_code'
    | 'expired_token'
    | 'revoked_permission'
    | 'no_consent';
}

/**
 * Enforces the critical privacy boundary:
 * A bare tracking number NEVER exposes live GPS coordinates without participant authorization
 * OR a verified, non-expired, non-revoked share/invite access token + active GPS consent.
 */
export function canExposeLiveGpsToViewer(params: {
  shipment: Pick<
    Shipment,
    'gpsConsentGranted' | 'gpsPrivacyMode' | 'status' | 'driverConsentStatus'
  >;
  isOwner?: boolean;
  isLogisticsMember?: boolean;
  isAssignedDriver?: boolean;
  participant?: Pick<ShipmentParticipant, 'status' | 'canViewLiveGps' | 'revokedAtIso'> | null;
  invite?: Pick<TrackingInvite, 'status' | 'expiresAtIso' | 'respondedAtIso'> | null;
  permission?: Pick<TrackingPermission, 'active' | 'consentGranted' | 'expiresAtIso' | 'revokedAtIso'> | null;
  verifiedTokenMatches?: boolean;
  nowMs?: number;
}): LiveGpsAuthorizationCheck {
  const nowMs = params.nowMs ?? Date.now();
  const consentCheck = canCollectDriverGps(params.shipment);

  if (params.permission) {
    const permCheck = isInviteOrTokenActive({
      active: params.permission.active,
      expiresAtIso: params.permission.expiresAtIso,
      revokedAtIso: params.permission.revokedAtIso,
      nowMs,
    });
    if (!permCheck.valid) {
      return {
        allowed: false,
        reason: permCheck.reason === 'expired' ? 'expired_token' : 'revoked_permission',
      };
    }
    if (!params.permission.consentGranted) {
      return { allowed: false, reason: 'no_consent' };
    }
  }

  if (params.isOwner) {
    return consentCheck.allowed
      ? { allowed: true, reason: 'owner' }
      : { allowed: false, reason: 'no_consent' };
  }
  if (params.isLogisticsMember) {
    return consentCheck.allowed
      ? { allowed: true, reason: 'staff' }
      : { allowed: false, reason: 'no_consent' };
  }
  if (params.isAssignedDriver) {
    return consentCheck.allowed
      ? { allowed: true, reason: 'driver' }
      : { allowed: false, reason: 'no_consent' };
  }

  if (params.participant) {
    if (params.participant.status === 'revoked' || params.participant.revokedAtIso) {
      return { allowed: false, reason: 'revoked_permission' };
    }
    if (params.participant.status === 'accepted' && params.participant.canViewLiveGps) {
      return consentCheck.allowed
        ? { allowed: true, reason: 'participant' }
        : { allowed: false, reason: 'no_consent' };
    }
  }

  if (params.verifiedTokenMatches) {
    if (params.invite) {
      const invCheck = isInviteOrTokenActive({
        status: params.invite.status,
        expiresAtIso: params.invite.expiresAtIso,
        nowMs,
      });
      if (!invCheck.valid) {
        return {
          allowed: false,
          reason: invCheck.reason === 'expired' ? 'expired_token' : 'revoked_permission',
        };
      }
    }
    // Public/recipient tracking links must NOT expose precise driver GPS by default
    if (params.shipment.gpsPrivacyMode !== 'public_with_consent') {
      return { allowed: false, reason: 'unauthorized_bare_code' };
    }
    if (consentCheck.allowed) {
      return { allowed: true, reason: 'valid_token' };
    }
    return { allowed: false, reason: 'no_consent' };
  }

  return { allowed: false, reason: 'unauthorized_bare_code' };
}

export interface FleetRoleCapabilities {
  role: FleetRbacRole;
  canManageSettings: boolean;
  canManageDevices: boolean;
  canManageFleet: boolean;
  canDispatch: boolean;
  canUpdateTrip: boolean;
  canViewAllBranches: boolean;
  isReadOnly: boolean;
}

export function getFleetRoleCapabilities(role: FleetRbacRole): FleetRoleCapabilities {
  switch (role) {
    case 'owner':
    case 'administrator':
      return {
        role,
        canManageSettings: true,
        canManageDevices: true,
        canManageFleet: true,
        canDispatch: true,
        canUpdateTrip: true,
        canViewAllBranches: true,
        isReadOnly: false,
      };
    case 'fleet_manager':
      return {
        role,
        canManageSettings: false,
        canManageDevices: true,
        canManageFleet: true,
        canDispatch: true,
        canUpdateTrip: true,
        canViewAllBranches: true,
        isReadOnly: false,
      };
    case 'dispatcher':
      return {
        role,
        canManageSettings: false,
        canManageDevices: false,
        canManageFleet: false,
        canDispatch: true,
        canUpdateTrip: true,
        canViewAllBranches: false,
        isReadOnly: false,
      };
    case 'driver':
      return {
        role,
        canManageSettings: false,
        canManageDevices: false,
        canManageFleet: false,
        canDispatch: false,
        canUpdateTrip: true,
        canViewAllBranches: false,
        isReadOnly: false,
      };
    case 'read_only':
    default:
      return {
        role: 'read_only',
        canManageSettings: false,
        canManageDevices: false,
        canManageFleet: false,
        canDispatch: false,
        canUpdateTrip: false,
        canViewAllBranches: true,
        isReadOnly: true,
      };
  }
}
