import { useCallback, useEffect, useState } from 'react';
import {
  CloudRain,
  Droplets,
  Loader2,
  MapPin,
  RefreshCw,
  Thermometer,
  Wind,
} from 'lucide-react';

interface DailyForecast {
  date: string;
  tempMinC: number;
  tempMaxC: number;
  rainChancePct: number;
  humidityPct: number;
  windKmh: number;
}

interface FieldConditionsData {
  locationLabel: string;
  latitude: number;
  longitude: number;
  isDefaultLocation: boolean;
  days: DailyForecast[];
  advisory: string;
  fetchedAt: string;
}

function formatDayName(dateStr: string, index: number): string {
  if (index === 0) return 'Today';
  if (index === 1) return 'Tomorrow';
  try {
    return new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric' }).format(
      new Date(`${dateStr}T12:00:00`)
    );
  } catch {
    return dateStr;
  }
}

export function FieldConditionsCard() {
  const [data, setData] = useState<FieldConditionsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchConditions = useCallback(async (lat?: number, lon?: number, label?: string) => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (typeof lat === 'number' && typeof lon === 'number') {
        params.set('lat', String(lat));
        params.set('lon', String(lon));
        if (label) params.set('label', label);
      }
      const qs = params.toString();
      const resp = await fetch(`/api/field-conditions${qs ? `?${qs}` : ''}`);
      const json = (await resp.json()) as FieldConditionsData & { error?: string };
      if (!resp.ok) {
        throw new Error(json.error || 'Could not load field conditions.');
      }
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Weather service unavailable.');
    } finally {
      setLoading(false);
    }
  }, []);

  const requestBrowserLocation = useCallback(
    (fallbackToDefault: boolean) => {
      if (!navigator.geolocation) {
        if (fallbackToDefault) {
          void fetchConditions();
        }
        return;
      }

      setLocating(true);
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setLocating(false);
          void fetchConditions(
            pos.coords.latitude,
            pos.coords.longitude,
            'Your Farm Location'
          );
        },
        () => {
          setLocating(false);
          if (fallbackToDefault) {
            void fetchConditions();
          }
        },
        { enableHighAccuracy: false, timeout: 4500, maximumAge: 300000 }
      );
    },
    [fetchConditions]
  );

  useEffect(() => {
    requestBrowserLocation(true);
  }, [requestBrowserLocation]);

  return (
    <section className="bg-white border border-[#DCE3D7] rounded-3xl p-5 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-[#142017]">Field Conditions</h2>
          <p className="text-sm text-[#4A594E] mt-0.5 flex items-center gap-1.5">
            <MapPin className="w-4 h-4 text-[#157A3D] shrink-0" />
            <span>
              {data ? data.locationLabel : 'Checking location...'}
              {data?.isDefaultLocation ? ' (Default)' : ''}
            </span>
          </p>
        </div>

        <button
          type="button"
          disabled={loading || locating}
          onClick={() => requestBrowserLocation(true)}
          className="min-h-[44px] px-3.5 py-2 rounded-xl border border-[#DCE3D7] bg-[#F7F9F6] text-xs sm:text-sm font-semibold text-[#142017] hover:bg-[#EEF2EB] flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
        >
          {locating || loading ? (
            <Loader2 className="w-4 h-4 animate-spin text-[#157A3D]" />
          ) : (
            <RefreshCw className="w-4 h-4 text-[#157A3D]" />
          )}
          <span>Use My Location</span>
        </button>
      </div>

      {loading && !data ? (
        <div className="py-8 flex items-center justify-center gap-2 text-sm text-[#4A594E]">
          <Loader2 className="w-4 h-4 animate-spin text-[#157A3D]" />
          <span>Loading 3-day farm weather...</span>
        </div>
      ) : error && !data ? (
        <div className="rounded-2xl bg-[#FEF2F2] border border-[#FECACA] p-4 text-sm text-[#B91C1C]">
          {error}
        </div>
      ) : data ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {data.days.map((day, idx) => (
              <div
                key={day.date}
                className="rounded-2xl border border-[#E5EBE1] bg-[#FAFBF9] p-3.5 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-[#142017]">
                    {formatDayName(day.date, idx)}
                  </span>
                  <span className="text-xs text-[#6E7D72] tabular-nums">{day.date.slice(5)}</span>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs text-[#4A594E]">
                  <div className="flex items-center gap-1.5">
                    <Thermometer className="w-3.5 h-3.5 text-[#B45309] shrink-0" />
                    <span className="tabular-nums font-semibold text-[#142017]">
                      {day.tempMinC}–{day.tempMaxC}°C
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <CloudRain className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
                    <span className="tabular-nums font-semibold text-[#142017]">
                      {day.rainChancePct}% rain
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Droplets className="w-3.5 h-3.5 text-[#0F766E] shrink-0" />
                    <span className="tabular-nums">{day.humidityPct}% RH</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Wind className="w-3.5 h-3.5 text-[#4A594E] shrink-0" />
                    <span className="tabular-nums">{day.windKmh} km/h</span>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="rounded-2xl bg-[#EEF5EB] border border-[#C6DBC0] p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[#124E2A] mb-1">
              Spray &amp; Irrigation Advisory
            </h3>
            <p className="text-sm text-[#142017] leading-relaxed">{data.advisory}</p>
          </div>
        </>
      ) : null}
    </section>
  );
}
