import { ThinkingLevel, Type } from '@google/genai';
import {
  ALLOWED_AUDIO_MIMES,
  ALLOWED_IMAGE_MIMES,
  MAX_MEDIA_BYTES,
  createGeminiClient,
  estimateDecodedBytes,
  generateContentWithMeta,
  normalizeMime,
  stripBase64Prefix,
  type RetryOptions,
} from './geminiClient.ts';

export type ProblemType = 'disease' | 'pest' | 'nutrient' | 'unknown';

export interface CropDoctorInput {
  apiKey: string;
  audioBase64?: unknown;
  audioMimeType?: unknown;
  imageBase64?: unknown;
  imageMimeType?: unknown;
  textQuestion?: unknown;
  cropGuess?: string;
  retryOptions?: RetryOptions;
}

export interface CropDoctorResult {
  question: string;
  crop: string;
  problem: string;
  type: ProblemType;
  confidence: number;
  symptoms_seen: string[];
  recommended_actions: string[];
  needs_expert: boolean;
}

export interface CropDoctorAgentOutput {
  result: CropDoctorResult;
  modelUsed: string;
  fallbackUsed: boolean;
}

export class AgentValidationError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

const SUPPORTED_CROPS = ['Wheat', 'Cotton', 'Rice', 'Mango'] as const;

const CROP_DOCTOR_INSTRUCTION = `You are the "cropDoctor" specialist agent for Kisan Saathi, helping Pakistani farmers in clear, simple English.

SUPPORTED CROPS (STRICT):
You ONLY diagnose problems for these 4 crops:
- Wheat
- Cotton
- Rice
- Mango

STRICT RULES:
1. Understand the farmer's question from their voice note (which may be in English, Urdu, or Punjabi/Sindhi accents) and/or written text, and inspect the attached crop photo if present.
2. If the crop is NOT one of Wheat, Cotton, Rice, or Mango, OR if the photo is blurry, dark, too far away, or does not clearly show plant symptoms (and text/audio alone isn't enough to identify a clear supported crop issue):
   - Do NOT guess.
   - Set "needs_expert": true.
   - Set "type": "unknown".
   - Set "confidence" low (between 0.1 and 0.4).
   - Explain clearly in "problem" that either the crop is unsupported (only Wheat, Cotton, Rice, and Mango are supported) or the photo is unclear, and advise showing the field to a local agriculture officer.
3. NEVER give pesticide dosages, dilution rates, spray volumes, or brand-specific chemical application rates (e.g., never mention ml/acre, g/L, kg/ha, spoons, or specific chemical dosages).
   - Instead, ONLY name the general category/type of treatment (for example: "fungicide treatment", "targeted insect control", "fungal blight management", "balanced nitrogen management", "field sanitation") AND explicitly instruct the farmer in "recommended_actions" to confirm the exact product and safe dosage with a local agriculture officer.
4. Keep "confidence" as a decimal number strictly between 0 and 1 (e.g., 0.85 for 85%).
5. "symptoms_seen" must list concise visual or reported symptoms observed (2 to 5 items).
6. "recommended_actions" must list practical, safe next steps in plain English (2 to 5 items), always ending with consulting a local agriculture officer before applying any chemical treatment.
7. Set "needs_expert": true whenever confidence < 0.6, the photo is unclear, symptoms are ambiguous, or the crop is not Wheat, Cotton, Rice, or Mango.`;

function normalizeSupportedCrop(rawCrop: unknown): { crop: string; supported: boolean } {
  if (typeof rawCrop !== 'string') return { crop: 'Unknown', supported: false };
  const lower = rawCrop.trim().toLowerCase();
  if (lower.includes('wheat') || lower.includes('gandum')) return { crop: 'Wheat', supported: true };
  if (lower.includes('cotton') || lower.includes('kapas')) return { crop: 'Cotton', supported: true };
  if (lower.includes('rice') || lower.includes('paddy') || lower.includes('chawal')) {
    return { crop: 'Rice', supported: true };
  }
  if (lower.includes('mango') || lower.includes('aam')) return { crop: 'Mango', supported: true };
  return {
    crop: rawCrop.trim().slice(0, 80) || 'Unsupported Crop',
    supported: false,
  };
}

function normalizeProblemType(rawType: unknown): ProblemType {
  if (rawType === 'disease' || rawType === 'pest' || rawType === 'nutrient' || rawType === 'unknown') {
    return rawType;
  }
  return 'unknown';
}

