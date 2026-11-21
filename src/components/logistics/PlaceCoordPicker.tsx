import { useEffect, useRef, useState } from 'react';
import { APIProvider, useMapsLibrary } from '@vis.gl/react-google-maps';
import { LocateFixed, MapPin, Search } from 'lucide-react';
import { isQuotaExceededMapsError } from '../../lib/shipmentGeo';

interface PlaceSuggestionItem {
  id: string;
  label: string;
  secondary?: string;
  prediction: google.maps.places.PlacePrediction;
}

interface InnerPlaceAutocompleteProps {
  placeholder: string;
  onSelect: (result: { label: string; lat: number; lng: number }) => void;
}

function InnerPlaceAutocomplete({ placeholder, onSelect }: InnerPlaceAutocompleteProps) {
  const placesLib = useMapsLibrary('places');
  const [queryText, setQueryText] = useState('');
  const [suggestions, setSuggestions] = useState<PlaceSuggestionItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [open, setOpen] = useState(false);
  const sessionTokenRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);

  useEffect(() => {
    if (!placesLib) return;
    const trimmed = queryText.trim();
    if (trimmed.length < 3) {
      setSuggestions([]);
      setOpen(false);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        setSearching(true);
        if (!sessionTokenRef.current) {
          sessionTokenRef.current = new placesLib.AutocompleteSessionToken();
        }
        const { suggestions: rawSuggestions } =
          await placesLib.AutocompleteSuggestion.fetchAutocompleteSuggestions({
            input: trimmed,
            sessionToken: sessionTokenRef.current,
          });
        if (cancelled) return;
        const mapped: PlaceSuggestionItem[] = [];
        for (const item of rawSuggestions || []) {
          const pred = item.placePrediction;
          if (!pred) continue;
          const mainText = pred.mainText?.text || pred.text?.text || '';
          const secondaryText = pred.secondaryText?.text || '';
          if (!mainText) continue;
          mapped.push({
            id: pred.placeId || mainText,
            label: pred.text?.text || mainText,
            secondary: secondaryText,
            prediction: pred,
          });
        }
        setSuggestions(mapped.slice(0, 5));
        setOpen(mapped.length > 0);
      } catch (err) {
        if (!cancelled) {
          setSuggestions([]);
          setOpen(false);
        }
        if (isQuotaExceededMapsError(err)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 280);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [placesLib, queryText]);

  const handleChoose = async (item: PlaceSuggestionItem) => {
    try {
      const place = item.prediction.toPlace();
      await place.fetchFields({
        fields: ['location', 'displayName', 'formattedAddress'],
      });
      sessionTokenRef.current = null;
      const loc = place.location;
      if (loc) {
        const lat = Number(loc.lat().toFixed(6));
        const lng = Number(loc.lng().toFixed(6));
        const label = place.displayName || item.label;
        onSelect({ label, lat, lng });
        setQueryText('');
        setSuggestions([]);
        setOpen(false);
      }
    } catch (err) {
      if (isQuotaExceededMapsError(err)) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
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
          placeholder={placeholder}
          className="w-full ps-8 pe-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100 placeholder:text-slate-400"
        />
        {searching && (
          <span className="absolute end-2.5 top-1/2 -translate-y-1/2 text-[10px] text-slate-400">
            ...
          </span>
        )}
      </div>
      {open && suggestions.length > 0 && (
        <div className="absolute z-30 mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg overflow-hidden">
          {suggestions.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => void handleChoose(item)}
              className="w-full text-start px-3 py-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800 border-b last:border-b-0 border-slate-100 dark:border-slate-800 flex items-start gap-2"
            >
              <MapPin className="w-3.5 h-3.5 text-teal-600 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="font-medium text-slate-800 dark:text-slate-100 truncate">
                  {item.label}
                </p>
                {item.secondary && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {item.secondary}
                  </p>
                )}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

interface CoordinateFieldGroupProps {
  apiKey: string;
  label: string;
  latValue: string;
  lngValue: string;
  latPlaceholder?: string;
  lngPlaceholder?: string;
  searchPlaceholder: string;
  onLatChange: (val: string) => void;
  onLngChange: (val: string) => void;
  onPlaceNameSelected?: (name: string) => void;
  allowGpsCapture?: boolean;
  gpsLabel?: string;
}

export function CoordinateFieldGroup({
  apiKey,
  label,
  latValue,
  lngValue,
  latPlaceholder = '-6.7924',
  lngPlaceholder = '39.2083',
  searchPlaceholder,
  onLatChange,
  onLngChange,
  onPlaceNameSelected,
  allowGpsCapture = false,
  gpsLabel = 'Use Current GPS',
}: CoordinateFieldGroupProps) {
  const [gpsBusy, setGpsBusy] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);

  const handleCaptureGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsError('Browser geolocation unavailable.');
      return;
    }
    setGpsError(null);
    setGpsBusy(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        onLatChange(pos.coords.latitude.toFixed(6));
        onLngChange(pos.coords.longitude.toFixed(6));
        setGpsBusy(false);
      },
      (err) => {
        setGpsError(err.message || 'Location permission declined.');
        setGpsBusy(false);
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  return (
    <div className="rounded-lg border border-slate-200 dark:border-slate-700/80 bg-slate-50/60 dark:bg-slate-950/50 p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">{label}</span>
        {allowGpsCapture && (
          <button
            type="button"
            disabled={gpsBusy}
            onClick={handleCaptureGps}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/40 disabled:opacity-50"
          >
            <LocateFixed className="w-3 h-3" />
            {gpsBusy ? '...' : gpsLabel}
          </button>
        )}
      </div>

      {apiKey && (
        <APIProvider apiKey={apiKey} libraries={['places']}>
          <InnerPlaceAutocomplete
            placeholder={searchPlaceholder}
            onSelect={({ label: placeLabel, lat, lng }) => {
              onLatChange(String(lat));
              onLngChange(String(lng));
              if (onPlaceNameSelected) {
                onPlaceNameSelected(placeLabel);
              }
            }}
          />
        </APIProvider>
      )}

      <div className="grid grid-cols-2 gap-2">
        <input
          type="number"
          step="any"
          min={-90}
          max={90}
          value={latValue}
          onChange={(e) => onLatChange(e.target.value)}
          placeholder={`Lat (${latPlaceholder})`}
          className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
        />
        <input
          type="number"
          step="any"
          min={-180}
          max={180}
          value={lngValue}
          onChange={(e) => onLngChange(e.target.value)}
          placeholder={`Lng (${lngPlaceholder})`}
          className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
        />
      </div>

      {gpsError && <p className="text-[11px] text-amber-600 dark:text-amber-400">{gpsError}</p>}
    </div>
  );
}
