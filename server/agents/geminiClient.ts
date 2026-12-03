import { GoogleGenAI, type GenerateContentParameters, type GenerateContentResponse } from '@google/genai';
import crypto from 'crypto';

export const MAX_MEDIA_BYTES = 8 * 1024 * 1024; // 8 MB
export const TEN_MINUTES_MS = 10 * 60 * 1000;

export const ALLOWED_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/mp4',
  'audio/ogg',
  'audio/wav',
  'audio/x-wav',
  'audio/mpeg',
  'audio/mp3',
  'audio/aac',
  'audio/x-m4a',
  'audio/3gpp',
]);

export const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

export class TtlCache<T> {
  private readonly store = new Map<string, { value: T; expiresAt: number }>();
  private readonly ttlMs: number;
  private readonly maxItems: number;

  constructor(ttlMs = TEN_MINUTES_MS, maxItems = 200) {
    this.ttlMs = ttlMs;
    this.maxItems = maxItems;
  }

  get(key: string): T | null {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    // Refresh LRU order
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    }
    this.store.set(key, {
      value,
      expiresAt: Date.now() + this.ttlMs,
    });
    if (this.store.size > this.maxItems) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey) {
        this.store.delete(oldestKey);
      }
    }
  }
}

export function hashRequestParts(parts: Array<string | number | boolean | null | undefined>): string {
  const hash = crypto.createHash('sha256');
  for (const part of parts) {
    hash.update(String(part ?? ''));
    hash.update('\u0000');
  }
  return hash.digest('hex');
}

