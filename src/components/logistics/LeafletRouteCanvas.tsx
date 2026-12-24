import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { formatCoordPair, type LatLngPoint } from '../../lib/shipmentGeo';
import {
  buildNasaGibsTileUrl,
  resolveMapLayerConfig,
  type MapLayerMode,
} from '../../lib/mapConfig';
import type { GeofenceZone } from '../../types/domain';

export interface CorridorMapRouteItem {
  id: string;
  trackingCode: string;
  statusLabel: string;
  routeLabel: string;
  subtitle?: string;
  metaLine?: string;
  color: string;
  isSelected: boolean;
  origin?: LatLngPoint;
  destination?: LatLngPoint;
  current?: LatLngPoint;
  roadGeometry?: LatLngPoint[];
  gpsBadgeText?: string;
  accuracyMeters?: number;
}

interface LeafletRouteCanvasProps {
  routes: CorridorMapRouteItem[];
  defaultCenter?: LatLngPoint;
  defaultZoom?: number;
  selectedId?: string | null;
  onSelectRoute?: (id: string) => void;
  interactive?: boolean;
  mapTypeId?: MapLayerMode;
  showNasaOverlay?: boolean;
  nasaDateIso?: string;
  geofences?: GeofenceZone[];
  routeHistory?: Array<{ lat: number; lng: number; timestampUtc?: string }>;
  className?: string;
}

function createBadgeIcon(label: string, bgColor: string, sizePx: number): L.DivIcon {
  const wrapper = document.createElement('div');
  wrapper.style.width = `${sizePx}px`;
  wrapper.style.height = `${sizePx}px`;
  wrapper.style.borderRadius = '9999px';
  wrapper.style.backgroundColor = bgColor;
  wrapper.style.border = '2px solid #ffffff';
  wrapper.style.boxShadow = '0 2px 6px rgba(15, 23, 42, 0.35)';
  wrapper.style.color = '#ffffff';
  wrapper.style.display = 'flex';
  wrapper.style.alignItems = 'center';
  wrapper.style.justifyContent = 'center';
  wrapper.style.fontWeight = '700';
  wrapper.style.fontSize = `${Math.max(10, Math.round(sizePx * 0.44))}px`;
  wrapper.style.fontFamily = 'system-ui, -apple-system, sans-serif';
  wrapper.textContent = label;

  return L.divIcon({
    html: wrapper,
    className: 'nexora-leaflet-badge-icon',
    iconSize: [sizePx, sizePx],
    iconAnchor: [sizePx / 2, sizePx / 2],
    popupAnchor: [0, -sizePx / 2],
  });
}

function createTruckIcon(bgColor: string, sizePx: number): L.DivIcon {
  const wrapper = document.createElement('div');
  wrapper.style.width = `${sizePx}px`;
  wrapper.style.height = `${sizePx}px`;
  wrapper.style.borderRadius = '9999px';
  wrapper.style.backgroundColor = bgColor;
  wrapper.style.border = '2px solid #ffffff';
  wrapper.style.boxShadow = '0 2px 8px rgba(15, 23, 42, 0.4)';
  wrapper.style.color = '#ffffff';
  wrapper.style.display = 'flex';
  wrapper.style.alignItems = 'center';
  wrapper.style.justifyContent = 'center';

  const svgNs = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNs, 'svg');
  svg.setAttribute('width', String(Math.round(sizePx * 0.54)));
  svg.setAttribute('height', String(Math.round(sizePx * 0.54)));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');

  const path1 = document.createElementNS(svgNs, 'path');
  path1.setAttribute('d', 'M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2');
  const path2 = document.createElementNS(svgNs, 'path');
  path2.setAttribute('d', 'M15 18H9');
  const path3 = document.createElementNS(svgNs, 'path');
  path3.setAttribute('d', 'M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14');
  const c1 = document.createElementNS(svgNs, 'circle');
  c1.setAttribute('cx', '17');
  c1.setAttribute('cy', '18');
  c1.setAttribute('r', '2');
  const c2 = document.createElementNS(svgNs, 'circle');
  c2.setAttribute('cx', '7');
  c2.setAttribute('cy', '18');
  c2.setAttribute('r', '2');
  svg.append(path1, path2, path3, c1, c2);
  wrapper.appendChild(svg);

  return L.divIcon({
    html: wrapper,
    className: 'nexora-leaflet-truck-icon',
    iconSize: [sizePx, sizePx],
    iconAnchor: [sizePx / 2, sizePx / 2],
    popupAnchor: [0, -sizePx / 2],
  });
}

