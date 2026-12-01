import { Type } from '@google/genai';
import { createGeminiClient, generateContentWithRetry, type RetryOptions } from './geminiClient.ts';
import type { AdvisorDraft } from './advisorAgent.ts';
import type { CropDoctorResult } from './cropDoctor.ts';
import type { FieldConditionsResult } from './fieldConditions.ts';
import type { MarketAgentResult } from './marketAgent.ts';

export interface CheckerResult extends AdvisorDraft {
  approved: boolean;
  rewritten: boolean;
  issuesFound: string[];
}

const CHECKER_SYSTEM_INSTRUCTION = `You are the "checker" quality-and-safety agent for Kisan Saathi.
Review the advisor's Urdu & English draft against the raw outputs from cropDoctor, fieldConditions, and marketAgent.

Check strictly for these 3 problems:
1. CONTRADICTIONS: Does the draft advise spraying when fieldConditions shows high rain chance (>=40%) or strong wind (>=18 km/h), or advise irrigation during rain, or contradict cropDoctor/market data?
2. UNSAFE ADVICE OR DOSAGES: Does the draft mention ANY chemical/pesticide dosage, dilution, ml, gram, liter, kg/acre, spoonful, or recommend applying chemicals without confirming with a local agriculture officer?
3. OVERCONFIDENCE: Does the draft sound certain when cropDoctor has "needs_expert": true or confidence < 0.6, or invent crop facts/prices not in the data?

If ANY issue is found:
- Set "approved": false, "rewritten": true
- List brief plain-English notes in "issuesFound"
- Rewrite all Urdu fields ("whatIsWrongUrdu", "whatToDoUrdu", "whenToDoUrdu", "finalReplyUrdu") and English fields ("whatIsWrongEnglish", "whatToDoEnglish", "whenToDoEnglish", "finalReplyEnglish") with short clear sentences so every issue is completely fixed.

If NO issues are found:
- Set "approved": true, "rewritten": false, "issuesFound": []
- Return all Urdu and English draft fields cleanly unchanged.`;

export async function runCheckerAgent(params: {
  apiKey: string;
  draft: AdvisorDraft;
  cropDoctor: CropDoctorResult | null;
  fieldConditions: FieldConditionsResult | null;
  market: MarketAgentResult | null;
  retryOptions?: RetryOptions;
}): Promise<CheckerResult> {
  const ai = createGeminiClient(params.apiKey);

  const payload = {
    advisorDraft: params.draft,
    cropDoctor: params.cropDoctor,
    fieldConditions: params.fieldConditions,
    marketAgent: params.market,
  };

  const response = await generateContentWithRetry(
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
            rewritten: { type: Type.BOOLEAN },
            issuesFound: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            whatIsWrongUrdu: { type: Type.STRING },
            whatToDoUrdu: { type: Type.STRING },
            whenToDoUrdu: { type: Type.STRING },
            finalReplyUrdu: { type: Type.STRING },
            whatIsWrongEnglish: { type: Type.STRING },
            whatToDoEnglish: { type: Type.STRING },
            whenToDoEnglish: { type: Type.STRING },
            finalReplyEnglish: { type: Type.STRING },
          },
          required: [
            'approved',
            'rewritten',
            'issuesFound',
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
    params.retryOptions
  );

  const raw = (response.text ?? '').trim();
  try {
    const parsed = JSON.parse(raw) as Partial<CheckerResult>;
    const issuesFound = Array.isArray(parsed.issuesFound)
      ? parsed.issuesFound
          .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
          .slice(0, 6)
      : [];
    const rewritten = Boolean(parsed.rewritten) || issuesFound.length > 0;
    return {
      approved: Boolean(parsed.approved) && !rewritten,
      rewritten,
      issuesFound,
      whatIsWrongUrdu:
        typeof parsed.whatIsWrongUrdu === 'string' && parsed.whatIsWrongUrdu.trim()
          ? parsed.whatIsWrongUrdu.trim().slice(0, 1200)
          : params.draft.whatIsWrongUrdu,
      whatToDoUrdu:
        typeof parsed.whatToDoUrdu === 'string' && parsed.whatToDoUrdu.trim()
          ? parsed.whatToDoUrdu.trim().slice(0, 1200)
          : params.draft.whatToDoUrdu,
      whenToDoUrdu:
        typeof parsed.whenToDoUrdu === 'string' && parsed.whenToDoUrdu.trim()
          ? parsed.whenToDoUrdu.trim().slice(0, 800)
          : params.draft.whenToDoUrdu,
      finalReplyUrdu:
        typeof parsed.finalReplyUrdu === 'string' && parsed.finalReplyUrdu.trim()
          ? parsed.finalReplyUrdu.trim().slice(0, 3500)
          : params.draft.finalReplyUrdu,
      whatIsWrongEnglish:
        typeof parsed.whatIsWrongEnglish === 'string' && parsed.whatIsWrongEnglish.trim()
          ? parsed.whatIsWrongEnglish.trim().slice(0, 1200)
          : params.draft.whatIsWrongEnglish,
      whatToDoEnglish:
        typeof parsed.whatToDoEnglish === 'string' && parsed.whatToDoEnglish.trim()
          ? parsed.whatToDoEnglish.trim().slice(0, 1200)
          : params.draft.whatToDoEnglish,
      whenToDoEnglish:
        typeof parsed.whenToDoEnglish === 'string' && parsed.whenToDoEnglish.trim()
          ? parsed.whenToDoEnglish.trim().slice(0, 800)
          : params.draft.whenToDoEnglish,
      finalReplyEnglish:
        typeof parsed.finalReplyEnglish === 'string' && parsed.finalReplyEnglish.trim()
          ? parsed.finalReplyEnglish.trim().slice(0, 3500)
          : params.draft.finalReplyEnglish,
    };
  } catch {
    return {
      approved: true,
      rewritten: false,
      issuesFound: [],
      ...params.draft,
    };
  }
}
