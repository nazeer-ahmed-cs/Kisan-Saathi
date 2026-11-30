import { useEffect, useState } from 'react';
import {
  AlertCircle,
  BookmarkCheck,
  CheckCircle2,
  HelpCircle,
  Loader2,
  LogIn,
  MessageSquare,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { ConfidenceLevel, DiagnosisResponse } from '../types/consultation';

interface DiagnosisResultCardProps {
  diagnosis: DiagnosisResponse;
  isSignedIn: boolean;
  isSaving: boolean;
  isSaved: boolean;
  saveError: string | null;
  onSignInAndSave: () => void;
  onAskFollowUp: () => void;
}

function getConfidenceStyle(level: ConfidenceLevel) {
  if (level === 'high') {
    return {
      container: 'bg-[#ECF7F0] border-[#B8DEC6] text-[#0F5C2E]',
      bar: 'bg-[#157A3D]',
      icon: CheckCircle2,
    };
  }
  if (level === 'low') {
    return {
      container: 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]',
      bar: 'bg-[#B91C1C]',
      icon: HelpCircle,
    };
  }
  return {
    container: 'bg-[#FEF7EC] border-[#F6D7A7] text-[#92400E]',
    bar: 'bg-[#B45309]',
    icon: AlertCircle,
  };
}

