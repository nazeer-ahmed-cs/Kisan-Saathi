import { useCallback, useEffect, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, Loader2, Minus, RefreshCw } from 'lucide-react';

type PriceTrend = 'up' | 'down' | 'stable';

interface CropPriceItem {
  crop: string;
  latestPricePkr: number;
  previousPricePkr: number;
  changePkr: number;
  changePercent: number;
  trend: PriceTrend;
  date: string;
  unit: string;
}

interface MarketPricesData {
  unit: string;
  currency: string;
  marketLocation: string;
  items: CropPriceItem[];
  summary: string;
}

function getTrendBadge(item: CropPriceItem) {
  if (item.trend === 'up') {
    return {
      icon: ArrowUpRight,
      color: 'text-[#0F5C2E]',
      text: `+${item.changePkr} (${item.changePercent}%)`,
    };
  }
  if (item.trend === 'down') {
    return {
      icon: ArrowDownRight,
      color: 'text-[#B91C1C]',
      text: `${item.changePkr} (${item.changePercent}%)`,
    };
  }
  return {
    icon: Minus,
    color: 'text-[#4A594E]',
    text: 'Steady',
  };
}

export function MarketPricesCard() {
  const [data, setData] = useState<MarketPricesData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadPrices = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const resp = await fetch('/api/market-prices');
      const json = (await resp.json()) as MarketPricesData & { error?: string };
      if (!resp.ok) {
        throw new Error(json.error || 'Could not load mandi prices.');
      }
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Market data unavailable.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPrices();
  }, [loadPrices]);

  return (
    <section className="bg-white border border-[#DCE3D7] rounded-3xl p-5 sm:p-6 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-[#142017]">Crop Market Prices</h2>
          <p className="text-sm text-[#4A594E] mt-0.5">
            {data ? `${data.marketLocation} · per ${data.unit}` : 'Latest mandi rates per 40 kg'}
          </p>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={() => void loadPrices()}
          aria-label="Refresh market prices"
          className="min-h-[44px] min-w-[44px] px-3 py-2 rounded-xl border border-[#DCE3D7] bg-[#F7F9F6] text-[#142017] hover:bg-[#EEF2EB] flex items-center justify-center shrink-0 disabled:opacity-50"
        >
          {loading ? (
            <Loader2 className="w-4 h-4 animate-spin text-[#157A3D]" />
          ) : (
            <RefreshCw className="w-4 h-4 text-[#157A3D]" />
          )}
        </button>
      </div>

      {loading && !data ? (
        <div className="py-8 flex items-center justify-center gap-2 text-sm text-[#4A594E]">
          <Loader2 className="w-4 h-4 animate-spin text-[#157A3D]" />
          <span>Loading latest mandi prices...</span>
        </div>
      ) : error && !data ? (
        <div className="rounded-2xl bg-[#FEF2F2] border border-[#FECACA] p-4 text-sm text-[#B91C1C]">
          {error}
        </div>
      ) : data ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {data.items.map((item) => {
              const trend = getTrendBadge(item);
              const TrendIcon = trend.icon;
              return (
                <div
                  key={item.crop}
                  className="rounded-2xl border border-[#E5EBE1] bg-[#FAFBF9] p-3.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <h3 className="text-base font-bold text-[#142017]">{item.crop}</h3>
                    <span className="text-xs text-[#6E7D72] tabular-nums block">
                      {item.date} · {item.unit}
                    </span>
                  </div>

                  <div className="text-right shrink-0">
                    <span className="block text-base font-bold text-[#142017] tabular-nums">
                      {data.currency} {item.latestPricePkr.toLocaleString('en-US')}
                    </span>
                    <span
                      className={`inline-flex items-center justify-end gap-0.5 text-xs font-semibold tabular-nums ${trend.color}`}
                    >
                      <TrendIcon className="w-3.5 h-3.5" />
                      <span>{trend.text}</span>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {data.summary && (
            <p className="text-sm text-[#4A594E] leading-relaxed border-t border-[#E8EDE4] pt-3">
              {data.summary}
            </p>
          )}
        </>
      ) : null}
    </section>
  );
}
