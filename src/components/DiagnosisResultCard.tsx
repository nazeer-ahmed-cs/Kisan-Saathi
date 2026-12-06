import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertCircle,
  BookmarkCheck,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  HelpCircle,
  Loader2,
  LogIn,
  MessageSquare,
  ShieldAlert,
  ShieldCheck,
  Sprout,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { fetchOrGetCachedTtsUrl, getCachedTtsUrl } from '../lib/ttsPlayer';
import { pickLang, useLanguage, type LanguageMode } from '../lib/i18n';
import type { DiagnosisResponse, ProblemType } from '../types/consultation';
import { SafeMarkdown } from './SafeMarkdown';

interface DiagnosisResultCardProps {
  diagnosis: DiagnosisResponse;
  isSignedIn: boolean;
  isSaving: boolean;
  isSaved: boolean;
  saveError: string | null;
  onSignInAndSave: () => void;
  onGuestSave: () => void;
  onAskFollowUp: () => void;
}

const TYPE_PAIRS: Record<ProblemType, [string, string]> = {
  disease: ['بیماری', 'Disease'],
  pest: ['کیڑا / سنڈی', 'Pest'],
  nutrient: ['غذائی کمی', 'Nutrient'],
  unknown: ['مزید جانچ ضروری', 'Unknown'],
};

const CROP_PAIRS: Record<string, [string, string]> = {
  Wheat: ['گندم', 'Wheat'],
  Cotton: ['کپاس', 'Cotton'],
  Rice: ['دھان', 'Rice'],
  Mango: ['آم', 'Mango'],
  'Market Rates': ['منڈی ریٹ', 'Market Rates'],
  'Field Weather': ['موسم اور کھیت', 'Field Weather'],
  'General Advisory': ['عمومی زرعی مشورہ', 'General Advisory'],
  'Outside Supported Crops': ['معاون فصلوں سے باہر', 'Outside Supported Crops'],
  'Unsupported Crop': ['غیر معاون فصل', 'Outside Supported Crops'],
  'Unsupported/Unknown': ['فصل واضح نہیں', 'Outside Supported Crops'],
  Unknown: ['فصل واضح نہیں', 'Crop Not Recognized'],
};

const SUPPORTED_CROP_SET = new Set(['Wheat', 'Cotton', 'Rice', 'Mango']);
const GENERIC_UNSUPPORTED_NAMES = new Set([
  'unknown',
  'unsupported',
  'unsupported crop',
  'unsupported/unknown',
  'outside supported crops',
]);

function isUnsupportedOrUnknownCrop(diagnosis: DiagnosisResponse): boolean {
  if (diagnosis.cropUnsupported) return true;
  const cropDoc = diagnosis.cropDoctorResult;
  if (!cropDoc) return false;
  if (cropDoc.supported === false) return true;
  return !SUPPORTED_CROP_SET.has(cropDoc.crop);
}

const AGENT_PAIRS: Record<string, [string, string]> = {
  transcriber: ['آواز مترجم', 'Transcriber'],
  router: ['راؤٹر ایجنٹ', 'Router'],
  cropDoctor: ['فصل ڈاکٹر', 'Crop Doctor'],
  fieldConditions: ['موسم و کھیت', 'Field Conditions'],
  marketAgent: ['منڈی ریٹ', 'Market Agent'],
  advisor: ['اردو مشیر', 'Advisor'],
  checker: ['حفاظتی نگران', 'Checker'],
};

