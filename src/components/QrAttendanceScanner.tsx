import { useEffect, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { Camera, CheckCircle2, QrCode, Search, Upload, XCircle } from 'lucide-react';
import { apiFetch, useToast } from '../api.ts';
import type { CampusEvent, Registration } from '../types.ts';

interface QrAttendanceScannerProps {
  events: CampusEvent[];
  selectedEventId: number | null;
  onSelectEvent: (eventId: number) => void;
  onAttendanceUpdated?: () => void;
}

export function QrAttendanceScanner({
  events,
  selectedEventId,
  onSelectEvent,
  onAttendanceUpdated,
}: QrAttendanceScannerProps) {
  const { pushToast } = useToast();
  const [manualInput, setManualInput] = useState('');
  const [scanningCamera, setScanningCamera] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [lastResult, setLastResult] = useState<{
    ok: boolean;
    message: string;
    registration?: Registration;
  } | null>(null);
  const [attendanceRows, setAttendanceRows] = useState<Registration[]>([]);
  const [stats, setStats] = useState({ total: 0, present: 0, absent: 0 });
  const scannerRef = useRef<Html5Qrcode | null>(null);

  const loadAttendance = async (evId: number) => {
    try {
      const data = await apiFetch<{
        rows: Registration[];
        stats: { total: number; present: number; absent: number };
      }>(`/api/events/${evId}/attendance`);
      setAttendanceRows(data.rows);
      setStats(data.stats);
    } catch {
      setAttendanceRows([]);
    }
  };

  useEffect(() => {
    if (selectedEventId) {
      void loadAttendance(selectedEventId);
    }
  }, [selectedEventId]);

  useEffect(() => {
    return () => {
      if (scannerRef.current) {
        scannerRef.current.stop().catch(() => {});
      }
    };
  }, []);

  const verifyPayload = async (payload: string) => {
    if (!payload.trim()) return;
    setVerifying(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        message: string;
        registration: Registration;
      }>('/api/attendance/verify-qr', {
        method: 'POST',
        body: JSON.stringify({
          payload,
          event_id: selectedEventId || undefined,
        }),
      });
      setLastResult({ ok: true, message: res.message, registration: res.registration });
      pushToast(res.message, 'success');
      setManualInput('');
      if (selectedEventId) {
        await loadAttendance(selectedEventId);
      }
      onAttendanceUpdated?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Verification failed';
      setLastResult({ ok: false, message: msg });
      pushToast(msg, 'error');
    } finally {
      setVerifying(false);
    }
  };

  const startCamera = async () => {
    try {
      setScanningCamera(true);
      const scanner = new Html5Qrcode('cp-qr-reader');
      scannerRef.current = scanner;
      await scanner.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 220, height: 220 } },
        async (decodedText) => {
          await scanner.stop().catch(() => {});
          setScanningCamera(false);
          await verifyPayload(decodedText);
        },
        () => {}
      );
    } catch {
      setScanningCamera(false);
      pushToast(
        'Camera unavailable in this browser context. Use Ticket Code entry or QR image upload.',
        'info'
      );
    }
  };

  const stopCamera = async () => {
    if (scannerRef.current) {
      await scannerRef.current.stop().catch(() => {});
      scannerRef.current = null;
    }
    setScanningCamera(false);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const html5Qr = new Html5Qrcode('cp-qr-file-tmp');
      const decoded = await html5Qr.scanFile(file, true);
      await verifyPayload(decoded);
    } catch {
      pushToast('Could not detect a valid CampusPulse QR code in that image.', 'error');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
            QR Ticket Verification & Attendance Check-In
          </h3>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Scan student QR passes via camera, upload a QR ticket image, or verify by Ticket ID.
          </p>
        </div>
        <select
          value={selectedEventId ?? ''}
          onChange={(e) => onSelectEvent(Number(e.target.value))}
          className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
        >
          {events.map((ev) => (
            <option key={ev.id} value={ev.id}>
              {ev.title} ({ev.event_date})
            </option>
          ))}
        </select>
      </div>

      {/* Attendance Summary Strip */}
      <div className="grid grid-cols-3 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Confirmed Registrations</p>
          <p className="mt-1 font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {stats.total}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Verified Present</p>
          <p className="mt-1 font-display text-2xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
            {stats.present}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Pending Check-In</p>
          <p className="mt-1 font-display text-2xl font-bold tabular-nums text-amber-600 dark:text-amber-400">
            {stats.absent}
          </p>
        </div>
      </div>

      {/* Verification Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            {!scanningCamera ? (
              <button
                type="button"
                onClick={startCamera}
                className="flex items-center gap-2 rounded-lg bg-violet-700 hover:bg-violet-800 text-white px-4 py-2 text-sm font-semibold cursor-pointer"
              >
                <Camera className="h-4 w-4" />
                <span>Start Camera Scan</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={stopCamera}
                className="flex items-center gap-2 rounded-lg bg-rose-700 hover:bg-rose-800 text-white px-4 py-2 text-sm font-semibold cursor-pointer"
              >
                <XCircle className="h-4 w-4" />
                <span>Stop Scanner</span>
              </button>
            )}

            <label className="flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
              <Upload className="h-4 w-4" />
              <span>Scan QR Image</span>
              <input type="file" accept="image/*" onChange={handleFileUpload} className="hidden" />
            </label>
          </div>

          <div
            id="cp-qr-reader"
            className={`${scanningCamera ? 'min-h-[240px]' : 'hidden'} rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800`}
          />
          <div id="cp-qr-file-tmp" className="hidden" />

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void verifyPayload(manualInput);
            }}
            className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800"
          >
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Verify by Ticket ID (e.g. CP-2026-CS101) or QR JSON payload
            </label>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <QrCode className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={manualInput}
                  onChange={(e) => setManualInput(e.target.value)}
                  placeholder="Enter Ticket ID..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
              <button
                type="submit"
                disabled={verifying || !manualInput.trim()}
                className="rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 px-4 py-2 text-sm font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                {verifying ? 'Checking...' : 'Verify & Check In'}
              </button>
            </div>
          </form>

          {lastResult && (
            <div
              className={`rounded-lg border p-3.5 text-sm flex items-start gap-2.5 ${
                lastResult.ok
                  ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200'
                  : 'border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-900 dark:text-rose-200'
              }`}
            >
              {lastResult.ok ? (
                <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="h-5 w-5 text-rose-600 shrink-0 mt-0.5" />
              )}
              <div>
                <p className="font-semibold">{lastResult.message}</p>
                {lastResult.registration && (
                  <p className="text-xs mt-1 opacity-85">
                    {lastResult.registration.student_name} · {lastResult.registration.usn} ·{' '}
                    {lastResult.registration.department}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Participant Check-In Roster */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <span className="text-sm font-semibold text-slate-900 dark:text-white">
              Event Check-In Roster
            </span>
            <span className="text-xs text-slate-500 tabular-nums">
              {stats.present}/{stats.total} Checked In
            </span>
          </div>
          <div className="max-h-80 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
            {attendanceRows.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                <Search className="h-6 w-6 mx-auto mb-2 opacity-40" />
                No confirmed registrations for this event yet.
              </div>
            ) : (
              attendanceRows.map((row) => (
                <div key={row.id} className="px-5 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {row.student_name}
                    </p>
                    <p className="text-xs text-slate-500 font-mono">
                      {row.usn} · {row.registration_code}
                    </p>
                  </div>
                  {row.attendance_marked === 1 ? (
                    <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                      Present
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void verifyPayload(row.registration_code)}
                      className="rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                    >
                      Mark Present
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
