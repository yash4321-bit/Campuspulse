/**
 * CampusPulse Firestore Security Rules — Dirty Dozen & Positive Flow Specification
 *
 * Run against the Firebase Emulator Suite when testing locally with @firebase/rules-unit-testing:
 *   firebase emulators:exec --only firestore "npx tsx firestore.rules.test.ts"
 */
export interface DirtyDozenCase {
  id: number;
  name: string;
  collection: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED';
  payload: Record<string, unknown>;
}

export const DIRTY_DOZEN_PAYLOADS: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unverified Email Spoof Attack',
    collection: 'users/other_uid',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    payload: { auth: { uid: 'spoof_uid', email: 'yashkilladi@gmail.com', email_verified: false } },
  },
  {
    id: 2,
    name: 'Self-Escalation to ADMIN on User Profile Create',
    collection: 'users/student_uid_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: {
      uid: 'student_uid_1',
      name: 'Student One',
      email: 'student1@bietdvg.edu',
      role: 'ADMIN',
      organizerApproved: true,
      authProvider: 'google',
      isActive: true,
    },
  },
  {
    id: 3,
    name: 'Blanket User PII Read by Another Student',
    collection: 'users/student_uid_2',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    payload: { callerUid: 'student_uid_1', targetDoc: 'users/student_uid_2' },
  },
  {
    id: 4,
    name: 'Shadow Ghost Field Injection on Registration',
    collection: 'registrations/ev_5_student_uid_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: {
      registrationCode: 'CP-2026-SHADOW1',
      eventId: '5',
      userId: 'student_uid_1',
      status: 'CONFIRMED',
      paymentStatus: 'NOT_REQUIRED',
      isVipApproved: true,
    },
  },
  {
    id: 5,
    name: 'Paid Event Self-Confirmation Bypass',
    collection: 'registrations/ev_3_student_uid_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: {
      registrationCode: 'CP-2026-BYPASS',
      eventId: '3',
      eventType: 'PAID',
      registrationFee: 200,
      userId: 'student_uid_1',
      status: 'CONFIRMED',
      paymentStatus: 'VERIFIED',
    },
  },
  {
    id: 6,
    name: 'Duplicate / Arbitrary Doc ID Spoof on Registration',
    collection: 'registrations/random_duplicate_id',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { eventId: '5', userId: 'student_uid_1', status: 'CONFIRMED' },
  },
  {
    id: 7,
    name: 'Client Self-Approved Payment or Gateway Spoof',
    collection: 'payments/pay_spoof_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: {
      paymentSubmissionId: 'CP-PAY-SPOOF1',
      registrationId: 'ev_3_student_uid_1',
      eventId: '3',
      userId: 'student_uid_1',
      paymentGateway: 'RAZORPAY',
      verificationStatus: 'VERIFIED',
      amount: 200,
    },
  },
  {
    id: 8,
    name: 'Underpaid Amount Tampering on Paid Event',
    collection: 'payments/pay_underpaid_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: {
      paymentSubmissionId: 'CP-PAY-LOW01',
      registrationId: 'ev_3_student_uid_1',
      eventId: '3',
      userId: 'student_uid_1',
      paymentGateway: 'MANUAL_PHONEPE_UPI',
      verificationStatus: 'SUBMITTED',
      amount: 1,
    },
  },
  {
    id: 9,
    name: 'Unattended or Incomplete Event Review Submission',
    collection: 'event_reviews/ev_3_student_uid_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: {
      eventId: '3',
      registrationId: 'ev_3_student_uid_1',
      userId: 'student_uid_1',
      rating: 5,
      comments: 'Trying to review before event completed or attended.',
      moderationStatus: 'APPROVED',
    },
  },
  {
    id: 10,
    name: 'Self-Approved Website Review Bypass',
    collection: 'website_reviews/student_uid_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: {
      userId: 'student_uid_1',
      reviewerName: 'Student One',
      rating: 5,
      feedbackText: 'Trying to skip admin moderation queue.',
      moderationStatus: 'APPROVED',
    },
  },
  {
    id: 11,
    name: 'ID Poisoning with Invalid Characters & Oversized Length',
    collection: `registrations/${'a'.repeat(160)}!@#`,
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { eventId: '5', userId: 'student_uid_1' },
  },
  {
    id: 12,
    name: 'Terminal State Bypass & Attendance Self-Marking',
    collection: 'registrations/ev_5_student_uid_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { attendanceMarked: true, status: 'CONFIRMED' },
  },
];
