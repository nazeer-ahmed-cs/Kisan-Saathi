import {
  ALLOWED_AUDIO_MIMES,
  MAX_MEDIA_BYTES,
  createGeminiClient,
  estimateDecodedBytes,
  generateContentWithMeta,
  normalizeMime,
  stripBase64Prefix,
  type RetryOptions,
} from './geminiClient.ts';
import { AgentValidationError } from './cropDoctor.ts';

export interface TranscribeAgentOutput {
  transcribedQuestion: string;
  usedAudio: boolean;
  modelUsed: string;
  fallbackUsed: boolean;
}

export async function runTranscribeAgent(params: {
  apiKey: string;
  audioBase64?: unknown;
  audioMimeType?: unknown;
  textQuestion?: unknown;
  hasPhoto: boolean;
  retryOptions?: RetryOptions;
}): Promise<TranscribeAgentOutput> {
  const cleanAudio = stripBase64Prefix(params.audioBase64);
  const audioMime = normalizeMime(params.audioMimeType);
  const textQuestion =
    typeof params.textQuestion === 'string' ? params.textQuestion.trim().slice(0, 1500) : '';

  if (!cleanAudio && !textQuestion && !params.hasPhoto) {
    throw new AgentValidationError(
      'Please record a voice note, upload a crop photo, or type your question.',
      400
    );
  }

  if (!cleanAudio) {
    return {
      transcribedQuestion:
        textQuestion || 'Farmer uploaded a crop photo asking what is wrong with the crop.',
      usedAudio: false,
      modelUsed: 'none (text-input)',
      fallbackUsed: false,
    };
  }

  if (!ALLOWED_AUDIO_MIMES.has(audioMime)) {
    throw new AgentValidationError(`Unsupported audio format (${audioMime || 'unknown'}).`, 400);
  }
  if (estimateDecodedBytes(cleanAudio) > MAX_MEDIA_BYTES) {
    throw new AgentValidationError('Voice note is too large. Please record a shorter message.', 400);
  }

  const ai = createGeminiClient(params.apiKey);
  const promptText = textQuestion
    ? `Transcribe and clarify this Pakistani farmer voice note (which may be in Urdu, Punjabi, Sindhi, or English) and combine it with their written note ("${textQuestion}"). Output only one clear summary of what the farmer is asking in plain English without adding extra advice.`
    : 'Transcribe and translate this Pakistani farmer voice note (which may be in Urdu, Punjabi, Sindhi, or English) accurately into a concise, clear question in plain English without adding extra advice.';

  const { response, modelUsed, fallbackUsed } = await generateContentWithMeta(
    ai,
    {
      model: 'gemini-3.5-transcribe',
      contents: {
        parts: [
          { inlineData: { mimeType: audioMime, data: cleanAudio } },
          { text: promptText },
        ],
      },
    },
    {
      ...params.retryOptions,
      fallbackModel: 'gemini-3.1-flash-lite',
    }
  );

  const transcribed = (response.text ?? '').trim().slice(0, 1950);
  return {
    transcribedQuestion:
      transcribed || textQuestion || 'Farmer sent a voice message about their crop.',
    usedAudio: true,
    modelUsed,
    fallbackUsed,
  };
}
