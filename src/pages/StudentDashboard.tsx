import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Bell,
  Calendar,
  CheckCheck,
  CreditCard,
  Download,
  Hourglass,
  QrCode,
  Receipt,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { apiFetch, useAuth, useToast } from '../api.ts';
import { QrTicketModal } from '../components/QrTicketModal.tsx';
import { downloadCertificatePdf, downloadPaymentReceiptPdf } from '../utils/pdf.ts';
import type {
  AppPage,
  CertificateRecord,
  LeaderboardEntry,
  NotificationItem,
  PaymentRecord,
  Registration,
} from '../types.ts';

interface StudentDashboardProps {
  onNavigate: (page: AppPage, opts?: { eventId?: number }) => void;
}

export function StudentDashboard({ onNavigate }: StudentDashboardProps) {
  const { user, refreshUser, refreshNotifications, logout } = useAuth();
  const { pushToast } = useToast();
  const [tab, setTab] = useState<
    'registrations' | 'payments' | 'achievements' | 'notifications' | 'profile'
  >('registrations');
  const [registrations, setRegistrations] = useState<Registration[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [paymentStatusFilter, setPaymentStatusFilter] = useState<string>('ALL');
  const [certificates, setCertificates] = useState<CertificateRecord[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [myRank, setMyRank] = useState<LeaderboardEntry | null>(null);
  const [ticketReg, setTicketReg] = useState<Registration | null>(null);
  const [loading, setLoading] = useState(true);

  const [name, setName] = useState(user?.name || '');
  const [usn, setUsn] = useState(user?.usn || '');
  const [department, setDepartment] = useState(
    user?.department || 'Information Science & Engineering'
  );
  const [semester, setSemester] = useState(user?.semester || '5th Sem');
  const [phone, setPhone] = useState(user?.phone || '');
  const [savingProfile, setSavingProfile] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [regRes, payRes, certRes, notifRes, lbRes] = await Promise.all([
        apiFetch<{ registrations: Registration[] }>('/api/registrations/my'),
        apiFetch<{ payments: PaymentRecord[] }>('/api/payments/my'),
        apiFetch<{ certificates: CertificateRecord[] }>('/api/certificates/my'),
        apiFetch<{ notifications: NotificationItem[] }>('/api/notifications'),
        apiFetch<{ entries: LeaderboardEntry[] }>('/api/leaderboard?mode=overall'),
      ]);
      setRegistrations(regRes.registrations || []);
      setPayments(payRes.payments || []);
      setCertificates(certRes.certificates || []);
      setNotifications(notifRes.notifications || []);
      if (user) {
        const match = (lbRes.entries || []).find(
          (e) =>
            e.student_name.toLowerCase() === user.name.toLowerCase() ||
            (user.usn && e.usn.toLowerCase().includes(user.usn.slice(-3).toLowerCase()))
        );
        setMyRank(match || null);
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (user) {
      setName(user.name || '');
      setUsn(user.usn || '');
      if (user.department) setDepartment(user.department);
      if (user.semester) setSemester(user.semester);
      setPhone(user.phone || '');
    }
  }, [user]);

  const handleCancelRegistration = async (regId: number) => {
    try {
      await apiFetch(`/api/registrations/${regId}/cancel`, { method: 'POST' });
      pushToast('Registration cancelled and any reserved seat released.', 'info');
      void loadData();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to cancel', 'error');
    }
  };

  const handleMarkRead = async (id: number) => {
    await apiFetch(`/api/notifications/${id}/read`, { method: 'PATCH' });
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: 1 } : n)));
    void refreshNotifications();
  };

  const handleMarkAllRead = async () => {
    await apiFetch('/api/notifications/read-all', { method: 'POST' });
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
    void refreshNotifications();
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await apiFetch('/api/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({ name, usn, department, semester, phone }),
      });
      await refreshUser();
      pushToast('Student profile updated.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Update failed', 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const activeRegs = registrations.filter(
    (r) => r.status === 'CONFIRMED' || r.status === 'APPROVED'
  );
  const upcomingCount = activeRegs.filter((r) => r.event_status !== 'Completed').length;
  const completedCount = activeRegs.filter((r) => r.event_status === 'Completed').length;
  const unreadCount = notifications.filter((n) => n.is_read === 0).length;
  const pendingPaymentsCount = registrations.filter(
    (r) =>
      r.event_type === 'PAID' &&
      (r.payment_status === 'PENDING_PAYMENT' ||
        r.payment_status === 'SUBMITTED' ||
        r.payment_status === 'REJECTED') &&
      r.status !== 'CANCELLED'
  ).length;

  const filteredPayments =
    paymentStatusFilter === 'ALL'
      ? payments
      : payments.filter((p) => p.verification_status === paymentStatusFilter);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-6">
        <div className="flex items-center gap-4">
          {user?.avatar_url ? (
            <img
              src={user.avatar_url}
              alt={user.name}
              referrerPolicy="no-referrer"
              className="h-14 w-14 rounded-full object-cover border border-slate-200 dark:border-slate-700"
            />
          ) : (
            <div className="h-14 w-14 rounded-full bg-slate-900 dark:bg-slate-800 text-white font-display text-lg font-bold flex items-center justify-center">
              {(user?.name || 'ST').slice(0, 2).toUpperCase()}
            </div>
          )}
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
              Welcome, {user?.name}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {user?.email} · {user?.usn || 'USN pending'} · {user?.department || 'BIET Student'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('events')}
            className="rounded-lg bg-violet-700 hover:bg-violet-800 text-white px-4 py-2 text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            Browse Events
          </button>
          <button
            type="button"
            onClick={() => {
              void logout();
              onNavigate('home');
            }}
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            Logout
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs text-slate-500">Confirmed Events</p>
          <p className="mt-1 font-display text-2xl font-bold tabular-nums">{activeRegs.length}</p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs text-slate-500">Upcoming / Pending Pay</p>
          <p className="mt-1 font-display text-2xl font-bold tabular-nums text-violet-700 dark:text-violet-400">
            {upcomingCount} · {pendingPaymentsCount} pending
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs text-slate-500">Completed & Certificates</p>
          <p className="mt-1 font-display text-2xl font-bold tabular-nums">
            {completedCount} · {certificates.length} certs
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs text-slate-500">Leaderboard Rank</p>
          <p className="mt-1 font-display text-2xl font-bold tabular-nums text-amber-600 dark:text-amber-400">
            {myRank ? `#${myRank.rank} (${myRank.score} pts)` : 'Unranked'}
          </p>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
        {(
          [
            ['registrations', `My Registrations (${registrations.length})`],
            ['payments', `My Payments (${payments.length})`],
            ['achievements', `Achievements & Certificates (${certificates.length})`],
            ['notifications', `Notifications (${unreadCount})`],
            ['profile', 'My Profile'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              tab === key
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      {loading ? (
        <div className="h-48 rounded-xl bg-slate-200 dark:bg-slate-800 animate-pulse" />
      ) : tab === 'registrations' ? (
        <div className="space-y-4">
          {registrations.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center space-y-3">
              <Calendar className="h-8 w-8 mx-auto text-slate-400" />
              <p className="font-display text-lg font-bold">No event registrations yet</p>
              <p className="text-sm text-slate-500">
                Explore upcoming Free and Paid campus events to reserve seats and receive QR passes.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('events')}
                className="rounded-lg bg-violet-700 text-white px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                Explore Events
              </button>
            </div>
          ) : (
            registrations.map((reg) => {
              const ticketActive =
                (reg.status === 'CONFIRMED' || reg.status === 'APPROVED') &&
                (reg.event_type !== 'PAID' || reg.payment_status === 'VERIFIED');
              const needsPaymentAction =
                reg.event_type === 'PAID' &&
                reg.status !== 'CANCELLED' &&
                reg.status !== 'WAITLISTED' &&
                (reg.payment_status === 'PENDING_PAYMENT' || reg.payment_status === 'REJECTED');

              return (
                <div
                  key={reg.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono font-semibold text-violet-700 dark:text-violet-400">
                        {reg.registration_code}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                          reg.event_type === 'PAID'
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                            : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                        }`}
                      >
                        {reg.event_type === 'PAID' ? `PAID Rs.${reg.registration_fee}` : 'FREE'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>Reg Status: {reg.status}</span>
                      {reg.event_type === 'PAID' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-slate-700 dark:text-slate-200">
                            Payment:{' '}
                            {reg.payment_status === 'SUBMITTED'
                              ? 'Pending Verification'
                              : reg.payment_status === 'VERIFIED'
                                ? 'Approved'
                                : reg.payment_status}
                          </span>
                        </>
                      )}
                      {reg.attendance_marked === 1 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-emerald-600 font-semibold">Attendance Verified</span>
                        </>
                      )}
                    </div>
                    <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                      {reg.event_title}
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      {reg.event_date} · {reg.venue}
                      {reg.team_name ? ` · Team ${reg.team_name}` : ''}
                    </p>
                    {reg.payment_status === 'REJECTED' && reg.latest_rejection_reason && (
                      <p className="text-xs text-rose-600 dark:text-rose-400 font-medium">
                        Rejection reason: {reg.latest_rejection_reason}
                      </p>
                    )}
                    {reg.payment_status === 'SUBMITTED' && (
                      <p className="text-xs text-violet-700 dark:text-violet-300 flex items-center gap-1">
                        <Hourglass className="h-3.5 w-3.5" />
                        <span>
                          Pending Verification — Admin is checking your UTR in the payment account before confirming your seat and QR ticket.
                        </span>
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => onNavigate('event-detail', { eventId: reg.event_id })}
                      className={`rounded-lg px-3 py-2 text-xs font-semibold cursor-pointer ${
                        needsPaymentAction
                          ? 'bg-violet-700 hover:bg-violet-800 text-white'
                          : 'border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {needsPaymentAction
                        ? reg.payment_status === 'REJECTED'
                          ? 'Resubmit Payment Proof'
                          : 'Complete Payment'
                        : reg.event_status === 'Completed' && !reg.has_feedback
                          ? 'Rate Event'
                          : 'Event Page'}
                    </button>

                    {ticketActive && (
                      <button
                        type="button"
                        onClick={() => setTicketReg(reg)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 px-3.5 py-2 text-xs font-semibold hover:opacity-90 cursor-pointer"
                      >
                        <QrCode className="h-3.5 w-3.5" />
                        <span>QR Ticket</span>
                      </button>
                    )}

                    {reg.status !== 'CANCELLED' &&
                      reg.event_status !== 'Completed' &&
                      reg.event_status !== 'Ongoing' &&
                      reg.attendance_marked === 0 && (
                        <button
                          type="button"
                          onClick={() => void handleCancelRegistration(reg.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-400 px-3 py-2 text-xs font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          <span>Cancel</span>
                        </button>
                      )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : tab === 'payments' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <CreditCard className="h-5 w-5 text-violet-600" />
              <span>My Payment History</span>
            </h2>
            <select
              value={paymentStatusFilter}
              onChange={(e) => setPaymentStatusFilter(e.target.value)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold"
            >
              <option value="ALL">All Payments</option>
              <option value="SUBMITTED">Pending Verification</option>
              <option value="VERIFIED">Approved</option>
              <option value="REJECTED">Rejected</option>
              <option value="REFUNDED">Refunded</option>
            </select>
          </div>

          {filteredPayments.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center space-y-2">
              <Receipt className="h-8 w-8 mx-auto text-slate-400" />
              <p className="font-display text-lg font-bold">No payment records found</p>
              <p className="text-sm text-slate-500">
                Payments submitted for Paid Events appear here along with verification status and PDF receipts.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredPayments.map((p) => (
                <div
                  key={p.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col md:flex-row md:items-center justify-between gap-4"
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span
                        className={`rounded px-2 py-0.5 font-bold ${
                          p.verification_status === 'VERIFIED'
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : p.verification_status === 'REJECTED'
                              ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                              : p.verification_status === 'REFUNDED'
                                ? 'bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-300'
                                : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                        }`}
                      >
                        {p.verification_status === 'SUBMITTED'
                          ? 'Pending Verification'
                          : p.verification_status === 'VERIFIED'
                            ? 'Approved'
                            : p.verification_status}
                      </span>
                      {p.payment_submission_id && (
                        <span className="font-mono font-semibold text-violet-700 dark:text-violet-400">
                          {p.payment_submission_id}
                        </span>
                      )}
                      <span className="font-mono text-slate-500">{p.registration_code}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono font-bold text-slate-900 dark:text-white">
                        Rs. {p.amount}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{p.payment_method === 'UPI' ? 'PhonePe / UPI' : 'Bank Transfer'}</span>
                    </div>

                    <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                      {p.event_title}
                    </h3>

                    <p className="text-xs text-slate-500 font-mono">
                      UTR / Reference: {p.transaction_reference} · Submitted: {p.submitted_at}
                      {p.proof_filename ? ' · Screenshot attached' : ' · UTR only'}
                    </p>

                    {p.verification_status === 'REJECTED' && p.rejection_reason && (
                      <p className="text-xs text-rose-600 dark:text-rose-400 flex items-center gap-1.5 font-medium">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        <span>Rejection Reason: {p.rejection_reason}</span>
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {p.verification_status === 'VERIFIED' && (
                      <button
                        type="button"
                        onClick={() => void downloadPaymentReceiptPdf(p)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white px-3.5 py-2 text-xs font-semibold cursor-pointer"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>Download PDF Receipt</span>
                      </button>
                    )}
                    {p.verification_status === 'REJECTED' && (
                      <button
                        type="button"
                        onClick={() => onNavigate('event-detail', { eventId: p.event_id })}
                        className="rounded-lg bg-violet-700 hover:bg-violet-800 text-white px-3.5 py-2 text-xs font-semibold cursor-pointer"
                      >
                        Resubmit Payment Proof
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : tab === 'achievements' ? (
        <div className="space-y-4">
          {certificates.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center space-y-2">
              <Award className="h-8 w-8 mx-auto text-slate-400" />
              <p className="font-display text-lg font-bold">No certificates issued yet</p>
              <p className="text-sm text-slate-500">
                Verified participation and winner certificates appear here after event attendance verification and result publishing.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {certificates.map((cert) => (
                <div
                  key={cert.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-violet-700 dark:text-violet-400">
                        {cert.certificate_type.replace('_', ' ')}
                      </span>
                      <span className="font-mono text-slate-500">{cert.certificate_code}</span>
                    </div>
                    <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                      {cert.event_title}
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      {cert.achievement_text} · {cert.event_date}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void downloadCertificatePdf(cert)}
                    className="inline-flex items-center justify-center gap-2 rounded-lg bg-violet-700 hover:bg-violet-800 text-white px-4 py-2 text-xs font-semibold cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Download Official PDF Certificate</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : tab === 'notifications' ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <span className="inline-flex items-center gap-2 text-sm font-semibold">
              <Bell className="h-4 w-4 text-violet-600" />
              Notifications
            </span>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void handleMarkAllRead()}
                className="inline-flex items-center gap-1 text-xs font-semibold text-violet-700 dark:text-violet-400 hover:underline cursor-pointer"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                <span>Mark all read</span>
              </button>
            )}
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {notifications.length === 0 ? (
              <p className="p-8 text-center text-sm text-slate-500">No notifications yet.</p>
            ) : (
              notifications.map((n) => (
                <div
                  key={n.id}
                  className={`p-4 flex items-start justify-between gap-4 ${
                    n.is_read === 0 ? 'bg-violet-50/50 dark:bg-violet-950/20' : ''
                  }`}
                >
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      {n.title}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">{n.message}</p>
                    <p className="text-[11px] text-slate-400 mt-1">{n.created_at}</p>
                  </div>
                  {n.is_read === 0 && (
                    <button
                      type="button"
                      onClick={() => void handleMarkRead(n.id)}
                      className="text-xs font-semibold text-violet-700 dark:text-violet-400 hover:underline shrink-0 cursor-pointer"
                    >
                      Mark read
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      ) : (
        <form
          onSubmit={handleSaveProfile}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 max-w-2xl space-y-4"
        >
          <div className="flex items-center gap-2">
            <UserCheck className="h-5 w-5 text-violet-600" />
            <h2 className="font-display text-lg font-bold">Edit Student Profile</h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Full Name
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Verified Email (Locked)
              </label>
              <input
                type="email"
                value={user?.email || ''}
                disabled
                className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 px-3 py-2 text-sm opacity-75"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                USN
              </label>
              <input
                type="text"
                value={usn}
                onChange={(e) => setUsn(e.target.value.toUpperCase())}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono uppercase"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Phone Number
              </label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Department
              </label>
              <input
                type="text"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Semester
              </label>
              <input
                type="text"
                value={semester}
                onChange={(e) => setSemester(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={savingProfile}
            className="rounded-lg bg-violet-700 hover:bg-violet-800 text-white px-5 py-2.5 text-sm font-semibold cursor-pointer"
          >
            {savingProfile ? 'Saving...' : 'Save Profile'}
          </button>
        </form>
      )}

      <QrTicketModal registration={ticketReg} onClose={() => setTicketReg(null)} />
    </div>
  );
}
