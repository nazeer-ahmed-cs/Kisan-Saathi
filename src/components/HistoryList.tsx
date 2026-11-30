import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  History,
  Loader2,
  LogIn,
  Mic,
  Search,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { fetchOrGetCachedTtsUrl } from '../lib/ttsPlayer';
import { useLanguage } from '../lib/i18n';
import type { ProblemType, SavedConsultation } from '../types/consultation';

interface HistoryListProps {
  items: SavedConsultation[];
  loading: boolean;
  isSignedIn: boolean;
  onSignIn: () => void;
  onDelete: (id: string) => Promise<void>;
}

const TYPE_PAIRS: Record<ProblemType, [string, string]> = {
  disease: ['بیماری', 'Disease'],
  pest: ['کیڑا', 'Pest'],
  nutrient: ['غذائی کمی', 'Nutrient'],
  unknown: ['نامعلوم', 'Unknown'],
};

const CROP_PAIRS: Record<string, [string, string]> = {
  Wheat: ['گندم', 'Wheat'],
  Cotton: ['کپاس', 'Cotton'],
  Rice: ['دھان', 'Rice'],
  Mango: ['آم', 'Mango'],
  'Market Rates': ['منڈی ریٹ', 'Market Rates'],
  'Field Weather': ['موسم و کھیت', 'Field Weather'],
  'General Advisory': ['عمومی مشورہ', 'General Advisory'],
};

function formatDateLocale(ms: number): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toLocaleDateString();
  }
}

