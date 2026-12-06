import { useEffect, useRef, useState } from 'react';
import { Loader2, Mic, Pause, Play, RotateCcw, Square, Trash2 } from 'lucide-react';
import { useLanguage } from '../lib/i18n';

export interface RecordedAudio {
  base64: string;
  mimeType: string;
  objectUrl: string;
  durationSec: number;
}

interface VoiceRecorderCardProps {
  recordedAudio: RecordedAudio | null;
  onAudioChange: (audio: RecordedAudio | null) => void;
  textQuestion: string;
  onTextQuestionChange: (text: string) => void;
  disabled?: boolean;
}

const MAX_DURATION_SEC = 120;

function pickSupportedAudioMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) return type;
  }
  return '';
}

function formatSeconds(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function detectTextDir(text: string): 'rtl' | 'ltr' {
  return /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(text) ? 'rtl' : 'ltr';
}

export function VoiceRecorderCard({
  recordedAudio,
  onAudioChange,
  textQuestion,
  onTextQuestionChange,
  disabled = false,
}: VoiceRecorderCardProps) {
  const { isRtl, showUr, showEn, t } = useLanguage();
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [transcribeError, setTranscribeError] = useState<string | null>(null);
  const [audioBars, setAudioBars] = useState<number[]>([22, 34, 42, 28, 36, 26, 30]);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const startTimeRef = useRef<number>(0);
  const audioElementRef = useRef<HTMLAudioElement | null>(null);

  const cleanupRecordingResources = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      cleanupRecordingResources();
    };
  }, []);

  const transcribeAudio = async (audio: { base64: string; mimeType: string }) => {
    setIsTranscribing(true);
    setTranscribeError(null);
    try {
      const response = await fetch('/api/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: audio.base64,
          audioMimeType: audio.mimeType,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        transcript?: string;
        error?: string;
      };
      if (!response.ok || !data.transcript) {
        throw new Error(
          data.error ||
            t(
              'آواز سمجھ نہیں آئی۔ براہ کرم نیچے لکھ دیں۔',
              'Could not transcribe audio. Please type your question below.'
            )
        );
      }
      onTextQuestionChange(data.transcript.trim());
    } catch (err) {
      setTranscribeError(
        err instanceof Error
          ? err.message
          : t(
              'آواز سمجھ نہیں آئی۔ براہ کرم نیچے لکھ دیں۔',
              'Could not transcribe audio. Please type your question below.'
            )
      );
    } finally {
      setIsTranscribing(false);
    }
  };

  const stopRecording = () => {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    }
    setIsRecording(false);
  };

  const startRecording = async () => {
    if (disabled || isRecording || isTranscribing) return;
    setMicError(null);
    setTranscribeError(null);

    if (!navigator.mediaDevices?.getUserMedia) {
      setMicError(
        t(
          'اس براؤزر میں مائیکروفون دستیاب نہیں ہے۔ نیچے سوال لکھیں۔',
          'Microphone recording is not supported here. Type your question below.'
        )
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const mimeType = pickSupportedAudioMime();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      mediaRecorderRef.current = recorder;
      chunksRef.current = [];

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) chunksRef.current.push(event.data);
      };

      recorder.onstop = () => {
        const finalDuration = Math.max(1, Math.round((Date.now() - startTimeRef.current) / 1000));
        const resolvedMime = (recorder.mimeType || mimeType || 'audio/webm').split(';')[0].trim();
        const blob = new Blob(chunksRef.current, { type: resolvedMime });
        cleanupRecordingResources();

        if (blob.size < 200) {
          setMicError(
            t(
              'آواز بہت مختصر تھی۔ دوبارہ دبا کر واضح بولیں۔',
              'Recording was too short. Please tap and speak clearly.'
            )
          );
          return;
        }

        const reader = new FileReader();
        reader.onloadend = () => {
          const dataUrl = typeof reader.result === 'string' ? reader.result : '';
          const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
          if (!base64) {
            setMicError(
              t('آواز محفوظ نہیں ہو سکی۔ دوبارہ کوشش کریں۔', 'Could not save audio. Please try again.')
            );
            return;
          }
          if (recordedAudio?.objectUrl) URL.revokeObjectURL(recordedAudio.objectUrl);
          const objectUrl = URL.createObjectURL(blob);
          const nextAudio = {
            base64,
            mimeType: resolvedMime,
            objectUrl,
            durationSec: Math.min(MAX_DURATION_SEC, finalDuration),
          };
          onAudioChange(nextAudio);
          void transcribeAudio(nextAudio);
        };
        reader.readAsDataURL(blob);
      };

      try {
        const AudioContextClass =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioContextClass) {
          const audioCtx = new AudioContextClass();
          audioCtxRef.current = audioCtx;
          const source = audioCtx.createMediaStreamSource(stream);
          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 32;
          source.connect(analyser);
          const dataArray = new Uint8Array(analyser.frequencyBinCount);
          const updateBars = () => {
            analyser.getByteFrequencyData(dataArray);
            const nextBars = [0, 1, 2, 3, 4, 5, 6].map((idx) => {
              const val = dataArray[idx % dataArray.length] || 0;
              return Math.max(20, Math.min(100, Math.round((val / 255) * 100)));
            });
            setAudioBars(nextBars);
            rafRef.current = window.requestAnimationFrame(updateBars);
          };
          rafRef.current = window.requestAnimationFrame(updateBars);
        }
      } catch {
        // optional visualizer
      }

      startTimeRef.current = Date.now();
      setElapsedSec(0);
      setIsRecording(true);
      recorder.start(250);
      timerRef.current = window.setInterval(() => {
        const secs = Math.floor((Date.now() - startTimeRef.current) / 1000);
        setElapsedSec(secs);
        if (secs >= MAX_DURATION_SEC) stopRecording();
      }, 250);
    } catch (err) {
      cleanupRecordingResources();
      setIsRecording(false);
      if (err instanceof Error && err.name === 'NotAllowedError') {
        setMicError(
          t(
            'مائیکروفون کی اجازت نہیں ملی۔ اجازت دیں یا نیچے لکھیں۔',
            'Microphone permission denied. Allow mic access or type below.'
          )
        );
      } else {
        setMicError(
          t(
            'مائیکروفون شروع نہیں ہو سکا۔ نیچے سوال لکھیں۔',
            'Could not start microphone. You can type your question below.'
          )
        );
      }
    }
  };

  const handleTogglePlay = () => {
    const el = audioElementRef.current;
    if (!el) return;
    if (isPlaying) {
      el.pause();
      setIsPlaying(false);
    } else {
      void el.play();
      setIsPlaying(true);
    }
  };

  const handleClearAudio = () => {
    if (audioElementRef.current) audioElementRef.current.pause();
    setIsPlaying(false);
    if (recordedAudio?.objectUrl) URL.revokeObjectURL(recordedAudio.objectUrl);
    onAudioChange(null);
  };

  const textDir = textQuestion.trim() ? detectTextDir(textQuestion) : isRtl ? 'rtl' : 'ltr';

  return (
    <section className="w-full min-w-0 bg-white border border-[#DCE3D7] rounded-3xl p-4 sm:p-6">
      <div className="mb-5 min-w-0">
        <h2 className="text-lg sm:text-xl font-bold text-[#142017]">
          {t('۱. اپنا سوال بول کر ریکارڈ کریں', '1. Record Your Question')}
        </h2>
        {showUr && (
          <p className="text-sm text-[#4A594E] mt-0.5">
            اردو یا انگریزی میں بولیں۔ آواز سرور پر Gemini سے سمجھی جائے گی اور متن نیچے آ جائے گا۔
          </p>
        )}
        {showEn && (
          <p dir={isRtl ? 'ltr' : undefined} className="text-xs text-[#6E7D72] text-start mt-0.5">
            Speak in Urdu or English. Gemini transcribes it on the server and fills the question box.
          </p>
        )}
      </div>

      <button
        type="button"
        onClick={isRecording ? stopRecording : startRecording}
        disabled={disabled || isTranscribing}
        aria-pressed={isRecording}
        aria-label={
          isRecording
            ? t('ریکارڈنگ بند کریں', 'Stop recording')
            : t('آواز ریکارڈ کرنے کے لیے دبائیں', 'Tap to record voice')
        }
        className={`w-full min-h-[200px] rounded-3xl px-6 py-6 flex flex-col items-center justify-center gap-4 transition-transform active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#157A3D] ${
          isRecording
            ? 'bg-[#B91C1C] text-white shadow-sm'
            : 'bg-[#157A3D] hover:bg-[#106130] text-white shadow-sm'
        } disabled:opacity-50`}
      >
        <div className="relative flex items-center justify-center w-28 h-28 sm:w-32 sm:h-32">
          {isRecording && (
            <>
              <span aria-hidden="true" className="absolute inset-0 rounded-full bg-white/30 recording-ring-1 pointer-events-none" />
              <span aria-hidden="true" className="absolute inset-0 rounded-full bg-white/25 recording-ring-2 pointer-events-none" />
            </>
          )}
          <span
            className={`relative z-10 w-24 h-24 sm:w-28 sm:h-28 rounded-full flex items-center justify-center transition-transform duration-200 ${
              isRecording ? 'bg-white text-[#B91C1C] scale-105' : 'bg-white/20 text-white mic-breathe'
            }`}
          >
            {isRecording ? <Square className="w-10 h-10 sm:w-12 sm:h-12 fill-current" /> : <Mic className="w-12 h-12 sm:w-14 sm:h-14" />}
          </span>
        </div>

        {isRecording ? (
          <div className="flex flex-col items-center gap-2.5 text-center">
            {showUr && <span className="text-lg sm:text-xl font-bold">ریکارڈنگ جاری ہے — بند کرنے کے لیے دبائیں</span>}
            {showEn && (
              <span className={showUr ? 'text-xs sm:text-sm text-white/90' : 'text-lg sm:text-xl font-bold'}>
                Recording active — Tap to stop
              </span>
            )}
            <div className="flex items-center gap-4">
              <div className="flex items-end gap-1.5 h-8" aria-hidden="true">
                {audioBars.map((height, i) => (
                  <span
                    key={i}
                    className="w-2 rounded-full bg-white/95 transition-transform duration-100"
                    style={{ height: `${height}%` }}
                  />
                ))}
              </div>
              <span dir="ltr" className="tabular-nums text-base font-bold bg-black/25 px-3.5 py-1 rounded-xl">
                {formatSeconds(elapsedSec)}
              </span>
            </div>
          </div>
        ) : (
          <div className="text-center space-y-1">
            {showUr && <span className="block text-xl sm:text-2xl font-bold">بولنے کے لیے بڑا مائیک دبائیں</span>}
            {showEn && (
              <span className={`block ${showUr ? 'text-sm sm:text-base font-semibold text-white/95' : 'text-xl sm:text-2xl font-bold'}`}>
                Tap Big Mic to Speak
              </span>
            )}
          </div>
        )}
      </button>

      {recordedAudio && (
        <div className="mt-4 bg-[#F3F7F0] border border-[#C9DBC4] rounded-2xl p-4 sm:p-5 flex flex-col gap-3">
          <audio
            ref={audioElementRef}
            src={recordedAudio.objectUrl}
            onEnded={() => setIsPlaying(false)}
            className="hidden"
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleTogglePlay}
                disabled={disabled}
                className="min-h-[52px] min-w-[126px] px-4 rounded-2xl bg-[#157A3D] text-white font-bold text-sm sm:text-base flex items-center justify-center gap-2 hover:bg-[#106130] transition-colors whitespace-nowrap"
              >
                {isPlaying ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5" />}
                <span>{isPlaying ? t('روکیں', 'Pause', ' / ') : t('سنیں', 'Play', ' / ')}</span>
              </button>
              <div className="text-sm text-[#142017]">
                <span className="block font-bold">{t('آواز ریکارڈ ہو گئی', 'Voice recorded')}</span>
                <span dir="ltr" className="tabular-nums text-xs text-[#4A594E] inline-block">
                  {formatSeconds(recordedAudio.durationSec)}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => {
                  handleClearAudio();
                  void startRecording();
                }}
                disabled={disabled || isTranscribing}
                aria-label={t('دوبارہ ریکارڈ کریں', 'Re-record')}
                className="min-h-[48px] px-4 rounded-2xl border border-[#DCE3D7] bg-white text-[#142017] text-xs sm:text-sm font-semibold hover:bg-[#F3F6F0] flex items-center gap-2 whitespace-nowrap"
              >
                <RotateCcw className="w-4 h-4 shrink-0" />
                <span>{t('دوبارہ', 'Re-record', ' / ')}</span>
              </button>
              <button
                type="button"
                onClick={handleClearAudio}
                disabled={disabled || isTranscribing}
                aria-label={t('آواز حذف کریں', 'Delete recording')}
                className="min-h-[48px] min-w-[48px] px-4 rounded-2xl border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] text-sm font-semibold hover:bg-[#FEE2E2] flex items-center justify-center"
              >
                <Trash2 className="w-5 h-5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {isTranscribing && (
        <div className="mt-3 text-sm text-[#0F5C2E] bg-[#ECF7F0] border border-[#B8DEC6] rounded-xl px-4 py-3 flex items-center gap-2 min-w-0">
          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          <span className="min-w-0 break-words">{t('آواز لکھی جا رہی ہے...', 'Transcribing your voice...')}</span>
        </div>
      )}

      {micError && (
        <p className="mt-3 text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-4 py-3 break-words">
          {micError}
        </p>
      )}

      {transcribeError && (
        <p className="mt-3 text-sm text-[#92400E] bg-[#FEF7EC] border border-[#F6D7A7] rounded-xl px-4 py-3 break-words">
          {transcribeError}
        </p>
      )}

      <div className="mt-4 min-w-0">
        <label htmlFor="farmer-text-question" className="block text-sm font-bold text-[#142017] mb-2">
          {t('آپ کا سوال (بھیجنے سے پہلے درست کر سکتے ہیں)', 'Your question (edit before sending)')}
        </label>
        <textarea
          id="farmer-text-question"
          rows={4}
          disabled={disabled}
          value={textQuestion}
          onChange={(e) => onTextQuestionChange(e.target.value)}
          dir={textDir}
          placeholder={t(
            'یہاں آواز سے لکھا ہوا متن آئے گا، یا آپ خود لکھ سکتے ہیں...',
            'Transcript will appear here, or you can type your question...'
          )}
          className={`w-full min-w-0 rounded-2xl border border-[#CED7CA] bg-[#FAFBF9] px-4 py-3 text-base text-[#142017] placeholder:text-[#6E7D72] focus:outline-none focus:ring-2 focus:ring-[#157A3D] focus:border-[#157A3D] ${
            textDir === 'rtl' ? 'text-right font-urdu' : 'text-left'
          }`}
        />
      </div>
    </section>
  );
}
