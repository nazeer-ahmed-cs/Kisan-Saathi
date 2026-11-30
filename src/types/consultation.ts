export type ProblemType = 'disease' | 'pest' | 'nutrient' | 'unknown';

export interface DiagnosisResponse {
  question: string;
  crop: string;
  problem: string;
  type: ProblemType;
  confidence: number; // 0 to 1
  symptoms_seen: string[];
  recommended_actions: string[];
  needs_expert: boolean;
}

export interface ConsultationInputMeta {
  hasPhoto: boolean;
  hasAudio: boolean;
  audioDurationSec: number;
}

export interface SavedConsultation extends DiagnosisResponse, ConsultationInputMeta {
  id: string;
  userId: string;
  createdAtMs: number;
}

/**
 * Volumetric bounds synchronized strictly with firebase-blueprint.json and firestore.rules
 */
export const FIELD_LIMITS = {
  userIdMax: 128,
  questionMax: 2000,
  cropMax: 100,
  problemMax: 2500,
  symptomsMaxCount: 10,
  symptomMaxLength: 350,
  actionsMaxCount: 10,
  actionMaxLength: 500,
  audioDurationMaxSec: 300,
} as const;
