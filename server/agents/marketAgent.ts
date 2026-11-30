import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { createGeminiClient } from './geminiClient.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PRICES_FILE_PATH = path.resolve(__dirname, '../../data/prices.json');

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

function buildFallbackMarketSummary(items: CropPriceItem[]): string {
  const rising = items.filter((i) => i.trend === 'up').map((i) => i.crop);
  const falling = items.filter((i) => i.trend === 'down').map((i) => i.crop);
  const parts: string[] = [];
  if (rising.length > 0) {
    parts.push(`${rising.join(' and ')} prices moved higher on the latest mandi report.`);
  }
  if (falling.length > 0) {
    parts.push(`${falling.join(' and ')} softened slightly compared to the prior rate.`);
  }
  if (parts.length === 0) {
    parts.push('All tracked crop prices remain steady per 40 kg.');
  }
  return parts.join(' ');
}

export async function runMarketAgent(apiKey?: string): Promise<MarketAgentResult> {
  const rawJson = await fs.readFile(PRICES_FILE_PATH, 'utf-8');
  const parsed = JSON.parse(rawJson) as RawPricesFile;

  const unit = parsed.unit || '40 kg';
  const currency = parsed.currency || 'PKR';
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

  let summary = buildFallbackMarketSummary(items);

  if (apiKey && items.length > 0) {
    try {
      const ai = createGeminiClient(apiKey);
      const table = items
        .map(
          (i) =>
            `${i.crop}: ${currency} ${i.latestPricePkr}/${i.unit} (${i.trend}, ${i.changePkr >= 0 ? '+' : ''}${i.changePkr}, as of ${i.date})`
        )
        .join('\n');

      const aiResp = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: `Mandi prices (${marketLocation}):\n${table}\n\nWrite a 1-2 sentence plain-English market takeaway for a farmer.`,
        config: {
          systemInstruction:
            'You are the marketAgent for Kisan Saathi. Summarize the provided crop price trends in 1-2 concise plain-English sentences without inventing numbers.',
        },
      });
      const text = (aiResp.text ?? '').trim();
      if (text) {
        summary = text.slice(0, 350);
      }
    } catch {
      // Deterministic summary fallback
    }
  }

  return {
    unit,
    currency,
    marketLocation,
    items,
    summary,
  };
}
