import { useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowDownRight, ArrowUpRight, Loader2, Minus, RefreshCw } from 'lucide-react';
import { AnimatedNumber } from './AnimatedNumber';
import { Sparkline } from './Sparkline';
import { pickLang, useLanguage, type LanguageMode } from '../lib/i18n';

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
  summaryUrdu?: string;
  dataAsOf?: string;
  isSample?: boolean;
  disclaimer?: string;
  disclaimerUrdu?: string;
}

const CROP_NAME_PAIRS: Record<string, [string, string]> = {
  Wheat: ['گندم', 'Wheat'],
  Cotton: ['کپاس', 'Cotton'],
  Rice: ['دھان', 'Rice'],
  Mango: ['آم', 'Mango'],
};

function getTrendBadge(item: CropPriceItem, lang: LanguageMode) {
  if (item.trend === 'up') {
    return {
      icon: ArrowUpRight,
      color: 'text-[#0F5C2E]',
      text: `+Rs ${item.changePkr.toLocaleString('en-US')} (${item.changePercent}%) ${pickLang(lang, 'اضافہ', 'Up', ' / ')}`,
    };
  }
  if (item.trend === 'down') {
    return {
      icon: ArrowDownRight,
      color: 'text-[#B91C1C]',
      text: `-Rs ${Math.abs(item.changePkr).toLocaleString('en-US')} (${item.changePercent}%) ${pickLang(lang, 'کمی', 'Down', ' / ')}`,
    };
  }
  return {
    icon: Minus,
    color: 'text-[#4A594E]',
    text: pickLang(lang, 'مستحکم', 'Stable', ' / '),
  };
}

