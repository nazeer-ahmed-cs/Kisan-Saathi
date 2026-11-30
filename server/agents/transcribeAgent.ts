import { ThinkingLevel } from '@google/genai';
import {
  ALLOWED_AUDIO_MIMES,
  MAX_MEDIA_BYTES,
  createGeminiClient,
  estimateDecodedBytes,
  generateContentWithRetry,
  normalizeMime,
  stripBase64Prefix,
} from './geminiClient.ts';
import { AgentValidationError } from './cropDoctor.ts';

export async function runTranscribeAgent(params: {
  apiKey: string;
  audioBase64?: unknown;
  audioMimeType?: unknown;
  textQuestion?: unknown;
  hasPhoto: boolean;
}): Promise<{ transcribedQuestion: string; usedAudio: boolean }> {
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
    ? `Listen to the farmer's voice note (which may be in Urdu, Punjabi, Sindhi, or English) and combine it with their written note ("${textQuestion}"). Output a single clear transcription/summary of what the farmer is asking in plain English.`
    : `Listen carefully to the farmer's voice note (which may be in Urdu, Punjabi, Sindhi, or English). Transcribe and translate the core question accurately into clear, concise English.`;

  const response = await generateContentWithRetry(ai, {
    model: 'gemini-4-hydrogen',
    contents: {
      parts: [
        { inlineData: { mimeType: audioMime, data: cleanAudio } },
        { text: promptText },
      ],
    },
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      systemInstruction:
        'You transcribe and clarify Pakistani farmer voice notes accurately without adding extra advice. Return only the clear question text.',
    },
  });

  const transcribed = (response.text ?? '').trim().slice(0, 1950);
  return {
    transcribedQuestion:
      transcribed || textQuestion || 'Farmer sent a voice message about their crop.',
    usedAudio: true,
  };
}
