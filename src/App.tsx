import { useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  History,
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
import {
  auth,
  deleteConsultationFromFirestore,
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
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [activeView, setActiveView] = useState<WorkspaceView>('diagnose');

  const [recordedAudio, setRecordedAudio] = useState<RecordedAudio | null>(null);
  const [textQuestion, setTextQuestion] = useState('');
  const [cropImage, setCropImage] = useState<UploadedCropImage | null>(null);

  const [isDiagnosing, setIsDiagnosing] = useState(false);
  const [diagnoseError, setDiagnoseError] = useState<string | null>(null);
  const [diagnosis, setDiagnosis] = useState<DiagnosisResponse | null>(null);

  const [isSaving, setIsSaving] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [historyItems, setHistoryItems] = useState<SavedConsultation[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const pendingSaveRef = useRef<{
    diagnosis: DiagnosisResponse;
    meta: ConsultationInputMeta;
  } | null>(null);
  const resultSectionRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);
    });
    return () => unsub();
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
        console.error('History subscription error:', err);
        setHistoryLoading(false);
      }
    );

    return () => unsub();
  }, [authReady, user]);

  const persistConsultation = async (
    uid: string,
    result: DiagnosisResponse,
    meta: ConsultationInputMeta
  ) => {
    setIsSaving(true);
    setSaveError(null);
    try {
      await saveConsultationToFirestore(uid, result, meta);
      setIsSaved(true);
      pendingSaveRef.current = null;
    } catch (err) {
      console.error('Save consultation error:', err);
      setSaveError('Could not save consultation to Firestore. Please try again.');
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
      setAuthError('Google Sign-In could not be completed. Please try again.');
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
    setDiagnoseError(null);
    setDiagnosis(null);
    setIsSaved(false);
    setSaveError(null);

    const meta: ConsultationInputMeta = {
      hasAudio: Boolean(recordedAudio),
      hasPhoto: Boolean(cropImage),
      audioDurationSec: recordedAudio?.durationSec ?? 0,
    };

    try {
      const response = await fetch('/api/diagnose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: recordedAudio?.base64 ?? '',
          audioMimeType: recordedAudio?.mimeType ?? '',
          imageBase64: cropImage?.base64 ?? '',
          imageMimeType: cropImage?.mimeType ?? '',
          textQuestion: textQuestion.trim(),
        }),
      });

      const data = (await response.json()) as DiagnosisResponse & { error?: string };
      if (!response.ok) {
        throw new Error(data.error || 'Could not complete crop diagnosis.');
      }

      setDiagnosis(data);

      window.setTimeout(() => {
        resultSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 100);

      if (user) {
        await persistConsultation(user.uid, data, meta);
      } else {
        pendingSaveRef.current = { diagnosis: data, meta };
      }
    } catch (err) {
      setDiagnoseError(
        err instanceof Error
          ? err.message
          : 'A network or server error occurred. Please try again.'
      );
    } finally {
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
    setDiagnoseError(null);
    setIsSaved(false);
    setSaveError(null);
    pendingSaveRef.current = null;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDeleteHistory = async (id: string) => {
    await deleteConsultationFromFirestore(id);
  };

  // On desktop, the right column always shows Saved History, so selecting 'history' stays on 'diagnose' in left column if on lg
  const desktopMainMode: 'diagnose' | 'chat' | 'live' =
    activeView === 'history' ? 'diagnose' : activeView;

  return (
    <div dir="ltr" className="min-h-screen bg-[#F6F8F4] text-[#142017] pb-20 lg:pb-12">
      {/* Compact Sticky Top Bar (56px) */}
      <header className="sticky top-0 z-30 h-14 bg-white/95 backdrop-blur-md border-b border-[#DCE3D7]">
        <div className="max-w-6xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-8">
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
            <span className="text-lg font-bold tracking-tight">Kisan Saathi</span>
          </a>

          <nav className="hidden lg:flex items-center gap-6 text-sm font-semibold text-[#4A594E]">
            <button
              type="button"
              onClick={() => setActiveView('diagnose')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 ${
                desktopMainMode === 'diagnose'
                  ? 'text-[#157A3D] underline underline-offset-8 decoration-2'
                  : 'hover:text-[#142017]'
              }`}
            >
              Crop Diagnosis
            </button>
            <button
              type="button"
              onClick={() => setActiveView('chat')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 ${
                desktopMainMode === 'chat'
                  ? 'text-[#157A3D] underline underline-offset-8 decoration-2'
                  : 'hover:text-[#142017]'
              }`}
            >
              Advisor Chat
            </button>
            <button
              type="button"
              onClick={() => setActiveView('live')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 ${
                desktopMainMode === 'live'
                  ? 'text-[#157A3D] underline underline-offset-8 decoration-2'
                  : 'hover:text-[#142017]'
              }`}
            >
              Live Voice
            </button>
            <a
              href="#history-section"
              className="py-1 hover:text-[#142017] transition-colors whitespace-nowrap shrink-0"
            >
              Saved Log
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            {!authReady ? (
              <span className="text-xs text-[#6E7D72] whitespace-nowrap">...</span>
            ) : user ? (
              <button
                type="button"
                onClick={handleSignOut}
                className="min-h-[40px] px-3.5 py-1.5 rounded-xl border border-[#DCE3D7] bg-[#F7F9F6] text-sm font-semibold text-[#142017] hover:bg-[#EEF2EB] flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                <span className="max-w-[110px] truncate">
                  {user.displayName?.split(' ')[0] || 'Farmer'}
                </span>
                <LogOut className="w-4 h-4 text-[#4A594E]" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSignIn}
                className="min-h-[40px] px-4 py-1.5 rounded-xl bg-[#157A3D] text-white text-sm font-bold hover:bg-[#106130] flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors"
              >
                <LogIn className="w-4 h-4" />
                <span>Sign In</span>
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
        {/* Intro Strip & Desktop Mode Switcher */}
        <div className="mb-6 flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-[#142017]">
              Crop Diagnosis & Farm Advisor
            </h1>
            <p className="text-sm sm:text-base text-[#4A594E] mt-1">
              Diagnose Wheat, Cotton, Rice &amp; Mango via voice and photo, chat with an advisor, or start a live call
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Assistant mode"
            className="hidden lg:inline-flex items-center gap-1 p-1 bg-[#E9EFE5] rounded-2xl shrink-0"
          >
            <button
              type="button"
              role="tab"
              aria-selected={desktopMainMode === 'diagnose'}
              onClick={() => setActiveView('diagnose')}
              className={`min-h-[40px] px-4 py-1.5 rounded-xl text-sm font-semibold flex items-center gap-2 transition-colors whitespace-nowrap ${
                desktopMainMode === 'diagnose'
                  ? 'bg-white text-[#142017] shadow-xs'
                  : 'text-[#4A594E] hover:text-[#142017]'
              }`}
            >
              <Mic className="w-4 h-4" />
              <span>Diagnose</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={desktopMainMode === 'chat'}
              onClick={() => setActiveView('chat')}
              className={`min-h-[40px] px-4 py-1.5 rounded-xl text-sm font-semibold flex items-center gap-2 transition-colors whitespace-nowrap ${
                desktopMainMode === 'chat'
                  ? 'bg-white text-[#142017] shadow-xs'
                  : 'text-[#4A594E] hover:text-[#142017]'
              }`}
            >
              <MessageSquare className="w-4 h-4" />
              <span>Chat</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={desktopMainMode === 'live'}
              onClick={() => setActiveView('live')}
              className={`min-h-[40px] px-4 py-1.5 rounded-xl text-sm font-semibold flex items-center gap-2 transition-colors whitespace-nowrap ${
                desktopMainMode === 'live'
                  ? 'bg-white text-[#142017] shadow-xs'
                  : 'text-[#4A594E] hover:text-[#142017]'
              }`}
            >
              <Phone className="w-4 h-4" />
              <span>Live Voice</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
          {/* Left Primary Workspace */}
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
                    className="w-full min-h-[60px] px-6 py-4 rounded-2xl bg-[#157A3D] hover:bg-[#106130] disabled:bg-[#B8C4B5] text-white text-lg font-bold flex items-center justify-center gap-3 shadow-sm active:scale-[0.99] transition-all"
                  >
                    {isDiagnosing ? (
                      <>
                        <Loader2 className="w-6 h-6 animate-spin" />
                        <span>Analyzing your question and crop photo...</span>
                      </>
                    ) : (
                      <>
                        <Send className="w-5 h-5" />
                        <span>Get Diagnosis & Advice</span>
                      </>
                    )}
                  </button>

                  {diagnoseError && (
                    <div className="rounded-2xl bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] px-4 py-3.5 text-sm font-medium">
                      {diagnoseError}
                    </div>
                  )}
                </div>

                {diagnosis && (
                  <div ref={resultSectionRef} className="space-y-4 pt-1">
                    <DiagnosisResultCard
                      diagnosis={diagnosis}
                      isSignedIn={Boolean(user)}
                      isSaving={isSaving}
                      isSaved={isSaved}
                      saveError={saveError}
                      onSignInAndSave={handleSignIn}
                      onAskFollowUp={() => setActiveView('chat')}
                    />

                    <button
                      type="button"
                      onClick={handleReset}
                      className="w-full min-h-[52px] px-5 py-3 rounded-2xl border border-[#DCE3D7] bg-white text-[#142017] font-bold text-base flex items-center justify-center gap-2 hover:bg-[#F3F6F0] transition-colors"
                    >
                      <PlusCircle className="w-5 h-5 text-[#157A3D]" />
                      <span>Ask Another Question</span>
                    </button>
                  </div>
                )}
              </>
            )}

            {desktopMainMode === 'chat' && <GeminiChatbot activeDiagnosis={diagnosis} />}

            {desktopMainMode === 'live' && <LiveVoiceAdvisor />}
          </div>

          {/* Right Field Conditions, Market Prices & Saved History Column */}
          <div className="lg:col-span-5 space-y-6">
            <div
              className={
                activeView === 'diagnose' ? 'space-y-6 block' : 'hidden lg:block lg:space-y-6'
              }
            >
              <FieldConditionsCard />
              <MarketPricesCard />
            </div>

            <div
              id="history-section"
              className={activeView === 'history' ? 'block' : 'hidden lg:block'}
            >
              <HistoryList
                items={historyItems}
                loading={historyLoading}
                isSignedIn={Boolean(user)}
                onSignIn={handleSignIn}
                onDelete={handleDeleteHistory}
              />
            </div>
          </div>
        </div>
      </main>

      {/* Mobile Fixed Bottom Thumb-Zone Navigation (56px, 4 destinations) */}
      <nav
        aria-label="Primary mobile navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-14 bg-white/95 backdrop-blur-md border-t border-[#DCE3D7] grid grid-cols-4"
      >
        <button
          type="button"
          onClick={() => setActiveView('diagnose')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${
            activeView === 'diagnose'
              ? 'text-[#157A3D] bg-[#EEF5EB]/60'
              : 'text-[#4A594E] hover:text-[#142017]'
          }`}
        >
          <Mic className="w-5 h-5" />
          <span>Diagnose</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveView('chat')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${
            activeView === 'chat'
              ? 'text-[#157A3D] bg-[#EEF5EB]/60'
              : 'text-[#4A594E] hover:text-[#142017]'
          }`}
        >
          <MessageSquare className="w-5 h-5" />
          <span>Chat</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveView('live')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${
            activeView === 'live'
              ? 'text-[#157A3D] bg-[#EEF5EB]/60'
              : 'text-[#4A594E] hover:text-[#142017]'
          }`}
        >
          <Phone className="w-5 h-5" />
          <span>Live</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveView('history')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${
            activeView === 'history'
              ? 'text-[#157A3D] bg-[#EEF5EB]/60'
              : 'text-[#4A594E] hover:text-[#142017]'
          }`}
        >
          <History className="w-5 h-5" />
          <span>
            Log{user && historyItems.length > 0 ? ` (${historyItems.length})` : ''}
          </span>
        </button>
      </nav>
    </div>
  );
}
