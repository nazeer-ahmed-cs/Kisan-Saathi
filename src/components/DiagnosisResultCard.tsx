import { useEffect, useState } from 'react';
import {
  AlertCircle,
  BookmarkCheck,
  CheckCircle2,
  HelpCircle,
  Loader2,
  LogIn,
  MessageSquare,
  ShieldAlert,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { DiagnosisResponse, ProblemType } from '../types/consultation';

interface DiagnosisResultCardProps {
  diagnosis: DiagnosisResponse;
  isSignedIn: boolean;
  isSaving: boolean;
  isSaved: boolean;
  saveError: string | null;
  onSignInAndSave: () => void;
  onAskFollowUp: () => void;
}

const TYPE_LABELS: Record<ProblemType, string> = {
  disease: 'Disease',
  pest: 'Pest',
  nutrient: 'Nutrient Issue',
  unknown: 'Unknown / Needs Review',
};

function getConfidenceMeta(confidence: number, needsExpert: boolean) {
  const pct = Math.max(0, Math.min(100, Math.round(confidence * 100)));
  if (!needsExpert && pct >= 75) {
    return {
      pct,
      label: 'High Confidence',
      container: 'bg-[#ECF7F0] border-[#B8DEC6] text-[#0F5C2E]',
      bar: 'bg-[#157A3D]',
      icon: CheckCircle2,
    };
  }
  if (pct < 50 || needsExpert) {
    return {
      pct,
      label: pct < 50 ? 'Low Confidence' : 'Needs Expert Confirmation',
      container: 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]',
      bar: 'bg-[#B91C1C]',
      icon: HelpCircle,
    };
  }
  return {
    pct,
    label: 'Medium Confidence',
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
      `Crop: ${diagnosis.crop}. Category: ${TYPE_LABELS[diagnosis.type]}.`,
      `Diagnosis: ${diagnosis.problem}`,
      `Recommended actions: ${diagnosis.recommended_actions.join('. ')}`,
    ];

    const utterance = new SpeechSynthesisUtterance(parts.join(' '));
    utterance.lang = 'en-US';
    utterance.rate = 0.95;
    utterance.onend = () => setIsSpeaking(false);
    utterance.onerror = () => setIsSpeaking(false);
    setIsSpeaking(true);
    window.speechSynthesis.speak(utterance);
  };

  const conf = getConfidenceMeta(diagnosis.confidence, diagnosis.needs_expert);
  const ConfIcon = conf.icon;
  const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window;

  return (
    <section className="bg-white border border-[#DCE3D7] rounded-3xl p-5 sm:p-6 space-y-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-[#142017]">Crop Doctor Diagnosis</h2>
          <div className="flex items-center gap-2 text-sm text-[#4A594E] mt-0.5">
            <span className="font-semibold text-[#142017]">{diagnosis.crop}</span>
            <span aria-hidden="true">·</span>
            <span>{TYPE_LABELS[diagnosis.type]}</span>
          </div>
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

      {/* Confidence Bar */}
      <div className={`border rounded-2xl p-4 ${conf.container}`}>
        <div className="flex items-center justify-between gap-3 mb-2">
          <div className="flex items-center gap-2 font-bold text-base">
            <ConfIcon className="w-5 h-5 shrink-0" />
            <span>{conf.label}</span>
          </div>
          <span className="tabular-nums font-bold text-base">{conf.pct}%</span>
        </div>
        <div
          role="progressbar"
          aria-valuenow={conf.pct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Diagnosis confidence"
          className="w-full h-2.5 rounded-full bg-black/10 overflow-hidden"
        >
          <div
            className={`h-full rounded-full transition-all duration-300 ${conf.bar}`}
            style={{ width: `${conf.pct}%` }}
          />
        </div>
      </div>

      {/* Needs Expert Banner */}
      {diagnosis.needs_expert && (
        <div className="rounded-2xl bg-[#FEF7EC] border border-[#F6D7A7] p-4 flex items-start gap-3 text-sm text-[#78350F] leading-relaxed">
          <ShieldAlert className="w-5 h-5 text-[#B45309] shrink-0 mt-0.5" />
          <div>
            <strong className="font-bold block mb-0.5">
              Local Agriculture Officer Review Recommended
            </strong>
            <span>
              Because the photo is unclear, symptoms are uncertain, or the crop needs direct inspection, please consult a local agriculture extension officer before taking treatment action.
            </span>
          </div>
        </div>
      )}

      {/* Question */}
      <div className="border-b border-[#E8EDE4] pb-4">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-[#4A594E] mb-1">
          Your Question
        </h3>
        <p className="text-base text-[#142017] leading-relaxed">{diagnosis.question}</p>
      </div>

      {/* Problem Diagnosis */}
      <div className="border-b border-[#E8EDE4] pb-4">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-[#4A594E] mb-1.5">
          Problem Identified
        </h3>
        <p className="text-lg font-medium text-[#142017] leading-relaxed">{diagnosis.problem}</p>
      </div>

      {/* Symptoms Seen */}
      <div className="border-b border-[#E8EDE4] pb-4">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-[#4A594E] mb-2">
          Symptoms Observed
        </h3>
        <ul className="space-y-1.5">
          {diagnosis.symptoms_seen.map((symptom, idx) => (
            <li key={idx} className="text-base text-[#142017] flex items-start gap-2.5 leading-relaxed">
              <span className="text-[#157A3D] font-bold" aria-hidden="true">
                •
              </span>
              <span>{symptom}</span>
            </li>
          ))}
        </ul>
      </div>

      {/* Recommended Actions */}
      <div>
        <h3 className="text-base font-bold text-[#142017] mb-3">Recommended Actions</h3>
        <ol className="space-y-3">
          {diagnosis.recommended_actions.map((action, index) => (
            <li key={index} className="flex items-start gap-3">
              <span className="w-7 h-7 rounded-full bg-[#157A3D] text-white tabular-nums text-sm font-bold flex items-center justify-center shrink-0 mt-0.5">
                {index + 1}
              </span>
              <span className="text-base text-[#142017] leading-relaxed">{action}</span>
            </li>
          ))}
        </ol>
      </div>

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
