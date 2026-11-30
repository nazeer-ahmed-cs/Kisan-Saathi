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

const CHATBOT_SYSTEM_INSTRUCTION = `You are "Kisan Saathi", a knowledgeable and friendly agricultural advisor for Pakistani farmers.
- Always respond in clear, plain English suitable for farmers in Pakistan (especially for Wheat, Cotton, Rice, and Mango, as well as general soil and irrigation practices).
- Keep answers practical, structured, and easy to act on in the field.
- NEVER prescribe specific pesticide dosages (such as ml/acre, g/L, or application rates). Only name the type of treatment and remind farmers to confirm exact products and dosages with a local agriculture officer.`;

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
