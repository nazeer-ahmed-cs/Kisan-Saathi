import {
  TEN_MINUTES_MS,
  TtlCache,
  hashRequestParts,
  stripBase64Prefix,
  type RetryOptions,
} from './geminiClient.js';
import { runTranscribeAgent } from './transcribeAgent.js';
import { runRouterAgent } from './routerAgent.js';
import { runCropDoctorAgent, type CropDoctorResult } from './cropDoctor.js';
import { runFieldConditionsAgent, type FieldConditionsResult } from './fieldConditions.js';
import { runMarketAgent, type MarketAgentResult } from './marketAgent.js';
import { runAdvisorAgent } from './advisorAgent.js';
import { runCheckerAgent } from './checkerAgent.js';

export interface AgentTraceStep {
  agent: string;
  model_used: string;
  input_summary: string;
  output_summary: string;
  duration_ms: number;
  fallback_used: boolean;
}

export interface OrchestratedDiagnosisResponse {
  question: string;
  crop: string;
  problem: string;
  type: 'disease' | 'pest' | 'nutrient' | 'unknown';
  confidence: number;
  symptoms_seen: string[];
  recommended_actions: string[];
  needs_expert: boolean;
  whatIsWrongUrdu: string;
  whatToDoUrdu: string;
  whenToDoUrdu: string;
  finalReplyUrdu: string;
  whatIsWrongEnglish: string;
  whatToDoEnglish: string;
  whenToDoEnglish: string;
  finalReplyEnglish: string;
  checkerApproved: boolean;
  checkerRewritten: boolean;
  checkerIssues: string[];
  correctedReply: string;
  agentsCalled: string[];
  agentTrace: AgentTraceStep[];
  totalDurationMs: number;
  cropDoctorResult: CropDoctorResult | null;
  cropDoctorFallbackUsed: boolean;
  fieldConditionsResult: FieldConditionsResult | null;
  marketResult: MarketAgentResult | null;
  cached?: boolean;
}

const diagnoseCache = new TtlCache<OrchestratedDiagnosisResponse>(TEN_MINUTES_MS, 50);

function roundCoord(val: unknown): string {
  const num = typeof val === 'string' || typeof val === 'number' ? Number(val) : NaN;
  return Number.isFinite(num) ? num.toFixed(2) : 'default';
}

