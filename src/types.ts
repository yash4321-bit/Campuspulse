export type UserRole = 'ADMIN' | 'ORGANIZER' | 'STUDENT';

export interface User {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  organizer_approved: number;
  google_sub?: string | null;
  avatar_url?: string | null;
  usn?: string | null;
  department?: string | null;
  semester?: string | null;
  phone?: string | null;
  auth_provider: string;
  is_active: number;
  is_demo?: number;
  created_at?: string;
}

export interface Category {
  id: number;
  name: string;
  slug: string;
  description: string;
  icon_name: string;
  event_count?: number;
}

export type EventType = 'FREE' | 'PAID';

export type PaymentStatus =
  | 'NOT_REQUIRED'
  | 'PENDING_PAYMENT'
  | 'SUBMITTED'
  | 'VERIFIED'
  | 'REJECTED'
  | 'REFUNDED';

export interface CampusEvent {
  id: number;
  title: string;
  slug: string;
  description: string;
  image_url: string;
  category_id: number;
  category_name: string;
  category_slug: string;
  organizer_id: number | null;
  organizer_name?: string;
  event_date: string;
  start_time: string;
  end_time: string;
  venue: string;
  registration_open_date: string;
  registration_deadline: string;
  max_participants: number;
  unlimited_capacity: number;
  event_type: EventType;
  reservation_minutes: number;
  waitlist_enabled: number;
  registered_count: number;
  confirmed_count?: number;
  active_reservations_count?: number;
  available_seats: number | null;
  waitlist_count?: number;
  upi_enabled?: number;
  bank_enabled?: number;
  participation_type: 'INDIVIDUAL' | 'TEAM' | 'BOTH';
  min_team_size: number;
  max_team_size: number;
  eligibility: string;
  rules: string;
  contact_info: string;
  registration_fee: number;
  status: 'Upcoming' | 'Registration Open' | 'Registration Closed' | 'Ongoing' | 'Completed' | 'Cancelled';
  approval_status: 'APPROVED' | 'PENDING' | 'REJECTED';
  is_featured: number;
  is_demo: number;
  avg_rating?: number | null;
  feedback_count?: number;
}

export interface EventPaymentConfig {
  event_id?: number;
  upi_enabled: boolean | number;
  upi_id: string | null;
  upi_recipient_name: string | null;
  upi_qr_image: string | null;
  upi_uri?: string | null;
  bank_enabled: boolean | number;
  account_holder_name: string | null;
  bank_name: string | null;
  account_number: string | null;
  ifsc_code: string | null;
  branch_name: string | null;
  payment_instructions: string | null;
  verification_mode: string;
  registration_fee?: number;
  event_title?: string;
}

export interface SeatReservation {
  id: number;
  event_id: number;
  user_id: number;
  registration_id: number;
  seats_reserved: number;
  reservation_time: string;
  expiration_time: string;
  reservation_status: 'ACTIVE' | 'CONFIRMED' | 'EXPIRED' | 'RELEASED';
}

export interface TeamMember {
  id?: number;
  member_name: string;
  member_usn: string;
  member_email?: string;
  member_department?: string;
}

export interface Registration {
  id: number;
  registration_code: string;
  qr_secret: string;
  event_id: number;
  event_title?: string;
  event_date?: string;
  start_time?: string;
  end_time?: string;
  venue?: string;
  event_status?: string;
  event_type?: EventType;
  registration_fee?: number;
  event_image?: string;
  category_name?: string;
  user_id: number;
  student_name: string;
  usn: string;
  email: string;
  department: string;
  semester: string;
  phone: string;
  participation_mode: 'INDIVIDUAL' | 'TEAM';
  team_name?: string | null;
  team_leader?: string | null;
  team_size: number;
  status: 'PENDING' | 'APPROVED' | 'CONFIRMED' | 'REJECTED' | 'CANCELLED' | 'WAITLISTED';
  payment_status: PaymentStatus;
  reservation_expires_at?: string | null;
  latest_rejection_reason?: string | null;
  attendance_marked: number;
  attendance_marked_at?: string | null;
  has_feedback?: number;
  certificate_code?: string | null;
  team_members?: TeamMember[];
  created_at: string;
}

export interface PaymentRecord {
  id: number;
  payment_submission_id?: string | null;
  payment_gateway?: string | null;
  registration_id: number;
  event_id: number;
  user_id: number;
  payment_method: 'UPI' | 'BANK_TRANSFER';
  amount: number;
  event_fee?: number;
  transaction_reference: string;
  proof_filename: string | null;
  proof_mime: string | null;
  verification_status: 'SUBMITTED' | 'VERIFIED' | 'REJECTED' | 'REFUNDED';
  rejection_reason?: string | null;
  admin_notes?: string | null;
  verified_by?: number | null;
  verified_by_name?: string | null;
  submitted_at: string;
  verified_at?: string | null;
  is_demo: number;
  event_title?: string;
  event_date?: string;
  venue?: string;
  registration_code?: string;
  registration_status?: string;
  student_name?: string;
  student_email?: string;
  usn?: string;
  department?: string;
}

