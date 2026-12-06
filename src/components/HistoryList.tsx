import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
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
import { SafeMarkdown } from './SafeMarkdown';

interface HistoryListProps {
  items: SavedConsultation[];
  loading: boolean;
  isSignedIn: boolean;
  onSignIn: () => void;
  onGuestSignIn: () => void;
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
  'Outside Supported Crops': ['معاون فصلوں سے باہر', 'Outside Supported Crops'],
  'Unsupported Crop': ['غیر معاون فصل', 'Outside Supported Crops'],
  'Unsupported/Unknown': ['فصل واضح نہیں', 'Outside Supported Crops'],
  Unknown: ['فصل واضح نہیں', 'Crop Not Recognized'],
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
  onGuestSignIn,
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
  const [traceOpenId, setTraceOpenId] = useState<string | null>(null);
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

  const signInBanner = !isSignedIn ? (
    <div className="rounded-2xl border border-[#DCE3D7] bg-[#F7F9F6] p-4 space-y-3">
      <p className="text-sm text-[#4A594E]">
        {t(
          'لاگ ان کریں تاکہ مشورے محفوظ رہیں۔ گوگل کے بغیر بطور مہمان بھی محفوظ کر سکتے ہیں۔',
          'Sign in to save consultations. You can also continue as guest without Google.'
        )}
      </p>
      <div className="flex flex-col sm:flex-row gap-2">
        <button
          type="button"
          onClick={onSignIn}
          className="min-h-[44px] px-4 py-2 rounded-xl bg-[#157A3D] text-white text-sm font-bold flex items-center justify-center gap-2 whitespace-nowrap"
        >
          <LogIn className="w-4 h-4" />
          <span>{t('گوگل سے لاگ ان', 'Sign in with Google')}</span>
        </button>
        <button
          type="button"
          onClick={onGuestSignIn}
          className="min-h-[44px] px-4 py-2 rounded-xl bg-white border border-[#C6DBC0] text-[#124E2A] text-sm font-bold flex items-center justify-center gap-2 whitespace-nowrap"
        >
          <span>{t('بطور مہمان', 'Continue as guest')}</span>
        </button>
      </div>
    </div>
  ) : null;