function getConfidenceMeta(confidence: number, needsExpert: boolean, lang: LanguageMode) {
  const pct = Math.max(0, Math.min(100, Math.round(confidence * 100)));
  if (!needsExpert && pct >= 75) {
    return {
      pct,
      label: pickLang(lang, 'زیادہ اعتماد', 'High Confidence'),
      container: 'bg-[#ECF7F0] border-[#B8DEC6] text-[#0F5C2E]',
      bar: 'bg-[#157A3D]',
      icon: CheckCircle2,
    };
  }
  if (pct < 50 || needsExpert) {
    return {
      pct,
      label:
        pct < 50
          ? pickLang(lang, 'کم اعتماد', 'Low Confidence')
          : pickLang(lang, 'ماہر سے تصدیق ضروری', 'Expert Review Needed'),
      container: 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]',
      bar: 'bg-[#B91C1C]',
      icon: HelpCircle,
    };
  }
  return {
    pct,
    label: pickLang(lang, 'درمیانہ اعتماد', 'Medium Confidence'),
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
  onGuestSave,
  onAskFollowUp,
}: DiagnosisResultCardProps) {
  const { lang, isRtl, showUr, showEn, t } = useLanguage();
  const checkerRejected = diagnosis.checkerApproved === false;
  const displayedUrduReply =
    checkerRejected && diagnosis.correctedReply
      ? diagnosis.correctedReply
      : diagnosis.finalReplyUrdu;
  const speechText =
    lang === 'en'
      ? diagnosis.finalReplyEnglish || displayedUrduReply
      : displayedUrduReply;

  const [isLoadingAudio, setIsLoadingAudio] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [audioCached, setAudioCached] = useState(() =>
    Boolean(getCachedTtsUrl(speechText))
  );
  const [ttsStatus, setTtsStatus] = useState<string | null>(null);
  const [ttsError, setTtsError] = useState<string | null>(null);
  const [showTrace, setShowTrace] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const stopAudio = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }
    setIsPlaying(false);
  };

  useEffect(() => {
    setAudioCached(Boolean(getCachedTtsUrl(speechText)));
    setTtsError(null);
    setTtsStatus(null);
    return () => {
      stopAudio();
    };
  }, [diagnosis, speechText]);

  const handlePlayReply = async () => {
    if (isPlaying) {
      stopAudio();
      return;
    }
    if (isLoadingAudio) return;

    setTtsError(null);
    setTtsStatus(null);
    setIsLoadingAudio(true);

    try {
      const { objectUrl } = await fetchOrGetCachedTtsUrl(speechText, (msgEn, msgUr) => {
        setTtsStatus(pickLang(lang, msgUr, msgEn));
      });
      setTtsStatus(null);
      setAudioCached(true);

      const audio = new Audio(objectUrl);
      audioRef.current = audio;
      audio.onended = () => {
        setIsPlaying(false);
        audioRef.current = null;
      };
      audio.onerror = () => {
        setIsPlaying(false);
        audioRef.current = null;
        setTtsError(t('آواز چلانے میں مسئلہ آیا۔ دوبارہ کوشش کریں۔', 'Audio playback failed. Please try again.'));
      };

      setIsPlaying(true);
      await audio.play();
    } catch (err) {
      setIsPlaying(false);
      setTtsStatus(null);
      setTtsError(
        err instanceof Error
          ? err.message
          : t('آواز تیار نہیں ہو سکی۔ دوبارہ کوشش کریں۔', 'Could not prepare speech audio. Try again.')
      );
    } finally {
      setIsLoadingAudio(false);
    }
  };

  const cropDoc = diagnosis.cropDoctorResult;
  const unsupportedCrop = isUnsupportedOrUnknownCrop(diagnosis);
  const conf = cropDoc ? getConfidenceMeta(cropDoc.confidence, cropDoc.needs_expert, lang) : null;
  const ConfIcon = conf?.icon;
  const cropPair = CROP_PAIRS[diagnosis.crop];
  const specificUnsupportedName =
    unsupportedCrop &&
    diagnosis.crop &&
    !GENERIC_UNSUPPORTED_NAMES.has(diagnosis.crop.trim().toLowerCase())
      ? diagnosis.crop
      : null;
  const cropDisplay = unsupportedCrop
    ? specificUnsupportedName
      ? `${t('معاون فصلوں سے باہر', 'Outside Supported Crops')} (${specificUnsupportedName})`
      : t('فصل واضح نہیں ہو سکی', 'Crop Not Recognized')
    : cropPair
      ? t(cropPair[0], cropPair[1])
      : diagnosis.crop;

  return (
    <section
      dir={isRtl ? 'rtl' : 'ltr'}
      className="w-full min-w-0 bg-white border border-[#DCE3D7] rounded-3xl p-4 sm:p-6 space-y-5 shadow-sm"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 min-w-0">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg sm:text-xl font-bold text-[#142017] break-words">
            {t('کسان ساتھی کا مشورہ', 'Kisan Saathi Advice')}
          </h2>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[#4A594E] mt-0.5 min-w-0">
            <span className="font-bold text-[#142017] break-words">{cropDisplay}</span>
            {cropDoc && !unsupportedCrop && (
              <>
                <span aria-hidden="true">·</span>
                <span>{t(TYPE_PAIRS[cropDoc.type][0], TYPE_PAIRS[cropDoc.type][1])}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">
              {diagnosis.agentsCalled.length} {t('مراحل', 'steps', ' / ')} ({diagnosis.totalDurationMs} ms)
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 min-w-0 max-w-full">
          <button
            type="button"
            disabled={isLoadingAudio}
            onClick={() => void handlePlayReply()}
            aria-label={t('جواب سنیں', 'Play reply')}
            className={`min-h-[48px] sm:min-h-[52px] max-w-full px-4 sm:px-5 py-2.5 rounded-2xl font-bold flex items-center gap-2.5 transition-colors shrink-0 ${
              isPlaying
                ? 'bg-[#B91C1C] hover:bg-[#991B1B] text-white'
                : 'bg-[#157A3D] hover:bg-[#106130] text-white'
            } disabled:opacity-60`}
          >
            {isLoadingAudio ? (
              <Loader2 className="w-5 h-5 animate-spin shrink-0" />
            ) : isPlaying ? (
              <VolumeX className="w-5 h-5 shrink-0" />
            ) : (
              <Volume2 className="w-5 h-5 shrink-0" />
            )}
            <span className="text-start min-w-0">
              {showUr && (
                <span className="block text-sm sm:text-base leading-tight">
                  {isLoadingAudio
                    ? 'آواز بن رہی ہے...'
                    : isPlaying
                      ? 'آواز روکیں'
                      : audioCached
                        ? 'جواب سنیں (فوری)'
                        : 'جواب سنیں'}
                </span>
              )}
              {showEn && (
                <span
                  className={`block leading-tight ${
                    showUr ? 'text-[11px] font-semibold text-white/90' : 'text-sm sm:text-base'
                  }`}
                >
                  {isLoadingAudio
                    ? 'Generating audio...'
                    : isPlaying
                      ? 'Stop Audio'
                      : audioCached
                        ? 'Play Reply (Instant)'
                        : 'Play Reply'}
                </span>
              )}
            </span>
          </button>

          <button
            type="button"
            onClick={onAskFollowUp}
            className="min-h-[48px] sm:min-h-[52px] max-w-full px-4 py-2.5 rounded-2xl border border-[#DCE3D7] bg-[#F7F9F6] text-[#142017] font-bold flex items-center gap-2 hover:bg-[#EEF2EB] transition-colors shrink-0"
          >
            <MessageSquare className="w-5 h-5 text-[#157A3D] shrink-0" />
            <span className="text-start min-w-0">
              {showUr && <span className="block text-sm leading-tight">مزید سوال پوچھیں</span>}
              {showEn && (
                <span
                  className={`block leading-tight ${
                    showUr ? 'text-[11px] text-[#4A594E]' : 'text-sm'
                  }`}
                >
                  Follow-up Chat
                </span>
              )}
            </span>
          </button>
        </div>
      </div>

      {ttsStatus && (
        <p className="text-sm text-[#92400E] bg-[#FEF7EC] border border-[#F6D7A7] rounded-xl px-4 py-2.5 flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          <span>{ttsStatus}</span>
        </p>
      )}

      {ttsError && (
        <p className="text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-4 py-2.5">
          {ttsError}
        </p>
      )}

      {/* Clear Card for Unsupported or Unknown Crop */}
      {unsupportedCrop && (
        <div className="min-w-0 rounded-2xl bg-[#FEF7EC] border border-[#F6D7A7] p-4 sm:p-5 space-y-3.5 text-[#78350F]">
          <div className="flex items-start gap-3 min-w-0">
            <Sprout className="w-6 h-6 text-[#B45309] shrink-0 mt-0.5" />
            <div className="space-y-1 min-w-0 flex-1">
              <h3 className="text-base sm:text-lg font-bold text-[#78350F] break-words">
                {t(
                  'فصل کی شناخت نہیں ہو سکی یا معاون فصلوں سے باہر ہے',
                  'Crop Outside Supported List or Photo Unclear'
                )}
              </h3>
              {specificUnsupportedName && (
                <p className="text-xs font-semibold text-[#92400E] break-words">
                  {t('پہچانی گئی فصل', 'Detected', ' / ')}: {specificUnsupportedName}
                </p>
              )}
            </div>
          </div>

          <ul className="space-y-2.5 text-sm leading-relaxed min-w-0">
            <li className="flex items-start gap-2.5 min-w-0">
              <Sprout className="w-4 h-4 text-[#B45309] shrink-0 mt-1" />
              <div className="space-y-0.5 min-w-0 flex-1">
                {showUr && (
                  <p dir="rtl" lang="ur" className="font-urdu text-right font-medium text-[#142017] break-words">
                    کسان ساتھی فی الحال صرف <strong>گندم، کپاس، دھان اور آم</strong> کی فصلوں کی تشخیص کرتا ہے۔
                  </p>
                )}
                {showEn && (
                  <p dir="ltr" className="text-start text-[#78350F] break-words">
                    Kisan Saathi currently supports <strong>Wheat, Cotton, Rice, and Mango</strong> only.
                  </p>
                )}
              </div>
            </li>

            <li className="flex items-start gap-2.5 min-w-0">
              <Camera className="w-4 h-4 text-[#B45309] shrink-0 mt-1" />
              <div className="space-y-0.5 min-w-0 flex-1">
                {showUr && (
                  <p dir="rtl" lang="ur" className="font-urdu text-right font-medium text-[#142017] break-words">
                    اگر آپ کی فصل ان میں سے ہے تو دن کی روشنی میں متاثرہ پتے کے بالکل قریب سے صاف تصویر دوبارہ لیں۔
                  </p>
                )}
                {showEn && (
                  <p dir="ltr" className="text-start text-[#78350F] break-words">
                    If checking one of these crops, retake the photo in bright daylight close to the affected leaf.
                  </p>
                )}
              </div>
            </li>

            <li className="flex items-start gap-2.5 min-w-0">
              <ShieldAlert className="w-4 h-4 text-[#B45309] shrink-0 mt-1" />
              <div className="space-y-0.5 min-w-0 flex-1">
                {showUr && (
                  <p dir="rtl" lang="ur" className="font-urdu text-right font-medium text-[#142017] break-words">
                    درست جانچ اور محفوظ علاج کے لیے اپنے مقامی محکمہ زراعت کے آفیسر سے مشورہ ضرور کریں۔
                  </p>
                )}
                {showEn && (
                  <p dir="ltr" className="text-start text-[#78350F] break-words">
                    For accurate inspection and safe treatment guidance, please consult your local agriculture officer.
                  </p>
                )}
              </div>
            </li>
          </ul>
        </div>
      )}

      {/* Final Checked Advice (Urdu &/or English per selected language mode) */}
      <div className="min-w-0 rounded-2xl bg-[#F4F8F2] border border-[#C9DBC4] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
          <h3 className={`text-base font-bold text-[#0F5C2E] ${showUr ? 'font-urdu' : ''}`}>
            {t('آسان اردو مشورہ', 'Simple Farm Advice')}
          </h3>
          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0F5C2E] min-w-0">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span className="break-words">
              {checkerRejected
                ? t('حفاظتی جانچ نے جواب درست کیا', 'Safety check corrected reply')
                : diagnosis.checkerRewritten
                  ? t('حفاظتی جانچ کے بعد بہتر بنایا گیا', 'Safety-checked & refined')
                  : t('حفاظتی جانچ مکمل', 'Safety-checked')}
            </span>
          </span>
        </div>

        {showUr && (
          <SafeMarkdown
            text={displayedUrduReply}
            className="text-base sm:text-lg font-medium text-[#142017] font-urdu"
          />
        )}

        {showEn && diagnosis.finalReplyEnglish && (
          <SafeMarkdown
            text={diagnosis.finalReplyEnglish}
            className="text-sm sm:text-base font-medium text-[#142017]"
          />
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-3 border-t border-[#DCE6D8] min-w-0">
          <div className="min-w-0 bg-white rounded-xl border border-[#DCE6D8] p-3.5 space-y-1.5">
            <span className="block text-xs font-bold text-[#4A594E]">
              {t('۱. مسئلہ', '1. What is wrong')}
            </span>
            {showUr && (
              <SafeMarkdown
                text={diagnosis.whatIsWrongUrdu}
                className="text-sm text-[#142017] font-urdu"
              />
            )}
            {showEn && (diagnosis.whatIsWrongEnglish || diagnosis.problem) && (
              <SafeMarkdown
                text={diagnosis.whatIsWrongEnglish || diagnosis.problem}
                className="text-xs sm:text-sm text-[#2F4034]"
              />
            )}
          </div>
          <div className="min-w-0 bg-white rounded-xl border border-[#DCE6D8] p-3.5 space-y-1.5">
            <span className="block text-xs font-bold text-[#4A594E]">
              {t('۲. کیا کریں', '2. What to do')}
            </span>
            {showUr && (
              <SafeMarkdown
                text={diagnosis.whatToDoUrdu}
                className="text-sm text-[#142017] font-urdu"
              />
            )}
            {showEn && (diagnosis.whatToDoEnglish || diagnosis.recommended_actions[0]) && (
              <SafeMarkdown
                text={diagnosis.whatToDoEnglish || diagnosis.recommended_actions[0]}
                className="text-xs sm:text-sm text-[#2F4034]"
              />
            )}
          </div>
          <div className="min-w-0 bg-white rounded-xl border border-[#DCE6D8] p-3.5 space-y-1.5">
            <span className="block text-xs font-bold text-[#4A594E]">
              {t('۳. کب کریں', '3. When to act')}
            </span>
            {showUr && (
              <SafeMarkdown
                text={diagnosis.whenToDoUrdu}
                className="text-sm text-[#142017] font-urdu"
              />
            )}
            {showEn && diagnosis.whenToDoEnglish && (
              <SafeMarkdown
                text={diagnosis.whenToDoEnglish}
                className="text-xs sm:text-sm text-[#2F4034]"
              />
            )}
          </div>
        </div>
      </div>

      {/* Crop Doctor Confidence Bar & Structured Details (when cropDoctor was invoked) */}
      {cropDoc && conf && ConfIcon && (
        <div className="space-y-4 min-w-0">
          <div className={`border rounded-2xl p-4 min-w-0 ${conf.container}`}>
            <div className="flex flex-wrap items-center justify-between gap-3 mb-2 min-w-0">
              <div className="flex items-center gap-2 font-bold text-sm sm:text-base min-w-0">
                <ConfIcon className="w-5 h-5 shrink-0" />
                <span className="break-words">
                  {t('اعتماد', 'Confidence', ' / ')}: {conf.label}
                </span>
              </div>
              <span dir="ltr" className="tabular-nums font-bold text-base shrink-0">
                {conf.pct}%
              </span>
            </div>
            <div
              role="progressbar"
              aria-valuenow={conf.pct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={t('تشخیص پر اعتماد', 'Diagnosis confidence')}
              className="w-full h-3 rounded-full bg-black/10 overflow-hidden"
            >
              <motion.div
                className={`h-full rounded-full ${conf.bar}`}
                initial={{ width: 0 }}
                whileInView={{ width: `${conf.pct}%` }}
                viewport={{ once: true }}
                transition={{ duration: 0.8, ease: 'easeOut' }}
              />
            </div>
          </div>

          {(diagnosis.cropDoctorFallbackUsed || cropDoc.fallbackUsed) && (
            <div className="rounded-2xl bg-[#FEF7EC] border border-[#F6D7A7] p-4 flex items-start gap-3 text-sm text-[#78350F] leading-relaxed min-w-0">
              <AlertCircle className="w-5 h-5 text-[#B45309] shrink-0 mt-0.5" />
              <div className="space-y-1 min-w-0 flex-1">
                <strong className="font-bold block">
                  {t('فال بیک ماڈل استعمال ہوا', 'Fallback Model Used')}
                </strong>
                {showUr && (
                  <p dir="auto" className="font-urdu break-words">
                    یہ تشخیص فال بیک ماڈل سے کی گئی ہے، اس لیے اعتماد کم ہو سکتا ہے۔ مقامی زرعی آفیسر سے تصدیق ضرور کریں۔
                  </p>
                )}
                {showEn && (
                  <p dir="auto" className="text-xs text-[#92400E] break-words">
                    This diagnosis used a fallback model, so confidence may be lower. Please confirm with your local agriculture officer.
                  </p>
                )}
              </div>
            </div>
          )}

          {cropDoc.needs_expert && !unsupportedCrop && (
            <div className="rounded-2xl bg-[#FEF7EC] border border-[#F6D7A7] p-4 flex items-start gap-3 text-sm text-[#78350F] leading-relaxed min-w-0">
              <ShieldAlert className="w-5 h-5 text-[#B45309] shrink-0 mt-0.5" />
              <div className="space-y-1 min-w-0 flex-1">
                <strong className="font-bold block">
                  {t('مقامی محکمہ زراعت کے آفیسر سے معائنہ کروائیں', 'Consult Local Agriculture Officer')}
                </strong>
                {showUr && (
                  <p dir="auto" className="font-urdu break-words">
                    تصویر واضح نہ ہونے یا براہِ راست جانچ کی ضرورت کے باعث کسی بھی دوائی یا سپرے سے پہلے مقامی زرعی آفیسر سے مشورہ ضرور کریں۔
                  </p>
                )}
                {showEn && (
                  <p dir="auto" className="text-xs text-[#92400E] break-words">
                    Photo may be unclear or crop requires in-person inspection. Confirm treatment with your local agriculture officer before spraying.
                  </p>
                )}
              </div>
            </div>
          )}

          <div className="border-b border-[#E8EDE4] pb-4 min-w-0">
            <h3 className="text-xs font-bold text-[#4A594E] mb-1">
              {t('فصل ڈاکٹر کی رپورٹ', 'Crop Doctor Report')}
            </h3>
            <SafeMarkdown text={cropDoc.problem} className="text-base font-medium text-[#142017]" />
          </div>

          <div className="border-b border-[#E8EDE4] pb-4 min-w-0">
            <h3 className="text-xs font-bold text-[#4A594E] mb-2">
              {t('دیکھی گئی علامات', 'Symptoms Seen')}
            </h3>
            <ul className="space-y-1.5 min-w-0">
              {cropDoc.symptoms_seen.map((symptom, idx) => (
                <li
                  key={idx}
                  className="text-sm sm:text-base text-[#142017] flex items-start gap-2.5 leading-relaxed min-w-0"
                >
                  <span className="text-[#157A3D] font-bold shrink-0" aria-hidden="true">
                    •
                  </span>
                  <div className="min-w-0 flex-1">
                    <SafeMarkdown text={symptom} />
                  </div>
                </li>
              ))}
            </ul>
          </div>

          <div className="min-w-0">
            <h3 className="text-base font-bold text-[#142017] mb-3">
              {t('تجویز کردہ اقدامات', 'Recommended Actions')}
            </h3>
            <ol className="space-y-2.5 min-w-0">
              {cropDoc.recommended_actions.map((action, index) => (
                <li key={index} className="flex items-start gap-3 min-w-0">
                  <span className="w-7 h-7 rounded-full bg-[#157A3D] text-white tabular-nums text-sm font-bold flex items-center justify-center shrink-0 mt-0.5">
                    {index + 1}
                  </span>
                  <div className="min-w-0 flex-1 text-sm sm:text-base text-[#142017]">
                    <SafeMarkdown text={action} />
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </div>
      )}

      {/* Transcribed Question */}
      <div className="border-t border-[#E8EDE4] pt-4 min-w-0">
        <h3 className="text-xs font-bold text-[#4A594E] mb-1">
          {t('سمجھا گیا سوال', 'Understood Question')}
        </h3>
        <SafeMarkdown text={diagnosis.question} className="text-sm sm:text-base text-[#142017]" />
      </div>

      {/* Collapsible "How Kisan Saathi decided" Trace Panel */}
      <div className="border border-[#DCE3D7] rounded-2xl overflow-hidden bg-[#FAFBF9] min-w-0">
        <button
          type="button"
          aria-expanded={showTrace}
          onClick={() => setShowTrace((v) => !v)}
          className="w-full min-h-[54px] px-4 py-3 flex items-center justify-between gap-3 text-start hover:bg-[#F1F5EE] transition-colors min-w-0"
        >
          <div className="min-w-0 flex-1">
            <span className="text-sm font-bold text-[#142017] block break-words">
              {t('کسان ساتھی نے فیصلہ کیسے کیا', 'How Kisan Saathi Decided')}
            </span>
            <span className="text-xs text-[#4A594E] tabular-nums break-words">
              {diagnosis.agentTrace.length} {t('ایجنٹ مراحل', 'agent steps', ' / ')} ·{' '}
              {diagnosis.totalDurationMs} ms
            </span>
          </div>
          {showTrace ? (
            <ChevronUp className="w-5 h-5 text-[#4A594E] shrink-0" />
          ) : (
            <ChevronDown className="w-5 h-5 text-[#4A594E] shrink-0" />
          )}
        </button>

        {showTrace && (
          <div className="border-t border-[#DCE3D7] divide-y divide-[#E8EDE4] bg-white min-w-0">
            {diagnosis.agentTrace.map((step, index) => {
              const agentPair = AGENT_PAIRS[step.agent];
              const agentName = agentPair ? t(agentPair[0], agentPair[1]) : step.agent;
              return (
                <div key={`${step.agent}-${index}`} className="p-4 space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="text-sm font-bold text-[#157A3D]">
                        {index + 1}. {agentName}
                      </span>
                      <span className="inline-flex items-center rounded-full bg-[#EEF5EB] border border-[#C6DBC0] px-2 py-0.5 text-[10px] font-bold text-[#124E2A] break-all">
                        {step.model_used}
                      </span>
                      {step.fallback_used && (
                        <span className="inline-flex items-center rounded-full bg-[#FEF7EC] border border-[#F6D7A7] px-2 py-0.5 text-[10px] font-bold text-[#92400E]">
                          {t('فال بیک', 'Fallback')}
                        </span>
                      )}
                    </div>
                    <span dir="ltr" className={`text-xs font-semibold tabular-nums shrink-0 ${step.duration_ms > 4000 ? 'text-[#B45309]' : 'text-[#4A594E]'}`}>
                      {step.duration_ms} ms{step.duration_ms > 4000 ? ' • slow' : ''}
                    </span>
                  </div>
                  <p className="text-xs text-[#4A594E] break-words [overflow-wrap:anywhere]">
                    <strong className="text-[#142017]">{t('ان پٹ', 'Input', ' / ')}: </strong>
                    <span dir="auto">{step.input_summary}</span>
                  </p>
                  <p className="text-xs text-[#4A594E] break-words [overflow-wrap:anywhere]">
                    <strong className="text-[#142017]">{t('نتیجہ', 'Output', ' / ')}: </strong>
                    <span dir="auto">{step.output_summary}</span>
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Firestore Save Status */}
      <div className="pt-2 border-t border-[#E8EDE4] min-w-0 space-y-3">
        {isSaving ? (
          <div className="flex items-center gap-2 text-sm text-[#4A594E] py-2">
            <Loader2 className="w-4 h-4 animate-spin text-[#157A3D] shrink-0" />
            <span>{t('محفوظ ہو رہا ہے...', 'Saving to your farm history...')}</span>
          </div>
        ) : isSaved ? (
          <div className="flex items-center gap-2 text-sm font-bold text-[#0F5C2E] py-1">
            <BookmarkCheck className="w-5 h-5 shrink-0" />
            <span>{t('آپ کے ریکارڈ میں محفوظ ہو گیا', 'Saved to your farm history')}</span>
          </div>
        ) : !isSignedIn ? (
          <div className="space-y-2">
            <button
              type="button"
              onClick={onSignInAndSave}
              className="w-full min-h-[52px] px-5 py-3 rounded-2xl bg-[#157A3D] text-white font-bold text-sm sm:text-base flex items-center justify-center gap-2.5 hover:bg-[#106130] transition-colors"
            >
              <LogIn className="w-5 h-5 shrink-0" />
              <span>{t('گوگل سے لاگ ان کر کے محفوظ کریں', 'Sign in with Google to save')}</span>
            </button>
            <button
              type="button"
              onClick={onGuestSave}
              className="w-full min-h-[48px] px-5 py-3 rounded-2xl bg-[#EEF5EB] border border-[#C6DBC0] text-[#124E2A] font-bold text-sm flex items-center justify-center gap-2.5 hover:bg-[#E2EFE0] transition-colors"
            >
              <BookmarkCheck className="w-5 h-5 shrink-0" />
              <span>{t('بطور مہمان محفوظ کریں', 'Save as guest (this device)')}</span>
            </button>
            <p className="text-xs text-[#4A594E] text-center">
              {t(
                'مہمان ریکارڈ اسی ڈیوائس تک رہتا ہے۔ گوگل لاگ ان سے اکاؤنٹ سے جڑتا ہے۔',
                'Guest history stays on this device session. Google sign-in links it to your account.'
              )}
            </p>
          </div>
        ) : null}

        {saveError && (
          <p className="text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-3.5 py-2.5 break-words">
            {saveError}
          </p>
        )}
      </div>
    </section>
  );
}
