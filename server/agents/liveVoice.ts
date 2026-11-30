import { Modality, type LiveServerMessage } from '@google/genai';
import { createGeminiClient } from './geminiClient.ts';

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

  return ai.live.connect({
    model: 'gemini-3.8-live',
    config: {
      responseModalities: [Modality.AUDIO],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: 'Zephyr' },
        },
      },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      systemInstruction: LIVE_VOICE_SYSTEM_INSTRUCTION,
    },
    callbacks: {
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
    },
  });
}
