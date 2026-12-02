import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  linkWithPopup,
  signInAnonymously,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getFirestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  where,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import firebaseAppletConfig from '../../firebase-applet-config.json';
import {
  FIELD_LIMITS,
  type AgentTraceStep,
  type ConsultationInputMeta,
  type DiagnosisResponse,
  type ProblemType,
  type SavedConsultation,
} from '../types/consultation';

function readEnv(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : fallback;
}

const measurementId = readEnv(
  import.meta.env.VITE_FIREBASE_MEASUREMENT_ID,
  firebaseAppletConfig.measurementId
);

const firebaseConfig = {
  apiKey: readEnv(import.meta.env.VITE_FIREBASE_API_KEY, firebaseAppletConfig.apiKey),
  authDomain: readEnv(import.meta.env.VITE_FIREBASE_AUTH_DOMAIN, firebaseAppletConfig.authDomain),
  projectId: readEnv(import.meta.env.VITE_FIREBASE_PROJECT_ID, firebaseAppletConfig.projectId),
  storageBucket: readEnv(
    import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
    firebaseAppletConfig.storageBucket
  ),
  messagingSenderId: readEnv(
    import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    firebaseAppletConfig.messagingSenderId
  ),
  appId: readEnv(import.meta.env.VITE_FIREBASE_APP_ID, firebaseAppletConfig.appId),
  ...(measurementId ? { measurementId } : {}),
};

const firestoreDatabaseId = readEnv(
  import.meta.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID,
  firebaseAppletConfig.firestoreDatabaseId
);

const app = initializeApp(firebaseConfig);
export const db = firestoreDatabaseId ? getFirestore(app, firestoreDatabaseId) : getFirestore(app);
export const auth = getAuth(app);

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  void errInfo;
  throw new Error('FIRESTORE_OPERATION_FAILED');
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
}
  }
}
void testConnection();

export async function ensureAnonymousAuth(): Promise<User> {
  if (auth.currentUser) return auth.currentUser;
  const credential = await signInAnonymously(auth);
  return credential.user;
}

export async function signInWithGoogle(): Promise<User> {
  const current = auth.currentUser;
  if (current?.isAnonymous) {
    try {
      const linked = await linkWithPopup(current, googleProvider);
      return linked.user;
    } catch (error) {
      const code = (error as { code?: string })?.code;
      if (code === 'auth/credential-already-in-use') {
        const credential = await signInWithPopup(auth, googleProvider);
        return credential.user;
      }
      throw error;
    }
  }
  const credential = await signInWithPopup(auth, googleProvider);
  return credential.user;
}

export async function signOutFarmer(): Promise<void> {
  await signOut(auth);
}

function sanitizeProblemType(value: string): ProblemType {
  if (value === 'disease' || value === 'pest' || value === 'nutrient' || value === 'unknown') {
    return value;
  }
  return 'unknown';
}

function clampString(value: unknown, maxLen: number, fallback = ''): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLen);
}

function sanitizeTrace(trace: unknown): AgentTraceStep[] {
  if (!Array.isArray(trace)) return [];
  return trace.slice(0, FIELD_LIMITS.agentTraceMaxCount).map((step) => {
    const s = (step || {}) as Record<string, unknown>;
    return {
      agent: clampString(s.agent, FIELD_LIMITS.agentNameMaxLength, 'unknown'),
      model_used: clampString(s.model_used, 120, 'unknown'),
      input_summary: clampString(s.input_summary, 500, 'unknown'),
      output_summary: clampString(s.output_summary, 500, 'unknown'),
      duration_ms: Math.max(0, Math.round(Number(s.duration_ms) || 0)),
      fallback_used: Boolean(s.fallback_used),
    };
  });
}

function boundedJson(value: unknown, maxLen: number): string {
  try {
    const json = JSON.stringify(value) ?? '{}';
    return json.length <= maxLen ? json : json.slice(0, maxLen);
  } catch {
    return '{}';
  }
}

