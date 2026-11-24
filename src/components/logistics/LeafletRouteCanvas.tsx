import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { formatCoordPair, type LatLngPoint } from '../../lib/shipmentGeo';
import { getMapTileConfig } from '../../lib/mapConfig';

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
}

interface LeafletRouteCanvasProps {
  routes: CorridorMapRouteItem[];
  defaultCenter?: LatLngPoint;
  defaultZoom?: number;
  selectedId?: string | null;
  onSelectRoute?: (id: string) => void;
  interactive?: boolean;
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
  className = 'w-full h-full',
}: LeafletRouteCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const overlayLayerRef = useRef<L.LayerGroup | null>(null);
  const onSelectRef = useRef(onSelectRoute);
  onSelectRef.current = onSelectRoute;

  // Initialize Leaflet Map instance once
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const tileConfig = getMapTileConfig();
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

    L.tileLayer(tileConfig.urlTemplate, {
      attribution: tileConfig.attribution,
      maxZoom: tileConfig.maxZoom,
      minZoom: tileConfig.minZoom,
      detectRetina: tileConfig.detectRetina,
      updateWhenIdle: tileConfig.updateWhenIdle,
      updateWhenZooming: tileConfig.updateWhenZooming,
      keepBuffer: tileConfig.keepBuffer,
      ...(tileConfig.subdomains ? { subdomains: tileConfig.subdomains } : {}),
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    overlayLayerRef.current = group;

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            map.invalidateSize({ animate: false });
          })
        : null;
    resizeObserver?.observe(el);

    return () => {
      resizeObserver?.disconnect();
      group.clearLayers();
      map.remove();
      mapRef.current = null;
      overlayLayerRef.current = null;
    };
  }, []);

  // Sync markers, polylines, and viewport bounds safely
  useEffect(() => {
    const map = mapRef.current;
    const layer = overlayLayerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();

    const fitPoints: L.LatLngExpression[] = [];
    const selectedRoutes = selectedId ? routes.filter((r) => r.id === selectedId) : [];
    const boundsSource = selectedRoutes.length > 0 ? selectedRoutes : routes;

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
          icon: createBadgeIcon('A', route.isSelected ? '#4338ca' : route.color, size),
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
          icon: createBadgeIcon('B', '#0f172a', size),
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
        const marker = L.marker([route.current.lat, route.current.lng], {
          icon: createTruckIcon(route.isSelected ? '#4338ca' : '#d97706', route.isSelected ? 34 : 28),
          zIndexOffset: route.isSelected ? 500 : 250,
          title: `${route.trackingCode} · ${route.gpsBadgeText || 'GPS Checkpoint'}`,
        });
        marker.bindPopup(() =>
          buildSafePopupElement(
            route,
            route.gpsBadgeText || 'Recorded GPS Checkpoint',
            route.current!,
          ),
        );
        if (onSelectRef.current) {
          marker.on('click', () => onSelectRef.current?.(route.id));
        }
        marker.addTo(layer);
      }
    }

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
      map.setView(fitPoints[0], 11, { animate: false });
    } else if (fitPoints.length >= 2) {
      const bounds = L.latLngBounds(fitPoints);
      if (bounds.isValid()) {
        map.fitBounds(bounds, { padding: [36, 36], maxZoom: 13, animate: false });
      }
    }
  }, [routes, selectedId]);

  return (
    <div
      ref={containerRef}
      className={className}
      aria-label="Interactive OpenStreetMap Shipment Map"
    />
  );
}
