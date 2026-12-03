import { ThinkingLevel, Type } from '@google/genai';
import {
  ALLOWED_AUDIO_MIMES,
  ALLOWED_IMAGE_MIMES,
  MAX_MEDIA_BYTES,
  MODEL_CHAINS,
  createGeminiClient,
  estimateDecodedBytes,
  generateContentWithRetry,
  normalizeMime,
  stripBase64Prefix,
  type RetryOptions,
} from './geminiClient.js';

export type ProblemType = 'disease' | 'pest' | 'nutrient' | 'unknown';

export interface CropDoctorInput {
  apiKey: string;
  audioBase64?: unknown;
  audioMimeType?: unknown;
  imageBase64?: unknown;
  imageMimeType?: unknown;
  textQuestion?: unknown;
  retryOptions?: RetryOptions;
  fallbackUsedRef?: { value: boolean };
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
  supported: boolean;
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

CROP IDENTIFICATION VS DIAGNOSIS (IMPORTANT):
- First try to identify the crop. Use leaf shape, stem, tillers, field/water context, fruit, and any visible plant parts.
  * Rice: long, narrow, grass-like leaves; often puddled or flooded field; panicles/tillers may be visible.
  * Wheat: long, narrow leaves in a dry field; ears/awns may be visible.
  * Cotton: broad, lobed leaves; bolls or squares may be visible.
  * Mango: long, leathery, dark-green leaves on a tree; fruit may be visible.
- If you can reasonably identify the crop as one of the four, set "crop" to that crop and "supported": true, EVEN IF the disease symptoms are unclear or the photo is only a close-up of leaves. Do NOT set supported=false just because the disease is uncertain.
- If the crop is Rice, Wheat, Cotton, or Mango but the symptoms are unclear, set "type": "unknown", confidence between 0.25 and 0.5, "needs_expert": true, describe what you can see, and ask for a closer daylight photo of the affected leaf.
- Only set "crop": "Outside Supported Crops" and "supported": false when the image is truly not a plant, is clearly a different crop, or the crop cannot be identified even with these visual cues. Then set "type": "unknown", confidence between 0.1 and 0.4, "needs_expert": true, and explain the limitation in "problem".
- Never invent a disease you cannot see. But do not refuse to name the crop when the visual evidence is reasonably consistent with one of the four supported crops.
2. If the crop is clearly NOT one of Wheat, Cotton, Rice, or Mango, OR the image is not a plant at all:
   - Do NOT guess.
   - Set "crop": "Outside Supported Crops" and "supported": false.
   - Set "needs_expert": true.
   - Set "type": "unknown".
   - Set "confidence" low (between 0.1 and 0.4).
   - Explain clearly in "problem" that only Wheat, Cotton, Rice, and Mango are supported, and advise showing the field to a local agriculture officer.
3. NEVER give pesticide dosages, dilution rates, spray volumes, or brand-specific chemical application rates (e.g., never mention ml/acre, g/L, kg/ha, spoons, or specific chemical dosages).
   - Instead, ONLY name the general category/type of treatment (for example: "fungicide treatment", "targeted insect control", "fungal blight management", "balanced nitrogen management", "field sanitation") AND explicitly instruct the farmer in "recommended_actions" to confirm the exact product and safe dosage with a local agriculture officer.
4. Keep "confidence" as a decimal number strictly between 0 and 1 (e.g., 0.85 for 85%).
5. "symptoms_seen" must list concise visual or reported symptoms observed (2 to 5 items).
6. "recommended_actions" must list practical, safe next steps in plain English (2 to 5 items), always ending with consulting a local agriculture officer before applying any chemical treatment.
7. Set "needs_expert": true whenever confidence < 0.6, the photo is unclear, symptoms are ambiguous, or the crop is not Wheat, Cotton, Rice, or Mango.`;

function normalizeSupportedCrop(rawCrop: unknown): { crop: string; supported: boolean } {
  if (typeof rawCrop !== 'string') return { crop: 'Outside Supported Crops', supported: false };
  const trimmed = rawCrop.trim();
  const lower = trimmed.toLowerCase();
  if (lower.includes('wheat') || lower.includes('gandum') || lower.includes('triticum') || lower.includes('گندم')) return { crop: 'Wheat', supported: true };
  if (lower.includes('cotton') || lower.includes('kapas') || lower.includes('gossypium') || lower.includes('کپاس')) return { crop: 'Cotton', supported: true };
  if (
    lower.includes('rice') ||
    lower.includes('paddy') ||
    lower.includes('chawal') ||
    lower.includes('dhan') ||
    lower.includes('dhaan') ||
    lower.includes('oryza') ||
    lower.includes('دھان') ||
    lower.includes('چاول')
  ) {
    return { crop: 'Rice', supported: true };
  }
  if (lower.includes('mango') || lower.includes('aam') || lower.includes('mangifera') || lower.includes('آم')) return { crop: 'Mango', supported: true };

  if (
    !trimmed ||
    lower === 'unknown' ||
    lower === 'unsupported' ||
    lower === 'unsupported crop' ||
    lower === 'unsupported/unknown' ||
    lower === 'other' ||
    lower === 'none' ||
    lower === 'n/a'
  ) {
    return { crop: 'Outside Supported Crops', supported: false };
  }

  return {
    crop: trimmed.slice(0, 80),
    supported: false,
  };
}

function normalizeProblemType(rawType: unknown): ProblemType {
  if (rawType === 'disease' || rawType === 'pest' || rawType === 'nutrient' || rawType === 'unknown') {
    return rawType;
  }
  return 'unknown';
}

export async function runCropDoctorAgent(input: CropDoctorInput): Promise<CropDoctorResult> {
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

  const ai = createGeminiClient(input.apiKey, 18000);
  const response = await generateContentWithRetry(
    ai,
    {
      model: MODEL_CHAINS.smart[0],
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
      modelChain: MODEL_CHAINS.smart.slice(1),
      maxAttemptsPerModel: 1,
      onFallback: (fallbackModel) => {
        input.retryOptions?.onFallback?.(fallbackModel);
        if (input.fallbackUsedRef) input.fallbackUsedRef.value = true;
      },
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

  const hasOfficerReminder = recommended_actions.some(
    (step) =>
      step.toLowerCase().includes('agriculture officer') ||
      step.toLowerCase().includes('extension officer')
  );
  if (!supported) {
    const hasRetakeTip = recommended_actions.some(
      (step) =>
        step.toLowerCase().includes('daylight') || step.toLowerCase().includes('affected leaf')
    );
    if (!hasRetakeTip) {
      recommended_actions.unshift(
        'If your crop is Wheat, Cotton, Rice, or Mango, retake a sharp photo in daylight close to the affected leaf.'
      );
    }
  }
  if (!hasOfficerReminder) {
    recommended_actions.push(
      'Consult your local agriculture officer for field inspection and exact treatment guidance.'
    );
  }

  const problemText = !supported
    ? `Kisan Saathi currently supports Wheat, Cotton, Rice, and Mango only${
        crop !== 'Outside Supported Crops' ? ` (${crop} detected)` : ''
      }. If you are checking one of those crops, retake the photo in daylight close to the affected leaf or consult a local agriculture officer.`
    : typeof parsed.problem === 'string' && parsed.problem.trim()
      ? parsed.problem.trim().slice(0, 2000)
      : 'The crop photo or description is unclear. Please retake the photo in daylight close to the affected leaf and consult a local agriculture officer.';

  return {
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
        : ['Unable to confirm symptoms of Wheat, Cotton, Rice, or Mango from the submitted input.'],
    recommended_actions: recommended_actions.slice(0, 8),
    needs_expert: needsExpert,
    supported,
    fallbackUsed: Boolean(input.fallbackUsedRef?.value),
  };
}

/**
 * Deterministic, offline-safe crop triage used only when every Gemini vision model is
 * temporarily unavailable. It never pretends to see a photo; it reasons from the farmer's
 * words so the farmer still gets safe, structured guidance instead of a "server busy" error.
 */
export function buildLocalCropDoctorFallback(
  question: string,
  hasPhoto: boolean
): CropDoctorResult {
  const lower = question.toLowerCase();
  const hasAny = (words: string[]) => words.some((word) => lower.includes(word));

  let crop = 'Outside Supported Crops';
  let supported = false;
  if (hasAny(['wheat', 'gandum', 'گندم'])) {
    crop = 'Wheat';
    supported = true;
  } else if (hasAny(['cotton', 'kapas', 'کپاس'])) {
    crop = 'Cotton';
    supported = true;
  } else if (hasAny(['rice', 'paddy', 'chawal', 'دھان', 'چاول'])) {
    crop = 'Rice';
    supported = true;
  } else if (hasAny(['mango', 'aam', 'آم'])) {
    crop = 'Mango';
    supported = true;
  }

  const symptoms: string[] = [];
  let type: ProblemType = 'unknown';
  let problem = '';

  if (hasAny(['yellow', 'peela', 'peele', 'زرد', 'پیلا', 'پیلے'])) {
    symptoms.push('Yellowing or pale leaves reported');
    type = 'nutrient';
  }
  if (hasAny(['spot', 'dhabba', 'dhabbay', 'دھبے', 'دھبا'])) {
    symptoms.push('Spots on leaves reported');
    type = 'disease';
  }
  if (hasAny(['rust', 'blight', 'fungus', 'fungal', 'mildew', 'rot', 'زنگ', 'سڑن'])) {
    symptoms.push('Possible fungal disease reported');
    type = 'disease';
  }
  if (hasAny(['insect', 'pest', 'worm', 'keera', 'keere', 'kida', 'کیڑ', 'کیڑے'])) {
    symptoms.push('Possible insect or pest damage reported');
    type = 'pest';
  }
  if (hasAny(['wilt', 'murjha', 'murjhay', 'مرجھا'])) {
    symptoms.push('Wilting reported');
    type = 'disease';
  }
  if (hasAny(['hole', 'holes', 'cut', 'سوراخ'])) {
    symptoms.push('Holes or chewing damage reported');
    type = 'pest';
  }
  if (symptoms.length === 0 && hasPhoto) {
    symptoms.push('Crop photo submitted but could not be analysed automatically');
  }
  if (symptoms.length === 0) {
    symptoms.push('Farmer reported a crop concern');
  }

  if (supported) {
    const typeLabel =
      type === 'pest'
        ? 'pest or insect damage'
        : type === 'nutrient'
          ? 'nutrient deficiency or leaf yellowing'
          : type === 'disease'
            ? 'fungal or bacterial leaf problem'
            : 'crop health problem';
    problem = `Possible ${typeLabel} in ${crop}. This is a preliminary triage because live AI vision was busy, so confirm with a local agriculture officer.`;
  } else {
    problem =
      'Kisan Saathi currently supports Wheat, Cotton, Rice, and Mango only, and could not clearly identify a supported crop from this request. If you are checking one of those crops, retake a sharp photo in daylight close to the affected leaf or consult a local agriculture officer.';
  }

  return {
    question: question.trim() || 'Crop photo and voice inquiry',
    crop,
    problem,
    type,
    confidence: supported ? 0.45 : 0.3,
    symptoms_seen: symptoms.slice(0, 5),
    recommended_actions: supported
      ? [
          'Inspect several affected and healthy plants to estimate how much of the field is affected.',
          type === 'pest'
            ? 'Check under leaves and near stems for insects or eggs, and remove badly affected leaves.'
            : 'Remove badly affected leaves and avoid overhead watering so the problem does not spread.',
          'Keep a note of the crop stage, symptoms and weather before visiting your local agriculture officer.',
          'Consult your local agriculture officer to confirm the exact product and safe application method before any chemical treatment.',
        ]
      : [
          'Retake a sharp photo in daylight close to the affected leaf if your crop is Wheat, Cotton, Rice, or Mango.',
          'Consult your local agriculture officer for an in-person crop check.',
        ],
    needs_expert: true,
    supported,
    fallbackUsed: true,
  };
}
