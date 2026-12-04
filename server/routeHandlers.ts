import dotenv from 'dotenv';
import {
  streamAdvisorChatAgent,
  type ChatTurnInput,
  type PreferredLanguage,
} from './agents/advisorChat.js';
import { AgentValidationError } from './agents/cropDoctor.js';
import { runFieldConditionsAgent } from './agents/fieldConditions.js';
import { isRateLimitOrBusyError } from './agents/geminiClient.js';
import { createLiveVoiceToken } from './agents/liveVoice.js';
import { enforceRateLimit } from './rateLimit.js';
import { runMarketAgent } from './agents/marketAgent.js';
import { runKisanOrchestrator } from './agents/orchestrator.js';
import { runTranscribeForDisplay } from './agents/transcribeAgent.js';
import { runTtsAgent } from './agents/ttsAgent.js';
import {
  HttpRequestError,
  endSse,
  ensureMethod,
  getHeaderValue,
  getQueryParams,
  initSse,
  readJsonBody,
  sendJson,
  sendSse,
  type ServerHttpRequest,
  type ServerHttpResponse,
} from './httpHelpers.js';

dotenv.config();

function getGeminiApiKey(): string {
  return typeof process.env.GEMINI_API_KEY === 'string' ? process.env.GEMINI_API_KEY.trim() : '';
}

function mapFriendlyGeminiError(error: unknown, fallback: string): { status: number; message: string } {
  if (error instanceof HttpRequestError) {
    return { status: error.statusCode, message: error.message };
  }
  if (error instanceof AgentValidationError) {
    return { status: error.statusCode, message: error.message };
  }
  const raw = error instanceof Error ? error.message : String(error ?? '');
  if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED')) {
    return {
      status: 502,
      message: 'Gemini API key is invalid or inactive. Please check your server environment settings.',
    };
  }
  if (
    raw.includes('GEMINI_TIMEOUT') ||
    raw.includes('TIMEOUT') ||
    raw.includes('TIMED OUT') ||
    raw.includes('DEADLINE_EXCEEDED')
  ) {
    return {
      status: 504,
      message: 'The AI service took too long to respond. Please try again.',
    };
  }
  if (isRateLimitOrBusyError(error)) {
    const status = raw.includes('503') || raw.toUpperCase().includes('UNAVAILABLE') ? 503 : 429;
    return {
      status,
      message: 'The server is temporarily busy. Please try again in a moment.',
    };
  }
  if (raw.includes('NOT_FOUND')) {
    return {
      status: 502,
      message: 'Configured Gemini model was unavailable. Please try again.',
    };
  }
  return { status: 500, message: fallback };
}

export async function handleHealth(req: ServerHttpRequest, res: ServerHttpResponse): Promise<void> {
  if (!ensureMethod(req, res, ['GET'])) return;
  const geminiConfigured = Boolean(getGeminiApiKey());
  console.info('[api/health] ok', { geminiConfigured, vercel: Boolean(process.env.VERCEL) });
  sendJson(res, 200, {
    status: 'ok',
    service: 'kisan-saathi',
    geminiConfigured,
    timestamp: new Date().toISOString(),
  });
}

export async function handleTranscribe(
  req: ServerHttpRequest,
  res: ServerHttpResponse
): Promise<void> {
  if (!ensureMethod(req, res, ['POST'])) return;
  if (!enforceRateLimit(req, res, 'transcribe')) return;
  const startedAt = Date.now();
  try {
    const apiKey = getGeminiApiKey();
    if (!apiKey) {
      console.error('[api/transcribe] missing GEMINI_API_KEY');
      sendJson(res, 500, {
        error: 'Gemini API key is not configured on the server.',
      });
      return;
    }

    const body = await readJsonBody<{ audioBase64?: unknown; audioMimeType?: unknown }>(req);
    console.info('[api/transcribe] start', {
      hasAudio: typeof body?.audioBase64 === 'string' && body.audioBase64.length > 0,
      audioMimeType: typeof body?.audioMimeType === 'string' ? body.audioMimeType : 'unknown',
    });

    const result = await runTranscribeForDisplay({
      apiKey,
      audioBase64: body?.audioBase64,
      audioMimeType: body?.audioMimeType,
    });

    console.info('[api/transcribe] completed', {
      durationMs: Date.now() - startedAt,
      transcriptChars: result.transcript.length,
    });
    sendJson(res, 200, result);
  } catch (error) {
    const mapped = mapFriendlyGeminiError(
      error,
      'Could not transcribe voice note. Please try again.'
    );
    console.error('[api/transcribe] failed', {
      status: mapped.status,
      durationMs: Date.now() - startedAt,
      error: error instanceof Error ? error.message : String(error),
    });
    sendJson(res, mapped.status, { error: mapped.message });
  }
}

