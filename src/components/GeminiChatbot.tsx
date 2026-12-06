import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Bot, Loader2, RotateCcw, Send, User as UserIcon } from 'lucide-react';
import { useLanguage } from '../lib/i18n';
import type { DiagnosisResponse } from '../types/consultation';
import { SafeMarkdown } from './SafeMarkdown';

export interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
}

interface GeminiChatbotProps {
  activeDiagnosis: DiagnosisResponse | null;
}

const STARTER_QUESTIONS_BILINGUAL = [
  {
    urdu: 'گندم کو شگوفے نکلتے وقت کب پانی دینا چاہیے؟',
    english: 'When should I irrigate wheat at tillering stage?',
    prompt: 'گندم کو شگوفے نکلتے وقت کب پانی دینا چاہیے؟ When should I irrigate wheat at tillering stage?',
  },
  {
    urdu: 'کپاس پر رس چوسنے والے کیڑوں سے محفوظ بچاؤ کیسے کریں؟',
    english: 'How to manage sucking pests safely in cotton?',
    prompt: 'کپاس پر رس چوسنے والے کیڑوں سے محفوظ بچاؤ کیسے کریں؟ How to manage sucking pests in cotton?',
  },
  {
    urdu: 'دھان کی فصل میں یوریا اور ڈی اے پی کھاد کب ڈالیں؟',
    english: 'Best time for Urea & DAP fertilizer in rice crop?',
    prompt: 'دھان کی فصل میں یوریا اور ڈی اے پی کھاد کب ڈالیں؟ Best time for Urea & DAP in rice?',
  },
  {
    urdu: 'پتے پیلے ہونے کی وجہ نائٹروجن کی کمی ہے یا زیادہ پانی؟',
    english: 'Are yellow leaves nitrogen deficiency or overwatering?',
    prompt: 'پتے پیلے ہونے کی وجہ نائٹروجن کی کمی ہے یا زیادہ پانی؟ Nitrogen deficiency vs overwatering?',
  },
];

