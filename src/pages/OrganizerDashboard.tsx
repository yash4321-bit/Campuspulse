import { useCallback, useEffect, useState } from 'react';
import { Award, Download, Plus, QrCode, Trophy, Users } from 'lucide-react';
import { apiFetch, downloadProtectedFile, useAuth, useToast } from '../api.ts';
import {
  EventConfigFormFields,
  createDefaultEventFormConfig,
  type EventFormConfigState,
} from '../components/EventConfigFormFields.tsx';
import { QrAttendanceScanner } from '../components/QrAttendanceScanner.tsx';
import type { AppPage, CampusEvent, Category, Registration } from '../types.ts';

interface OrganizerDashboardProps {
  categories: Category[];
  onEventsChanged: () => void;
  onNavigate: (page: AppPage) => void;
}

export function OrganizerDashboard({
  categories,
  onEventsChanged,
  onNavigate,
}: OrganizerDashboardProps) {
  const { user, logout } = useAuth();
  const { pushToast } = useToast();
  const [tab, setTab] = useState<'events' | 'registrations' | 'attendance' | 'results' | 'create'>(
    'events'
  );
  const [myEvents, setMyEvents] = useState<CampusEvent[]>([]);
  const [selectedEventId, setSelectedEventId] = useState<number | null>(null);
  const [registrations, setRegistrations] = useState<Registration[]>([]);
  const [results, setResults] = useState<
    Array<{
      id: number;
      student_name: string;
      usn: string;
      department: string;
      score: number;
      position: number;
      achievement: string;
      status: string;
    }>
  >([]);

  // Create event form
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState<number>(categories[0]?.id || 1);
  const [eventDate, setEventDate] = useState('2027-01-30');
  const [startTime, setStartTime] = useState('10:00');
  const [endTime, setEndTime] = useState('16:00');
  const [venue, setVenue] = useState('');
  const [deadline, setDeadline] = useState('2027-01-25');
  const [ptype, setPtype] = useState<'INDIVIDUAL' | 'TEAM' | 'BOTH'>('INDIVIDUAL');
  const [eligibility, setEligibility] = useState('Open to all BIET students');
  const [eventCfg, setEventCfg] = useState<EventFormConfigState>(createDefaultEventFormConfig);

  // Result submission form
  const [resRegId, setResRegId] = useState<string>('');
  const [resName, setResName] = useState('');
  const [resUsn, setResUsn] = useState('');
  const [resDept, setResDept] = useState('Information Science & Engineering');
  const [resScore, setResScore] = useState(100);
  const [resPos, setResPos] = useState(1);
  const [resAch, setResAch] = useState('1st Place — Gold Medalist');

  const loadEvents = useCallback(async () => {
    try {
      const data = await apiFetch<{ events: CampusEvent[] }>('/api/events?includeAll=1');
      const own = data.events.filter(
        (e) => e.organizer_id === user?.id || user?.role === 'ADMIN'
      );
      setMyEvents(own);
      if (own.length > 0 && !selectedEventId) {
        setSelectedEventId(own[0].id);
      }
    } catch {
      // ignore
    }
  }, [selectedEventId, user]);

  const loadSelectedEventDetails = useCallback(async (evId: number) => {
    try {
      const [regRes, resRes] = await Promise.all([
        apiFetch<{ registrations: Registration[] }>(`/api/events/${evId}/registrations`),
        apiFetch<{ results: typeof results }>(`/api/events/${evId}/results`),
      ]);
      setRegistrations(regRes.registrations || []);
      setResults(resRes.results || []);
    } catch {
      setRegistrations([]);
      setResults([]);
    }
  }, []);

  useEffect(() => {
    void loadEvents();
  }, [loadEvents]);

  useEffect(() => {
    if (selectedEventId) {
      void loadSelectedEventDetails(selectedEventId);
    }
  }, [selectedEventId, loadSelectedEventDetails]);

  if (user?.role === 'ORGANIZER' && user.organizer_approved !== 1) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <h1 className="font-display text-2xl font-bold">Organizer Approval Pending</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Your Event Organizer account is awaiting approval from a BIET CampusPulse Administrator.
        </p>
        <button
          type="button"
          onClick={() => {
            void logout();
            onNavigate('home');
          }}
          className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold cursor-pointer"
        >
          Sign Out
        </button>
      </div>
    );
  }

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/events', {
        method: 'POST',
        body: JSON.stringify({
          title,
          description,
          category_id: categoryId,
          event_date: eventDate,
          start_time: startTime,
          end_time: endTime,
          venue,
          registration_deadline: deadline,
          participation_type: ptype,
          eligibility,
          event_type: eventCfg.eventType,
          unlimited_capacity: eventCfg.unlimitedCapacity,
          max_participants: eventCfg.maxParticipants,
          registration_fee: eventCfg.eventType === 'PAID' ? eventCfg.fee : 0,
          reservation_minutes: eventCfg.reservationMinutes,
          waitlist_enabled: eventCfg.waitlistEnabled,
          payment_config: eventCfg.eventType === 'PAID' ? eventCfg.paymentConfig : undefined,
          status: 'Registration Open',
        }),
      });
      pushToast('Event submitted for administrator approval.', 'success');
      setTitle('');
      setDescription('');
      setVenue('');
      setEventCfg(createDefaultEventFormConfig());
      setTab('events');
      await loadEvents();
      onEventsChanged();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to create event', 'error');
    }
  };

  const handleRegStatus = async (regId: number, status: string) => {
    try {
      await apiFetch(`/api/registrations/${regId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      pushToast(`Registration updated to ${status}.`, 'success');
      if (selectedEventId) void loadSelectedEventDetails(selectedEventId);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Update failed', 'error');
    }
  };

  const handleSubmitResult = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEventId) return;
    try {
      await apiFetch(`/api/events/${selectedEventId}/results`, {
        method: 'POST',
        body: JSON.stringify({
          registration_id: resRegId ? Number(resRegId) : undefined,
          student_name: resName,
          usn: resUsn,
          department: resDept,
          score: resScore,
          position: resPos,
          achievement: resAch,
        }),
      });
      pushToast('Competition result submitted for admin publishing approval.', 'success');
      setResRegId('');
      setResName('');
      setResUsn('');
      void loadSelectedEventDetails(selectedEventId);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Submission failed', 'error');
    }
  };

  const handleIssueCertificates = async () => {
    if (!selectedEventId) return;
    try {
      const res = await apiFetch<{ issuedCount: number }>(
        `/api/events/${selectedEventId}/certificates/issue`,
        { method: 'POST' }
      );
      pushToast(`Issued ${res.issuedCount} verified certificate(s).`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Certificate issuance failed', 'error');
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-6">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Event Organizer Workspace
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {user?.name} · {user?.department}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setTab('create')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-violet-700 hover:bg-violet-800 text-white px-4 py-2 text-xs font-semibold cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>Create Event</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void logout();
              onNavigate('home');
            }}
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold cursor-pointer"
          >
            Logout
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
        {(
          [
            ['events', 'My Events'],
            ['registrations', 'Participants & Approvals'],
            ['attendance', 'QR Check-In Scanner'],
            ['results', 'Submit Results & Certificates'],
            ['create', 'New Event'],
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

      {tab === 'events' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {myEvents.map((ev) => (
            <div
              key={ev.id}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs text-slate-500">
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                      ev.event_type === 'PAID'
                        ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                        : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                    }`}
                  >
                    {ev.event_type === 'PAID' ? `PAID Rs.${ev.registration_fee}` : 'FREE'}
                  </span>
                  <span className="font-semibold">{ev.approval_status}</span>
                </div>
                <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                  {ev.title}
                </h3>
                <p className="text-xs text-slate-500 tabular-nums">
                  {ev.event_date} ·{' '}
                  {ev.event_type === 'FREE' && ev.unlimited_capacity === 1
                    ? `${ev.registered_count} joined (Unlimited)`
                    : `${ev.registered_count}/${ev.max_participants} confirmed (${ev.available_seats ?? 0} left)`}{' '}
                  · {ev.status}
                </p>
              </div>
              <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedEventId(ev.id);
                    setTab('registrations');
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs font-semibold cursor-pointer"
                >
                  <Users className="h-3.5 w-3.5" />
                  <span>Participants</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedEventId(ev.id);
                    setTab('attendance');
                  }}
                  className="inline-flex items-center gap-1 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 px-2.5 py-1.5 text-xs font-semibold cursor-pointer"
                >
                  <QrCode className="h-3.5 w-3.5" />
                  <span>Scan QR</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'registrations' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <select
              value={selectedEventId ?? ''}
              onChange={(e) => setSelectedEventId(Number(e.target.value))}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
            >
              {myEvents.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.title}
                </option>
              ))}
            </select>

            {selectedEventId && (
              <button
                type="button"
                onClick={() =>
                  void downloadProtectedFile(
                    `/api/admin/export/registrations.csv?eventId=${selectedEventId}`,
                    `event-${selectedEventId}-participants.csv`
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export CSV</span>
              </button>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500">
                <tr>
                  <th className="px-4 py-3">Ticket ID</th>
                  <th className="px-4 py-3">Student</th>
                  <th className="px-4 py-3">USN / Dept</th>
                  <th className="px-4 py-3">Mode</th>
                  <th className="px-4 py-3">Reg / Payment Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {registrations.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-3 font-mono text-xs">{r.registration_code}</td>
                    <td className="px-4 py-3 font-medium">{r.student_name}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {r.usn} · {r.department}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {r.participation_mode}
                      {r.team_name ? ` (${r.team_name})` : ''}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <span className="font-semibold">{r.status}</span>
                      <span className="text-slate-400"> · {r.payment_status}</span>
                    </td>
                    <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => void handleRegStatus(r.id, 'APPROVED')}
                        className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                      >
                        Approve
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
        </div>
      )}

      {tab === 'attendance' && (
        <QrAttendanceScanner
          events={myEvents}
          selectedEventId={selectedEventId}
          onSelectEvent={setSelectedEventId}
          onAttendanceUpdated={() => {
            if (selectedEventId) void loadSelectedEventDetails(selectedEventId);
          }}
        />
      )}

      {tab === 'results' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleSubmitResult}
            className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
          >
            <div className="flex items-center gap-2">
              <Trophy className="h-5 w-5 text-amber-500" />
              <h3 className="font-display text-base font-bold">Submit Competition Result</h3>
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">Event</label>
              <select
                value={selectedEventId ?? ''}
                onChange={(e) => setSelectedEventId(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                {myEvents.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.title}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">
                Pick Registered Participant (Optional)
              </label>
              <select
                value={resRegId}
                onChange={(e) => {
                  setResRegId(e.target.value);
                  const reg = registrations.find((r) => String(r.id) === e.target.value);
                  if (reg) {
                    setResName(reg.student_name);
                    setResUsn(reg.usn);
                    setResDept(reg.department);
                  }
                }}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="">Manual entry</option>
                {registrations.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.student_name} ({r.usn})
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <input
                type="text"
                value={resName}
                onChange={(e) => setResName(e.target.value)}
                placeholder="Student Name"
                required
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
              <input
                type="text"
                value={resUsn}
                onChange={(e) => setResUsn(e.target.value.toUpperCase())}
                placeholder="USN"
                required
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
              />
            </div>
            <input
              type="text"
              value={resDept}
              onChange={(e) => setResDept(e.target.value)}
              placeholder="Department"
              required
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-500 mb-1">Position (1, 2, 3, or 0)</label>
                <input
                  type="number"
                  min={0}
                  value={resPos}
                  onChange={(e) => setResPos(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">Score / Points</label>
                <input
                  type="number"
                  value={resScore}
                  onChange={(e) => setResScore(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <input
              type="text"
              value={resAch}
              onChange={(e) => setResAch(e.target.value)}
              placeholder="Achievement label"
              required
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
            <button
              type="submit"
              className="w-full rounded-lg bg-violet-700 hover:bg-violet-800 text-white py-2.5 text-sm font-semibold cursor-pointer"
            >
              Submit Results for Admin Publishing
            </button>
          </form>

          <div className="lg:col-span-7 space-y-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex items-center justify-between gap-4">
              <div>
                <h3 className="font-display text-base font-bold">Issue Verified Certificates</h3>
                <p className="text-xs text-slate-500">
                  Generates PDF certificates for attendance-verified participants and published winners.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleIssueCertificates()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 px-4 py-2 text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <Award className="h-4 w-4" />
                <span>Issue Certificates</span>
              </button>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 text-sm font-semibold">
                Submitted & Published Results
              </div>
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {results.length === 0 ? (
                  <p className="p-6 text-sm text-slate-500">No results submitted for this event yet.</p>
                ) : (
                  results.map((r) => (
                    <div key={r.id} className="px-5 py-3 flex items-center justify-between text-sm">
                      <div>
                        <p className="font-semibold">
                          #{r.position || '—'} · {r.student_name} ({r.usn})
                        </p>
                        <p className="text-xs text-slate-500">
                          {r.achievement} · Status: {r.status}
                        </p>
                      </div>
                      <span className="font-mono font-bold tabular-nums">{r.score} pts</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'create' && (
        <form
          onSubmit={handleCreateEvent}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 max-w-4xl space-y-4"
        >
          <h2 className="font-display text-lg font-bold">Propose New Campus Event</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Event Title
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Description
              </label>
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Category
              </label>
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Venue
              </label>
              <input
                type="text"
                value={venue}
                onChange={(e) => setVenue(e.target.value)}
                placeholder="BIET Seminar Hall"
                required
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Event Date
              </label>
              <input
                type="date"
                value={eventDate}
                onChange={(e) => setEventDate(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Registration Deadline
              </label>
              <input
                type="date"
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Start / End Time
              </label>
              <div className="flex gap-2">
                <input
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-sm"
                />
                <input
                  type="time"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-sm"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Participation Mode & Eligibility
              </label>
              <div className="flex gap-2">
                <select
                  value={ptype}
                  onChange={(e) => setPtype(e.target.value as 'INDIVIDUAL' | 'TEAM' | 'BOTH')}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-sm"
                >
                  <option value="INDIVIDUAL">Individual</option>
                  <option value="TEAM">Team</option>
                  <option value="BOTH">Both</option>
                </select>
                <input
                  type="text"
                  value={eligibility}
                  onChange={(e) => setEligibility(e.target.value)}
                  placeholder="Eligibility criteria"
                  className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-sm"
                />
              </div>
            </div>

            <EventConfigFormFields value={eventCfg} onChange={setEventCfg} />
          </div>
          <button
            type="submit"
            className="rounded-lg bg-violet-700 hover:bg-violet-800 text-white px-5 py-2.5 text-sm font-semibold cursor-pointer"
          >
            Submit Event for Admin Approval
          </button>
        </form>
      )}
    </div>
  );
}