export async function runCropDoctorAgent(input: CropDoctorInput): Promise<CropDoctorAgentOutput> {
  const cleanAudio = stripBase64Prefix(input.audioBase64);
  const audioMime = normalizeMime(input.audioMimeType);
  const cleanImage = stripBase64Prefix(input.imageBase64);
  const imageMime = normalizeMime(input.imageMimeType);
  const textQuestion =
    typeof input.textQuestion === 'string' ? input.textQuestion.trim().slice(0, 1500) : '';

  if (!cleanAudio && !cleanImage && !textQuestion) {
    throw new AgentValidationError(
      'Please record a voice note, upload a crop photo, or type your question.',
      400
    );
  }

  const parts: Array<{ inlineData: { mimeType: string; data: string } } | { text: string }> = [];

  if (cleanAudio) {
    if (!ALLOWED_AUDIO_MIMES.has(audioMime)) {
      throw new AgentValidationError(`Unsupported audio format (${audioMime || 'unknown'}).`, 400);
    }
    if (estimateDecodedBytes(cleanAudio) > MAX_MEDIA_BYTES) {
      throw new AgentValidationError('Voice note is too large. Please record a shorter message.', 400);
    }
    parts.push({ inlineData: { mimeType: audioMime, data: cleanAudio } });
  }

  if (cleanImage) {
    if (!ALLOWED_IMAGE_MIMES.has(imageMime)) {
      throw new AgentValidationError(`Unsupported image format (${imageMime || 'unknown'}).`, 400);
    }
    if (estimateDecodedBytes(cleanImage) > MAX_MEDIA_BYTES) {
      throw new AgentValidationError('Image must be smaller than 8 MB.', 400);
    }
    parts.push({ inlineData: { mimeType: imageMime, data: cleanImage } });
  }

  const promptLines = [
    `Supported crops are strictly: ${SUPPORTED_CROPS.join(', ')}.`,
    'Analyze the crop photo and farmer question, and return the structured cropDoctor JSON.',
  ];
  if (textQuestion) {
    promptLines.push(`Farmer written question: ${textQuestion}`);
  }
  if (input.cropGuess && input.cropGuess !== 'Unknown') {
    promptLines.push(`Router crop hint (verify against photo/text): ${input.cropGuess}`);
  }
  if (!cleanImage) {
    promptLines.push(
      'No photo was provided. Only diagnose if the crop is clearly one of Wheat, Cotton, Rice, or Mango and the symptoms are clear; otherwise set needs_expert: true and type: "unknown".'
    );
  }
  if (!cleanAudio && !textQuestion) {
    promptLines.push(
      'Only a photo was provided. Summarize what the farmer is asking about in "question" in plain English.'
    );
  }

  parts.push({ text: promptLines.join('\n') });

  const ai = createGeminiClient(input.apiKey);
  const { response, modelUsed, fallbackUsed } = await generateContentWithMeta(
    ai,
    {
      model: 'gemini-4-hydrogen',
      contents: { parts },
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        systemInstruction: CROP_DOCTOR_INSTRUCTION,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            question: {
              type: Type.STRING,
              description: 'Clear English summary of the farmer question.',
            },
            crop: {
              type: Type.STRING,
              description: 'Identified crop (Wheat, Cotton, Rice, Mango, or Unsupported/Unknown).',
            },
            problem: {
              type: Type.STRING,
              description: 'Concise diagnosis of the crop problem in simple English, or why expert review is needed.',
            },
            type: {
              type: Type.STRING,
              description: 'Must be one of: disease, pest, nutrient, unknown.',
            },
            confidence: {
              type: Type.NUMBER,
              description: 'Confidence score from 0 to 1 (for example 0.82).',
            },
            symptoms_seen: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Visual or reported symptoms observed.',
            },
            recommended_actions: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Safe treatment types and actions without pesticide dosages, always advising confirmation with a local agriculture officer.',
            },
            needs_expert: {
              type: Type.BOOLEAN,
              description: 'True if photo is unclear, crop is unsupported, or local agriculture officer inspection is needed.',
            },
          },
          required: [
            'question',
            'crop',
            'problem',
            'type',
            'confidence',
            'symptoms_seen',
            'recommended_actions',
            'needs_expert',
          ],
        },
      },
    },
    {
      ...input.retryOptions,
      fallbackModel: 'gemini-3.1-flash-lite',
    }
  );

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new AgentValidationError('No diagnosis response was received from Gemini. Please try again.', 502);
  }

  let parsed: Partial<CropDoctorResult>;
  try {
    parsed = JSON.parse(rawText) as Partial<CropDoctorResult>;
  } catch {
    throw new AgentValidationError('Could not parse the diagnosis response. Please try again.', 502);
  }

  const { crop, supported } = normalizeSupportedCrop(parsed.crop);
  let problemType = normalizeProblemType(parsed.type);
  let confidence =
    typeof parsed.confidence === 'number' && Number.isFinite(parsed.confidence)
      ? Math.max(0, Math.min(1, Number(parsed.confidence.toFixed(2))))
      : 0.4;

  let needsExpert = Boolean(parsed.needs_expert) || !supported || problemType === 'unknown' || confidence < 0.55;

  if (!supported) {
    problemType = 'unknown';
    confidence = Math.min(confidence, 0.35);
    needsExpert = true;
  }

  const symptoms_seen = Array.isArray(parsed.symptoms_seen)
    ? parsed.symptoms_seen
        .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        .map((s) => s.trim().slice(0, 300))
        .slice(0, 8)
    : [];

  const recommended_actions = Array.isArray(parsed.recommended_actions)
    ? parsed.recommended_actions
        .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        .map((s) => s.trim().slice(0, 480))
        .slice(0, 8)
    : [];

  const hasOfficerReminder = recommended_actions.some((step) =>
    step.toLowerCase().includes('agriculture officer') ||
    step.toLowerCase().includes('extension officer')
  );
  if (!hasOfficerReminder) {
    recommended_actions.push(
      'Confirm the exact treatment product and safe dosage with your local agriculture officer before applying anything.'
    );
  }

  const problemText =
    typeof parsed.problem === 'string' && parsed.problem.trim()
      ? parsed.problem.trim().slice(0, 2000)
      : !supported
        ? `Currently only Wheat, Cotton, Rice, and Mango are supported (${crop} detected). Please consult a local agriculture officer.`
        : 'The crop photo or description is unclear. Please consult a local agriculture officer for an in-field inspection.';

  return {
    result: {
      question:
        typeof parsed.question === 'string' && parsed.question.trim()
          ? parsed.question.trim().slice(0, 1950)
          : textQuestion || 'Crop photo and voice inquiry',
      crop,
      problem: problemText,
      type: problemType,
      confidence,
      symptoms_seen:
        symptoms_seen.length > 0
          ? symptoms_seen
          : ['Unable to confirm clear symptoms from the submitted input.'],
      recommended_actions,
      needs_expert: needsExpert,
    },
    modelUsed,
    fallbackUsed,
  };
}