export function GeminiChatbot({ activeDiagnosis }: GeminiChatbotProps) {
  const { lang, isRtl, showUr, showEn, t } = useLanguage();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingStatus, setStreamingStatus] = useState<string | null>(null);
  const [fastMode, setFastMode] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [useDiagnosisContext, setUseDiagnosisContext] = useState(true);

  const threadContainerRef = useRef<HTMLDivElement | null>(null);
  const threadEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = threadContainerRef.current;
    if (container) {
      container.scrollTo({
        top: container.scrollHeight,
        behavior: isStreaming ? 'auto' : 'smooth',
      });
    } else {
      threadEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [messages, isStreaming]);

  const sendMessage = async (textToSend: string) => {
    const trimmed = textToSend.trim();
    if (!trimmed || isStreaming) return;

    setChatError(null);
    setStreamingStatus(null);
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

    const sleepMs = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    try {
      const delays = [1000, 2000];
      let response: Response | null = null;
      let errMsgFromHttp = '';

      for (let attempt = 0; attempt <= delays.length; attempt++) {
        response = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: trimmed,
            history: historySnapshot,
            diagnosisContext,
            fastMode,
            preferredLanguage: lang,
          }),
        });

        if (response.ok) break;

        const errData = (await response.json().catch(() => ({}))) as { error?: string };
        errMsgFromHttp =
          errData.error || t('زرعی مشیر سے رابطہ نہیں ہو سکا۔', 'Failed to reach advisor.');

        if ((response.status === 429 || response.status === 503) && attempt < delays.length) {
          setStreamingStatus(
            t('سرور مصروف ہے، دوبارہ کوشش کی جا رہی ہے...', 'The server is busy, retrying...')
          );
          await sleepMs(delays[attempt]);
          continue;
        }
        throw new Error(errMsgFromHttp);
      }

      const reader = response?.body?.getReader();
      if (!reader) {
        throw new Error(t('جواب موصول کرنے میں مسئلہ آیا۔', 'Could not read stream.'));
      }

      const decoder = new TextDecoder();
      let buffer = '';
      let receivedAnyText = false;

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
              status?: string;
              statusUrdu?: string;
              done?: boolean;
              error?: string;
            };
            if (payload.error) {
              throw new Error(payload.error);
            }
            if (payload.status) {
              setStreamingStatus(
                t(
                  payload.statusUrdu || 'سرور مصروف ہے، دوبارہ کوشش کی جا رہی ہے...',
                  payload.status
                )
              );
            }
            if (payload.text) {
              receivedAnyText = true;
              setStreamingStatus(null);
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

      if (!receivedAnyText) {
        throw new Error('The advisor could not respond right now. Please try again.');
      }
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : '';
      const lower = rawMsg.toLowerCase();
      const friendlyMsg =
        lower.includes('busy') ||
        lower.includes('quota') ||
        lower.includes('abort') ||
        lower.includes('timeout') ||
        lower.includes('network') ||
        lower.includes('failed to fetch')
          ? t(
              'سرور ابھی مصروف ہے یا جواب میں تاخیر ہو رہی ہے۔ براہ کرم تھوڑی دیر بعد دوبارہ کوشش کریں۔',
              'The advisor is busy or took too long to respond. Please try again in a moment.'
            )
          : t(
              'معذرت، ابھی مشیر سے جواب حاصل نہیں ہو سکا۔ براہ کرم دوبارہ کوشش کریں۔',
              'Sorry, we could not get a reply right now. Please try again.'
            );
      setChatError(friendlyMsg);
      setMessages((prev) => prev.filter((m) => !(m.id === modelMsgId && !m.text)));
    } finally {
      setStreamingStatus(null);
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
    <section
      dir={isRtl ? 'rtl' : 'ltr'}
      className="w-full min-w-0 bg-white border border-[#DCE3D7] rounded-3xl p-4 sm:p-6 flex flex-col gap-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 min-w-0">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg sm:text-xl font-bold text-[#142017] break-words">
            {t('زرعی مشیر چیٹ', 'Ask Kisan Saathi')}
          </h2>
          <p className="text-xs sm:text-sm text-[#4A594E] mt-0.5 break-words">
            {t(
              'فصلوں، زمین، کھاد اور کیڑوں کے بارے میں اردو یا انگریزی میں پوچھیں',
              'Ask follow-up questions in Urdu or English about crops, soil, or pests'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 min-w-0 shrink-0">
          <div
            role="group"
            aria-label={t('جواب کی رفتار', 'Response speed')}
            className="flex items-center p-1 bg-[#F3F6F0] rounded-xl border border-[#DCE3D7] min-w-0"
          >
            <button
              type="button"
              onClick={() => setFastMode(false)}
              className={`min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap ${
                !fastMode
                  ? 'bg-white text-[#142017] shadow-xs'
                  : 'text-[#4A594E] hover:text-[#142017]'
              }`}
            >
              {t('تفصیلی', 'Detailed', ' / ')}
            </button>
            <button
              type="button"
              onClick={() => setFastMode(true)}
              className={`min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap ${
                fastMode
                  ? 'bg-white text-[#142017] shadow-xs'
                  : 'text-[#4A594E] hover:text-[#142017]'
              }`}
            >
              {t('تیز', 'Fast', ' / ')}
            </button>
          </div>

          {messages.length > 0 && (
            <button
              type="button"
              disabled={isStreaming}
              onClick={handleReset}
              aria-label={t('نئی چیٹ شروع کریں', 'New chat')}
              className="min-h-[44px] px-3.5 py-2 rounded-xl border border-[#DCE3D7] text-xs sm:text-sm font-bold text-[#2F4034] hover:bg-[#F3F6F0] flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-4 h-4 shrink-0" />
              <span>{t('نئی چیٹ', 'New', ' / ')}</span>
            </button>
          )}
        </div>
      </div>

      {activeDiagnosis && (
        <div className="flex items-center justify-between gap-3 rounded-2xl bg-[#EEF5EB] border border-[#C6DBC0] px-4 py-2.5 text-sm min-w-0">
          <span className="min-w-0 flex-1 text-[#124E2A] font-bold truncate">
            {t('پچھلی تشخیص شامل ہے', 'Using diagnosis', ' / ')}: {activeDiagnosis.crop}
          </span>
          <button
            type="button"
            onClick={() => setUseDiagnosisContext((v) => !v)}
            className="min-h-[44px] px-3.5 rounded-xl bg-white border border-[#C6DBC0] text-xs font-bold text-[#124E2A] whitespace-nowrap shrink-0"
          >
            {useDiagnosisContext ? t('شامل ہے', 'On') : t('بند', 'Off')}
          </button>
        </div>
      )}

      {/* Scrollable Thread */}
      <div
        ref={threadContainerRef}
        className="w-full min-w-0 h-[calc(100dvh-320px)] min-h-[300px] max-h-[640px] overflow-y-auto overscroll-contain rounded-2xl border border-[#E5EBE1] bg-[#FAFBF9] p-3.5 sm:p-4 space-y-4"
      >
        {messages.length === 0 ? (
          <div className="space-y-4 py-1 min-w-0">
            <div className="flex items-start gap-2.5 sm:gap-3 min-w-0">
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-[#157A3D] text-white flex items-center justify-center shrink-0">
                <Bot className="w-5 h-5" />
              </div>
              <div className="min-w-0 max-w-[85%] lg:max-w-[70%] bg-white border border-[#DCE3D7] rounded-2xl px-4 py-3 text-sm sm:text-base text-[#142017] leading-relaxed space-y-1.5 break-words">
                {showUr && (
                  <p dir="auto" className="font-urdu break-words">
                    السلام علیکم! میں کسان ساتھی ہوں۔ اپنی فصل، کھاد یا آبپاشی کے بارے میں کوئی بھی سوال پوچھیں۔
                  </p>
                )}
                {showEn && (
                  <p
                    dir="auto"
                    className={`${showUr ? 'text-xs sm:text-sm text-[#4A594E]' : 'text-sm sm:text-base text-[#142017]'} break-words`}
                  >
                    Assalam-o-Alaikum! Ask me anything about crops, soil, fertilizers, or irrigation in Urdu or English.
                  </p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 min-w-0">
              {STARTER_QUESTIONS_BILINGUAL.map((item) => {
                const payload =
                  lang === 'ur' ? item.urdu : lang === 'en' ? item.english : item.prompt;
                return (
                  <button
                    key={item.english}
                    type="button"
                    onClick={() => void sendMessage(payload)}
                    className="min-h-[56px] w-full min-w-0 text-start px-4 py-3 rounded-2xl bg-white border border-[#DCE3D7] hover:bg-[#EEF5EB] hover:border-[#B8DEC6] transition-colors space-y-1 break-words"
                  >
                    {showUr && (
                      <span dir="auto" className="block text-sm font-semibold text-[#142017] font-urdu break-words">
                        {item.urdu}
                      </span>
                    )}
                    {showEn && (
                      <span
                        dir="auto"
                        className={`block break-words ${
                          showUr ? 'text-xs text-[#4A594E]' : 'text-sm font-semibold text-[#142017]'
                        }`}
                      >
                        {item.english}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const isUser = msg.role === 'user';
            return (
              <motion.div
                key={msg.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
                className={`flex items-start gap-2.5 sm:gap-3 min-w-0 ${isUser ? 'flex-row-reverse' : ''}`}
              >
                <div
                  className={`w-8 h-8 sm:w-9 sm:h-9 rounded-xl flex items-center justify-center shrink-0 ${
                    isUser ? 'bg-[#142017] text-white' : 'bg-[#157A3D] text-white'
                  }`}
                >
                  {isUser ? <UserIcon className="w-4 h-4" /> : <Bot className="w-5 h-5" />}
                </div>
                <div
                  dir="auto"
                  className={`min-w-0 max-w-[85%] lg:max-w-[70%] rounded-2xl px-3.5 sm:px-4 py-3 text-sm sm:text-base leading-relaxed break-words whitespace-pre-wrap [overflow-wrap:anywhere] ${
                    isUser
                      ? 'bg-[#157A3D] text-white'
                      : 'bg-white border border-[#DCE3D7] text-[#142017]'
                  }`}
                >
                  {msg.text ? (
                    isUser ? (
                      <span dir="auto" className="whitespace-pre-wrap break-words font-urdu">
                        {msg.text}
                      </span>
                    ) : (
                      <SafeMarkdown text={msg.text} className="font-urdu" />
                    )
                  ) : (
                    <span className="inline-flex items-center gap-2 text-[#4A594E]">
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                      <span>{streamingStatus || t('جواب لکھا جا رہا ہے...', 'Thinking...')}</span>
                    </span>
                  )}
                </div>
              </motion.div>
            );
          })
        )}
        <div ref={threadEndRef} />
      </div>

      {chatError && (
        <p className="text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-4 py-2.5 break-words">
          {chatError}
        </p>
      )}

      {/* Chat Composer */}
      <form onSubmit={handleSubmit} className="flex items-center gap-2 w-full min-w-0">
        <input
          type="text"
          value={input}
          disabled={isStreaming}
          dir="auto"
          onChange={(e) => setInput(e.target.value)}
          placeholder={t('سوال لکھیں...', 'Type question in Urdu or English...', ' / ')}
          className="flex-1 min-w-0 w-full h-12 min-h-[48px] rounded-2xl border border-[#CED7CA] bg-[#FAFBF9] px-3.5 sm:px-4 py-2.5 text-base text-[#142017] placeholder:text-[#6E7D72] focus:outline-none focus:ring-2 focus:ring-[#157A3D] focus:border-[#157A3D]"
        />
        <button
          type="submit"
          disabled={isStreaming || !input.trim()}
          aria-label={t('پیغام بھیجیں', 'Send message')}
          className="shrink-0 w-12 h-12 min-w-[48px] min-h-[48px] rounded-2xl bg-[#157A3D] text-white font-bold flex items-center justify-center hover:bg-[#106130] disabled:bg-[#B8C4B5] transition-colors"
        >
          {isStreaming ? (
            <Loader2 className="w-5 h-5 animate-spin" />
          ) : (
            <Send className="w-5 h-5" />
          )}
        </button>
      </form>
    </section>
  );
}
