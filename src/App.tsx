import { useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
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
  Sprout,
} from 'lucide-react';
import { CropPhotoCard, type UploadedCropImage } from './components/CropPhotoCard';
import { DiagnosisResultCard } from './components/DiagnosisResultCard';
import { FieldConditionsCard } from './components/FieldConditionsCard';
import { GeminiChatbot } from './components/GeminiChatbot';
import { HistoryList } from './components/HistoryList';
import { LiveVoiceAdvisor } from './components/LiveVoiceAdvisor';
import { MarketPricesCard } from './components/MarketPricesCard';
import { VoiceRecorderCard, type RecordedAudio } from './components/VoiceRecorderCard';
import { useLanguage, type LanguageMode } from './lib/i18n';
import {
  auth,
  createPhotoThumbnail,
  deleteConsultationFromFirestore,
  ensureAnonymousAuth,
  saveConsultationToFirestore,
  signInWithGoogle,
  signOutFarmer,
  subscribeToConsultations,
} from './lib/firebase';
import type {
  ConsultationInputMeta,
  DiagnosisResponse,
  SavedConsultation,
} from './types/consultation';

type WorkspaceView = 'diagnose' | 'chat' | 'live' | 'history';

export default function App() {
  const { lang, setLang, isRtl, showUr, showEn, t } = useLanguage();
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [activeView, setActiveView] = useState<WorkspaceView>('diagnose');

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
    meta: ConsultationInputMeta & { photoThumbnail?: string };
  } | null>(null);
  const resultSectionRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    const unsub = onAuthStateChanged(auth, async (currentUser) => {
      if (!active) return;
      if (!currentUser) {
        try {
          await ensureAnonymousAuth();
          return;
        } catch (err) {
}
      }
      if (!active) return;
      setUser(currentUser);
      setAuthReady(true);
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  useEffect(() => {
    if (!authReady || !user) {
      setHistoryItems([]);
      setHistoryLoading(false);
      return;
    }

    setHistoryLoading(true);
    const unsub = subscribeToConsultations(
      user.uid,
      (items) => {
        setHistoryItems(items);
        setHistoryLoading(false);
      },
      (err) => {
setHistoryLoading(false);
      }
    );

    return () => unsub();
  }, [authReady, user]);

  const persistConsultation = async (
    uid: string,
    result: DiagnosisResponse,
    meta: ConsultationInputMeta & { photoThumbnail?: string }
  ) => {
    setIsSaving(true);
    setSaveError(null);
    try {
      await saveConsultationToFirestore(uid, result, meta);
      setIsSaved(true);
      pendingSaveRef.current = null;
    } catch (err) {
      setSaveError(
        t('یہ نتیجہ محفوظ نہیں ہو سکا۔ دوبارہ کوشش کریں۔', "Couldn't save this result. Please try again.")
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
setAuthError(
        t('گوگل لاگ ان مکمل نہیں ہو سکا۔ دوبارہ کوشش کریں۔', 'Google sign-in did not complete. Please try again.')
      );
    }
  };

  const handleSignOut = async () => {
    setAuthError(null);
    try {
      await signOutFarmer();
    } catch (err) {
}
  };

  const canSubmit =
    !isDiagnosing &&
    (Boolean(recordedAudio) || Boolean(cropImage) || textQuestion.trim().length > 0);

  const handleSubmit = async () => {
    if (!canSubmit) return;

    setIsDiagnosing(true);
    setDiagnoseStatus({ en: 'Listening...', ur: 'سن رہا ہوں...' });
    setDiagnoseError(null);
    setDiagnosis(null);
    setIsSaved(false);
    setSaveError(null);

    const photoThumbnail = cropImage?.previewUrl
      ? await createPhotoThumbnail(cropImage.previewUrl).catch(() => undefined)
      : undefined;
    const meta: ConsultationInputMeta & { photoThumbnail?: string } = {
      hasAudio: Boolean(recordedAudio),
      hasPhoto: Boolean(cropImage),
      audioDurationSec: recordedAudio?.durationSec ?? 0,
      photoThumbnail,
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
      const delays = [1000];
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

      const activeUser = user ?? (await ensureAnonymousAuth().catch(() => null));
      if (activeUser) {
        await persistConsultation(activeUser.uid, resolvedData, meta);
      } else {
        pendingSaveRef.current = { diagnosis: resolvedData, meta };
        setSaveError(t('محفوظ کرنے کے لیے لاگ ان درکار ہے۔', 'Sign in is required to save history.'));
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
    <div dir={isRtl ? 'rtl' : 'ltr'} className="min-h-screen bg-[#F6F8F4] text-[#142017] pb-20 lg:pb-12">
      {/* Compact Sticky Top Bar (56px, 3 zones) */}
      <header className="sticky top-0 z-30 h-14 bg-white/95 backdrop-blur-md border-b border-[#DCE3D7]">
        <div className="max-w-6xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-4 sm:gap-8">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveView('diagnose');
            }}
            className="flex items-center gap-2.5 text-[#142017] whitespace-nowrap shrink-0"
          >
            <span className="w-9 h-9 rounded-xl bg-[#157A3D] text-white flex items-center justify-center">
              <Sprout className="w-5 h-5" />
            </span>
            <span className="text-base sm:text-lg font-bold tracking-tight">
              {t('کسان ساتھی', 'Kisan Saathi')}
            </span>
          </a>

          <nav className="hidden lg:flex items-center gap-6 text-sm font-bold text-[#4A594E]">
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
              {t('لائیو آواز', 'Live', ' / ')}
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
                className="min-h-[44px] px-3.5 py-1.5 rounded-xl border border-[#DCE3D7] bg-[#F7F9F6] text-xs sm:text-sm font-bold text-[#142017] hover:bg-[#EEF2EB] flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                <span className="max-w-[96px] truncate">
                  {user.displayName?.split(' ')[0] || t('کسان', 'Farmer')}
                </span>
                <span className="hidden sm:inline text-[#4A594E]">
                  · {t('خروج', 'Sign out', ' / ')}
                </span>
                <LogOut className="w-4 h-4 text-[#4A594E]" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSignIn}
                className="min-h-[44px] px-3.5 py-1.5 rounded-xl bg-[#157A3D] text-white text-xs sm:text-sm font-bold hover:bg-[#106130] flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors"
              >
                <LogIn className="w-4 h-4" />
                <span>{t('لاگ ان', 'Sign in', ' / ')}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {authError && (
        <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-4">
          <div className="bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] rounded-2xl px-4 py-3 text-sm">
            {authError}
          </div>
        </div>
      )}

      {/* Main Content */}
      <main id="top" className="max-w-6xl mx-auto px-4 sm:px-6 pt-5 sm:pt-7">
        {/* Intro Strip, Language Switcher & Desktop Mode Switcher */}
        <div className="mb-6 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-xl sm:text-3xl font-bold text-[#142017] leading-snug">
              {t('فصل کی تشخیص اور زرعی مشورہ', 'Crop Diagnosis & Advisory')}
            </h1>
            {showUr && (
              <p className="text-sm sm:text-base text-[#4A594E]">
                گندم، کپاس، دھان اور آم کے لیے آواز اور تصویر سے آسان مشورہ، موسم اور منڈی کی قیمتیں
              </p>
            )}
            {showEn && (
              <p dir={isRtl ? 'ltr' : undefined} className="text-xs sm:text-sm text-[#4A594E] text-start">
                Voice &amp; photo crop doctor, 3-day weather advisory, and mandi prices for Wheat, Cotton, Rice &amp; Mango.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {/* Language Switcher (Visible on Mobile & Desktop) */}
            <div
              role="group"
              aria-label={t('زبان تبدیل کریں', 'Switch language')}
              className="inline-flex items-center gap-1 p-1 bg-[#E9EFE5] rounded-2xl shrink-0"
            >
              <span className="px-2 text-[#157A3D] flex items-center" aria-hidden="true">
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
                <Mic className="w-4 h-4" />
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
                <MessageSquare className="w-4 h-4" />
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
                <Phone className="w-4 h-4" />
                <span>{t('لائیو آواز', 'Live')}</span>
              </button>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
          {/* Primary Workspace Column */}
          <div
            className={`lg:col-span-7 space-y-5 ${
              activeView === 'history' ? 'hidden lg:block' : 'block'
            }`}
          >
            {desktopMainMode === 'diagnose' && (
              <>
                <VoiceRecorderCard
                  recordedAudio={recordedAudio}
                  onAudioChange={setRecordedAudio}
                  textQuestion={textQuestion}
                  onTextQuestionChange={setTextQuestion}
                  disabled={isDiagnosing}
                />

                <CropPhotoCard
                  cropImage={cropImage}
                  onImageChange={setCropImage}
                  disabled={isDiagnosing}
                />

                <div className="space-y-3">
                  <button
                    type="button"
                    disabled={!canSubmit}
                    onClick={handleSubmit}
                    className="w-full min-h-[72px] px-6 py-3.5 rounded-2xl bg-[#157A3D] hover:bg-[#106130] disabled:bg-[#B8C4B5] text-white flex items-center justify-center gap-3 shadow-sm active:scale-[0.99] transition-all"
                  >
                    {isDiagnosing ? (
                      <span className="w-full max-w-md text-start space-y-1.5">
                        <span className="flex items-center gap-2 justify-center mb-1">
                          <Loader2 className="w-5 h-5 animate-spin shrink-0" />
                          <span className="text-sm sm:text-base font-bold">{t('تشخیص جاری ہے', 'Diagnosing...')}</span>
                        </span>
                        {[
                          { en: 'Listening...', ur: 'سن رہا ہوں...' },
                          { en: 'Analyzing photo...', ur: 'تصویر کا جائزہ...' },
                          { en: 'Checking weather...', ur: 'موسم چیک...' },
                          { en: 'Writing advice...', ur: 'مشورہ لکھا جا رہا ہے...' },
                        ].map((step, i) => {
                          const active = (diagnoseStatus?.en || '').toLowerCase().includes(step.en.split(' ')[0].toLowerCase());
                          const doneIdx = ['listen','analyz','check','writ'].findIndex(k => (diagnoseStatus?.en||'').toLowerCase().includes(k));
                          const isDone = doneIdx > i;
                          return (
                            <span key={step.en} className={`flex items-center gap-2 text-xs sm:text-sm ${active ? 'text-white font-bold' : isDone ? 'text-white/90' : 'text-white/65'}`}>
                              <span className={`w-4 h-4 rounded-full border flex items-center justify-center text-[10px] ${isDone ? 'bg-white text-[#157A3D] border-white' : active ? 'border-white' : 'border-white/50'}`}>{isDone ? '✓' : i + 1}</span>
                              <span>{t(step.ur, step.en)}</span>
                            </span>
                          );
                        })}
                      </span>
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
                </div>

                {diagnosis && (
                  <div ref={resultSectionRef} className="space-y-4 pt-1">
                    <DiagnosisResultCard
                      diagnosis={diagnosis}
                      isSignedIn={Boolean(user && !user.isAnonymous)}
                      isSaving={isSaving}
                      isSaved={isSaved}
                      saveError={saveError}
                      onSignInAndSave={handleSignIn}
                      onAskFollowUp={() => setActiveView('chat')}
                    />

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

          {/* Secondary Column: Field Conditions, Market Prices & Saved History */}
          <div className="lg:col-span-5 space-y-6">
            <div
              className={
                activeView === 'diagnose' ? 'space-y-6 block' : 'hidden lg:block lg:space-y-6'
              }
            >
              <FieldConditionsCard onLocationResolved={setFarmLocation} />
              <MarketPricesCard />
            </div>

            <div
              id="history-section"
              className={activeView === 'history' ? 'block' : 'hidden lg:block'}
            >
              <HistoryList
                items={historyItems}
                loading={historyLoading}
                isSignedIn={Boolean(user && !user.isAnonymous)}
                onSignIn={handleSignIn}
                onDelete={handleDeleteHistory}
              />
            </div>
          </div>
        </div>
      </main>

      <footer className="max-w-6xl mx-auto px-4 sm:px-6 pt-8 pb-2">
        <div className="border-t border-[#DCE3D7] pt-4 text-[11px] sm:text-xs text-[#6E7D72] leading-relaxed space-y-1">
          <p>{t('منڈی کی قیمتیں نمونہ ڈیٹا ہیں، براہ کرم مقامی منڈی سے تصدیق کریں۔', 'Mandi prices shown are sample data; please verify with your local mandi.')}</p>
          <p>{t('یہ مشورہ زرعی افسر کا متبادل نہیں ہے۔', 'This advice is not a substitute for an agriculture officer.')}</p>
          <p>{t('کسان ساتھی · حدود: AI غلطی کر سکتا ہے، دوائی کی مقدار کی تصدیق مقامی ماہر سے کریں۔', 'Kisan Saathi · Limitations: AI can make mistakes; confirm pesticide dosages with a local expert.')}</p>
        </div>
      </footer>

      {/* Mobile Fixed Bottom Thumb-Zone Navigation (56px, 4 destinations) */}
      <nav
        aria-label={t('موبائل نیویگیشن', 'Mobile Navigation')}
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-14 bg-white/95 backdrop-blur-md border-t border-[#DCE3D7] grid grid-cols-4"
      >
        <button
          type="button"
          onClick={() => setActiveView('diagnose')}
          className={`min-h-[56px] flex flex-col items-center justify-center gap-0.5 text-[10px] leading-tight font-bold transition-colors whitespace-nowrap ${
            activeView === 'diagnose'
              ? 'text-[#157A3D] bg-[#EEF5EB]/60'
              : 'text-[#4A594E] hover:text-[#142017]'
          }`}
        >
          <Mic className="w-4 h-4" />
          <span>{t('تشخیص', 'Scan')}</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveView('chat')}
          className={`min-h-[56px] flex flex-col items-center justify-center gap-0.5 text-[10px] leading-tight font-bold transition-colors whitespace-nowrap ${
            activeView === 'chat'
              ? 'text-[#157A3D] bg-[#EEF5EB]/60'
              : 'text-[#4A594E] hover:text-[#142017]'
          }`}
        >
          <MessageSquare className="w-4 h-4" />
          <span>{t('چیٹ', 'Chat')}</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveView('live')}
          className={`min-h-[56px] flex flex-col items-center justify-center gap-0.5 text-[10px] leading-tight font-bold transition-colors whitespace-nowrap ${
            activeView === 'live'
              ? 'text-[#157A3D] bg-[#EEF5EB]/60'
              : 'text-[#4A594E] hover:text-[#142017]'
          }`}
        >
          <Phone className="w-4 h-4" />
          <span>{t('لائیو', 'Live')}</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveView('history')}
          className={`min-h-[56px] flex flex-col items-center justify-center gap-0.5 text-[10px] leading-tight font-bold transition-colors whitespace-nowrap ${
            activeView === 'history'
              ? 'text-[#157A3D] bg-[#EEF5EB]/60'
              : 'text-[#4A594E] hover:text-[#142017]'
          }`}
        >
          <History className="w-4 h-4" />
          <span>
            {t('ریکارڈ', 'Saved')}
            {user && historyItems.length > 0 ? ` (${historyItems.length})` : ''}
          </span>
        </button>
      </nav>
    </div>
  );
}
