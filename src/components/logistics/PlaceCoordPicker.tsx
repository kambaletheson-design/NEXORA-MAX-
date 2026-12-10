/// <reference types="google.maps" />
import { useCallback, useEffect, useRef, useState } from 'react';
import { APIProvider, useMapsLibrary } from '@vis.gl/react-google-maps';
import { Crosshair, Loader2, MapPin, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { COMMON_HUB_COORDS } from '../../lib/shipmentGeo';

interface PlaceCoordPickerProps {
  label: string;
  latValue: string;
  lngValue: string;
  onChangeCoords: (lat: string, lng: string, placeLabel?: string) => void;
  allowDeviceGps?: boolean;
  gpsLabel?: string;
}

export interface CoordinateFieldGroupProps {
  label: string;
  latValue: string;
  lngValue: string;
  onLatChange: (val: string) => void;
  onLngChange: (val: string) => void;
  onPlaceNameSelected?: (name: string) => void;
  allowGpsCapture?: boolean;
  gpsLabel?: string;
}

function useAutocompleteSuggestions(inputString: string) {
  const placesLib = useMapsLibrary('places');
  const sessionTokenRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const lastFetchedKeyRef = useRef<string | null>(null);

  const [suggestions, setSuggestions] = useState<google.maps.places.AutocompleteSuggestion[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trimmed = inputString.trim();

  useEffect(() => {
    if (!placesLib) return;
    if (trimmed.length < 2) {
      lastFetchedKeyRef.current = null;
      setSuggestions((prev) => (prev.length > 0 ? [] : prev));
      setError(null);
      setIsLoading(false);
      return;
    }

    const requestKey = trimmed.toLowerCase();
    if (lastFetchedKeyRef.current === requestKey) return;

    let cancelled = false;
    let completed = false;

    const timerId = window.setTimeout(() => {
      if (cancelled) return;
      lastFetchedKeyRef.current = requestKey;

      const { AutocompleteSessionToken, AutocompleteSuggestion } = placesLib;
      if (!sessionTokenRef.current) {
        sessionTokenRef.current = new AutocompleteSessionToken();
      }

      setIsLoading(true);
      setError(null);

      AutocompleteSuggestion.fetchAutocompleteSuggestions({
        input: trimmed,
        sessionToken: sessionTokenRef.current,
      })
        .then((res) => {
          if (cancelled) return;
          completed = true;
          setSuggestions(res.suggestions || []);
          setIsLoading(false);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          completed = true;
          setSuggestions([]);
          setIsLoading(false);
          const msg = err instanceof Error ? err.message : String(err ?? '');
          if (/RESOURCE_EXHAUSTED|OVER_QUERY_LIMIT|429|quota/i.test(msg)) {
            window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          }
          setError('logistics.nx.placeSuggestionsError');
        });
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
      if (!completed) {
        if (lastFetchedKeyRef.current === requestKey) {
          lastFetchedKeyRef.current = null;
        }
        setIsLoading(false);
      }
    };
  }, [placesLib, trimmed]);

  const resetSession = useCallback(() => {
    sessionTokenRef.current = null;
    lastFetchedKeyRef.current = null;
    setSuggestions([]);
    setIsLoading(false);
    setError(null);
  }, []);

  return { suggestions, isLoading, error, resetSession };
}

function PlacesSearchInner({
  onSelectPlace,
}: {
  onSelectPlace: (lat: number, lng: number, label: string) => void;
}) {
  const { t } = useTranslation();
  const [queryText, setQueryText] = useState('');
  const [selecting, setSelecting] = useState(false);
  const { suggestions, isLoading, error, resetSession } = useAutocompleteSuggestions(queryText);

  const handleChooseSuggestion = async (suggestion: google.maps.places.AutocompleteSuggestion) => {
    if (!suggestion.placePrediction) return;
    setSelecting(true);
    try {
      const place = suggestion.placePrediction.toPlace();
      await place.fetchFields({
        fields: ['displayName', 'formattedAddress', 'location'],
      });
      const loc = place.location;
      if (loc) {
        const lat = typeof loc.lat === 'function' ? loc.lat() : Number(loc.lat);
        const lng = typeof loc.lng === 'function' ? loc.lng() : Number(loc.lng);
        const label =
          place.displayName ||
          place.formattedAddress ||
          suggestion.placePrediction.text?.text ||
          queryText;
        onSelectPlace(lat, lng, label);
        setQueryText(label);
      }
      resetSession();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err ?? '');
      if (/RESOURCE_EXHAUSTED|OVER_QUERY_LIMIT|429|quota/i.test(msg)) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
    } finally {
      setSelecting(false);
    }
  };

  return (
    <div className="relative">
      <div className="relative">
        <Search className="w-3.5 h-3.5 text-slate-400 absolute start-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={queryText}
          onChange={(e) => setQueryText(e.target.value)}
          placeholder={t('logistics.nx.placeSearchPlaceholder')}
          className="w-full ps-8 pe-8 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
        />
        {(isLoading || selecting) && (
          <Loader2 className="w-3.5 h-3.5 text-teal-600 animate-spin absolute end-2.5 top-1/2 -translate-y-1/2" />
        )}
      </div>
      {error && <p className="text-[11px] text-amber-600 mt-1">{t(error)}</p>}
      {suggestions.length > 0 && (
        <ul className="absolute z-40 mt-1 w-full max-h-44 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg divide-y divide-slate-100 dark:divide-slate-800">
          {suggestions.map((s, idx) => {
            const text = s.placePrediction?.text?.text || `Place ${idx + 1}`;
            return (
              <li key={`${text}-${idx}`}>
                <button
                  type="button"
                  onClick={() => void handleChooseSuggestion(s)}
                  className="w-full text-start px-3 py-2 text-xs hover:bg-teal-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 flex items-center gap-2"
                >
                  <MapPin className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                  <span className="truncate">{text}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function PlaceCoordPicker({
  label,
  latValue,
  lngValue,
  onChangeCoords,
  allowDeviceGps = false,
  gpsLabel,
}: PlaceCoordPickerProps) {
  const { t, i18n } = useTranslation();
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [capturing, setCapturing] = useState(false);

  const apiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
  const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;

  const handleUseCurrentGps = () => {
    setGpsError(null);
    if (!navigator.geolocation) {
      setGpsError(t('logistics.nx.gpsUnavailable'));
      return;
    }
    setCapturing(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCapturing(false);
        onChangeCoords(pos.coords.latitude.toFixed(6), pos.coords.longitude.toFixed(6));
      },
      (err) => {
        setCapturing(false);
        if (err.code === err.PERMISSION_DENIED) {
          setGpsError(t('logistics.gpsDenied'));
        } else {
          setGpsError(t('logistics.nx.gpsUnavailable'));
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 10000 },
    );
  };

  return (
    <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/60 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
          <MapPin className="w-3.5 h-3.5 text-teal-600" />
          <span>{label}</span>
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          <select
            aria-label={`${label} hub preset`}
            defaultValue=""
            onChange={(e) => {
              const found = COMMON_HUB_COORDS.find((h) => h.label === e.target.value);
              if (found) {
                onChangeCoords(found.lat.toFixed(4), found.lng.toFixed(4), found.label);
              }
            }}
            className="text-[11px] px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <option value="">{t('logistics.nx.selectPresetHub')}</option>
            {COMMON_HUB_COORDS.map((hub) => (
              <option key={hub.label} value={hub.label}>
                {hub.label}
              </option>
            ))}
          </select>
          {allowDeviceGps && (
            <button
              type="button"
              disabled={capturing}
              onClick={handleUseCurrentGps}
              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-teal-200 dark:border-teal-800 bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300 text-[11px] font-medium hover:bg-teal-100 dark:hover:bg-teal-900/50 disabled:opacity-50"
            >
              <Crosshair className="w-3 h-3" />
              <span>{capturing ? '...' : gpsLabel || t('logistics.useCurrentGpsBtn')}</span>
            </button>
          )}
        </div>
      </div>

      {apiKey && isOnline && (
        <APIProvider
          apiKey={apiKey}
          libraries={['routes', 'places', 'marker']}
          language={(i18n.language || 'en').split('-')[0].toLowerCase()}
          region="TZ"
        >
          <PlacesSearchInner
            onSelectPlace={(lat, lng, placeLabel) =>
              onChangeCoords(lat.toFixed(6), lng.toFixed(6), placeLabel)
            }
          />
        </APIProvider>
      )}

      <div className="grid grid-cols-2 gap-2">
        <input
          type="number"
          step="any"
          min="-90"
          max="90"
          value={latValue}
          onChange={(e) => onChangeCoords(e.target.value, lngValue)}
          placeholder="Lat (e.g. -6.7924)"
          className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
        />
        <input
          type="number"
          step="any"
          min="-180"
          max="180"
          value={lngValue}
          onChange={(e) => onChangeCoords(latValue, e.target.value)}
          placeholder="Lng (e.g. 39.2083)"
          className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
        />
      </div>
      {gpsError && <p className="text-[11px] text-rose-600">{gpsError}</p>}
    </div>
  );
}

export function CoordinateFieldGroup({
  label,
  latValue,
  lngValue,
  onLatChange,
  onLngChange,
  onPlaceNameSelected,
  allowGpsCapture = false,
  gpsLabel,
}: CoordinateFieldGroupProps) {
  return (
    <PlaceCoordPicker
      label={label}
      latValue={latValue}
      lngValue={lngValue}
      allowDeviceGps={allowGpsCapture}
      gpsLabel={gpsLabel}
      onChangeCoords={(lat, lng, placeLabel) => {
        onLatChange(lat);
        onLngChange(lng);
        if (placeLabel && onPlaceNameSelected) {
          onPlaceNameSelected(placeLabel);
        }
      }}
    />
  );
}
