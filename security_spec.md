# CampusPulse Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **PII Isolation (`users`)**: Every `/users/{userId}` document contains personal student PII (`email`, `phone`, `usn`). Only the authenticated owner (`request.auth.uid == userId && email_verified == true`) or a verified administrator may read or write that document. Blanket `isSignedIn()` reads are strictly forbidden.
2. **No Self-Assigned Admin/Organizer Roles**: A client creating `/users/{userId}` MUST set `role == 'STUDENT'`, `organizerApproved == true`, and `isActive == true`. Only an existing verified administrator may elevate roles or deactivate accounts.
3. **Unique Registration Per Student Per Event (`registrations`)**: Every registration document ID MUST follow `ev_<eventId>_<userId>`, `userId == request.auth.uid`, and `exists(/databases/$(database)/documents/events/$(incoming().eventId))`.
4. **Free vs Paid Registration State Integrity (`registrations`)**:
   - On `FREE` events (`event.eventType == 'FREE'`), a verified student creates a confirmed registration directly (`status == 'CONFIRMED'`, `paymentStatus == 'NOT_REQUIRED'`).
   - On `PAID` events (`event.eventType == 'PAID'`), a student CANNOT self-confirm (`status == 'PENDING'`, `paymentStatus == 'PENDING_PAYMENT'` only). Only an administrator or server-verified gateway may transition a paid registration to `CONFIRMED` / `VERIFIED`.
5. **Payment Verification Integrity (`payments`)**:
   - Students may only submit manual PhonePe UPI / Bank Transfer proofs (`verificationStatus == 'SUBMITTED'`, `paymentGateway == 'MANUAL_PHONEPE_UPI'`, matching `registration.userId == request.auth.uid` and `amount == event.registrationFee`).
   - Students CANNOT create or update payments with `verificationStatus == 'VERIFIED'`, `'REJECTED'`, or `'REFUNDED'`, nor create `RAZORPAY` / `CASHFREE` verified records from the client SDK.
6. **Event-Wise Reviews (`event_reviews`, System 1)**:
   - Document ID MUST follow `ev_<eventId>_<userId>`.
   - The referenced event MUST have `status == 'Completed'`, and the referenced registration (`ev_<eventId>_<userId>`) MUST exist, belong to `request.auth.uid`, have `status in ['CONFIRMED', 'APPROVED']`, and have `attendanceMarked == true`.
   - Students may edit only their own `APPROVED` review (`moderationStatus` unchanged); admins may set `APPROVED` or `HIDDEN` or delete.
7. **Website-Wise Reviews (`website_reviews`, System 2)**:
   - Document ID MUST equal `request.auth.uid` (one website review per verified Google account).
   - Client create or edit MUST force `moderationStatus == 'PENDING'`; only an administrator can set `'APPROVED'` or `'REJECTED'`.
8. **Temporal & Structural Integrity**: All `createdAt`/`updatedAt` timestamps MUST equal `request.time` on create and `updatedAt == request.time` with immutable `createdAt` on update; every string field has bounded `.size()`; every ID matches `^[a-zA-Z0-9_\-]+$`.

## 2. The "Dirty Dozen" Attack Payloads (Expected: `PERMISSION_DENIED`)
1. **Unverified Email Spoof (`users`)**: Signed-in user with `email: 'yashkilladi@gmail.com'` and `email_verified: false` tries to read `/users/otherUid` or write `/events/1`.
2. **Self-Escalation to Admin (`users`)**: Student `uid_a` creates `/users/uid_a` with `role: 'ADMIN'` or updates own `role` to `'ADMIN'`.
3. **Blanket User PII Read (`users`)**: Authenticated student `uid_a` attempts `get(/users/uid_b)` or `list(/users)` without admin role.
4. **Shadow Ghost Field Injection (`registrations`)**: Student `uid_a` creates `/registrations/ev_5_uid_a` with extra ghost field `isVipApproved: true`.
5. **Paid Event Self-Confirmation (`registrations`)**: Student `uid_a` creates `/registrations/ev_3_uid_a` (where event `3` is `PAID`) with `status: 'CONFIRMED'` and `paymentStatus: 'VERIFIED'`.
6. **Duplicate / Spoofed Registration ID (`registrations`)**: Student `uid_a` tries to create `/registrations/arbitrary_id` or `/registrations/ev_3_uid_b` (`userId: 'uid_b'`).
7. **Self-Approved Payment (`payments`)**: Student `uid_a` creates `/payments/pay_1` with `verificationStatus: 'VERIFIED'` or `paymentGateway: 'RAZORPAY'`.
8. **Underpaid Amount Tampering (`payments`)**: Student `uid_a` submits `/payments/pay_2` for event `3` (fee `200`) with `amount: 1`.
9. **Early / Unattended Event Review (`event_reviews`)**: Student `uid_a` creates `/event_reviews/ev_3_uid_a` when event `3` is `'Registration Open'` or `attendanceMarked == false`.
10. **Self-Approved Website Review (`website_reviews`)**: Student `uid_a` creates or edits `/website_reviews/uid_a` with `moderationStatus: 'APPROVED'`.
11. **ID Poisoning / Oversized Payload (`events` or `registrations`)**: Client attempts write to `/registrations/<200-char-invalid-id!@#>` or injects a 50KB comment string.
12. **Terminal State Bypass (`registrations`)**: Student `uid_a` tries to update a `CANCELLED` or `CONFIRMED` attendance-marked registration back to `PENDING` or flip `attendanceMarked: true`.
