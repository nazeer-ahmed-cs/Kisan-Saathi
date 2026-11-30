import { GoogleGenAI, type GenerateContentParameters, type GenerateContentResponse } from '@google/genai';

export const MAX_MEDIA_BYTES = 8 * 1024 * 1024; // 8 MB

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

export function createGeminiClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isTransientUpstreamError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('UNAVAILABLE') ||
    msg.includes('"code":503') ||
    msg.includes('503') ||
    msg.includes('DEADLINE_EXCEEDED') ||
    msg.includes('ECONNRESET') ||
    msg.includes('ETIMEDOUT')
  );
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function generateContentWithRetry(
  ai: GoogleGenAI,
  params: GenerateContentParameters
): Promise<GenerateContentResponse> {
  const delays = [500, 1200];
  let lastError: unknown;

  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      return await ai.models.generateContent(params);
    } catch (err) {
      lastError = err;
      if (!isTransientUpstreamError(err)) {
        throw err;
      }
      if (attempt < delays.length) {
        await sleepMs(delays[attempt]);
      }
    }
  }

  // If gemini-4-hydrogen remains temporarily overloaded (503), fall back to gemini-3.1-flash-lite
  if (params.model === 'gemini-4-hydrogen' && isTransientUpstreamError(lastError)) {
    return await ai.models.generateContent({
      ...params,
      model: 'gemini-3.1-flash-lite',
    });
  }

  throw lastError;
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