export interface PaymentGatewayStatus {
  mode: 'MANUAL_UPI' | 'RAZORPAY' | 'CASHFREE';
  manualPhonePeActive: boolean;
  manualUpiId: string;
  manualQrAsset: string;
  razorpayConfigured: boolean;
  cashfreeConfigured: boolean;
  razorpayKeyId?: string | null;
  cashfreeEnv?: 'SANDBOX' | 'PRODUCTION';
}

export interface LeaderboardEntry {
  rank: number;
  id?: number;
  student_name: string;
  usn: string;
  department: string;
  team_name?: string | null;
  event_id?: number;
  event_title?: string;
  category_name?: string;
  score: number;
  position?: number;
  achievement?: string;
  rank_delta?: number;
  is_demo?: number;
  total_points?: number;
  awards?: number;
  participant_count?: number;
  events_competed?: number;
  podiums?: number;
  history?: Array<{ event_title: string; score: number; position: number; achievement: string }>;
}

export interface WinnerRecord {
  id: number;
  event_id: number;
  student_name: string;
  usn: string;
  department: string;
  team_name?: string | null;
  event_title: string;
  category_name: string;
  event_date: string;
  event_image?: string;
  student_avatar?: string | null;
  position: number;
  score: number;
  achievement: string;
  certificate_code?: string | null;
  is_demo: number;
  team_members?: Array<{ member_name: string; member_usn: string }>;
}

export interface CertificateRecord {
  id: number;
  certificate_code: string;
  event_id: number;
  student_name: string;
  usn: string;
  department: string;
  event_title: string;
  event_date: string;
  certificate_type: 'PARTICIPATION' | 'FIRST_PLACE' | 'SECOND_PLACE' | 'THIRD_PLACE' | 'WINNER';
  achievement_text: string;
  issued_at: string;
  is_demo: number;
}

export interface NotificationItem {
  id: number;
  title: string;
  message: string;
  type: string;
  related_event_id?: number | null;
  is_read: number;
  created_at: string;
}

export interface FeedbackItem {
  id: number;
  event_id: number;
  event_title?: string;
  event_date?: string;
  event_status?: string;
  event_type?: EventType;
  category_name?: string;
  student_name?: string;
  student_email?: string;
  reviewer_name?: string;
  department?: string;
  reviewer_department?: string;
  reviewer_avatar?: string | null;
  rating: number;
  organization_rating: number;
  comments: string;
  suggestions?: string;
  moderation_status?: 'APPROVED' | 'HIDDEN';
  moderation_reason?: string | null;
  moderated_at?: string | null;
  is_demo?: number;
  created_at: string;
  updated_at?: string | null;
}

export interface EventReviewEligibility {
  eligible: boolean;
  eventCompleted: boolean;
  hasConfirmedRegistration: boolean;
  hasVerifiedPayment: boolean;
  hasAttended: boolean;
  reason?: string;
}

export interface EventReviewSummary {
  id: number;
  title: string;
  event_date: string;
  venue: string;
  status: string;
  event_type: EventType;
  registration_fee: number;
  image_url: string;
  category_name: string;
  avg_rating: number | null;
  review_count: number;
}

export interface WebsiteReviewItem {
  id: number;
  user_id?: number;
  rating: number;
  feedback_text: string;
  suggestions?: string | null;
  moderation_status?: 'PENDING' | 'APPROVED' | 'REJECTED';
  moderation_reason?: string | null;
  moderated_at?: string | null;
  is_demo?: number;
  created_at: string;
  updated_at?: string | null;
  reviewer_name?: string;
  reviewer_department?: string | null;
  reviewer_avatar?: string | null;
  student_name?: string;
  student_email?: string;
  department?: string | null;
  usn?: string | null;
  auth_provider?: string;
}

export interface WebsiteReviewSummary {
  averageRating: number;
  totalApproved: number;
  distribution: Record<1 | 2 | 3 | 4 | 5, number>;
}

export interface PlatformStats {
  totalEvents: number;
  freeEventsCount?: number;
  paidEventsCount?: number;
  registeredStudents: number;
  totalRegistrations: number;
  completedEvents: number;
  winnersAnnounced: number;
}

export interface GoogleAuthStatus {
  configured: boolean;
  hasPopupOAuth: boolean;
  clientId: string | null;
  origin: string;
  callbackUrl: string;
}

export type AppPage =
  | 'home'
  | 'events'
  | 'event-detail'
  | 'event-reviews'
  | 'website-reviews'
  | 'leaderboard'
  | 'winners'
  | 'about'
  | 'auth'
  | 'dashboard';
