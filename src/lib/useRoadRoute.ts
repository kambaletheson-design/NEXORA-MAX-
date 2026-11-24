import { useEffect, useMemo, useState } from 'react';
import { getRoutingProviderConfig } from './mapConfig';
import { fetchRoadRoute, type RoadRouteResult } from './routeProvider';
import type { LatLngPoint } from './shipmentGeo';

export interface UseRoadRouteResult {
  roadResult: RoadRouteResult | null;
  routingConfigured: boolean;
  loading: boolean;
}

/**
 * Fetches verified road route geometry for an ordered list of waypoints when
 * a routing provider is configured. Never fabricates straight-line routes.
 */
export function useRoadRoute(waypoints: LatLngPoint[], active = true): UseRoadRouteResult {
  const config = useMemo(() => getRoutingProviderConfig(), []);
  const [roadResult, setRoadResult] = useState<RoadRouteResult | null>(null);
  const [loading, setLoading] = useState(false);

  const key = useMemo(
    () =>
      active && config.enabled && waypoints.length >= 2
        ? waypoints.map((w) => `${w.lat.toFixed(5)},${w.lng.toFixed(5)}`).join(';')
        : '',
    [active, config.enabled, waypoints],
  );

  useEffect(() => {
    if (!key) {
      setRoadResult(null);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    fetchRoadRoute({
      waypoints,
      configOverride: config,
      signal: controller.signal,
    })
      .then((res) => {
        if (!controller.signal.aborted) {
          setRoadResult(res);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setRoadResult(null);
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [key]);

  return {
    roadResult,
    routingConfigured: config.enabled,
    loading,
  };
}
