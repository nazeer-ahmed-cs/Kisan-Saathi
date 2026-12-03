import { ThinkingLevel, Type } from '@google/genai';
import {
  MODEL_CHAINS,
  createGeminiClient,
  generateContentWithRetry,
  type RetryOptions,
} from './geminiClient.js';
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
  const ai = createGeminiClient(params.apiKey, 16000);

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
      model: MODEL_CHAINS.smart[0],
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
      modelChain: MODEL_CHAINS.smart.slice(1),
      maxAttemptsPerModel: 1,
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

const CROP_URDU: Record<string, string> = {
  Wheat: 'گندم',
  Cotton: 'کپاس',
  Rice: 'دھان',
  Mango: 'آم',
};

function localIssueSentenceUrdu(cropDoctor: CropDoctorResult | null): string {
  if (!cropDoctor) {
    return 'اس وقت تفصیلی تشخیص دستیاب نہیں ہے، اس لیے محتاط مشورہ دیا جا رہا ہے۔';
  }
  const cropName = CROP_URDU[cropDoctor.crop] || cropDoctor.crop;
  if (!cropDoctor.supported) {
    return 'کسان ساتھی فی الحال صرف گندم، کپاس، دھان اور آم کی تشخیص کرتا ہے، اور اس درخواست میں کوئی واضح فصل نہیں پہچانی جا سکی۔';
  }
  if (cropDoctor.type === 'pest') {
    return `${cropName} میں کیڑوں یا حشرات کے نقصان کا امکان ہے۔`;
  }
  if (cropDoctor.type === 'nutrient') {
    return `${cropName} میں پتوں کی زردی یا غذائی کمی کا امکان ہے۔`;
  }
  if (cropDoctor.type === 'disease') {
    return `${cropName} میں پتوں کے دھبے یا پھپھوندی جیسی بیماری کا امکان ہے۔`;
  }
  return `${cropName} کی فصل میں مسئلہ واضح نہیں ہے، مزید جانچ درکار ہے۔`;
}

/**
 * Bilingual deterministic advisor used when the AI advisor is slow or unavailable.
 * Keeps the Urdu and English fields meaningful instead of copying English text into Urdu.
 */
export function buildLocalAdvisorDraft(params: {
  cropDoctor: CropDoctorResult | null;
  fieldConditions: FieldConditionsResult | null;
  weatherUnavailable?: boolean;
  market: MarketAgentResult | null;
}): AdvisorDraft {
  const crop = params.cropDoctor?.crop;
  const cropNameUr = crop ? CROP_URDU[crop] || crop : 'فصل';
  const issueUr = localIssueSentenceUrdu(params.cropDoctor);

  const weatherAvailable =
    !params.weatherUnavailable && Boolean(params.fieldConditions?.available);

  const whatIsWrongUrdu = issueUr;
  const whatToDoUrdu = params.cropDoctor?.supported
    ? 'متاثرہ پتے ہٹائیں، کھیت کا معائنہ کریں اور مقامی محکمہ زراعت کے آفیسر سے مشورہ کریں۔ کوئی بھی دوا استعمال کرنے سے پہلے درست مقدار آفیسر سے تصدیق کریں۔'
    : 'اگر آپ کی فصل گندم، کپاس، دھان یا آم ہے تو دن کی روشنی میں متاثرہ پتے کے قریب سے واضح تصویر دوبارہ لیں، اور مقامی محکمہ زراعت کے آفیسر سے مشورہ کریں۔';

  const whenToDoUrdu = weatherAvailable && params.fieldConditions
    ? params.fieldConditions.advisoryUrdu
    : 'اس وقت موسم کی معلومات دستیاب نہیں ہیں، اس لیے سپرے یا آبپاشی کے وقت کا مشورہ نہیں دیا جا سکتا۔';

  const marketLineUrdu = params.market
    ? `منڈی کی تازہ قیمت: ${params.market.items
        .slice(0, 2)
        .map((item) => `${item.crop} Rs ${item.latestPricePkr.toLocaleString('en-US')} / ${item.unit}`)
        .join('، ')}۔`
    : '';
  const marketLineEnglish = params.market
    ? ` Latest mandi price: ${params.market.items
        .slice(0, 2)
        .map((item) => `${item.crop} Rs ${item.latestPricePkr.toLocaleString('en-US')} / ${item.unit}`)
        .join(', ')}.`
    : '';

  const whatIsWrongEnglish =
    params.cropDoctor?.problem ||
    'A detailed diagnosis is not available right now, so this is cautious guidance.';
  const whatToDoEnglish = params.cropDoctor?.supported
    ? 'Remove badly affected leaves, inspect the field, and consult your local agriculture officer. Confirm the exact product and safe dose with the officer before any chemical treatment.'
    : 'If your crop is Wheat, Cotton, Rice, or Mango, retake a clear photo in daylight close to the affected leaf and consult your local agriculture officer.';
  const whenToDoEnglish = weatherAvailable && params.fieldConditions
    ? params.fieldConditions.advisory
    : 'Weather data is unavailable right now, so spray or irrigation timing advice cannot be provided.';

  return {
    whatIsWrongUrdu,
    whatToDoUrdu,
    whenToDoUrdu,
    finalReplyUrdu: `${whatIsWrongUrdu} ${whatToDoUrdu} ${whenToDoUrdu}${marketLineUrdu ? ' ' + marketLineUrdu : ''}`,
    whatIsWrongEnglish,
    whatToDoEnglish,
    whenToDoEnglish,
    finalReplyEnglish: `${whatIsWrongEnglish} ${whatToDoEnglish} ${whenToDoEnglish}${marketLineEnglish}`,
  };
}