  return (
    <section
      dir={isRtl ? 'rtl' : 'ltr'}
      className="w-full min-w-0 bg-white border border-[#DCE3D7] rounded-3xl p-4 sm:p-6 space-y-4"
    >
      <div className="flex items-center justify-between gap-3 min-w-0">
        <div className="min-w-0">
          <h2 className="text-lg sm:text-xl font-bold text-[#142017] break-words">
            {t('محفوظ مشورے', 'Saved Consultations')}
          </h2>
          <p className="text-sm text-[#4A594E]">
            {t('کل ریکارڈ', 'Total saved', ' / ')}:{' '}
            <span className="tabular-nums font-bold">{items.length}</span>
          </p>
        </div>
      </div>
      {signInBanner}

      {items.length > 0 && (
        <div className="space-y-3 min-w-0">
          <div className="relative min-w-0">
            <Search className="w-4 h-4 text-[#6E7D72] absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchTerm}
              dir="auto"
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={t('فصل یا علامت تلاش کریں...', 'Search crop or symptoms...', ' / ')}
              className="w-full min-w-0 min-h-[48px] rounded-2xl border border-[#DCE3D7] bg-[#FAFBF9] ps-10 pe-4 py-2.5 text-base text-[#142017] placeholder:text-[#6E7D72] focus:outline-none focus:ring-2 focus:ring-[#157A3D]"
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
        <div className="divide-y divide-[#E8EDE4] min-w-0">
          {filteredItems.map((item) => {
            const isExpanded = expandedId === item.id;
            const isConfirming = confirmDeleteId === item.id;
            const pct = Math.max(0, Math.min(100, Math.round(item.confidence * 100)));
            const isItemPlaying = playingItemId === item.id;
            const isItemLoading = loadingAudioId === item.id;
            const cropPair = CROP_PAIRS[item.crop];
            const typePair = TYPE_PAIRS[item.type];

            const traceOpen = traceOpenId === item.id;
            return (
              <motion.article
                key={item.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
                className="py-4 first:pt-1 last:pb-1 min-w-0"
              >
                <button
                  type="button"
                  onClick={() => setExpandedId(isExpanded ? null : item.id)}
                  className="w-full min-w-0 min-h-[56px] text-start flex items-start justify-between gap-3 py-1"
                >
                  <div className="flex gap-3 min-w-0 flex-1">
                    {item.photoThumbnail ? (
                      <img src={item.photoThumbnail} alt="" className="w-14 h-14 rounded-xl object-cover border border-[#DCE3D7] shrink-0" />
                    ) : null}
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#4A594E]">
                        <span className="font-bold text-[#157A3D]">
                          {cropPair ? t(cropPair[0], cropPair[1]) : item.crop}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums font-semibold text-[#142017]">{pct}% {t('اعتماد', 'confidence')}</span>
                        <span aria-hidden="true">·</span>
                        <span>{t(typePair[0], typePair[1])}</span>
                        <span aria-hidden="true">·</span>
                        <span dir="ltr" className="tabular-nums">{formatDateLocale(item.createdAtMs)}</span>
                      </div>
                      <h3 dir="auto" className="text-base font-bold text-[#142017] line-clamp-2 break-words">{item.question}</h3>
                      <p dir="auto" className="text-xs text-[#6E7D72] line-clamp-1 break-words">{item.problem}</p>
                      <div className="flex flex-wrap items-center gap-3 text-xs text-[#6E7D72]">
                        {item.hasAudio && <span className="inline-flex items-center gap-1"><Mic className="w-3.5 h-3.5" />{t('آواز', 'Voice')}</span>}
                        {item.hasPhoto && <span className="inline-flex items-center gap-1"><Camera className="w-3.5 h-3.5" />{t('تصویر', 'Photo')}</span>}
                        {item.needs_expert && <span className="text-[#B45309] font-bold">{t('ماہر ضروری', 'Officer Review')}</span>}
                      </div>
                    </div>
                  </div>
                  <div className="min-w-[48px] min-h-[48px] flex items-center justify-center text-[#4A594E] shrink-0">
                    {isExpanded ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
                  </div>
                </button>

                <AnimatePresence initial={false}>
                  {isExpanded && (
                    <motion.div
                      key="history-details"
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
                      className="overflow-hidden"
                    >
                      <div className="mt-3 pt-3 border-t border-[#F0F4ED] space-y-3 min-w-0">
                    {item.finalReplyUrdu && (
                      <div className="rounded-xl bg-[#F4F8F2] border border-[#DCE6D8] p-3.5 space-y-2.5 min-w-0">
                        <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                          <span className={`text-xs font-bold text-[#0F5C2E] ${showUr ? 'font-urdu' : ''}`}>
                            {t('آسان اردو مشورہ', 'Simple Advice (Urdu)')}
                          </span>
                          <button
                            type="button"
                            disabled={isItemLoading}
                            onClick={() => void handlePlayHistoryReply(item)}
                            className="min-h-[44px] px-3.5 py-1.5 rounded-xl bg-[#157A3D] text-white text-xs font-bold flex items-center gap-1.5 hover:bg-[#106130] disabled:opacity-60 whitespace-nowrap shrink-0"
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
                        <SafeMarkdown
                          text={item.finalReplyUrdu}
                          className="text-sm text-[#142017] font-urdu"
                        />
                      </div>
                    )}
                    <div className="min-w-0">
                      <span className="text-xs font-bold text-[#4A594E] block">
                        {t('خلاصہ', 'Summary')}
                      </span>
                      <SafeMarkdown text={item.problem} className="text-sm text-[#142017]" />
                    </div>
                    {item.symptoms_seen.length > 0 && (
                      <div className="min-w-0">
                        <span className="text-xs font-bold text-[#4A594E] block mb-1">
                          {t('علامات', 'Symptoms')}
                        </span>
                        <ul className="space-y-1 min-w-0">
                          {item.symptoms_seen.map((s, idx) => (
                            <li key={idx} className="text-sm text-[#142017] flex items-start gap-1.5 min-w-0">
                              <span aria-hidden="true" className="shrink-0">•</span>
                              <div className="min-w-0 flex-1">
                                <SafeMarkdown text={s} />
                              </div>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {item.recommended_actions.length > 0 && (
                      <div className="min-w-0">
                        <span className="text-xs font-bold text-[#4A594E] block mb-1.5">
                          {t('تجویز کردہ اقدامات', 'Recommended Actions')}
                        </span>
                        <ul className="space-y-1.5 min-w-0">
                          {item.recommended_actions.map((step, idx) => (
                            <li
                              key={idx}
                              className="text-sm text-[#142017] flex items-start gap-2 min-w-0"
                            >
                              <span className="tabular-nums font-bold text-[#157A3D] shrink-0">
                                {idx + 1}.
                              </span>
                              <div className="min-w-0 flex-1">
                                <SafeMarkdown text={step} />
                              </div>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {(item.agentTrace.length > 0 || item.agentsCalled.length > 0) && (
                      <div className="rounded-xl border border-[#E5EBE1] bg-[#FAFBF9]">
                        <button
                          type="button"
                          onClick={() => setTraceOpenId(traceOpen ? null : item.id)}
                          className="w-full min-w-0 min-h-[44px] px-3.5 py-2 text-sm font-bold text-[#142017] flex items-center justify-between gap-2"
                        >
                          <span>{t('ایجنٹ ٹریس', 'Agent Trace')}</span>
                          {traceOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                        </button>
                        {traceOpen && (
                          <div className="px-3.5 pb-3 space-y-2 text-xs text-[#4A594E]">
                            {item.agentsCalled.length > 0 && <p dir="auto">{t('ایجنٹس', 'Agents')}: {item.agentsCalled.join(' · ')}</p>}
                            {item.agentTrace.map((step, idx) => (
                              <div key={`${item.id}-trace-${idx}`} className="rounded-lg bg-white border border-[#E5EBE1] p-2.5">
                                <div className="flex flex-wrap gap-2 font-semibold text-[#142017]">
                                  <span>{step.agent}</span>
                                  <span className="text-[#6E7D72]">{step.model_used}</span>
                                  <span className="tabular-nums">{step.duration_ms}ms</span>
                                  {step.fallback_used && <span className="text-[#B45309]">{t('فالبیک', 'fallback')}</span>}
                                </div>
                                {step.output_summary && <p dir="auto" className="mt-1">{step.output_summary}</p>}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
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
                    </motion.div>
                  )}
                </AnimatePresence>
              </motion.article>
            );
          })}
        </div>
      )}
    </section>
  );
}
