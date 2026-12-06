import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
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
  available?: boolean;
  locationLabel: string;
  latitude: number;
  longitude: number;
  isDefaultLocation: boolean;
  days: DailyForecast[];
  advisory: string;
  advisoryUrdu?: string;
  fetchedAt: string;
  stale?: boolean;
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
  const lastCoordsRef = useRef<{ lat?: number; lon?: number; label?: string }>({});

  const fetchConditions = useCallback(
    async (lat?: number, lon?: number, label?: string) => {
      lastCoordsRef.current = { lat, lon, label };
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
          throw new Error(json.error || t('اس وقت موسم دستیاب نہیں ہے', 'Weather unavailable right now'));
        }
        setData(json);
        if (typeof json.latitude === 'number' && typeof json.longitude === 'number') {
          onLocationResolved?.({
            lat: json.latitude,
            lon: json.longitude,
            label: json.locationLabel,
          });
        }
      } catch {
        setError(t('اس وقت موسم دستیاب نہیں ہے', 'Weather unavailable right now'));
      } finally {
        setLoading(false);
      }
    },
    [onLocationResolved, t]
  );

  const handleRetry = () => {
    const { lat, lon, label } = lastCoordsRef.current;
    void fetchConditions(lat, lon, label);
  };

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

  const isUnavailable = Boolean(
    !loading && (error || (data && (data.available === false || data.days.length === 0)))
  );

  const locationDisplay = data
    ? data.isDefaultLocation
      ? t('سکھر، سندھ (طے شدہ)', 'Sukkur, Sindh (Default)')
      : data.locationLabel === 'Your Farm Location'
        ? t('آپ کے کھیت کا مقام', 'Your Farm Location')
        : data.locationLabel
    : isUnavailable
      ? t('سکھر، سندھ (طے شدہ)', 'Sukkur, Sindh (Default)')
      : t('مقام چیک ہو رہا ہے...', 'Checking location...');

  const today = data?.available !== false ? data?.days?.[0] : undefined;
  let WeatherIcon = Sun;
  let weatherColor = 'text-[#B45309]';
  if (isUnavailable) {
    WeatherIcon = AlertCircle;
    weatherColor = 'text-[#B45309]';
  } else if (today) {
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
      className="w-full min-w-0 bg-white border border-[#DCE3D7] rounded-3xl p-4 sm:p-5"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          className="min-w-0 min-h-[44px] flex-1 flex items-center gap-3 text-start"
        >
          <span
            className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
              isUnavailable ? 'bg-[#FEF7EC]' : 'bg-[#EEF5EB]'
            }`}
          >
            <motion.span
              className="flex items-center justify-center"
              animate={today && !loading ? { y: [0, -3, 0] } : { y: 0 }}
              transition={{ duration: 3, repeat: Infinity, ease: 'easeInOut' }}
            >
              {loading && (!data || data.available === false) ? (
                <Loader2 className="w-5 h-5 animate-spin text-[#157A3D]" />
              ) : (
                <WeatherIcon className={`w-6 h-6 ${weatherColor}`} />
              )}
            </motion.span>
          </span>

          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1 text-[11px] sm:text-xs text-[#4A594E]">
              <MapPin className="w-3.5 h-3.5 text-[#157A3D] shrink-0" />
              <span className="truncate">{locationDisplay}</span>
            </span>

            {today ? (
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
            ) : isUnavailable ? (
              <span className="mt-1 block text-xs sm:text-sm font-semibold text-[#92400E] break-words">
                {t('اس وقت موسم دستیاب نہیں ہے', 'Weather unavailable right now')}
              </span>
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

        {isUnavailable && (
          <button
            type="button"
            disabled={loading}
            onClick={handleRetry}
            className="min-h-[44px] px-3 py-1.5 rounded-2xl border border-[#F6D7A7] bg-[#FEF7EC] text-xs font-bold text-[#78350F] hover:bg-[#FDEBD0] flex items-center gap-1.5 shrink-0 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{t('دوبارہ', 'Retry')}</span>
          </button>
        )}
      </div>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            key="field-details"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden"
          >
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

          {loading && (!data || data.available === false) ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-1 gap-2.5 min-w-0">
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  className="rounded-2xl border border-[#E5EBE1] bg-[#FAFBF9] p-3.5 space-y-2.5"
                >
                  <div className="skeleton h-3 w-20 rounded-md" />
                  <div className="skeleton h-4 w-full rounded-md" />
                  <div className="skeleton h-4 w-2/3 rounded-md" />
                </div>
              ))}
            </div>
          ) : isUnavailable ? (
            <div className="rounded-2xl bg-[#FEF7EC] border border-[#F6D7A7] p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <AlertCircle className="w-5 h-5 text-[#B45309] shrink-0 mt-0.5" />
                <div className="space-y-0.5 min-w-0">
                  <p className="text-sm font-bold text-[#78350F]">
                    {t('اس وقت موسم دستیاب نہیں ہے', 'Weather unavailable right now')}
                  </p>
                  {showUr && showEn && (
                    <p dir="ltr" className="text-xs text-[#92400E]">
                      Weather unavailable right now
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                disabled={loading}
                onClick={handleRetry}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-[#B45309] text-white text-xs sm:text-sm font-bold hover:bg-[#92400E] flex items-center gap-1.5 shrink-0 disabled:opacity-50"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                <span>{t('دوبارہ کوشش کریں', 'Retry')}</span>
              </button>
            </div>
          ) : data && data.days.length > 0 ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-1 gap-2.5 min-w-0">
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
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