export async function createPhotoThumbnail(
  dataUrl: string,
  maxBytes = FIELD_LIMITS.photoThumbnailMax
): Promise<string | undefined> {
  if (!dataUrl || typeof document === 'undefined') return undefined;
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('thumbnail-load-failed'));
    image.src = dataUrl;
  });

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;

  let width = img.width || 1;
  let height = img.height || 1;
  const maxDim = 320;
  if (width > height && width > maxDim) {
    height = Math.round((height * maxDim) / width);
    width = maxDim;
  } else if (height > maxDim) {
    width = Math.round((width * maxDim) / height);
    height = maxDim;
  }

  for (let scale = 1; scale >= 0.35; scale -= 0.15) {
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    for (let quality = 0.72; quality >= 0.35; quality -= 0.1) {
      const out = canvas.toDataURL('image/jpeg', quality);
      if (out.length <= maxBytes) return out;
    }
  }
  return undefined;
}

export async function saveConsultationToFirestore(
  userId: string,
  diagnosis: DiagnosisResponse,
  meta: ConsultationInputMeta & { photoThumbnail?: string }
): Promise<string> {
  const path = 'consultations';
  const safeUserId = clampString(userId, FIELD_LIMITS.userIdMax);
  if (!safeUserId || !/^[a-zA-Z0-9_-]+$/.test(safeUserId)) {
    throw new Error('Invalid user identity.');
  }

  const safeSymptoms = (Array.isArray(diagnosis.symptoms_seen) ? diagnosis.symptoms_seen : [])
    .map((s) => clampString(s, FIELD_LIMITS.symptomMaxLength))
    .filter((s) => s.length > 0)
    .slice(0, FIELD_LIMITS.symptomsMaxCount);

  const safeActions = (
    Array.isArray(diagnosis.recommended_actions) ? diagnosis.recommended_actions : []
  )
    .map((a) => clampString(a, FIELD_LIMITS.actionMaxLength))
    .filter((a) => a.length > 0)
    .slice(0, FIELD_LIMITS.actionsMaxCount);

  if (safeActions.length === 0) {
    safeActions.push('Consult your local agriculture officer for field inspection.');
  }

  const safeAgents = (Array.isArray(diagnosis.agentsCalled) ? diagnosis.agentsCalled : [])
    .map((a) => clampString(a, FIELD_LIMITS.agentNameMaxLength))
    .filter((a) => a.length > 0)
    .slice(0, FIELD_LIMITS.agentsCalledMaxCount);

  if (safeAgents.length === 0) {
    safeAgents.push('router', 'advisor', 'checker');
  }

  const rawConf = Number(diagnosis.confidence);
  const safeConfidence = Number.isFinite(rawConf)
    ? Math.max(0, Math.min(1, Number(rawConf.toFixed(2))))
    : 0.4;

  const safeDuration = Math.max(
    0,
    Math.min(FIELD_LIMITS.audioDurationMaxSec, Math.round(Number(meta.audioDurationSec) || 0))
  );

  const agentTrace = sanitizeTrace(diagnosis.agentTrace);
  const trace = agentTrace.length > 0
    ? agentTrace
    : [{ agent: 'system', model_used: 'none', input_summary: 'No trace', output_summary: 'No trace', duration_ms: 0, fallback_used: false }];

  const diagnosisJson = boundedJson(
    {
      crop: clampString(diagnosis.crop, FIELD_LIMITS.cropMax, 'General'),
      problem: clampString(diagnosis.problem, FIELD_LIMITS.problemMax, 'unknown'),
      type: sanitizeProblemType(diagnosis.type),
      confidence: safeConfidence,
      symptoms_seen: safeSymptoms,
      recommended_actions: safeActions,
      needs_expert: Boolean(diagnosis.needs_expert),
      finalReplyUrdu: clampString(diagnosis.finalReplyUrdu, 1500, 'unknown'),
      finalReplyEnglish: clampString(diagnosis.finalReplyEnglish, 1500, ''),
      checkerApproved: diagnosis.checkerApproved,
      checkerIssues: (diagnosis.checkerIssues || []).slice(0, 5),
      correctedReply: clampString(diagnosis.correctedReply, 1500, ''),
      agentsCalled: safeAgents,
      totalDurationMs: Math.max(0, Math.round(Number(diagnosis.totalDurationMs) || 0)),
    },
    FIELD_LIMITS.diagnosisJsonMax
  );
  const agentTraceJson = boundedJson(trace, FIELD_LIMITS.agentTraceJsonMax);
  const photoThumbnail = clampString(meta.photoThumbnail, FIELD_LIMITS.photoThumbnailMax);

  const payload: Record<string, unknown> = {
    userId: safeUserId,
    question: clampString(diagnosis.question, FIELD_LIMITS.questionMax, 'Farm inquiry'),
    finalReplyUrdu: clampString(
      diagnosis.finalReplyUrdu,
      FIELD_LIMITS.finalReplyUrduMax,
      'مشورہ دستیاب نہیں ہے۔'
    ),
    finalReplyEnglish: clampString(diagnosis.finalReplyEnglish, FIELD_LIMITS.finalReplyEnglishMax, 'unknown'),
    crop: clampString(diagnosis.crop, FIELD_LIMITS.cropMax, 'General'),
    problem: clampString(
      diagnosis.problem,
      FIELD_LIMITS.problemMax,
      'Further field inspection is recommended.'
    ),
    type: sanitizeProblemType(diagnosis.type),
    confidence: safeConfidence,
    symptoms_seen: safeSymptoms,
    recommended_actions: safeActions,
    needs_expert: Boolean(diagnosis.needs_expert),
    agentsCalled: safeAgents,
    hasPhoto: Boolean(meta.hasPhoto),
    hasAudio: Boolean(meta.hasAudio),
    audioDurationSec: Math.round(safeDuration),
    createdAt: serverTimestamp(),
    diagnosisJson,
    agentTraceJson,
    trace,
  };

  if (photoThumbnail) payload.photoThumbnail = photoThumbnail;

  const debugPayload = { ...payload };
  delete debugPayload.photoThumbnail;
  delete debugPayload.diagnosisJson;
  delete debugPayload.agentTraceJson;
  console.warn('[consultations:create] payload', debugPayload);

  try {
    const docRef = await addDoc(collection(db, path), payload);
    return docRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export function subscribeToConsultations(
  userId: string,
  onData: (items: SavedConsultation[]) => void,
  onError: (error: Error) => void
): Unsubscribe {
  const path = 'consultations';
  const q = query(
    collection(db, path),
    where('userId', '==', userId),
    orderBy('createdAt', 'desc'),
    limit(50)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: SavedConsultation[] = snapshot.docs.map((docSnap) => {
        const data = docSnap.data();
        const ts = data.createdAt as Timestamp | null | undefined;
        const createdAtMs = ts && typeof ts.toMillis === 'function' ? ts.toMillis() : Date.now();
        const rawConf = Number(data.confidence ?? 0.5);
        let agentTrace: AgentTraceStep[] = [];
        if (typeof data.agentTraceJson === 'string') {
          try {
            agentTrace = sanitizeTrace(JSON.parse(data.agentTraceJson));
          } catch {
            agentTrace = [];
          }
        }
        return {
          id: docSnap.id,
          userId: String(data.userId ?? ''),
          question: String(data.question ?? ''),
          finalReplyUrdu: String(data.finalReplyUrdu ?? ''),
          finalReplyEnglish: typeof data.finalReplyEnglish === 'string' ? data.finalReplyEnglish : undefined,
          crop: String(data.crop ?? 'General'),
          problem: String(data.problem ?? ''),
          type: sanitizeProblemType(String(data.type ?? 'unknown')),
          confidence: Number.isFinite(rawConf) ? Math.max(0, Math.min(1, rawConf)) : 0.5,
          symptoms_seen: Array.isArray(data.symptoms_seen)
            ? data.symptoms_seen.map((s) => String(s))
            : [],
          recommended_actions: Array.isArray(data.recommended_actions)
            ? data.recommended_actions.map((a) => String(a))
            : [],
          needs_expert: Boolean(data.needs_expert),
          agentsCalled: Array.isArray(data.agentsCalled)
            ? data.agentsCalled.map((a) => String(a))
            : [],
          agentTrace,
          diagnosisJson: typeof data.diagnosisJson === 'string' ? data.diagnosisJson : '',
          photoThumbnail: typeof data.photoThumbnail === 'string' ? data.photoThumbnail : undefined,
          hasPhoto: Boolean(data.hasPhoto),
          hasAudio: Boolean(data.hasAudio),
          audioDurationSec: Number(data.audioDurationSec ?? 0),
          createdAtMs,
        };
      });

      items.sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function deleteConsultationFromFirestore(consultationId: string): Promise<void> {
  const path = `consultations/${consultationId}`;
  try {
    await deleteDoc(doc(db, 'consultations', consultationId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
