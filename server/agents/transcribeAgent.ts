import {
  ALLOWED_AUDIO_MIMES,
  MAX_MEDIA_BYTES,
  MODEL_CHAINS,
  createGeminiClient,
  estimateDecodedBytes,
  generateContentWithRetry,
  normalizeMime,
  stripBase64Prefix,
  type RetryOptions,
} from './geminiClient.js';
import { AgentValidationError } from './cropDoctor.js';

export async function runTranscribeForDisplay(params: {
  apiKey: string;
  audioBase64: unknown;
  audioMimeType: unknown;
  retryOptions?: RetryOptions;
}): Promise<{ transcript: string }> {
  const cleanAudio = stripBase64Prefix(params.audioBase64);
  const audioMime = normalizeMime(params.audioMimeType);

  if (!cleanAudio) {
    throw new AgentValidationError('Please record a voice note first.', 400);
  }
  if (!ALLOWED_AUDIO_MIMES.has(audioMime)) {
    throw new AgentValidationError(`Unsupported audio format (${audioMime || 'unknown'}).`, 400);
  }
  if (estimateDecodedBytes(cleanAudio) > MAX_MEDIA_BYTES) {
    throw new AgentValidationError('Voice note is too large. Please record a shorter message.', 400);
  }

  const ai = createGeminiClient(params.apiKey, 18000);
  const response = await generateContentWithRetry(
    ai,
    {
      model: MODEL_CHAINS.transcribe[0],
      contents: {
        parts: [
          { inlineData: { mimeType: audioMime, data: cleanAudio } },
          {
            text:
              'Transcribe this farmer voice note exactly as spoken. If the speaker uses Urdu, write Urdu in Urdu script. If they use English, write English. If mixed, preserve the natural mix. Output only the transcript text, no extra words.',
          },
        ],
      },
    },
    {
      ...params.retryOptions,
      modelChain: MODEL_CHAINS.transcribe.slice(1),
      maxAttemptsPerModel: 1,
    }
  );

  const transcript = (response.text ?? '').trim().slice(0, 1950);
  if (!transcript) {
    throw new AgentValidationError('Could not transcribe the voice note. Please try again.', 502);
  }
  return { transcript };
}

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

  const ai = createGeminiClient(params.apiKey, 18000);
  const promptText = textQuestion
    ? `Transcribe and understand this Pakistani farmer voice note (Urdu or English; may include Punjabi/Sindhi accent) and combine it with their written note ("${textQuestion}"). Output only one clear summary of what the farmer is asking in simple English for internal routing, without adding extra advice.`
    : 'Transcribe and understand this Pakistani farmer voice note (Urdu or English; may include Punjabi/Sindhi accent). Output only one clear summary of what the farmer is asking in simple English for internal routing, without adding extra advice.';

  let fallbackUsed = false;
  try {
    const response = await generateContentWithRetry(
      ai,
      {
        model: MODEL_CHAINS.transcribe[0],
        contents: {
          parts: [
            { inlineData: { mimeType: audioMime, data: cleanAudio } },
            { text: promptText },
          ],
        },
      },
      {
        ...params.retryOptions,
        modelChain: MODEL_CHAINS.transcribe.slice(1),
        maxAttemptsPerModel: 1,
        onFallback: (m) => {
          fallbackUsed = true;
          params.retryOptions?.onFallback?.(m);
        },
      }
    );

    const transcribed = (response.text ?? '').trim().slice(0, 1950);
    return {
      transcribedQuestion:
        transcribed || textQuestion || 'Farmer sent a voice message about their crop.',
      usedAudio: true,
      modelUsed: fallbackUsed ? MODEL_CHAINS.transcribe[1] : MODEL_CHAINS.transcribe[0],
      fallbackUsed,
    };
  } catch (err) {
    // If the voice transcription service is temporarily unavailable but the farmer
    // also typed a question, keep the pipeline alive with the typed text.
    if (textQuestion) {
      return {
        transcribedQuestion: textQuestion,
        usedAudio: false,
        modelUsed: 'none (voice unavailable, used typed text)',
        fallbackUsed: true,
      };
    }
    throw err;
  }
}