export function HistoryList({
  items,
  loading,
  isSignedIn,
  onSignIn,
  onDelete,
}: HistoryListProps) {
  const { isRtl, showUr, showEn, t } = useLanguage();
  const [selectedCrop, setSelectedCrop] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  const [playingItemId, setPlayingItemId] = useState<string | null>(null);
  const [loadingAudioId, setLoadingAudioId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, []);

  const handlePlayHistoryReply = async (item: SavedConsultation) => {
    if (playingItemId === item.id) {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      setPlayingItemId(null);
      return;
    }

    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    setPlayingItemId(null);
    setLoadingAudioId(item.id);

    try {
      const { objectUrl } = await fetchOrGetCachedTtsUrl(item.finalReplyUrdu);
      const audio = new Audio(objectUrl);
      audioRef.current = audio;
      audio.onended = () => {
        setPlayingItemId(null);
        audioRef.current = null;
      };
      audio.onerror = () => {
        setPlayingItemId(null);
        audioRef.current = null;
      };
      setPlayingItemId(item.id);
      await audio.play();
    } catch {
      setPlayingItemId(null);
    } finally {
      setLoadingAudioId(null);
    }
  };

  const cropTabs = useMemo(() => {
    const unique = Array.from(new Set(items.map((item) => item.crop).filter(Boolean)));
    return unique.slice(0, 5);
  }, [items]);

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      if (selectedCrop !== 'all' && item.crop !== selectedCrop) {
        return false;
      }
      if (searchTerm.trim()) {
        const q = searchTerm.trim().toLowerCase();
        return (
          item.question.toLowerCase().includes(q) ||
          item.problem.toLowerCase().includes(q) ||
          item.crop.toLowerCase().includes(q) ||
          item.finalReplyUrdu.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [items, selectedCrop, searchTerm]);

  const handleConfirmDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await onDelete(id);
      setConfirmDeleteId(null);
      if (expandedId === id) {
        setExpandedId(null);
      }
    } finally {
      setDeletingId(null);
    }
  };

  if (!isSignedIn) {
    return (
      <section
        dir={isRtl ? 'rtl' : 'ltr'}
        className="bg-white border border-[#DCE3D7] rounded-3xl overflow-hidden"
      >
        <div className="relative h-44 bg-[#1B4328]">
          {!heroImgFailed && (
            <img
              src="/src/assets/images/kisan_hero_farmland_1796054607576.jpg"
              alt={t('طلوع آفتاب کے وقت پاکستان کے سرسبز کھیت', 'Pakistani green farmland at sunrise')}
              referrerPolicy="no-referrer"
              onError={() => setHeroImgFailed(true)}
              className="w-full h-full object-cover"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent flex items-end p-5">
            <h2 className="text-xl font-bold text-white">
              {t('محفوظ فارم ریکارڈ', 'Saved Farm History')}
            </h2>
          </div>
        </div>
        <div className="p-5 sm:p-6 space-y-4">
          <div className="space-y-1">
            {showUr && (
              <p className="text-base text-[#4A594E] leading-relaxed">
                اپنی فصلوں کی تشخیص، علامات اور مشورے محفوظ رکھنے کے لیے گوگل اکاؤنٹ سے لاگ ان کریں۔
              </p>
            )}
            {showEn && (
              <p dir={isRtl ? 'ltr' : undefined} className="text-xs sm:text-sm text-[#6E7D72] text-start">
                Sign in with Google to save your crop diagnoses, field symptoms, and advice history.
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onSignIn}
            className="w-full min-h-[56px] px-5 py-3.5 rounded-2xl bg-[#157A3D] text-white font-bold text-sm sm:text-base flex items-center justify-center gap-2.5 hover:bg-[#106130] transition-colors"
          >
            <LogIn className="w-5 h-5 shrink-0" />
            <span>{t('گوگل سے لاگ ان کریں', 'Sign in with Google')}</span>
          </button>
        </div>
      </section>
    );
  }

  return (
    <section
      dir={isRtl ? 'rtl' : 'ltr'}
      className="bg-white border border-[#DCE3D7] rounded-3xl p-5 sm:p-6 space-y-4"
    >
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-[#142017]">
            {t('محفوظ مشورے', 'Saved Consultations')}
          </h2>
          <p className="text-sm text-[#4A594E]">
            {t('کل ریکارڈ', 'Total saved', ' / ')}:{' '}
            <span className="tabular-nums font-bold">{items.length}</span>
          </p>
        </div>
      </div>

      {items.length > 0 && (
        <div className="space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-[#6E7D72] absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={t('فصل یا علامت تلاش کریں...', 'Search crop or symptoms...', ' / ')}
              className="w-full min-h-[48px] rounded-2xl border border-[#DCE3D7] bg-[#FAFBF9] ps-10 pe-4 py-2.5 text-sm text-[#142017] placeholder:text-[#6E7D72] focus:outline-none focus:ring-2 focus:ring-[#157A3D]"
            />
          </div>

          {cropTabs.length > 1 && (
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => setSelectedCrop('all')}
                className={`min-h-[44px] px-4 py-2 rounded-xl text-xs sm:text-sm font-bold whitespace-nowrap shrink-0 transition-colors ${
                  selectedCrop === 'all'
                    ? 'bg-[#157A3D] text-white'
                    : 'bg-[#F3F6F0] text-[#2F4034] hover:bg-[#E6ECE2]'
                }`}
              >
                {t('تمام', 'All', ' / ')}
              </button>
              {cropTabs.map((crop) => {
                const pair = CROP_PAIRS[crop];
                return (
                  <button
                    key={crop}
                    type="button"
                    onClick={() => setSelectedCrop(crop)}
                    className={`min-h-[44px] px-4 py-2 rounded-xl text-xs sm:text-sm font-bold whitespace-nowrap shrink-0 transition-colors ${
                      selectedCrop === crop
                        ? 'bg-[#157A3D] text-white'
                        : 'bg-[#F3F6F0] text-[#2F4034] hover:bg-[#E6ECE2]'
                    }`}
                  >
                    {pair ? t(pair[0], pair[1]) : crop}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {loading ? (
        <div className="py-10 text-center text-sm text-[#4A594E]">
          {t('محفوظ مشورے لوڈ ہو رہے ہیں...', 'Loading saved consultations...')}
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="py-10 text-center space-y-2">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-[#F3F6F0] text-[#4A594E] flex items-center justify-center">
            <History className="w-6 h-6" />
          </div>
          <p className="text-base font-bold text-[#142017]">
            {items.length === 0
              ? t('ابھی تک کوئی مشورہ محفوظ نہیں', 'No saved consultations yet')
              : t('کوئی ملتا جلتا ریکارڈ نہیں ملا', 'No matching records')}
          </p>
          <p className="text-sm text-[#4A594E]">
            {items.length === 0
              ? t(
                  'جب آپ فصل کا سوال بھیجیں گے تو جواب خود بخود یہاں محفوظ ہو جائے گا۔',
                  'Your questions and answers will appear here automatically.'
                )
              : t('تلاش کے الفاظ بدل کر دوبارہ دیکھیں۔', 'Try clearing your search filter.')}
          </p>
        </div>
      ) : (
        <div className="divide-y divide-[#E8EDE4]">
          {filteredItems.map((item) => {
            const isExpanded = expandedId === item.id;
            const isConfirming = confirmDeleteId === item.id;
            const pct = Math.max(0, Math.min(100, Math.round(item.confidence * 100)));
            const isItemPlaying = playingItemId === item.id;
            const isItemLoading = loadingAudioId === item.id;
            const cropPair = CROP_PAIRS[item.crop];
            const typePair = TYPE_PAIRS[item.type];

            return (
              <article key={item.id} className="py-4 first:pt-1 last:pb-1">
                <button
                  type="button"
                  onClick={() => setExpandedId(isExpanded ? null : item.id)}
                  className="w-full min-h-[56px] text-start flex items-start justify-between gap-3 py-1"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#4A594E]">
                      <span className="font-bold text-[#157A3D]">
                        {cropPair ? t(cropPair[0], cropPair[1]) : item.crop}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{t(typePair[0], typePair[1])}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {pct}% {t('اعتماد', 'conf.', ' / ')}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span dir="ltr" className="tabular-nums">
                        {formatDateLocale(item.createdAtMs)}
                      </span>
                    </div>
                    <h3 dir="auto" className="text-base font-bold text-[#142017] line-clamp-2">
                      {item.question}
                    </h3>
                    <div className="flex flex-wrap items-center gap-3 text-xs text-[#6E7D72]">
                      {item.hasAudio && (
                        <span className="inline-flex items-center gap-1">
                          <Mic className="w-3.5 h-3.5" />
                          <span>{t('آواز', 'Voice', ' / ')}</span>
                        </span>
                      )}
                      {item.hasPhoto && (
                        <span className="inline-flex items-center gap-1">
                          <Camera className="w-3.5 h-3.5" />
                          <span>{t('تصویر', 'Photo', ' / ')}</span>
                        </span>
                      )}
                      {item.needs_expert && (
                        <span className="text-[#B45309] font-bold">
                          {t('ماہر کا مشورہ ضروری', 'Officer Review')}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="min-w-[48px] min-h-[48px] flex items-center justify-center text-[#4A594E] shrink-0">
                    {isExpanded ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
                  </div>
                </button>

                {isExpanded && (
                  <div className="mt-3 pt-3 border-t border-[#F0F4ED] space-y-3">
                    {item.finalReplyUrdu && (
                      <div className="rounded-xl bg-[#F4F8F2] border border-[#DCE6D8] p-3.5 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className={`text-xs font-bold text-[#0F5C2E] ${showUr ? 'font-urdu' : ''}`}>
                            {t('آسان اردو مشورہ', 'Simple Advice (Urdu)')}
                          </span>
                          <button
                            type="button"
                            disabled={isItemLoading}
                            onClick={() => void handlePlayHistoryReply(item)}
                            className="min-h-[44px] px-3.5 py-1.5 rounded-xl bg-[#157A3D] text-white text-xs font-bold flex items-center gap-1.5 hover:bg-[#106130] disabled:opacity-60 whitespace-nowrap"
                          >
                            {isItemLoading ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : isItemPlaying ? (
                              <VolumeX className="w-4 h-4" />
                            ) : (
                              <Volume2 className="w-4 h-4" />
                            )}
                            <span>
                              {isItemPlaying
                                ? t('روکیں', 'Stop', ' / ')
                                : t('جواب سنیں', 'Play Reply', ' / ')}
                            </span>
                          </button>
                        </div>
                        <p dir="rtl" lang="ur" className="text-sm text-[#142017] font-urdu text-right">
                          {item.finalReplyUrdu}
                        </p>
                      </div>
                    )}
                    <div>
                      <span className="text-xs font-bold text-[#4A594E] block">
                        {t('خلاصہ', 'Summary')}
                      </span>
                      <p dir="auto" className="text-sm text-[#142017] leading-relaxed">
                        {item.problem}
                      </p>
                    </div>
                    {item.symptoms_seen.length > 0 && (
                      <div>
                        <span className="text-xs font-bold text-[#4A594E] block mb-1">
                          {t('علامات', 'Symptoms')}
                        </span>
                        <ul className="space-y-1">
                          {item.symptoms_seen.map((s, idx) => (
                            <li key={idx} dir="auto" className="text-sm text-[#142017] leading-relaxed">
                              • {s}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {item.recommended_actions.length > 0 && (
                      <div>
                        <span className="text-xs font-bold text-[#4A594E] block mb-1.5">
                          {t('تجویز کردہ اقدامات', 'Recommended Actions')}
                        </span>
                        <ul className="space-y-1.5">
                          {item.recommended_actions.map((step, idx) => (
                            <li
                              key={idx}
                              className="text-sm text-[#142017] flex items-start gap-2 leading-relaxed"
                            >
                              <span className="tabular-nums font-bold text-[#157A3D]">
                                {idx + 1}.
                              </span>
                              <span dir="auto">{step}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {item.agentsCalled.length > 0 && (
                      <p dir="auto" className="text-xs text-[#6E7D72]">
                        {t('ایجنٹس', 'Agents', ' / ')}: {item.agentsCalled.join(' · ')}
                      </p>
                    )}

                    <div className="pt-2 flex items-center justify-end gap-2">
                      {!isConfirming ? (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(item.id)}
                          className="min-h-[48px] px-4 py-2 rounded-xl text-sm font-bold text-[#B91C1C] hover:bg-[#FEF2F2] flex items-center gap-1.5 transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                          <span>{t('حذف کریں', 'Delete')}</span>
                        </button>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs text-[#4A594E]">
                            {t('حذف کریں؟', 'Confirm delete?', ' / ')}
                          </span>
                          <button
                            type="button"
                            disabled={deletingId === item.id}
                            onClick={() => void handleConfirmDelete(item.id)}
                            className="min-h-[48px] px-4 py-2 rounded-xl bg-[#B91C1C] text-white text-xs sm:text-sm font-bold hover:bg-[#991B1B]"
                          >
                            {deletingId === item.id
                              ? t('حذف ہو رہا ہے...', 'Deleting...')
                              : t('جی ہاں', 'Confirm', ' / ')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="min-h-[48px] px-4 py-2 rounded-xl border border-[#DCE3D7] text-xs sm:text-sm font-bold text-[#142017]"
                          >
                            {t('منسوخ', 'Cancel', ' / ')}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
