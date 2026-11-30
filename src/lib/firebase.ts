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
  type ConfidenceLevel,
  type ConsultationInputMeta,
  type DiagnosisResponse,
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

function sanitizeConfidenceLevel(value: string): ConfidenceLevel {
  if (value === 'high' || value === 'medium' || value === 'low') {
    return value;
  }
  return 'medium';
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

  const safeSteps = (Array.isArray(diagnosis.treatmentSteps) ? diagnosis.treatmentSteps : [])
    .map((step) => clampString(step, FIELD_LIMITS.treatmentStepMaxLength))
    .filter((step) => step.length > 0)
    .slice(0, FIELD_LIMITS.treatmentStepsMaxCount);

  if (safeSteps.length === 0) {
    safeSteps.push('Consult your local agricultural extension officer.');
  }

  const level = sanitizeConfidenceLevel(diagnosis.confidenceLevel);
  const labelFallback =
    level === 'high'
      ? 'High Confidence'
      : level === 'low'
        ? 'Low Confidence'
        : 'Medium Confidence';

  const safePercent = Math.max(
    0,
    Math.min(100, Math.round(Number(diagnosis.confidencePercent) || 0))
  );
  const safeDuration = Math.max(
    0,
    Math.min(
      FIELD_LIMITS.audioDurationMaxSec,
      Math.round(Number(meta.audioDurationSec) || 0)
    )
  );

  const payload = {
    userId: safeUserId,
    questionUrdu: clampString(
      diagnosis.questionUrdu,
      FIELD_LIMITS.questionUrduMax,
      'Crop problem inquiry'
    ),
    cropType: clampString(diagnosis.cropType, FIELD_LIMITS.cropTypeMax, 'Crop'),
    photoSummaryUrdu: clampString(
      diagnosis.photoSummaryUrdu,
      FIELD_LIMITS.photoSummaryUrduMax,
      ''
    ),
    diagnosisUrdu: clampString(
      diagnosis.diagnosisUrdu,
      FIELD_LIMITS.diagnosisUrduMax,
      'Crop inspection completed.'
    ),
    treatmentSteps: safeSteps,
    confidenceLevel: level,
    confidenceLabelUrdu: clampString(
      diagnosis.confidenceLabelUrdu,
      FIELD_LIMITS.confidenceLabelUrduMax,
      labelFallback
    ),
    confidencePercent: safePercent,
    warningUrdu: clampString(diagnosis.warningUrdu, FIELD_LIMITS.warningUrduMax, ''),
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
  const q = query(
    collection(db, path),
    where('userId', '==', userId),
    limit(50)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: SavedConsultation[] = snapshot.docs.map((docSnap) => {
        const data = docSnap.data();
        const ts = data.createdAt as Timestamp | null | undefined;
        const createdAtMs = ts && typeof ts.toMillis === 'function' ? ts.toMillis() : Date.now();
        return {
          id: docSnap.id,
          userId: String(data.userId ?? ''),
          questionUrdu: String(data.questionUrdu ?? ''),
          cropType: String(data.cropType ?? 'فصل'),
          photoSummaryUrdu: String(data.photoSummaryUrdu ?? ''),
          diagnosisUrdu: String(data.diagnosisUrdu ?? ''),
          treatmentSteps: Array.isArray(data.treatmentSteps)
            ? data.treatmentSteps.map((s) => String(s))
            : [],
          confidenceLevel: sanitizeConfidenceLevel(String(data.confidenceLevel ?? 'medium')),
          confidenceLabelUrdu: String(data.confidenceLabelUrdu ?? 'درمیانہ یقین'),
          confidencePercent: Number(data.confidencePercent ?? 70),
          warningUrdu: String(data.warningUrdu ?? ''),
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
