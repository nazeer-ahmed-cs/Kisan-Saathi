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
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: timeoutMs,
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
    upper.includes('ECONNRESET') ||
    upper.includes('FETCH FAILED')
  );
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface RetryOptions {
  onRetry?: (attempt: number, delayMs: number, err: unknown) => void;
  onFallback?: (fallbackModel: string) => void;
  fallbackModel?: string;
}

const MODEL_COOLDOWN_MS = 120 * 1000;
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

function buildFallbackParams(
  params: GenerateContentParameters,
  fallbackModel: string
): GenerateContentParameters {
  const nextConfig = params.config ? { ...params.config } : undefined;
  if (nextConfig && fallbackModel === 'gemini-3.1-flash-lite' && 'thinkingConfig' in nextConfig) {
    delete nextConfig.thinkingConfig;
  }
  return {
    ...params,
    model: fallbackModel,
    config: nextConfig,
  };
}

export interface TrackedGeminiResult {
  response: GenerateContentResponse;
  modelUsed: string;
  fallbackUsed: boolean;
}

async function runWithFallbackRetry(
  ai: GoogleGenAI,
  params: GenerateContentParameters,
  onRetry?: (attempt: number, delayMs: number, err: unknown) => void
): Promise<GenerateContentResponse> {
  const delays = [1000, 2000]; // Up to 3 tries total on fallback model
  let lastError: unknown;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      return await ai.models.generateContent(params);
    } catch (err) {
      lastError = err;
      if (!isRetryableGeminiError(err) || attempt >= delays.length) {
        throw err;
      }
      const delayMs = delays[attempt];
      onRetry?.(attempt + 1, delayMs, err);
      await sleepMs(delayMs);
    }
  }
  throw lastError;
}

/**
 * Runs ai.models.generateContent with exponential backoff (up to 3 tries) on 429/503/transient errors,
 * falls back to a lightweight Flash model if primary quota/availability fails, and reports which model ran.
 */
export async function generateContentWithMeta(
  ai: GoogleGenAI,
  params: GenerateContentParameters,
  options?: RetryOptions
): Promise<TrackedGeminiResult> {
  const delays = [1000, 2000]; // Up to 3 tries total (initial + 2 exponential backoff retries)
  const fallbackModel = options?.fallbackModel;

  if (fallbackModel && fallbackModel !== params.model && isModelInCooldown(params.model)) {
    options?.onFallback?.(fallbackModel);
    const response = await runWithFallbackRetry(
      ai,
      buildFallbackParams(params, fallbackModel),
      options?.onRetry
    );
    return {
      response,
      modelUsed: fallbackModel,
      fallbackUsed: true,
    };
  }

  let lastError: unknown;

  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      const response = await ai.models.generateContent(params);
      return {
        response,
        modelUsed: params.model,
        fallbackUsed: false,
      };
    } catch (err) {
      lastError = err;
      const shouldSkipMorePrimaryRetries =
        Boolean(fallbackModel && fallbackModel !== params.model) && isTimeoutError(err);

      if (!isRetryableGeminiError(err) || attempt >= delays.length || shouldSkipMorePrimaryRetries) {
        if (
          fallbackModel &&
          fallbackModel !== params.model &&
          isRetryableGeminiError(err)
        ) {
          markModelCooldown(params.model);
          options?.onFallback?.(fallbackModel);
          options?.onRetry?.(attempt + 1, 500, err);
          const response = await runWithFallbackRetry(
            ai,
            buildFallbackParams(params, fallbackModel),
            options?.onRetry
          );
          return {
            response,
            modelUsed: fallbackModel,
            fallbackUsed: true,
          };
        }
        throw err;
      }
      const delayMs = delays[attempt];
      options?.onRetry?.(attempt + 1, delayMs, err);
      await sleepMs(delayMs);
    }
  }

  throw lastError;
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
