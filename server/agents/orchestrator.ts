import {
  MODEL_CHAINS,
  TEN_MINUTES_MS,
  TtlCache,
  hashRequestParts,
  stripBase64Prefix,
  type RetryOptions,
} from './geminiClient.js';
import { runTranscribeAgent } from './transcribeAgent.js';
import { routeQuestionLocally, runRouterAgent } from './routerAgent.js';
import { buildLocalCropDoctorFallback, runCropDoctorAgent, type CropDoctorResult } from './cropDoctor.js';
import { runFieldConditionsAgent, type FieldConditionsResult } from './fieldConditions.js';
import { runMarketAgent, type MarketAgentResult } from './marketAgent.js';
import { buildLocalAdvisorDraft, runAdvisorAgent } from './advisorAgent.js';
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
  cropUnsupported: boolean;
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

  const TOTAL_TIMEOUT_MS = 50000;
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
  };
  const remainingMs = () => Math.max(1000, TOTAL_TIMEOUT_MS - (Date.now() - pipelineStart));
  const withTimeout = async <T>(p: Promise<T>, ms: number, label: string): Promise<T> => {
    let t: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        p,
        new Promise<T>((_, rej) => { t = setTimeout(() => rej(new Error(`${label}_TIMEOUT`)), Math.min(ms, remainingMs())); }),
      ]);
    } finally {
      if (t) clearTimeout(t);
    }
  };

  // Step 1: Transcribe / understand voice or text question
  params.onStatus?.('Listening...', 'سن رہا ہوں...');
  const transcribeStart = Date.now();
  let transcribedQuestion = cleanText;
  let usedAudio = false;
  try {
    const transcribeResult = await withTimeout(runTranscribeAgent({
      apiKey: params.apiKey,
      audioBase64: params.audioBase64,
      audioMimeType: params.audioMimeType,
      textQuestion: cleanText,
      hasPhoto,
      retryOptions: retryOptionsFor('transcriber'),
    }), 15000, 'TRANSCRIBE');
    transcribedQuestion = transcribeResult.transcribedQuestion;
    usedAudio = transcribeResult.usedAudio;
  } catch {
    if (!transcribedQuestion && hasPhoto) {
      transcribedQuestion = 'Farmer uploaded a crop photo asking what is wrong with the crop.';
    }
    fallbackFlags.transcriber = true;
  }
  recordStep({
    agent: 'transcriber',
    model_used: usedAudio ? (fallbackFlags.transcriber ? MODEL_CHAINS.transcribe[1] : MODEL_CHAINS.transcribe[0]) : 'none',
    input_summary: usedAudio ? 'Recorded farmer voice note' : 'Typed farmer question',
    output_summary: `Understood question: "${transcribedQuestion.slice(0, 120)}"`,
    duration_ms: Date.now() - transcribeStart,
    fallback_used: Boolean(fallbackFlags.transcriber),
  });

  // Step 2: Router (fast model, with local keyword fallback)
  params.onStatus?.('Analyzing photo...', 'تصویر کا جائزہ لیا جا رہا ہے...');
  const routerStart = Date.now();
  let routing: Awaited<ReturnType<typeof runRouterAgent>>;
  try {
    routing = await withTimeout(runRouterAgent({
      apiKey: params.apiKey,
      transcribedQuestion,
      hasPhoto,
      retryOptions: retryOptionsFor('router'),
    }), 5000, 'ROUTER');
  } catch {
    routing = routeQuestionLocally(transcribedQuestion, hasPhoto);
    fallbackFlags.router = true;
  }

  const selectedAgents = [
    routing.needs_diagnosis ? 'cropDoctor' : null,
    routing.needs_weather ? 'fieldConditions' : null,
    routing.needs_market ? 'marketAgent' : null,
  ].filter((x): x is string => Boolean(x));

  recordStep({
    agent: 'router',
    model_used: MODEL_CHAINS.fast[0],
    input_summary: `Question ("${transcribedQuestion.slice(0, 90)}") · photo=${hasPhoto ? 'yes' : 'no'}`,
    output_summary: `Selected [${selectedAgents.join(', ')}] · crop_guess=${routing.crop_guess} — ${routing.reason}`,
    duration_ms: Date.now() - routerStart,
    fallback_used: Boolean(fallbackFlags.router),
  });

  // Step 3: Run specialist agents in parallel
  params.onStatus?.('Checking weather and prices...', 'موسم اور قیمتیں چیک کی جا رہی ہیں...');
  let cropDoctorUsedLocalRules = false;
  const [cropDoctorResult, fieldConditionsResult, marketResult] = await Promise.all([
    (async (): Promise<CropDoctorResult | null> => {
      if (!routing.needs_diagnosis) return null;
      const t0 = Date.now();
      const fallbackUsedRef = { value: false };
      try {
        const res = await withTimeout(runCropDoctorAgent({
          apiKey: params.apiKey,
          imageBase64: params.imageBase64,
          imageMimeType: params.imageMimeType,
          textQuestion: transcribedQuestion,
          retryOptions: retryOptionsFor('cropDoctor'),
          fallbackUsedRef,
        }), hasPhoto ? 14000 : 7000, 'CROP_DOCTOR');
        recordStep({
          agent: 'cropDoctor',
          model_used: res.fallbackUsed ? MODEL_CHAINS.smart[1] : MODEL_CHAINS.smart[0],
          input_summary: `Question + ${hasPhoto ? 'crop photo' : 'no photo'}`,
          output_summary: `${res.crop} (${res.type}, ${Math.round(res.confidence * 100)}% conf, needs_expert=${res.needs_expert})`,
          duration_ms: Date.now() - t0,
          fallback_used: res.fallbackUsed,
        });
        return res;
      } catch {
        cropDoctorUsedLocalRules = true;
        const local = buildLocalCropDoctorFallback(transcribedQuestion, hasPhoto);
        recordStep({
          agent: 'cropDoctor',
          model_used: 'local-rules',
          input_summary: `Question + ${hasPhoto ? 'crop photo' : 'no photo'}`,
          output_summary: `${local.crop} (${local.type}, ${Math.round(local.confidence * 100)}% conf, local triage)`,
          duration_ms: Date.now() - t0,
          fallback_used: true,
        });
        return local;
      }
    })(),
    (async (): Promise<FieldConditionsResult | null> => {
      if (!routing.needs_weather) return null;
      const t0 = Date.now();
      try {
        const res = await runFieldConditionsAgent({ lat: params.lat, lon: params.lon, label: params.locationLabel });
        const day0 = res.days[0];
        recordStep({
          agent: 'fieldConditions',
          model_used: 'none',
          input_summary: `Location: ${res.locationLabel}`,
          output_summary: !res.available
            ? 'Weather unavailable right now'
            : day0
              ? `${day0.tempMinC}-${day0.tempMaxC}°C, ${day0.rainChancePct}% rain, ${day0.windKmh} km/h wind${res.stale ? ' (cached fallback)' : ''}`
              : '3-day forecast fetched',
          duration_ms: Date.now() - t0,
          fallback_used: !res.available || Boolean(res.stale),
        });
        return res;
      } catch {
        recordStep({ agent: 'fieldConditions', model_used: 'none', input_summary: 'Weather', output_summary: 'Weather unavailable right now', duration_ms: Date.now() - t0, fallback_used: true });
        return null;
      }
    })(),
    (async (): Promise<MarketAgentResult | null> => {
      if (!routing.needs_market) return null;
      const t0 = Date.now();
      try {
        const res = await runMarketAgent();
        recordStep({
          agent: 'marketAgent',
          model_used: 'none',
          input_summary: 'Read /data/prices.json (Wheat, Cotton, Rice, Mango)',
          output_summary: res.items.map((i) => `${i.crop}: Rs ${i.latestPricePkr.toLocaleString('en-US')} / ${i.unit} (${i.trend})`).join(' · '),
          duration_ms: Date.now() - t0,
          fallback_used: false,
        });
        return res;
      } catch {
        recordStep({ agent: 'marketAgent', model_used: 'none', input_summary: 'Market prices', output_summary: 'Unavailable', duration_ms: Date.now() - t0, fallback_used: true });
        return null;
      }
    })(),
  ]);

  const weatherUnavailable = Boolean(
    routing.needs_weather && (!fieldConditionsResult || !fieldConditionsResult.available)
  );

  // Step 4: Advisor merges specialist outputs into short-sentence simple Urdu & English
  params.onStatus?.('Writing advice...', 'مشورہ لکھا جا رہا ہے...');
  const advisorStart = Date.now();
  let draft: Awaited<ReturnType<typeof runAdvisorAgent>>;
  let advisorLocalFallback = false;
  try {
    draft = await withTimeout(runAdvisorAgent({
      apiKey: params.apiKey,
      question: transcribedQuestion,
      cropDoctor: cropDoctorResult,
      fieldConditions: fieldConditionsResult,
      weatherUnavailable,
      market: marketResult,
      retryOptions: retryOptionsFor('advisor'),
    }), 8000, 'ADVISOR');
  } catch {
    advisorLocalFallback = true;
    draft = buildLocalAdvisorDraft({
      cropDoctor: cropDoctorResult,
      fieldConditions: fieldConditionsResult,
      weatherUnavailable,
      market: marketResult,
    });
  }
  recordStep({
    agent: 'advisor',
    model_used: advisorLocalFallback
      ? 'local-rules'
      : fallbackFlags.advisor
        ? MODEL_CHAINS.smart[1]
        : MODEL_CHAINS.smart[0],
    input_summary: `Merged outputs from [${selectedAgents.join(', ')}]${weatherUnavailable ? ' (weather unavailable)' : ''}`,
    output_summary: `Drafted bilingual reply (${draft.finalReplyUrdu.length} chars Urdu, ${draft.finalReplyEnglish.length} chars EN)`,
    duration_ms: Date.now() - advisorStart,
    fallback_used: advisorLocalFallback || Boolean(fallbackFlags.advisor),
  });

  // Step 5: Checker (Flash Lite) - skip when high confidence and no weather conflict
  const rainConflict = Boolean(fieldConditionsResult?.available && fieldConditionsResult?.days?.[0] && (fieldConditionsResult.days[0].rainChancePct >= 40 || fieldConditionsResult.days[0].windKmh >= 18));
  const usedDeterministicDraft = Boolean(advisorLocalFallback || cropDoctorUsedLocalRules);
  const canSkipChecker = usedDeterministicDraft || Boolean(!weatherUnavailable && cropDoctorResult && cropDoctorResult.confidence > 0.8 && !rainConflict);
  const checkerStart = Date.now();
  let checked: Awaited<ReturnType<typeof runCheckerAgent>>;
  if (canSkipChecker) {
    checked = { approved: true, issues: [], corrected_reply: draft.finalReplyUrdu, rewritten: false, issuesFound: [], ...draft };
    recordStep({ agent: 'checker', model_used: 'skipped', input_summary: usedDeterministicDraft ? 'Deterministic reply already conservative' : 'High confidence, no weather conflict', output_summary: 'Checker skipped for latency', duration_ms: Date.now() - checkerStart, fallback_used: false });
  } else {
    try {
      checked = await withTimeout(runCheckerAgent({
        apiKey: params.apiKey,
        draft,
        cropDoctor: cropDoctorResult,
        fieldConditions: fieldConditionsResult,
        weatherUnavailable,
        market: marketResult,
        retryOptions: retryOptionsFor('checker'),
      }), 4000, 'CHECKER');
      recordStep({
        agent: 'checker',
        model_used: MODEL_CHAINS.fast[0],
        input_summary: 'Reviewed draft against weather, safety & confidence rules',
        output_summary: checked.approved ? 'Approved draft' : `Rejected (${checked.issues.join('; ') || 'adjusted'})`,
        duration_ms: Date.now() - checkerStart,
        fallback_used: Boolean(fallbackFlags.checker),
      });
    } catch {
      checked = { approved: true, issues: [], corrected_reply: draft.finalReplyUrdu, rewritten: false, issuesFound: [], ...draft };
      recordStep({ agent: 'checker', model_used: MODEL_CHAINS.fast[0], input_summary: 'Checker timed out', output_summary: 'Used draft due to timeout', duration_ms: Date.now() - checkerStart, fallback_used: true });
    }
  }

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

  const isCropUnsupported = Boolean(cropDoctorResult && !cropDoctorResult.supported);

  const unsupportedWhatIsWrongUrdu =
    'کسان ساتھی فی الحال صرف گندم، کپاس، دھان اور آم کی فصلوں کی تشخیص کرتا ہے۔ آپ کی بھیجی گئی تصویر یا سوال سے ان چاروں فصلوں میں سے کوئی واضح نہیں ہو سکی۔';
  const unsupportedWhatToDoUrdu =
    'اگر آپ کی فصل گندم، کپاس، دھان یا آم ہے تو دن کی روشنی میں متاثرہ پتے کے قریب سے صاف تصویر دوبارہ لیں، اور مقامی محکمہ زراعت کے آفیسر سے مشورہ ضرور کریں۔';
  const unsupportedWhenToDoUrdu =
    'آج دن کی روشن دھوپ میں دوبارہ تصویر لیں اور جلد مقامی زرعی آفیسر کو دکھائیں۔';
  const unsupportedFinalUrdu = `${unsupportedWhatIsWrongUrdu} ${unsupportedWhatToDoUrdu}`;

  const unsupportedWhatIsWrongEnglish =
    'Kisan Saathi currently supports Wheat, Cotton, Rice, and Mango only, and could not recognize one of these crops clearly.';
  const unsupportedWhatToDoEnglish =
    'Retake the photo in bright daylight close to the affected leaf if checking one of these four crops, and consult your local agriculture officer.';
  const unsupportedWhenToDoEnglish =
    'Retake the photo in daylight today or visit your local agriculture officer soon.';
  const unsupportedFinalEnglish = `${unsupportedWhatIsWrongEnglish} ${unsupportedWhatToDoEnglish}`;

  const hasAllUrduUnsupportedPoints = (text: string) =>
    text.includes('گندم') &&
    text.includes('کپاس') &&
    text.includes('دھان') &&
    text.includes('آم') &&
    (text.includes('روشنی') || text.includes('پتے')) &&
    (text.includes('زراعت') || text.includes('آفیسر'));

  const hasAllEnglishUnsupportedPoints = (text: string) =>
    /wheat/i.test(text) &&
    /cotton/i.test(text) &&
    /rice/i.test(text) &&
    /mango/i.test(text) &&
    /daylight|leaf/i.test(text) &&
    /agriculture officer/i.test(text);

  const rawUrduFinal = checked.approved ? checked.finalReplyUrdu : checked.corrected_reply;
  const finalReplyUrdu = isCropUnsupported
    ? hasAllUrduUnsupportedPoints(rawUrduFinal)
      ? rawUrduFinal
      : unsupportedFinalUrdu
    : withOfficerAdvice(checked.finalReplyUrdu, 'ur');

  const finalReplyEnglish = isCropUnsupported
    ? hasAllEnglishUnsupportedPoints(checked.finalReplyEnglish)
      ? checked.finalReplyEnglish
      : unsupportedFinalEnglish
    : withOfficerAdvice(checked.finalReplyEnglish, 'en');

  const correctedReply = isCropUnsupported
    ? hasAllUrduUnsupportedPoints(checked.corrected_reply)
      ? checked.corrected_reply
      : unsupportedFinalUrdu
    : withOfficerAdvice(checked.corrected_reply, 'ur');

  const whatIsWrongUrdu =
    isCropUnsupported && !checked.whatIsWrongUrdu.includes('گندم')
      ? unsupportedWhatIsWrongUrdu
      : checked.whatIsWrongUrdu;
  const whatToDoUrdu =
    isCropUnsupported && !(checked.whatToDoUrdu.includes('روشنی') || checked.whatToDoUrdu.includes('پتے'))
      ? unsupportedWhatToDoUrdu
      : checked.whatToDoUrdu;
  const whenToDoUrdu = isCropUnsupported ? unsupportedWhenToDoUrdu : checked.whenToDoUrdu;

  const whatIsWrongEnglish =
    isCropUnsupported && !/wheat/i.test(checked.whatIsWrongEnglish)
      ? unsupportedWhatIsWrongEnglish
      : checked.whatIsWrongEnglish;
  const whatToDoEnglish =
    isCropUnsupported && !/daylight|leaf/i.test(checked.whatToDoEnglish)
      ? unsupportedWhatToDoEnglish
      : checked.whatToDoEnglish;
  const whenToDoEnglish = isCropUnsupported ? unsupportedWhenToDoEnglish : checked.whenToDoEnglish;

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
    confidence: cropDoctorResult?.confidence ?? 0.7,
    symptoms_seen: cropDoctorResult?.symptoms_seen ?? [],
    recommended_actions:
      derivedActions.length > 0
        ? derivedActions
        : ['Consult your local agriculture officer for field guidance.'],
    needs_expert: cropDoctorResult?.needs_expert ?? true,
    whatIsWrongUrdu,
    whatToDoUrdu,
    whenToDoUrdu,
    finalReplyUrdu,
    whatIsWrongEnglish,
    whatToDoEnglish,
    whenToDoEnglish,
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
    cropUnsupported: isCropUnsupported,
    fieldConditionsResult,
    marketResult,
    cached: false,
  };

  if (!weatherUnavailable) {
    diagnoseCache.set(cacheKey, finalResult);
  }
  return finalResult;
}
