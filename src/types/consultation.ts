export type ProblemType = 'disease' | 'pest' | 'nutrient' | 'unknown';

export interface AgentTraceStep {
  agent: string;
  model_used: string;
  input_summary: string;
  output_summary: string;
  duration_ms: number;
  fallback_used: boolean;
}

export interface CropDoctorDiagnosis {
  question: string;
  crop: string;
  problem: string;
  type: ProblemType;
  confidence: number; // 0 to 1
  symptoms_seen: string[];
  recommended_actions: string[];
  needs_expert: boolean;
  supported?: boolean;
  fallbackUsed?: boolean;
}

export interface DiagnosisResponse {
  question: string;
  crop: string;
  problem: string;
  type: ProblemType;
  confidence: number; // 0 to 1
  symptoms_seen: string[];
  recommended_actions: string[];
  needs_expert: boolean;
  whatIsWrongUrdu: string;
  whatToDoUrdu: string;
  whenToDoUrdu: string;
  finalReplyUrdu: string;
  whatIsWrongEnglish?: string;
  whatToDoEnglish?: string;
  whenToDoEnglish?: string;
  finalReplyEnglish?: string;
  checkerApproved?: boolean;
  checkerRewritten: boolean;
  checkerIssues: string[];
  correctedReply?: string;
  agentsCalled: string[];
  agentTrace: AgentTraceStep[];
  totalDurationMs: number;
  cropDoctorResult: CropDoctorDiagnosis | null;
  cropDoctorFallbackUsed?: boolean;
  cropUnsupported?: boolean;
  cached?: boolean;
}

export interface ConsultationInputMeta {
  hasPhoto: boolean;
  hasAudio: boolean;
  audioDurationSec: number;
}

export interface SavedConsultation extends ConsultationInputMeta {
  id: string;
  userId: string;
  question: string;
  finalReplyUrdu: string;
  finalReplyEnglish?: string;
  crop: string;
  problem: string;
  type: ProblemType;
  confidence: number;
  symptoms_seen: string[];
  recommended_actions: string[];
  needs_expert: boolean;
  agentsCalled: string[];
  agentTrace: AgentTraceStep[];
  diagnosisJson: string;
  photoThumbnail?: string;
  createdAtMs: number;
  localOnly?: boolean;
}

/**
 * Volumetric bounds synchronized with firebase-blueprint.json and firestore.rules.
 * Keep diagnosisJson/photoThumbnail small to stay well under Firestore's 1 MiB doc limit.
 */
export const FIELD_LIMITS = {
  userIdMax: 128,
  questionMax: 2000,
  finalReplyUrduMax: 4000,
  finalReplyEnglishMax: 4000,
  cropMax: 100,
  problemMax: 2500,
  symptomsMaxCount: 10,
  symptomMaxLength: 350,
  actionsMaxCount: 10,
  actionMaxLength: 500,
  agentsCalledMaxCount: 10,
  agentNameMaxLength: 60,
  agentTraceMaxCount: 12,
  agentTraceJsonMax: 12000,
  diagnosisJsonMax: 20000,
  photoThumbnailMax: 140000,
  audioDurationMaxSec: 300,
} as const;
