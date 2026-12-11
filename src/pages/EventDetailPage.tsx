import { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Hourglass,
  MapPin,
  Pencil,
  Plus,
  QrCode,
  ShieldCheck,
  Smartphone,
  Star,
  Trash2,
  Trophy,
  Upload,
  Users,
} from 'lucide-react';
import { apiFetch, useAuth, useToast } from '../api.ts';
import { EventVisual } from '../components/EventVisual.tsx';
import { GoogleSignInButton } from '../components/GoogleSignInButton.tsx';
import { QrTicketModal } from '../components/QrTicketModal.tsx';
import { StarRatingDisplay, StarRatingInput } from '../components/StarRating.tsx';
import type {
  AppPage,
  CampusEvent,
  EventPaymentConfig,
  EventReviewEligibility,
  FeedbackItem,
  PaymentRecord,
  Registration,
  SeatReservation,
  TeamMember,
} from '../types.ts';

interface EventDetailPageProps {
  eventId: number;
  onNavigate: (page: AppPage, opts?: { redirectEventId?: number }) => void;
  onEventsChanged: () => void;
}

const DEPARTMENTS = [
  'Information Science & Engineering',
  'Computer Science & Engineering',
  'AI & Machine Learning',
  'Electronics & Communication',
  'Electrical & Electronics',
  'Mechanical Engineering',
  'Civil Engineering',
  'Data Science',
  'MCA',
];

