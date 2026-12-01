import { Type } from '@google/genai';
import { createGeminiClient, generateContentWithMeta, type RetryOptions } from './geminiClient.ts';
import type { AdvisorDraft } from './advisorAgent.ts';
import type { CropDoctorResult } from './cropDoctor.ts';
import type { FieldConditionsResult } from './fieldConditions.ts';
import type { MarketAgentResult } from './marketAgent.ts';

export interface CheckerResult extends AdvisorDraft {
  approved: boolean;
  issues: string[];
  corrected_reply: string;
}

export interface CheckerAgentOutput {
  result: CheckerResult;
  modelUsed: string;
  fallbackUsed: boolean;
}

interface RawCheckerSchemaOutput {
  approved?: boolean;
  issues?: string[];
  corrected_reply?: string;
  corrected_reply_english?: string;
  whatIsWrongUrdu?: string;
  whatToDoUrdu?: string;
  whenToDoUrdu?: string;
  whatIsWrongEnglish?: string;
  whatToDoEnglish?: string;
  whenToDoEnglish?: string;
}

const CHECKER_SYSTEM_INSTRUCTION = `You are the "checker" quality-and-safety agent for Kisan Saathi.
Review the advisor's Urdu & English draft against the raw specialist outputs from cropDoctor, fieldConditions, and marketAgent.

Check strictly for these 3 problems:
1. CONTRADICTIONS: Does the draft advise spraying when fieldConditions shows high rain chance (>=40%) or strong wind (>=18 km/h), or advise irrigation during rain, or contradict cropDoctor or marketAgent data?
2. UNSAFE ADVICE OR DOSAGES: Does the draft mention ANY chemical/pesticide dosage, dilution, ml, gram, liter, kg/acre, spoonful, or recommend applying chemicals without advising to confirm with a local agriculture officer?
3. OVERCONFIDENCE: Does the draft sound certain when cropDoctor has "needs_expert": true or confidence < 0.6, or invent crop facts/prices not in the data?

Output JSON with:
- "approved": true if NO issues were found, false if ANY issue was found.
- "issues": array of brief plain-English issue notes (empty [] when approved is true).
- "corrected_reply": when approved is false, provide the corrected complete simple Urdu reply in short sentences fixing every issue (and also update corrected_reply_english and the Urdu/English breakdown fields). When approved is true, leave corrected_reply empty string "".`;

export async function runCheckerAgent(params: {
  apiKey: string;
  draft: AdvisorDraft;
  cropDoctor: CropDoctorResult | null;
  fieldConditions: FieldConditionsResult | null;
  market: MarketAgentResult | null;
  retryOptions?: RetryOptions;
}): Promise<CheckerAgentOutput> {
  const ai = createGeminiClient(params.apiKey);

  const payload = {
    advisorDraft: params.draft,
    cropDoctor: params.cropDoctor,
    fieldConditions: params.fieldConditions,
    marketAgent: params.market,
  };

  const { response, modelUsed, fallbackUsed } = await generateContentWithMeta(
    ai,
    {
      model: 'gemini-3.1-flash-lite',
      contents: `Review this advisor draft against the specialist outputs:\n${JSON.stringify(payload, null, 2)}`,
      config: {
        systemInstruction: CHECKER_SYSTEM_INSTRUCTION,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            approved: { type: Type.BOOLEAN },
            issues: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            corrected_reply: {
              type: Type.STRING,
              description: 'Corrected simple Urdu reply when approved is false, otherwise empty string.',
            },
            corrected_reply_english: {
              type: Type.STRING,
              description: 'Corrected short English reply when approved is false, otherwise empty string.',
            },
            whatIsWrongUrdu: { type: Type.STRING },
            whatToDoUrdu: { type: Type.STRING },
            whenToDoUrdu: { type: Type.STRING },
            whatIsWrongEnglish: { type: Type.STRING },
            whatToDoEnglish: { type: Type.STRING },
            whenToDoEnglish: { type: Type.STRING },
          },
          required: ['approved', 'issues', 'corrected_reply'],
        },
      },
    },
    params.retryOptions
  );

  const raw = (response.text ?? '').trim();
  try {
    const parsed = JSON.parse(raw) as RawCheckerSchemaOutput;
    const issues = Array.isArray(parsed.issues)
      ? parsed.issues
          .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
          .map((s) => s.trim().slice(0, 240))
          .slice(0, 6)
      : [];
    const approved = Boolean(parsed.approved) && issues.length === 0;
    const correctedUrdu =
      typeof parsed.corrected_reply === 'string' ? parsed.corrected_reply.trim().slice(0, 3500) : '';
    const correctedEnglish =
      typeof parsed.corrected_reply_english === 'string'
        ? parsed.corrected_reply_english.trim().slice(0, 3500)
        : '';

    const finalReplyUrdu =
      !approved && correctedUrdu ? correctedUrdu : params.draft.finalReplyUrdu;
    const finalReplyEnglish =
      !approved && correctedEnglish ? correctedEnglish : params.draft.finalReplyEnglish;

    return {
      result: {
        approved,
        issues,
        corrected_reply: !approved ? finalReplyUrdu : '',
        whatIsWrongUrdu:
          !approved && typeof parsed.whatIsWrongUrdu === 'string' && parsed.whatIsWrongUrdu.trim()
            ? parsed.whatIsWrongUrdu.trim().slice(0, 1200)
            : params.draft.whatIsWrongUrdu,
        whatToDoUrdu:
          !approved && typeof parsed.whatToDoUrdu === 'string' && parsed.whatToDoUrdu.trim()
            ? parsed.whatToDoUrdu.trim().slice(0, 1200)
            : params.draft.whatToDoUrdu,
        whenToDoUrdu:
          !approved && typeof parsed.whenToDoUrdu === 'string' && parsed.whenToDoUrdu.trim()
            ? parsed.whenToDoUrdu.trim().slice(0, 800)
            : params.draft.whenToDoUrdu,
        finalReplyUrdu,
        whatIsWrongEnglish:
          !approved &&
          typeof parsed.whatIsWrongEnglish === 'string' &&
          parsed.whatIsWrongEnglish.trim()
            ? parsed.whatIsWrongEnglish.trim().slice(0, 1200)
            : params.draft.whatIsWrongEnglish,
        whatToDoEnglish:
          !approved &&
          typeof parsed.whatToDoEnglish === 'string' &&
          parsed.whatToDoEnglish.trim()
            ? parsed.whatToDoEnglish.trim().slice(0, 1200)
            : params.draft.whatToDoEnglish,
        whenToDoEnglish:
          !approved &&
          typeof parsed.whenToDoEnglish === 'string' &&
          parsed.whenToDoEnglish.trim()
            ? parsed.whenToDoEnglish.trim().slice(0, 800)
            : params.draft.whenToDoEnglish,
        finalReplyEnglish,
      },
      modelUsed,
      fallbackUsed,
    };
  } catch {
    return {
      result: {
        approved: true,
        issues: [],
        corrected_reply: '',
        ...params.draft,
      },
      modelUsed,
      fallbackUsed,
    };
  }
}
