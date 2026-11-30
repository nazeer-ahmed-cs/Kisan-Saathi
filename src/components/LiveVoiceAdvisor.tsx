import { useEffect, useRef, useState } from 'react';
import { Loader2, Mic, MicOff, Phone, PhoneOff, Radio } from 'lucide-react';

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
  const [status, setStatus] = useState<CallStatus>('idle');
  const [isMuted, setIsMuted] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [turns, setTurns] = useState<TranscriptTurn[]>([]);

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
    setTurns((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.speaker === speaker) {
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

  const startLiveSession = async () => {
    if (status !== 'idle') return;
    setErrorMsg(null);
    setTurns([]);
    setStatus('connecting');

    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMsg('Live voice conversation requires microphone access in a supported browser.');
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

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/api/live`);
      wsRef.current = ws;

      ws.onopen = () => {
        const source = inputCtx.createMediaStreamSource(stream);
        const processor = inputCtx.createScriptProcessor(4096, 1, 1);
        sourceNodeRef.current = source;
        processorRef.current = processor;

        processor.onaudioprocess = (event) => {
          if (isMutedRef.current) return;
          if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
          const channelData = event.inputBuffer.getChannelData(0);
          const base64 = float32ToPcm16Base64(channelData);
          wsRef.current.send(JSON.stringify({ audio: base64 }));
        };

        source.connect(processor);
        processor.connect(inputCtx.destination);
        setStatus('live');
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
          if (msg.inputTranscript) {
            appendTranscriptChunk('farmer', msg.inputTranscript);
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
        setErrorMsg('Connection to live voice advisor was interrupted.');
        cleanupCall();
      };

      ws.onclose = () => {
        cleanupCall();
      };
    } catch (err) {
      cleanupCall();
      if (err instanceof Error && err.name === 'NotAllowedError') {
        setErrorMsg('Microphone permission is required for live voice conversations.');
      } else {
        setErrorMsg('Could not start live voice session. Please try again.');
      }
    }
  };

  return (
    <section className="bg-white border border-[#DCE3D7] rounded-3xl p-5 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-[#142017]">
            Live Voice Conversation
          </h2>
          <p className="text-sm text-[#4A594E] mt-0.5">
            Speak directly with Kisan Saathi in real time and hear instant spoken advice
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs font-semibold text-[#4A594E]">
          {status === 'live' && (
            <span className="inline-flex items-center gap-1.5 text-[#157A3D]">
              <Radio className="w-4 h-4 animate-pulse" />
              <span>Live Connected</span>
            </span>
          )}
          {status === 'connecting' && <span>Connecting...</span>}
          {status === 'idle' && <span>Ready</span>}
        </div>
      </div>

      {/* Primary Voice Call Controls */}
      {status === 'idle' ? (
        <button
          type="button"
          onClick={startLiveSession}
          className="w-full min-h-[104px] rounded-2xl bg-[#157A3D] hover:bg-[#106130] text-white px-6 py-5 flex flex-col items-center justify-center gap-3 shadow-sm active:scale-[0.99] transition-all"
        >
          <div className="w-14 h-14 rounded-2xl bg-white/15 flex items-center justify-center">
            <Phone className="w-7 h-7" />
          </div>
          <div className="text-center">
            <span className="block text-lg sm:text-xl font-bold">
              Start Live Voice Call
            </span>
            <span className="block text-sm text-white/85 mt-0.5">
              Talk hands-free about your crop symptoms, weather, or spray timing
            </span>
          </div>
        </button>
      ) : (
        <div className="rounded-2xl bg-[#EEF5EB] border border-[#C6DBC0] p-4 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-[#157A3D] text-white flex items-center justify-center">
                {status === 'connecting' ? (
                  <Loader2 className="w-6 h-6 animate-spin" />
                ) : (
                  <Mic className="w-6 h-6" />
                )}
              </div>
              <div>
                <p className="text-base font-bold text-[#142017]">
                  {status === 'connecting'
                    ? 'Connecting to Kisan Saathi...'
                    : isMuted
                      ? 'Microphone Muted'
                      : 'Listening — Speak Now'}
                </p>
                <p className="text-xs text-[#4A594E]">
                  Interrupt anytime by speaking naturally
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              disabled={status !== 'live'}
              onClick={() => setIsMuted((m) => !m)}
              className={`min-h-[52px] px-4 py-3 rounded-xl font-bold text-sm sm:text-base flex items-center justify-center gap-2 transition-colors ${
                isMuted
                  ? 'bg-[#FEF7EC] border border-[#F6D7A7] text-[#92400E]'
                  : 'bg-white border border-[#DCE3D7] text-[#142017] hover:bg-[#F3F6F0]'
              }`}
            >
              {isMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
              <span>{isMuted ? 'Unmute Mic' : 'Mute Mic'}</span>
            </button>

            <button
              type="button"
              onClick={cleanupCall}
              className="min-h-[52px] px-4 py-3 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] text-white font-bold text-sm sm:text-base flex items-center justify-center gap-2 transition-colors"
            >
              <PhoneOff className="w-5 h-5" />
              <span>End Call</span>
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
          <div className="h-full min-h-[160px] flex items-center justify-center text-center text-sm text-[#6E7D72] px-4">
            {status === 'live'
              ? 'Speak your question aloud. Live conversation captions will appear here.'
              : 'Tap "Start Live Voice Call" above to have a real-time spoken conversation.'}
          </div>
        ) : (
          turns.map((turn) => (
            <div
              key={turn.id}
              className={`flex flex-col ${
                turn.speaker === 'farmer' ? 'items-end' : 'items-start'
              }`}
            >
              <span className="text-xs font-semibold text-[#6E7D72] mb-1">
                {turn.speaker === 'farmer' ? 'You' : 'Kisan Saathi'}
              </span>
              <div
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
