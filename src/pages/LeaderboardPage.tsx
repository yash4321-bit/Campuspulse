import { useEffect, useState } from 'react';
import { Award, Medal, Search, TrendingDown, TrendingUp, Trophy } from 'lucide-react';
import { apiFetch } from '../api.ts';
import type { CampusEvent, Category, LeaderboardEntry } from '../types.ts';

interface LeaderboardPageProps {
  events: CampusEvent[];
  categories: Category[];
}

export function LeaderboardPage({ events, categories }: LeaderboardPageProps) {
  const [mode, setMode] = useState<'overall' | 'event' | 'department' | 'team'>('overall');
  const [category, setCategory] = useState('ALL');
  const [eventId, setEventId] = useState<string>('');
  const [search, setSearch] = useState('');
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const params = new URLSearchParams({ mode });
    if (category !== 'ALL') params.set('category', category);
    if (mode === 'event' && eventId) params.set('eventId', eventId);
    if (search.trim()) params.set('search', search.trim());

    setLoading(true);
    apiFetch<{ entries: LeaderboardEntry[] }>(`/api/leaderboard?${params.toString()}`)
      .then((res) => setEntries(res.entries || []))
      .catch(() => setEntries([]))
      .finally(() => setLoading(false));
  }, [mode, category, eventId, search]);

  const completedOrAllEvents = events.filter((e) => e.approval_status === 'APPROVED');
  const podium = mode !== 'department' ? entries.slice(0, 3) : [];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Live Campus Leaderboard
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
            Rankings update automatically from administrator-verified competition results. Public USNs are partially masked for student privacy.
          </p>
        </div>

        <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 self-start">
          {(
            [
              ['overall', 'Overall'],
              ['event', 'By Event'],
              ['department', 'Departments'],
              ['team', 'Teams'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setMode(val)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                mode === val
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Filter Bar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="relative">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search student, department, or team..."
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

        {mode === 'event' ? (
          <select
            value={eventId}
            onChange={(e) => setEventId(e.target.value)}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
          >
            <option value="">All Events with Published Results</option>
            {completedOrAllEvents.map((ev) => (
              <option key={ev.id} value={ev.id}>
                {ev.title}
              </option>
            ))}
          </select>
        ) : (
          <div className="flex items-center justify-end text-xs text-slate-500 dark:text-slate-400 px-2">
            Showing {entries.length} ranked {mode === 'department' ? 'departments' : 'entries'}
          </div>
        )}
      </div>

      {/* Top 3 Podium Cards */}
      {!loading && podium.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5 items-stretch">
          {podium.map((entry, idx) => {
            const place = idx + 1;
            const styles =
              place === 1
                ? 'border-amber-300 dark:border-amber-700 bg-amber-50/50 dark:bg-amber-950/20'
                : place === 2
                  ? 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900'
                  : 'border-orange-300 dark:border-orange-800 bg-orange-50/40 dark:bg-orange-950/20';
            const badgeText = place === 1 ? '1st Place · Gold' : place === 2 ? '2nd Place · Silver' : '3rd Place · Bronze';

            return (
              <div key={`${entry.student_name}-${idx}`} className={`rounded-xl border p-5 flex flex-col justify-between ${styles}`}>
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100">
                      {place === 1 ? (
                        <Trophy className="h-4 w-4 text-amber-500" />
                      ) : place === 2 ? (
                        <Medal className="h-4 w-4 text-slate-500" />
                      ) : (
                        <Award className="h-4 w-4 text-orange-600" />
                      )}
                      {badgeText}
                    </span>
                    {entry.is_demo === 1 && (
                      <span className="text-[11px] text-slate-500">Demo Data</span>
                    )}
                  </div>
                  <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                    {entry.student_name}
                  </h2>
                  <p className="text-xs font-mono text-slate-600 dark:text-slate-400">
                    {entry.usn} · {entry.department}
                  </p>
                  {entry.team_name && (
                    <p className="text-xs font-medium text-violet-700 dark:text-violet-400">
                      Team: {entry.team_name}
                    </p>
                  )}
                </div>

                <div className="mt-4 pt-3 border-t border-slate-200/80 dark:border-slate-800 flex items-end justify-between">
                  <div className="text-xs text-slate-600 dark:text-slate-400 truncate max-w-[65%]">
                    {entry.achievement || entry.event_title}
                  </div>
                  <div className="text-right">
                    <span className="font-display text-2xl font-extrabold tabular-nums text-slate-900 dark:text-white">
                      {entry.score}
                    </span>
                    <span className="ml-1 text-xs text-slate-500">pts</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Rankings Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        {loading ? (
          <div className="p-8 space-y-3">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-10 rounded bg-slate-100 dark:bg-slate-800 animate-pulse" />
            ))}
          </div>
        ) : entries.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <p className="font-display text-lg font-bold text-slate-900 dark:text-white">
              No published rankings match this filter
            </p>
            <p className="text-sm text-slate-500">
              Scores appear automatically once competition results are approved and published by an administrator.
            </p>
          </div>
        ) : mode === 'department' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500">
                <tr>
                  <th className="px-5 py-3.5">Rank</th>
                  <th className="px-5 py-3.5">Department</th>
                  <th className="px-5 py-3.5 text-right">Participants</th>
                  <th className="px-5 py-3.5 text-right">Podium Awards</th>
                  <th className="px-5 py-3.5 text-right">Total Points</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {entries.map((row) => (
                  <tr key={row.department} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-5 py-3.5 font-mono font-bold tabular-nums">#{row.rank}</td>
                    <td className="px-5 py-3.5 font-semibold text-slate-900 dark:text-white">
                      {row.department}
                    </td>
                    <td className="px-5 py-3.5 text-right tabular-nums">{row.participant_count}</td>
                    <td className="px-5 py-3.5 text-right tabular-nums">{row.awards}</td>
                    <td className="px-5 py-3.5 text-right font-mono font-bold tabular-nums text-violet-700 dark:text-violet-400">
                      {row.total_points}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500">
                <tr>
                  <th className="px-5 py-3.5">Rank</th>
                  <th className="px-5 py-3.5">Student / Team</th>
                  <th className="px-5 py-3.5">USN</th>
                  <th className="px-5 py-3.5">Department</th>
                  <th className="px-5 py-3.5">Event / Achievement</th>
                  <th className="px-5 py-3.5 text-right">Movement</th>
                  <th className="px-5 py-3.5 text-right">Points</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {entries.map((row, idx) => (
                  <tr key={`${row.usn}-${idx}`} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-5 py-3.5 font-mono font-bold tabular-nums">#{row.rank}</td>
                    <td className="px-5 py-3.5">
                      <p className="font-semibold text-slate-900 dark:text-white">
                        {row.student_name}
                      </p>
                      {row.team_name && (
                        <p className="text-xs text-violet-700 dark:text-violet-400">
                          Team {row.team_name}
                        </p>
                      )}
                    </td>
                    <td className="px-5 py-3.5 font-mono text-xs text-slate-600 dark:text-slate-400">
                      {row.usn}
                    </td>
                    <td className="px-5 py-3.5 text-xs text-slate-600 dark:text-slate-400">
                      {row.department}
                    </td>
                    <td className="px-5 py-3.5">
                      <p className="text-xs font-medium text-slate-900 dark:text-slate-200">
                        {row.event_title}
                      </p>
                      <p className="text-xs text-slate-500">
                        {row.achievement}
                        {row.is_demo === 1 ? ' · Demo Data' : ''}
                      </p>
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono text-xs tabular-nums">
                      {row.rank_delta && row.rank_delta > 0 ? (
                        <span className="inline-flex items-center gap-0.5 text-emerald-600">
                          <TrendingUp className="h-3.5 w-3.5" />+{row.rank_delta}
                        </span>
                      ) : row.rank_delta && row.rank_delta < 0 ? (
                        <span className="inline-flex items-center gap-0.5 text-rose-600">
                          <TrendingDown className="h-3.5 w-3.5" />
                          {row.rank_delta}
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono font-bold tabular-nums text-violet-700 dark:text-violet-400">
                      {row.score}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
