import { ThinkingLevel, Type } from '@google/genai';
import { createGeminiClient, generateContentWithMeta, type RetryOptions } from './geminiClient.ts';
import type { CropDoctorResult } from './cropDoctor.ts';
import type { FieldConditionsResult } from './fieldConditions.ts';
import type { MarketAgentResult } from './marketAgent.ts';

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

export interface AdvisorAgentOutput {
  draft: AdvisorDraft;
  modelUsed: string;
  fallbackUsed: boolean;
}

const ADVISOR_SYSTEM_INSTRUCTION = `You are the "advisor" agent for Kisan Saathi.
Your job is to merge the outputs from the specialist agents (cropDoctor, fieldConditions, marketAgent) into clear, reassuring advice for a Pakistani farmer in SIMPLE URDU (آسان اردو) using SHORT sentences (and also short simple English equivalents).

STYLE RULES:
- Use simple everyday Urdu that any farmer can easily understand.
- Write in SHORT sentences (1 to 2 short sentences per section).
- Cover three clear parts:
  1. "whatIsWrongUrdu" / "whatIsWrongEnglish": What is wrong or the current situation (مسئلہ کیا ہے).
  2. "whatToDoUrdu" / "whatToDoEnglish": What to do — practical next step (اب کیا کرنا ہے).
  3. "whenToDoUrdu" / "whenToDoEnglish": When to do it — timing based on weather or season (کب کرنا ہے).
- "finalReplyUrdu" / "finalReplyEnglish": Merge those three parts smoothly into one brief, helpful message.

SAFETY & ACCURACY RULES (STRICT):
- NEVER include pesticide dosages (no ml, gram, kg, liter, spoonful, or spray concentration). Only mention the general type of treatment (e.g., فنگس کش سپرے / fungicide spray, کیڑوں کی روک تھام / insect control) and advise confirming exact medicine and dose with a local agriculture officer (مقامی محکمہ زراعت کے آفیسر).
- If cropDoctor has confidence < 0.6 OR "needs_expert": true, you MUST clearly tell the farmer to consult a local agriculture officer (مقامی محکمہ زراعت کے آفیسر سے مشورہ کریں) before taking chemical action, and do not sound certain.
- If fieldConditions shows rain or strong wind, explicitly tell the farmer NOT to spray during rain/wind and advise waiting for calm, dry weather.
- Never invent market prices or weather facts not present in the provided data. Format prices as "Rs" (e.g. "Rs 4,020 / 40 kg").`;

export async function runAdvisorAgent(params: {
  apiKey: string;
  question: string;
  cropDoctor: CropDoctorResult | null;
  fieldConditions: FieldConditionsResult | null;
  market: MarketAgentResult | null;
  retryOptions?: RetryOptions;
}): Promise<AdvisorAgentOutput> {
  const ai = createGeminiClient(params.apiKey);

  const contextBlocks: string[] = [`Farmer Question: ${params.question}`];
  if (params.cropDoctor) {
    contextBlocks.push(`cropDoctor Output:\n${JSON.stringify(params.cropDoctor, null, 2)}`);
  }
  if (params.fieldConditions) {
    contextBlocks.push(
      `fieldConditions Output:\n${JSON.stringify(params.fieldConditions, null, 2)}`
    );
  }
  if (params.market) {
    contextBlocks.push(`marketAgent Output:\n${JSON.stringify(params.market, null, 2)}`);
  }

  const { response, modelUsed, fallbackUsed } = await generateContentWithMeta(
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

  const needsExpertConsult =
    Boolean(params.cropDoctor?.needs_expert) ||
    (params.cropDoctor ? params.cropDoctor.confidence < 0.6 : false);

  const whatIsWrongUrdu =
    typeof parsed.whatIsWrongUrdu === 'string' && parsed.whatIsWrongUrdu.trim()
      ? parsed.whatIsWrongUrdu.trim().slice(0, 1200)
      : 'آپ کی فصل اور سوال کا جائزہ لیا گیا ہے۔';
  let whatToDoUrdu =
    typeof parsed.whatToDoUrdu === 'string' && parsed.whatToDoUrdu.trim()
      ? parsed.whatToDoUrdu.trim().slice(0, 1200)
      : 'مقامی محکمہ زراعت کے آفیسر سے مشورہ کر کے مناسب قدم اٹھائیں۔';
  const whenToDoUrdu =
    typeof parsed.whenToDoUrdu === 'string' && parsed.whenToDoUrdu.trim()
      ? parsed.whenToDoUrdu.trim().slice(0, 800)
      : 'صبح یا شام کے پرسکون وقت میں کام کریں۔';
  let finalReplyUrdu =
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
  let whatToDoEnglish =
    typeof parsed.whatToDoEnglish === 'string' && parsed.whatToDoEnglish.trim()
      ? parsed.whatToDoEnglish.trim().slice(0, 1200)
      : params.cropDoctor?.recommended_actions?.[0] ||
        'Confirm exact treatment steps with your local agriculture officer.';
  const whenToDoEnglish =
    typeof parsed.whenToDoEnglish === 'string' && parsed.whenToDoEnglish.trim()
      ? parsed.whenToDoEnglish.trim().slice(0, 800)
      : params.fieldConditions?.advisory || 'Carry out field work during calm morning or evening hours.';
  let finalReplyEnglish =
    typeof parsed.finalReplyEnglish === 'string' && parsed.finalReplyEnglish.trim()
      ? parsed.finalReplyEnglish.trim().slice(0, 3500)
      : `${whatIsWrongEnglish} ${whatToDoEnglish} ${whenToDoEnglish}`;

  // Programmatic safety net: guarantee agriculture officer consult guidance if confidence < 0.6 or needs_expert
  if (needsExpertConsult) {
    if (!finalReplyUrdu.includes('آفیسر') && !finalReplyUrdu.includes('محکمہ زراعت')) {
      const urNote = 'کسی بھی دوائی یا سپرے سے پہلے مقامی محکمہ زراعت کے آفیسر سے مشورہ ضرور کریں۔';
      whatToDoUrdu = `${whatToDoUrdu} ${urNote}`.slice(0, 1200);
      finalReplyUrdu = `${finalReplyUrdu} ${urNote}`.slice(0, 3500);
    }
    if (!finalReplyEnglish.toLowerCase().includes('agriculture officer')) {
      const enNote = 'Please consult your local agriculture officer to confirm before taking action.';
      whatToDoEnglish = `${whatToDoEnglish} ${enNote}`.slice(0, 1200);
      finalReplyEnglish = `${finalReplyEnglish} ${enNote}`.slice(0, 3500);
    }
  }

  return {
    draft: {
      whatIsWrongUrdu,
      whatToDoUrdu,
      whenToDoUrdu,
      finalReplyUrdu,
      whatIsWrongEnglish,
      whatToDoEnglish,
      whenToDoEnglish,
      finalReplyEnglish,
    },
    modelUsed,
    fallbackUsed,
  };
}
