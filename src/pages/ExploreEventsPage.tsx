import { useEffect, useMemo, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, Grid3X3, MapPin, Search, Users } from 'lucide-react';
import { EventVisual } from '../components/EventVisual.tsx';
import { StarRatingDisplay } from '../components/StarRating.tsx';
import type { AppPage, CampusEvent, Category } from '../types.ts';

interface ExploreEventsPageProps {
  events: CampusEvent[];
  categories: Category[];
  initialCategory?: string;
  initialEventType?: 'ALL' | 'FREE' | 'PAID';
  initialCalendarMode?: boolean;
  onNavigate: (page: AppPage, opts?: { eventId?: number }) => void;
}

export function ExploreEventsPage({
  events,
  categories,
  initialCategory = 'ALL',
  initialEventType = 'ALL',
  initialCalendarMode = false,
  onNavigate,
}: ExploreEventsPageProps) {
  const [eventTypeTab, setEventTypeTab] = useState<'ALL' | 'FREE' | 'PAID'>(initialEventType);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState(initialCategory || 'ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [priceFilter, setPriceFilter] = useState<'ALL' | 'FREE' | 'UNDER_150' | 'ABOVE_150'>('ALL');
  const [seatFilter, setSeatFilter] = useState<'ALL' | 'AVAILABLE_ONLY' | 'UNLIMITED'>('ALL');
  const [dateFilter, setDateFilter] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'calendar'>(
    initialCalendarMode ? 'calendar' : 'grid'
  );
  const [calendarMonth, setCalendarMonth] = useState(() => new Date(2026, 11, 1));

  useEffect(() => {
    setEventTypeTab(initialEventType);
  }, [initialEventType]);

  useEffect(() => {
    setCategoryFilter(initialCategory || 'ALL');
  }, [initialCategory]);

  const filtered = useMemo(() => {
    return events.filter((ev) => {
      if (eventTypeTab !== 'ALL' && ev.event_type !== eventTypeTab) {
        return false;
      }
      if (categoryFilter !== 'ALL' && ev.category_slug !== categoryFilter && ev.category_name !== categoryFilter) {
        return false;
      }
      if (statusFilter !== 'ALL' && ev.status !== statusFilter) {
        return false;
      }
      if (priceFilter === 'FREE' && ev.event_type !== 'FREE') return false;
      if (priceFilter === 'UNDER_150' && (ev.event_type !== 'PAID' || ev.registration_fee > 150)) {
        return false;
      }
      if (priceFilter === 'ABOVE_150' && (ev.event_type !== 'PAID' || ev.registration_fee <= 150)) {
        return false;
      }

      if (seatFilter === 'UNLIMITED' && !(ev.event_type === 'FREE' && ev.unlimited_capacity === 1)) {
        return false;
      }
      if (seatFilter === 'AVAILABLE_ONLY') {
        const isUnlimited = ev.event_type === 'FREE' && ev.unlimited_capacity === 1;
        const avail =
          ev.available_seats !== null && ev.available_seats !== undefined
            ? ev.available_seats
            : Math.max(0, ev.max_participants - (ev.registered_count || 0));
        if (!isUnlimited && avail <= 0) return false;
      }

      if (dateFilter && ev.event_date !== dateFilter) {
        return false;
      }
      if (search) {
        const q = search.toLowerCase();
        return (
          ev.title.toLowerCase().includes(q) ||
          ev.description.toLowerCase().includes(q) ||
          ev.venue.toLowerCase().includes(q) ||
          ev.category_name.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [events, eventTypeTab, categoryFilter, statusFilter, priceFilter, seatFilter, dateFilter, search]);

  const freeCount = events.filter((e) => e.event_type === 'FREE').length;
  const paidCount = events.filter((e) => e.event_type === 'PAID').length;

  const calendarDays = useMemo(() => {
    const year = calendarMonth.getFullYear();
    const month = calendarMonth.getMonth();
    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: Array<{ day: number | null; dateStr: string }> = [];
    for (let i = 0; i < firstDay; i++) {
      cells.push({ day: null, dateStr: '' });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const mm = String(month + 1).padStart(2, '0');
      const dd = String(d).padStart(2, '0');
      cells.push({ day: d, dateStr: `${year}-${mm}-${dd}` });
    }
    return cells;
  }, [calendarMonth]);

  const monthLabel = calendarMonth.toLocaleString('en-US', { month: 'long', year: 'numeric' });

  const hasActiveFilters =
    Boolean(search) ||
    categoryFilter !== 'ALL' ||
    statusFilter !== 'ALL' ||
    priceFilter !== 'ALL' ||
    seatFilter !== 'ALL' ||
    Boolean(dateFilter);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Explore Campus Events
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
            Browse Free Events for instant registration or Paid Events with verified UPI/Bank seat booking.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Segmented All | Free | Paid Switch */}
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
            {(
              [
                ['ALL', `All (${events.length})`],
                ['FREE', `Free Events (${freeCount})`],
                ['PAID', `Paid Events (${paidCount})`],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setEventTypeTab(val)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  eventTypeTab === val
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Grid3X3 className="h-3.5 w-3.5" />
              <span>Grid</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('calendar')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                viewMode === 'calendar'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Calendar className="h-3.5 w-3.5" />
              <span>Calendar</span>
            </button>
          </div>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="relative lg:col-span-2">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search event, venue, or category..."
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3 py-2 text-sm text-slate-900 dark:text-slate-100"
          />
        </div>

        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
        >
          <option value="ALL">All Categories</option>
          {categories.map((c) => (
            <option key={c.id} value={c.slug}>
              {c.name}
            </option>
          ))}
        </select>

        <select
          value={priceFilter}
          onChange={(e) =>
            setPriceFilter(e.target.value as 'ALL' | 'FREE' | 'UNDER_150' | 'ABOVE_150')
          }
          className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
        >
          <option value="ALL">All Fees / Price</option>
          <option value="FREE">Free (Rs. 0)</option>
          <option value="UNDER_150">Paid up to Rs. 150</option>
          <option value="ABOVE_150">Paid above Rs. 150</option>
        </select>

        <select
          value={seatFilter}
          onChange={(e) =>
            setSeatFilter(e.target.value as 'ALL' | 'AVAILABLE_ONLY' | 'UNLIMITED')
          }
          className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
        >
          <option value="ALL">All Seat Types</option>
          <option value="AVAILABLE_ONLY">Seats Available Now</option>
          <option value="UNLIMITED">Unlimited Capacity</option>
        </select>

        <div className="flex gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs text-slate-900 dark:text-slate-100"
          >
            <option value="ALL">All Statuses</option>
            <option value="Registration Open">Open</option>
            <option value="Upcoming">Upcoming</option>
            <option value="Registration Closed">Closed / Full</option>
            <option value="Ongoing">Ongoing</option>
            <option value="Completed">Completed</option>
          </select>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setCategoryFilter('ALL');
                setStatusFilter('ALL');
                setPriceFilter('ALL');
                setSeatFilter('ALL');
                setDateFilter('');
              }}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {viewMode === 'calendar' ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              {monthLabel}
            </h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setCalendarMonth(
                    new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() - 1, 1)
                  )
                }
                className="rounded-lg border border-slate-300 dark:border-slate-700 p-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Previous month"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() =>
                  setCalendarMonth(
                    new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 1)
                  )
                }
                className="rounded-lg border border-slate-300 dark:border-slate-700 p-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Next month"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-7 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-semibold text-slate-500">
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
              <div key={d} className="px-3 py-2 text-center">
                {d}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 divide-x divide-y divide-slate-200 dark:divide-slate-800">
            {calendarDays.map((cell, idx) => {
              const dayEvents = cell.dateStr
                ? filtered.filter((ev) => ev.event_date === cell.dateStr)
                : [];
              const dayDeadlines = cell.dateStr
                ? filtered.filter((ev) => ev.registration_deadline === cell.dateStr)
                : [];
              return (
                <div
                  key={idx}
                  className="min-h-[112px] p-2 bg-white dark:bg-slate-900 flex flex-col gap-1"
                >
                  {cell.day && (
                    <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {cell.day}
                    </span>
                  )}
                  {dayEvents.map((ev) => (
                    <button
                      key={`ev-${ev.id}`}
                      type="button"
                      onClick={() => onNavigate('event-detail', { eventId: ev.id })}
                      className={`text-left rounded px-1.5 py-1 text-[11px] font-semibold truncate cursor-pointer ${
                        ev.event_type === 'PAID'
                          ? 'bg-amber-500/20 text-amber-900 dark:text-amber-200'
                          : 'bg-emerald-500/20 text-emerald-900 dark:text-emerald-200'
                      }`}
                      title={`${ev.title} (${ev.event_type})`}
                    >
                      {ev.title}
                    </button>
                  ))}
                  {dayDeadlines.map((ev) => (
                    <button
                      key={`dl-${ev.id}`}
                      type="button"
                      onClick={() => onNavigate('event-detail', { eventId: ev.id })}
                      className="text-left rounded bg-slate-500/15 text-slate-700 dark:text-slate-300 px-1.5 py-0.5 text-[10px] font-medium truncate cursor-pointer"
                      title={`Registration Deadline: ${ev.title}`}
                    >
                      Deadline: {ev.title}
                    </button>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center space-y-3">
          <p className="font-display text-lg font-bold text-slate-900 dark:text-white">
            No matching events found
          </p>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Try resetting filters or switching between Free Events and Paid Events.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filtered.map((ev) => {
            const isUnlimited = ev.event_type === 'FREE' && ev.unlimited_capacity === 1;
            const avail =
              ev.available_seats !== null && ev.available_seats !== undefined
                ? ev.available_seats
                : Math.max(0, ev.max_participants - (ev.registered_count || 0));
            const soldOut = !isUnlimited && avail <= 0;

            return (
              <article
                key={ev.id}
                className="group rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col justify-between hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
              >
                <div>
                  <div className="relative">
                    <EventVisual
                      imageUrl={ev.image_url}
                      title={ev.title}
                      categoryName={ev.category_name}
                      className="h-44 w-full"
                    />
                    <span
                      className={`absolute top-3 left-3 rounded-md px-2.5 py-1 text-[11px] font-bold tracking-wide shadow ${
                        ev.event_type === 'PAID'
                          ? 'bg-amber-500 text-slate-950'
                          : 'bg-emerald-600 text-white'
                      }`}
                    >
                      {ev.event_type === 'PAID' ? `PAID · Rs. ${ev.registration_fee}` : 'FREE'}
                    </span>
                    {soldOut && (
                      <span className="absolute top-3 right-3 rounded-md bg-rose-700 text-white px-2.5 py-1 text-[11px] font-bold">
                        SOLD OUT
                      </span>
                    )}
                  </div>
                  <div className="p-5 space-y-3">
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-medium text-violet-700 dark:text-violet-400">
                        {ev.category_name}
                      </span>
                      <span>{ev.status}</span>
                    </div>
                    <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white leading-snug">
                      {ev.title}
                    </h2>
                    <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2">
                      {ev.description}
                    </p>
                    <div className="space-y-1 text-xs text-slate-600 dark:text-slate-400 pt-1">
                      <p className="flex items-center gap-2 tabular-nums">
                        <Calendar className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        <span>
                          {ev.event_date} · {ev.start_time} – {ev.end_time}
                        </span>
                      </p>
                      <p className="flex items-center gap-2">
                        <MapPin className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">{ev.venue}</span>
                      </p>
                      <p className="flex items-center gap-2 tabular-nums">
                        <Users className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        <span className={soldOut ? 'text-rose-600 font-semibold' : ''}>
                          {isUnlimited
                            ? `Unlimited Seats (${ev.registered_count} joined)`
                            : soldOut
                              ? `SOLD OUT (${ev.registered_count}/${ev.max_participants})`
                              : `${avail} of ${ev.max_participants} seats left`}{' '}
                          · {ev.participation_type}
                        </span>
                      </p>
                      {((ev.feedback_count || 0) > 0 || ev.status === 'Completed') && (
                        <div className="pt-0.5">
                          <StarRatingDisplay
                            rating={ev.avg_rating}
                            count={ev.feedback_count}
                            size="xs"
                            emptyLabel="No reviews yet"
                          />
                        </div>
                      )}
                    </div>
                  </div>
                </div>
                <div className="px-5 pb-5 pt-3 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between">
                  <span className="text-xs text-slate-500 tabular-nums">
                    Deadline: {ev.registration_deadline}
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigate('event-detail', { eventId: ev.id })}
                    className={`rounded-lg px-3.5 py-2 text-xs font-semibold hover:opacity-90 cursor-pointer whitespace-nowrap ${
                      ev.event_type === 'PAID'
                        ? 'bg-violet-700 text-white'
                        : 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                    }`}
                  >
                    {ev.event_type === 'PAID' ? 'Register & Pay' : 'View Details'}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
