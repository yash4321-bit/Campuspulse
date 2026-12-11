import { useCallback, useEffect, useState } from 'react';
import {
  Award,
  CheckCircle2,
  CreditCard,
  Download,
  Eye,
  EyeOff,
  FileText,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { apiFetch, downloadProtectedFile, fetchProtectedObjectUrl, useAuth, useToast } from '../api.ts';
import { AnalyticsCharts } from '../components/AnalyticsCharts.tsx';
import {
  EventConfigFormFields,
  createDefaultEventFormConfig,
  type EventFormConfigState,
} from '../components/EventConfigFormFields.tsx';
import { QrAttendanceScanner } from '../components/QrAttendanceScanner.tsx';
import { StarRatingDisplay } from '../components/StarRating.tsx';
import { downloadAdminAnalyticsPdf } from '../utils/pdf.ts';
import type {
  AppPage,
  CampusEvent,
  Category,
  FeedbackItem,
  PaymentGatewayStatus,
  PaymentRecord,
  Registration,
  User,
  WebsiteReviewItem,
} from '../types.ts';

interface AdminDashboardProps {
  categories: Category[];
  onEventsChanged: () => void;
  onNavigate: (page: AppPage) => void;
}

interface AdminOverview {
  stats: {
    totalStudents: number;
    totalOrganizers: number;
    totalEvents: number;
    totalFreeEvents: number;
    totalPaidEvents: number;
    activeEvents: number;
    completedEvents: number;
    totalRegistrations: number;
    totalFreeRegistrations: number;
    totalPaidRegistrations: number;
    totalWinners: number;
    totalVerifiedPayments: number;
    pendingPaymentVerifications: number;
    rejectedPayments: number;
    totalCollectedRevenue: number;
    totalEventReviews?: number;
    hiddenEventReviews?: number;
    approvedWebsiteReviews?: number;
    pendingWebsiteReviews?: number;
    avgWebsiteRating?: number;
  };
  pendingEvents: CampusEvent[];
  pendingResults: Array<{
    id: number;
    event_id: number;
    event_title: string;
    student_name: string;
    usn: string;
    department: string;
    score: number;
    position: number;
    achievement: string;
    status: string;
  }>;
  recentRegistrations: Registration[];
  allRegistrations: Registration[];
  allResults: Array<{
    id: number;
    event_id: number;
    event_title: string;
    student_name: string;
    usn: string;
    department: string;
    score: number;
    position: number;
    achievement: string;
    status: string;
    is_demo: number;
  }>;
  seatStats: Array<{
    id: number;
    title: string;
    event_type: 'FREE' | 'PAID';
    max_participants: number;
    unlimited_capacity: number;
    confirmed_count: number;
    reserved_count: number;
    waitlist_count: number;
  }>;
  charts: {
    eventWise: Array<{ title: string; count: number }>;
    categoryWise: Array<{ category: string; registrations: number; events: number }>;
    monthlyTrend: Array<{ month: string; events: number; registrations: number }>;
    statusBreakdown: Array<{ status: string; count: number }>;
    freeVsPaid: Array<{ label: string; count: number }>;
    eventWiseRevenue: Array<{ title: string; revenue: number; verified_count: number }>;
    paymentMethodDistribution: Array<{ method: string; count: number; verified_amount: number }>;
    paymentVerificationStatus: Array<{ status: string; count: number }>;
  };
}

export function AdminDashboard({
  categories,
  onEventsChanged,
  onNavigate,
}: AdminDashboardProps) {
  const { user, logout } = useAuth();
  const { pushToast } = useToast();
  const [tab, setTab] = useState<
    | 'analytics'
    | 'payments'
    | 'events'
    | 'registrations'
    | 'attendance'
    | 'results'
    | 'users'
    | 'event-reviews'
    | 'website-reviews'
    | 'enquiries'
    | 'audit'
  >('analytics');

  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [events, setEvents] = useState<CampusEvent[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [gatewayStatus, setGatewayStatus] = useState<PaymentGatewayStatus | null>(null);
  const [paymentFilter, setPaymentFilter] = useState<string>('ALL');
  const [paymentEventFilter, setPaymentEventFilter] = useState<string>('ALL');
  const [proofModal, setProofModal] = useState<{ payment: PaymentRecord; url: string } | null>(null);
  const [rejectModalPayment, setRejectModalPayment] = useState<PaymentRecord | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectNotes, setRejectNotes] = useState('');

  const [users, setUsers] = useState<User[]>([]);
  const [feedbackList, setFeedbackList] = useState<FeedbackItem[]>([]);
  const [perEventReviewSummary, setPerEventReviewSummary] = useState<
    Array<{
      event_id: number;
      event_title: string;
      avg_rating: number | null;
      approved_count: number;
      hidden_count: number;
    }>
  >([]);
  const [eventReviewFilter, setEventReviewFilter] = useState<string>('ALL');
  const [eventReviewStatusFilter, setEventReviewStatusFilter] = useState<'ALL' | 'APPROVED' | 'HIDDEN'>('ALL');

  const [websiteReviews, setWebsiteReviews] = useState<WebsiteReviewItem[]>([]);
  const [websiteReviewSummary, setWebsiteReviewSummary] = useState<{
    averageApprovedRating: number;
    totalCount: number;
    approvedCount: number;
    pendingCount: number;
    rejectedCount: number;
  }>({
    averageApprovedRating: 0,
    totalCount: 0,
    approvedCount: 0,
    pendingCount: 0,
    rejectedCount: 0,
  });
  const [websiteReviewFilter, setWebsiteReviewFilter] = useState<'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED'>('ALL');
  const [rejectWebsiteModal, setRejectWebsiteModal] = useState<WebsiteReviewItem | null>(null);
  const [rejectWebsiteReason, setRejectWebsiteReason] = useState('');

  const [contactMessages, setContactMessages] = useState<
    Array<{ id: number; name: string; email: string; subject: string; message: string; created_at: string }>
  >([]);
  const [auditLogs, setAuditLogs] = useState<
    Array<{
      id: number;
      actor_name: string;
      actor_role: string;
      action: string;
      entity_type: string;
      details: string;
      created_at: string;
    }>
  >([]);
  const [selectedEventId, setSelectedEventId] = useState<number | null>(null);

  // New event form
  const [showEventForm, setShowEventForm] = useState(false);
  const [evTitle, setEvTitle] = useState('');
  const [evDesc, setEvDesc] = useState('');
  const [evCatId, setEvCatId] = useState<number>(categories[0]?.id || 1);
  const [evDate, setEvDate] = useState('2027-02-12');
  const [evDeadline, setEvDeadline] = useState('2027-02-08');
  const [evVenue, setEvVenue] = useState('BIET Auditorium');
  const [evMode, setEvMode] = useState<'INDIVIDUAL' | 'TEAM' | 'BOTH'>('INDIVIDUAL');
  const [evCfg, setEvCfg] = useState<EventFormConfigState>(createDefaultEventFormConfig);

  // New user / organizer form
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserRole, setNewUserRole] = useState<'ORGANIZER' | 'STUDENT' | 'ADMIN'>('ORGANIZER');
  const [newUserDept, setNewUserDept] = useState('Information Science & Engineering');

  // Direct Admin Result / Leaderboard Entry form
  const [resEventId, setResEventId] = useState<number>(1);
  const [resName, setResName] = useState('');
  const [resUsn, setResUsn] = useState('');
  const [resDept, setResDept] = useState('Information Science & Engineering');
  const [resScore, setResScore] = useState(100);
  const [resPos, setResPos] = useState(1);
  const [resAch, setResAch] = useState('1st Place — Gold Medalist');

  // Registrations filters
  const [regSearch, setRegSearch] = useState('');
  const [regEventFilter, setRegEventFilter] = useState('ALL');
  const [regTypeFilter, setRegTypeFilter] = useState<'ALL' | 'FREE' | 'PAID'>('ALL');
  const [regStatusFilter, setRegStatusFilter] = useState('ALL');
  const [regPayFilter, setRegPayFilter] = useState('ALL');
  const [regDeptFilter, setRegDeptFilter] = useState('ALL');

  // Category creation
  const [newCatName, setNewCatName] = useState('');

  const loadAll = useCallback(async () => {
    try {
      const [ovRes, evRes, payRes, gwRes, usrRes, fbRes, wrRes, logRes, msgRes] = await Promise.all([
        apiFetch<AdminOverview>('/api/admin/overview'),
        apiFetch<{ events: CampusEvent[] }>('/api/events?includeAll=1'),
        apiFetch<{ payments: PaymentRecord[] }>('/api/admin/payments'),
        apiFetch<PaymentGatewayStatus>('/api/payments/gateway-status'),
        apiFetch<{ users: User[] }>('/api/admin/users'),
        apiFetch<{
          feedback: FeedbackItem[];
          perEventSummary?: typeof perEventReviewSummary;
        }>('/api/feedback'),
        apiFetch<{
          summary: typeof websiteReviewSummary;
          reviews: WebsiteReviewItem[];
        }>('/api/admin/website-reviews'),
        apiFetch<{ logs: typeof auditLogs }>('/api/admin/audit-logs'),
        apiFetch<{ messages: typeof contactMessages }>('/api/admin/contact-messages'),
      ]);
      setOverview(ovRes);
      setEvents(evRes.events || []);
      setPayments(payRes.payments || []);
      setGatewayStatus(gwRes);
      setUsers(usrRes.users || []);
      setFeedbackList(fbRes.feedback || []);
      setPerEventReviewSummary(fbRes.perEventSummary || []);
      setWebsiteReviews(wrRes.reviews || []);
      if (wrRes.summary) setWebsiteReviewSummary(wrRes.summary);
      setAuditLogs(logRes.logs || []);
      setContactMessages(msgRes.messages || []);
      if ((evRes.events || []).length > 0 && !selectedEventId) {
        setSelectedEventId(evRes.events[0].id);
        setResEventId(evRes.events[0].id);
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to load admin data', 'error');
    }
  }, [pushToast, selectedEventId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleOpenProofModal = async (p: PaymentRecord) => {
    try {
      const url = await fetchProtectedObjectUrl(`/api/payments/${p.id}/proof`);
      setProofModal({ payment: p, url });
    } catch {
      pushToast('No uploaded screenshot image stored for this payment record.', 'info');
    }
  };

  const closeProofModal = () => {
    if (proofModal) {
      URL.revokeObjectURL(proofModal.url);
    }
    setProofModal(null);
  };

  const handlePaymentAction = async (
    paymentId: number,
    verification_status: 'VERIFIED' | 'REJECTED' | 'REFUNDED',
    rejection_reason?: string,
    admin_notes?: string
  ) => {
    try {
      await apiFetch(`/api/admin/payments/${paymentId}/verify`, {
        method: 'PATCH',
        body: JSON.stringify({
          verification_status,
          rejection_reason,
          admin_notes,
        }),
      });
      pushToast(`Payment marked ${verification_status}.`, 'success');
      setRejectModalPayment(null);
      setRejectReason('');
      setRejectNotes('');
      await loadAll();
      onEventsChanged();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Payment update failed', 'error');
    }
  };

  const handleEventApproval = async (eventId: number, approval_status: 'APPROVED' | 'REJECTED') => {
    await apiFetch(`/api/events/${eventId}/approval`, {
      method: 'PATCH',
      body: JSON.stringify({ approval_status }),
    });
    pushToast(`Event ${approval_status.toLowerCase()}.`, 'success');
    await loadAll();
    onEventsChanged();
  };

  const handleEventStatusChange = async (eventId: number, status: CampusEvent['status']) => {
    await apiFetch(`/api/events/${eventId}`, {
      method: 'PUT',
      body: JSON.stringify({ status }),
    });
    pushToast(`Event status changed to ${status}.`, 'success');
    await loadAll();
    onEventsChanged();
  };

  const handleDeleteEvent = async (eventId: number) => {
    await apiFetch(`/api/events/${eventId}`, { method: 'DELETE' });
    pushToast('Event deleted.', 'info');
    await loadAll();
    onEventsChanged();
  };

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/events', {
        method: 'POST',
        body: JSON.stringify({
          title: evTitle,
          description: evDesc,
          category_id: evCatId,
          event_date: evDate,
          registration_deadline: evDeadline,
          venue: evVenue,
          participation_type: evMode,
          event_type: evCfg.eventType,
          unlimited_capacity: evCfg.unlimitedCapacity,
          max_participants: evCfg.maxParticipants,
          registration_fee: evCfg.eventType === 'PAID' ? evCfg.fee : 0,
          reservation_minutes: evCfg.reservationMinutes,
          waitlist_enabled: evCfg.waitlistEnabled,
          payment_config: evCfg.eventType === 'PAID' ? evCfg.paymentConfig : undefined,
          status: 'Registration Open',
          is_featured: true,
        }),
      });
      pushToast('Event published.', 'success');
      setEvTitle('');
      setEvDesc('');
      setEvCfg(createDefaultEventFormConfig());
      setShowEventForm(false);
      await loadAll();
      onEventsChanged();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to create event', 'error');
    }
  };

  const handlePublishResult = async (resultId: number) => {
    await apiFetch(`/api/results/${resultId}/publish`, { method: 'PATCH' });
    pushToast('Result published to Winners & Leaderboard.', 'success');
    await loadAll();
  };

  const handleDeleteResult = async (resultId: number) => {
    await apiFetch(`/api/results/${resultId}`, { method: 'DELETE' });
    pushToast('Result record removed.', 'info');
    await loadAll();
  };

  const handleCreatePublishedResult = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch(`/api/events/${resEventId}/results`, {
      method: 'POST',
      body: JSON.stringify({
        student_name: resName,
        usn: resUsn,
        department: resDept,
        score: resScore,
        position: resPos,
        achievement: resAch,
        publish_now: true,
      }),
    });
    pushToast('Published new leaderboard & winner entry.', 'success');
    setResName('');
    setResUsn('');
    await loadAll();
  };

  const handleIssueCertificates = async (eventId: number) => {
    const res = await apiFetch<{ issuedCount: number }>(
      `/api/events/${eventId}/certificates/issue`,
      { method: 'POST' }
    );
    pushToast(`Issued ${res.issuedCount} verified PDF certificate(s).`, 'success');
    await loadAll();
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          name: newUserName,
          email: newUserEmail,
          password: newUserPassword,
          role: newUserRole,
          department: newUserDept,
        }),
      });
      pushToast(`Created ${newUserRole} account for ${newUserName}.`, 'success');
      setNewUserName('');
      setNewUserEmail('');
      setNewUserPassword('');
      await loadAll();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to create user', 'error');
    }
  };

  const handleUserUpdate = async (targetId: number, patch: Record<string, unknown>) => {
    try {
      await apiFetch(`/api/admin/users/${targetId}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      pushToast('User updated.', 'success');
      await loadAll();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Update failed', 'error');
    }
  };

  const handleRegStatus = async (regId: number, status: string) => {
    try {
      await apiFetch(`/api/registrations/${regId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      pushToast(`Registration marked ${status}.`, 'success');
      await loadAll();
      onEventsChanged();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Update failed', 'error');
    }
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCatName.trim()) return;
    try {
      await apiFetch('/api/admin/categories', {
        method: 'POST',
        body: JSON.stringify({ name: newCatName }),
      });
      setNewCatName('');
      pushToast('Category added.', 'success');
      onEventsChanged();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed', 'error');
    }
  };

  const handleClearDemoData = async () => {
    await apiFetch('/api/admin/demo-data', { method: 'DELETE' });
    pushToast('All sample demo records cleared.', 'info');
    await loadAll();
    onEventsChanged();
  };

  const handleEventReviewModeration = async (
    reviewId: number,
    moderation_status: 'APPROVED' | 'HIDDEN'
  ) => {
    try {
      await apiFetch(`/api/admin/event-reviews/${reviewId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          moderation_status,
          moderation_reason:
            moderation_status === 'HIDDEN' ? 'Hidden by Administrator during moderation' : undefined,
        }),
      });
      pushToast(
        moderation_status === 'HIDDEN'
          ? 'Event review hidden from public listings.'
          : 'Event review restored to public listings.',
        'success'
      );
      await loadAll();
      onEventsChanged();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to update event review', 'error');
    }
  };

  const handleDeleteEventReview = async (reviewId: number) => {
    try {
      await apiFetch(`/api/admin/event-reviews/${reviewId}`, { method: 'DELETE' });
      pushToast('Event review permanently deleted.', 'info');
      await loadAll();
      onEventsChanged();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to delete event review', 'error');
    }
  };

  const handleWebsiteReviewModeration = async (
    reviewId: number,
    moderation_status: 'APPROVED' | 'REJECTED',
    moderation_reason?: string
  ) => {
    try {
      await apiFetch(`/api/admin/website-reviews/${reviewId}`, {
        method: 'PATCH',
        body: JSON.stringify({ moderation_status, moderation_reason }),
      });
      pushToast(
        moderation_status === 'APPROVED'
          ? 'Website review approved and published.'
          : 'Website review rejected.',
        moderation_status === 'APPROVED' ? 'success' : 'info'
      );
      setRejectWebsiteModal(null);
      setRejectWebsiteReason('');
      await loadAll();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to moderate website review', 'error');
    }
  };

  const handleDeleteWebsiteReview = async (reviewId: number) => {
    try {
      await apiFetch(`/api/admin/website-reviews/${reviewId}`, { method: 'DELETE' });
      pushToast('Website review permanently deleted.', 'info');
      await loadAll();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to delete website review', 'error');
    }
  };

  const filteredPayments = payments.filter((p) => {
    if (paymentFilter !== 'ALL' && p.verification_status !== paymentFilter) return false;
    if (paymentEventFilter !== 'ALL' && String(p.event_id) !== paymentEventFilter) return false;
    return true;
  });

  const filteredEventReviews = feedbackList.filter((f) => {
    if (eventReviewFilter !== 'ALL' && String(f.event_id) !== eventReviewFilter) return false;
    const status = f.moderation_status || 'APPROVED';
    if (eventReviewStatusFilter !== 'ALL' && status !== eventReviewStatusFilter) return false;
    return true;
  });

  const filteredWebsiteReviews = websiteReviews.filter((w) => {
    const status = w.moderation_status || 'PENDING';
    if (websiteReviewFilter !== 'ALL' && status !== websiteReviewFilter) return false;
    return true;
  });

  const allRegistrations = overview?.allRegistrations || [];
  const registrationDepartments = Array.from(
    new Set(allRegistrations.map((r) => r.department).filter(Boolean))
  ).sort();

  const filteredRegistrations = allRegistrations.filter((r) => {
    if (regEventFilter !== 'ALL' && String(r.event_id) !== regEventFilter) return false;
    if (regTypeFilter !== 'ALL' && r.event_type !== regTypeFilter) return false;
    if (regStatusFilter !== 'ALL' && r.status !== regStatusFilter) return false;
    if (regPayFilter !== 'ALL' && r.payment_status !== regPayFilter) return false;
    if (regDeptFilter !== 'ALL' && r.department !== regDeptFilter) return false;
    if (regSearch.trim()) {
      const q = regSearch.trim().toLowerCase();
      const hay = `${r.student_name} ${r.email} ${r.usn} ${r.registration_code} ${r.event_title || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const buildFilteredRegistrationsCsvUrl = () => {
    const params = new URLSearchParams();
    if (regSearch.trim()) params.set('search', regSearch.trim());
    if (regEventFilter !== 'ALL') params.set('eventId', regEventFilter);
    if (regTypeFilter !== 'ALL') params.set('eventType', regTypeFilter);
    if (regStatusFilter !== 'ALL') params.set('status', regStatusFilter);
    if (regPayFilter !== 'ALL') params.set('paymentStatus', regPayFilter);
    if (regDeptFilter !== 'ALL') params.set('department', regDeptFilter);
    const qs = params.toString();
    return qs ? `/api/admin/export/registrations.csv?${qs}` : '/api/admin/export/registrations.csv';
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-6">
        <div className="flex items-center gap-3">
          <ShieldCheck className="h-7 w-7 text-violet-700 dark:text-violet-400" />
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
              CampusPulse Administration Console
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Signed in as {user?.name} ({user?.email})
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() =>
              void downloadProtectedFile(
                '/api/admin/export/registrations.csv',
                'campuspulse-registrations.csv'
              )
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export CSV</span>
          </button>

          {overview && (
            <button
              type="button"
              onClick={() =>
                downloadAdminAnalyticsPdf({
                  ...overview.stats,
                  eventWise: overview.charts.eventWise,
                  categoryWise: overview.charts.categoryWise,
                  eventWiseRevenue: overview.charts.eventWiseRevenue,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>PDF Report</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleClearDemoData()}
            className="rounded-lg border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-400 px-3.5 py-2 text-xs font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
          >
            Clear Demo Data
          </button>

          <button
            type="button"
            onClick={() => {
              void logout();
              onNavigate('home');
            }}
            className="rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 px-4 py-2 text-xs font-semibold cursor-pointer"
          >
            Logout
          </button>
        </div>
      </div>

      {/* KPI Grid (Platform + Revenue & Payment Metrics) */}
      {overview && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-[11px] text-slate-500">Total Collected Revenue</p>
              <p className="mt-1 font-display text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                Rs. {overview.stats.totalCollectedRevenue.toLocaleString('en-IN')}
              </p>
              <p className="text-[10px] text-slate-400 mt-0.5">Verified payments only</p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-[11px] text-slate-500">Pending Verification</p>
              <p className="mt-1 font-display text-2xl font-bold tabular-nums text-amber-600 dark:text-amber-400">
                {overview.stats.pendingPaymentVerifications}
              </p>
              <p className="text-[10px] text-slate-400 mt-0.5">
                Verified: {overview.stats.totalVerifiedPayments} · Rejected: {overview.stats.rejectedPayments}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-[11px] text-slate-500">Events (Free / Paid)</p>
              <p className="mt-1 font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                {overview.stats.totalEvents}
              </p>
              <p className="text-[10px] text-slate-400 mt-0.5">
                Free: {overview.stats.totalFreeEvents} · Paid: {overview.stats.totalPaidEvents}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-[11px] text-slate-500">Confirmed Regs</p>
              <p className="mt-1 font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                {overview.stats.totalRegistrations}
              </p>
              <p className="text-[10px] text-slate-400 mt-0.5">
                Free: {overview.stats.totalFreeRegistrations} · Paid: {overview.stats.totalPaidRegistrations}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-[11px] text-slate-500">Students & Organizers</p>
              <p className="mt-1 font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                {overview.stats.totalStudents} / {overview.stats.totalOrganizers}
              </p>
              <p className="text-[10px] text-slate-400 mt-0.5">
                Active Events: {overview.stats.activeEvents}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-[11px] text-slate-500">Winners & Completed</p>
              <p className="mt-1 font-display text-2xl font-bold tabular-nums text-violet-700 dark:text-violet-400">
                {overview.stats.totalWinners}
              </p>
              <p className="text-[10px] text-slate-400 mt-0.5">
                Completed Events: {overview.stats.completedEvents}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Workspace Tabs */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
        {(
          [
            ['analytics', 'Analytics & Overview'],
            ['payments', `Payment Management (${overview?.stats.pendingPaymentVerifications || 0})`],
            ['events', `Events & Approvals (${overview?.pendingEvents.length || 0})`],
            ['registrations', 'Registrations'],
            ['attendance', 'QR Attendance'],
            ['results', `Winners & Leaderboard (${overview?.pendingResults.length || 0})`],
            ['users', 'Users & Organizers'],
            ['event-reviews', `Event Reviews (${feedbackList.length})`],
            ['website-reviews', `Website Reviews (${websiteReviewSummary.pendingCount} pending)`],
            ['enquiries', `Enquiries (${contactMessages.length})`],
            ['audit', 'Audit Logs'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              tab === key
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Analytics Tab */}
      {tab === 'analytics' && overview && (
        <div className="space-y-8">
          <AnalyticsCharts
            eventWise={overview.charts.eventWise}
            categoryWise={overview.charts.categoryWise}
            monthlyTrend={overview.charts.monthlyTrend}
            statusBreakdown={overview.charts.statusBreakdown}
            freeVsPaid={overview.charts.freeVsPaid}
            eventWiseRevenue={overview.charts.eventWiseRevenue}
            paymentMethodDistribution={overview.charts.paymentMethodDistribution}
            paymentVerificationStatus={overview.charts.paymentVerificationStatus}
          />

          {/* Event-Wise Seat Availability Breakdown */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 text-sm font-bold">
              Live Seat Availability & Reservation Breakdown
            </div>
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500">
                <tr>
                  <th className="px-4 py-3">Event</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Capacity</th>
                  <th className="px-4 py-3">Confirmed</th>
                  <th className="px-4 py-3">Active Holds</th>
                  <th className="px-4 py-3">Waitlist</th>
                  <th className="px-4 py-3 text-right">Available</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {overview.seatStats.map((s) => {
                  const isUnlimited = s.event_type === 'FREE' && s.unlimited_capacity === 1;
                  const avail = isUnlimited
                    ? null
                    : Math.max(0, s.max_participants - s.confirmed_count - s.reserved_count);
                  return (
                    <tr key={s.id}>
                      <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">
                        {s.title}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                            s.event_type === 'PAID'
                              ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                              : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                          }`}
                        >
                          {s.event_type}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums">
                        {isUnlimited ? 'Unlimited' : s.max_participants}
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                        {s.confirmed_count}
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-amber-600">
                        {s.reserved_count}
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums">{s.waitlist_count}</td>
                      <td className="px-4 py-3 text-right font-mono font-bold tabular-nums">
                        {avail === null ? 'Unlimited' : avail === 0 ? 'SOLD OUT' : avail}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 text-sm font-bold">
                Pending Event Approvals
              </div>
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {overview.pendingEvents.length === 0 ? (
                  <p className="p-6 text-sm text-slate-500">All submitted events have been reviewed.</p>
                ) : (
                  overview.pendingEvents.map((ev) => (
                    <div key={ev.id} className="p-4 flex items-center justify-between gap-3">
                      <div>
                        <p className="font-semibold text-sm">{ev.title}</p>
                        <p className="text-xs text-slate-500">
                          {ev.organizer_name} · {ev.event_date} · {ev.event_type}
                        </p>
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => void handleEventApproval(ev.id, 'APPROVED')}
                          className="rounded-md bg-emerald-700 text-white px-2.5 py-1 text-xs font-semibold cursor-pointer"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleEventApproval(ev.id, 'REJECTED')}
                          className="rounded-md bg-rose-700 text-white px-2.5 py-1 text-xs font-semibold cursor-pointer"
                        >
                          Reject
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 text-sm font-bold">
                Recent Registrations
              </div>
              <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-72 overflow-y-auto">
                {overview.recentRegistrations.map((r) => (
                  <div key={r.id} className="px-5 py-3 flex items-center justify-between text-xs">
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-white">
                        {r.student_name} ({r.usn})
                      </p>
                      <p className="text-slate-500">
                        {r.event_title} · {r.status} ({r.payment_status})
                      </p>
                    </div>
                    <span className="font-mono text-slate-600 dark:text-slate-300">
                      {r.registration_code}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Payment Management Tab */}
      {tab === 'payments' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <CreditCard className="h-5 w-5 text-violet-600" />
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                  Payment Management & Verification Desk
                </h2>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Active mode:{' '}
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  {gatewayStatus?.mode === 'RAZORPAY'
                    ? 'Razorpay Automated (Webhook + Server Check)'
                    : gatewayStatus?.mode === 'CASHFREE'
                      ? 'Cashfree Automated (Webhook + Server Check)'
                      : `PhonePe UPI QR (${gatewayStatus?.manualUpiId || '9036341673@ybl'}) · Manual Admin Verification`}
                </span>
                {' · '}
                Razorpay/Cashfree Webhook Endpoints Ready
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={paymentFilter}
                onChange={(e) => setPaymentFilter(e.target.value)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold"
              >
                <option value="ALL">All Statuses ({payments.length})</option>
                <option value="SUBMITTED">Pending Verification</option>
                <option value="VERIFIED">Approved</option>
                <option value="REJECTED">Rejected</option>
                <option value="REFUNDED">Refunded</option>
              </select>

              <select
                value={paymentEventFilter}
                onChange={(e) => setPaymentEventFilter(e.target.value)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold"
              >
                <option value="ALL">All Paid Events</option>
                {events
                  .filter((e) => e.event_type === 'PAID')
                  .map((ev) => (
                    <option key={ev.id} value={ev.id}>
                      {ev.title}
                    </option>
                  ))}
              </select>
            </div>
          </div>

          {/* Payment Summary Metrics */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/20 p-4">
              <p className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                Total Successful Payments
              </p>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <p className="font-display text-2xl font-bold tabular-nums text-emerald-900 dark:text-emerald-200">
                  {overview?.stats.totalVerifiedPayments ??
                    payments.filter((p) => p.verification_status === 'VERIFIED').length}
                </p>
                <span className="font-mono text-xs font-bold text-emerald-700 dark:text-emerald-400">
                  Rs. {(overview?.stats.totalCollectedRevenue ?? 0).toLocaleString('en-IN')}
                </span>
              </div>
              <p className="text-[11px] text-emerald-700/80 dark:text-emerald-400/80 mt-0.5">
                Confirmed registrations & reserved seats
              </p>
            </div>

            <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/20 p-4">
              <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                Pending Payments
              </p>
              <p className="mt-1 font-display text-2xl font-bold tabular-nums text-amber-900 dark:text-amber-200">
                {overview?.stats.pendingPaymentVerifications ??
                  payments.filter((p) => p.verification_status === 'SUBMITTED').length}
              </p>
              <p className="text-[11px] text-amber-700/80 dark:text-amber-400/80 mt-0.5">
                Verify actual credit in 9036341673@ybl before approving
              </p>
            </div>

            <div className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/60 dark:bg-rose-950/20 p-4">
              <p className="text-xs font-semibold text-rose-800 dark:text-rose-300">
                Rejected Payments
              </p>
              <p className="mt-1 font-display text-2xl font-bold tabular-nums text-rose-900 dark:text-rose-200">
                {overview?.stats.rejectedPayments ??
                  payments.filter((p) => p.verification_status === 'REJECTED').length}
              </p>
              <p className="text-[11px] text-rose-700/80 dark:text-rose-400/80 mt-0.5">
                Temporary holds released automatically
              </p>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-4 py-2.5 text-xs text-slate-600 dark:text-slate-300 flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-violet-600 shrink-0" />
            <span>
              Verification rule: Only click <strong className="text-slate-900 dark:text-white">Approve</strong> after matching the 12-digit UTR and exact fee in your PhonePe Business / bank statement (<span className="font-mono font-semibold">9036341673@ybl</span>). Screenshots are optional and never auto-confirm seats.
            </span>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500">
                <tr>
                  <th className="px-4 py-3">Student & Gmail</th>
                  <th className="px-4 py-3">Event & Fee</th>
                  <th className="px-4 py-3">UTR Number & Paid</th>
                  <th className="px-4 py-3">Screenshot</th>
                  <th className="px-4 py-3">Submission Date</th>
                  <th className="px-4 py-3">Payment Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {filteredPayments.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                      No payment submissions match the selected filters.
                    </td>
                  </tr>
                ) : (
                  filteredPayments.map((p) => (
                    <tr key={p.id}>
                      <td className="px-4 py-3">
                        <p className="font-mono font-bold text-violet-700 dark:text-violet-400">
                          {p.payment_submission_id || p.registration_code}
                        </p>
                        <p className="font-semibold text-slate-900 dark:text-white">
                          {p.student_name}
                        </p>
                        <p className="text-[11px] text-slate-600 dark:text-slate-300">
                          {p.student_email || '—'}
                        </p>
                        <p className="text-[11px] text-slate-400">
                          {p.registration_code} · {p.usn}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-slate-900 dark:text-white">
                          {p.event_title}
                        </p>
                        <p className="font-mono text-[11px] text-slate-500 mt-0.5">
                          Event Fee: Rs. {p.event_fee ?? p.amount}
                        </p>
                      </td>
                      <td className="px-4 py-3 font-mono">
                        <p className="font-bold text-slate-900 dark:text-white">
                          {p.transaction_reference}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Rs. {p.amount} · {p.payment_method === 'UPI' ? 'PhonePe UPI' : 'Bank'}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        {p.proof_filename ? (
                          <button
                            type="button"
                            onClick={() => void handleOpenProofModal(p)}
                            className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            <span>View Screenshot</span>
                          </button>
                        ) : (
                          <span className="text-slate-400">Not uploaded</span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                        {p.submitted_at}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`rounded px-2 py-0.5 text-[10px] font-bold whitespace-nowrap ${
                            p.verification_status === 'VERIFIED'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : p.verification_status === 'REJECTED'
                                ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                                : p.verification_status === 'REFUNDED'
                                  ? 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                                  : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                          }`}
                        >
                          {p.verification_status === 'SUBMITTED'
                            ? 'Pending Verification'
                            : p.verification_status === 'VERIFIED'
                              ? 'Approved'
                              : p.verification_status === 'REJECTED'
                                ? 'Rejected'
                                : 'Refunded'}
                        </span>
                        {p.rejection_reason && (
                          <p className="text-[10px] text-rose-600 mt-1 max-w-[180px]">
                            {p.rejection_reason}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                        {p.verification_status !== 'VERIFIED' && (
                          <button
                            type="button"
                            onClick={() => void handlePaymentAction(p.id, 'VERIFIED')}
                            title="Confirm transaction in 9036341673@ybl before approving"
                            className="rounded bg-emerald-700 hover:bg-emerald-800 text-white px-2.5 py-1 font-semibold cursor-pointer"
                          >
                            Approve
                          </button>
                        )}
                        {p.verification_status !== 'REJECTED' && p.verification_status !== 'REFUNDED' && (
                          <button
                            type="button"
                            onClick={() => {
                              setRejectModalPayment(p);
                              setRejectReason('');
                              setRejectNotes('');
                            }}
                            className="rounded bg-rose-700 hover:bg-rose-800 text-white px-2.5 py-1 font-semibold cursor-pointer"
                          >
                            Reject
                          </button>
                        )}
                        {p.verification_status === 'VERIFIED' && (
                          <button
                            type="button"
                            onClick={() => void handlePaymentAction(p.id, 'REFUNDED')}
                            className="rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1 font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            Refund
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Events & Categories Tab */}
      {tab === 'events' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setShowEventForm(!showEventForm)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-violet-700 hover:bg-violet-800 text-white px-4 py-2 text-xs font-semibold cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>{showEventForm ? 'Close Event Form' : 'Create Official Event'}</span>
            </button>

            <form onSubmit={handleAddCategory} className="flex gap-2">
              <input
                type="text"
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
                placeholder="New Category Name..."
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
              />
              <button
                type="submit"
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold cursor-pointer"
              >
                Add Category
              </button>
            </form>
          </div>

          {showEventForm && (
            <form
              onSubmit={handleCreateEvent}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 grid grid-cols-1 sm:grid-cols-3 gap-4"
            >
              <input
                type="text"
                value={evTitle}
                onChange={(e) => setEvTitle(e.target.value)}
                placeholder="Event Title"
                required
                className="sm:col-span-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
              <select
                value={evCatId}
                onChange={(e) => setEvCatId(Number(e.target.value))}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <textarea
                rows={2}
                value={evDesc}
                onChange={(e) => setEvDesc(e.target.value)}
                placeholder="Event description..."
                required
                className="sm:col-span-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
              <input
                type="date"
                value={evDate}
                onChange={(e) => setEvDate(e.target.value)}
                required
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
              <input
                type="date"
                value={evDeadline}
                onChange={(e) => setEvDeadline(e.target.value)}
                required
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
              <input
                type="text"
                value={evVenue}
                onChange={(e) => setEvVenue(e.target.value)}
                placeholder="Venue"
                required
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
              <select
                value={evMode}
                onChange={(e) => setEvMode(e.target.value as 'INDIVIDUAL' | 'TEAM' | 'BOTH')}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="INDIVIDUAL">Individual</option>
                <option value="TEAM">Team</option>
                <option value="BOTH">Both</option>
              </select>
              <div className="sm:col-span-2" />

              <EventConfigFormFields value={evCfg} onChange={setEvCfg} />

              <button
                type="submit"
                className="sm:col-span-3 rounded-lg bg-violet-700 hover:bg-violet-800 text-white py-2.5 text-sm font-semibold cursor-pointer"
              >
                Save & Publish Event
              </button>
            </form>
          )}

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500">
                <tr>
                  <th className="px-4 py-3">Event</th>
                  <th className="px-4 py-3">Type / Fee</th>
                  <th className="px-4 py-3">Date & Venue</th>
                  <th className="px-4 py-3">Seats</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Approval</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {events.map((ev) => (
                  <tr key={ev.id}>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900 dark:text-white">{ev.title}</p>
                      <p className="text-xs text-slate-500">
                        {ev.category_name}
                        {ev.is_demo === 1 ? ' · Demo' : ''}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                          ev.event_type === 'PAID'
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                            : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                        }`}
                      >
                        {ev.event_type === 'PAID' ? `PAID Rs.${ev.registration_fee}` : 'FREE'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500 tabular-nums">
                      {ev.event_date} · {ev.venue}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs tabular-nums">
                      {ev.event_type === 'FREE' && ev.unlimited_capacity === 1
                        ? `${ev.registered_count} (Unlim)`
                        : `${ev.registered_count}/${ev.max_participants} (${ev.available_seats ?? 0} left)`}
                    </td>
                    <td className="px-4 py-3">
                      <select
                        value={ev.status}
                        onChange={(e) =>
                          void handleEventStatusChange(ev.id, e.target.value as CampusEvent['status'])
                        }
                        className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs"
                      >
                        {[
                          'Upcoming',
                          'Registration Open',
                          'Registration Closed',
                          'Ongoing',
                          'Completed',
                          'Cancelled',
                        ].map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-3 text-xs font-semibold">{ev.approval_status}</td>
                    <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                      {ev.approval_status !== 'APPROVED' && (
                        <button
                          type="button"
                          onClick={() => void handleEventApproval(ev.id, 'APPROVED')}
                          className="text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
                        >
                          Approve
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleIssueCertificates(ev.id)}
                        title="Issue verified participation & winner certificates"
                        className="text-xs font-semibold text-violet-700 dark:text-violet-400 hover:underline cursor-pointer"
                      >
                        Issue Certs
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteEvent(ev.id)}
                        className="text-rose-600 hover:text-rose-700 p-1 cursor-pointer inline-flex align-middle"
                        aria-label="Delete event"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Registrations Tab */}
      {tab === 'registrations' && overview && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-md">
                <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={regSearch}
                  onChange={(e) => setRegSearch(e.target.value)}
                  placeholder="Search student name, email, USN, ticket ID, or event..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3 py-2 text-xs"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-slate-500 tabular-nums">
                  Showing {filteredRegistrations.length} of {allRegistrations.length} registrations
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setRegSearch('');
                    setRegEventFilter('ALL');
                    setRegTypeFilter('ALL');
                    setRegStatusFilter('ALL');
                    setRegPayFilter('ALL');
                    setRegDeptFilter('ALL');
                  }}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Reset
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void downloadProtectedFile(
                      buildFilteredRegistrationsCsvUrl(),
                      'campuspulse-registrations-filtered.csv'
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-violet-700 hover:bg-violet-800 text-white px-3.5 py-1.5 text-xs font-semibold cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Export Filtered CSV</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
              <select
                value={regEventFilter}
                onChange={(e) => setRegEventFilter(e.target.value)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
              >
                <option value="ALL">All Events</option>
                {events.map((ev) => (
                  <option key={ev.id} value={String(ev.id)}>
                    {ev.title}
                  </option>
                ))}
              </select>

              <select
                value={regTypeFilter}
                onChange={(e) => setRegTypeFilter(e.target.value as 'ALL' | 'FREE' | 'PAID')}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
              >
                <option value="ALL">Free & Paid</option>
                <option value="FREE">Free Events Only</option>
                <option value="PAID">Paid Events Only</option>
              </select>

              <select
                value={regStatusFilter}
                onChange={(e) => setRegStatusFilter(e.target.value)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
              >
                <option value="ALL">All Reg Statuses</option>
                <option value="CONFIRMED">Confirmed</option>
                <option value="PENDING">Pending</option>
                <option value="WAITLISTED">Waitlisted</option>
                <option value="REJECTED">Rejected</option>
                <option value="CANCELLED">Cancelled</option>
              </select>

              <select
                value={regPayFilter}
                onChange={(e) => setRegPayFilter(e.target.value)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
              >
                <option value="ALL">All Payment Statuses</option>
                <option value="NOT_REQUIRED">Not Required (Free)</option>
                <option value="PENDING_PAYMENT">Pending Payment</option>
                <option value="SUBMITTED">Submitted (Awaiting Verify)</option>
                <option value="VERIFIED">Verified</option>
                <option value="REJECTED">Rejected</option>
                <option value="REFUNDED">Refunded</option>
              </select>

              <select
                value={regDeptFilter}
                onChange={(e) => setRegDeptFilter(e.target.value)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
              >
                <option value="ALL">All Departments</option>
                {registrationDepartments.map((dept) => (
                  <option key={dept} value={dept}>
                    {dept}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500">
                <tr>
                  <th className="px-4 py-3">Ticket ID</th>
                  <th className="px-4 py-3">Event</th>
                  <th className="px-4 py-3">Student & Email</th>
                  <th className="px-4 py-3">USN / Dept</th>
                  <th className="px-4 py-3">Payment</th>
                  <th className="px-4 py-3">Attendance</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {filteredRegistrations.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-xs text-slate-500">
                      No registrations match the current search or filter selection.
                    </td>
                  </tr>
                ) : (
                  filteredRegistrations.map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-3 font-mono text-xs">{r.registration_code}</td>
                      <td className="px-4 py-3 text-xs font-medium">
                        <p>{r.event_title}</p>
                        {r.event_type && (
                          <span className="text-[10px] text-slate-400 font-mono">
                            {r.event_type}
                            {r.event_type === 'PAID' ? ` · Rs. ${r.registration_fee ?? 0}` : ''}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-xs text-slate-900 dark:text-white">
                          {r.student_name}
                        </p>
                        <p className="text-[11px] text-slate-500">{r.email}</p>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500">
                        {r.usn} · {r.department}
                      </td>
                      <td className="px-4 py-3 text-xs font-mono">{r.payment_status}</td>
                      <td className="px-4 py-3 text-xs">
                        {r.attendance_marked === 1 ? 'Checked In' : 'Pending'}
                      </td>
                      <td className="px-4 py-3 text-xs font-semibold">{r.status}</td>
                      <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => void handleRegStatus(r.id, 'CONFIRMED')}
                          className="text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRegStatus(r.id, 'REJECTED')}
                          className="text-xs font-semibold text-rose-600 hover:underline cursor-pointer"
                        >
                          Reject
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Attendance Tab */}
      {tab === 'attendance' && (
        <QrAttendanceScanner
          events={events}
          selectedEventId={selectedEventId}
          onSelectEvent={setSelectedEventId}
          onAttendanceUpdated={() => void loadAll()}
        />
      )}

      {/* Results & Leaderboard Controls Tab */}
      {tab === 'results' && overview && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleCreatePublishedResult}
            className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3.5"
          >
            <h3 className="font-display text-base font-bold">
              Publish Official Winner / Score
            </h3>
            <select
              value={resEventId}
              onChange={(e) => setResEventId(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              {events.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.title}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={resName}
              onChange={(e) => setResName(e.target.value)}
              placeholder="Student Full Name"
              required
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
            <input
              type="text"
              value={resUsn}
              onChange={(e) => setResUsn(e.target.value.toUpperCase())}
              placeholder="USN (e.g. 4BD23IS001)"
              required
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
            />
            <input
              type="text"
              value={resDept}
              onChange={(e) => setResDept(e.target.value)}
              placeholder="Department"
              required
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
            <div className="grid grid-cols-2 gap-3">
              <input
                type="number"
                min={0}
                value={resPos}
                onChange={(e) => setResPos(Number(e.target.value))}
                placeholder="Position (1-3)"
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
              <input
                type="number"
                value={resScore}
                onChange={(e) => setResScore(Number(e.target.value))}
                placeholder="Points"
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <input
              type="text"
              value={resAch}
              onChange={(e) => setResAch(e.target.value)}
              placeholder="Achievement text"
              required
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
            <button
              type="submit"
              className="w-full rounded-lg bg-violet-700 hover:bg-violet-800 text-white py-2.5 text-sm font-semibold cursor-pointer"
            >
              Publish to Leaderboard & Winners
            </button>
          </form>

          <div className="lg:col-span-8 space-y-4">
            {overview.pendingResults.length > 0 && (
              <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/60 dark:bg-amber-950/20 p-4 space-y-2">
                <p className="text-xs font-bold text-amber-900 dark:text-amber-300">
                  Organizer Results Awaiting Publishing Approval
                </p>
                {overview.pendingResults.map((pr) => (
                  <div
                    key={pr.id}
                    className="flex items-center justify-between bg-white dark:bg-slate-900 rounded-lg px-3 py-2 border border-amber-200 dark:border-amber-800/60 text-xs"
                  >
                    <span>
                      <strong>{pr.event_title}</strong> — #{pr.position} {pr.student_name} ({pr.score}{' '}
                      pts)
                    </span>
                    <button
                      type="button"
                      onClick={() => void handlePublishResult(pr.id)}
                      className="rounded bg-emerald-700 text-white px-2.5 py-1 font-semibold cursor-pointer"
                    >
                      Approve & Publish
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Event</th>
                    <th className="px-4 py-3">Student</th>
                    <th className="px-4 py-3">Pos / Score</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {overview.allResults.map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-3 text-xs font-medium">{r.event_title}</td>
                      <td className="px-4 py-3">
                        <p className="font-semibold">{r.student_name}</p>
                        <p className="text-xs text-slate-500">
                          {r.usn} · {r.achievement}
                          {r.is_demo === 1 ? ' · Demo' : ''}
                        </p>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums">
                        #{r.position} · {r.score} pts
                      </td>
                      <td className="px-4 py-3 text-xs font-semibold">{r.status}</td>
                      <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                        {r.status !== 'PUBLISHED' && (
                          <button
                            type="button"
                            onClick={() => void handlePublishResult(r.id)}
                            className="text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
                          >
                            Publish
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleIssueCertificates(r.event_id)}
                          className="text-xs font-semibold text-violet-700 dark:text-violet-400 hover:underline cursor-pointer"
                          title="Generate Certificates"
                        >
                          <Award className="h-3.5 w-3.5 inline" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteResult(r.id)}
                          className="text-rose-600 hover:text-rose-700 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5 inline" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Users & Organizers Tab */}
      {tab === 'users' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleCreateUser}
            className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3.5"
          >
            <h3 className="font-display text-base font-bold">Add Organizer / User</h3>
            <input
              type="text"
              value={newUserName}
              onChange={(e) => setNewUserName(e.target.value)}
              placeholder="Full Name"
              required
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
            <input
              type="email"
              value={newUserEmail}
              onChange={(e) => setNewUserEmail(e.target.value)}
              placeholder="Email Address"
              required
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
            <input
              type="password"
              value={newUserPassword}
              onChange={(e) => setNewUserPassword(e.target.value)}
              placeholder="Password (min 8 chars)"
              minLength={8}
              required
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
            <select
              value={newUserRole}
              onChange={(e) => setNewUserRole(e.target.value as 'ORGANIZER' | 'STUDENT' | 'ADMIN')}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              <option value="ORGANIZER">Event Organizer</option>
              <option value="STUDENT">Student</option>
              <option value="ADMIN">Administrator</option>
            </select>
            <input
              type="text"
              value={newUserDept}
              onChange={(e) => setNewUserDept(e.target.value)}
              placeholder="Department"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
            <button
              type="submit"
              className="w-full rounded-lg bg-violet-700 hover:bg-violet-800 text-white py-2.5 text-sm font-semibold cursor-pointer"
            >
              Create Account
            </button>
          </form>

          <div className="lg:col-span-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500">
                <tr>
                  <th className="px-4 py-3">Name & Email</th>
                  <th className="px-4 py-3">Role / Auth</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="px-4 py-3">
                      <p className="font-semibold">{u.name}</p>
                      <p className="text-xs text-slate-500">
                        {u.email} {u.usn ? `· ${u.usn}` : ''}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <span className="font-semibold">{u.role}</span> · {u.auth_provider}
                      {u.role === 'ORGANIZER' && u.organizer_approved === 0 && ' (Pending)'}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {u.is_active === 1 ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                          <CheckCircle2 className="h-3.5 w-3.5" /> Active
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-rose-600">
                          <XCircle className="h-3.5 w-3.5" /> Disabled
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                      {u.role === 'ORGANIZER' && u.organizer_approved === 0 && (
                        <button
                          type="button"
                          onClick={() => void handleUserUpdate(u.id, { organizer_approved: 1 })}
                          className="text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
                        >
                          Approve Org
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          void handleUserUpdate(u.id, { is_active: u.is_active === 1 ? 0 : 1 })
                        }
                        className="text-xs font-semibold text-slate-600 dark:text-slate-300 hover:underline cursor-pointer"
                      >
                        {u.is_active === 1 ? 'Disable' : 'Enable'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SECTION 1: Event Review Management Tab */}
      {tab === 'event-reviews' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-[11px] text-slate-500">Total Event Reviews</p>
              <p className="mt-1 font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                {feedbackList.length}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-[11px] text-slate-500">Visible (Approved)</p>
              <p className="mt-1 font-display text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                {feedbackList.filter((f) => (f.moderation_status || 'APPROVED') === 'APPROVED').length}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-[11px] text-slate-500">Hidden Reviews</p>
              <p className="mt-1 font-display text-2xl font-bold tabular-nums text-rose-600 dark:text-rose-400">
                {feedbackList.filter((f) => f.moderation_status === 'HIDDEN').length}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-[11px] text-slate-500">Events With Reviews</p>
              <p className="mt-1 font-display text-2xl font-bold tabular-nums text-violet-700 dark:text-violet-400">
                {perEventReviewSummary.length}
              </p>
            </div>
          </div>

          {perEventReviewSummary.length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Per-Event Average Ratings (Visible Reviews Only)
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {perEventReviewSummary.map((summary) => (
                  <div
                    key={summary.event_id}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                        {summary.event_title}
                      </p>
                      <p className="text-[11px] text-slate-500 tabular-nums">
                        Visible: {summary.approved_count} · Hidden: {summary.hidden_count}
                      </p>
                    </div>
                    <StarRatingDisplay
                      rating={summary.avg_rating}
                      count={summary.approved_count}
                      size="xs"
                      emptyLabel="0"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              {(['ALL', 'APPROVED', 'HIDDEN'] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setEventReviewStatusFilter(status)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                    eventReviewStatusFilter === status
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {status === 'ALL' ? 'All Reviews' : status === 'APPROVED' ? 'Visible' : 'Hidden'}
                </button>
              ))}
            </div>

            <select
              value={eventReviewFilter}
              onChange={(e) => setEventReviewFilter(e.target.value)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-medium"
            >
              <option value="ALL">All Events ({feedbackList.length})</option>
              {events.map((ev) => (
                <option key={ev.id} value={String(ev.id)}>
                  {ev.title}
                </option>
              ))}
            </select>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800">
            {filteredEventReviews.length === 0 ? (
              <p className="p-8 text-center text-sm text-slate-500">
                No event reviews match the selected filters.
              </p>
            ) : (
              filteredEventReviews.map((f) => {
                const isHidden = f.moderation_status === 'HIDDEN';
                return (
                  <div
                    key={f.id}
                    className={`p-5 flex flex-col lg:flex-row lg:items-start justify-between gap-4 ${
                      isHidden ? 'bg-rose-50/40 dark:bg-rose-950/10' : ''
                    }`}
                  >
                    <div className="space-y-2 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-bold text-violet-700 dark:text-violet-400">
                          {f.event_title}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {f.student_name}
                        </span>
                        {f.student_email && (
                          <span className="text-slate-500">({f.student_email})</span>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="text-slate-500">{f.department}</span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={`font-semibold ${
                            isHidden
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {isHidden ? 'HIDDEN' : 'VISIBLE'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-xs">
                        <StarRatingDisplay rating={f.rating} size="sm" />
                        <span className="text-slate-500 tabular-nums">
                          Organization: {f.organization_rating}/5
                        </span>
                        <span className="text-slate-400 font-mono tabular-nums">
                          {(f.updated_at || f.created_at).slice(0, 10)}
                        </span>
                      </div>

                      <p className="text-sm text-slate-700 dark:text-slate-200">{f.comments}</p>
                      {f.suggestions && (
                        <p className="text-xs text-slate-500">
                          Suggestion: {f.suggestions}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          void handleEventReviewModeration(
                            f.id,
                            isHidden ? 'APPROVED' : 'HIDDEN'
                          )
                        }
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                          isHidden
                            ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
                            : 'border border-amber-400 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30'
                        }`}
                      >
                        {isHidden ? (
                          <>
                            <Eye className="h-3.5 w-3.5" />
                            <span>Restore</span>
                          </>
                        ) : (
                          <>
                            <EyeOff className="h-3.5 w-3.5" />
                            <span>Hide</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteEventReview(f.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-400 px-3 py-1.5 text-xs font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Delete</span>
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* SECTION 2: Website Review Management Tab */}
      {tab === 'website-reviews' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-[11px] text-slate-500">Avg Approved Website Rating</p>
              <p className="mt-1 font-display text-2xl font-bold tabular-nums text-violet-700 dark:text-violet-400">
                {websiteReviewSummary.approvedCount > 0
                  ? `${websiteReviewSummary.averageApprovedRating.toFixed(1)} / 5`
                  : '—'}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-[11px] text-slate-500">Pending Approval</p>
              <p className="mt-1 font-display text-2xl font-bold tabular-nums text-amber-600 dark:text-amber-400">
                {websiteReviewSummary.pendingCount}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-[11px] text-slate-500">Approved & Public</p>
              <p className="mt-1 font-display text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                {websiteReviewSummary.approvedCount}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-[11px] text-slate-500">Rejected</p>
              <p className="mt-1 font-display text-2xl font-bold tabular-nums text-rose-600 dark:text-rose-400">
                {websiteReviewSummary.rejectedCount}
              </p>
            </div>
          </div>

          <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
            {(['ALL', 'PENDING', 'APPROVED', 'REJECTED'] as const).map((status) => (
              <button
                key={status}
                type="button"
                onClick={() => setWebsiteReviewFilter(status)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                  websiteReviewFilter === status
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {status === 'ALL'
                  ? `All (${websiteReviews.length})`
                  : status === 'PENDING'
                    ? `Pending (${websiteReviewSummary.pendingCount})`
                    : status === 'APPROVED'
                      ? `Approved (${websiteReviewSummary.approvedCount})`
                      : `Rejected (${websiteReviewSummary.rejectedCount})`}
              </button>
            ))}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800">
            {filteredWebsiteReviews.length === 0 ? (
              <p className="p-8 text-center text-sm text-slate-500">
                No website reviews in this status.
              </p>
            ) : (
              filteredWebsiteReviews.map((wr) => (
                <div
                  key={wr.id}
                  className="p-5 flex flex-col lg:flex-row lg:items-start justify-between gap-4"
                >
                  <div className="space-y-2 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-bold text-slate-900 dark:text-white">
                        {wr.student_name}
                      </span>
                      {wr.student_email && (
                        <span className="text-slate-500">({wr.student_email})</span>
                      )}
                      {wr.department && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-slate-500">{wr.department}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span
                        className={`font-bold ${
                          wr.moderation_status === 'APPROVED'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : wr.moderation_status === 'REJECTED'
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {wr.moderation_status}
                      </span>
                    </div>

                    <div className="flex items-center gap-3">
                      <StarRatingDisplay rating={wr.rating} size="sm" />
                      <span className="text-xs font-mono text-slate-400 tabular-nums">
                        {(wr.updated_at || wr.created_at).slice(0, 10)}
                      </span>
                    </div>

                    <p className="text-sm text-slate-700 dark:text-slate-200">
                      {wr.feedback_text}
                    </p>
                    {wr.suggestions && (
                      <p className="text-xs text-slate-500">Suggestion: {wr.suggestions}</p>
                    )}
                    {wr.moderation_reason && (
                      <p className="text-xs text-rose-600 dark:text-rose-400">
                        Moderation Reason: {wr.moderation_reason}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {wr.moderation_status !== 'APPROVED' && (
                      <button
                        type="button"
                        onClick={() => void handleWebsiteReviewModeration(wr.id, 'APPROVED')}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white px-3 py-1.5 text-xs font-semibold cursor-pointer"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Approve</span>
                      </button>
                    )}
                    {wr.moderation_status !== 'REJECTED' && (
                      <button
                        type="button"
                        onClick={() => {
                          setRejectWebsiteModal(wr);
                          setRejectWebsiteReason('');
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-400 text-amber-800 dark:text-amber-300 px-3 py-1.5 text-xs font-semibold hover:bg-amber-50 dark:hover:bg-amber-950/30 cursor-pointer"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        <span>Reject</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleDeleteWebsiteReview(wr.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-400 px-3 py-1.5 text-xs font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Delete</span>
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Contact Enquiries Tab */}
      {tab === 'enquiries' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 text-sm font-bold">
            Contact Form Enquiries ({contactMessages.length})
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {contactMessages.length === 0 ? (
              <p className="p-8 text-center text-sm text-slate-500">No contact enquiries yet.</p>
            ) : (
              contactMessages.map((m) => (
                <div key={m.id} className="p-4 space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-semibold text-sm text-slate-900 dark:text-white">
                      {m.subject} · <span className="font-normal text-slate-600 dark:text-slate-400">{m.name} ({m.email})</span>
                    </p>
                    <span className="font-mono text-slate-400 tabular-nums">
                      {m.created_at.slice(0, 10)}
                    </span>
                  </div>
                  <p className="text-sm text-slate-600 dark:text-slate-300">{m.message}</p>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Audit Logs Tab */}
      {tab === 'audit' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500">
              <tr>
                <th className="px-4 py-3">Timestamp</th>
                <th className="px-4 py-3">Actor</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {auditLogs.map((log) => (
                <tr key={log.id}>
                  <td className="px-4 py-3 font-mono text-xs text-slate-500 whitespace-nowrap">
                    {log.created_at}
                  </td>
                  <td className="px-4 py-3 text-xs font-medium">
                    {log.actor_name} ({log.actor_role})
                  </td>
                  <td className="px-4 py-3 font-mono text-xs font-semibold text-violet-700 dark:text-violet-400">
                    {log.action}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                    {log.details}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Payment Proof Viewer Modal */}
      {proofModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <p className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Payment Screenshot Proof · {proofModal.payment.registration_code}
                </p>
                <p className="text-xs text-slate-500 font-mono">
                  UTR: {proofModal.payment.transaction_reference} · Rs. {proofModal.payment.amount}
                </p>
              </div>
              <button
                type="button"
                onClick={closeProofModal}
                className="rounded-lg p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Close proof preview"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-4 bg-slate-50 dark:bg-slate-950 flex justify-center">
              <img
                src={proofModal.url}
                alt="Student uploaded payment proof"
                className="max-h-[65vh] w-auto object-contain rounded-lg border border-slate-200 dark:border-slate-800"
              />
            </div>
            {proofModal.payment.verification_status === 'SUBMITTED' && (
              <div className="p-4 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const target = proofModal.payment;
                    closeProofModal();
                    setRejectModalPayment(target);
                  }}
                  className="rounded-lg bg-rose-700 text-white px-4 py-2 text-xs font-semibold cursor-pointer"
                >
                  Reject
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const id = proofModal.payment.id;
                    closeProofModal();
                    void handlePaymentAction(id, 'VERIFIED');
                  }}
                  className="rounded-lg bg-emerald-700 text-white px-4 py-2 text-xs font-semibold cursor-pointer"
                >
                  Approve Payment & Confirm Seat
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Payment Rejection Reason Modal */}
      {rejectModalPayment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handlePaymentAction(
                rejectModalPayment.id,
                'REJECTED',
                rejectReason,
                rejectNotes
              );
            }}
            className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Reject Payment · {rejectModalPayment.registration_code}
              </h3>
              <button
                type="button"
                onClick={() => setRejectModalPayment(null)}
                className="p-1 text-slate-500 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              UTR {rejectModalPayment.transaction_reference} (Rs. {rejectModalPayment.amount}) — Student will be notified and allowed to resubmit valid proof.
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Rejection Reason (Visible to Student)
              </label>
              <textarea
                rows={2}
                required
                minLength={3}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="e.g. UTR number not found in SBI statement, or blurred screenshot."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Internal Admin Notes (Optional)
              </label>
              <input
                type="text"
                value={rejectNotes}
                onChange={(e) => setRejectNotes(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectModalPayment(null)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-rose-700 hover:bg-rose-800 text-white px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                Reject & Release Seat
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Website Review Rejection Modal */}
      {rejectWebsiteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleWebsiteReviewModeration(
                rejectWebsiteModal.id,
                'REJECTED',
                rejectWebsiteReason
              );
            }}
            className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Reject Website Review · {rejectWebsiteModal.student_name}
              </h3>
              <button
                type="button"
                onClick={() => setRejectWebsiteModal(null)}
                className="p-1 text-slate-500 cursor-pointer"
                aria-label="Close modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Moderation Note (Visible to Student, Optional)
              </label>
              <textarea
                rows={2}
                value={rejectWebsiteReason}
                onChange={(e) => setRejectWebsiteReason(e.target.value)}
                placeholder="e.g. Please provide specific constructive feedback about the platform."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectWebsiteModal(null)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-rose-700 hover:bg-rose-800 text-white px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                Confirm Rejection
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
