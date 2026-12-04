import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { TEN_MINUTES_MS, TtlCache } from './geminiClient.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function resolvePricesFilePath(): Promise<string> {
  const candidates = [
    path.resolve(process.cwd(), 'data/prices.json'),
    path.resolve(__dirname, '../../data/prices.json'),
    path.resolve(__dirname, '../data/prices.json'),
    path.resolve(__dirname, '../../../data/prices.json'),
  ];

  for (const candidate of candidates) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch {
      // Try next candidate
    }
  }
  return candidates[0];
}

export type PriceTrend = 'up' | 'down' | 'stable';

export interface CropPriceItem {
  crop: string;
  latestPricePkr: number;
  previousPricePkr: number;
  changePkr: number;
  changePercent: number;
  trend: PriceTrend;
  date: string;
  unit: string;
}

export interface MarketAgentResult {
  unit: string;
  currency: string;
  marketLocation: string;
  items: CropPriceItem[];
  summary: string;
  summaryUrdu: string;
  dataAsOf: string;
  isSample: boolean;
  disclaimer: string;
  disclaimerUrdu: string;
  cached?: boolean;
}

interface RawPricesFile {
  unit?: string;
  currency?: string;
  marketLocation?: string;
  crops?: Array<{
    crop: string;
    history: Array<{ date: string; price: number }>;
  }>;
}

const CROP_URDU_NAMES: Record<string, string> = {
  Wheat: 'گندم',
  Cotton: 'کپاس',
  Rice: 'دھان',
  Mango: 'آم',
};

const marketCache = new TtlCache<MarketAgentResult>(TEN_MINUTES_MS, 10);

function formatRs(price: number, unit: string): string {
  return `Rs ${price.toLocaleString('en-US')} / ${unit}`;
}

function buildTemplateMarketSummaries(
  items: CropPriceItem[],
  unit: string,
  dataAsOf: string
): { summary: string; summaryUrdu: string } {
  const rising = items.filter((i) => i.trend === 'up');
  const falling = items.filter((i) => i.trend === 'down');
  const stable = items.filter((i) => i.trend === 'stable');
  const asOfEn = dataAsOf ? ` (as of ${dataAsOf})` : '';
  const asOfUr = dataAsOf ? ` (${dataAsOf} تک)` : '';

  const enParts: string[] = [];
  const urParts: string[] = [];

  if (rising.length > 0) {
    enParts.push(
      `${rising.map((i) => `${i.crop} (${formatRs(i.latestPricePkr, unit)})`).join(' and ')} moved higher in this indicative sample${asOfEn}.`
    );
    urParts.push(
      `اس اشاریہ نمونے${asOfUr} میں ${rising
        .map((i) => `${CROP_URDU_NAMES[i.crop] ?? i.crop} (${formatRs(i.latestPricePkr, unit)})`)
        .join(' اور ')} کی قیمت میں اضافہ ہوا۔`
    );
  }
  if (falling.length > 0) {
    enParts.push(
      `${falling.map((i) => `${i.crop} (${formatRs(i.latestPricePkr, unit)})`).join(' and ')} eased slightly in this indicative sample${asOfEn}.`
    );
    urParts.push(
      `اس اشاریہ نمونے${asOfUr} میں ${falling
        .map((i) => `${CROP_URDU_NAMES[i.crop] ?? i.crop} (${formatRs(i.latestPricePkr, unit)})`)
        .join(' اور ')} کی قیمت میں معمولی کمی آئی۔`
    );
  }
  if (stable.length > 0) {
    enParts.push(
      `${stable.map((i) => `${i.crop} (${formatRs(i.latestPricePkr, unit)})`).join(' and ')} held steady in this indicative sample${asOfEn}.`
    );
    urParts.push(
      `اس اشاریہ نمونے${asOfUr} میں ${stable
        .map((i) => `${CROP_URDU_NAMES[i.crop] ?? i.crop} (${formatRs(i.latestPricePkr, unit)})`)
        .join(' اور ')} کی قیمت مستحکم رہی۔`
    );
  }

  if (enParts.length === 0) {
    return {
      summary: `Indicative sample mandi rates per ${unit}${asOfEn}. Confirm current prices with your local mandi.`,
      summaryUrdu: `فی ${unit} اشاریہ نمونہ منڈی ریٹ${asOfUr}۔ موجودہ قیمت اپنی مقامی منڈی سے تصدیق کریں۔`,
    };
  }

  return {
    summary: enParts.join(' '),
    summaryUrdu: urParts.join(' '),
  };
}

export async function runMarketAgent(): Promise<MarketAgentResult> {
  const pricesFilePath = await resolvePricesFilePath();
  const stat = await fs.stat(pricesFilePath);
  const cacheKey = `prices:${stat.mtimeMs}`;
  const cachedHit = marketCache.get(cacheKey);
  if (cachedHit) {
    return {
      ...cachedHit,
      cached: true,
    };
  }

  const rawJson = await fs.readFile(pricesFilePath, 'utf-8');
  const parsed = JSON.parse(rawJson) as RawPricesFile;

  const unit = parsed.unit || '40 kg';
  const currency = 'Rs';
  const marketLocation = parsed.marketLocation || 'Local Mandi';

  const items: CropPriceItem[] = (parsed.crops ?? []).map((entry) => {
    const sorted = [...(entry.history ?? [])].sort((a, b) => a.date.localeCompare(b.date));
    const latest = sorted[sorted.length - 1] ?? { date: '', price: 0 };
    const previous = sorted[sorted.length - 2] ?? latest;

    const changePkr = Math.round(latest.price - previous.price);
    const changePercent =
      previous.price > 0 ? Number(((changePkr / previous.price) * 100).toFixed(1)) : 0;

    let trend: PriceTrend = 'stable';
    if (changePkr > 0) trend = 'up';
    else if (changePkr < 0) trend = 'down';

    return {
      crop: entry.crop,
      latestPricePkr: latest.price,
      previousPricePkr: previous.price,
      changePkr,
      changePercent,
      trend,
      date: latest.date,
      unit,
    };
  });

  const dataAsOf = items
    .map((item) => item.date)
    .filter(Boolean)
    .sort()
    .pop() ?? '';

  const { summary, summaryUrdu } = buildTemplateMarketSummaries(items, unit, dataAsOf);

  const result: MarketAgentResult = {
    unit,
    currency,
    marketLocation,
    items,
    summary,
    summaryUrdu,
    dataAsOf,
    isSample: true,
    disclaimer:
      'Indicative sample mandi rates for this demo, not a live price feed. Confirm current prices with your local mandi before selling.',
    disclaimerUrdu:
      'یہ نمونہ منڈی ریٹ صرف مظاہرے کے لیے ہیں، براہِ راست تازہ قیمت نہیں۔ فروخت سے پہلے اپنی مقامی منڈی سے موجودہ قیمت کی تصدیق کریں۔',
  };

  marketCache.set(cacheKey, result);
  return result;
}
