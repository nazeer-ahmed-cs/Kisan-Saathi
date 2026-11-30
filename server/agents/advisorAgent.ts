import { ThinkingLevel, Type } from '@google/genai';
import { createGeminiClient, generateContentWithRetry } from './geminiClient.ts';
import type { CropDoctorResult } from './cropDoctor.ts';
import type { FieldConditionsResult } from './fieldConditions.ts';
import type { MarketAgentResult } from './marketAgent.ts';

export interface AdvisorDraft {
  whatIsWrongUrdu: string;
  whatToDoUrdu: string;
  whenToDoUrdu: string;
  finalReplyUrdu: string;
}

const ADVISOR_SYSTEM_INSTRUCTION = `You are the "advisor" agent for Kisan Saathi.
Your job is to merge the outputs from the specialist agents (cropDoctor, fieldConditions, marketAgent) into ONE clear, reassuring reply for a Pakistani farmer in SIMPLE URDU (آسان اردو).

STYLE RULES:
- Use simple everyday Urdu that any farmer can easily understand.
- Write in SHORT sentences (1 to 2 short sentences per section).
- Always cover three clear parts:
  1. "whatIsWrongUrdu": مسئلہ کیا ہے یا صورتحال کیا ہے (What is wrong / current situation).
  2. "whatToDoUrdu": اب کیا کرنا ہے (What to do — practical action).
  3. "whenToDoUrdu": کب کرنا ہے (When to do it — timing based on weather or season).
- "finalReplyUrdu": Combine those three parts smoothly into a brief, helpful Urdu message.

SAFETY & ACCURACY RULES:
- NEVER include pesticide dosages (no ml, gram, kg, liter, or spray concentration). Only mention the general type of treatment (مثلاً فنگس کش سپرے، کیڑوں کی روک تھام، یا کھاد کا توازن) and remind the farmer to confirm exact medicine and dose with a local agriculture officer (مقامی محکمہ زراعت کے آفیسر).
- If cropDoctor says "needs_expert": true, do NOT guess or sound overconfident—clearly say in simple Urdu that a clear photo or local agriculture officer's field visit is needed.
- If fieldConditions shows rain or strong wind, explicitly tell the farmer NOT to spray during rain/wind and advise waiting for calm, dry weather.
- Never invent market prices or weather facts not present in the provided data.`;

export async function runAdvisorAgent(params: {
  apiKey: string;
  question: string;
  cropDoctor: CropDoctorResult | null;
  fieldConditions: FieldConditionsResult | null;
  market: MarketAgentResult | null;
}): Promise<AdvisorDraft> {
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

  const response = await generateContentWithRetry(ai, {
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
        },
        required: ['whatIsWrongUrdu', 'whatToDoUrdu', 'whenToDoUrdu', 'finalReplyUrdu'],
      },
    },
  });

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

  return {
    whatIsWrongUrdu,
    whatToDoUrdu,
    whenToDoUrdu,
    finalReplyUrdu,
  };
}