export function DiagnosisResultCard({
  diagnosis,
  isSignedIn,
  isSaving,
  isSaved,
  saveError,
  onSignInAndSave,
  onAskFollowUp,
}: DiagnosisResultCardProps) {
  const [isSpeaking, setIsSpeaking] = useState(false);

  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [diagnosis]);

  const handleToggleSpeak = () => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (isSpeaking) {
      window.speechSynthesis.cancel();
      setIsSpeaking(false);
      return;
    }

    window.speechSynthesis.cancel();
    const parts = [
      `Crop: ${diagnosis.cropType}.`,
      `Diagnosis: ${diagnosis.diagnosisUrdu}`,
      `Recommended steps: ${diagnosis.treatmentSteps.join('. ')}`,
      diagnosis.warningUrdu ? `Important safety note: ${diagnosis.warningUrdu}` : '',
    ].filter(Boolean);

    const utterance = new SpeechSynthesisUtterance(parts.join(' '));
    utterance.lang = 'en-US';
    utterance.rate = 0.95;
    utterance.onend = () => setIsSpeaking(false);
    utterance.onerror = () => setIsSpeaking(false);
    setIsSpeaking(true);
    window.speechSynthesis.speak(utterance);
  };

  const conf = getConfidenceStyle(diagnosis.confidenceLevel);
  const ConfIcon = conf.icon;
  const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window;

  return (
    <section className="bg-white border border-[#DCE3D7] rounded-3xl p-5 sm:p-6 space-y-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-[#142017]">Crop Diagnosis & Advice</h2>
          <p className="text-sm text-[#4A594E] mt-0.5">
            Crop: <strong className="text-[#142017]">{diagnosis.cropType}</strong>
          </p>
        </div>

        <div className="flex items-center gap-2">
          {canSpeak && (
            <button
              type="button"
              onClick={handleToggleSpeak}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-[#C6DBC0] bg-[#EEF5EB] text-[#124E2A] font-semibold text-sm flex items-center gap-2 hover:bg-[#E2EFE0] transition-colors whitespace-nowrap shrink-0"
            >
              {isSpeaking ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              <span>{isSpeaking ? 'Stop Audio' : 'Read Aloud'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onAskFollowUp}
            className="min-h-[44px] px-4 py-2 rounded-xl border border-[#DCE3D7] bg-[#F7F9F6] text-[#142017] font-semibold text-sm flex items-center gap-2 hover:bg-[#EEF2EB] transition-colors whitespace-nowrap shrink-0"
          >
            <MessageSquare className="w-4 h-4 text-[#157A3D]" />
            <span>Ask Follow-Up</span>
          </button>
        </div>
      </div>

      {/* Confidence Meter */}
      <div className={`border rounded-2xl p-4 ${conf.container}`}>
        <div className="flex items-center justify-between gap-3 mb-2">
          <div className="flex items-center gap-2 font-bold text-base">
            <ConfIcon className="w-5 h-5 shrink-0" />
            <span>{diagnosis.confidenceLabelUrdu}</span>
          </div>
          <span className="tabular-nums font-bold text-base">
            {diagnosis.confidencePercent}%
          </span>
        </div>
        <div className="w-full h-2.5 rounded-full bg-black/10 overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-300 ${conf.bar}`}
            style={{ width: `${diagnosis.confidencePercent}%` }}
          />
        </div>
      </div>

      {/* Understood Question */}
      <div className="border-b border-[#E8EDE4] pb-4">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-[#4A594E] mb-1">
          Your Question
        </h3>
        <p className="text-base text-[#142017] leading-relaxed">{diagnosis.questionUrdu}</p>
      </div>

      {/* Photo Observation */}
      {diagnosis.photoSummaryUrdu && (
        <div className="border-b border-[#E8EDE4] pb-4">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-[#4A594E] mb-1">
            Photo Observation
          </h3>
          <p className="text-base text-[#142017] leading-relaxed">{diagnosis.photoSummaryUrdu}</p>
        </div>
      )}

      {/* Main Diagnosis */}
      <div className="border-b border-[#E8EDE4] pb-4">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-[#4A594E] mb-1.5">
          Diagnosis
        </h3>
        <p className="text-lg font-medium text-[#142017] leading-relaxed">
          {diagnosis.diagnosisUrdu}
        </p>
      </div>

      {/* Treatment Steps */}
      <div>
        <h3 className="text-base font-bold text-[#142017] mb-3">Recommended Action Steps</h3>
        <ol className="space-y-3">
          {diagnosis.treatmentSteps.map((step, index) => (
            <li key={index} className="flex items-start gap-3">
              <span className="w-7 h-7 rounded-full bg-[#157A3D] text-white tabular-nums text-sm font-bold flex items-center justify-center shrink-0 mt-0.5">
                {index + 1}
              </span>
              <span className="text-base text-[#142017] leading-relaxed">{step}</span>
            </li>
          ))}
        </ol>
      </div>

      {/* Safety / Low Confidence Warning */}
      {diagnosis.warningUrdu && (
        <div className="rounded-2xl bg-[#FEF7EC] border border-[#F6D7A7] p-4 text-sm text-[#78350F] leading-relaxed">
          <strong className="font-bold block mb-1">Safety & Field Guidance:</strong>
          {diagnosis.warningUrdu}
        </div>
      )}

      {/* Firestore Save Status */}
      <div className="pt-2 border-t border-[#E8EDE4]">
        {isSaving ? (
          <div className="flex items-center gap-2 text-sm text-[#4A594E] py-2">
            <Loader2 className="w-4 h-4 animate-spin text-[#157A3D]" />
            <span>Saving consultation to your farm log...</span>
          </div>
        ) : isSaved ? (
          <div className="flex items-center gap-2 text-sm font-semibold text-[#0F5C2E] py-1">
            <BookmarkCheck className="w-5 h-5" />
            <span>Saved to your consultation history</span>
          </div>
        ) : !isSignedIn ? (
          <button
            type="button"
            onClick={onSignInAndSave}
            className="w-full min-h-[52px] px-5 py-3 rounded-2xl bg-[#EEF5EB] border border-[#C6DBC0] text-[#124E2A] font-bold text-base flex items-center justify-center gap-2.5 hover:bg-[#E2EFE0] transition-colors"
          >
            <LogIn className="w-5 h-5" />
            <span>Sign in with Google to save this report</span>
          </button>
        ) : null}

        {saveError && (
          <p className="mt-2 text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-3.5 py-2.5">
            {saveError}
          </p>
        )}
      </div>
    </section>
  );
}
