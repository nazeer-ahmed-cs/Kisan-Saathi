export const DEFAULT_LOCATION = {
  lat: 27.7052,
  lon: 68.8574,
  label: 'Sukkur, Sindh',
} as const;

const OPEN_METEO_TIMEOUT_MS = 5000;
const THIRTY_MINUTES_MS = 30 * 60 * 1000;
const MAX_CACHE_LOCATIONS = 100;

export interface DailyForecast {
  date: string;
  tempMinC: number;
  tempMaxC: number;
  rainChancePct: number;
  humidityPct: number;
  windKmh: number;
}

export interface FieldConditionsResult {
  available: boolean;
  locationLabel: string;
  latitude: number;
  longitude: number;
  isDefaultLocation: boolean;
  days: DailyForecast[];
  advisory: string;
  advisoryUrdu: string;
  fetchedAt: string;
  cached?: boolean;
  stale?: boolean;
}

interface OpenMeteoResponse {
  daily?: {
    time?: string[];
    temperature_2m_max?: number[];
    temperature_2m_min?: number[];
    precipitation_probability_max?: number[];
    relative_humidity_2m_mean?: number[];
    wind_speed_10m_max?: number[];
  };
}

interface CachedWeatherEntry {
  value: FieldConditionsResult;
  fetchedAtMs: number;
}

const weatherCache = new Map<string, CachedWeatherEntry>();

function getFreshCachedWeather(key: string): FieldConditionsResult | null {
  const entry = weatherCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.fetchedAtMs > THIRTY_MINUTES_MS) {
    return null;
  }
  // Refresh LRU order
  weatherCache.delete(key);
  weatherCache.set(key, entry);
  return entry.value;
}

function getLastCachedWeather(key: string): FieldConditionsResult | null {
  return weatherCache.get(key)?.value ?? null;
}

function setCachedWeather(key: string, value: FieldConditionsResult): void {
  if (weatherCache.has(key)) {
    weatherCache.delete(key);
  }
  weatherCache.set(key, {
    value,
    fetchedAtMs: Date.now(),
  });
  if (weatherCache.size > MAX_CACHE_LOCATIONS) {
    const oldestKey = weatherCache.keys().next().value;
    if (oldestKey) {
      weatherCache.delete(oldestKey);
    }
  }
}

