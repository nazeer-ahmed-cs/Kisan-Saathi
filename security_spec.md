# Kisan Saathi Security Specification

## 1. Data Invariants
1. **Strict Ownership**: Every document in `/consultations/{consultationId}` belongs to a single verified Firebase user (`userId == request.auth.uid`). No user may read, list, create, update, or delete another user's consultations.
2. **Verified Identity**: All reads and writes require `request.auth != null` and `request.auth.token.email_verified == true`.
3. **Path Variable Hardening**: `consultationId` must match `^[a-zA-Z0-9_-]+$` and be at most 128 characters.
4. **Strict Schema & Bounds**: Documents must contain exact allowlisted keys (`hasAll` + `hasOnly`), bounded string lengths, bounded `treatmentSteps` array (`size() >= 1 && size() <= 10` with first element type check), bounded `confidencePercent` (`0..100`), bounded `audioDurationSec` (`0..300`), and server-enforced `createdAt == request.time`.
5. **No Binary Media in Firestore**: Images and audio blobs are never stored in Firestore documents; only metadata (`hasPhoto`, `hasAudio`, `audioDurationSec`, `photoSummaryUrdu`) is persisted.
6. **Immutability**: Once created, consultations are immutable snapshots of a diagnosis (only deletion by the owner is permitted; updates are denied or strictly disallowed).

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated Create**: Create `/consultations/c1` with `auth = null`.
2. **Unverified Email Create**: Create `/consultations/c2` with `email_verified = false`.
3. **Identity Spoofing**: Create `/consultations/c3` with `userId = "other-uid"` while signed in as `"farmer-1"`.
4. **Shadow / Ghost Field Injection**: Create `/consultations/c4` with all valid fields plus `"isAdmin": true`.
5. **Missing Required Field**: Create `/consultations/c5` omitting `"diagnosisUrdu"`.
6. **Oversized Diagnosis String (Denial of Wallet)**: Create `/consultations/c6` with `diagnosisUrdu` length `5000` (> `4000`).
7. **Invalid Path Variable (ID Poisoning)**: Create `/consultations/bad$id/..` or a 200-char `consultationId`.
8. **Invalid Confidence Enum**: Create `/consultations/c8` with `confidenceLevel = "guaranteed"`.
9. **Out-of-Range Confidence Percent**: Create `/consultations/c9` with `confidencePercent = 150`.
10. **Forged Timestamp**: Create `/consultations/c10` with a client-supplied past timestamp instead of `request.time`.
11. **Cross-User Read / List**: Read or list `/consultations` belonging to `"farmer-2"` while signed in as `"farmer-1"`.
12. **Unbounded or Non-String Array**: Create `/consultations/c12` with `treatmentSteps` having 15 items or non-string element `[123]`.