function buildSafePopupElement(route: CorridorMapRouteItem, roleTitle: string, point: LatLngPoint): HTMLElement {
  const root = document.createElement('div');
  root.style.minWidth = '180px';
  root.style.maxWidth = '240px';
  root.style.fontFamily = 'system-ui, -apple-system, sans-serif';
  root.style.color = '#0f172a';
  root.style.fontSize = '12px';
  root.style.lineHeight = '1.4';

  const header = document.createElement('div');
  header.style.display = 'flex';
  header.style.justifyContent = 'space-between';
  header.style.alignItems = 'center';
  header.style.gap = '6px';
  header.style.marginBottom = '4px';

  const codeEl = document.createElement('strong');
  codeEl.style.fontFamily = 'ui-monospace, SFMono-Regular, Menlo, monospace';
  codeEl.textContent = route.trackingCode;

  const badgeEl = document.createElement('span');
  badgeEl.style.fontSize = '10px';
  badgeEl.style.fontWeight = '600';
  badgeEl.style.padding = '1px 5px';
  badgeEl.style.borderRadius = '4px';
  badgeEl.style.backgroundColor = '#f1f5f9';
  badgeEl.style.color = '#334155';
  badgeEl.textContent = route.statusLabel;

  header.append(codeEl, badgeEl);
  root.appendChild(header);

  const roleEl = document.createElement('div');
  roleEl.style.fontWeight = '600';
  roleEl.style.color = '#0f766e';
  roleEl.textContent = roleTitle;
  root.appendChild(roleEl);

  const routeEl = document.createElement('div');
  routeEl.style.color = '#334155';
  routeEl.textContent = route.routeLabel;
  root.appendChild(routeEl);

  if (route.subtitle) {
    const subEl = document.createElement('div');
    subEl.style.color = '#475569';
    subEl.style.fontSize = '11px';
    subEl.style.marginTop = '2px';
    subEl.textContent = route.subtitle;
    root.appendChild(subEl);
  }

  if (route.metaLine) {
    const metaEl = document.createElement('div');
    metaEl.style.color = '#64748b';
    metaEl.style.fontSize = '11px';
    metaEl.style.marginTop = '2px';
    metaEl.textContent = route.metaLine;
    root.appendChild(metaEl);
  }

  const coordEl = document.createElement('div');
  coordEl.style.fontFamily = 'ui-monospace, SFMono-Regular, Menlo, monospace';
  coordEl.style.fontSize = '10px';
  coordEl.style.color = '#64748b';
  coordEl.style.marginTop = '4px';
  coordEl.style.paddingTop = '4px';
  coordEl.style.borderTop = '1px solid #e2e8f0';
  coordEl.textContent = formatCoordPair(point);
  root.appendChild(coordEl);

  return root;
}

