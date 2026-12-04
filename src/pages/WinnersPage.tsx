import { useEffect, useState } from 'react';
import { Award, CheckCircle2, Medal, Search, ShieldCheck, Trophy } from 'lucide-react';
import { apiFetch } from '../api.ts';
import type { Category, WinnerRecord } from '../types.ts';

interface WinnersPageProps {
  categories: Category[];
}

export function WinnersPage({ categories }: WinnersPageProps) {
  const [winners, setWinners] = useState<WinnerRecord[]>([]);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('ALL');
  const [loading, setLoading] = useState(true);

  // Certificate verification lookup
  const [verifyCode, setVerifyCode] = useState('');
  const [verifiedCert, setVerifiedCert] = useState<{
    certificate_code: string;
    student_name: string;
    department: string;
    event_title: string;
    event_date: string;
    achievement_text: string;
    is_demo: number;
  } | null>(null);
  const [verifyError, setVerifyError] = useState('');

  useEffect(() => {
    const params = new URLSearchParams();
    if (category !== 'ALL') params.set('category', category);
    if (search.trim()) params.set('search', search.trim());
    setLoading(true);
    apiFetch<{ winners: WinnerRecord[] }>(`/api/winners?${params.toString()}`)
      .then((res) => setWinners(res.winners || []))
      .catch(() => setWinners([]))
      .finally(() => setLoading(false));
  }, [category, search]);

  const handleVerifyCertificate = async (e: React.FormEvent) => {
    e.preventDefault();
    setVerifyError('');
    setVerifiedCert(null);
    if (!verifyCode.trim()) return;
    try {
      const res = await apiFetch<{ certificate: typeof verifiedCert }>(
        `/api/certificates/verify/${encodeURIComponent(verifyCode.trim())}`
      );
      setVerifiedCert(res.certificate);
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : 'Certificate not found.');
    }
  };

  const spotlight = winners.find((w) => w.position === 1) || winners[0];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-10">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Competition Winners & Hall of Honors
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
            Celebrating verified student achievements across technical, cultural, sports, and academic events at BIET Davangere.
          </p>
        </div>
      </div>

      {/* Winner Spotlight */}
      {spotlight && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950 text-white p-6 sm:p-8 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          <div className="lg:col-span-8 space-y-3">
            <p className="text-xs font-semibold text-amber-300">
              Winner Spotlight · {spotlight.event_title}
              {spotlight.is_demo === 1 ? ' · Demo Data' : ''}
            </p>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-white">
              {spotlight.student_name}
              {spotlight.team_name ? ` — Team ${spotlight.team_name}` : ''}
            </h2>
            <p className="text-sm text-slate-300">
              {spotlight.achievement} · {spotlight.department} · {spotlight.event_date}
            </p>
          </div>
          <div className="lg:col-span-4 flex lg:justify-end">
            <div className="rounded-xl border border-slate-800 bg-slate-900 px-6 py-4 text-left lg:text-right">
              <p className="text-xs text-slate-400">Verified Competition Score</p>
              <p className="mt-1 font-display text-3xl font-extrabold tabular-nums text-amber-300">
                {spotlight.score} pts
              </p>
              <p className="mt-1 text-xs font-mono text-slate-400">{spotlight.usn}</p>
            </div>
          </div>
        </section>
      )}

      {/* Search & Category Filters */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="relative sm:col-span-2">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search winner name, event, department, or team..."
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3 py-2 text-sm"
          />
        </div>
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
        >
          <option value="ALL">All Categories</option>
          {categories.map((c) => (
            <option key={c.id} value={c.slug}>
              {c.name}
            </option>
          ))}
        </select>
      </div>

      {/* Winners Grid */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-48 rounded-xl bg-slate-200 dark:bg-slate-800 animate-pulse" />
          ))}
        </div>
      ) : winners.length === 0 ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center space-y-2">
          <p className="font-display text-lg font-bold text-slate-900 dark:text-white">
            No winner announcements found
          </p>
          <p className="text-sm text-slate-500">
            Published competition winners will appear here once approved by an administrator.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {winners.map((w) => {
            const medalConfig =
              w.position === 1
                ? {
                    label: '1st Place · Gold',
                    icon: Trophy,
                    accent: 'text-amber-600 dark:text-amber-400',
                    border: 'border-amber-200 dark:border-amber-800/70',
                  }
                : w.position === 2
                  ? {
                      label: '2nd Place · Silver',
                      icon: Medal,
                      accent: 'text-slate-600 dark:text-slate-300',
                      border: 'border-slate-300 dark:border-slate-700',
                    }
                  : {
                      label: '3rd Place · Bronze',
                      icon: Award,
                      accent: 'text-orange-600 dark:text-orange-400',
                      border: 'border-orange-200 dark:border-orange-800/70',
                    };
            const MedalIcon = medalConfig.icon;
            const initials = w.student_name
              .split(' ')
              .map((s) => s[0])
              .slice(0, 2)
              .join('')
              .toUpperCase();

            return (
              <article
                key={w.id}
                className={`rounded-xl border ${medalConfig.border} bg-white dark:bg-slate-900 p-5 flex flex-col justify-between space-y-4`}
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className={`inline-flex items-center gap-1.5 font-bold ${medalConfig.accent}`}>
                      <MedalIcon className="h-4 w-4" />
                      {medalConfig.label}
                    </span>
                    <span className="text-slate-500 tabular-nums">{w.event_date}</span>
                  </div>

                  <div className="flex items-center gap-3.5">
                    {w.student_avatar ? (
                      <img
                        src={w.student_avatar}
                        alt={w.student_name}
                        referrerPolicy="no-referrer"
                        className="h-12 w-12 rounded-full object-cover border border-slate-200 dark:border-slate-700"
                      />
                    ) : (
                      <div className="h-12 w-12 rounded-full bg-slate-900 dark:bg-slate-800 text-white font-display font-bold text-sm flex items-center justify-center shrink-0">
                        {initials}
                      </div>
                    )}
                    <div className="min-w-0">
                      <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white truncate">
                        {w.student_name}
                      </h3>
                      <p className="text-xs font-mono text-slate-500 truncate">
                        {w.usn} · {w.department}
                      </p>
                    </div>
                  </div>

                  <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1">
                    <p className="font-semibold text-slate-900 dark:text-slate-100">
                      {w.event_title} · <span className="font-normal">{w.category_name}</span>
                    </p>
                    <p>{w.achievement}</p>
                    {w.team_name && (
                      <p className="text-violet-700 dark:text-violet-400 font-medium">
                        Team: {w.team_name}
                      </p>
                    )}
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500">
                  <span>
                    {w.certificate_code ? `Cert: ${w.certificate_code}` : 'Verified Result'}
                    {w.is_demo === 1 ? ' · Demo Data' : ''}
                  </span>
                  <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                    {w.score} pts
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Certificate Verification Tool */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-violet-600" />
          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
            Verify Official Certificate ID
          </h2>
        </div>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Enter a CampusPulse certificate code (e.g. <code className="font-mono">BIET-CP-2026-DEMO-01</code>) to verify its authenticity.
        </p>

        <form onSubmit={handleVerifyCertificate} className="flex flex-col sm:flex-row gap-3 max-w-xl">
          <input
            type="text"
            value={verifyCode}
            onChange={(e) => setVerifyCode(e.target.value)}
            placeholder="BIET-CP-2026-..."
            className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
          />
          <button
            type="submit"
            className="rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 px-5 py-2 text-sm font-semibold hover:opacity-90 cursor-pointer whitespace-nowrap"
          >
            Verify Certificate
          </button>
        </form>

        {verifyError && <p className="text-sm text-rose-600">{verifyError}</p>}

        {verifiedCert && (
          <div className="rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 p-4 flex items-start gap-3">
            <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" />
            <div className="text-sm space-y-1">
              <p className="font-bold text-emerald-900 dark:text-emerald-200">
                Authentic BIET CampusPulse Certificate ({verifiedCert.certificate_code})
              </p>
              <p className="text-emerald-800 dark:text-emerald-300">
                Issued to <strong>{verifiedCert.student_name}</strong> ({verifiedCert.department}) for{' '}
                <strong>{verifiedCert.event_title}</strong> ({verifiedCert.event_date}) —{' '}
                {verifiedCert.achievement_text}.
              </p>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