export async function handleDiagnose(
  req: ServerHttpRequest,
  res: ServerHttpResponse
): Promise<void> {
  if (!ensureMethod(req, res, ['POST'])) return;
  if (!enforceRateLimit(req, res, 'diagnose')) return;
  const startedAt = Date.now();
  const wantsStream =
    getHeaderValue(req, 'accept').includes('text/event-stream') ||
    getHeaderValue(req, 'x-progress-stream') === '1';

  try {
    const apiKey = getGeminiApiKey();
    if (!apiKey) {
      console.error('[api/diagnose] missing GEMINI_API_KEY');
      sendJson(res, 500, {
        error: 'Gemini API key is not configured on the server.',
      });
      return;
    }

    const body = await readJsonBody<{
      audioBase64?: unknown;
      audioMimeType?: unknown;
      imageBase64?: unknown;
      imageMimeType?: unknown;
      textQuestion?: unknown;
      lat?: unknown;
      lon?: unknown;
      locationLabel?: unknown;
    }>(req);

    console.info('[api/diagnose] start', {
      wantsStream,
      hasAudio: typeof body?.audioBase64 === 'string' && body.audioBase64.length > 0,
      hasImage: typeof body?.imageBase64 === 'string' && body.imageBase64.length > 0,
      hasText: typeof body?.textQuestion === 'string' && body.textQuestion.trim().length > 0,
    });

    if (wantsStream) {
      initSse(res);
    }

    const result = await runKisanOrchestrator({
      apiKey,
      audioBase64: body?.audioBase64,
      audioMimeType: body?.audioMimeType,
      imageBase64: body?.imageBase64,
      imageMimeType: body?.imageMimeType,
      textQuestion: body?.textQuestion,
      lat: body?.lat,
      lon: body?.lon,
      locationLabel: body?.locationLabel,
      onStatus: wantsStream
        ? (message, messageUrdu) => {
            sendSse(res, { type: 'status', message, messageUrdu });
          }
        : undefined,
    });

    console.info('[api/diagnose] completed', {
      durationMs: Date.now() - startedAt,
      agentsCalled: result.agentsCalled,
      crop: result.crop,
      cached: Boolean(result.cached),
    });

    if (wantsStream) {
      sendSse(res, { type: 'result', data: result });
      endSse(res);
      return;
    }
    sendJson(res, 200, result);
  } catch (error) {
    const mapped = mapFriendlyGeminiError(
      error,
      'An error occurred while analyzing your crop. Please try again.'
    );
    console.error('[api/diagnose] failed', {
      status: mapped.status,
      durationMs: Date.now() - startedAt,
      error: error instanceof Error ? error.message : String(error),
    });
    if (wantsStream && res.headersSent) {
      sendSse(res, { type: 'error', status: mapped.status, error: mapped.message });
      endSse(res);
      return;
    }
    sendJson(res, mapped.status, { error: mapped.message });
  }
}

