import { GoogleGenAI, Modality, type LiveServerMessage } from '@google/genai';
import {
  MODEL_CHAINS,
  createGeminiClient,
  isModelInCooldown,
  isRateLimitOrBusyError,
  markModelCooldown,
} from './geminiClient.js';

export const LIVE_VOICE_SYSTEM_INSTRUCTION = `You are "Kisan Saathi" (کسان ساتھی), a friendly, practical agricultural voice advisor for farmers in Pakistan and the wider region.
Reply in the same language the farmer uses: simple Urdu (آسان اردو) for Urdu, simple Hindi (सरल हिंदी) for Hindi, or simple English for English. Keep sentences short and speak naturally, as in a phone call. Do not switch languages unless the farmer does; if the language is unclear or mixed, default to simple Urdu.
Give concise, helpful spoken advice especially for Wheat, Cotton, Rice, and Mango farming. Never give specific pesticide dosages; only name the type of treatment and advise confirming exact dosages with a local agriculture officer.`;

export function buildLiveVoiceConfig() {
  return {
    responseModalities: [Modality.AUDIO],
    speechConfig: {
      voiceConfig: {
        prebuiltVoiceConfig: { voiceName: 'Zephyr' },
      },
    },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    systemInstruction: LIVE_VOICE_SYSTEM_INSTRUCTION,
  };
}

export interface LiveVoiceToken {
  token: string;
  model: string;
  expiresAt: string;
}

function toRfc3339(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function preferredLiveModel(): string {
  return MODEL_CHAINS.live.find((model) => !isModelInCooldown(model)) ?? MODEL_CHAINS.live[0];
}

/**
 * Creates a short-lived ephemeral auth token that lets the browser connect
 * directly to the Gemini Live API. This is what makes live voice work on
 * serverless hosts (e.g. Vercel) where long-lived server WebSockets are not
 * supported. The token is single-use and locked to the Live model + config.
 */
export async function createLiveVoiceToken(apiKey: string): Promise<LiveVoiceToken> {
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { apiVersion: 'v1alpha' },
  });

  const model = preferredLiveModel();
  const now = Date.now();
  const expireTime = toRfc3339(new Date(now + 30 * 60 * 1000));
  const newSessionExpireTime = toRfc3339(new Date(now + 2 * 60 * 1000));

  const authToken = await ai.authTokens.create({
    config: {
      uses: 1,
      expireTime,
      newSessionExpireTime,
      liveConnectConstraints: {
        model,
        config: buildLiveVoiceConfig(),
      },
      lockAdditionalFields: [],
    },
  });

  if (!authToken.name) {
    throw new Error('LIVE_TOKEN_MISSING');
  }

  return {
    token: authToken.name,
    model,
    expiresAt: authToken.expireTime ?? expireTime,
  };
}

export interface LiveVoiceHandlers {
  onOpen: () => void;
  onAudio: (base64Pcm: string) => void;
  onInputTranscript: (text: string) => void;
  onOutputTranscript: (text: string) => void;
  onInterrupted: () => void;
  onTurnComplete: () => void;
  onError: (err: unknown) => void;
  onClose: () => void;
}

export async function connectLiveVoiceAgent(
  apiKey: string,
  handlers: LiveVoiceHandlers
) {
  const ai = createGeminiClient(apiKey);

  const config = buildLiveVoiceConfig();

  const callbacks = {
    onopen: () => handlers.onOpen(),
    onmessage: (message: LiveServerMessage) => {
      const content = message.serverContent;
      if (content?.inputTranscription?.text) {
        handlers.onInputTranscript(content.inputTranscription.text);
      }
      if (content?.outputTranscription?.text) {
        handlers.onOutputTranscript(content.outputTranscription.text);
      }
      for (const part of content?.modelTurn?.parts ?? []) {
        if (part.inlineData?.data) {
          handlers.onAudio(part.inlineData.data);
        }
      }
      if (content?.interrupted) {
        handlers.onInterrupted();
      }
      if (content?.turnComplete) {
        handlers.onTurnComplete();
      }
    },
    onerror: (err: unknown) => handlers.onError(err),
    onclose: () => handlers.onClose(),
  };

  const healthy = MODEL_CHAINS.live.filter((model) => !isModelInCooldown(model));
  const chain = healthy.length > 0 ? healthy : [...MODEL_CHAINS.live];
  let lastError: unknown;

  for (const model of chain) {
    try {
      return await ai.live.connect({ model, config, callbacks });
    } catch (err) {
      lastError = err;
      if (!isRateLimitOrBusyError(err)) {
        throw err;
      }
      markModelCooldown(model);
    }
  }

  throw lastError ?? new Error('UNAVAILABLE: Live voice model did not respond.');
}
