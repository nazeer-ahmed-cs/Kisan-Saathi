import { Type } from '@google/genai';
import {
  MODEL_CHAINS,
  createGeminiClient,
  generateContentWithRetry,
  type RetryOptions,
} from './geminiClient.js';
import type { AdvisorDraft } from './advisorAgent.js';
import type { CropDoctorResult } from './cropDoctor.js';
import type { FieldConditionsResult } from './fieldConditions.js';
import type { MarketAgentResult } from './marketAgent.js';

export interface CheckerResult {
  approved: boolean;
  issues: string[];
  corrected_reply: string;
  rewritten: boolean;
  issuesFound: string[];
  whatIsWrongUrdu: string;
  whatToDoUrdu: string;
  whenToDoUrdu: string;
  finalReplyUrdu: string;
  whatIsWrongEnglish: string;
  whatToDoEnglish: string;
  whenToDoEnglish: string;
  finalReplyEnglish: string;
}

const CHECKER_SYSTEM_INSTRUCTION = `You are the "checker" quality-and-safety agent for Kisan Saathi.
Review the advisor's draft against cropDoctor, fieldConditions, and marketAgent outputs.

Return JSON: { "approved": boolean, "issues": string[], "corrected_reply": string }

Check strictly for:
1. CONTRADICTIONS: Spraying advised when rain chance >=40% or wind >=18 km/h, irrigation during rain, or contradicting specialist data.
2. UNSAFE ADVICE/DOSAGES: Any pesticide/chemical dosage, dilution, ml, gram, liter, kg/acre, spoonful, or chemical advice without telling farmer to confirm exact product/dose with local agriculture officer.
3. OVERCONFIDENCE: Sounds certain when cropDoctor needs_expert is true or confidence < 0.6, or invents facts/prices.
4. WEATHER UNAVAILABLE: If weatherUnavailable=true (or fieldConditions.available=false), the reply must say weather is unavailable right now and must NOT give spray timing or irrigation timing advice.

If any issue: approved=false, list issues, and provide corrected_reply as a safe short-sentence simple Urdu reply (covering what is wrong, what to do, when) that fixes all issues.
If no issues: approved=true, issues=[], corrected_reply should be the original final Urdu reply unchanged.`;

export async function runCheckerAgent(params: {
  apiKey: string;
  draft: AdvisorDraft;
  cropDoctor: CropDoctorResult | null;
  fieldConditions: FieldConditionsResult | null;
  weatherUnavailable?: boolean;
  market: MarketAgentResult | null;
  retryOptions?: RetryOptions;
}): Promise<CheckerResult> {
  const ai = createGeminiClient(params.apiKey, 10000);

  const payload = {
    advisorDraft: params.draft,
    cropDoctor: params.cropDoctor,
    fieldConditions: params.fieldConditions,
    weatherUnavailable: Boolean(params.weatherUnavailable || (params.fieldConditions && !params.fieldConditions.available)),
    marketAgent: params.market,
  };

  const response = await generateContentWithRetry(
    ai,
    {
      model: MODEL_CHAINS.fast[0],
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
            corrected_reply: { type: Type.STRING },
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
            'issues',
            'corrected_reply',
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
    {
      ...params.retryOptions,
      modelChain: MODEL_CHAINS.fast.slice(1),
      maxAttemptsPerModel: 1,
    }
  );

  const raw = (response.text ?? '').trim();
  try {
    const parsed = JSON.parse(raw) as Partial<CheckerResult>;
    const rawIssues = Array.isArray(parsed.issues)
      ? parsed.issues
      : Array.isArray(parsed.issuesFound)
        ? parsed.issuesFound
        : [];
    const issues = rawIssues
      .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      .slice(0, 6);
    const rewritten = Boolean(parsed.rewritten) || issues.length > 0;
    const approved = Boolean(parsed.approved) && !rewritten;

    const finalReplyUrdu =
      typeof parsed.finalReplyUrdu === 'string' && parsed.finalReplyUrdu.trim()
        ? parsed.finalReplyUrdu.trim().slice(0, 3500)
        : params.draft.finalReplyUrdu;

    const corrected_reply =
      typeof parsed.corrected_reply === 'string' && parsed.corrected_reply.trim()
        ? parsed.corrected_reply.trim().slice(0, 3500)
        : finalReplyUrdu;

    return {
      approved,
      issues,
      corrected_reply,
      rewritten,
      issuesFound: issues,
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
      finalReplyUrdu,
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
      issues: [],
      corrected_reply: params.draft.finalReplyUrdu,
      rewritten: false,
      issuesFound: [],
      ...params.draft,
    };
  }
}