export async function handleChat(req: ServerHttpRequest, res: ServerHttpResponse): Promise<void> {
  if (!ensureMethod(req, res, ['POST'])) return;
  if (!enforceRateLimit(req, res, 'chat')) return;
  const startedAt = Date.now();
  try {
    const apiKey = getGeminiApiKey();
    if (!apiKey) {
      console.error('[api/chat] missing GEMINI_API_KEY');
      sendJson(res, 500, {
        error: 'Gemini API key is not configured on the server.',
      });
      return;
    }

    const body = await readJsonBody<{
      message?: unknown;
      history?: unknown;
      diagnosisContext?: unknown;
      fastMode?: unknown;
      preferredLanguage?: unknown;
    }>(req);

    const message = typeof body?.message === 'string' ? body.message.trim().slice(0, 2000) : '';
    if (!message) {
      sendJson(res, 400, { error: 'Please enter a message.' });
      return;
    }

    const rawHistory = Array.isArray(body?.history) ? body.history : [];
    const history: ChatTurnInput[] = rawHistory
      .filter(
        (item): item is ChatTurnInput =>
          Boolean(item) &&
          typeof item === 'object' &&
          ((item as { role?: unknown }).role === 'user' ||
            (item as { role?: unknown }).role === 'model') &&
          typeof (item as { text?: unknown }).text === 'string' &&
          (item as { text: string }).text.trim().length > 0
      )
      .slice(-20);

    const diagnosisContext =
      typeof body?.diagnosisContext === 'string' ? body.diagnosisContext : '';
    const preferredLanguage: PreferredLanguage =
      body?.preferredLanguage === 'en' || body?.preferredLanguage === 'ur'
        ? body.preferredLanguage
        : 'both';

    console.info('[api/chat] start', {
      messageChars: message.length,
      historyTurns: history.length,
      fastMode: body?.fastMode === true,
      preferredLanguage,
    });

    initSse(res);

    await streamAdvisorChatAgent(
      {
        apiKey,
        message,
        history,
        diagnosisContext,
        fastMode: body?.fastMode === true,
        preferredLanguage,
      },
      (text) => {
        sendSse(res, { text });
      },
      (statusMessage, statusUrdu) => {
        sendSse(res, { status: statusMessage, statusUrdu });
      }
    );

    console.info('[api/chat] completed', { durationMs: Date.now() - startedAt });
    sendSse(res, { done: true });
    endSse(res);
  } catch (error) {
    const mapped = mapFriendlyGeminiError(
      error,
      'Could not get a reply from the advisor. Please try again.'
    );
    console.error('[api/chat] failed', {
      status: mapped.status,
      durationMs: Date.now() - startedAt,
      error: error instanceof Error ? error.message : String(error),
    });
    if (!res.headersSent) {
      sendJson(res, mapped.status, { error: mapped.message });
      return;
    }
    sendSse(res, { error: mapped.message });
    endSse(res);
  }
}

export async function handleFieldConditions(
  req: ServerHttpRequest,
  res: ServerHttpResponse
): Promise<void> {
  if (!ensureMethod(req, res, ['GET'])) return;
  if (!enforceRateLimit(req, res, 'field-conditions')) return;
  const startedAt = Date.now();
  try {
    const q = getQueryParams(req);
    console.info('[api/field-conditions] start', {
      hasCoords: Boolean(q.lat && q.lon),
      label: q.label ?? 'default',
    });
    const result = await runFieldConditionsAgent({
      lat: q.lat,
      lon: q.lon,
      label: q.label,
    });
    console.info('[api/field-conditions] completed', {
      durationMs: Date.now() - startedAt,
      available: result.available,
      cached: Boolean(result.cached),
      stale: Boolean(result.stale),
    });
    sendJson(res, 200, result);
  } catch (error) {
    console.error('[api/field-conditions] unexpected error', {
      durationMs: Date.now() - startedAt,
      error: error instanceof Error ? error.message : String(error),
    });
    sendJson(res, 200, {
      available: false,
      locationLabel: 'Sukkur, Sindh',
      latitude: 27.71,
      longitude: 68.86,
      isDefaultLocation: true,
      days: [],
      advisory: 'Weather unavailable right now.',
      advisoryUrdu: 'اس وقت موسم کی معلومات دستیاب نہیں ہیں۔',
      fetchedAt: new Date().toISOString(),
      cached: false,
      stale: false,
    });
  }
}

