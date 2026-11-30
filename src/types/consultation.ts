export type ConfidenceLevel = 'high' | 'medium' | 'low';

export interface DiagnosisResponse {
  questionUrdu: string;
  cropType: string;
  photoSummaryUrdu: string;
  diagnosisUrdu: string;
  treatmentSteps: string[];
  confidenceLevel: ConfidenceLevel;
  confidenceLabelUrdu: string;
  confidencePercent: number;
  warningUrdu: string;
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
  questionUrduMax: 2000,
  cropTypeMax: 100,
  photoSummaryUrduMax: 1000,
  diagnosisUrduMax: 4000,
  treatmentStepsMaxCount: 10,
  treatmentStepMaxLength: 500,
  confidenceLabelUrduMax: 60,
  warningUrduMax: 1000,
  audioDurationMaxSec: 300,
} as const;