function buildDeterministicAdvisories(days: DailyForecast[]): {
  advisory: string;
  advisoryUrdu: string;
} {
  const today = days[0];
  if (!today) {
    return {
      advisory: 'Check local sky and wind conditions early morning before spraying or irrigating.',
      advisoryUrdu: 'سپرے یا آبپاشی سے پہلے صبح سویرے مقامی ہوا اور بادل چیک کر لیں۔',
    };
  }

  const maxRain3Days = Math.max(...days.map((d) => d.rainChancePct));
  const todayRain = today.rainChancePct;
  const highWind = today.windKmh >= 18;
  const moderateWind = today.windKmh >= 12 && today.windKmh < 18;
  const highHeat = today.tempMaxC >= 35;
  const coolWeather = today.tempMaxC <= 14;

  const enParts: string[] = [];
  const urParts: string[] = [];

  if (todayRain >= 50 || maxRain3Days >= 60) {
    enParts.push(
      `Rain chance is ${maxRain3Days}% in the next 3 days, so delay spraying to avoid wash-off.`
    );
    urParts.push(
      `اگلے ۳ دن میں بارش کا امکان ${maxRain3Days}% ہے، اس لیے ابھی سپرے مؤخر کریں۔`
    );
  } else if (highWind) {
    enParts.push(
      `Wind is strong today (${today.windKmh} km/h). Wait for calm morning or evening hours before spraying.`
    );
    urParts.push(
      `آج ہوا تیز ہے (${today.windKmh} km/h)۔ سپرے کے لیے صبح یا شام کے پرسکون وقت کا انتظار کریں۔`
    );
  } else if (moderateWind) {
    enParts.push(
      `Breeze is moderate today (${today.windKmh} km/h). Spray early morning when winds are lightest.`
    );
    urParts.push(
      `آج درمیانی ہوا ہے (${today.windKmh} km/h)۔ سپرے صبح سویرے ہلکی ہوا میں کریں۔`
    );
  } else if (todayRain >= 30) {
    enParts.push(
      `Light rain is possible (${todayRain}%). Watch the sky and spray only if leaves will stay dry for 4 hours.`
    );
    urParts.push(
      `ہلکی بارش کا امکان (${todayRain}%) ہے۔ اگر ۴ گھنٹے موسم خشک رہے تو تب سپرے کریں۔`
    );
  } else {
    enParts.push(
      `Today is dry and calm (${today.windKmh} km/h wind), suitable for early morning spraying.`
    );
    urParts.push(
      `آج موسم خشک اور پرسکون ہے (${today.windKmh} km/h)، صبح سویرے سپرے کرنا مناسب ہے۔`
    );
  }

  if (todayRain >= 50 || maxRain3Days >= 60) {
    enParts.push('Hold irrigation until rain passes and check field drainage.');
    urParts.push('بارش گزرنے تک پانی نہ لگائیں اور کھیت میں نکاسی چیک کریں۔');
  } else if (highHeat) {
    enParts.push(
      `High heat (${today.tempMaxC}°C) increases evaporation—irrigate early morning or after sunset.`
    );
    urParts.push(
      `گرمی زیادہ ہے (${today.tempMaxC}°C)، اس لیے پانی صبح سویرے یا شام کو لگائیں۔`
    );
  } else if (coolWeather) {
    enParts.push(
      `Cool temperatures (${today.tempMaxC}°C) slow drying—irrigate lightly only if topsoil is dry.`
    );
    urParts.push(
      `موسم ٹھنڈا ہے (${today.tempMaxC}°C)۔ صرف مٹی خشک ہونے پر ہلکی آبپاشی کریں۔`
    );
  } else {
    enParts.push('Check topsoil moisture before scheduling your next irrigation.');
    urParts.push('اگلی آبپاشی سے پہلے زمین کی نمی چیک کر لیں۔');
  }

  return {
    advisory: enParts.join(' '),
    advisoryUrdu: urParts.join(' '),
  };
}

class UpstreamWeatherError extends Error {
  status: number | string;
  constructor(status: number | string, message: string) {
    super(message);
    this.status = status;
  }
}

async function fetchOpenMeteoOnce(
  url: string,
  latitude: number,
  longitude: number,
  attempt: number
): Promise<DailyForecast[]> {
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(OPEN_METEO_TIMEOUT_MS),
    });
  } catch (err) {
    const isTimeout =
      err instanceof Error && (err.name === 'TimeoutError' || /timeout|abort/i.test(err.message));
    const status = isTimeout ? 504 : 'NETWORK_ERROR';
    const message = err instanceof Error ? err.message : String(err);
    console.error('[fieldConditions] Open-Meteo request error', {
      attempt,
      status,
      message,
      latitude,
      longitude,
    });
    throw new UpstreamWeatherError(status, message);
  }

  if (!response.ok) {
    const rawBody = await response.text().catch(() => '');
    const message = rawBody.trim().slice(0, 300) || response.statusText || `HTTP ${response.status}`;
    console.error('[fieldConditions] Open-Meteo upstream HTTP error', {
      attempt,
      status: response.status,
      message,
      latitude,
      longitude,
    });
    throw new UpstreamWeatherError(response.status, message);
  }

  let data: OpenMeteoResponse;
  try {
    data = (await response.json()) as OpenMeteoResponse;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid JSON from Open-Meteo';
    console.error('[fieldConditions] Open-Meteo invalid JSON response', {
      attempt,
      status: response.status,
      message,
      latitude,
      longitude,
    });
    throw new UpstreamWeatherError(response.status, message);
  }

  const daily = data.daily;
  const times = daily?.time ?? [];
  const days: DailyForecast[] = times.slice(0, 3).map((date, idx) => ({
    date,
    tempMaxC: Math.round(daily?.temperature_2m_max?.[idx] ?? 0),
    tempMinC: Math.round(daily?.temperature_2m_min?.[idx] ?? 0),
    rainChancePct: Math.round(daily?.precipitation_probability_max?.[idx] ?? 0),
    humidityPct: Math.round(daily?.relative_humidity_2m_mean?.[idx] ?? 0),
    windKmh: Math.round(daily?.wind_speed_10m_max?.[idx] ?? 0),
  }));

  if (days.length === 0) {
    const message = 'Open-Meteo returned no daily forecast rows';
    console.error('[fieldConditions] Open-Meteo empty daily data', {
      attempt,
      status: response.status,
      message,
      latitude,
      longitude,
    });
    throw new UpstreamWeatherError(response.status, message);
  }

  return days;
}

