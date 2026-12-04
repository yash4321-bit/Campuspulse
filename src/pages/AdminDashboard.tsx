import { useCallback, useEffect, useState } from 'react';
import {
  Award,
  CheckCircle2,
  CreditCard,
  Download,
  Eye,
  FileText,
  Plus,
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
import { downloadAdminAnalyticsPdf } from '../utils/pdf.ts';
import type {
  AppPage,
  CampusEvent,
  Category,
  FeedbackItem,
  PaymentRecord,
  Registration,
  User,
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
    | 'feedback'
    | 'audit'
  >('analytics');

  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [events, setEvents] = useState<CampusEvent[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [paymentFilter, setPaymentFilter] = useState<string>('ALL');
  const [paymentEventFilter, setPaymentEventFilter] = useState<string>('ALL');
  const [proofModal, setProofModal] = useState<{ payment: PaymentRecord; url: string } | null>(null);
  const [rejectModalPayment, setRejectModalPayment] = useState<PaymentRecord | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectNotes, setRejectNotes] = useState('');

  const [users, setUsers] = useState<User[]>([]);
  const [feedbackList, setFeedbackList] = useState<FeedbackItem[]>([]);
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

  // Category creation
  const [newCatName, setNewCatName] = useState('');

  const loadAll = useCallback(async () => {
    try {
      const [ovRes, evRes, payRes, usrRes, fbRes, logRes, msgRes] = await Promise.all([
        apiFetch<AdminOverview>('/api/admin/overview'),
        apiFetch<{ events: CampusEvent[] }>('/api/events?includeAll=1'),
        apiFetch<{ payments: PaymentRecord[] }>('/api/admin/payments'),
        apiFetch<{ users: User[] }>('/api/admin/users'),
        apiFetch<{ feedback: FeedbackItem[] }>('/api/feedback'),
        apiFetch<{ logs: typeof auditLogs }>('/api/admin/audit-logs'),
        apiFetch<{ messages: typeof contactMessages }>('/api/admin/contact-messages'),
      ]);
      setOverview(ovRes);
      setEvents(evRes.events || []);
      setPayments(payRes.payments || []);
      setUsers(usrRes.users || []);
      setFeedbackList(fbRes.feedback || []);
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

  const filteredPayments = payments.filter((p) => {
    if (paymentFilter !== 'ALL' && p.verification_status !== paymentFilter) return false;
    if (paymentEventFilter !== 'ALL' && String(p.event_id) !== paymentEventFilter) return false;
    return true;
  });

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
            ['payments', `Payment Verification (${overview?.stats.pendingPaymentVerifications || 0})`],
            ['events', `Events & Approvals (${overview?.pendingEvents.length || 0})`],
            ['registrations', 'Registrations'],
            ['attendance', 'QR Attendance'],
            ['results', `Winners & Leaderboard (${overview?.pendingResults.length || 0})`],
            ['users', 'Users & Organizers'],
            ['feedback', 'Feedback & Enquiries'],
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

      {/* Payment Verification Tab */}
      {tab === 'payments' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <CreditCard className="h-5 w-5 text-violet-600" />
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Manual Payment Verification Desk
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={paymentFilter}
                onChange={(e) => setPaymentFilter(e.target.value)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold"
              >
                <option value="ALL">All Statuses ({payments.length})</option>
                <option value="SUBMITTED">Submitted for Review</option>
                <option value="VERIFIED">Verified</option>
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

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500">
                <tr>
                  <th className="px-4 py-3">Reg ID & Student</th>
                  <th className="px-4 py-3">Event</th>
                  <th className="px-4 py-3">Method & Amount</th>
                  <th className="px-4 py-3">UTR / Reference</th>
                  <th className="px-4 py-3">Proof</th>
                  <th className="px-4 py-3">Status</th>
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
                          {p.registration_code}
                        </p>
                        <p className="font-semibold text-slate-900 dark:text-white">
                          {p.student_name}
                        </p>
                        <p className="text-slate-500">
                          {p.usn} · {p.department}
                        </p>
                      </td>
                      <td className="px-4 py-3 font-medium">
                        {p.event_title}
                        <p className="text-[11px] text-slate-400">{p.submitted_at}</p>
                      </td>
                      <td className="px-4 py-3 font-mono">
                        <p className="font-bold text-slate-900 dark:text-white">Rs. {p.amount}</p>
                        <p className="text-[11px] text-slate-500">{p.payment_method}</p>
                      </td>
                      <td className="px-4 py-3 font-mono font-semibold">{p.transaction_reference}</td>
                      <td className="px-4 py-3">
                        {p.proof_filename ? (
                          <button
                            type="button"
                            onClick={() => void handleOpenProofModal(p)}
                            className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            <span>View Proof</span>
                          </button>
                        ) : (
                          <span className="text-slate-400">Demo Seed</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                            p.verification_status === 'VERIFIED'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : p.verification_status === 'REJECTED'
                                ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                                : p.verification_status === 'REFUNDED'
                                  ? 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                                  : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                          }`}
                        >
                          {p.verification_status}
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
                            className="rounded bg-emerald-700 hover:bg-emerald-800 text-white px-2.5 py-1 font-semibold cursor-pointer"
                          >
                            Verify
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
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500">
              <tr>
                <th className="px-4 py-3">Ticket ID</th>
                <th className="px-4 py-3">Event</th>
                <th className="px-4 py-3">Student</th>
                <th className="px-4 py-3">USN / Dept</th>
                <th className="px-4 py-3">Payment</th>
                <th className="px-4 py-3">Attendance</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {overview.allRegistrations.map((r) => (
                <tr key={r.id}>
                  <td className="px-4 py-3 font-mono text-xs">{r.registration_code}</td>
                  <td className="px-4 py-3 text-xs font-medium">{r.event_title}</td>
                  <td className="px-4 py-3 font-semibold">{r.student_name}</td>
                  <td className="px-4 py-3 text-xs text-slate-500">
                    {r.usn} · {r.department}
                  </td>
                  <td className="px-4 py-3 text-xs font-mono">
                    {r.payment_status}
                  </td>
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
              ))}
            </tbody>
          </table>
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

      {/* Feedback & Enquiries Tab */}
      {tab === 'feedback' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 text-sm font-bold">
              Event Participant Feedback ({feedbackList.length})
            </div>
            <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-96 overflow-y-auto">
              {feedbackList.length === 0 ? (
                <p className="p-6 text-sm text-slate-500">No feedback submitted yet.</p>
              ) : (
                feedbackList.map((f) => (
                  <div key={f.id} className="p-4 space-y-1 text-xs">
                    <div className="flex justify-between font-semibold">
                      <span>
                        {f.event_title} · {f.student_name}
                      </span>
                      <span className="text-amber-600">{f.rating}/5</span>
                    </div>
                    <p className="text-slate-600 dark:text-slate-300">{f.comments}</p>
                    {f.suggestions && <p className="text-slate-400">Suggestion: {f.suggestions}</p>}
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 text-sm font-bold">
              Contact Form Enquiries ({contactMessages.length})
            </div>
            <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-96 overflow-y-auto">
              {contactMessages.length === 0 ? (
                <p className="p-6 text-sm text-slate-500">No contact enquiries yet.</p>
              ) : (
                contactMessages.map((m) => (
                  <div key={m.id} className="p-4 space-y-1 text-xs">
                    <p className="font-semibold">
                      {m.subject} · <span className="font-normal">{m.name} ({m.email})</span>
                    </p>
                    <p className="text-slate-600 dark:text-slate-300">{m.message}</p>
                  </div>
                ))
              )}
            </div>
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
                  Verify Payment & Confirm Ticket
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
    </div>
  );
}
