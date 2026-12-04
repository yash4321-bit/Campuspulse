import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Calendar, Download, MapPin, ShieldCheck, X } from 'lucide-react';
import type { Registration } from '../types.ts';
import { downloadTicketPdf } from '../utils/pdf.ts';

interface QrTicketModalProps {
  registration: Registration | null;
  onClose: () => void;
}

export function QrTicketModal({ registration, onClose }: QrTicketModalProps) {
  const [qrUrl, setQrUrl] = useState<string>('');
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    if (!registration) return;
    const payload = JSON.stringify({
      code: registration.registration_code,
      sig: registration.qr_secret,
    });
    QRCode.toDataURL(payload, { width: 280, margin: 2 })
      .then((url) => setQrUrl(url))
      .catch(() => setQrUrl(''));
  }, [registration]);

  if (!registration) return null;

  const handleDownload = async () => {
    setDownloading(true);
    try {
      await downloadTicketPdf(registration);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
        <div className="bg-slate-900 text-white px-6 py-4 flex items-center justify-between">
          <div>
            <p className="text-xs text-violet-300 font-medium">CampusPulse Digital Pass</p>
            <h3 className="font-display text-lg font-bold tracking-tight">
              {registration.event_title || 'Event Pass'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close ticket"
            className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-5">
            {qrUrl ? (
              <img
                src={qrUrl}
                alt={`QR Code for ${registration.registration_code}`}
                className="h-48 w-48 rounded-lg bg-white p-2 border border-slate-200"
              />
            ) : (
              <div className="h-48 w-48 flex items-center justify-center text-xs text-slate-500">
                Generating QR...
              </div>
            )}
            <p className="mt-3 font-mono text-sm font-semibold tracking-wider text-slate-900 dark:text-slate-100 tabular-nums">
              {registration.registration_code}
            </p>
            <p className="mt-1 flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>Status: {registration.status}</span>
              {registration.attendance_marked === 1 && <span>· Checked In</span>}
            </p>
          </div>

          <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Participant</dt>
              <dd className="font-semibold text-slate-900 dark:text-slate-100">
                {registration.student_name}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">USN</dt>
              <dd className="font-mono font-medium text-slate-900 dark:text-slate-100">
                {registration.usn}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Department</dt>
              <dd className="text-slate-900 dark:text-slate-100">{registration.department}</dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Participation</dt>
              <dd className="text-slate-900 dark:text-slate-100">
                {registration.participation_mode === 'TEAM'
                  ? `Team · ${registration.team_name}`
                  : 'Individual'}
              </dd>
            </div>
            <div className="col-span-2 flex items-center gap-4 pt-2 border-t border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300">
              <span className="flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 text-violet-600 dark:text-violet-400" />
                {registration.event_date} {registration.start_time ? `· ${registration.start_time}` : ''}
              </span>
              <span className="flex items-center gap-1.5 truncate">
                <MapPin className="h-3.5 w-3.5 text-violet-600 dark:text-violet-400" />
                {registration.venue}
              </span>
            </div>
          </dl>

          {registration.team_members && registration.team_members.length > 0 && (
            <div className="border-t border-slate-200 dark:border-slate-800 pt-3">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Team Members
              </p>
              <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-400">
                {registration.team_members.map((m, i) => (
                  <li key={i} className="flex justify-between">
                    <span>{m.member_name}</span>
                    <span className="font-mono">{m.member_usn}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex items-center gap-3 pt-1">
            <button
              type="button"
              onClick={handleDownload}
              disabled={downloading}
              className="flex-1 flex items-center justify-center gap-2 rounded-lg bg-violet-700 hover:bg-violet-800 text-white px-4 py-2.5 text-sm font-semibold transition-colors cursor-pointer"
            >
              <Download className="h-4 w-4" />
              <span>{downloading ? 'Preparing PDF...' : 'Download PDF Pass'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
