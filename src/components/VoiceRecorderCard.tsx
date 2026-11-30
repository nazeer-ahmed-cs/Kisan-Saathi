import { useEffect, useRef, useState } from 'react';
import { Mic, Pause, Play, RotateCcw, Square, Trash2, Keyboard } from 'lucide-react';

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
    if (MediaRecorder.isTypeSupported(type)) {
      return type;
    }
  }
  return '';
}

function formatSeconds(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function VoiceRecorderCard({
  recordedAudio,
  onAudioChange,
  textQuestion,
  onTextQuestionChange,
  disabled = false,
}: VoiceRecorderCardProps) {
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [showTextBox, setShowTextBox] = useState(false);
  const [audioBars, setAudioBars] = useState<number[]>([20, 28, 35, 24, 30, 22, 26]);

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

  const stopRecording = () => {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    }
    setIsRecording(false);
  };

  const startRecording = async () => {
    if (disabled || isRecording) return;
    setMicError(null);

    if (!navigator.mediaDevices?.getUserMedia) {
      setMicError('Microphone recording is not available in this browser. You can type your question below.');
      setShowTextBox(true);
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
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        const finalDuration = Math.max(
          1,
          Math.round((Date.now() - startTimeRef.current) / 1000)
        );
        const resolvedMime =
          (recorder.mimeType || mimeType || 'audio/webm').split(';')[0].trim();
        const blob = new Blob(chunksRef.current, { type: resolvedMime });

        cleanupRecordingResources();

        if (blob.size < 200) {
          setMicError('Recording was too short. Please tap and speak clearly.');
          return;
        }

        const reader = new FileReader();
        reader.onloadend = () => {
          const dataUrl = typeof reader.result === 'string' ? reader.result : '';
          const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
          if (!base64) {
            setMicError('Could not save audio recording. Please try again.');
            return;
          }
          if (recordedAudio?.objectUrl) {
            URL.revokeObjectURL(recordedAudio.objectUrl);
          }
          const objectUrl = URL.createObjectURL(blob);
          onAudioChange({
            base64,
            mimeType: resolvedMime,
            objectUrl,
            durationSec: Math.min(MAX_DURATION_SEC, finalDuration),
          });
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
              return Math.max(18, Math.min(100, Math.round((val / 255) * 100)));
            });
            setAudioBars(nextBars);
            rafRef.current = window.requestAnimationFrame(updateBars);
          };
          rafRef.current = window.requestAnimationFrame(updateBars);
        }
      } catch {
        // Optional visualizer
      }

      startTimeRef.current = Date.now();
      setElapsedSec(0);
      setIsRecording(true);
      recorder.start(250);

      timerRef.current = window.setInterval(() => {
        const secs = Math.floor((Date.now() - startTimeRef.current) / 1000);
        setElapsedSec(secs);
        if (secs >= MAX_DURATION_SEC) {
          stopRecording();
        }
      }, 250);
    } catch (err) {
      cleanupRecordingResources();
      setIsRecording(false);
      if (err instanceof Error && err.name === 'NotAllowedError') {
        setMicError(
          'Microphone permission was denied. Allow mic access in your browser or type your question below.'
        );
      } else {
        setMicError('Could not start microphone. You can type your question below instead.');
      }
      setShowTextBox(true);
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
    if (audioElementRef.current) {
      audioElementRef.current.pause();
    }
    setIsPlaying(false);
    if (recordedAudio?.objectUrl) {
      URL.revokeObjectURL(recordedAudio.objectUrl);
    }
    onAudioChange(null);
  };

  return (
    <section className="bg-white border border-[#DCE3D7] rounded-3xl p-5 sm:p-6">
      <div className="flex items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-[#142017]">
            1. Record Your Question
          </h2>
          <p className="text-sm text-[#4A594E] mt-0.5">
            Speak about your crop issue in English or Urdu
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowTextBox((v) => !v)}
          className="min-h-[44px] px-3.5 py-2 rounded-xl border border-[#DCE3D7] text-sm font-medium text-[#2F4034] hover:bg-[#F3F6F0] transition-colors flex items-center gap-2 whitespace-nowrap shrink-0"
        >
          <Keyboard className="w-4 h-4" />
          <span>{showTextBox ? 'Hide Text' : 'Type Instead'}</span>
        </button>
      </div>

      {!recordedAudio ? (
        <button
          type="button"
          onClick={isRecording ? stopRecording : startRecording}
          disabled={disabled}
          aria-pressed={isRecording}
          className={`w-full min-h-[104px] rounded-2xl px-6 py-5 flex flex-col items-center justify-center gap-3 transition-all active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#157A3D] ${
            isRecording
              ? 'bg-[#B91C1C] text-white shadow-sm'
              : 'bg-[#157A3D] hover:bg-[#106130] text-white shadow-sm'
          } disabled:opacity-50`}
        >
          {isRecording ? (
            <>
              <div className="flex items-center gap-3">
                <span className="w-3 h-3 rounded-full bg-white animate-pulse" aria-hidden="true" />
                <Square className="w-6 h-6 fill-current" />
                <span className="text-lg sm:text-xl font-bold">
                  Tap to Stop Recording
                </span>
              </div>
              <div className="flex items-center gap-4">
                <div className="flex items-end gap-1 h-7" aria-hidden="true">
                  {audioBars.map((height, i) => (
                    <span
                      key={i}
                      className="w-1.5 rounded-full bg-white/90 transition-all duration-100"
                      style={{ height: `${height}%` }}
                    />
                  ))}
                </div>
                <span className="tabular-nums text-base font-bold bg-black/20 px-3 py-1 rounded-lg">
                  {formatSeconds(elapsedSec)}
                </span>
              </div>
            </>
          ) : (
            <>
              <div className="w-14 h-14 rounded-2xl bg-white/15 flex items-center justify-center">
                <Mic className="w-8 h-8" />
              </div>
              <div className="text-center">
                <span className="block text-lg sm:text-xl font-bold">
                  Tap to Record Voice Note
                </span>
                <span className="block text-sm text-white/85 mt-1">
                  Describe symptoms, crop type, and recent weather or watering
                </span>
              </div>
            </>
          )}
        </button>
      ) : (
        <div className="bg-[#F3F7F0] border border-[#C9DBC4] rounded-2xl p-4 flex flex-col gap-3">
          <audio
            ref={audioElementRef}
            src={recordedAudio.objectUrl}
            onEnded={() => setIsPlaying(false)}
            className="hidden"
          />
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleTogglePlay}
                disabled={disabled}
                className="min-h-[48px] min-w-[48px] px-4 rounded-xl bg-[#157A3D] text-white font-semibold flex items-center justify-center gap-2 hover:bg-[#106130] transition-colors"
              >
                {isPlaying ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5" />}
                <span>{isPlaying ? 'Pause' : 'Play'}</span>
              </button>
              <div className="text-sm text-[#142017]">
                <span className="block font-semibold">Voice note recorded</span>
                <span className="tabular-nums text-xs text-[#4A594E]">
                  {formatSeconds(recordedAudio.durationSec)}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  handleClearAudio();
                  void startRecording();
                }}
                disabled={disabled}
                aria-label="Re-record voice note"
                className="min-h-[48px] px-3 rounded-xl border border-[#DCE3D7] bg-white text-[#142017] text-sm font-medium hover:bg-[#F3F6F0] flex items-center gap-1.5"
              >
                <RotateCcw className="w-4 h-4" />
                <span className="hidden sm:inline">Re-record</span>
              </button>
              <button
                type="button"
                onClick={handleClearAudio}
                disabled={disabled}
                aria-label="Delete voice note"
                className="min-h-[48px] min-w-[48px] px-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] text-sm font-medium hover:bg-[#FEE2E2] flex items-center justify-center"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {micError && (
        <p className="mt-3 text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-4 py-3">
          {micError}
        </p>
      )}

      {(showTextBox || textQuestion.trim().length > 0) && (
        <div className="mt-4">
          <label
            htmlFor="farmer-text-question"
            className="block text-sm font-semibold text-[#142017] mb-2"
          >
            Type your question (optional)
          </label>
          <textarea
            id="farmer-text-question"
            rows={3}
            disabled={disabled}
            value={textQuestion}
            onChange={(e) => onTextQuestionChange(e.target.value)}
            placeholder="Example: My wheat leaves are turning yellow at the tips after recent irrigation..."
            className="w-full rounded-2xl border border-[#CED7CA] bg-[#FAFBF9] px-4 py-3 text-base text-[#142017] placeholder:text-[#6E7D72] focus:outline-none focus:ring-2 focus:ring-[#157A3D] focus:border-[#157A3D]"
          />
        </div>
      )}
    </section>
  );
}
