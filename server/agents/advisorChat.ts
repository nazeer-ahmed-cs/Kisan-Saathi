import {
  TEN_MINUTES_MS,
  TtlCache,
  createGeminiClient,
  hashRequestParts,
  isRateLimitOrBusyError,
} from './geminiClient.ts';

export interface ChatTurnInput {
  role: 'user' | 'model';
  text: string;
}

export type PreferredLanguage = 'both' | 'ur' | 'en';

export interface AdvisorChatInput {
  apiKey: string;
  message: string;
  history: ChatTurnInput[];
  diagnosisContext?: string;
  fastMode?: boolean;
  preferredLanguage?: PreferredLanguage;
}

const CHATBOT_BASE_INSTRUCTION = `You are "Kisan Saathi" (کسان ساتھی), a knowledgeable and friendly agricultural advisor for Pakistani farmers.
- Focus on practical field advice especially for Wheat (گندم), Cotton (کپاس), Rice (دھان/چاول), and Mango (آم), as well as irrigation and weather-safe farming.
- Keep sentences short and practical.
- NEVER prescribe specific pesticide dosages (such as ml/acre, g/L, or application rates). Only name the type of treatment and advise confirming exact products and dosages with a local agriculture officer (مقامی محکمہ زراعت کے آفیسر).
- Always write prices using "Rs" (for example "Rs 4,020 / 40 kg").`;

function buildLanguageInstruction(lang?: PreferredLanguage): string {
  if (lang === 'en') {
    return '\n- Respond clearly in simple, everyday English unless the farmer asks specifically for Urdu.';
  }
  if (lang === 'ur') {
    return '\n- Respond clearly in simple everyday Urdu (آسان اردو) using short, practical sentences.';
  }
  return '\n- Respond first in simple everyday Urdu (آسان اردو), followed by a concise 1-2 sentence English summary.';
}

const chatCache = new TtlCache<string>(TEN_MINUTES_MS, 100);

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function streamAdvisorChatAgent(
  input: AdvisorChatInput,
  onChunk: (text: string) => void,
  onStatus?: (message: string, messageUrdu: string) => void
): Promise<void> {
  const formattedHistory = input.history.slice(-20).map((item) => ({
    role: item.role,
    parts: [{ text: item.text.trim().slice(0, 4000) }],
  }));

  const normalizedContext = input.diagnosisContext?.trim().slice(0, 2000) ?? '';
  const langMode: PreferredLanguage =
    input.preferredLanguage === 'en' || input.preferredLanguage === 'ur'
      ? input.preferredLanguage
      : 'both';

  const cacheKey = hashRequestParts([
    input.message.trim(),
    JSON.stringify(formattedHistory),
    normalizedContext,
    Boolean(input.fastMode),
    langMode,
  ]);

  const cachedReply = chatCache.get(cacheKey);
  if (cachedReply) {
    onChunk(cachedReply);
    return;
  }

  const ai = createGeminiClient(input.apiKey);
  const contextSuffix = normalizedContext
    ? `\n\nActive cropDoctor diagnosis context:\n${normalizedContext}`
    : '';
  const systemInstruction =
    CHATBOT_BASE_INSTRUCTION + buildLanguageInstruction(langMode) + contextSuffix;
  const model = input.fastMode ? 'gemini-3.1-flash-lite' : 'gemini-4-hydrogen';

  const delays = [1000, 2000]; // Up to 3 tries total
  let lastError: unknown;

  for (let attempt = 0; attempt <= delays.length; attempt++) {
    let fullText = '';
    try {
      const chat = ai.chats.create({
        model,
        history: formattedHistory,
        config: { systemInstruction },
      });

      const streamResponse = await chat.sendMessageStream({
        message: input.message,
      });

      for await (const chunk of streamResponse) {
        const text = chunk.text ?? '';
        if (text) {
          fullText += text;
          onChunk(text);
        }
      }

      if (fullText.trim().length > 0) {
        chatCache.set(cacheKey, fullText);
      }
      return;
    } catch (err) {
      lastError = err;
      const canRetry =
        fullText.length === 0 && isRateLimitOrBusyError(err) && attempt < delays.length;
      if (!canRetry) {
        throw err;
      }
      onStatus?.(
        'The server is busy, retrying...',
        'سرور مصروف ہے، دوبارہ کوشش کی جا رہی ہے...'
      );
      await sleepMs(delays[attempt]);
    }
  }

  throw lastError;
}
