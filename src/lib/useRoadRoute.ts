import { useEffect, useMemo, useState } from 'react';
import {
  fetchRoadRoute,
  isServerRoutingConfigured,
  type RoadRouteResult,
} from './routeProvider';
import type { LatLngPoint } from './shipmentGeo';

export interface UseRoadRouteResult {
  roadResult: RoadRouteResult | null;
  routingConfigured: boolean;
  loading: boolean;
}

/**
 * Fetches verified road route geometry for an ordered list of waypoints when
 * server-side road routing is configured. Never fabricates straight-line routes.
 */
export function useRoadRoute(waypoints: LatLngPoint[], active = true): UseRoadRouteResult {
  const [roadResult, setRoadResult] = useState<RoadRouteResult | null>(null);
  const [routingConfigured, setRoutingConfigured] = useState(false);
  const [loading, setLoading] = useState(false);

  const key = useMemo(
    () =>
      active && waypoints.length >= 2
        ? waypoints.map((w) => `${w.lat.toFixed(5)},${w.lng.toFixed(5)}`).join(';')
        : '',
    [active, waypoints],
  );

  useEffect(() => {
    let cancelled = false;
    void isServerRoutingConfigured().then((configured) => {
      if (!cancelled) {
        setRoutingConfigured(configured);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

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
    routingConfigured,
    loading,
  };
}
