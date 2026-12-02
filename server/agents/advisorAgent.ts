import { ThinkingLevel, Type } from '@google/genai';
import { createGeminiClient, generateContentWithRetry, type RetryOptions } from './geminiClient.js';
import type { CropDoctorResult } from './cropDoctor.js';
import type { FieldConditionsResult } from './fieldConditions.js';
import type { MarketAgentResult } from './marketAgent.js';

export interface AdvisorDraft {
  whatIsWrongUrdu: string;
  whatToDoUrdu: string;
  whenToDoUrdu: string;
  finalReplyUrdu: string;
  whatIsWrongEnglish: string;
  whatToDoEnglish: string;
  whenToDoEnglish: string;
  finalReplyEnglish: string;
}

const ADVISOR_SYSTEM_INSTRUCTION = `You are the "advisor" agent for Kisan Saathi.
Your job is to merge the outputs from the specialist agents (cropDoctor, fieldConditions, marketAgent) into clear, reassuring advice for a Pakistani farmer in BOTH simple Urdu (آسان اردو) AND simple English.

STYLE RULES:
- Use simple everyday Urdu and plain, easy English.
- Write in SHORT sentences (1 to 2 short sentences per section).
- Cover three clear parts in both languages:
  1. "whatIsWrongUrdu" / "whatIsWrongEnglish": What is wrong or the current situation (مسئلہ کیا ہے یا صورتحال کیا ہے).
  2. "whatToDoUrdu" / "whatToDoEnglish": What to do — practical next step (اب کیا کرنا ہے).
  3. "whenToDoUrdu" / "whenToDoEnglish": When to do it — timing based on weather or season (کب کرنا ہے).
- "finalReplyUrdu" / "finalReplyEnglish": Combine those three parts smoothly into a brief, helpful message in each language.

SAFETY & ACCURACY RULES:
- NEVER include pesticide dosages (no ml, gram, kg, liter, or spray concentration). Only mention the general type of treatment (e.g., fungicide spray / فنگس کش سپرے, insect control / کیڑوں کی روک تھام, balanced fertilizer / کھاد کا توازن) and remind the farmer to confirm exact medicine and dose with a local agriculture officer (مقامی محکمہ زراعت کے آفیسر).
- If cropDoctor says "supported": false OR the crop is unsupported/unknown: clearly explain in simple Urdu (and English) that Kisan Saathi currently supports Wheat (گندم), Cotton (کپاس), Rice (دھان), and Mango (آم) only; suggest retaking the photo in bright daylight close to the affected leaf (دن کی روشنی میں متاثرہ پتے کے قریب سے واضح تصویر دوبارہ لیں); and recommend consulting a local agriculture officer (مقامی محکمہ زراعت کے آفیسر سے مشورہ ضرور کریں).
- If cropDoctor says "needs_expert": true OR cropDoctor confidence < 0.6, do NOT guess or sound overconfident—clearly advise the farmer to consult a local agriculture officer (مقامی محکمہ زراعت کے آفیسر) and say a clear photo or field visit is needed.
- If fieldConditions is marked UNAVAILABLE (weatherUnavailable=true): explicitly tell the farmer in both Urdu and English that weather data is unavailable right now (اس وقت موسم کی معلومات دستیاب نہیں ہیں) and DO NOT give spray timing or irrigation timing advice (do not tell them when to spray or irrigate).
- If fieldConditions is available and shows rain or strong wind, explicitly tell the farmer NOT to spray during rain/wind and advise waiting for calm, dry weather.
- Never invent market prices or weather facts not present in the provided data. Use "Rs" (e.g. "Rs 4,020 / 40 kg") for market prices.`;

