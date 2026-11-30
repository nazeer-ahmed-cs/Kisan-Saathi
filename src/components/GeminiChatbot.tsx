import { useEffect, useRef, useState } from 'react';
import { Bot, Loader2, RotateCcw, Send, User as UserIcon } from 'lucide-react';
import type { DiagnosisResponse } from '../types/consultation';

export interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
}

interface GeminiChatbotProps {
  activeDiagnosis: DiagnosisResponse | null;
}

const STARTER_QUESTIONS = [
  'What is the best irrigation schedule for wheat during tillering?',
  'How do I control sucking pests on cotton safely?',
  'When should I apply urea and DAP for rice?',
  'How can I tell if yellow leaves are from nitrogen deficiency or waterlogging?',
];

export function GeminiChatbot({ activeDiagnosis }: GeminiChatbotProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [fastMode, setFastMode] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [useDiagnosisContext, setUseDiagnosisContext] = useState(true);

  const threadEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, isStreaming]);

  const sendMessage = async (textToSend: string) => {
    const trimmed = textToSend.trim();
    if (!trimmed || isStreaming) return;

    setChatError(null);
    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      text: trimmed,
    };
    const modelMsgId = `model-${Date.now() + 1}`;
    const placeholderModelMsg: ChatMessage = {
      id: modelMsgId,
      role: 'model',
      text: '',
    };

    const historySnapshot = messages.map((m) => ({ role: m.role, text: m.text }));
    setMessages((prev) => [...prev, userMsg, placeholderModelMsg]);
    setInput('');
    setIsStreaming(true);

    const diagnosisContext =
      activeDiagnosis && useDiagnosisContext
        ? `Crop: ${activeDiagnosis.crop}\nType: ${activeDiagnosis.type}\nQuestion: ${activeDiagnosis.question}\nProblem: ${activeDiagnosis.problem}\nSymptoms: ${activeDiagnosis.symptoms_seen.join('; ')}\nRecommended Actions: ${activeDiagnosis.recommended_actions.join('; ')}`
        : '';

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: trimmed,
          history: historySnapshot,
          diagnosisContext,
          fastMode,
        }),
      });

      if (!response.ok) {
        const errData = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || 'Could not reach the agricultural advisor.');
      }

      const reader = response.body?.getReader();
      if (!reader) {
        throw new Error('Streaming response unavailable.');
      }

      const decoder = new TextDecoder();
      let buffer = '';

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

          try {
            const payload = JSON.parse(jsonText) as {
              text?: string;
              done?: boolean;
              error?: string;
            };
            if (payload.error) {
              throw new Error(payload.error);
            }
            if (payload.text) {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === modelMsgId ? { ...m, text: m.text + payload.text } : m
                )
              );
            }
          } catch (parseErr) {
            if (parseErr instanceof Error && parseErr.message !== 'Unexpected end of JSON input') {
              throw parseErr;
            }
          }
        }
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Something went wrong while sending your message.';
      setChatError(msg);
      setMessages((prev) => prev.filter((m) => !(m.id === modelMsgId && !m.text)));
    } finally {
      setIsStreaming(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendMessage(input);
  };

  const handleReset = () => {
    if (isStreaming) return;
    setMessages([]);
    setChatError(null);
  };

  return (
    <section className="bg-white border border-[#DCE3D7] rounded-3xl p-5 sm:p-6 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-[#142017]">
            Farm Advisor Chat
          </h2>
          <p className="text-sm text-[#4A594E] mt-0.5">
            Ask follow-up questions about crops, soil, fertilizers, and pest control
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div
            role="group"
            aria-label="Response speed"
            className="flex items-center p-1 bg-[#F3F6F0] rounded-xl border border-[#DCE3D7]"
          >
            <button
              type="button"
              onClick={() => setFastMode(false)}
              className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                !fastMode
                  ? 'bg-white text-[#142017] shadow-xs'
                  : 'text-[#4A594E] hover:text-[#142017]'
              }`}
            >
              Detailed
            </button>
            <button
              type="button"
              onClick={() => setFastMode(true)}
              className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                fastMode
                  ? 'bg-white text-[#142017] shadow-xs'
                  : 'text-[#4A594E] hover:text-[#142017]'
              }`}
            >
              Quick Reply
            </button>
          </div>

          {messages.length > 0 && (
            <button
              type="button"
              disabled={isStreaming}
              onClick={handleReset}
              aria-label="Start new chat"
              className="min-h-[44px] px-3 py-2 rounded-xl border border-[#DCE3D7] text-sm font-medium text-[#2F4034] hover:bg-[#F3F6F0] flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-4 h-4" />
              <span>New Chat</span>
            </button>
          )}
        </div>
      </div>

      {activeDiagnosis && (
        <div className="flex items-center justify-between gap-3 rounded-2xl bg-[#EEF5EB] border border-[#C6DBC0] px-4 py-2.5 text-sm">
          <span className="text-[#124E2A] font-medium truncate">
            Context attached: {activeDiagnosis.crop} diagnosis
          </span>
          <button
            type="button"
            onClick={() => setUseDiagnosisContext((v) => !v)}
            className="min-h-[36px] px-3 rounded-lg bg-white border border-[#C6DBC0] text-xs font-semibold text-[#124E2A] whitespace-nowrap shrink-0"
          >
            {useDiagnosisContext ? 'Included' : 'Excluded'}
          </button>
        </div>
      )}

      {/* Scrollable Thread */}
      <div className="min-h-[320px] max-h-[460px] overflow-y-auto rounded-2xl border border-[#E5EBE1] bg-[#FAFBF9] p-4 space-y-4">
        {messages.length === 0 ? (
          <div className="space-y-4 py-2">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-[#157A3D] text-white flex items-center justify-center shrink-0">
                <Bot className="w-5 h-5" />
              </div>
              <div className="bg-white border border-[#DCE3D7] rounded-2xl px-4 py-3 text-sm sm:text-base text-[#142017] leading-relaxed">
                Hello! I am Kisan Saathi, your crop and soil advisor. Ask me anything about your fields, or tap a common question below.
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              {STARTER_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void sendMessage(q)}
                  className="min-h-[48px] text-left px-4 py-3 rounded-2xl bg-white border border-[#DCE3D7] text-sm font-medium text-[#142017] hover:bg-[#EEF5EB] hover:border-[#B8DEC6] transition-colors"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const isUser = msg.role === 'user';
            return (
              <div
                key={msg.id}
                className={`flex items-start gap-3 ${isUser ? 'flex-row-reverse' : ''}`}
              >
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                    isUser
                      ? 'bg-[#142017] text-white'
                      : 'bg-[#157A3D] text-white'
                  }`}
                >
                  {isUser ? <UserIcon className="w-4 h-4" /> : <Bot className="w-5 h-5" />}
                </div>
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm sm:text-base leading-relaxed whitespace-pre-wrap ${
                    isUser
                      ? 'bg-[#157A3D] text-white'
                      : 'bg-white border border-[#DCE3D7] text-[#142017]'
                  }`}
                >
                  {msg.text || (
                    <span className="inline-flex items-center gap-2 text-[#4A594E]">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Thinking...</span>
                    </span>
                  )}
                </div>
              </div>
            );
          })
        )}
        <div ref={threadEndRef} />
      </div>

      {chatError && (
        <p className="text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-4 py-2.5">
          {chatError}
        </p>
      )}

      {/* Chat Composer */}
      <form onSubmit={handleSubmit} className="flex items-center gap-2.5">
        <input
          type="text"
          value={input}
          disabled={isStreaming}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about crops, fertilizer, irrigation, or pests..."
          className="flex-1 min-h-[52px] rounded-2xl border border-[#CED7CA] bg-[#FAFBF9] px-4 py-3 text-base text-[#142017] placeholder:text-[#6E7D72] focus:outline-none focus:ring-2 focus:ring-[#157A3D] focus:border-[#157A3D]"
        />
        <button
          type="submit"
          disabled={isStreaming || !input.trim()}
          aria-label="Send message"
          className="min-h-[52px] min-w-[56px] px-5 rounded-2xl bg-[#157A3D] text-white font-bold flex items-center justify-center gap-2 hover:bg-[#106130] disabled:bg-[#B8C4B5] transition-colors shrink-0"
        >
          {isStreaming ? (
            <Loader2 className="w-5 h-5 animate-spin" />
          ) : (
            <Send className="w-5 h-5" />
          )}
          <span className="hidden sm:inline">Send</span>
        </button>
      </form>
    </section>
  );
}
