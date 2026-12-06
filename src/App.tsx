import { useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { AnimatePresence, motion, useScroll, useSpring } from 'motion/react';
import {
  Camera,
  CloudSun,
  History,
  Languages,
  Loader2,
  LogIn,
  LogOut,
  MessageSquare,
  Mic,
  Phone,
  PlusCircle,
  Send,
  Sparkles,
  Sprout,
  TrendingUp,
} from 'lucide-react';
import { AnimatedNumber } from './components/AnimatedNumber';
import { CropPhotoCard, type UploadedCropImage } from './components/CropPhotoCard';
import { Reveal } from './components/Reveal';
import heroFarmland from './assets/images/kisan_hero_farmland_1796054607576.jpg';
import { DiagnosisResultCard } from './components/DiagnosisResultCard';
import { FieldConditionsCard } from './components/FieldConditionsCard';
import { GeminiChatbot } from './components/GeminiChatbot';
import { HistoryList } from './components/HistoryList';
import { LiveVoiceAdvisor } from './components/LiveVoiceAdvisor';
import { MarketPricesCard } from './components/MarketPricesCard';
import { VoiceRecorderCard, type RecordedAudio } from './components/VoiceRecorderCard';
import { useLanguage, type LanguageMode } from './lib/i18n';
import { auth, signInAsGuest, signInWithGoogle, signOutFarmer } from './lib/firebase';
import type {
  ConsultationInputMeta,
  DiagnosisResponse,
  SavedConsultation,
} from './types/consultation';

type WorkspaceView = 'diagnose' | 'chat' | 'live' | 'history';

const HERO_HIGHLIGHTS = [
  { ur: 'آواز سے سوال پوچھیں — فوری اردو جواب', en: 'Ask by voice — instant Urdu answers' },
  { ur: 'تصویر بھیجیں — بیماری پہچانیں', en: 'Send a photo — detect crop disease' },
  { ur: '۳ دن کا موسم اور سپرے کا وقت', en: '3-day weather & spray timing' },
  { ur: 'تازہ منڈی قیمتیں — گندم، کپاس، دھان، آم', en: 'Fresh mandi rates — wheat, cotton, rice, mango' },
];

const HERO_STATS = [
  { value: 4, suffix: '', ur: 'فصلیں', en: 'Crops' },
  { value: 3, suffix: '', ur: 'دن موسم', en: 'Day weather' },
  { value: 24, suffix: '/7', ur: 'دستیاب', en: 'Available' },
];

export default function App() {
  const { lang, setLang, isRtl, showUr, showEn, t } = useLanguage();
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [activeView, setActiveView] = useState<WorkspaceView>('diagnose');
  const [heroIndex, setHeroIndex] = useState(0);

  const { scrollYProgress } = useScroll();
  const progressScale = useSpring(scrollYProgress, {
    stiffness: 120,
    damping: 30,
    restDelta: 0.001,
  });

  useEffect(() => {
    const id = window.setInterval(() => {
      setHeroIndex((prev) => (prev + 1) % HERO_HIGHLIGHTS.length);
    }, 3400);
    return () => window.clearInterval(id);
  }, []);

  const [recordedAudio, setRecordedAudio] = useState<RecordedAudio | null>(null);
  const [textQuestion, setTextQuestion] = useState('');
  const [cropImage, setCropImage] = useState<UploadedCropImage | null>(null);

  const [isDiagnosing, setIsDiagnosing] = useState(false);
  const [diagnoseStatus, setDiagnoseStatus] = useState<{ en: string; ur: string } | null>(null);
  const [diagnoseError, setDiagnoseError] = useState<string | null>(null);
  const [diagnosis, setDiagnosis] = useState<DiagnosisResponse | null>(null);

  const [isSaving, setIsSaving] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [historyItems, setHistoryItems] = useState<SavedConsultation[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [farmLocation, setFarmLocation] = useState<{
    lat: number;
    lon: number;
    label: string;
  } | null>(null);

  const pendingSaveRef = useRef<{
    diagnosis: DiagnosisResponse;
    meta: ConsultationInputMeta;
  } | null>(null);
  const resultSectionRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(
      auth,
      (currentUser) => {
        setUser(currentUser);
        setAuthReady(true);
      },
      (error) => {
        console.error('Auth state error:', error);
        setUser(null);
        setAuthReady(true);
        setAuthError(
          'لاگ ان کی حالت معلوم نہیں ہو سکی۔ براہِ کرم صفحہ دوبارہ لوڈ کریں۔ / Could not determine sign-in state. Please refresh.'
        );
      }
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!authReady || !user) {
      setHistoryItems([]);
      setHistoryLoading(false);
      return;
    }

    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    setHistoryLoading(true);

    void import('./lib/firestore')
      .then(({ subscribeToConsultations }) => {
        if (cancelled) return;
        unsubscribe = subscribeToConsultations(
          user.uid,
          (items) => {
            setHistoryItems(items);
            setHistoryLoading(false);
          },
          (err) => {
            console.error('History subscription error:', err);
            setHistoryLoading(false);
          }
        );
      })
      .catch((err) => {
        console.error('History subscription error:', err);
        if (!cancelled) setHistoryLoading(false);
      });

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [authReady, user]);

  const persistConsultation = async (
    uid: string,
    result: DiagnosisResponse,
    meta: ConsultationInputMeta
  ) => {
    setIsSaving(true);
    setSaveError(null);
    try {
      const { saveConsultationToFirestore } = await import('./lib/firestore');
      await saveConsultationToFirestore(uid, result, meta);
      setIsSaved(true);
      pendingSaveRef.current = null;
    } catch (err) {
      console.error('Save consultation error:', err);
      setSaveError(
        t('مشورہ محفوظ نہیں ہو سکا۔ دوبارہ کوشش کریں۔', 'Could not save consultation. Please try again.')
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleSignIn = async () => {
    setAuthError(null);
    try {
      const signedInUser = await signInWithGoogle();
      if (pendingSaveRef.current && signedInUser) {
        const pending = pendingSaveRef.current;
        await persistConsultation(signedInUser.uid, pending.diagnosis, pending.meta);
      }
    } catch (err) {
      console.error('Sign in failed:', err);
      setAuthError(
        t(
          'گوگل لاگ ان مکمل نہیں ہو سکا۔ بطور مہمان جاری رکھیں۔',
          'Google sign-in did not complete. Continue as guest to save history.'
        )
      );
    }
  };

  const handleGuestSignIn = async () => {
    setAuthError(null);
    try {
      const guest = await signInAsGuest();
      if (pendingSaveRef.current && guest) {
        const pending = pendingSaveRef.current;
        await persistConsultation(guest.uid, pending.diagnosis, pending.meta);
      }
    } catch (err) {
      console.error('Guest sign in failed:', err);
      const message = err instanceof Error ? err.message : '';
      setAuthError(
        message ||
          t('مہمان لاگ ان مکمل نہیں ہو سکا۔ دوبارہ کوشش کریں۔', 'Guest sign-in did not complete. Please try again.')
      );
    }
  };

  const handleSignOut = async () => {
    setAuthError(null);
    try {
      await signOutFarmer();
    } catch (err) {
      console.error('Sign out failed:', err);
    }
  };

  const canSubmit =
    !isDiagnosing &&
    (Boolean(recordedAudio) || Boolean(cropImage) || textQuestion.trim().length > 0);

  const handleSubmit = async () => {
    if (!canSubmit) return;

    setIsDiagnosing(true);
    setDiagnoseStatus(null);
    setDiagnoseError(null);
    setDiagnosis(null);
    setIsSaved(false);
    setSaveError(null);

    const meta: ConsultationInputMeta = {
      hasAudio: Boolean(recordedAudio),
      hasPhoto: Boolean(cropImage),
      audioDurationSec: recordedAudio?.durationSec ?? 0,
    };

    const requestBody = JSON.stringify({
      audioBase64: recordedAudio?.base64 ?? '',
      audioMimeType: recordedAudio?.mimeType ?? '',
      imageBase64: cropImage?.base64 ?? '',
      imageMimeType: cropImage?.mimeType ?? '',
      textQuestion: textQuestion.trim(),
      lat: farmLocation?.lat,
      lon: farmLocation?.lon,
      locationLabel: farmLocation?.label,
    });

    const sleepMs = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    try {
      const delays = [1000, 2000];
      let resolvedData: DiagnosisResponse | null = null;

      for (let attempt = 0; attempt <= delays.length; attempt++) {
        const response = await fetch('/api/diagnose', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream, application/json',
            'X-Progress-Stream': '1',
          },
          body: requestBody,
        });

        const contentType = response.headers.get('content-type') || '';

        if (!response.ok) {
          const errJson = (await response.json().catch(() => ({}))) as { error?: string };
          const msg = errJson.error || t('فصل کی تشخیص مکمل نہیں ہو سکی۔', 'Could not diagnose crop.');
          if ((response.status === 429 || response.status === 503) && attempt < delays.length) {
            setDiagnoseStatus({
              en: 'The server is busy, retrying...',
              ur: 'سرور مصروف ہے، دوبارہ کوشش کی جا رہی ہے...',
            });
            await sleepMs(delays[attempt]);
            continue;
          }
          throw new Error(msg);
        }

        if (contentType.includes('text/event-stream') && response.body) {
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          let sseRetryableStatus: number | null = null;
          let sseErrorMsg = '';

          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() ?? '';

            for (const line of lines) {
              const clean = line.trim();
              if (!clean.startsWith('data:')) continue;
              const jsonText = clean.slice(5).trim();
              if (!jsonText) continue;

              const evt = JSON.parse(jsonText) as {
                type?: string;
                message?: string;
                messageUrdu?: string;
                data?: DiagnosisResponse;
                error?: string;
                status?: number;
              };

              if (evt.type === 'status') {
                setDiagnoseStatus({
                  en: evt.message || 'The server is busy, retrying...',
                  ur: evt.messageUrdu || 'سرور مصروف ہے، دوبارہ کوشش کی جا رہی ہے...',
                });
              } else if (evt.type === 'result' && evt.data) {
                resolvedData = evt.data;
              } else if (evt.type === 'error') {
                sseRetryableStatus = evt.status ?? 500;
                sseErrorMsg =
                  evt.error || t('فصل کی تشخیص مکمل نہیں ہو سکی۔', 'Could not diagnose crop.');
              }
            }
          }

          if (resolvedData) break;
          if ((sseRetryableStatus === 429 || sseRetryableStatus === 503) && attempt < delays.length) {
            setDiagnoseStatus({
              en: 'The server is busy, retrying...',
              ur: 'سرور مصروف ہے، دوبارہ کوشش کی جا رہی ہے...',
            });
            await sleepMs(delays[attempt]);
            continue;
          }
          throw new Error(sseErrorMsg || t('فصل کی تشخیص مکمل نہیں ہو سکی۔', 'Could not diagnose crop.'));
        } else {
          const data = (await response.json()) as DiagnosisResponse & { error?: string };
          resolvedData = data;
          break;
        }
      }

      if (!resolvedData) {
        throw new Error(t('فصل کی تشخیص مکمل نہیں ہو سکی۔', 'Could not diagnose crop.'));
      }

      setDiagnosis(resolvedData);

      window.setTimeout(() => {
        resultSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 100);

      if (user) {
        await persistConsultation(user.uid, resolvedData, meta);
      } else {
        pendingSaveRef.current = { diagnosis: resolvedData, meta };
      }
    } catch (err) {
      setDiagnoseError(
        err instanceof Error
          ? err.message
          : t('نیٹ ورک یا سرور میں خرابی آئی ہے۔', 'Network or server error. Please try again.')
      );
    } finally {
      setDiagnoseStatus(null);
      setIsDiagnosing(false);
    }
  };

  const handleReset = () => {
    if (recordedAudio?.objectUrl) {
      URL.revokeObjectURL(recordedAudio.objectUrl);
    }
    setRecordedAudio(null);
    setTextQuestion('');
    setCropImage(null);
    setDiagnosis(null);
    setDiagnoseStatus(null);
    setDiagnoseError(null);
    setIsSaved(false);
    setSaveError(null);
    pendingSaveRef.current = null;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDeleteHistory = async (id: string) => {
    const { deleteConsultationFromFirestore } = await import('./lib/firestore');
    await deleteConsultationFromFirestore(id);
  };

  const desktopMainMode: 'diagnose' | 'chat' | 'live' =
    activeView === 'history' ? 'diagnose' : activeView;

  const languageOptions: { value: LanguageMode; label: string }[] = [
    { value: 'both', label: 'Both · دونوں' },
    { value: 'ur', label: 'اردو' },
    { value: 'en', label: 'English' },
  ];

  return (
    <div
      dir={isRtl ? 'rtl' : 'ltr'}
      data-lang={lang}
      className="relative isolate w-full min-h-dvh bg-[#F6F8F4] text-[#142017] pb-[calc(5.25rem+env(safe-area-inset-bottom))] lg:pb-12"
    >
      {/* Scroll progress */}
      <motion.div
        aria-hidden="true"
        style={{ scaleX: progressScale }}
        className="fixed top-0 inset-x-0 z-50 h-1 origin-left bg-gradient-to-r from-[#157A3D] via-[#3FA968] to-[#B45309]"
      />

      {/* Decorative animated background */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
        <div className="blob-a absolute -top-24 -left-24 h-72 w-72 rounded-full bg-[#157A3D]/10 blur-3xl" />
        <div className="blob-b absolute top-1/3 -right-24 h-80 w-80 rounded-full bg-[#B45309]/10 blur-3xl" />
        <div className="blob-c absolute bottom-0 left-1/3 h-72 w-72 rounded-full bg-[#0F766E]/10 blur-3xl" />
      </div>

      {/* Compact Sticky Top Bar */}
      <header className="sticky top-0 z-30 h-14 w-full bg-white/95 backdrop-blur-md border-b border-[#DCE3D7]">
        <div className="w-full max-w-7xl mx-auto h-full px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-2 sm:gap-6 min-w-0">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveView('diagnose');
            }}
            className="flex items-center gap-2 text-[#142017] min-w-0"
          >
            <span className="w-9 h-9 rounded-xl bg-[#157A3D] text-white flex items-center justify-center shrink-0">
              <Sprout className="w-5 h-5 sway" />
            </span>
            <span className="text-sm sm:text-lg font-bold tracking-tight truncate">
              {t('کسان ساتھی', 'Kisan Saathi')}
            </span>
          </a>

          <nav className="hidden lg:flex items-center gap-6 text-sm font-bold text-[#4A594E] shrink-0">
            <button
              type="button"
              onClick={() => setActiveView('diagnose')}
              className={`min-h-[44px] py-1 transition-colors whitespace-nowrap shrink-0 ${
                desktopMainMode === 'diagnose'
                  ? 'text-[#157A3D] underline underline-offset-8 decoration-2'
                  : 'hover:text-[#142017]'
              }`}
            >
              {t('فصل جانچ', 'Diagnose', ' / ')}
            </button>
            <button
              type="button"
              onClick={() => setActiveView('chat')}
              className={`min-h-[44px] py-1 transition-colors whitespace-nowrap shrink-0 ${
                desktopMainMode === 'chat'
                  ? 'text-[#157A3D] underline underline-offset-8 decoration-2'
                  : 'hover:text-[#142017]'
              }`}
            >
              {t('مشیر چیٹ', 'Chat', ' / ')}
            </button>
            <button
              type="button"
              onClick={() => setActiveView('live')}
              className={`min-h-[44px] py-1 transition-colors whitespace-nowrap shrink-0 ${
                desktopMainMode === 'live'
                  ? 'text-[#157A3D] underline underline-offset-8 decoration-2'
                  : 'hover:text-[#142017]'
              }`}
            >
              {t('لائیو', 'Live', ' / ')}
            </button>
            <a
              href="#history-section"
              className="min-h-[44px] flex items-center py-1 hover:text-[#142017] transition-colors whitespace-nowrap shrink-0"
            >
              {t('ریکارڈ', 'History', ' / ')}
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            {!authReady ? (
              <span className="text-xs text-[#6E7D72] whitespace-nowrap">...</span>
            ) : user ? (
              <button
                type="button"
                onClick={handleSignOut}
                className="min-h-[44px] px-3 sm:px-3.5 py-1.5 rounded-xl border border-[#DCE3D7] bg-[#F7F9F6] text-xs sm:text-sm font-bold text-[#142017] hover:bg-[#EEF2EB] flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                <span className="max-w-[84px] sm:max-w-[96px] truncate">
                  {user.displayName?.split(' ')[0] || t('کسان', 'Farmer')}
                </span>
                <span className="hidden sm:inline text-[#4A594E]">
                  · {t('خروج', 'Sign out', ' / ')}
                </span>
                <LogOut className="w-4 h-4 text-[#4A594E] shrink-0" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSignIn}
                className="min-h-[44px] px-3 sm:px-3.5 py-1.5 rounded-xl bg-[#157A3D] text-white text-xs sm:text-sm font-bold hover:bg-[#106130] flex items-center gap-1.5 sm:gap-2 whitespace-nowrap shrink-0 transition-colors"
              >
                <LogIn className="w-4 h-4 shrink-0" />
                <span>{t('لاگ ان', 'Sign in', ' / ')}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {authError && (
        <div className="w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-4">
          <div className="bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] rounded-2xl px-4 py-3 text-sm break-words">
            {authError}
          </div>
        </div>
      )}

      {/* Main Content */}
      <main id="top" className="w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-5 sm:pt-7">
        {/* Hero Banner */}
        <motion.section
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
          className="mb-5 overflow-hidden rounded-3xl border border-[#DCE3D7] bg-white shadow-sm"
        >
          <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
            <div className="order-2 lg:order-1 lg:col-span-7 p-5 sm:p-7 flex flex-col justify-center gap-3 min-w-0">
              <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-[#EEF5EB] border border-[#C6DBC0] px-3 py-1 text-[11px] sm:text-xs font-bold text-[#124E2A]">
                <Sprout className="w-3.5 h-3.5" />
                {t('پاکستانی کسانوں کا ڈیجیٹل ساتھی', 'Digital companion for Pakistani farmers')}
              </span>
              <h1 className="text-xl sm:text-3xl font-bold text-[#142017] leading-snug break-words">
                {t('فصل کی تشخیص اور زرعی مشورہ', 'Crop Diagnosis & Advisory')}
              </h1>
              {showUr && (
                <p className="text-sm sm:text-base text-[#4A594E] break-words">
                  گندم، کپاس، دھان اور آم کے لیے آواز اور تصویر سے آسان مشورہ، موسم اور منڈی کی قیمتیں
                </p>
              )}
              {showEn && (
                <p dir={isRtl ? 'ltr' : undefined} className="text-xs sm:text-sm text-[#4A594E] text-start break-words">
                  Voice &amp; photo crop doctor, 3-day weather advisory, and mandi prices for Wheat, Cotton, Rice &amp; Mango.
                </p>
              )}

              {/* Auto-rotating highlight */}
              <div className="flex items-center gap-2 min-h-[26px] min-w-0">
                <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#157A3D] opacity-60" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-[#157A3D]" />
                </span>
                <div className="min-w-0 flex-1">
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.span
                      key={heroIndex}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -8 }}
                      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
                      className="block text-xs sm:text-sm font-semibold text-[#0F5C2E] leading-snug"
                    >
                      {t(HERO_HIGHLIGHTS[heroIndex].ur, HERO_HIGHLIGHTS[heroIndex].en)}
                    </motion.span>
                  </AnimatePresence>
                </div>
              </div>

              {/* Animated stats */}
              <div className="grid grid-cols-3 gap-2 pt-1 max-w-md">
                {HERO_STATS.map((stat) => (
                  <div
                    key={stat.en}
                    className="rounded-xl bg-[#F7F9F6] border border-[#E5EBE1] px-2.5 py-2 text-center"
                  >
                    <div className="text-base sm:text-lg font-bold text-[#157A3D] tabular-nums leading-tight">
                      <AnimatedNumber value={stat.value} suffix={stat.suffix} />
                    </div>
                    <div className="text-[10px] sm:text-[11px] text-[#4A594E] font-semibold">
                      {t(stat.ur, stat.en)}
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                {[
                  { icon: Mic, ur: 'آواز سے سوال', en: 'Voice' },
                  { icon: Camera, ur: 'تصویر سے تشخیص', en: 'Photo' },
                  { icon: CloudSun, ur: '۳ دن کا موسم', en: 'Weather' },
                  { icon: TrendingUp, ur: 'منڈی قیمتیں', en: 'Mandi' },
                ].map((chip) => {
                  const ChipIcon = chip.icon;
                  return (
                    <span
                      key={chip.en}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#F7F9F6] border border-[#E5EBE1] px-2.5 py-1.5 text-[11px] sm:text-xs font-semibold text-[#2F4034]"
                    >
                      <ChipIcon className="w-3.5 h-3.5 text-[#157A3D]" />
                      {t(chip.ur, chip.en)}
                    </span>
                  );
                })}
              </div>
            </div>

            <div className="order-1 lg:order-2 lg:col-span-5 relative min-h-[200px] sm:min-h-[240px] overflow-hidden bg-[#0B3D20]">
              <img
                src={heroFarmland}
                alt={t('سرسبز گندم کا کھیت', 'Lush green wheat farmland')}
                className="absolute inset-0 h-full w-full object-cover hero-zoom"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#0B3D20]/80 via-[#0B3D20]/15 to-transparent" />
              <div className="float-slow absolute bottom-3 inset-x-3 flex items-center gap-2.5 rounded-2xl bg-white/90 backdrop-blur-md px-3.5 py-2.5 shadow-lg">
                <span className="w-9 h-9 rounded-xl bg-[#157A3D] text-white flex items-center justify-center shrink-0">
                  <Sparkles className="w-5 h-5" />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-bold text-[#142017]">
                    {t('مصنوعی ذہانت سے فصل کی دیکھ بھال', 'AI-powered crop care')}
                  </span>
                  <span className="block text-[11px] text-[#4A594E]">
                    {t('گندم · کپاس · دھان · آم', 'Wheat · Cotton · Rice · Mango')}
                  </span>
                </span>
              </div>
            </div>
          </div>
        </motion.section>

        {/* Language Switcher & Desktop Mode Switcher */}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-2.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0 shrink-0">
            {/* Language Switcher (Visible on Mobile & Desktop) */}
            <div
              role="group"
              aria-label={t('زبان تبدیل کریں', 'Switch language')}
              className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#E9EFE5] rounded-2xl max-w-full min-w-0"
            >
              <span className="px-2 text-[#157A3D] flex items-center shrink-0" aria-hidden="true">
                <Languages className="w-4 h-4" />
              </span>
              {languageOptions.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={lang === opt.value}
                  onClick={() => setLang(opt.value)}
                  className={`min-h-[44px] px-3 py-1.5 rounded-xl text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                    lang === opt.value
                      ? 'bg-white text-[#142017] shadow-xs'
                      : 'text-[#4A594E] hover:text-[#142017]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div
              role="tablist"
              aria-label={t('اسسٹنٹ موڈ', 'Assistant Mode', ' / ')}
              className="hidden lg:inline-flex items-center gap-1 p-1 bg-[#E9EFE5] rounded-2xl shrink-0"
            >
              <button
                type="button"
                role="tab"
                aria-selected={desktopMainMode === 'diagnose'}
                onClick={() => setActiveView('diagnose')}
                className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  desktopMainMode === 'diagnose'
                    ? 'bg-white text-[#142017] shadow-xs'
                    : 'text-[#4A594E] hover:text-[#142017]'
                }`}
              >
                <Mic className="w-4 h-4 shrink-0" />
                <span>{t('تشخیص', 'Diagnose')}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={desktopMainMode === 'chat'}
                onClick={() => setActiveView('chat')}
                className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  desktopMainMode === 'chat'
                    ? 'bg-white text-[#142017] shadow-xs'
                    : 'text-[#4A594E] hover:text-[#142017]'
                }`}
              >
                <MessageSquare className="w-4 h-4 shrink-0" />
                <span>{t('چیٹ', 'Chat')}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={desktopMainMode === 'live'}
                onClick={() => setActiveView('live')}
                className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  desktopMainMode === 'live'
                    ? 'bg-white text-[#142017] shadow-xs'
                    : 'text-[#4A594E] hover:text-[#142017]'
                }`}
              >
                <Phone className="w-4 h-4 shrink-0" />
                <span>{t('لائیو', 'Live')}</span>
              </button>
            </div>
          </div>
        </div>

        <div dir="ltr" className="w-full grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
          {/* Primary Workspace Column (2/3 on lg+) */}
          <div
            dir={isRtl ? 'rtl' : 'ltr'}
            className={`w-full lg:col-span-8 min-w-0 space-y-5 ${
              activeView === 'history' ? 'hidden lg:block' : 'block'
            }`}
          >
            {desktopMainMode === 'diagnose' && (
              <>
                <Reveal>
                  <VoiceRecorderCard
                    recordedAudio={recordedAudio}
                    onAudioChange={setRecordedAudio}
                    textQuestion={textQuestion}
                    onTextQuestionChange={setTextQuestion}
                    disabled={isDiagnosing}
                  />
                </Reveal>

                <Reveal delay={0.06}>
                  <CropPhotoCard
                    cropImage={cropImage}
                    onImageChange={setCropImage}
                    disabled={isDiagnosing}
                  />
                </Reveal>

                <Reveal delay={0.12} className="space-y-3">
                  <button
                    type="button"
                    disabled={!canSubmit}
                    onClick={handleSubmit}
                    className="w-full min-h-[72px] px-6 py-3.5 rounded-2xl bg-[#157A3D] hover:bg-[#106130] disabled:bg-[#B8C4B5] text-white flex items-center justify-center gap-3 shadow-sm active:scale-[0.99] transition-all"
                  >
                    {isDiagnosing ? (
                      <>
                        <Loader2 className="w-6 h-6 animate-spin shrink-0" />
                        <span className="text-center">
                          {showUr && (
                            <span className="block text-base sm:text-lg font-bold">
                              {diagnoseStatus?.ur ||
                                'آپ کے سوال اور تصویر کا جائزہ لیا جا رہا ہے...'}
                            </span>
                          )}
                          {showEn && (
                            <span
                              className={`block ${
                                showUr
                                  ? 'text-xs sm:text-sm text-white/90'
                                  : 'text-base sm:text-lg font-bold'
                              }`}
                            >
                              {diagnoseStatus?.en || 'Analyzing your question and crop photo...'}
                            </span>
                          )}
                        </span>
                      </>
                    ) : (
                      <>
                        <Send className="w-5 h-5 shrink-0" />
                        <span className="text-center">
                          {showUr && (
                            <span className="block text-base sm:text-lg font-bold">
                              تشخیص اور مشورہ حاصل کریں
                            </span>
                          )}
                          {showEn && (
                            <span
                              className={`block ${
                                showUr
                                  ? 'text-xs sm:text-sm text-white/90'
                                  : 'text-base sm:text-lg font-bold'
                              }`}
                            >
                              Get Diagnosis &amp; Farm Advice
                            </span>
                          )}
                        </span>
                      </>
                    )}
                  </button>

                  {diagnoseError && (
                    <div className="rounded-2xl bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] px-4 py-3.5 text-sm font-semibold">
                      {diagnoseError}
                    </div>
                  )}
                </Reveal>

                {diagnosis && (
                  <div ref={resultSectionRef} className="space-y-4 pt-1">
                    <Reveal y={16}>
                      <DiagnosisResultCard
                        diagnosis={diagnosis}
                        isSignedIn={Boolean(user)}
                        isSaving={isSaving}
                        isSaved={isSaved}
                        saveError={saveError}
                        onSignInAndSave={handleSignIn}
                        onGuestSave={handleGuestSignIn}
                        onAskFollowUp={() => setActiveView('chat')}
                      />
                    </Reveal>
                    <button
                      type="button"
                      onClick={handleReset}
                      className="w-full min-h-[60px] px-5 py-3 rounded-2xl border border-[#DCE3D7] bg-white text-[#142017] font-bold flex items-center justify-center gap-2.5 hover:bg-[#F3F6F0] transition-colors"
                    >
                      <PlusCircle className="w-5 h-5 text-[#157A3D] shrink-0" />
                      <span className="text-center">
                        {showUr && <span className="block text-base">نیا سوال پوچھیں</span>}
                        {showEn && (
                          <span
                            className={`block ${showUr ? 'text-xs text-[#4A594E]' : 'text-base'}`}
                          >
                            Ask Another Question
                          </span>
                        )}
                      </span>
                    </button>
                  </div>
                )}
              </>
            )}

            {desktopMainMode === 'chat' && <GeminiChatbot activeDiagnosis={diagnosis} />}

            {desktopMainMode === 'live' && <LiveVoiceAdvisor />}
          </div>

          {/* Secondary Sidebar Column: Field Conditions, Market Prices & Saved History (1/3 on lg+) */}
          <div dir={isRtl ? 'rtl' : 'ltr'} className="w-full lg:col-span-4 min-w-0 space-y-6">
            <div
              className={
                activeView === 'diagnose' ? 'space-y-6 block min-w-0' : 'hidden lg:block lg:space-y-6 min-w-0'
              }
            >
              <Reveal>
                <FieldConditionsCard onLocationResolved={setFarmLocation} />
              </Reveal>
              <Reveal delay={0.08}>
                <MarketPricesCard />
              </Reveal>
            </div>

            <div
              id="history-section"
              className={activeView === 'history' ? 'block min-w-0' : 'hidden lg:block min-w-0'}
            >
              <Reveal>
                <HistoryList
                  items={historyItems}
                  loading={historyLoading}
                  isSignedIn={Boolean(user)}
                  onSignIn={handleSignIn}
                  onGuestSignIn={handleGuestSignIn}
                  onDelete={handleDeleteHistory}
                />
              </Reveal>
            </div>
          </div>
        </div>
      </main>

      {/* Mobile Fixed Bottom Thumb-Zone Navigation (3 destinations) */}
      <nav
        aria-label={t('موبائل نیویگیشن', 'Mobile Navigation')}
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 w-full bg-white/95 backdrop-blur-md border-t border-[#DCE3D7] pb-[env(safe-area-inset-bottom)] grid grid-cols-4"
      >
        <button
          type="button"
          onClick={() => setActiveView('diagnose')}
          className={`min-h-[56px] w-full min-w-0 flex flex-col items-center justify-center gap-0.5 text-[11px] leading-tight font-bold transition-colors whitespace-nowrap ${
            activeView === 'diagnose'
              ? 'text-[#157A3D] bg-[#EEF5EB]/60'
              : 'text-[#4A594E] hover:text-[#142017]'
          }`}
        >
          <Mic className="w-4 h-4 shrink-0" />
          <span className="truncate max-w-full px-1">{t('تشخیص', 'Scan')}</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveView('chat')}
          className={`min-h-[56px] w-full min-w-0 flex flex-col items-center justify-center gap-0.5 text-[11px] leading-tight font-bold transition-colors whitespace-nowrap ${
            activeView === 'chat'
              ? 'text-[#157A3D] bg-[#EEF5EB]/60'
              : 'text-[#4A594E] hover:text-[#142017]'
          }`}
        >
          <MessageSquare className="w-4 h-4 shrink-0" />
          <span className="truncate max-w-full px-1">{t('چیٹ', 'Chat')}</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveView('live')}
          className={`min-h-[56px] w-full min-w-0 flex flex-col items-center justify-center gap-0.5 text-[11px] leading-tight font-bold transition-colors whitespace-nowrap ${
            activeView === 'live'
              ? 'text-[#157A3D] bg-[#EEF5EB]/60'
              : 'text-[#4A594E] hover:text-[#142017]'
          }`}
        >
          <Phone className="w-4 h-4 shrink-0" />
          <span className="truncate max-w-full px-1">{t('لائیو', 'Live')}</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveView('history')}
          className={`min-h-[56px] w-full min-w-0 flex flex-col items-center justify-center gap-0.5 text-[11px] leading-tight font-bold transition-colors whitespace-nowrap ${
            activeView === 'history'
              ? 'text-[#157A3D] bg-[#EEF5EB]/60'
              : 'text-[#4A594E] hover:text-[#142017]'
          }`}
        >
          <History className="w-4 h-4 shrink-0" />
          <span className="truncate max-w-full px-1">
            {t('ریکارڈ', 'Saved')}
            {user && historyItems.length > 0 ? ` (${historyItems.length})` : ''}
          </span>
        </button>
      </nav>
    </div>
  );
}
