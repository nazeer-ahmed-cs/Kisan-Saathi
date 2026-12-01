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
  inputSummary: string;
  outputSummary: string;
  durationMs: number;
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
  const { transcribedQuestion, usedAudio } = await runTranscribeAgent({
    apiKey: params.apiKey,
    audioBase64: params.audioBase64,
    audioMimeType: params.audioMimeType,
    textQuestion: cleanText,
    hasPhoto,
    retryOptions,
  });
  if (usedAudio) {
    trace.push({
      agent: 'transcriber',
      inputSummary: 'Recorded farmer voice note',
      outputSummary: `Transcribed question: "${transcribedQuestion.slice(0, 120)}"`,
      durationMs: Date.now() - transcribeStart,
    });
  }

  // Step 2: Router decides which specialist agents are needed (Flash Lite)
  const routerStart = Date.now();
  const routing = await runRouterAgent({
    apiKey: params.apiKey,
    transcribedQuestion,
    hasPhoto,
    retryOptions,
  }).catch((err) => {
    console.error('[orchestrator] routerAgent failed:', err);
    throw err;
  });

  const selectedAgents = [
    routing.callCropDoctor ? 'cropDoctor' : null,
    routing.callFieldConditions ? 'fieldConditions' : null,
    routing.callMarketAgent ? 'marketAgent' : null,
  ].filter((x): x is string => Boolean(x));

  trace.push({
    agent: 'router',
    inputSummary: `Question ("${transcribedQuestion.slice(0, 90)}") · photo=${hasPhoto ? 'yes' : 'no'}`,
    outputSummary: `Selected [${selectedAgents.join(', ')}] — ${routing.reason}`,
    durationMs: Date.now() - routerStart,
  });

  // Step 3: Run only selected specialist agents in parallel
  const [cropDoctorResult, fieldConditionsResult, marketResult] = await Promise.all([
    routing.callCropDoctor
      ? (async (): Promise<CropDoctorResult> => {
          const t0 = Date.now();
          const res = await runCropDoctorAgent({
            apiKey: params.apiKey,
            imageBase64: params.imageBase64,
            imageMimeType: params.imageMimeType,
            textQuestion: transcribedQuestion,
            retryOptions,
          }).catch((err) => {
            console.error('[orchestrator] cropDoctor failed:', err);
            throw err;
          });
          trace.push({
            agent: 'cropDoctor',
            inputSummary: `Question + ${hasPhoto ? 'crop photo' : 'no photo'}`,
            outputSummary: `${res.crop} (${res.type}, ${Math.round(
              res.confidence * 100
            )}% conf, needs_expert=${res.needs_expert})`,
            durationMs: Date.now() - t0,
          });
          return res;
        })()
      : Promise.resolve(null),
    routing.callFieldConditions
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
            inputSummary: `Location: ${res.locationLabel}`,
            outputSummary: day0
              ? `${day0.tempMinC}-${day0.tempMaxC}°C, ${day0.rainChancePct}% rain, ${day0.windKmh} km/h wind`
              : '3-day forecast fetched',
            durationMs: Date.now() - t0,
          });
          return res;
        })()
      : Promise.resolve(null),
    routing.callMarketAgent
      ? (async (): Promise<MarketAgentResult> => {
          const t0 = Date.now();
          const res = await runMarketAgent().catch((err) => {
            console.error('[orchestrator] marketAgent failed:', err);
            throw err;
          });
          trace.push({
            agent: 'marketAgent',
            inputSummary: 'Read /data/prices.json (Wheat, Cotton, Rice, Mango)',
            outputSummary: res.items
              .map((i) => `${i.crop}: Rs ${i.latestPricePkr.toLocaleString('en-US')} / ${i.unit} (${i.trend})`)
              .join(' · '),
            durationMs: Date.now() - t0,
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
    retryOptions,
  }).catch((err) => {
    console.error('[orchestrator] advisorAgent failed:', err);
    throw err;
  });
  trace.push({
    agent: 'advisor',
    inputSummary: `Merged outputs from [${selectedAgents.join(', ')}]`,
    outputSummary: `Drafted bilingual reply (${draft.finalReplyUrdu.length} chars Urdu, ${draft.finalReplyEnglish.length} chars EN)`,
    durationMs: Date.now() - advisorStart,
  });

  // Step 5: Checker (Flash Lite) reviews for contradictions, unsafe dosages, and overconfidence
  const checkerStart = Date.now();
  const checked = await runCheckerAgent({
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
  trace.push({
    agent: 'checker',
    inputSummary: 'Reviewed draft against weather, safety & confidence rules',
    outputSummary: checked.rewritten
      ? `Rewrote draft (${checked.issuesFound.join('; ') || 'adjusted safety/tone'})`
      : 'Approved draft (no contradictions or unsafe advice found)',
    durationMs: Date.now() - checkerStart,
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
    checkerRewritten: checked.rewritten,
    checkerIssues: checked.issuesFound,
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
