import { GoogleGenAI } from '@google/genai';
import crypto from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import { MODEL_CHAINS, generateContentWithRetry, type RetryOptions } from './geminiClient.js';
import { AgentValidationError } from './cropDoctor.js';

const DEFAULT_VOICE_NAME = 'Kore';
const MAX_TTS_CHARS = 3500;
const MEMORY_CACHE_MAX_ITEMS = 50;
const CACHE_DIR = process.env.VERCEL
  ? path.resolve('/tmp', '.tts-cache')
  : path.resolve(process.cwd(), '.tts-cache');

const memoryCache = new Map<string, string>();

export interface TtsAgentResult {
  audioBase64: string;
  mimeType: 'audio/wav';
  cached: boolean;
}

function getCacheKey(text: string, voiceName: string): string {
  return crypto.createHash('sha256').update(`${voiceName}:${text}`).digest('hex');
}

function setMemoryCache(key: string, audioBase64: string): void {
  if (memoryCache.has(key)) {
    memoryCache.delete(key);
  }
  memoryCache.set(key, audioBase64);
  if (memoryCache.size > MEMORY_CACHE_MAX_ITEMS) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey) {
      memoryCache.delete(oldestKey);
    }
  }
}

function resolveCacheFilePath(hashKey: string): string {
  if (!/^[a-f0-9]{64}$/.test(hashKey)) {
    throw new Error('Invalid TTS cache key.');
  }
  const resolved = path.resolve(CACHE_DIR, `${hashKey}.wav`);
  if (!resolved.startsWith(CACHE_DIR + path.sep)) {
    throw new Error('Invalid TTS cache file path.');
  }
  return resolved;
}

export async function runTtsAgent(params: {
  apiKey: string;
  text: unknown;
  retryOptions?: RetryOptions;
}): Promise<TtsAgentResult> {
  const cleanText =
    typeof params.text === 'string' ? params.text.trim().slice(0, MAX_TTS_CHARS) : '';

  if (!cleanText) {
    throw new AgentValidationError('No text provided for speech playback.', 400);
  }

  const cacheKey = getCacheKey(cleanText, DEFAULT_VOICE_NAME);

  // 1. Check in-memory LRU cache
  const memHit = memoryCache.get(cacheKey);
  if (memHit) {
    setMemoryCache(cacheKey, memHit);
    return {
      audioBase64: memHit,
      mimeType: 'audio/wav',
      cached: true,
    };
  }

  // 2. Check on-disk WAV cache
  const cacheFilePath = resolveCacheFilePath(cacheKey);
  try {
    const fileBuf = await fs.readFile(cacheFilePath);
    if (fileBuf.byteLength > 44) {
      const base64 = fileBuf.toString('base64');
      setMemoryCache(cacheKey, base64);
      return {
        audioBase64: base64,
        mimeType: 'audio/wav',
        cached: true,
      };
    }
  } catch {
    // Cache miss on disk
  }

  // 3. Generate speech via Gemini TTS (unary returns complete WAV file)
  const aiAlpha = new GoogleGenAI({
    apiKey: params.apiKey,
    apiVersion: 'v1alpha',
    httpOptions: {
      timeout: 25000,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const response = await generateContentWithRetry(
    aiAlpha,
    {
      model: MODEL_CHAINS.tts[0],
      contents: [
        {
          role: 'user',
          parts: [{ text: cleanText }],
        },
      ],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: DEFAULT_VOICE_NAME },
          },
        },
      },
    },
    {
      ...params.retryOptions,
      modelChain: MODEL_CHAINS.tts.slice(1),
    }
  );

  const parts = response.candidates?.[0]?.content?.parts ?? [];
  const audioPart = parts.find((p) => typeof p.inlineData?.data === 'string' && p.inlineData.data.length > 0);
  const audioBase64 = audioPart?.inlineData?.data;
  if (!audioBase64) {
    throw new AgentValidationError('Speech audio was not generated. Please try again.', 502);
  }

  // 4. Store in both memory LRU and disk cache for instant replays
  setMemoryCache(cacheKey, audioBase64);
  try {
    await fs.mkdir(CACHE_DIR, { recursive: true });
    await fs.writeFile(cacheFilePath, Buffer.from(audioBase64, 'base64'));
  } catch {
    // Non-fatal if disk cache write fails
  }

  return {
    audioBase64,
    mimeType: 'audio/wav',
    cached: false,
  };
}
