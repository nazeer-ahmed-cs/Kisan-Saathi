import { createGeminiClient } from './geminiClient.ts';

export const DEFAULT_LOCATION = {
  lat: 27.7052,
  lon: 68.8574,
  label: 'Sukkur, Sindh',
} as const;

export interface DailyForecast {
  date: string;
  tempMinC: number;
  tempMaxC: number;
  rainChancePct: number;
  humidityPct: number;
  windKmh: number;
}

export interface FieldConditionsResult {
  locationLabel: string;
  latitude: number;
  longitude: number;
  isDefaultLocation: boolean;
  days: DailyForecast[];
  advisory: string;
  fetchedAt: string;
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

function buildFallbackAdvisory(days: DailyForecast[]): string {
  const today = days[0];
  if (!today) {
    return 'Check local sky and wind conditions early morning before spraying or irrigating.';
  }
  const highRain = days.some((d) => d.rainChancePct >= 50);
  const highWind = today.windKmh >= 18;
  const highHeat = today.tempMaxC >= 35;

  const parts: string[] = [];
  if (highRain) {
    parts.push('Rain is likely in the next 3 days, so delay spraying to prevent wash-off and reduce irrigation.');
  } else if (highWind) {
    parts.push('Wind speed is high today, so avoid foliar spraying until calm morning or evening hours to prevent drift.');
  } else {
    parts.push('Weather is relatively calm today for morning spraying before midday heat builds.');
  }

  if (!highRain && highHeat) {
    parts.push('Irrigate during early morning or evening to minimize evaporation loss.');
  } else if (!highRain) {
    parts.push('Check topsoil moisture before scheduling your next irrigation cycle.');
  }

  return parts.join(' ');
}

export async function runFieldConditionsAgent(params: {
  apiKey?: string;
  lat?: unknown;
  lon?: unknown;
  label?: unknown;
}): Promise<FieldConditionsResult> {
  const parsedLat = typeof params.lat === 'string' || typeof params.lat === 'number' ? Number(params.lat) : NaN;
  const parsedLon = typeof params.lon === 'string' || typeof params.lon === 'number' ? Number(params.lon) : NaN;

  const hasValidCoords =
    Number.isFinite(parsedLat) &&
    Number.isFinite(parsedLon) &&
    parsedLat >= -90 &&
    parsedLat <= 90 &&
    parsedLon >= -180 &&
    parsedLon <= 180;

  const latitude = hasValidCoords ? Number(parsedLat.toFixed(4)) : DEFAULT_LOCATION.lat;
  const longitude = hasValidCoords ? Number(parsedLon.toFixed(4)) : DEFAULT_LOCATION.lon;
  const isDefaultLocation = !hasValidCoords;

  const customLabel =
    typeof params.label === 'string' && params.label.trim()
      ? params.label.trim().slice(0, 80)
      : 'Your Farm Location';

  const locationLabel = isDefaultLocation ? DEFAULT_LOCATION.label : customLabel;

  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.searchParams.set('latitude', String(latitude));
  url.searchParams.set('longitude', String(longitude));
  url.searchParams.set(
    'daily',
    'temperature_2m_max,temperature_2m_min,precipitation_probability_max,relative_humidity_2m_mean,wind_speed_10m_max'
  );
  url.searchParams.set('forecast_days', '3');
  url.searchParams.set('timezone', 'auto');

  const response = await fetch(url.toString(), {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  });

  if (!response.ok) {
    throw new Error(`Open-Meteo weather request failed (${response.status}).`);
  }

  const data = (await response.json()) as OpenMeteoResponse;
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
    throw new Error('Weather forecast data was unavailable for this location.');
  }

  let advisory = buildFallbackAdvisory(days);

  if (params.apiKey) {
    try {
      const ai = createGeminiClient(params.apiKey);
      const forecastSummary = days
        .map(
          (d) =>
            `${d.date}: ${d.tempMinC}-${d.tempMaxC}°C, rain chance ${d.rainChancePct}%, humidity ${d.humidityPct}%, max wind ${d.windKmh} km/h`
        )
        .join('\n');

      const aiResp = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: `Location: ${locationLabel}\n3-Day Forecast:\n${forecastSummary}\n\nWrite a concise 2-sentence practical spray and irrigation advisory for a Pakistani farmer in plain English.`,
        config: {
          systemInstruction:
            'You are the fieldConditions agricultural weather advisor. Give only a 2-sentence plain-English spray and irrigation advisory based strictly on the provided forecast numbers. Never give pesticide dosages.',
        },
      });
      const text = (aiResp.text ?? '').trim();
      if (text) {
        advisory = text.slice(0, 450);
      }
    } catch {
      // Fall back to deterministic rule-based advisory if Gemini call fails
    }
  }

  return {
    locationLabel,
    latitude,
    longitude,
    isDefaultLocation,
    days,
    advisory,
    fetchedAt: new Date().toISOString(),
  };
}
