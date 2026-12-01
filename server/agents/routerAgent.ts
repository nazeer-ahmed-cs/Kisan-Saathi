import { Type } from '@google/genai';
import { createGeminiClient, generateContentWithRetry, type RetryOptions } from './geminiClient.ts';

export interface RouterDecision {
  callCropDoctor: boolean;
  callFieldConditions: boolean;
  callMarketAgent: boolean;
  reason: string;
}

const ROUTER_SYSTEM_INSTRUCTION = `You are the "router" agent for Kisan Saathi.
Read the farmer's transcribed question and whether a crop photo is attached, and decide WHICH specialist agents are actually needed. Call ONLY what is strictly needed:

1. "callCropDoctor":
   - true ONLY if a crop photo is attached, OR the farmer asks to diagnose/treat crop symptoms, diseases, pests, insects, leaf spots, wilting, yellowing, stunted growth, or crop damage.
   - false if the farmer is ONLY asking about market prices, OR ONLY asking about weather/rain/wind/whether they can spray or irrigate today without describing a crop disease/pest/symptom.

2. "callFieldConditions":
   - true if the farmer asks about weather, rain, wind, humidity, temperature, whether to spray today/this week, or irrigation timing; OR if callCropDoctor is true and spraying/field timing may be affected by weather.
   - false if the farmer ONLY asks about crop market/mandi prices, or asks a pure symptom identification question with no weather/spray/irrigation need.

3. "callMarketAgent":
   - true ONLY if the farmer asks about crop prices, mandi rates, selling, buying, or market trends (wheat, cotton, rice, mango).
   - false otherwise.

At least one agent must be true. If the question is completely ambiguous and has no photo, default to callCropDoctor: true.`;

export async function runRouterAgent(params: {
  apiKey: string;
  transcribedQuestion: string;
  hasPhoto: boolean;
  retryOptions?: RetryOptions;
}): Promise<RouterDecision> {
  const ai = createGeminiClient(params.apiKey);

  const response = await generateContentWithRetry(
    ai,
    {
      model: 'gemini-3.1-flash-lite',
      contents: `Farmer question: "${params.transcribedQuestion}"\nCrop photo attached: ${params.hasPhoto ? 'yes' : 'no'}`,
      config: {
        systemInstruction: ROUTER_SYSTEM_INSTRUCTION,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            callCropDoctor: { type: Type.BOOLEAN },
            callFieldConditions: { type: Type.BOOLEAN },
            callMarketAgent: { type: Type.BOOLEAN },
            reason: {
              type: Type.STRING,
              description: 'Short 1-sentence reason explaining which agents were chosen.',
            },
          },
          required: ['callCropDoctor', 'callFieldConditions', 'callMarketAgent', 'reason'],
        },
      },
    },
    params.retryOptions
  );

  const raw = (response.text ?? '').trim();
  try {
    const parsed = JSON.parse(raw) as Partial<RouterDecision>;
    let callCropDoctor = Boolean(parsed.callCropDoctor) || params.hasPhoto;
    const callFieldConditions = Boolean(parsed.callFieldConditions);
    const callMarketAgent = Boolean(parsed.callMarketAgent);

    if (!callCropDoctor && !callFieldConditions && !callMarketAgent) {
      callCropDoctor = true;
    }

    return {
      callCropDoctor,
      callFieldConditions,
      callMarketAgent,
      reason:
        typeof parsed.reason === 'string' && parsed.reason.trim()
          ? parsed.reason.trim().slice(0, 240)
          : 'Selected relevant agents for the farmer query.',
    };
  } catch {
    return {
      callCropDoctor: true,
      callFieldConditions: true,
      callMarketAgent: false,
      reason: 'Defaulted to cropDoctor and fieldConditions.',
    };
  }
}
