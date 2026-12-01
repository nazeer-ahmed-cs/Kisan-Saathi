import { Type } from '@google/genai';
import { createGeminiClient, generateContentWithMeta, type RetryOptions } from './geminiClient.ts';

export interface RouterDecision {
  needs_diagnosis: boolean;
  needs_weather: boolean;
  needs_market: boolean;
  crop_guess: string;
}

export interface RouterAgentOutput {
  decision: RouterDecision;
  modelUsed: string;
  fallbackUsed: boolean;
}

const ROUTER_SYSTEM_INSTRUCTION = `You are the "router" agent for Kisan Saathi.
Read the farmer's question (typed or transcribed) and whether a crop photo is attached, and decide WHICH specialist agents are needed.
Return strict JSON with:
- "needs_diagnosis": boolean
  * true if a crop photo is attached, OR the farmer asks about crop symptoms, diseases, pests, insects, yellowing, wilting, spots, fertilizers, or crop care.
  * false if the farmer ONLY asks about mandi/market prices, OR ONLY asks about rain/wind/weather without mentioning crop symptoms/disease.
- "needs_weather": boolean
  * true if the farmer asks about weather, rain, wind, humidity, temperature, spraying conditions, or irrigation timing; OR if needs_diagnosis is true and spray/field timing could depend on weather.
  * false if the farmer ONLY asks about crop market prices or a pure symptom ID question with no weather/spray/irrigation aspect.
- "needs_market": boolean
  * true ONLY if the farmer asks about crop prices, mandi rates, selling, or market trends.
  * false otherwise.
- "crop_guess": string
  * Best guess of the crop from the question ("Wheat", "Cotton", "Rice", "Mango", or "Unknown" if not mentioned).

At least one of needs_diagnosis, needs_weather, or needs_market must be true. If unsure and no photo is attached, set needs_diagnosis: true.`;

export async function runRouterAgent(params: {
  apiKey: string;
  transcribedQuestion: string;
  hasPhoto: boolean;
  retryOptions?: RetryOptions;
}): Promise<RouterAgentOutput> {
  const ai = createGeminiClient(params.apiKey);

  const { response, modelUsed, fallbackUsed } = await generateContentWithMeta(
    ai,
    {
      model: 'gemini-3.1-flash-lite',
      contents: `Farmer question: "${params.transcribedQuestion}"\nPhoto attached: ${params.hasPhoto ? 'yes' : 'no'}`,
      config: {
        systemInstruction: ROUTER_SYSTEM_INSTRUCTION,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            needs_diagnosis: { type: Type.BOOLEAN },
            needs_weather: { type: Type.BOOLEAN },
            needs_market: { type: Type.BOOLEAN },
            crop_guess: {
              type: Type.STRING,
              description: 'Best guess of crop: Wheat, Cotton, Rice, Mango, or Unknown.',
            },
          },
          required: ['needs_diagnosis', 'needs_weather', 'needs_market', 'crop_guess'],
        },
      },
    },
    params.retryOptions
  );

  const raw = (response.text ?? '').trim();
  try {
    const parsed = JSON.parse(raw) as Partial<RouterDecision>;
    let needs_diagnosis = Boolean(parsed.needs_diagnosis) || params.hasPhoto;
    const needs_weather = Boolean(parsed.needs_weather);
    const needs_market = Boolean(parsed.needs_market);

    if (!needs_diagnosis && !needs_weather && !needs_market) {
      needs_diagnosis = true;
    }

    const crop_guess =
      typeof parsed.crop_guess === 'string' && parsed.crop_guess.trim()
        ? parsed.crop_guess.trim().slice(0, 60)
        : 'Unknown';

    return {
      decision: {
        needs_diagnosis,
        needs_weather,
        needs_market,
        crop_guess,
      },
      modelUsed,
      fallbackUsed,
    };
  } catch {
    return {
      decision: {
        needs_diagnosis: true,
        needs_weather: true,
        needs_market: false,
        crop_guess: 'Unknown',
      },
      modelUsed,
      fallbackUsed,
    };
  }
}