export function LeafletRouteCanvas({
  routes,
  defaultCenter = { lat: -6.7924, lng: 39.2083 },
  defaultZoom = 5,
  selectedId = null,
  onSelectRoute,
  interactive = true,
  mapTypeId = 'roadmap',
  showNasaOverlay = false,
  nasaDateIso,
  geofences = [],
  routeHistory = [],
  className = 'w-full h-full',
}: LeafletRouteCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const overlayLayerRef = useRef<L.LayerGroup | null>(null);
  const vehicleLayerRef = useRef<L.LayerGroup | null>(null);
  const accuracyCircleRef = useRef<L.Circle | null>(null);
  const vehicleMarkersRef = useRef<Map<string, { marker: L.Marker; pos: LatLngPoint; rafId?: number }>>(new Map());
  const lastFitKeyRef = useRef<string>('');
  const followSelectedRef = useRef<boolean>(true);
  const lastFollowedCoordKeyRef = useRef<string>('');
  const onSelectRef = useRef(onSelectRoute);
  onSelectRef.current = onSelectRoute;

  // Initialize Leaflet Map instance once
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: [defaultCenter.lat, defaultCenter.lng],
      zoom: defaultZoom,
      zoomControl: true,
      attributionControl: true,
      preferCanvas: true,
      scrollWheelZoom: interactive,
      dragging: true,
      touchZoom: true,
      tapHold: true,
    });

    const baseGroup = L.layerGroup().addTo(map);
    const group = L.layerGroup().addTo(map);
    const vehicleGroup = L.layerGroup().addTo(map);
    mapRef.current = map;
    baseLayerGroupRef.current = baseGroup;
    overlayLayerRef.current = group;
    vehicleLayerRef.current = vehicleGroup;

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            map.invalidateSize({ animate: false });
          })
        : null;
    resizeObserver?.observe(el);

    map.on('dragstart', () => {
      followSelectedRef.current = false;
    });

    return () => {
      resizeObserver?.disconnect();
      for (const entry of vehicleMarkersRef.current.values()) {
        if (entry.rafId) cancelAnimationFrame(entry.rafId);
      }
      vehicleMarkersRef.current.clear();
      if (accuracyCircleRef.current) {
        accuracyCircleRef.current.remove();
        accuracyCircleRef.current = null;
      }
      baseGroup.clearLayers();
      group.clearLayers();
      vehicleGroup.clearLayers();
      map.remove();
      mapRef.current = null;
      baseLayerGroupRef.current = null;
      overlayLayerRef.current = null;
      vehicleLayerRef.current = null;
    };
  }, []);

  // Switch tile layers cleanly (OSM / Esri Satellite / Hybrid / optional NASA GIBS) without destroying the map
  useEffect(() => {
    const baseGroup = baseLayerGroupRef.current;
    if (!baseGroup) return;
    baseGroup.clearLayers();

    const bundle = resolveMapLayerConfig(mapTypeId);
    L.tileLayer(bundle.base.urlTemplate, {
      attribution: bundle.base.attribution,
      maxZoom: bundle.base.maxZoom,
      minZoom: bundle.base.minZoom,
      detectRetina: bundle.base.detectRetina,
      updateWhenIdle: bundle.base.updateWhenIdle,
      updateWhenZooming: bundle.base.updateWhenZooming,
      keepBuffer: bundle.base.keepBuffer,
      ...(bundle.base.subdomains ? { subdomains: bundle.base.subdomains } : {}),
    }).addTo(baseGroup);

    if (showNasaOverlay) {
      const nasa = buildNasaGibsTileUrl(nasaDateIso);
      L.tileLayer(nasa.urlTemplate, {
        attribution: nasa.attribution,
        maxNativeZoom: nasa.maxNativeZoom,
        maxZoom: nasa.maxZoom,
        minZoom: 2,
        opacity: 0.65,
        updateWhenIdle: true,
        updateWhenZooming: false,
      }).addTo(baseGroup);
    }

    if (bundle.overlayLabels) {
      L.tileLayer(bundle.overlayLabels.urlTemplate, {
        attribution: bundle.overlayLabels.attribution,
        maxZoom: bundle.overlayLabels.maxZoom,
        minZoom: bundle.overlayLabels.minZoom,
        updateWhenIdle: true,
        updateWhenZooming: false,
      }).addTo(baseGroup);
    }
  }, [mapTypeId, showNasaOverlay, nasaDateIso]);

  // Sync static overlays, persistent animated vehicle markers, and non-disruptive viewport bounds
  useEffect(() => {
    const map = mapRef.current;
    const layer = overlayLayerRef.current;
    const vehicleLayer = vehicleLayerRef.current;
    if (!map || !layer || !vehicleLayer) return;

    layer.clearLayers();

    // Render active geofences
    for (const gf of geofences) {
      if (gf.active === false) continue;
      if (
        typeof gf.centerLat !== 'number' ||
        typeof gf.centerLng !== 'number' ||
        typeof gf.radiusMeters !== 'number'
      ) {
        continue;
      }
      L.circle([gf.centerLat, gf.centerLng], {
        radius: Math.max(50, gf.radiusMeters),
        color: '#f59e0b',
        fillColor: '#f59e0b',
        fillOpacity: 0.12,
        weight: 2,
      })
        .bindTooltip(gf.name, { direction: 'top' })
        .addTo(layer);
    }

    // Render real recorded GPS breadcrumb history (never simulated)
    const validHistory = routeHistory.filter(
      (p) =>
        typeof p.lat === 'number' &&
        typeof p.lng === 'number' &&
        Number.isFinite(p.lat) &&
        Number.isFinite(p.lng) &&
        !(Math.abs(p.lat) < 0.0001 && Math.abs(p.lng) < 0.0001),
    );
    if (validHistory.length >= 2) {
      L.polyline(
        validHistory.map((p) => [p.lat, p.lng] as L.LatLngExpression),
        {
          color: '#0284c7',
          weight: 3.5,
          opacity: 0.9,
          dashArray: '6 5',
        },
      ).addTo(layer);
    }

    const fitPoints: L.LatLngExpression[] = [];
    const selectedRoutes = selectedId ? routes.filter((r) => r.id === selectedId) : [];
    const boundsSource = selectedRoutes.length > 0 ? selectedRoutes : routes;
    const activeVehicleIds = new Set<string>();

    for (const route of routes) {
      const size = route.isSelected ? 30 : 24;
      if (route.roadGeometry && route.roadGeometry.length >= 2) {
        const roadPts: L.LatLngExpression[] = route.roadGeometry.map((p) => [p.lat, p.lng]);
        const line = L.polyline(roadPts, {
          color: route.isSelected ? '#4338ca' : route.color,
          weight: route.isSelected ? 4.5 : 3.5,
          opacity: route.isSelected ? 0.92 : selectedId ? 0.45 : 0.85,
        });
        if (onSelectRef.current) {
          line.on('click', () => onSelectRef.current?.(route.id));
        }
        line.addTo(layer);
      }

      if (route.origin) {
        const marker = L.marker([route.origin.lat, route.origin.lng], {
          icon: createBadgeIcon('A', route.isSelected ? '#101B35' : route.color, size),
          zIndexOffset: route.isSelected ? 300 : 100,
          title: `${route.trackingCode} · Origin`,
        });
        marker.bindPopup(() => buildSafePopupElement(route, 'Origin (A)', route.origin!));
        if (onSelectRef.current) {
          marker.on('click', () => onSelectRef.current?.(route.id));
        }
        marker.addTo(layer);
      }

      if (route.destination) {
        const marker = L.marker([route.destination.lat, route.destination.lng], {
          icon: createBadgeIcon('B', '#079B87', size),
          zIndexOffset: route.isSelected ? 300 : 100,
          title: `${route.trackingCode} · Destination`,
        });
        marker.bindPopup(() => buildSafePopupElement(route, 'Destination (B)', route.destination!));
        if (onSelectRef.current) {
          marker.on('click', () => onSelectRef.current?.(route.id));
        }
        marker.addTo(layer);
      }

      if (route.current) {
        activeVehicleIds.add(route.id);
        const target = route.current;
        const existing = vehicleMarkersRef.current.get(route.id);
        // Use actual operational status color (route.color) so stale/offline vehicles never appear falsely green
        const truckColor = route.color || (route.isSelected ? '#059669' : '#d97706');
        const truckIcon = createTruckIcon(truckColor, route.isSelected ? 36 : 28);
        if (existing) {
          existing.marker.setIcon(truckIcon);
          existing.marker.setZIndexOffset(route.isSelected ? 500 : 250);
          existing.marker.bindPopup(() =>
            buildSafePopupElement(route, route.gpsBadgeText || 'Recorded GPS Checkpoint', target),
          );
          const from = existing.pos;
          const moved =
            Math.abs(from.lat - target.lat) > 0.00001 || Math.abs(from.lng - target.lng) > 0.00001;
          if (moved) {
            if (existing.rafId) cancelAnimationFrame(existing.rafId);
            const tabHidden = typeof document !== 'undefined' && document.hidden;
            const prefersReduced =
              typeof window !== 'undefined' &&
              typeof window.matchMedia === 'function' &&
              window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            if (tabHidden || prefersReduced) {
              existing.pos = { lat: target.lat, lng: target.lng };
              existing.marker.setLatLng([target.lat, target.lng]);
              existing.rafId = undefined;
            } else {
              const startMs = performance.now();
              const durationMs = 750;
              const animate = (now: number) => {
                const rawT = (now - startMs) / durationMs;
                if (rawT >= 1) {
                  existing.pos = { lat: target.lat, lng: target.lng };
                  existing.marker.setLatLng([target.lat, target.lng]);
                  existing.rafId = undefined;
                  return;
                }
                const eased = 1 - Math.pow(1 - Math.max(0, rawT), 3);
                const nextLat = from.lat + (target.lat - from.lat) * eased;
                const nextLng = from.lng + (target.lng - from.lng) * eased;
                existing.pos = { lat: nextLat, lng: nextLng };
                existing.marker.setLatLng([nextLat, nextLng]);
                existing.rafId = requestAnimationFrame(animate);
              };
              existing.rafId = requestAnimationFrame(animate);
            }
          }
        } else {
          const marker = L.marker([target.lat, target.lng], {
            icon: truckIcon,
            zIndexOffset: route.isSelected ? 500 : 250,
            title: `${route.trackingCode} · ${route.gpsBadgeText || 'GPS Checkpoint'}`,
          });
          marker.bindPopup(() =>
            buildSafePopupElement(route, route.gpsBadgeText || 'Recorded GPS Checkpoint', target),
          );
          if (onSelectRef.current) {
            marker.on('click', () => onSelectRef.current?.(route.id));
          }
          marker.addTo(vehicleLayer);
          vehicleMarkersRef.current.set(route.id, { marker, pos: { lat: target.lat, lng: target.lng } });
        }
      }
    }

    // Draw GPS accuracy ring around the selected vehicle's genuine live coordinate
    if (accuracyCircleRef.current) {
      accuracyCircleRef.current.remove();
      accuracyCircleRef.current = null;
    }
    const activeFocusedRoute = selectedRoutes[0] || (routes.length === 1 ? routes[0] : null);
    if (
      activeFocusedRoute?.current &&
      typeof activeFocusedRoute.accuracyMeters === 'number' &&
      Number.isFinite(activeFocusedRoute.accuracyMeters) &&
      activeFocusedRoute.accuracyMeters > 0
    ) {
      const clampedRadius = Math.max(5, Math.min(2500, activeFocusedRoute.accuracyMeters));
      const circleColor = activeFocusedRoute.accuracyMeters > 250 ? '#b45309' : activeFocusedRoute.color || '#059669';
      accuracyCircleRef.current = L.circle(
        [activeFocusedRoute.current.lat, activeFocusedRoute.current.lng],
        {
          radius: clampedRadius,
          color: circleColor,
          fillColor: circleColor,
          fillOpacity: 0.14,
          weight: 1.5,
        },
      ).addTo(layer);
    }

    // Remove stale vehicle markers for routes no longer shown
    for (const [id, entry] of vehicleMarkersRef.current.entries()) {
      if (!activeVehicleIds.has(id)) {
        if (entry.rafId) cancelAnimationFrame(entry.rafId);
        vehicleLayer.removeLayer(entry.marker);
        vehicleMarkersRef.current.delete(id);
      }
    }

    const fitKey = [
      selectedId || 'all',
      ...boundsSource.map((r) =>
        [
          r.id,
          r.origin ? `${r.origin.lat.toFixed(3)},${r.origin.lng.toFixed(3)}` : '',
          r.destination ? `${r.destination.lat.toFixed(3)},${r.destination.lng.toFixed(3)}` : '',
          !r.origin && !r.destination && r.current ? 'cur_only' : '',
        ].join('|'),
      ),
    ].join(';');

    if (lastFitKeyRef.current !== fitKey) {
      for (const r of boundsSource) {
        if (r.origin) fitPoints.push([r.origin.lat, r.origin.lng]);
        if (r.destination) fitPoints.push([r.destination.lat, r.destination.lng]);
        if (r.current) fitPoints.push([r.current.lat, r.current.lng]);
        if (r.roadGeometry && r.roadGeometry.length >= 2) {
          fitPoints.push([r.roadGeometry[0].lat, r.roadGeometry[0].lng]);
          fitPoints.push([
            r.roadGeometry[r.roadGeometry.length - 1].lat,
            r.roadGeometry[r.roadGeometry.length - 1].lng,
          ]);
        }
      }
      if (fitPoints.length === 1) {
        lastFitKeyRef.current = fitKey;
        map.setView(fitPoints[0], 13, { animate: false });
      } else if (fitPoints.length >= 2) {
        const bounds = L.latLngBounds(fitPoints);
        if (bounds.isValid()) {
          lastFitKeyRef.current = fitKey;
          map.fitBounds(bounds, { padding: [36, 36], maxZoom: 14, animate: false });
        }
      }
    } else if (followSelectedRef.current && activeFocusedRoute?.current) {
      const coordKey = `${activeFocusedRoute.id}:${activeFocusedRoute.current.lat.toFixed(5)},${activeFocusedRoute.current.lng.toFixed(5)}`;
      if (lastFollowedCoordKeyRef.current !== coordKey) {
        lastFollowedCoordKeyRef.current = coordKey;
        const pt = L.latLng(activeFocusedRoute.current.lat, activeFocusedRoute.current.lng);
        if (!map.getBounds().pad(-0.12).contains(pt)) {
          map.panTo(pt, { animate: true, duration: 0.6 });
        }
      }
    }
  }, [routes, selectedId, geofences, routeHistory]);

  const focusedLivePoint =
    (selectedId ? routes.find((r) => r.id === selectedId) : routes.length === 1 ? routes[0] : null)
      ?.current || null;

  const handleRecenterOnDriver = () => {
    const map = mapRef.current;
    if (!map || !focusedLivePoint) return;
    followSelectedRef.current = true;
    const nextZoom = Math.max(map.getZoom(), 14);
    map.setView([focusedLivePoint.lat, focusedLivePoint.lng], nextZoom, { animate: true });
  };

  return (
    <div className={`${className} relative`}>
      <div
        ref={containerRef}
        className="w-full h-full"
        aria-label={
          mapTypeId === 'roadmap'
            ? 'Interactive OpenStreetMap Shipment Map'
            : 'Interactive Satellite Shipment Map'
        }
      />
      {focusedLivePoint && (
        <button
          type="button"
          onClick={handleRecenterOnDriver}
          title="Center on live driver location"
          aria-label="Center on live driver location"
          className="absolute bottom-3 right-3 z-[400] inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700 shadow-sm text-[11px] font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
        >
          <span className="inline-block w-2 h-2 rounded-full bg-emerald-500" />
          <span>Center Driver</span>
        </button>
      )}
    </div>
  );
}

