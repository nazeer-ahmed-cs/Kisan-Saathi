import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import type { LiveServerMessage, Session } from '@google/genai';
import { Loader2, Mic, MicOff, Phone, PhoneOff, Radio } from 'lucide-react';
import { useLanguage } from '../lib/i18n';

interface TranscriptTurn {
  id: string;
  speaker: 'farmer' | 'advisor';
  text: string;
}

type CallStatus = 'idle' | 'connecting' | 'live';

function float32ToPcm16Base64(float32: Float32Array): string {
  const pcm16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(pcm16.buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64Pcm16ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const float32 = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    float32[i] = view.getInt16(i * 2, true) / 32768;
  }
  return float32;
}

export function LiveVoiceAdvisor() {
  const { isRtl, showUr, showEn, t } = useLanguage();
  const [status, setStatus] = useState<CallStatus>('idle');
  const [isMuted, setIsMuted] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [turns, setTurns] = useState<TranscriptTurn[]>([]);

  const liveSessionRef = useRef<Session | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const isMutedRef = useRef(false);
  const nextStartTimeRef = useRef(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const advisorNeedsNewTurnRef = useRef(false);

  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns]);

  const stopScheduledPlayback = () => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // Ignore already stopped sources
      }
    }
    activeSourcesRef.current.clear();
    if (outputCtxRef.current) {
      nextStartTimeRef.current = outputCtxRef.current.currentTime;
    } else {
      nextStartTimeRef.current = 0;
    }
  };

  const cleanupCall = () => {
    stopScheduledPlayback();

    if (liveSessionRef.current) {
      try {
        liveSessionRef.current.close();
      } catch {
        // Ignore close errors
      }
      liveSessionRef.current = null;
    }
    if (processorRef.current) {
      processorRef.current.onaudioprocess = null;
      try {
        processorRef.current.disconnect();
      } catch {
        // Ignore
      }
      processorRef.current = null;
    }
    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.disconnect();
      } catch {
        // Ignore
      }
      sourceNodeRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (inputCtxRef.current) {
      void inputCtxRef.current.close().catch(() => {});
      inputCtxRef.current = null;
    }
    if (outputCtxRef.current) {
      void outputCtxRef.current.close().catch(() => {});
      outputCtxRef.current = null;
    }
    if (wsRef.current) {
      if (
        wsRef.current.readyState === WebSocket.OPEN ||
        wsRef.current.readyState === WebSocket.CONNECTING
      ) {
        wsRef.current.close();
      }
      wsRef.current = null;
    }
    setStatus('idle');
    setIsMuted(false);
  };

  useEffect(() => {
    return () => {
      cleanupCall();
    };
  }, []);

  const appendTranscriptChunk = (speaker: 'farmer' | 'advisor', text: string) => {
    const clean = text.trim();
    if (!clean) return;
    const startNewTurn = speaker === 'advisor' && advisorNeedsNewTurnRef.current;
    if (startNewTurn) {
      advisorNeedsNewTurnRef.current = false;
    }
    setTurns((prev) => {
      const last = prev[prev.length - 1];
      if (!startNewTurn && last && last.speaker === speaker) {
        const separator = last.text.endsWith(' ') || clean.startsWith(' ') ? '' : ' ';
        return [
          ...prev.slice(0, -1),
          { ...last, text: `${last.text}${separator}${clean}` },
        ];
      }
      return [
        ...prev,
        { id: `${speaker}-${Date.now()}-${Math.random()}`, speaker, text: clean },
      ];
    });
  };

  const playPcmChunk = (base64Pcm: string) => {
    const ctx = outputCtxRef.current;
    if (!ctx) return;

    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    const floatSamples = base64Pcm16ToFloat32(base64Pcm);
    if (floatSamples.length === 0) return;

    const buffer = ctx.createBuffer(1, floatSamples.length, 24000);
    buffer.copyToChannel(new Float32Array(floatSamples), 0);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);

    const startTime = Math.max(ctx.currentTime + 0.02, nextStartTimeRef.current);
    nextStartTimeRef.current = startTime + buffer.duration;

    activeSourcesRef.current.add(src);
    src.onended = () => {
      activeSourcesRef.current.delete(src);
    };
    src.start(startTime);
  };

  const handleLiveMessage = (message: LiveServerMessage) => {
    const content = message.serverContent;
    if (content?.inputTranscription?.text?.trim()) {
      advisorNeedsNewTurnRef.current = true;
    }
    if (content?.outputTranscription?.text) {
      appendTranscriptChunk('advisor', content.outputTranscription.text);
    }
    for (const part of content?.modelTurn?.parts ?? []) {
      if (part.inlineData?.data) {
        playPcmChunk(part.inlineData.data);
      }
    }
    if (content?.interrupted) {
      stopScheduledPlayback();
    }
  };

  const beginMicCapture = (send: (base64: string) => void) => {
    const inputCtx = inputCtxRef.current;
    const stream = streamRef.current;
    if (!inputCtx || !stream) return;

    const source = inputCtx.createMediaStreamSource(stream);
    const processor = inputCtx.createScriptProcessor(4096, 1, 1);
    sourceNodeRef.current = source;
    processorRef.current = processor;

    processor.onaudioprocess = (event) => {
      if (isMutedRef.current) return;
      const channelData = event.inputBuffer.getChannelData(0);
      send(float32ToPcm16Base64(channelData));
    };

    source.connect(processor);
    processor.connect(inputCtx.destination);
  };

  const startViaToken = async () => {
    const { GoogleGenAI, Modality } = await import('@google/genai');

    const tokenRes = await fetch('/api/live-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    if (!tokenRes.ok) {
      const data = (await tokenRes.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error || 'LIVE_TOKEN_UNAVAILABLE');
    }

    const data = (await tokenRes.json()) as { token?: string; model?: string };
    if (!data.token || !data.model) {
      throw new Error('LIVE_TOKEN_MISSING');
    }

    const ai = new GoogleGenAI({
      apiKey: data.token,
      httpOptions: { apiVersion: 'v1alpha' },
    });

    const session = await ai.live.connect({
      model: data.model,
      config: { responseModalities: [Modality.AUDIO] },
      callbacks: {
        onmessage: (message: LiveServerMessage) => handleLiveMessage(message),
        onerror: () => {
          setErrorMsg(
            t('لائیو آواز کا رابطہ منقطع ہو گیا۔', 'Live voice connection was interrupted.')
          );
          cleanupCall();
        },
        onclose: () => cleanupCall(),
      },
    });

    liveSessionRef.current = session;
    beginMicCapture((base64) =>
      session.sendRealtimeInput({
        audio: { data: base64, mimeType: 'audio/pcm;rate=16000' },
      })
    );
    setStatus('live');
  };

  const startViaBridge = () =>
    new Promise<void>((resolve, reject) => {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/api/live`);
      wsRef.current = ws;
      let opened = false;

      ws.onopen = () => {
        opened = true;
        beginMicCapture((base64) => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ audio: base64 }));
          }
        });
        setStatus('live');
        resolve();
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as {
            ready?: boolean;
            audio?: string;
            inputTranscript?: string;
            outputTranscript?: string;
            interrupted?: boolean;
            error?: string;
            closed?: boolean;
          };

          if (msg.error) {
            setErrorMsg(msg.error);
            cleanupCall();
            return;
          }
          if (msg.interrupted) {
            stopScheduledPlayback();
          }
          if (msg.audio) {
            playPcmChunk(msg.audio);
          }
          if (msg.inputTranscript?.trim()) {
            advisorNeedsNewTurnRef.current = true;
          }
          if (msg.outputTranscript) {
            appendTranscriptChunk('advisor', msg.outputTranscript);
          }
          if (msg.closed) {
            cleanupCall();
          }
        } catch {
          // Ignore invalid JSON frames
        }
      };

      ws.onerror = () => {
        if (!opened) {
          reject(new Error('LIVE_BRIDGE_UNAVAILABLE'));
          return;
        }
        setErrorMsg(
          t('لائیو آواز کا رابطہ منقطع ہو گیا۔', 'Live voice connection was interrupted.')
        );
        cleanupCall();
      };

      ws.onclose = () => {
        if (!opened) {
          reject(new Error('LIVE_BRIDGE_UNAVAILABLE'));
          return;
        }
        cleanupCall();
      };
    });

  const startLiveSession = async () => {
    if (status !== 'idle') return;
    setErrorMsg(null);
    setTurns([]);
    advisorNeedsNewTurnRef.current = false;
    setStatus('connecting');

    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMsg(
        t(
          'لائیو بات چیت کے لیے مائیکروفون ضروری ہے۔',
          'Microphone access is required for live voice chat.'
        )
      );
      setStatus('idle');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
        },
      });
      streamRef.current = stream;

      const inputCtx = new AudioContext({ sampleRate: 16000 });
      const outputCtx = new AudioContext({ sampleRate: 24000 });
      inputCtxRef.current = inputCtx;
      outputCtxRef.current = outputCtx;
      nextStartTimeRef.current = outputCtx.currentTime;
    } catch (err) {
      cleanupCall();
      if (err instanceof Error && err.name === 'NotAllowedError') {
        setErrorMsg(
          t(
            'مائیکروفون کی اجازت ضروری ہے۔',
            'Microphone permission is required for live voice advice.'
          )
        );
      } else {
        setErrorMsg(
          t(
            'لائیو کال شروع نہیں ہو سکی۔ دوبارہ کوشش کریں۔',
            'Could not start live voice session. Please try again.'
          )
        );
      }
      return;
    }

    try {
      await startViaToken();
    } catch (tokenErr) {
      try {
        await startViaBridge();
      } catch {
        cleanupCall();
        const tokenMessage =
          tokenErr instanceof Error &&
          tokenErr.message &&
          tokenErr.message !== 'LIVE_TOKEN_UNAVAILABLE' &&
          tokenErr.message !== 'LIVE_TOKEN_MISSING' &&
          !tokenErr.message.includes('fetch')
            ? tokenErr.message
            : t(
                'لائیو کال شروع نہیں ہو سکی۔ دوبارہ کوشش کریں۔',
                'Could not start live voice session. Please try again.'
              );
        setErrorMsg(tokenMessage);
      }
    }
  };

  return (
    <section
      dir={isRtl ? 'rtl' : 'ltr'}
      className="bg-white border border-[#DCE3D7] rounded-3xl p-5 sm:p-6 space-y-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-[#142017]">
            {t('لائیو صوتی مشورہ', 'Live Voice Advisor')}
          </h2>
          <p className="text-xs sm:text-sm text-[#4A594E] mt-0.5">
            {t(
              'کسان ساتھی سے براہِ راست اردو یا انگریزی میں بات کریں',
              'Speak directly & hear instant guidance in Urdu or English'
            )}
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs font-bold text-[#4A594E]">
          {status === 'live' && (
            <span className="inline-flex items-center gap-1.5 text-[#157A3D]">
              <Radio className="w-4 h-4 animate-pulse" />
              <span>{t('لائیو رابطہ جاری', 'Live Connected')}</span>
            </span>
          )}
          {status === 'connecting' && <span>{t('رابطہ ہو رہا ہے...', 'Connecting...')}</span>}
          {status === 'idle' && <span>{t('تیار ہے', 'Ready')}</span>}
        </div>
      </div>

      {/* Primary Voice Call Controls */}
      {status === 'idle' ? (
        <button
          type="button"
          onClick={startLiveSession}
          className="w-full min-h-[156px] rounded-3xl bg-[#157A3D] hover:bg-[#106130] text-white px-6 py-6 flex flex-col items-center justify-center gap-3.5 shadow-sm active:scale-[0.99] transition-all"
        >
          <motion.div
            animate={{ scale: [1, 1.06, 1] }}
            transition={{ duration: 2.4, repeat: Infinity, ease: 'easeInOut' }}
            className="w-16 h-16 rounded-full bg-white/15 flex items-center justify-center"
          >
            <Phone className="w-8 h-8" />
          </motion.div>
          <div className="text-center space-y-1">
            {showUr && <span className="block text-xl font-bold">لائیو وائس کال شروع کریں</span>}
            {showEn && (
              <span
                className={`block ${
                  showUr ? 'text-sm font-semibold text-white/95' : 'text-xl font-bold'
                }`}
              >
                Start Live Voice Call
              </span>
            )}
            <span className="block text-xs text-white/85 pt-0.5">
              {t(
                'فصل کی بیماری، موسم یا سپرے کے وقت کے بارے میں بات کریں',
                'Talk directly in Urdu or English about crops, weather, or spraying'
              )}
            </span>
          </div>
        </button>
      ) : (
        <div className="rounded-2xl bg-[#EEF5EB] border border-[#C6DBC0] p-4 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="relative w-14 h-14 flex items-center justify-center">
                {status === 'live' && !isMuted && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-0 rounded-full bg-[#157A3D]/30 recording-ring-1 pointer-events-none"
                  />
                )}
                <div className="relative z-10 w-12 h-12 rounded-full bg-[#157A3D] text-white flex items-center justify-center">
                  {status === 'connecting' ? (
                    <Loader2 className="w-6 h-6 animate-spin" />
                  ) : (
                    <Mic className="w-6 h-6" />
                  )}
                </div>
              </div>
              <div>
                <p className="text-sm sm:text-base font-bold text-[#142017]">
                  {status === 'connecting'
                    ? t('رابطہ ہو رہا ہے...', 'Connecting to Kisan Saathi...')
                    : isMuted
                      ? t('مائیکروفون بند ہے', 'Microphone muted')
                      : t('سن رہے ہیں — اب بولیں', 'Listening — Speak now')}
                </p>
                <p className="text-xs text-[#4A594E]">
                  {t(
                    'آپ کسی بھی وقت بول کر سوال بدل سکتے ہیں',
                    'Speak naturally, interrupt anytime'
                  )}
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              disabled={status !== 'live'}
              onClick={() => setIsMuted((m) => !m)}
              className={`min-h-[56px] px-4 py-3 rounded-2xl font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
                isMuted
                  ? 'bg-[#FEF7EC] border border-[#F6D7A7] text-[#92400E]'
                  : 'bg-white border border-[#DCE3D7] text-[#142017] hover:bg-[#F3F6F0]'
              }`}
            >
              {isMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
              <span>
                {isMuted
                  ? t('مائیک کھولیں', 'Unmute', ' / ')
                  : t('مائیک بند', 'Mute', ' / ')}
              </span>
            </button>

            <button
              type="button"
              onClick={cleanupCall}
              className="min-h-[56px] px-4 py-3 rounded-2xl bg-[#B91C1C] hover:bg-[#991B1B] text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
            >
              <PhoneOff className="w-5 h-5" />
              <span>{t('کال ختم', 'End Call', ' / ')}</span>
            </button>
          </div>
        </div>
      )}

      {errorMsg && (
        <p className="text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-4 py-3">
          {errorMsg}
        </p>
      )}

      {/* Live Transcript Log */}
      <div className="rounded-2xl border border-[#E5EBE1] bg-[#FAFBF9] p-4 min-h-[200px] max-h-[320px] overflow-y-auto space-y-3">
        {turns.length === 0 ? (
          <div className="h-full min-h-[160px] flex flex-col items-center justify-center text-center text-sm text-[#6E7D72] px-4 gap-1">
            {showUr && (
              <p>
                {status === 'live'
                  ? 'اپنا سوال اونچی آواز میں بولیں۔ کسان ساتھی کا جواب یہاں ظاہر ہو گا۔'
                  : 'براہِ راست آواز میں بات کرنے کے لیے اوپر "لائیو وائس کال شروع کریں" دبائیں۔'}
              </p>
            )}
            {showEn && (
              <p dir={isRtl ? 'ltr' : undefined} className={showUr ? 'text-xs' : 'text-sm'}>
                {status === 'live'
                  ? "Speak clearly — Kisan Saathi's reply will appear here."
                  : 'Tap "Start Live Voice Call" above to begin speaking.'}
              </p>
            )}
          </div>
        ) : (
          turns.map((turn) => (
            <div
              key={turn.id}
              className={`flex flex-col ${
                turn.speaker === 'farmer' ? 'items-end' : 'items-start'
              }`}
            >
              <span className="text-xs font-bold text-[#6E7D72] mb-1">
                {turn.speaker === 'farmer'
                  ? t('آپ', 'You')
                  : t('کسان ساتھی', 'Kisan Saathi')}
              </span>
              <div
                dir="auto"
                className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                  turn.speaker === 'farmer'
                    ? 'bg-[#157A3D] text-white'
                    : 'bg-white border border-[#DCE3D7] text-[#142017]'
                }`}
              >
                {turn.text}
              </div>
            </div>
          ))
        )}
        <div ref={transcriptEndRef} />
      </div>
    </section>
  );
}
