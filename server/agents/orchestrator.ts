import {
  TEN_MINUTES_MS,
  TtlCache,
  hashRequestParts,
  stripBase64Prefix,
  type RetryOptions,
} from './geminiClient.ts';
import { runTranscribeAgent } from './transcribeAgent.ts';
import { runRouterAgent } from './routerAgent.ts';
import { runCropDoctorAgent, type CropDoctorResult } from './cropDoctor.ts';
import { runFieldConditionsAgent, type FieldConditionsResult } from './fieldConditions.ts';
import { runMarketAgent, type MarketAgentResult } from './marketAgent.ts';
import { runAdvisorAgent } from './advisorAgent.ts';
import { runCheckerAgent } from './checkerAgent.ts';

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
  checkerRewritten: boolean;
  checkerIssues: string[];
  cropDoctorFallbackUsed: boolean;
  agentsCalled: string[];
  agentTrace: AgentTraceStep[];
  totalDurationMs: number;
  cropDoctorResult: CropDoctorResult | null;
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

  const trace: AgentTraceStep[] = [];

  // Step 1: Transcribe / understand voice or text question
  const transcribeStart = Date.now();
  const transcribeOut = await runTranscribeAgent({
    apiKey: params.apiKey,
    audioBase64: params.audioBase64,
    audioMimeType: params.audioMimeType,
    textQuestion: cleanText,
    hasPhoto,
    retryOptions,
  });
  const transcribedQuestion = transcribeOut.transcribedQuestion;
  if (transcribeOut.usedAudio) {
    trace.push({
      agent: 'transcriber',
      model_used: transcribeOut.modelUsed,
      input_summary: 'Recorded farmer voice note',
      output_summary: `Transcribed question: "${transcribedQuestion.slice(0, 120)}"`,
      duration_ms: Date.now() - transcribeStart,
      fallback_used: transcribeOut.fallbackUsed,
    });
  }

  // Step 2: Router (lightweight Flash model) decides which specialist agents are needed
  const routerStart = Date.now();
  const routerOut = await runRouterAgent({
    apiKey: params.apiKey,
    transcribedQuestion,
    hasPhoto,
    retryOptions,
  }).catch((err) => {
    console.error('[orchestrator] routerAgent failed:', err);
    throw err;
  });
  const routing = routerOut.decision;

  const selectedAgents = [
    routing.needs_diagnosis ? 'cropDoctor' : null,
    routing.needs_weather ? 'fieldConditions' : null,
    routing.needs_market ? 'marketAgent' : null,
  ].filter((x): x is string => Boolean(x));

  trace.push({
    agent: 'router',
    model_used: routerOut.modelUsed,
    input_summary: `Question ("${transcribedQuestion.slice(0, 90)}") · photo=${hasPhoto ? 'yes' : 'no'}`,
    output_summary: `Selected [${selectedAgents.join(', ')}] · crop_guess=${routing.crop_guess}`,
    duration_ms: Date.now() - routerStart,
    fallback_used: routerOut.fallbackUsed,
  });

  // Step 3: Run only needed specialist agents in parallel (weather & market stay free of Gemini calls)
  let cropDoctorFallbackUsed = false;

  const [cropDoctorResult, fieldConditionsResult, marketResult] = await Promise.all([
    routing.needs_diagnosis
      ? (async (): Promise<CropDoctorResult> => {
          const t0 = Date.now();
          const out = await runCropDoctorAgent({
            apiKey: params.apiKey,
            imageBase64: params.imageBase64,
            imageMimeType: params.imageMimeType,
            textQuestion: transcribedQuestion,
            cropGuess: routing.crop_guess,
            retryOptions,
          }).catch((err) => {
            console.error('[orchestrator] cropDoctor failed:', err);
            throw err;
          });
          cropDoctorFallbackUsed = out.fallbackUsed;
          trace.push({
            agent: 'cropDoctor',
            model_used: out.modelUsed,
            input_summary: `Question + ${hasPhoto ? 'crop photo' : 'no photo'} (hint: ${routing.crop_guess})`,
            output_summary: `${out.result.crop} (${out.result.type}, ${Math.round(
              out.result.confidence * 100
            )}% conf, needs_expert=${out.result.needs_expert})`,
            duration_ms: Date.now() - t0,
            fallback_used: out.fallbackUsed,
          });
          return out.result;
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
          trace.push({
            agent: 'fieldConditions',
            model_used: 'none (open-meteo + rules)',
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
          trace.push({
            agent: 'marketAgent',
            model_used: 'none (local-json + template)',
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
  const advisorOut = await runAdvisorAgent({
    apiKey: params.apiKey,
    question: transcribedQuestion,
    cropDoctor: cropDoctorResult,
    fieldConditions: fieldConditionsResult,
    market: marketResult,
    retryOptions,
  }).catch((err) => {
    console.error('[orchestrator] advisorAgent failed:', err);
    throw err;
  });
  const draft = advisorOut.draft;
  trace.push({
    agent: 'advisor',
    model_used: advisorOut.modelUsed,
    input_summary: `Merged outputs from [${selectedAgents.join(', ')}]`,
    output_summary: `Drafted short-sentence Urdu reply (${draft.finalReplyUrdu.length} chars)`,
    duration_ms: Date.now() - advisorStart,
    fallback_used: advisorOut.fallbackUsed,
  });

  // Step 5: Checker (lightweight Flash model) reviews for contradictions, unsafe dosages & overconfidence
  const checkerStart = Date.now();
  const checkerOut = await runCheckerAgent({
    apiKey: params.apiKey,
    draft,
    cropDoctor: cropDoctorResult,
    fieldConditions: fieldConditionsResult,
    market: marketResult,
    retryOptions,
  }).catch((err) => {
    console.error('[orchestrator] checkerAgent failed:', err);
    throw err;
  });
  const checked = checkerOut.result;
  const checkerRewritten = !checked.approved;

  trace.push({
    agent: 'checker',
    model_used: checkerOut.modelUsed,
    input_summary: 'Reviewed draft against weather, dosage safety & confidence rules',
    output_summary: checkerRewritten
      ? `Corrected reply (${checked.issues.join('; ') || 'safety adjustment'})`
      : 'Approved draft (no contradictions or unsafe advice found)',
    duration_ms: Date.now() - checkerStart,
    fallback_used: checkerOut.fallbackUsed,
  });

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
    finalReplyUrdu: checked.finalReplyUrdu,
    whatIsWrongEnglish: checked.whatIsWrongEnglish,
    whatToDoEnglish: checked.whatToDoEnglish,
    whenToDoEnglish: checked.whenToDoEnglish,
    finalReplyEnglish: checked.finalReplyEnglish,
    checkerRewritten,
    checkerIssues: checked.issues,
    cropDoctorFallbackUsed,
    agentsCalled: trace.map((t) => t.agent),
    agentTrace: trace,
    totalDurationMs: Date.now() - pipelineStart,
    cropDoctorResult,
    fieldConditionsResult,
    marketResult,
    cached: false,
  };

  diagnoseCache.set(cacheKey, finalResult);
  return finalResult;
}
