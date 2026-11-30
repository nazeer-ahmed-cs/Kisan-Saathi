import { createGeminiClient } from './geminiClient.ts';

export interface ChatTurnInput {
  role: 'user' | 'model';
  text: string;
}

export interface AdvisorChatInput {
  apiKey: string;
  message: string;
  history: ChatTurnInput[];
  diagnosisContext?: string;
  fastMode?: boolean;
}

const CHATBOT_SYSTEM_INSTRUCTION = `You are "Kisan Saathi" (کسان ساتھی), a knowledgeable and friendly agricultural advisor for Pakistani farmers.
- Respond in clear, simple everyday Urdu (آسان اردو) using short, practical sentences (unless the farmer explicitly asks for English).
- Focus on practical field advice especially for Wheat (گندم), Cotton (کپاس), Rice (دھان/چاول), and Mango (آم), as well as irrigation and weather-safe farming.
- NEVER prescribe specific pesticide dosages (such as ml/acre, g/L, or application rates). Only name the type of treatment and advise confirming exact products and dosages with a local agriculture officer (مقامی محکمہ زراعت کے آفیسر).`;

export async function streamAdvisorChatAgent(
  input: AdvisorChatInput,
  onChunk: (text: string) => void
): Promise<void> {
  const ai = createGeminiClient(input.apiKey);

  const formattedHistory = input.history.slice(-20).map((item) => ({
    role: item.role,
    parts: [{ text: item.text.trim().slice(0, 4000) }],
  }));

  const contextSuffix = input.diagnosisContext?.trim()
    ? `\n\nActive cropDoctor diagnosis context:\n${input.diagnosisContext.trim().slice(0, 2000)}`
    : '';

  const model = input.fastMode ? 'gemini-3.1-flash-lite' : 'gemini-4-hydrogen';

  const chat = ai.chats.create({
    model,
    history: formattedHistory,
    config: {
      systemInstruction: CHATBOT_SYSTEM_INSTRUCTION + contextSuffix,
    },
  });

  const streamResponse = await chat.sendMessageStream({
    message: input.message,
  });

  for await (const chunk of streamResponse) {
    const text = chunk.text ?? '';
    if (text) {
      onChunk(text);
    }
  }
}