export function createGeminiClient(apiKey: string, timeoutMs = 15000): GoogleGenAI {
  // Gemini rejects manual request deadlines shorter than 10 seconds.
  const safeTimeoutMs = Math.max(10000, timeoutMs);
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      timeout: safeTimeoutMs,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getErrorTextUpper(err: unknown): string {
  const name = err instanceof Error ? err.name : '';
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return `${name} ${msg}`.toUpperCase();
}

export function isTimeoutError(err: unknown): boolean {
  const upper = getErrorTextUpper(err);
  return (
    upper.includes('TIMEOUT') ||
    upper.includes('TIMED OUT') ||
    upper.includes('ETIMEDOUT') ||
    upper.includes('ABORT') ||
    upper.includes('DEADLINE_EXCEEDED') ||
    upper.includes('504')
  );
}

export function isRateLimitOrBusyError(err: unknown): boolean {
  const upper = getErrorTextUpper(err);
  return (
    upper.includes('429') ||
    upper.includes('RESOURCE_EXHAUSTED') ||
    upper.includes('TOO_MANY_REQUESTS') ||
    upper.includes('QUOTA') ||
    upper.includes('RATE_LIMIT') ||
    upper.includes('503') ||
    upper.includes('UNAVAILABLE') ||
    upper.includes('OVERLOADED') ||
    isTimeoutError(err)
  );
}

function isRetryableGeminiError(err: unknown): boolean {
  const upper = getErrorTextUpper(err);
  return (
    isRateLimitOrBusyError(err) ||
    isModelUnavailableError(err) ||
    upper.includes('ECONNRESET') ||
    upper.includes('FETCH FAILED') ||
    upper.includes('INTERNAL') ||
    upper.includes('500')
  );
}

export function isModelUnavailableError(err: unknown): boolean {
  const upper = getErrorTextUpper(err);
  return (
    upper.includes('404') ||
    upper.includes('NOT_FOUND') ||
    upper.includes('NOT FOUND') ||
    upper.includes('NO LONGER AVAILABLE')
  );
}

function isFatalAuthError(err: unknown): boolean {
  const upper = getErrorTextUpper(err);
  return (
    upper.includes('API_KEY_INVALID') ||
    upper.includes('API KEY NOT VALID') ||
    upper.includes('PERMISSION_DENIED') ||
    upper.includes('UNAUTHENTICATED')
  );
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Ordered model preference lists. If a model is overloaded (503/429) or retired (404),
 * the client automatically fails over to the next model in the list. This keeps the app
 * working even when a single Gemini model experiences a demand spike.
 */
export const MODEL_CHAINS = {
  // Vision + reasoning + bilingual writing (Crop Doctor, Advisor).
  smart: [
    'gemini-3.5-flash-lite',
    'gemini-flash-lite-latest',
    'gemini-3.6-flash',
    'gemini-4-hydrogen',
    'gemini-3.8-flash',
    'gemini-3.1-flash-lite',
    'gemini-3.5-flash',
  ],
  // Light routing / checking / fast chat.
  fast: [
    'gemini-3.5-flash-lite',
    'gemini-flash-lite-latest',
    'gemini-3.6-flash',
    'gemini-3.1-flash-lite',
    'gemini-3.5-flash',
  ],
  // Audio transcription.
  transcribe: ['gemini-3.5-transcribe', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'],
  // Urdu text-to-speech.
  tts: ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts', 'gemini-3.1-flash-tts-preview'],
  // Real-time voice (WebSocket).
  live: ['gemini-3.8-live', 'gemini-4-live', 'gemini-3.1-flash-live-preview'],
} as const;

export interface RetryOptions {
  onRetry?: (attempt: number, delayMs: number, err: unknown) => void;
  onFallback?: (fallbackModel: string) => void;
  onModelUsed?: (model: string) => void;
  fallbackModel?: string;
  modelChain?: readonly string[];
  maxAttemptsPerModel?: number;
}

const MODEL_COOLDOWN_MS = 3 * 60 * 1000;
const modelCooldownUntil = new Map<string, number>();

export function isModelInCooldown(model: string): boolean {
  const until = modelCooldownUntil.get(model);
  if (!until) return false;
  if (Date.now() > until) {
    modelCooldownUntil.delete(model);
    return false;
  }
  return true;
}

export function markModelCooldown(model: string, durationMs = MODEL_COOLDOWN_MS): void {
  modelCooldownUntil.set(model, Date.now() + durationMs);
}

function supportsThinking(model: string): boolean {
  return /^gemini-4-/.test(model) || /-pro/.test(model);
}

function paramsForModel(
  params: GenerateContentParameters,
  model: string
): GenerateContentParameters {
  const nextConfig = params.config ? { ...params.config } : undefined;
  if (nextConfig && 'thinkingConfig' in nextConfig && !supportsThinking(model)) {
    delete nextConfig.thinkingConfig;
  }
  return {
    ...params,
    model,
    config: nextConfig,
  };
}

function buildModelChain(primary: string, options?: RetryOptions): string[] {
  const candidates = [
    primary,
    ...(options?.modelChain ?? []),
    ...(options?.fallbackModel ? [options.fallbackModel] : []),
  ];
  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const candidate of candidates) {
    if (candidate && !seen.has(candidate)) {
      seen.add(candidate);
      deduped.push(candidate);
    }
  }
  if (deduped.length === 0) return [primary];
  const healthy = deduped.filter((model) => !isModelInCooldown(model));
  return healthy.length > 0 ? healthy : deduped;
}

export interface TrackedGeminiResult {
  response: GenerateContentResponse;
  modelUsed: string;
  fallbackUsed: boolean;
}

/**
 * Runs ai.models.generateContent across an ordered chain of models. Overloaded or retired
 * models are marked with a cooldown and skipped for subsequent calls, so the app quickly
 * settles on a model that is actually serving traffic.
 */
export async function generateContentWithMeta(
  ai: GoogleGenAI,
  params: GenerateContentParameters,
  options?: RetryOptions
): Promise<TrackedGeminiResult> {
  const chain = buildModelChain(params.model, options);
  const attemptsPerModel = Math.max(1, options?.maxAttemptsPerModel ?? 2);
  let lastError: unknown;

  for (let index = 0; index < chain.length; index++) {
    const model = chain[index];
    const isPrimary = model === params.model;
    const modelParams = paramsForModel(params, model);
    let modelError: unknown;

    for (let attempt = 0; attempt < attemptsPerModel; attempt++) {
      const attemptStart = Date.now();
      try {
        const response = await ai.models.generateContent(modelParams);
        const durationMs = Date.now() - attemptStart;
        if (durationMs > 4000) {
          console.warn('[gemini] slow model response', { model, attempt: attempt + 1, durationMs });
        }
        options?.onModelUsed?.(model);
        return {
          response,
          modelUsed: model,
          fallbackUsed: !isPrimary,
        };
      } catch (err) {
        modelError = err;
        console.warn('[gemini] model failed', {
          model,
          attempt: attempt + 1,
          durationMs: Date.now() - attemptStart,
          error: (err instanceof Error ? err.message : String(err)).slice(0, 200),
        });

        if (isFatalAuthError(err)) {
          throw err;
        }
        // A retired/unknown model (404) or an unsupported config for this model:
        // move to the next model instead of retrying the same one.
        if (isModelUnavailableError(err) || getErrorTextUpper(err).includes('INVALID_ARGUMENT')) {
          break;
        }
        if (!isRetryableGeminiError(err)) {
          break;
        }
        if (attempt + 1 < attemptsPerModel) {
          const delayMs = isTimeoutError(err) ? 300 : 500;
          options?.onRetry?.(attempt + 1, delayMs, err);
          await sleepMs(delayMs);
        }
      }
    }

    lastError = modelError;
    if (
      modelError &&
      (isRateLimitOrBusyError(modelError) || isModelUnavailableError(modelError))
    ) {
      markModelCooldown(model);
    }
    const nextModel = chain[index + 1];
    if (nextModel) {
      options?.onFallback?.(nextModel);
    }
  }

  throw lastError ?? new Error('UNAVAILABLE: No Gemini model responded. Please try again.');
}

export async function generateContentWithRetry(
  ai: GoogleGenAI,
  params: GenerateContentParameters,
  options?: RetryOptions
): Promise<GenerateContentResponse> {
  const { response } = await generateContentWithMeta(ai, params, options);
  return response;
}

export function normalizeMime(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.split(';')[0].trim().toLowerCase();
}

export function stripBase64Prefix(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  const commaIdx = trimmed.indexOf(',');
  if (trimmed.startsWith('data:') && commaIdx !== -1) {
    return trimmed.slice(commaIdx + 1);
  }
  return trimmed;
}

export function estimateDecodedBytes(base64: string): number {
  return Math.floor((base64.length * 3) / 4);
}