export function MarketPricesCard() {
  const { lang, isRtl, showUr, showEn, t } = useLanguage();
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
        throw new Error(json.error || t('منڈی کی قیمتیں لوڈ نہیں ہو سکیں۔', 'Could not load market prices.'));
      }
      setData(json);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('منڈی کا ڈیٹا دستیاب نہیں ہے۔', 'Market price feed unavailable.')
      );
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadPrices();
  }, [loadPrices]);

  useEffect(() => {
    const id = window.setInterval(() => {
      void loadPrices();
    }, 5 * 60 * 1000);
    return () => window.clearInterval(id);
  }, [loadPrices]);

  return (
    <section
      dir={isRtl ? 'rtl' : 'ltr'}
      className="min-w-0 bg-white border border-[#DCE3D7] rounded-3xl p-5 sm:p-6 space-y-4"
    >
      <div className="flex items-start justify-between gap-3 min-w-0">
        <div className="min-w-0">
          <h2 className="text-lg sm:text-xl font-bold text-[#142017] break-words">
            {t('منڈی کی قیمتیں', 'Crop Market Prices')}
          </h2>
          <p className="text-xs sm:text-sm text-[#4A594E] mt-0.5 break-words">
            {data
              ? t(
                  `سکھر اور پنجاب منڈی · فی ${data.unit}`,
                  `${data.marketLocation} · per ${data.unit}`
                )
              : t('اشاریہ ریٹ فی 40 kg', 'Indicative rates per 40 kg')}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
            {data?.isSample && (
              <span className="inline-flex items-center rounded-full bg-[#FEF7EC] border border-[#F6D7A7] px-2.5 py-0.5 text-[11px] font-bold text-[#92400E]">
                {t('نمونہ ڈیٹا', 'Sample data')}
              </span>
            )}
            {data?.dataAsOf && (
              <span className="text-[11px] font-semibold text-[#6E7D72]">
                {t('بمطابق', 'As of')}{' '}
                <span dir="ltr" className="tabular-nums">
                  {data.dataAsOf}
                </span>
              </span>
            )}
          </div>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={() => void loadPrices()}
          aria-label={t('منڈی کی قیمتیں تازہ کریں', 'Refresh crop prices')}
          className="min-h-[48px] min-w-[48px] px-3.5 py-2 rounded-2xl border border-[#DCE3D7] bg-[#F7F9F6] text-[#142017] hover:bg-[#EEF2EB] flex items-center justify-center shrink-0 disabled:opacity-50"
        >
          {loading ? (
            <Loader2 className="w-5 h-5 animate-spin text-[#157A3D]" />
          ) : (
            <RefreshCw className="w-5 h-5 text-[#157A3D]" />
          )}
        </button>
      </div>

      {loading && !data ? (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3 min-w-0">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="rounded-2xl border border-[#E5EBE1] bg-[#FAFBF9] p-4 space-y-3"
            >
              <div className="skeleton h-4 w-24 rounded-md" />
              <div className="skeleton h-6 w-32 rounded-md" />
              <div className="skeleton h-3 w-20 rounded-md" />
            </div>
          ))}
        </div>
      ) : error && !data ? (
        <div className="rounded-2xl bg-[#FEF2F2] border border-[#FECACA] p-4 text-sm text-[#B91C1C]">
          {error}
        </div>
      ) : data ? (
        <>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3 min-w-0">
            {data.items.map((item, index) => {
              const trend = getTrendBadge(item, lang);
              const TrendIcon = trend.icon;
              const cropPair = CROP_NAME_PAIRS[item.crop];
              return (
                <motion.div
                  key={item.crop}
                  initial={{ opacity: 0, y: 12 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.3 }}
                  transition={{ duration: 0.4, delay: index * 0.06, ease: [0.22, 1, 0.36, 1] }}
                  whileHover={{ y: -3 }}
                  className="min-w-0 rounded-2xl border border-[#E5EBE1] bg-[#FAFBF9] p-4 flex flex-col gap-2 transition-shadow hover:shadow-sm"
                >
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <h3 className="min-w-0 text-sm sm:text-base font-bold text-[#142017] leading-snug break-words">
                      {cropPair ? t(cropPair[0], cropPair[1]) : item.crop}
                    </h3>
                    <Sparkline
                      values={[item.previousPricePkr, item.latestPricePkr]}
                      trend={item.trend}
                      className="shrink-0"
                    />
                  </div>

                  <div dir="ltr" className="min-w-0 text-start">
                    <p className="min-w-0 text-lg sm:text-xl font-bold text-[#142017] tabular-nums leading-tight break-words">
                      Rs <AnimatedNumber value={item.latestPricePkr} />{' '}
                      <span className="text-xs sm:text-sm font-semibold text-[#4A594E]">
                        / {item.unit}
                      </span>
                    </p>
                  </div>

                  <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-1.5 pt-0.5">
                    <span dir="ltr" className="min-w-0 text-xs text-[#6E7D72] tabular-nums break-words">
                      {item.date}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 min-w-0 max-w-full rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums break-words ${trend.color} bg-white/80 border border-[#E5EBE1]`}
                    >
                      <TrendIcon className="w-3.5 h-3.5 shrink-0" />
                      <span className="min-w-0 break-words">{trend.text}</span>
                    </span>
                  </div>
                </motion.div>
              );
            })}
          </div>

          {(data.summary || data.summaryUrdu) && (
            <div className="space-y-1.5 border-t border-[#E8EDE4] pt-3 text-sm text-[#4A594E] leading-relaxed">
              {showUr && data.summaryUrdu && (
                <p dir="rtl" lang="ur" className="font-urdu text-right text-[#142017]">
                  {data.summaryUrdu}
                </p>
              )}
              {showEn && data.summary && (
                <p dir="ltr" className="text-start">
                  {data.summary}
                </p>
              )}
            </div>
          )}

          {data.isSample && (data.disclaimer || data.disclaimerUrdu) && (
            <div className="rounded-2xl bg-[#FEF7EC] border border-[#F6D7A7] px-4 py-3 text-xs sm:text-sm text-[#92400E] leading-relaxed space-y-1">
              {showUr && data.disclaimerUrdu && (
                <p dir="rtl" lang="ur" className="font-urdu text-right">
                  {data.disclaimerUrdu}
                </p>
              )}
              {showEn && data.disclaimer && (
                <p dir="ltr" className="text-start">
                  {data.disclaimer}
                </p>
              )}
            </div>
          )}
        </>
      ) : null}
    </section>
  );
}
