import { useCallback, useEffect, useState } from 'react';
import {
  ChevronDown,
  CloudRain,
  CloudSun,
  Droplets,
  Loader2,
  MapPin,
  RefreshCw,
  Sun,
  Thermometer,
  Wind,
} from 'lucide-react';
import { pickLang, useLanguage, type LanguageMode } from '../lib/i18n';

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
  advisoryUrdu?: string;
  fetchedAt: string;
}

function formatDayName(dateStr: string, index: number, lang: LanguageMode): string {
  if (index === 0) return pickLang(lang, 'آج', 'Today');
  if (index === 1) return pickLang(lang, 'کل', 'Tomorrow');
  try {
    return new Intl.DateTimeFormat(lang === 'ur' ? 'ur-PK' : 'en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    }).format(new Date(`${dateStr}T12:00:00`));
  } catch {
    return dateStr;
  }
}

interface FieldConditionsCardProps {
  onLocationResolved?: (loc: { lat: number; lon: number; label: string }) => void;
}

export function FieldConditionsCard({ onLocationResolved }: FieldConditionsCardProps) {
  const { lang, isRtl, showUr, showEn, t } = useLanguage();
  const [data, setData] = useState<FieldConditionsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  const fetchConditions = useCallback(
    async (lat?: number, lon?: number, label?: string) => {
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
          throw new Error(json.error || t('موسم لوڈ نہیں ہو سکا۔', 'Could not load field conditions.'));
        }
        setData(json);
        onLocationResolved?.({
          lat: json.latitude,
          lon: json.longitude,
          label: json.locationLabel,
        });
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : t('موسمی سروس دستیاب نہیں ہے۔', 'Weather service unavailable.')
        );
      } finally {
        setLoading(false);
      }
    },
    [onLocationResolved, t]
  );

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

  const locationDisplay = data
    ? data.isDefaultLocation
      ? t('سکھر، سندھ (طے شدہ)', 'Sukkur, Sindh (Default)')
      : data.locationLabel === 'Your Farm Location'
        ? t('آپ کے کھیت کا مقام', 'Your Farm Location')
        : data.locationLabel
    : t('مقام چیک ہو رہا ہے...', 'Checking location...');

  const today = data?.days?.[0];
  let WeatherIcon = Sun;
  let weatherColor = 'text-[#B45309]';
  if (today) {
    if (today.rainChancePct >= 50) {
      WeatherIcon = CloudRain;
      weatherColor = 'text-[#1D4ED8]';
    } else if (today.rainChancePct >= 20 || today.humidityPct >= 65) {
      WeatherIcon = CloudSun;
      weatherColor = 'text-[#B45309]';
    }
  }

  return (
    <section
      dir={isRtl ? 'rtl' : 'ltr'}
      className="bg-white border border-[#DCE3D7] rounded-3xl p-4 sm:p-5"
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="w-full flex items-center gap-3 text-start"
      >
        <span className="w-11 h-11 rounded-2xl bg-[#EEF5EB] flex items-center justify-center shrink-0">
          {loading && !data ? (
            <Loader2 className="w-5 h-5 animate-spin text-[#157A3D]" />
          ) : (
            <WeatherIcon className={`w-6 h-6 ${weatherColor}`} />
          )}
        </span>

        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1 text-[11px] sm:text-xs text-[#4A594E]">
            <MapPin className="w-3.5 h-3.5 text-[#157A3D] shrink-0" />
            <span className="truncate">{locationDisplay}</span>
          </span>

          {data && today ? (
            <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5">
              <span
                dir="ltr"
                className="flex items-center gap-1 text-lg font-bold text-[#142017] tabular-nums"
              >
                <Thermometer className="w-4 h-4 text-[#B45309]" />
                {today.tempMaxC}°C
              </span>
              <span
                dir="ltr"
                className="flex items-center gap-1 text-sm font-semibold text-[#0F766E] tabular-nums"
              >
                <Droplets className="w-4 h-4" />
                {today.humidityPct}%
              </span>
            </span>
          ) : !loading && error ? (
            <span className="mt-1 block text-xs text-[#B91C1C]">{error}</span>
          ) : (
            <span className="mt-1 flex items-center gap-1.5 text-xs text-[#4A594E]">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#157A3D]" />
              {t('موسم لوڈ ہو رہا ہے...', 'Loading weather...')}
            </span>
          )}
        </span>

        <ChevronDown
          className={`w-5 h-5 text-[#4A594E] shrink-0 transition-transform ${
            expanded ? 'rotate-180' : ''
          }`}
        />
      </button>

      {expanded && (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base sm:text-lg font-bold text-[#142017]">
              {t('کھیت اور موسم کی صورتحال', 'Field Conditions')}
            </h2>
            <button
              type="button"
              disabled={loading || locating}
              onClick={() => requestBrowserLocation(true)}
              className="min-h-[44px] px-3 py-1.5 rounded-2xl border border-[#DCE3D7] bg-[#F7F9F6] text-xs font-bold text-[#142017] hover:bg-[#EEF2EB] flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              {locating || loading ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#157A3D]" />
              ) : (
                <RefreshCw className="w-4 h-4 text-[#157A3D]" />
              )}
              <span>{t('میرا مقام', 'Use My Location')}</span>
            </button>
          </div>

          {loading && !data ? (
            <div className="py-6 flex items-center justify-center gap-2 text-sm text-[#4A594E]">
              <Loader2 className="w-4 h-4 animate-spin text-[#157A3D]" />
              <span>{t('اگلے ۳ دن کا موسم لوڈ ہو رہا ہے...', 'Loading 3-day forecast...')}</span>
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
                    className="min-w-0 rounded-2xl border border-[#E5EBE1] bg-[#FAFBF9] p-3.5 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate text-xs font-bold text-[#142017]">
                        {formatDayName(day.date, idx, lang)}
                      </span>
                      <span dir="ltr" className="shrink-0 text-xs text-[#6E7D72] tabular-nums">
                        {day.date.slice(5)}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs text-[#4A594E]">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <Thermometer className="w-3.5 h-3.5 text-[#B45309] shrink-0" />
                        <span dir="ltr" className="whitespace-nowrap tabular-nums font-bold text-[#142017]">
                          {day.tempMinC}–{day.tempMaxC}°C
                        </span>
                      </div>
                      <div className="flex min-w-0 items-center gap-1.5">
                        <CloudRain className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
                        <span className="whitespace-nowrap tabular-nums font-bold text-[#142017]">
                          {day.rainChancePct}% {t('بارش', 'Rain', ' / ')}
                        </span>
                      </div>
                      <div className="flex min-w-0 items-center gap-1.5">
                        <Droplets className="w-3.5 h-3.5 text-[#0F766E] shrink-0" />
                        <span className="whitespace-nowrap tabular-nums">
                          {day.humidityPct}% {t('نمی', 'RH', ' / ')}
                        </span>
                      </div>
                      <div className="flex min-w-0 items-center gap-1.5">
                        <Wind className="w-3.5 h-3.5 text-[#4A594E] shrink-0" />
                        <span dir="ltr" className="whitespace-nowrap tabular-nums">
                          {day.windKmh} km/h
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="rounded-2xl bg-[#EEF5EB] border border-[#C6DBC0] p-4 space-y-1.5">
                <h3 className="text-xs font-bold text-[#124E2A]">
                  {t('سپرے اور آبپاشی کا مشورہ', 'Spray & Irrigation Advisory')}
                </h3>
                {showUr && (data.advisoryUrdu || data.advisory) && (
                  <p
                    dir="rtl"
                    lang="ur"
                    className="text-sm text-[#142017] leading-relaxed font-urdu text-right break-words"
                  >
                    {data.advisoryUrdu || data.advisory}
                  </p>
                )}
                {showEn && data.advisory && (
                  <p
                    dir="ltr"
                    className="text-xs sm:text-sm text-[#142017] leading-relaxed text-start break-words"
                  >
                    {data.advisory}
                  </p>
                )}
              </div>
            </>
          ) : null}
        </div>
      )}
    </section>
  );
}
