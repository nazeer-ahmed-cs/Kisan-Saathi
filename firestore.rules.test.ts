/**
 * Security Rules Specification Verification Harness for Kisan Saathi.
 * Verifies all "Dirty Dozen" payloads against /consultations/{consultationId}.
 */

export const DIRTY_DOZEN_PAYLOADS = [
  {
    name: '1. Unauthenticated Create',
    auth: null,
    docId: 'c1',
    data: { userId: 'farmer-1' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '2. Unverified Email Create',
    auth: { uid: 'farmer-1', token: { email_verified: false } },
    docId: 'c2',
    data: { userId: 'farmer-1' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '3. Identity Spoofing',
    auth: { uid: 'farmer-1', token: { email_verified: true } },
    docId: 'c3',
    data: { userId: 'other-farmer' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '4. Ghost Field Injection',
    auth: { uid: 'farmer-1', token: { email_verified: true } },
    docId: 'c4',
    data: { userId: 'farmer-1', isAdmin: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '5. Missing Required Field',
    auth: { uid: 'farmer-1', token: { email_verified: true } },
    docId: 'c5',
    data: { userId: 'farmer-1', questionUrdu: 'سوال' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '6. Oversized String Poisoning',
    auth: { uid: 'farmer-1', token: { email_verified: true } },
    docId: 'c6',
    data: { userId: 'farmer-1', diagnosisUrdu: 'ا'.repeat(4001) },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '7. Path Variable Poisoning',
    auth: { uid: 'farmer-1', token: { email_verified: true } },
    docId: 'bad$id!123',
    data: { userId: 'farmer-1' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '8. Invalid Confidence Enum',
    auth: { uid: 'farmer-1', token: { email_verified: true } },
    docId: 'c8',
    data: { userId: 'farmer-1', confidenceLevel: 'certain' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '9. Out-of-Range Confidence Percent',
    auth: { uid: 'farmer-1', token: { email_verified: true } },
    docId: 'c9',
    data: { userId: 'farmer-1', confidencePercent: 105 },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '10. Forged Client Timestamp',
    auth: { uid: 'farmer-1', token: { email_verified: true } },
    docId: 'c10',
    data: { userId: 'farmer-1', createdAt: new Date('2020-01-01T00:00:00Z') },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '11. Cross-User Read / Delete',
    auth: { uid: 'farmer-1', token: { email_verified: true } },
    docId: 'c11',
    existingOwner: 'farmer-2',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '12. Unbounded or Non-String Array',
    auth: { uid: 'farmer-1', token: { email_verified: true } },
    docId: 'c12',
    data: { userId: 'farmer-1', treatmentSteps: [123] },
    expected: 'PERMISSION_DENIED',
  },
];