export async function runAdvisorAgent(params: {
  apiKey: string;
  question: string;
  cropDoctor: CropDoctorResult | null;
  fieldConditions: FieldConditionsResult | null;
  weatherUnavailable?: boolean;
  market: MarketAgentResult | null;
  retryOptions?: RetryOptions;
}): Promise<AdvisorDraft> {
  const ai = createGeminiClient(params.apiKey);

  const contextBlocks: string[] = [`Farmer Question: ${params.question}`];
  if (params.cropDoctor) {
    contextBlocks.push(`cropDoctor Output:\n${JSON.stringify(params.cropDoctor, null, 2)}`);
  }
  if (params.weatherUnavailable || (params.fieldConditions && !params.fieldConditions.available)) {
    contextBlocks.push(
      'fieldConditions Output: WEATHER UNAVAILABLE (available=false). State clearly that live weather is unavailable right now and DO NOT give spray timing or irrigation timing advice.'
    );
  } else if (params.fieldConditions) {
    contextBlocks.push(
      `fieldConditions Output:\n${JSON.stringify(params.fieldConditions, null, 2)}`
    );
  }
  if (params.market) {
    contextBlocks.push(`marketAgent Output:\n${JSON.stringify(params.market, null, 2)}`);
  }

  const response = await generateContentWithRetry(
    ai,
    {
      model: 'gemini-4-hydrogen',
      contents: contextBlocks.join('\n\n'),
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        systemInstruction: ADVISOR_SYSTEM_INSTRUCTION,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            whatIsWrongUrdu: {
              type: Type.STRING,
              description: 'Short simple Urdu sentences explaining what is wrong or the main finding.',
            },
            whatToDoUrdu: {
              type: Type.STRING,
              description: 'Short simple Urdu sentences explaining what to do (no pesticide dosages).',
            },
            whenToDoUrdu: {
              type: Type.STRING,
              description: 'Short simple Urdu sentences explaining when to act.',
            },
            finalReplyUrdu: {
              type: Type.STRING,
              description: 'Merged short-sentence reply in simple Urdu.',
            },
            whatIsWrongEnglish: {
              type: Type.STRING,
              description: 'Short simple English sentences explaining what is wrong or the main finding.',
            },
            whatToDoEnglish: {
              type: Type.STRING,
              description: 'Short simple English sentences explaining what to do (no pesticide dosages).',
            },
            whenToDoEnglish: {
              type: Type.STRING,
              description: 'Short simple English sentences explaining when to act.',
            },
            finalReplyEnglish: {
              type: Type.STRING,
              description: 'Merged short-sentence reply in simple English.',
            },
          },
          required: [
            'whatIsWrongUrdu',
            'whatToDoUrdu',
            'whenToDoUrdu',
            'finalReplyUrdu',
            'whatIsWrongEnglish',
            'whatToDoEnglish',
            'whenToDoEnglish',
            'finalReplyEnglish',
          ],
        },
      },
    },
    {
      ...params.retryOptions,
      fallbackModel: 'gemini-3.1-flash-lite',
    }
  );

  const raw = (response.text ?? '').trim();
  let parsed: Partial<AdvisorDraft> = {};
  try {
    parsed = JSON.parse(raw) as Partial<AdvisorDraft>;
  } catch {
    parsed = {};
  }

  const whatIsWrongUrdu =
    typeof parsed.whatIsWrongUrdu === 'string' && parsed.whatIsWrongUrdu.trim()
      ? parsed.whatIsWrongUrdu.trim().slice(0, 1200)
      : 'آپ کی فصل اور سوال کا جائزہ لیا گیا ہے۔';
  const whatToDoUrdu =
    typeof parsed.whatToDoUrdu === 'string' && parsed.whatToDoUrdu.trim()
      ? parsed.whatToDoUrdu.trim().slice(0, 1200)
      : 'مقامی محکمہ زراعت کے آفیسر سے مشورہ کر کے مناسب قدم اٹھائیں۔';
  const whenToDoUrdu =
    typeof parsed.whenToDoUrdu === 'string' && parsed.whenToDoUrdu.trim()
      ? parsed.whenToDoUrdu.trim().slice(0, 800)
      : 'صبح یا شام کے پرسکون وقت میں کام کریں۔';
  const finalReplyUrdu =
    typeof parsed.finalReplyUrdu === 'string' && parsed.finalReplyUrdu.trim()
      ? parsed.finalReplyUrdu.trim().slice(0, 3500)
      : `${whatIsWrongUrdu} ${whatToDoUrdu} ${whenToDoUrdu}`;

  const whatIsWrongEnglish =
    typeof parsed.whatIsWrongEnglish === 'string' && parsed.whatIsWrongEnglish.trim()
      ? parsed.whatIsWrongEnglish.trim().slice(0, 1200)
      : params.cropDoctor?.problem ||
        params.fieldConditions?.advisory ||
        params.market?.summary ||
        'Your crop inquiry has been reviewed.';
  const whatToDoEnglish =
    typeof parsed.whatToDoEnglish === 'string' && parsed.whatToDoEnglish.trim()
      ? parsed.whatToDoEnglish.trim().slice(0, 1200)
      : params.cropDoctor?.recommended_actions?.[0] ||
        'Confirm exact treatment steps with your local agriculture officer.';
  const whenToDoEnglish =
    typeof parsed.whenToDoEnglish === 'string' && parsed.whenToDoEnglish.trim()
      ? parsed.whenToDoEnglish.trim().slice(0, 800)
      : params.fieldConditions?.advisory || 'Carry out field work during calm morning or evening hours.';
  const finalReplyEnglish =
    typeof parsed.finalReplyEnglish === 'string' && parsed.finalReplyEnglish.trim()
      ? parsed.finalReplyEnglish.trim().slice(0, 3500)
      : `${whatIsWrongEnglish} ${whatToDoEnglish} ${whenToDoEnglish}`;

  return {
    whatIsWrongUrdu,
    whatToDoUrdu,
    whenToDoUrdu,
    finalReplyUrdu,
    whatIsWrongEnglish,
    whatToDoEnglish,
    whenToDoEnglish,
    finalReplyEnglish,
  };
}
