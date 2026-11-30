import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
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
  query,
  serverTimestamp,
  where,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  FIELD_LIMITS,
  type ConsultationInputMeta,
  type DiagnosisResponse,
  type ProblemType,
  type SavedConsultation,
} from '../types/consultation';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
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
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export async function signInWithGoogle(): Promise<User> {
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

export async function saveConsultationToFirestore(
  userId: string,
  diagnosis: DiagnosisResponse,
  meta: ConsultationInputMeta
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

  const payload = {
    userId: safeUserId,
    question: clampString(diagnosis.question, FIELD_LIMITS.questionMax, 'Farm inquiry'),
    finalReplyUrdu: clampString(
      diagnosis.finalReplyUrdu,
      FIELD_LIMITS.finalReplyUrduMax,
      'آپ کے سوال کا جائزہ لے لیا گیا ہے۔'
    ),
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
    audioDurationSec: safeDuration,
    createdAt: serverTimestamp(),
  };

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
  const q = query(collection(db, path), where('userId', '==', userId), limit(50));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: SavedConsultation[] = snapshot.docs.map((docSnap) => {
        const data = docSnap.data();
        const ts = data.createdAt as Timestamp | null | undefined;
        const createdAtMs = ts && typeof ts.toMillis === 'function' ? ts.toMillis() : Date.now();
        const rawConf = Number(data.confidence ?? 0.5);
        return {
          id: docSnap.id,
          userId: String(data.userId ?? ''),
          question: String(data.question ?? ''),
          finalReplyUrdu: String(data.finalReplyUrdu ?? ''),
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