export async function handleMarketPrices(
  req: ServerHttpRequest,
  res: ServerHttpResponse
): Promise<void> {
  if (!ensureMethod(req, res, ['GET'])) return;
  if (!enforceRateLimit(req, res, 'market-prices')) return;
  const startedAt = Date.now();
  try {
    console.info('[api/market-prices] start');
    const result = await runMarketAgent();
    console.info('[api/market-prices] completed', {
      durationMs: Date.now() - startedAt,
      items: result.items.length,
      cached: Boolean(result.cached),
    });
    sendJson(res, 200, result);
  } catch (error) {
    console.error('[api/market-prices] failed', {
      durationMs: Date.now() - startedAt,
      error: error instanceof Error ? error.message : String(error),
    });
    sendJson(res, 500, {
      error: 'Could not load crop market prices.',
    });
  }
}

export async function handleTts(req: ServerHttpRequest, res: ServerHttpResponse): Promise<void> {
  if (!ensureMethod(req, res, ['POST'])) return;
  if (!enforceRateLimit(req, res, 'tts')) return;
  const startedAt = Date.now();
  try {
    const apiKey = getGeminiApiKey();
    if (!apiKey) {
      console.error('[api/tts] missing GEMINI_API_KEY');
      sendJson(res, 500, {
        error: 'Gemini API key is not configured on the server.',
      });
      return;
    }

    const body = await readJsonBody<{ text?: unknown }>(req);
    console.info('[api/tts] start', {
      textChars: typeof body?.text === 'string' ? body.text.length : 0,
    });
    const result = await runTtsAgent({
      apiKey,
      text: body?.text,
    });
    console.info('[api/tts] completed', {
      durationMs: Date.now() - startedAt,
      cached: Boolean(result.cached),
    });
    sendJson(res, 200, result);
  } catch (error) {
    const mapped = mapFriendlyGeminiError(
      error,
      'Could not generate voice audio. Please try again.'
    );
    console.error('[api/tts] failed', {
      status: mapped.status,
      durationMs: Date.now() - startedAt,
      error: error instanceof Error ? error.message : String(error),
    });
    sendJson(res, mapped.status, { error: mapped.message });
  }
}

export async function handleLiveUnavailable(
  req: ServerHttpRequest,
  res: ServerHttpResponse
): Promise<void> {
  if (!ensureMethod(req, res, ['GET', 'POST'])) return;
  console.info('[api/live] called on HTTP endpoint (WebSockets unavailable on serverless)');
  sendJson(res, 501, {
    error: 'Real-time WebSocket live voice requires a persistent server and is not enabled on serverless deployments.',
  });
}

export async function handleLiveToken(
  req: ServerHttpRequest,
  res: ServerHttpResponse
): Promise<void> {
  if (!ensureMethod(req, res, ['POST'])) return;
  if (!enforceRateLimit(req, res, 'live-token')) return;
  const startedAt = Date.now();
  try {
    const apiKey = getGeminiApiKey();
    if (!apiKey) {
      console.error('[api/live-token] missing GEMINI_API_KEY');
      sendJson(res, 500, {
        error: 'Gemini API key is not configured on the server.',
      });
      return;
    }

    const result = await createLiveVoiceToken(apiKey);
    console.info('[api/live-token] issued', {
      model: result.model,
      durationMs: Date.now() - startedAt,
    });
    sendJson(res, 200, result);
  } catch (error) {
    const mapped = mapFriendlyGeminiError(
      error,
      'Could not start a live voice session. Please try again.'
    );
    console.error('[api/live-token] failed', {
      status: mapped.status,
      durationMs: Date.now() - startedAt,
      error: error instanceof Error ? error.message : String(error),
    });
    sendJson(res, mapped.status, { error: mapped.message });
  }
}