export async function runFieldConditionsAgent(params: {
  lat?: unknown;
  lon?: unknown;
  label?: unknown;
}): Promise<FieldConditionsResult> {
  const parsedLat =
    typeof params.lat === 'string' || typeof params.lat === 'number' ? Number(params.lat) : NaN;
  const parsedLon =
    typeof params.lon === 'string' || typeof params.lon === 'number' ? Number(params.lon) : NaN;

  const hasValidCoords =
    Number.isFinite(parsedLat) &&
    Number.isFinite(parsedLon) &&
    parsedLat >= -90 &&
    parsedLat <= 90 &&
    parsedLon >= -180 &&
    parsedLon <= 180;

  const latitude = hasValidCoords ? Number(parsedLat.toFixed(2)) : DEFAULT_LOCATION.lat;
  const longitude = hasValidCoords ? Number(parsedLon.toFixed(2)) : DEFAULT_LOCATION.lon;
  const isDefaultLocation = !hasValidCoords;

  const customLabel =
    typeof params.label === 'string' && params.label.trim()
      ? params.label.trim().slice(0, 80)
      : 'Your Farm Location';

  const locationLabel = isDefaultLocation ? DEFAULT_LOCATION.label : customLabel;
  const cacheKey = `${latitude},${longitude},${locationLabel}`;

  const freshCached = getFreshCachedWeather(cacheKey);
  if (freshCached) {
    return {
      ...freshCached,
      available: true,
      cached: true,
      stale: false,
    };
  }

  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.searchParams.set('latitude', String(latitude));
  url.searchParams.set('longitude', String(longitude));
  url.searchParams.set(
    'daily',
    'temperature_2m_max,temperature_2m_min,precipitation_probability_max,relative_humidity_2m_mean,wind_speed_10m_max'
  );
  url.searchParams.set('forecast_days', '3');
  url.searchParams.set('timezone', 'auto');

  let lastError: UpstreamWeatherError | null = null;
  let days: DailyForecast[] | null = null;

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      days = await fetchOpenMeteoOnce(url.toString(), latitude, longitude, attempt);
      break;
    } catch (err) {
      lastError =
        err instanceof UpstreamWeatherError
          ? err
          : new UpstreamWeatherError('UNKNOWN', err instanceof Error ? err.message : String(err));
    }
  }

  if (days && days.length > 0) {
    const { advisory, advisoryUrdu } = buildDeterministicAdvisories(days);
    const result: FieldConditionsResult = {
      available: true,
      locationLabel,
      latitude,
      longitude,
      isDefaultLocation,
      days,
      advisory,
      advisoryUrdu,
      fetchedAt: new Date().toISOString(),
      cached: false,
      stale: false,
    };
    setCachedWeather(cacheKey, result);
    return result;
  }

  const lastSuccessful = getLastCachedWeather(cacheKey);
  if (lastSuccessful) {
    console.warn('[fieldConditions] Serving cached weather fallback after Open-Meteo failure', {
      locationLabel,
      latitude,
      longitude,
      cachedFetchedAt: lastSuccessful.fetchedAt,
      upstreamStatus: lastError?.status,
      upstreamMessage: lastError?.message,
    });
    return {
      ...lastSuccessful,
      available: true,
      cached: true,
      stale: true,
    };
  }

  console.error('[fieldConditions] Returning unavailable fallback (no cached data)', {
    locationLabel,
    latitude,
    longitude,
    upstreamStatus: lastError?.status ?? 'UNKNOWN',
    upstreamMessage: lastError?.message ?? 'Unknown upstream failure',
  });

  return {
    available: false,
    locationLabel,
    latitude,
    longitude,
    isDefaultLocation,
    days: [],
    advisory: 'Weather unavailable right now.',
    advisoryUrdu: 'اس وقت موسم کی معلومات دستیاب نہیں ہیں۔',
    fetchedAt: new Date().toISOString(),
    cached: false,
    stale: false,
  };
}