export async function runKisanOrchestrator(params: {
  apiKey: string;
  audioBase64?: unknown;
  audioMimeType?: unknown;
  imageBase64?: unknown;
  imageMimeType?: unknown;
  textQuestion?: unknown;
  lat?: unknown;
  lon?: unknown;
  locationLabel?: unknown;
  onStatus?: (message: string, messageUrdu: string) => void;
}): Promise<OrchestratedDiagnosisResponse> {
  const pipelineStart = Date.now();
  const cleanAudio = stripBase64Prefix(params.audioBase64);
  const cleanImage = stripBase64Prefix(params.imageBase64);
  const cleanText =
    typeof params.textQuestion === 'string' ? params.textQuestion.trim().slice(0, 1500) : '';
  const hasPhoto = cleanImage.length > 0;

  const cacheKey = hashRequestParts([
    cleanAudio,
    cleanImage,
    cleanText.toLowerCase(),
    roundCoord(params.lat),
    roundCoord(params.lon),
  ]);

  const cachedHit = diagnoseCache.get(cacheKey);
  if (cachedHit) {
    return {
      ...cachedHit,
      totalDurationMs: Math.max(1, Date.now() - pipelineStart),
      cached: true,
    };
  }

  const retryOptions: RetryOptions = {
    onRetry: () => {
      params.onStatus?.(
        'The server is busy, retrying...',
        'سرور مصروف ہے، دوبارہ کوشش کی جا رہی ہے...'
      );
    },
  };

  const fallbackFlags: Record<string, boolean> = {};
  const retryOptionsFor = (agent: string): RetryOptions => ({
    ...retryOptions,
    onFallback: () => {
      fallbackFlags[agent] = true;
    },
  });

  const trace: AgentTraceStep[] = [];
  const recordStep = (step: AgentTraceStep) => {
    trace.push(step);
    console.log(`[agent-step] ${JSON.stringify(step)}`);
  };

  // Step 1: Transcribe / understand voice or text question
  const transcribeStart = Date.now();
  const { transcribedQuestion, usedAudio } = await runTranscribeAgent({
    apiKey: params.apiKey,
    audioBase64: params.audioBase64,
    audioMimeType: params.audioMimeType,
    textQuestion: cleanText,
    hasPhoto,
    retryOptions: retryOptionsFor('transcriber'),
  });
  recordStep({
    agent: 'transcriber',
    model_used: usedAudio
      ? fallbackFlags.transcriber
        ? 'gemini-3.1-flash-lite'
        : 'gemini-3.5-transcribe'
      : 'none',
    input_summary: usedAudio ? 'Recorded farmer voice note' : 'Typed farmer question',
    output_summary: `Understood question: "${transcribedQuestion.slice(0, 120)}"`,
    duration_ms: Date.now() - transcribeStart,
    fallback_used: Boolean(fallbackFlags.transcriber),
  });

  // Step 2: Router decides which specialist agents are needed (Flash Lite)
  const routerStart = Date.now();
  const routing = await runRouterAgent({
    apiKey: params.apiKey,
    transcribedQuestion,
    hasPhoto,
    retryOptions: retryOptionsFor('router'),
  }).catch((err) => {
    console.error('[orchestrator] routerAgent failed:', err);
    throw err;
  });

  const selectedAgents = [
    routing.needs_diagnosis ? 'cropDoctor' : null,
    routing.needs_weather ? 'fieldConditions' : null,
    routing.needs_market ? 'marketAgent' : null,
  ].filter((x): x is string => Boolean(x));

  recordStep({
    agent: 'router',
    model_used: 'gemini-3.1-flash-lite',
    input_summary: `Question ("${transcribedQuestion.slice(0, 90)}") · photo=${hasPhoto ? 'yes' : 'no'}`,
    output_summary: `Selected [${selectedAgents.join(', ')}] · crop_guess=${routing.crop_guess} — ${routing.reason}`,
    duration_ms: Date.now() - routerStart,
    fallback_used: Boolean(fallbackFlags.router),
  });

  // Step 3: Run only selected specialist agents in parallel
  const [cropDoctorResult, fieldConditionsResult, marketResult] = await Promise.all([
    routing.needs_diagnosis
      ? (async (): Promise<CropDoctorResult> => {
          const t0 = Date.now();
          const fallbackUsedRef = { value: false };
          const res = await runCropDoctorAgent({
            apiKey: params.apiKey,
            imageBase64: params.imageBase64,
            imageMimeType: params.imageMimeType,
            textQuestion: transcribedQuestion,
            retryOptions: retryOptionsFor('cropDoctor'),
            fallbackUsedRef,
          }).catch((err) => {
            console.error('[orchestrator] cropDoctor failed:', err);
            throw err;
          });
          recordStep({
            agent: 'cropDoctor',
            model_used: res.fallbackUsed ? 'gemini-3.1-flash-lite' : 'gemini-4-hydrogen',
            input_summary: `Question + ${hasPhoto ? 'crop photo' : 'no photo'}`,
            output_summary: `${res.crop} (${res.type}, ${Math.round(
              res.confidence * 100
            )}% conf, needs_expert=${res.needs_expert})`,
            duration_ms: Date.now() - t0,
            fallback_used: res.fallbackUsed,
          });
          return res;
        })()
      : Promise.resolve(null),
    routing.needs_weather
      ? (async (): Promise<FieldConditionsResult> => {
          const t0 = Date.now();
          const res = await runFieldConditionsAgent({
            lat: params.lat,
            lon: params.lon,
            label: params.locationLabel,
          }).catch((err) => {
            console.error('[orchestrator] fieldConditions failed:', err);
            throw err;
          });
          const day0 = res.days[0];
          recordStep({
            agent: 'fieldConditions',
            model_used: 'none',
            input_summary: `Location: ${res.locationLabel}`,
            output_summary: day0
              ? `${day0.tempMinC}-${day0.tempMaxC}°C, ${day0.rainChancePct}% rain, ${day0.windKmh} km/h wind`
              : '3-day forecast fetched',
            duration_ms: Date.now() - t0,
            fallback_used: false,
          });
          return res;
        })()
      : Promise.resolve(null),
    routing.needs_market
      ? (async (): Promise<MarketAgentResult> => {
          const t0 = Date.now();
          const res = await runMarketAgent().catch((err) => {
            console.error('[orchestrator] marketAgent failed:', err);
            throw err;
          });
          recordStep({
            agent: 'marketAgent',
            model_used: 'none',
            input_summary: 'Read /data/prices.json (Wheat, Cotton, Rice, Mango)',
            output_summary: res.items
              .map((i) => `${i.crop}: Rs ${i.latestPricePkr.toLocaleString('en-US')} / ${i.unit} (${i.trend})`)
              .join(' · '),
            duration_ms: Date.now() - t0,
            fallback_used: false,
          });
          return res;
        })()
      : Promise.resolve(null),
  ]);

  // Step 4: Advisor merges specialist outputs into short-sentence simple Urdu & English
  const advisorStart = Date.now();
  const draft = await runAdvisorAgent({
    apiKey: params.apiKey,
    question: transcribedQuestion,
    cropDoctor: cropDoctorResult,
    fieldConditions: fieldConditionsResult,
    market: marketResult,
    retryOptions: retryOptionsFor('advisor'),
  }).catch((err) => {
    console.error('[orchestrator] advisorAgent failed:', err);
    throw err;
  });
  recordStep({
    agent: 'advisor',
    model_used: fallbackFlags.advisor ? 'gemini-3.1-flash-lite' : 'gemini-4-hydrogen',
    input_summary: `Merged outputs from [${selectedAgents.join(', ')}]`,
    output_summary: `Drafted bilingual reply (${draft.finalReplyUrdu.length} chars Urdu, ${draft.finalReplyEnglish.length} chars EN)`,
    duration_ms: Date.now() - advisorStart,
    fallback_used: Boolean(fallbackFlags.advisor),
  });

  // Step 5: Checker (Flash Lite) reviews for contradictions, unsafe dosages, and overconfidence
  const checkerStart = Date.now();
  const checked = await runCheckerAgent({
    apiKey: params.apiKey,
    draft,
    cropDoctor: cropDoctorResult,
    fieldConditions: fieldConditionsResult,
    market: marketResult,
    retryOptions: retryOptionsFor('checker'),
  }).catch((err) => {
    console.error('[orchestrator] checkerAgent failed:', err);
    throw err;
  });
  recordStep({
    agent: 'checker',
    model_used: 'gemini-3.1-flash-lite',
    input_summary: 'Reviewed draft against weather, safety & confidence rules',
    output_summary: checked.approved
      ? 'Approved draft (no contradictions or unsafe advice found)'
      : `Rejected draft (${checked.issues.join('; ') || 'adjusted safety/tone'})`,
    duration_ms: Date.now() - checkerStart,
    fallback_used: Boolean(fallbackFlags.checker),
  });

  const needsOfficerAdvice = Boolean(
    cropDoctorResult && (cropDoctorResult.needs_expert || cropDoctorResult.confidence < 0.6)
  );
  const officerSentenceUrdu = 'مقامی محکمہ زراعت کے آفیسر سے مشورہ ضرور کریں۔';
  const officerSentenceEnglish = 'Please consult your local agriculture officer.';
  const withOfficerAdvice = (text: string, language: 'ur' | 'en') => {
    if (!needsOfficerAdvice || !text.trim()) return text;
    const hasAdvice =
      language === 'ur'
        ? text.includes('زراعت') || text.includes('آفیسر')
        : /agriculture officer|extension officer/i.test(text);
    if (hasAdvice) return text;
    return `${text.trim()} ${language === 'ur' ? officerSentenceUrdu : officerSentenceEnglish}`;
  };

  const finalReplyUrdu = withOfficerAdvice(checked.finalReplyUrdu, 'ur');
  const finalReplyEnglish = withOfficerAdvice(checked.finalReplyEnglish, 'en');
  const correctedReply = withOfficerAdvice(checked.corrected_reply, 'ur');

  const derivedCrop =
    cropDoctorResult?.crop ??
    (marketResult && !fieldConditionsResult
      ? 'Market Rates'
      : fieldConditionsResult && !marketResult
        ? 'Field Weather'
        : 'General Advisory');

  const derivedProblem =
    cropDoctorResult?.problem ??
    (fieldConditionsResult?.advisory ||
      marketResult?.summary ||
      'Advisory prepared from requested farm data.');

  const derivedActions =
    cropDoctorResult?.recommended_actions ??
    [
      ...(fieldConditionsResult ? [fieldConditionsResult.advisory] : []),
      ...(marketResult ? [marketResult.summary] : []),
    ];

  const finalResult: OrchestratedDiagnosisResponse = {
    question: transcribedQuestion,
    crop: derivedCrop,
    problem: derivedProblem,
    type: cropDoctorResult?.type ?? 'unknown',
    confidence: cropDoctorResult?.confidence ?? 0.85,
    symptoms_seen: cropDoctorResult?.symptoms_seen ?? [],
    recommended_actions:
      derivedActions.length > 0
        ? derivedActions
        : ['Consult your local agriculture officer for field guidance.'],
    needs_expert: cropDoctorResult?.needs_expert ?? false,
    whatIsWrongUrdu: checked.whatIsWrongUrdu,
    whatToDoUrdu: checked.whatToDoUrdu,
    whenToDoUrdu: checked.whenToDoUrdu,
    finalReplyUrdu,
    whatIsWrongEnglish: checked.whatIsWrongEnglish,
    whatToDoEnglish: checked.whatToDoEnglish,
    whenToDoEnglish: checked.whenToDoEnglish,
    finalReplyEnglish,
    checkerApproved: checked.approved,
    checkerRewritten: checked.rewritten,
    checkerIssues: checked.issues,
    correctedReply,
    agentsCalled: trace.map((t) => t.agent),
    agentTrace: trace,
    totalDurationMs: Date.now() - pipelineStart,
    cropDoctorResult,
    cropDoctorFallbackUsed: cropDoctorResult?.fallbackUsed ?? false,
    fieldConditionsResult,
    marketResult,
    cached: false,
  };

  diagnoseCache.set(cacheKey, finalResult);
  return finalResult;
}
