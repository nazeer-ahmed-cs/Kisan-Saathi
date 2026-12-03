import { Modality, type LiveServerMessage } from '@google/genai';
import {
  MODEL_CHAINS,
  createGeminiClient,
  isModelInCooldown,
  isRateLimitOrBusyError,
  markModelCooldown,
} from './geminiClient.js';

const LIVE_VOICE_SYSTEM_INSTRUCTION = `You are "Kisan Saathi" (کسان ساتھی), a friendly, practical agricultural voice advisor for Pakistani farmers.
Always speak in clear, simple Urdu (آسان اردو) in short sentences by default (or switch to English if the farmer explicitly asks). Give concise, helpful spoken advice especially for Wheat, Cotton, Rice, and Mango farming in Pakistan.
Never give specific pesticide dosages; only name the type of treatment and advise confirming exact dosages with a local agriculture officer.`;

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

  const config = {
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