function formatCountdown(expirationIso?: string | null): string | null {
  if (!expirationIso) return null;
  const diffMs = new Date(expirationIso).getTime() - Date.now();
  if (diffMs <= 0) return 'Expired';
  const totalSec = Math.floor(diffMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    return `${hrs}h ${mins % 60}m`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function EventDetailPage({ eventId, onNavigate, onEventsChanged }: EventDetailPageProps) {
  const { user } = useAuth();
  const { pushToast } = useToast();
  const [event, setEvent] = useState<CampusEvent | null>(null);
  const [publishedResults, setPublishedResults] = useState<
    Array<{
      id: number;
      student_name: string;
      masked_usn: string;
      department: string;
      team_name: string | null;
      score: number;
      position: number;
      achievement: string;
    }>
  >([]);
  const [reviews, setReviews] = useState<FeedbackItem[]>([]);
  const [myReview, setMyReview] = useState<FeedbackItem | null>(null);
  const [reviewEligibility, setReviewEligibility] = useState<EventReviewEligibility | null>(null);
  const [myReg, setMyReg] = useState<Registration | null>(null);
  const [myReservation, setMyReservation] = useState<SeatReservation | null>(null);
  const [myLatestPayment, setMyLatestPayment] = useState<PaymentRecord | null>(null);
  const [paymentConfig, setPaymentConfig] = useState<EventPaymentConfig | null>(null);
  const [upiQrDataUrl, setUpiQrDataUrl] = useState<string>('');
  const [countdownLabel, setCountdownLabel] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [joiningWaitlist, setJoiningWaitlist] = useState(false);
  const [ticketModalReg, setTicketModalReg] = useState<Registration | null>(null);

  // Registration form fields
  const [studentName, setStudentName] = useState('');
  const [usn, setUsn] = useState('');
  const [department, setDepartment] = useState(DEPARTMENTS[0]);
  const [semester, setSemester] = useState('5th Sem');
  const [phone, setPhone] = useState('');
  const [mode, setMode] = useState<'INDIVIDUAL' | 'TEAM'>('INDIVIDUAL');
  const [teamName, setTeamName] = useState('');
  const [teamLeader, setTeamLeader] = useState('');
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);

  // Payment Checkout State
  const [payMethod, setPayMethod] = useState<'UPI' | 'BANK_TRANSFER'>('UPI');
  const [utrRef, setUtrRef] = useState('');
  const [paidAmount, setPaidAmount] = useState<string>('');
  const [proofDataUrl, setProofDataUrl] = useState<string>('');
  const [proofFileName, setProofFileName] = useState<string>('');
  const [submittingPayment, setSubmittingPayment] = useState(false);

  // Feedback state
  const [rating, setRating] = useState(5);
  const [orgRating, setOrgRating] = useState(5);
  const [comments, setComments] = useState('');
  const [suggestions, setSuggestions] = useState('');
  const [isEditingReview, setIsEditingReview] = useState(false);
  const [submittingFeedback, setSubmittingFeedback] = useState(false);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{
        event: CampusEvent;
        publishedResults: typeof publishedResults;
        reviews: FeedbackItem[];
        myReview: FeedbackItem | null;
        reviewEligibility: EventReviewEligibility | null;
        myRegistration: Registration | null;
        myReservation: SeatReservation | null;
        myLatestPayment: PaymentRecord | null;
      }>(`/api/events/${eventId}`);
      setEvent(data.event);
      setPublishedResults(data.publishedResults || []);
      setReviews(data.reviews || []);
      setMyReview(data.myReview || null);
      setReviewEligibility(data.reviewEligibility || null);
      if (data.myReview) {
        setRating(data.myReview.rating);
        setOrgRating(data.myReview.organization_rating);
        setComments(data.myReview.comments);
        setSuggestions(data.myReview.suggestions || '');
      }
      setMyReg(data.myRegistration || null);
      setMyReservation(data.myReservation || null);
      setMyLatestPayment(data.myLatestPayment || null);
      setPaidAmount(String(data.event.registration_fee || ''));

      if (data.event.participation_type === 'TEAM') {
        setMode('TEAM');
      } else {
        setMode('INDIVIDUAL');
      }

      if (user && data.event.event_type === 'PAID') {
        try {
          const pcRes = await apiFetch<{ paymentConfig: EventPaymentConfig | null }>(
            `/api/events/${eventId}/payment-config`
          );
          setPaymentConfig(pcRes.paymentConfig);
          if (pcRes.paymentConfig) {
            if (!pcRes.paymentConfig.upi_enabled && pcRes.paymentConfig.bank_enabled) {
              setPayMethod('BANK_TRANSFER');
            } else {
              setPayMethod('UPI');
            }
            if (pcRes.paymentConfig.upi_uri) {
              const qr = await QRCode.toDataURL(pcRes.paymentConfig.upi_uri, {
                width: 240,
                margin: 2,
              });
              setUpiQrDataUrl(qr);
            }
          }
        } catch {
          // ignore if unauthorized
        }
      } else {
        setPaymentConfig(null);
        setUpiQrDataUrl('');
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to load event', 'error');
    } finally {
      setLoading(false);
    }
  }, [eventId, pushToast, user]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  useEffect(() => {
    if (user) {
      setStudentName((prev) => prev || user.name || '');
      setUsn((prev) => prev || user.usn || '');
      if (user.department) setDepartment(user.department);
      if (user.semester) setSemester(user.semester);
      if (user.phone) setPhone(user.phone);
      setTeamLeader((prev) => prev || user.name || '');
    } else {
      setStudentName('');
      setTeamLeader('');
    }
  }, [user]);

  useEffect(() => {
    if (!myReservation?.expiration_time) {
      setCountdownLabel(null);
      return;
    }
    setCountdownLabel(formatCountdown(myReservation.expiration_time));
    const id = setInterval(() => {
      setCountdownLabel(formatCountdown(myReservation.expiration_time));
    }, 1000);
    return () => clearInterval(id);
  }, [myReservation]);

  const handleCopy = async (label: string, val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      pushToast(`${label} copied to clipboard.`, 'success');
    } catch {
      pushToast(`Unable to copy ${label}.`, 'error');
    }
  };

  const handleProofFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      pushToast('Upload a PNG, JPG, or WebP screenshot.', 'error');
      return;
    }
    if (file.size > 2.5 * 1024 * 1024) {
      pushToast('Screenshot file size must be under 2.5 MB.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setProofDataUrl(String(reader.result || ''));
      setProofFileName(file.name);
    };
    reader.readAsDataURL(file);
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!event) return;
    setSubmitting(true);
    try {
      const res = await apiFetch<{
        registration: Registration;
        teamMembers: TeamMember[];
        reservation: SeatReservation | null;
      }>(`/api/events/${event.id}/register`, {
        method: 'POST',
        body: JSON.stringify({
          student_name: studentName,
          usn,
          department,
          semester,
          phone,
          participation_mode: mode,
          team_name: mode === 'TEAM' ? teamName : undefined,
          team_leader: mode === 'TEAM' ? teamLeader || studentName : undefined,
          team_size: mode === 'TEAM' ? teamMembers.length + 1 : 1,
          team_members: mode === 'TEAM' ? teamMembers : [],
        }),
      });
      const fullReg: Registration = {
        ...res.registration,
        event_title: event.title,
        event_date: event.event_date,
        start_time: event.start_time,
        venue: event.venue,
        event_type: event.event_type,
        registration_fee: event.registration_fee,
        team_members: res.teamMembers,
      };
      setMyReg(fullReg);
      setMyReservation(res.reservation || null);

      if (event.event_type === 'FREE') {
        setTicketModalReg(fullReg);
        pushToast(`Registration confirmed! Ticket ${res.registration.registration_code} issued.`, 'success');
      } else {
        pushToast(
          `Seat temporarily reserved for ${event.reservation_minutes || 15} mins. Complete payment & enter your 12-digit UTR below.`,
          'info'
        );
      }
      onEventsChanged();
      void loadDetail();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Registration failed', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleJoinWaitlist = async () => {
    if (!event) return;
    setJoiningWaitlist(true);
    try {
      const res = await apiFetch<{ registration_code: string }>(
        `/api/events/${event.id}/waitlist`,
        {
          method: 'POST',
          body: JSON.stringify({
            student_name: studentName || user?.name,
            usn: usn || user?.usn || 'PENDING',
            department,
            semester,
            phone: phone || user?.phone || '+91 9000000000',
          }),
        }
      );
      pushToast(`Added to waiting list (${res.registration_code}).`, 'success');
      onEventsChanged();
      void loadDetail();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to join waitlist', 'error');
    } finally {
      setJoiningWaitlist(false);
    }
  };

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!event || !myReg) return;
    const numericAmount =
      payMethod === 'UPI' ? event.registration_fee : Number(paidAmount || 0);
    if (Math.abs(numericAmount - event.registration_fee) > 0.01) {
      pushToast(`Entered amount must exactly equal Rs. ${event.registration_fee}.`, 'error');
      return;
    }

    const cleanUtr = utrRef.trim();
    if (payMethod === 'UPI' && !/^\d{12}$/.test(cleanUtr)) {
      pushToast('Please enter a valid 12-digit PhonePe / UPI UTR number.', 'error');
      return;
    }
    if (payMethod === 'BANK_TRANSFER' && cleanUtr.length < 6) {
      pushToast('Please enter a valid Bank Transfer UTR / reference number.', 'error');
      return;
    }

    setSubmittingPayment(true);
    try {
      const res = await apiFetch<{ payment?: PaymentRecord }>('/api/payments/submit', {
        method: 'POST',
        body: JSON.stringify({
          registration_id: myReg.id,
          payment_method: payMethod,
          amount: numericAmount,
          transaction_reference: cleanUtr,
          proof_data_url: proofDataUrl || undefined,
        }),
      });
      const subId = res.payment?.payment_submission_id;
      pushToast(
        subId
          ? `Payment submitted (${subId}) — Pending Verification by Admin.`
          : 'Payment submitted — Pending Verification by Admin.',
        'success'
      );
      setUtrRef('');
      setProofDataUrl('');
      setProofFileName('');
      onEventsChanged();
      await loadDetail();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Payment submission failed', 'error');
    } finally {
      setSubmittingPayment(false);
    }
  };

  const handleFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!event) return;
    setSubmittingFeedback(true);
    try {
      const isEdit = Boolean(myReview);
      await apiFetch<{ review?: FeedbackItem }>(`/api/events/${event.id}/feedback`, {
        method: isEdit ? 'PUT' : 'POST',
        body: JSON.stringify({
          rating,
          organization_rating: orgRating,
          comments,
          suggestions,
        }),
      });
      pushToast(
        isEdit
          ? 'Your event review has been updated.'
          : 'Thank you! Your event review has been published.',
        'success'
      );
      setIsEditingReview(false);
      onEventsChanged();
      await loadDetail();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to submit event review', 'error');
    } finally {
      setSubmittingFeedback(false);
    }
  };

  if (loading || !event) {
    return (
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <div className="h-64 rounded-xl bg-slate-200 dark:bg-slate-800 animate-pulse" />
      </div>
    );
  }

  const isUnlimited = event.event_type === 'FREE' && event.unlimited_capacity === 1;
  const availSeats =
    event.available_seats !== null && event.available_seats !== undefined
      ? event.available_seats
      : Math.max(0, event.max_participants - (event.registered_count || 0));
  const isSoldOut = !isUnlimited && availSeats <= 0;
  const isOpenForReg =
    (event.status === 'Registration Open' || event.status === 'Upcoming') && !isSoldOut;

  const isConfirmedTicket =
    myReg &&
    (myReg.status === 'CONFIRMED' || myReg.status === 'APPROVED') &&
    (event.event_type === 'FREE' || myReg.payment_status === 'VERIFIED');

  const isGoogleVerified = Boolean(user && (user.google_sub || user.auth_provider === 'google'));

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-10">
      <button
        type="button"
        onClick={() => onNavigate('events')}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
      >
        <ArrowLeft className="h-4 w-4" />
        <span>Back to Events</span>
      </button>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Event Brief & Seat Telemetry */}
        <div className="lg:col-span-7 space-y-6">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="relative">
              <EventVisual
                imageUrl={event.image_url}
                title={event.title}
                categoryName={event.category_name}
                className="h-72 w-full"
              />
              <span
                className={`absolute top-4 left-4 rounded-md px-3 py-1 text-xs font-extrabold tracking-wide shadow ${
                  event.event_type === 'PAID'
                    ? 'bg-amber-500 text-slate-950'
                    : 'bg-emerald-600 text-white'
                }`}
              >
                {event.event_type === 'PAID'
                  ? `PAID EVENT · Rs. ${event.registration_fee}`
                  : 'FREE EVENT · Rs. 0'}
              </span>
              {isSoldOut && (
                <span className="absolute top-4 right-4 rounded-md bg-rose-700 text-white px-3 py-1 text-xs font-bold shadow">
                  SOLD OUT
                </span>
              )}
            </div>

            <div className="p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-violet-700 dark:text-violet-400">
                    {event.category_name}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{event.status}</span>
                  <span aria-hidden="true">·</span>
                  <span>{event.participation_type}</span>
                  {event.is_demo === 1 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Demo Sample Event</span>
                    </>
                  )}
                </div>
                <StarRatingDisplay
                  rating={event.avg_rating}
                  count={event.feedback_count ?? reviews.length}
                  size="sm"
                  emptyLabel={event.status === 'Completed' ? 'No reviews yet' : 'Reviews after event'}
                />
              </div>

              <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
                {event.title}
              </h1>

              <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
                {event.description}
              </p>

              {/* Live Seat Telemetry Panel */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <p className="text-slate-500">Total Capacity</p>
                  <p className="font-mono font-bold text-slate-900 dark:text-white mt-0.5 tabular-nums">
                    {isUnlimited ? 'Unlimited' : `${event.max_participants} seats`}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Confirmed</p>
                  <p className="font-mono font-bold text-emerald-700 dark:text-emerald-400 mt-0.5 tabular-nums">
                    {event.confirmed_count ?? event.registered_count}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Active Holds</p>
                  <p className="font-mono font-bold text-amber-600 dark:text-amber-400 mt-0.5 tabular-nums">
                    {event.active_reservations_count ?? 0}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Available Now</p>
                  <p
                    className={`font-mono font-bold mt-0.5 tabular-nums ${
                      isSoldOut
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-violet-700 dark:text-violet-400'
                    }`}
                  >
                    {isUnlimited ? 'Open' : isSoldOut ? '0 (SOLD OUT)' : availSeats}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-slate-200 dark:border-slate-800 text-sm">
                <div className="flex items-start gap-2.5">
                  <Calendar className="h-4 w-4 text-violet-600 mt-0.5 shrink-0" />
                  <div>
                    <p className="text-xs text-slate-500">Event Date & Time</p>
                    <p className="font-medium text-slate-900 dark:text-slate-100 tabular-nums">
                      {event.event_date} · {event.start_time} – {event.end_time}
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <MapPin className="h-4 w-4 text-violet-600 mt-0.5 shrink-0" />
                  <div>
                    <p className="text-xs text-slate-500">Venue</p>
                    <p className="font-medium text-slate-900 dark:text-slate-100">{event.venue}</p>
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <Clock className="h-4 w-4 text-violet-600 mt-0.5 shrink-0" />
                  <div>
                    <p className="text-xs text-slate-500">Registration Deadline</p>
                    <p className="font-medium text-slate-900 dark:text-slate-100 tabular-nums">
                      {event.registration_deadline}
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <CreditCard className="h-4 w-4 text-violet-600 mt-0.5 shrink-0" />
                  <div>
                    <p className="text-xs text-slate-500">Registration Fee</p>
                    <p className="font-medium text-slate-900 dark:text-slate-100 tabular-nums">
                      {event.event_type === 'PAID'
                        ? `Rs. ${event.registration_fee} (${event.reservation_minutes || 15}-min hold)`
                        : 'Free Event (Rs. 0)'}
                    </p>
                  </div>
                </div>
              </div>

              <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800 text-sm">
                <div>
                  <h3 className="font-semibold text-slate-900 dark:text-white">Eligibility</h3>
                  <p className="text-slate-600 dark:text-slate-400 mt-0.5">{event.eligibility}</p>
                </div>
                <div>
                  <h3 className="font-semibold text-slate-900 dark:text-white">Rules & Guidelines</h3>
                  <p className="text-slate-600 dark:text-slate-400 mt-0.5">{event.rules}</p>
                </div>
                <div className="flex flex-wrap gap-6 text-xs text-slate-500 pt-1">
                  <span>Coordinator Contact: {event.contact_info}</span>
                  {(event.waitlist_count ?? 0) > 0 && (
                    <span>Waitlisted Students: {event.waitlist_count}</span>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Published Results */}
          {publishedResults.length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
              <div className="flex items-center gap-2">
                <Trophy className="h-5 w-5 text-amber-500" />
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                  Official Published Results
                </h2>
              </div>
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {publishedResults.map((res) => (
                  <div key={res.id} className="py-3 flex items-center justify-between gap-4">
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        #{res.position || '—'} · {res.student_name}{' '}
                        {res.team_name ? `(${res.team_name})` : ''}
                      </p>
                      <p className="text-xs text-slate-500">
                        {res.masked_usn} · {res.department} · {res.achievement}
                      </p>
                    </div>
                    <span className="font-mono text-sm font-bold tabular-nums text-violet-700 dark:text-violet-400">
                      {res.score} pts
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* System 1: Event Reviews & Feedback Section (shown for every event) */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                  Event Reviews & Feedback
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Verified ratings from confirmed participants who attended this event.
                </p>
              </div>
              <StarRatingDisplay
                rating={event.avg_rating}
                count={event.feedback_count ?? reviews.length}
                size="md"
                emptyLabel="No reviews yet"
              />
            </div>

            {reviewEligibility?.eligible ? (
              myReview && myReview.moderation_status === 'HIDDEN' ? (
                <div className="rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 p-4 text-xs text-rose-800 dark:text-rose-200">
                  Your review for this event has been hidden by an administrator
                  {myReview.moderation_reason ? `: ${myReview.moderation_reason}` : '.'}
                </div>
              ) : myReview && !isEditingReview ? (
                <div className="rounded-lg border border-violet-200 dark:border-violet-900/60 bg-violet-50/50 dark:bg-violet-950/20 p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-violet-800 dark:text-violet-300">
                      Your Published Review
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setRating(myReview.rating);
                        setOrgRating(myReview.organization_rating);
                        setComments(myReview.comments);
                        setSuggestions(myReview.suggestions || '');
                        setIsEditingReview(true);
                      }}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-violet-700 dark:text-violet-300 hover:underline cursor-pointer"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      <span>Edit My Review</span>
                    </button>
                  </div>
                  <StarRatingDisplay rating={myReview.rating} size="sm" />
                  <p className="text-sm text-slate-700 dark:text-slate-200">{myReview.comments}</p>
                  {myReview.suggestions && (
                    <p className="text-xs text-slate-500">Suggestion: {myReview.suggestions}</p>
                  )}
                </div>
              ) : (
                <form
                  onSubmit={handleFeedback}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      {myReview
                        ? 'Edit your event review'
                        : 'Share your review as a confirmed attendee'}
                    </p>
                    {isEditingReview && (
                      <button
                        type="button"
                        onClick={() => setIsEditingReview(false)}
                        className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <StarRatingInput
                      label="Overall Event Rating"
                      value={rating}
                      onChange={setRating}
                    />
                    <StarRatingInput
                      label="Organization & Conduct"
                      value={orgRating}
                      onChange={setOrgRating}
                    />
                  </div>
                  <textarea
                    value={comments}
                    onChange={(e) => setComments(e.target.value)}
                    placeholder="Share your experience, problem quality, mentoring, or stage setup..."
                    rows={3}
                    required
                    minLength={5}
                    className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
                  />
                  <input
                    type="text"
                    value={suggestions}
                    onChange={(e) => setSuggestions(e.target.value)}
                    placeholder="Suggestions for future editions (optional)"
                    className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
                  />
                  <button
                    type="submit"
                    disabled={submittingFeedback}
                    className="rounded-lg bg-violet-700 hover:bg-violet-800 text-white px-4 py-2 text-xs font-semibold disabled:opacity-60 cursor-pointer"
                  >
                    {submittingFeedback
                      ? 'Saving...'
                      : myReview
                        ? 'Update Event Review'
                        : 'Publish Event Review'}
                  </button>
                </form>
              )
            ) : (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3.5 text-xs text-slate-600 dark:text-slate-400">
                {reviewEligibility?.reason ||
                  'Reviews unlock after this event is completed for participants with verified attendance.'}
              </div>
            )}

            {reviews.length === 0 ? (
              <p className="text-sm text-slate-500">
                {event.status === 'Completed'
                  ? 'No participant reviews submitted yet.'
                  : 'Reviews will appear here once the event completes and attendees submit feedback.'}
              </p>
            ) : (
              <div className="space-y-3">
                {reviews.map((rev) => (
                  <div
                    key={rev.id}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {rev.reviewer_avatar ? (
                          <img
                            src={rev.reviewer_avatar}
                            alt={rev.reviewer_name || 'Student'}
                            referrerPolicy="no-referrer"
                            className="h-8 w-8 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                          />
                        ) : (
                          <span className="h-8 w-8 rounded-full bg-violet-700 text-white flex items-center justify-center text-xs font-bold shrink-0">
                            {(rev.reviewer_name || 'S').slice(0, 1).toUpperCase()}
                          </span>
                        )}
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {rev.reviewer_name}
                          </p>
                          <p className="text-xs text-slate-500 truncate">
                            {rev.reviewer_department || 'BIET Student'} ·{' '}
                            {(rev.updated_at || rev.created_at).slice(0, 10)}
                            {rev.updated_at && rev.updated_at !== rev.created_at ? ' (Edited)' : ''}
                          </p>
                        </div>
                      </div>
                      <span className="inline-flex items-center gap-1 text-xs font-mono font-semibold text-amber-600 shrink-0">
                        <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-500" />
                        {rev.rating}/5
                      </span>
                    </div>
                    <p className="text-sm text-slate-600 dark:text-slate-300">{rev.comments}</p>
                    {rev.suggestions && (
                      <p className="text-xs text-slate-500">Suggestion: {rev.suggestions}</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: Registration & Payment Verification Checkout Panel */}
        <div className="lg:col-span-5">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5 sticky top-24">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                {event.event_type === 'PAID' ? 'Registration & Payment' : 'Event Registration'}
              </h2>
              <span
                className={`rounded px-2 py-0.5 text-[11px] font-bold ${
                  event.event_type === 'PAID'
                    ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                    : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                }`}
              >
                {event.event_type === 'PAID' ? `Rs. ${event.registration_fee}` : 'FREE'}
              </span>
            </div>

            {myReg ? (
              myReg.status === 'WAITLISTED' ? (
                <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-4 space-y-2">
                  <div className="flex items-center gap-2 text-amber-900 dark:text-amber-300 font-semibold text-sm">
                    <Hourglass className="h-4 w-4" />
                    <span>Waitlisted ({myReg.registration_code})</span>
                  </div>
                  <p className="text-xs text-amber-900 dark:text-amber-200">
                    You are on the waiting list for this event. You will receive a notification if a seat becomes available.
                  </p>
                </div>
              ) : isConfirmedTicket ? (
                <div className="space-y-4">
                  <div className="rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 p-4 space-y-2">
                    <div className="flex items-center gap-2 text-emerald-800 dark:text-emerald-300 font-semibold text-sm">
                      <CheckCircle2 className="h-5 w-5" />
                      <span>
                        {event.event_type === 'PAID'
                          ? 'Payment Verified & Seat Confirmed'
                          : 'Registration Confirmed'}
                      </span>
                    </div>
                    <p className="text-xs text-emerald-900 dark:text-emerald-200">
                      Ticket ID: <span className="font-mono font-bold">{myReg.registration_code}</span> ·
                      Status: {myReg.status}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      setTicketModalReg({
                        ...myReg,
                        event_title: event.title,
                        event_date: event.event_date,
                        start_time: event.start_time,
                        venue: event.venue,
                        event_type: event.event_type,
                        registration_fee: event.registration_fee,
                      })
                    }
                    className="w-full flex items-center justify-center gap-2 rounded-lg bg-violet-700 hover:bg-violet-800 text-white px-4 py-2.5 text-sm font-semibold cursor-pointer"
                  >
                    <QrCode className="h-4 w-4" />
                    <span>View QR Ticket & Download Pass</span>
                  </button>
                </div>
              ) : myReg.payment_status === 'SUBMITTED' ? (
                <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/60 dark:bg-amber-950/25 p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-amber-900 dark:text-amber-300 font-semibold text-sm">
                      <Hourglass className="h-4 w-4" />
                      <span>Pending Verification</span>
                    </div>
                    <span className="rounded px-2 py-0.5 text-[10px] font-bold bg-amber-200/80 text-amber-900 dark:bg-amber-900/60 dark:text-amber-200">
                      PENDING ADMIN CHECK
                    </span>
                  </div>
                  <div className="rounded-lg border border-amber-200 dark:border-amber-800/70 bg-white/80 dark:bg-slate-900/70 p-3 space-y-1 text-xs">
                    {myLatestPayment?.payment_submission_id && (
                      <p className="flex items-center justify-between">
                        <span className="text-slate-500">Payment Submission ID</span>
                        <span className="font-mono font-bold text-violet-700 dark:text-violet-400">
                          {myLatestPayment.payment_submission_id}
                        </span>
                      </p>
                    )}
                    <p className="flex items-center justify-between">
                      <span className="text-slate-500">Registration ID</span>
                      <span className="font-mono font-bold text-slate-900 dark:text-white">
                        {myReg.registration_code}
                      </span>
                    </p>
                    <p className="flex items-center justify-between">
                      <span className="text-slate-500">UTR / Reference</span>
                      <span className="font-mono font-bold text-slate-900 dark:text-white">
                        {myLatestPayment?.transaction_reference || 'Recorded'}
                      </span>
                    </p>
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                    Your UTR has been recorded and your seat is temporarily held while the Admin verifies the actual transaction in the payment account (9036341673@ybl).
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Your seat confirmation and QR entry ticket unlock automatically once approved.
                  </p>
                </div>
              ) : (
                /* PAID EVENT PAYMENT CHECKOUT (PENDING_PAYMENT or REJECTED) */
                <div className="space-y-4">
                  <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-3.5 text-xs space-y-1">
                    <div className="flex items-center justify-between font-semibold text-amber-900 dark:text-amber-300">
                      <span>Seat Reserved: {myReg.registration_code}</span>
                      {countdownLabel && (
                        <span className="font-mono tabular-nums">Hold: {countdownLabel}</span>
                      )}
                    </div>
                    <p className="text-amber-800 dark:text-amber-200">
                      Pay the exact fee of Rs. {event.registration_fee} and submit your 12-digit UTR below (screenshot optional).
                    </p>
                  </div>

                  {myReg.payment_status === 'REJECTED' && (
                    <div className="rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 p-3.5 text-xs space-y-1 text-rose-800 dark:text-rose-200">
                      <p className="font-bold flex items-center gap-1.5">
                        <AlertTriangle className="h-4 w-4" />
                        Previous Payment Rejected
                      </p>
                      <p>
                        Reason: {myLatestPayment?.rejection_reason || 'Verification mismatch'}. Please submit a valid 12-digit UTR below.
                      </p>
                    </div>
                  )}

                  {/* Payment Method Selector */}
                  {paymentConfig && (
                    <div className="space-y-4">
                      <div className="grid grid-cols-2 gap-2">
                        {Boolean(paymentConfig.upi_enabled) && (
                          <button
                            type="button"
                            onClick={() => setPayMethod('UPI')}
                            className={`flex items-center justify-center gap-1.5 rounded-lg border py-2 text-xs font-semibold cursor-pointer ${
                              payMethod === 'UPI'
                                ? 'border-violet-600 bg-violet-600/10 text-violet-700 dark:text-violet-300'
                                : 'border-slate-300 dark:border-slate-700'
                            }`}
                          >
                            <Smartphone className="h-3.5 w-3.5" />
                            <span>PhonePe UPI QR</span>
                          </button>
                        )}
                        {Boolean(paymentConfig.bank_enabled) && (
                          <button
                            type="button"
                            onClick={() => setPayMethod('BANK_TRANSFER')}
                            className={`flex items-center justify-center gap-1.5 rounded-lg border py-2 text-xs font-semibold cursor-pointer ${
                              payMethod === 'BANK_TRANSFER'
                                ? 'border-violet-600 bg-violet-600/10 text-violet-700 dark:text-violet-300'
                                : 'border-slate-300 dark:border-slate-700'
                            }`}
                          >
                            <Building2 className="h-3.5 w-3.5" />
                            <span>Bank Transfer</span>
                          </button>
                        )}
                      </div>

                      {payMethod === 'UPI' ? (
                        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 space-y-3 text-xs">
                          <div className="flex items-center justify-between">
                            <div>
                              <p className="text-slate-500">Exact Payable Amount</p>
                              <p className="font-display text-lg font-bold text-slate-900 dark:text-white tabular-nums">
                                Rs. {event.registration_fee}
                              </p>
                            </div>
                            <div className="text-right">
                              <p className="text-slate-500">Payment Method</p>
                              <p className="font-semibold text-violet-700 dark:text-violet-300">
                                {paymentConfig.upi_recipient_name || 'PhonePe UPI · CampusPulse BIET'}
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-col items-center bg-white rounded-lg p-3.5 border border-slate-200">
                            <img
                              src={paymentConfig.upi_qr_image || '/assets/phonepe-qr.png' || upiQrDataUrl}
                              alt={`PhonePe UPI QR for ${event.title}`}
                              className="h-48 w-48 object-contain"
                            />
                            <p className="mt-2 text-[11px] text-slate-700 font-semibold text-center">
                              Scan PhonePe UPI QR & Pay Exact Rs. {event.registration_fee}
                            </p>
                            <p className="text-[10px] text-slate-500 text-center">
                              Supported via PhonePe, Google Pay, Paytm & BHIM UPI
                            </p>
                          </div>

                          <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2">
                            <div className="min-w-0">
                              <p className="text-[10px] text-slate-500">PhonePe UPI ID</p>
                              <p className="font-mono font-bold text-slate-900 dark:text-white truncate">
                                {paymentConfig.upi_id || '9036341673@ybl'}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                void handleCopy('UPI ID', paymentConfig.upi_id || '9036341673@ybl')
                              }
                              className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                            >
                              <Copy className="h-3 w-3" />
                              <span>Copy UPI ID</span>
                            </button>
                          </div>

                          {paymentConfig.upi_uri && (
                            <a
                              href={paymentConfig.upi_uri}
                              className="w-full flex items-center justify-center gap-1.5 rounded-lg border border-violet-300 dark:border-violet-700 bg-violet-50 dark:bg-violet-950/30 py-2 text-[11px] font-semibold text-violet-800 dark:text-violet-300 hover:bg-violet-100 dark:hover:bg-violet-950/50"
                            >
                              <Smartphone className="h-3.5 w-3.5" />
                              <span>Open PhonePe / UPI App (Rs. {event.registration_fee})</span>
                            </a>
                          )}

                          <div className="rounded-lg bg-slate-100 dark:bg-slate-900 px-3 py-2 text-[11px] text-slate-600 dark:text-slate-300 space-y-0.5">
                            <p className="font-semibold text-slate-800 dark:text-slate-200">
                              Payment Instructions:
                            </p>
                            <p>
                              1. Pay the exact fee of <span className="font-bold">Rs. {event.registration_fee}</span> to{' '}
                              <span className="font-mono font-semibold">{paymentConfig.upi_id || '9036341673@ybl'}</span>.
                            </p>
                            <p>
                              2. Copy your 12-digit UTR / transaction reference number from PhonePe / UPI history and submit it below.
                            </p>
                          </div>
                        </div>
                      ) : (
                        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 space-y-2.5 text-xs">
                          <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-800">
                            <span className="font-semibold text-slate-700 dark:text-slate-300">
                              NEFT / IMPS / RTGS Transfer
                            </span>
                            <span className="font-mono font-bold text-slate-900 dark:text-white">
                              Rs. {event.registration_fee}
                            </span>
                          </div>
                          {[
                            ['Account Holder', paymentConfig.account_holder_name],
                            ['Bank Name', paymentConfig.bank_name],
                            ['Account Number', paymentConfig.account_number],
                            ['IFSC Code', paymentConfig.ifsc_code],
                            ['Branch', paymentConfig.branch_name],
                          ]
                            .filter(([, v]) => Boolean(v))
                            .map(([label, val]) => (
                              <div key={label} className="flex items-center justify-between gap-2">
                                <span className="text-slate-500">{label}</span>
                                <div className="flex items-center gap-1.5">
                                  <span className="font-mono font-semibold text-slate-900 dark:text-white">
                                    {val}
                                  </span>
                                  {(label === 'Account Number' || label === 'IFSC Code') && (
                                    <button
                                      type="button"
                                      onClick={() => void handleCopy(label!, val!)}
                                      className="p-1 text-violet-700 dark:text-violet-400 hover:opacity-80 cursor-pointer"
                                      title={`Copy ${label}`}
                                    >
                                      <Copy className="h-3 w-3" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            ))}
                        </div>
                      )}

                      {/* Proof Submission Form */}
                      <form onSubmit={handleSubmitPayment} className="space-y-3">
                        {payMethod === 'BANK_TRANSFER' && (
                          <div>
                            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                              Transferred Amount (INR) — must equal Rs. {event.registration_fee}
                            </label>
                            <input
                              type="number"
                              step="0.01"
                              value={paidAmount}
                              onChange={(e) => setPaidAmount(e.target.value)}
                              required
                              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                            />
                          </div>
                        )}

                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                              {payMethod === 'UPI'
                                ? '12-Digit PhonePe / UPI UTR Number *'
                                : 'Bank Transfer UTR / Reference Number *'}
                            </label>
                            {payMethod === 'UPI' && (
                              <span
                                className={`text-[10px] font-mono font-semibold ${
                                  /^\d{12}$/.test(utrRef.trim())
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-slate-500'
                                }`}
                              >
                                {utrRef.replace(/\D/g, '').length}/12 digits
                              </span>
                            )}
                          </div>
                          <input
                            type="text"
                            value={utrRef}
                            onChange={(e) =>
                              setUtrRef(
                                payMethod === 'UPI'
                                  ? e.target.value.replace(/\D/g, '').slice(0, 12)
                                  : e.target.value
                              )
                            }
                            placeholder={
                              payMethod === 'UPI'
                                ? 'Enter 12-digit UTR (e.g. 610294857321)'
                                : 'e.g. IMPS92019283'
                            }
                            inputMode={payMethod === 'UPI' ? 'numeric' : 'text'}
                            minLength={payMethod === 'UPI' ? 12 : 6}
                            maxLength={payMethod === 'UPI' ? 12 : 32}
                            required
                            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tracking-wider"
                          />
                        </div>

                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                              Payment Screenshot (Optional · PNG, JPG, WebP)
                            </label>
                            {proofDataUrl && (
                              <button
                                type="button"
                                onClick={() => {
                                  setProofDataUrl('');
                                  setProofFileName('');
                                }}
                                className="text-[11px] font-semibold text-rose-600 hover:underline cursor-pointer"
                              >
                                Remove
                              </button>
                            )}
                          </div>
                          <label className="flex items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-3 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-violet-500 cursor-pointer">
                            <Upload className="h-4 w-4 text-violet-600" />
                            <span className="truncate">
                              {proofFileName || 'Optional: attach PhonePe payment screenshot'}
                            </span>
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              onChange={handleProofFileChange}
                              className="sr-only"
                            />
                          </label>
                          {proofDataUrl && (
                            <img
                              src={proofDataUrl}
                              alt="Uploaded payment proof preview"
                              className="mt-2 h-28 w-full object-contain rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                            />
                          )}
                        </div>

                        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                          Verification policy: Submitting a UTR or screenshot keeps your status as <span className="font-semibold">Pending Verification</span> until an Admin checks the transaction in the payment account (9036341673@ybl).
                        </p>

                        <button
                          type="submit"
                          disabled={submittingPayment}
                          className="w-full rounded-lg bg-violet-700 hover:bg-violet-800 text-white px-4 py-2.5 text-sm font-semibold transition-colors disabled:opacity-60 cursor-pointer"
                        >
                          {submittingPayment
                            ? 'Submitting Payment Details...'
                            : 'Submit Payment for Verification'}
                        </button>
                      </form>
                    </div>
                  )}
                </div>
              )
            ) : isSoldOut ? (
              <div className="space-y-4">
                <div className="rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 p-4 text-sm text-rose-800 dark:text-rose-200 space-y-1">
                  <p className="font-bold">SOLD OUT</p>
                  <p className="text-xs">
                    All {event.max_participants} seats are confirmed or currently held by active checkouts.
                  </p>
                </div>

                {event.waitlist_enabled === 1 &&
                  (event.status === 'Registration Open' || event.status === 'Upcoming') &&
                  (isGoogleVerified ? (
                    <button
                      type="button"
                      disabled={joiningWaitlist}
                      onClick={() => void handleJoinWaitlist()}
                      className="w-full rounded-lg border border-amber-500 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 px-4 py-2.5 text-sm font-semibold hover:bg-amber-100 cursor-pointer"
                    >
                      {joiningWaitlist ? 'Joining Waitlist...' : 'Join Waiting List'}
                    </button>
                  ) : (
                    <GoogleSignInButton
                      label="Continue with Google to Join Waitlist"
                      onSuccess={() => void loadDetail()}
                    />
                  ))}
              </div>
            ) : !isOpenForReg ? (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 text-sm text-slate-600 dark:text-slate-400">
                Registration is currently closed ({event.status}).
              </div>
            ) : !isGoogleVerified ? (
              <div className="space-y-4">
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 text-sm text-slate-700 dark:text-slate-300 space-y-1.5">
                  <p className="font-semibold text-slate-900 dark:text-white">
                    {user
                      ? 'Google Account Verification Required'
                      : 'Sign In with Google to Register'}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {user
                      ? `Currently signed in as ${user.email}. Please authenticate with Google to verify your email identity and unlock event registration.`
                      : event.event_type === 'PAID'
                        ? `Google Sign-In is required to reserve 1 of ${availSeats} available seats and complete Rs. ${event.registration_fee} payment.`
                        : 'Google Sign-In is required before registration. Your verified name, email, and photo will be populated automatically.'}
                  </p>
                </div>

                <GoogleSignInButton
                  label={user ? 'Verify with Google to Register' : 'Continue with Google to Register'}
                  onSuccess={() => void loadDetail()}
                />
              </div>
            ) : (
              <form onSubmit={handleRegister} className="space-y-4">
                <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/25 p-3 flex items-center gap-3 text-xs">
                  {user!.avatar_url ? (
                    <img
                      src={user!.avatar_url}
                      alt={user!.name}
                      referrerPolicy="no-referrer"
                      className="h-9 w-9 rounded-full object-cover border border-emerald-300 dark:border-emerald-700 shrink-0"
                    />
                  ) : (
                    <ShieldCheck className="h-5 w-5 text-emerald-600 shrink-0" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-slate-900 dark:text-white truncate">
                      {user!.name}
                    </p>
                    <p className="text-slate-600 dark:text-slate-300 truncate">{user!.email}</p>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded bg-emerald-600 text-white px-2 py-0.5 text-[10px] font-semibold shrink-0">
                    <ShieldCheck className="h-3 w-3" />
                    Google Verified
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Student Full Name (from Google Account)
                    </label>
                    <input
                      type="text"
                      value={studentName}
                      onChange={(e) => setStudentName(e.target.value)}
                      required
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Verified Google Email (One registration per email)
                    </label>
                    <input
                      type="email"
                      value={user!.email}
                      readOnly
                      aria-readonly="true"
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900/70 px-3 py-2 text-sm text-slate-700 dark:text-slate-300 cursor-not-allowed"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      USN
                    </label>
                    <input
                      type="text"
                      value={usn}
                      onChange={(e) => setUsn(e.target.value.toUpperCase())}
                      placeholder="4BD23IS001"
                      required
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono uppercase"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Phone Number
                    </label>
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+91 9845000000"
                      required
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Department
                    </label>
                    <select
                      value={department}
                      onChange={(e) => setDepartment(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-sm"
                    >
                      {DEPARTMENTS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Semester
                    </label>
                    <select
                      value={semester}
                      onChange={(e) => setSemester(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-sm"
                    >
                      {['1st Sem', '2nd Sem', '3rd Sem', '4th Sem', '5th Sem', '6th Sem', '7th Sem', '8th Sem'].map(
                        (s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        )
                      )}
                    </select>
                  </div>
                </div>

                {event.participation_type === 'BOTH' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Participation Mode
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setMode('INDIVIDUAL')}
                        className={`rounded-lg border py-2 text-xs font-semibold cursor-pointer ${
                          mode === 'INDIVIDUAL'
                            ? 'border-violet-600 bg-violet-600/10 text-violet-700 dark:text-violet-300'
                            : 'border-slate-300 dark:border-slate-700'
                        }`}
                      >
                        Individual
                      </button>
                      <button
                        type="button"
                        onClick={() => setMode('TEAM')}
                        className={`rounded-lg border py-2 text-xs font-semibold cursor-pointer ${
                          mode === 'TEAM'
                            ? 'border-violet-600 bg-violet-600/10 text-violet-700 dark:text-violet-300'
                            : 'border-slate-300 dark:border-slate-700'
                        }`}
                      >
                        Team ({event.min_team_size}–{event.max_team_size})
                      </button>
                    </div>
                  </div>
                )}

                {mode === 'TEAM' && (
                  <div className="space-y-3 pt-3 border-t border-slate-200 dark:border-slate-800">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          Team Name
                        </label>
                        <input
                          type="text"
                          value={teamName}
                          onChange={(e) => setTeamName(e.target.value)}
                          placeholder="e.g. ByteForce"
                          required
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          Team Leader
                        </label>
                        <input
                          type="text"
                          value={teamLeader}
                          onChange={(e) => setTeamLeader(e.target.value)}
                          required
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                        Additional Team Members ({teamMembers.length + 1}/{event.max_team_size} total)
                      </span>
                      {teamMembers.length + 1 < event.max_team_size && (
                        <button
                          type="button"
                          onClick={() =>
                            setTeamMembers((prev) => [
                              ...prev,
                              { member_name: '', member_usn: '', member_department: department },
                            ])
                          }
                          className="inline-flex items-center gap-1 text-xs font-semibold text-violet-700 dark:text-violet-400 hover:underline cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>Add Member</span>
                        </button>
                      )}
                    </div>

                    {teamMembers.map((m, idx) => (
                      <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                        <input
                          type="text"
                          value={m.member_name}
                          onChange={(e) =>
                            setTeamMembers((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, member_name: e.target.value } : x))
                            )
                          }
                          placeholder="Member Name"
                          required
                          className="col-span-6 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
                        />
                        <input
                          type="text"
                          value={m.member_usn}
                          onChange={(e) =>
                            setTeamMembers((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, member_usn: e.target.value.toUpperCase() } : x
                              )
                            )
                          }
                          placeholder="USN"
                          required
                          className="col-span-5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono"
                        />
                        <button
                          type="button"
                          onClick={() => setTeamMembers((prev) => prev.filter((_, i) => i !== idx))}
                          className="col-span-1 text-rose-600 hover:text-rose-700 p-1 cursor-pointer"
                          aria-label="Remove member"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className={`w-full rounded-lg text-white px-4 py-2.5 text-sm font-semibold transition-colors disabled:opacity-60 cursor-pointer ${
                    event.event_type === 'PAID'
                      ? 'bg-violet-700 hover:bg-violet-800'
                      : 'bg-emerald-700 hover:bg-emerald-800'
                  }`}
                >
                  {submitting
                    ? 'Processing...'
                    : event.event_type === 'PAID'
                      ? `Reserve Seat & Proceed to Pay Rs. ${event.registration_fee}`
                      : 'Register Free & Generate QR Pass'}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>

      <QrTicketModal registration={ticketModalReg} onClose={() => setTicketModalReg(null)} />
    </div>
  );
}
