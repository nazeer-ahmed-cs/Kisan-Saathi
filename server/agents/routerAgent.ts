import { Type } from '@google/genai';
import {
  MODEL_CHAINS,
  createGeminiClient,
  generateContentWithRetry,
  type RetryOptions,
} from './geminiClient.js';

export interface RouterDecision {
  needs_diagnosis: boolean;
  needs_weather: boolean;
  needs_market: boolean;
  crop_guess: string;
  reason: string;
}

const ROUTER_SYSTEM_INSTRUCTION = `You are the "router" agent for Kisan Saathi.
Read the farmer's transcribed question and whether a crop photo is attached, and decide WHICH specialist agents are actually needed. Call ONLY what is strictly needed.

Return JSON with: needs_diagnosis, needs_weather, needs_market, crop_guess.

1. "needs_diagnosis":
   - true ONLY if a crop photo is attached, OR the farmer asks to diagnose/treat crop symptoms, diseases, pests, insects, leaf spots, wilting, yellowing, stunted growth, or crop damage.
   - false if the farmer is ONLY asking about market prices, OR ONLY asking about weather/rain/wind/whether they can spray or irrigate today without describing a crop disease/pest/symptom.

2. "needs_weather":
   - true if the farmer asks about weather, rain, wind, humidity, temperature, whether to spray today/this week, or irrigation timing; OR if needs_diagnosis is true and spraying/field timing may be affected by weather.
   - false if the farmer ONLY asks about crop market/mandi prices, or asks a pure symptom identification question with no weather/spray/irrigation need.

3. "needs_market":
   - true ONLY if the farmer asks about crop prices, mandi rates, selling, buying, or market trends (wheat, cotton, rice, mango).
   - false otherwise.

4. "crop_guess":
   - Best short guess from: Wheat, Cotton, Rice, Mango, or Unknown.

At least one of needs_diagnosis/needs_weather/needs_market must be true. If ambiguous and no photo, default needs_diagnosis: true.`;

export function routeQuestionLocally(
  question: string,
  hasPhoto: boolean
): RouterDecision {
  const lower = question.toLowerCase();
  const hasAny = (words: string[]) => words.some((word) => lower.includes(word));

  const diagnosis = hasAny([
    'diagnose', 'disease', 'pest', 'insect', 'worm', 'spot', 'yellow', 'wilt',
    'stunt', 'damage', 'rust', 'blight', 'fungus', 'rot', 'mildew', 'symptom',
    'beemari', 'beemar', 'keera', 'keere', 'peela', 'peele', 'dhabba', 'dhabbay',
    'bimari', 'kida', 'يلا', 'بیماری', 'کیڑ', 'دھبے', 'پتے',
  ]);
  const weather = hasAny([
    'weather', 'rain', 'wind', 'spray', 'irrigat', 'forecast', 'humidity',
    'temperature', 'mausam', 'barish', 'hawa', 'sinchai', 'pani', 'موسم', 'بارش', 'سپرے', 'آبپاشی',
  ]);
  const market = hasAny([
    'price', 'mandi', 'rate', 'market', 'sell', 'selling', 'trade', 'keemat',
    'bhao', 'bechna', 'قیمت', 'منڈی', 'بیچ',
  ]);

  let cropGuess = 'Unknown';
  if (hasAny(['wheat', 'gandum', 'گندم'])) cropGuess = 'Wheat';
  else if (hasAny(['cotton', 'kapas', 'کپاس'])) cropGuess = 'Cotton';
  else if (hasAny(['rice', 'paddy', 'chawal', 'دھان', 'چاول'])) cropGuess = 'Rice';
  else if (hasAny(['mango', 'aam', 'آم'])) cropGuess = 'Mango';

  const needsDiagnosis = hasPhoto || diagnosis || (!weather && !market);
  const needsWeather = weather || (needsDiagnosis && !market);
  const needsMarket = market;

  return {
    needs_diagnosis: needsDiagnosis,
    needs_weather: needsWeather,
    needs_market: needsMarket,
    crop_guess: cropGuess,
    reason: 'Local keyword router used because the AI router was unavailable.',
  };
}

export async function runRouterAgent(params: {
  apiKey: string;
  transcribedQuestion: string;
  hasPhoto: boolean;
  retryOptions?: RetryOptions;
}): Promise<RouterDecision> {
  const ai = createGeminiClient(params.apiKey, 10000);

  let response: Awaited<ReturnType<typeof generateContentWithRetry>>;
  try {
    response = await generateContentWithRetry(
      ai,
      {
        model: MODEL_CHAINS.fast[0],
        contents: `Farmer question: "${params.transcribedQuestion}"\nCrop photo attached: ${params.hasPhoto ? 'yes' : 'no'}`,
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
                description: 'Short crop guess: Wheat, Cotton, Rice, Mango, or Unknown.',
              },
              reason: {
                type: Type.STRING,
                description: 'Short 1-sentence reason explaining which agents were chosen.',
              },
            },
            required: ['needs_diagnosis', 'needs_weather', 'needs_market', 'crop_guess', 'reason'],
          },
        },
      },
      {
        ...params.retryOptions,
        modelChain: MODEL_CHAINS.fast.slice(1),
        maxAttemptsPerModel: 1,
      }
    );
  } catch {
    return routeQuestionLocally(params.transcribedQuestion, params.hasPhoto);
  }

  const raw = (response.text ?? '').trim();
  try {
    const parsed = JSON.parse(raw) as Partial<RouterDecision>;
    let needs_diagnosis = Boolean(parsed.needs_diagnosis) || params.hasPhoto;
    const needs_weather = Boolean(parsed.needs_weather);
    const needs_market = Boolean(parsed.needs_market);

    if (!needs_diagnosis && !needs_weather && !needs_market) {
      needs_diagnosis = true;
    }

    const cropGuess =
      typeof parsed.crop_guess === 'string' && parsed.crop_guess.trim()
        ? parsed.crop_guess.trim().slice(0, 40)
        : 'Unknown';

    return {
      needs_diagnosis,
      needs_weather,
      needs_market,
      crop_guess: cropGuess,
      reason:
        typeof parsed.reason === 'string' && parsed.reason.trim()
          ? parsed.reason.trim().slice(0, 240)
          : 'Selected relevant agents for the farmer query.',
    };
  } catch {
    return routeQuestionLocally(params.transcribedQuestion, params.hasPhoto);
  }
}
