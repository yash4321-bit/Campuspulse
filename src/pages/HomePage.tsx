import { ArrowRight, Calendar, CreditCard, MapPin, Ticket, Trophy, Users } from 'lucide-react';
import { motion } from 'motion/react';
import { EventVisual } from '../components/EventVisual.tsx';
import { StarRatingDisplay } from '../components/StarRating.tsx';
import type { AppPage, CampusEvent, Category, PlatformStats, WinnerRecord } from '../types.ts';

interface HomePageProps {
  stats: PlatformStats | null;
  events: CampusEvent[];
  categories: Category[];
  winners: WinnerRecord[];
  onNavigate: (
    page: AppPage,
    opts?: { eventId?: number; category?: string; eventType?: 'ALL' | 'FREE' | 'PAID'; openCalendar?: boolean }
  ) => void;
}

function formatSeatLabel(ev: CampusEvent): { text: string; soldOut: boolean } {
  if (ev.event_type === 'FREE' && ev.unlimited_capacity === 1) {
    return { text: `Unlimited Seats · ${ev.registered_count} joined`, soldOut: false };
  }
  const avail =
    ev.available_seats !== null && ev.available_seats !== undefined
      ? ev.available_seats
      : Math.max(0, ev.max_participants - (ev.registered_count || 0));
  if (avail <= 0) {
    return { text: `SOLD OUT (${ev.registered_count}/${ev.max_participants})`, soldOut: true };
  }
  return {
    text: `${avail} seats left (${ev.registered_count}/${ev.max_participants})`,
    soldOut: false,
  };
}

export function HomePage({ stats, events, categories, winners, onNavigate }: HomePageProps) {
  const featured = events.filter((e) => e.is_featured === 1).slice(0, 6);
  const freeEvents = events.filter((e) => e.event_type === 'FREE');
  const paidEvents = events.filter((e) => e.event_type === 'PAID');
  const upcoming = events
    .filter((e) => e.status === 'Registration Open' || e.status === 'Upcoming')
    .slice(0, 5);
  const recentWinners = winners.slice(0, 3);

  return (
    <div className="space-y-20 pb-16">
      {/* Hero Section */}
      <section className="relative overflow-hidden border-b border-slate-200 dark:border-slate-800 bg-slate-950 text-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 lg:py-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35 }}
              className="lg:col-span-6 flex flex-col justify-center space-y-6"
            >
              <p className="text-xs font-medium tracking-wide text-violet-300">
                Bapuji Institute of Engineering & Technology (BIET), Davangere · Dept. of ISE
              </p>
              <h1
                className="font-display font-extrabold tracking-tight text-white leading-[1.08]"
                style={{ fontSize: 'clamp(2.25rem, 4vw, 3.6rem)', textWrap: 'balance' }}
              >
                Where Campus Talent Meets Opportunity.
              </h1>
              <p className="text-base sm:text-lg text-slate-300 leading-relaxed max-w-xl">
                Discover exciting college events, showcase your skills, compete with talented students and celebrate achievements.
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => onNavigate('events', { eventType: 'ALL' })}
                  className="inline-flex items-center gap-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white px-5 py-3 text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <span>Explore Events</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('events', { eventType: 'FREE' })}
                  className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/60 bg-emerald-950/50 hover:bg-emerald-900/60 text-emerald-200 px-4 py-3 text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <span>Free Events</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('events', { eventType: 'PAID' })}
                  className="inline-flex items-center gap-2 rounded-lg border border-amber-400/50 bg-amber-950/40 hover:bg-amber-900/50 text-amber-200 px-4 py-3 text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <span>Paid Events</span>
                </button>
              </div>
            </motion.div>

            <div className="lg:col-span-6">
              <div className="relative h-full min-h-[280px] sm:min-h-[360px] rounded-xl overflow-hidden border border-slate-800">
                <img
                  src="/src/assets/images/hero_campus_pulse_1796369338201.jpg"
                  alt="BIET Davangere engineering campus auditorium and evening quadrangle"
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-slate-950/80 via-slate-950/20 to-transparent" />
                <div className="absolute bottom-4 left-5 right-5 flex items-center justify-between text-xs text-slate-200">
                  <span>Academic Year 2026–2027</span>
                  <span>QR Ticketing · UPI & Bank Payment Verification</span>
                </div>
              </div>
            </div>
          </div>

          {/* 4-Column Dynamic Platform Stats Strip */}
          <div className="mt-12 pt-8 border-t border-slate-800/90 grid grid-cols-2 lg:grid-cols-4 gap-6">
            <div>
              <p className="text-xs text-slate-400">Total Events</p>
              <p className="mt-1 font-display text-3xl font-bold tabular-nums text-white">
                {stats ? stats.totalEvents : '—'}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Registered Students</p>
              <p className="mt-1 font-display text-3xl font-bold tabular-nums text-white">
                {stats ? stats.registeredStudents : '—'}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Completed Events</p>
              <p className="mt-1 font-display text-3xl font-bold tabular-nums text-white">
                {stats ? stats.completedEvents : '—'}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Winners Announced</p>
              <p className="mt-1 font-display text-3xl font-bold tabular-nums text-violet-300">
                {stats ? stats.winnersAnnounced : '—'}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION A: FREE EVENTS */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8 pb-4 border-b border-emerald-200 dark:border-emerald-900/60">
          <div>
            <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 mb-1.5">
              <Ticket className="h-3.5 w-3.5" />
              <span>Section A · Open Campus Participation</span>
            </div>
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
              Free Events
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Zero registration fee. Sign in with Google for one-click registration and instant QR ticket issuance.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('events', { eventType: 'FREE' })}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer whitespace-nowrap"
          >
            <span>Browse All Free Events ({freeEvents.length})</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {freeEvents.map((ev) => {
            const seatInfo = formatSeatLabel(ev);
            return (
              <article
                key={ev.id}
                className="group rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col justify-between transition-colors hover:border-emerald-400 dark:hover:border-emerald-700"
              >
                <div>
                  <div className="relative">
                    <EventVisual
                      imageUrl={ev.image_url}
                      title={ev.title}
                      categoryName={ev.category_name}
                      className="h-44 w-full"
                    />
                    <span className="absolute top-3 left-3 rounded-md bg-emerald-600 text-white px-2.5 py-1 text-[11px] font-bold tracking-wide shadow">
                      FREE
                    </span>
                    <span className="absolute top-3 right-3 rounded-md bg-slate-950/80 text-white px-2.5 py-1 text-[11px] font-medium">
                      {ev.status}
                    </span>
                  </div>
                  <div className="p-5 space-y-3">
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-semibold text-violet-700 dark:text-violet-400">
                        {ev.category_name}
                      </span>
                      <span>{ev.participation_type}</span>
                    </div>

                    <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white leading-snug">
                      {ev.title}
                    </h3>

                    <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2">
                      Eligibility: {ev.eligibility}
                    </p>

                    <div className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                      <p className="flex items-center gap-2 tabular-nums">
                        <Calendar className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        <span>
                          {ev.event_date} · Deadline {ev.registration_deadline}
                        </span>
                      </p>
                      <p className="flex items-center gap-2">
                        <MapPin className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">{ev.venue}</span>
                      </p>
                      <p className="flex items-center gap-2 tabular-nums">
                        <Users className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        <span className={seatInfo.soldOut ? 'text-rose-600 font-semibold' : ''}>
                          {seatInfo.text}
                        </span>
                      </p>
                      {(ev.feedback_count || 0) > 0 || ev.status === 'Completed' ? (
                        <div className="pt-0.5">
                          <StarRatingDisplay
                            rating={ev.avg_rating}
                            count={ev.feedback_count}
                            size="xs"
                            emptyLabel="No reviews yet"
                          />
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>

                <div className="px-5 pb-5 pt-3 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between">
                  <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                    Rs. 0 · Instant QR Pass
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigate('event-detail', { eventId: ev.id })}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white px-3.5 py-2 text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <span>
                      {ev.status === 'Completed' ? 'View Results' : seatInfo.soldOut ? 'Details' : 'Register Free'}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* SECTION B: PAID EVENTS */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8 pb-4 border-b border-amber-200 dark:border-amber-900/60">
          <div>
            <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400 mb-1.5">
              <CreditCard className="h-3.5 w-3.5" />
              <span>Section B · Limited Seat Competitions & Expos</span>
            </div>
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
              Paid Events
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Limited seats with atomic reservation holds, UPI & Bank Transfer checkout, and admin payment verification.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('events', { eventType: 'PAID' })}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-violet-700 dark:text-violet-400 hover:underline cursor-pointer whitespace-nowrap"
          >
            <span>Browse All Paid Events ({paidEvents.length})</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {paidEvents.map((ev) => {
            const seatInfo = formatSeatLabel(ev);
            return (
              <article
                key={ev.id}
                className="group rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col justify-between transition-colors hover:border-violet-400 dark:hover:border-violet-700"
              >
                <div>
                  <div className="relative">
                    <EventVisual
                      imageUrl={ev.image_url}
                      title={ev.title}
                      categoryName={ev.category_name}
                      className="h-44 w-full"
                    />
                    <span className="absolute top-3 left-3 rounded-md bg-amber-500 text-slate-950 px-2.5 py-1 text-[11px] font-extrabold tracking-wide shadow tabular-nums">
                      PAID · Rs. {ev.registration_fee}
                    </span>
                    <span className="absolute top-3 right-3 rounded-md bg-slate-950/80 text-white px-2.5 py-1 text-[11px] font-medium">
                      {seatInfo.soldOut ? 'SOLD OUT' : ev.status}
                    </span>
                  </div>
                  <div className="p-5 space-y-3">
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-semibold text-violet-700 dark:text-violet-400">
                        {ev.category_name}
                      </span>
                      <span className="font-mono font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
                        Total Seats: {ev.max_participants}
                      </span>
                    </div>

                    <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white leading-snug">
                      {ev.title}
                    </h3>

                    <div className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                      <p className="flex items-center gap-2 tabular-nums">
                        <Calendar className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        <span>
                          {ev.event_date} · Deadline {ev.registration_deadline}
                        </span>
                      </p>
                      <p className="flex items-center gap-2">
                        <MapPin className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">{ev.venue}</span>
                      </p>
                      <p className="flex items-center gap-2 tabular-nums">
                        <Users className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        <span
                          className={
                            seatInfo.soldOut
                              ? 'text-rose-600 dark:text-rose-400 font-bold'
                              : 'font-medium text-slate-800 dark:text-slate-200'
                          }
                        >
                          {seatInfo.text}
                        </span>
                      </p>
                    </div>

                    <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span>Payment: UPI / Bank Transfer · Verification Required</span>
                      {((ev.feedback_count || 0) > 0 || ev.status === 'Completed') && (
                        <StarRatingDisplay
                          rating={ev.avg_rating}
                          count={ev.feedback_count}
                          size="xs"
                          emptyLabel="No reviews yet"
                        />
                      )}
                    </div>
                  </div>
                </div>

                <div className="px-5 pb-5 pt-3 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between">
                  <span className="font-mono text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                    Rs. {ev.registration_fee}
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigate('event-detail', { eventId: ev.id })}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-violet-700 hover:bg-violet-800 text-white px-3.5 py-2 text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <span>
                      {seatInfo.soldOut
                        ? ev.waitlist_enabled
                          ? 'Join Waitlist'
                          : 'View Event'
                        : 'Register & Pay'}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Featured Events */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
          <div>
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
              Featured Highlights
            </h2>
            <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
              Flagship inter-department competitions across technical, cultural, robotics, and innovation tracks.
            </p>
          </div>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => onNavigate('events', { openCalendar: true })}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-700 dark:text-slate-300 hover:text-violet-700 dark:hover:text-violet-400 cursor-pointer whitespace-nowrap"
            >
              <Calendar className="h-4 w-4" />
              <span>Monthly Calendar</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('events', { eventType: 'ALL' })}
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-violet-700 dark:text-violet-400 hover:underline cursor-pointer whitespace-nowrap"
            >
              <span>All Events</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {featured.map((ev) => {
            const seatInfo = formatSeatLabel(ev);
            return (
              <article
                key={ev.id}
                className="group rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col justify-between transition-colors hover:border-slate-300 dark:hover:border-slate-700"
              >
                <div>
                  <div className="relative">
                    <EventVisual
                      imageUrl={ev.image_url}
                      title={ev.title}
                      categoryName={ev.category_name}
                      className="h-48 w-full"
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
                  </div>
                  <div className="p-5 space-y-3">
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-medium text-violet-700 dark:text-violet-400 truncate">
                        {ev.category_name}
                      </span>
                      <span className="shrink-0 tabular-nums">{ev.status}</span>
                    </div>

                    <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white leading-snug">
                      {ev.title}
                    </h3>

                    <div className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                      <p className="flex items-center gap-2">
                        <Calendar className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        <span className="tabular-nums">
                          {ev.event_date} · Deadline {ev.registration_deadline}
                        </span>
                      </p>
                      <p className="flex items-center gap-2">
                        <MapPin className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">{ev.venue}</span>
                      </p>
                      <p className="flex items-center gap-2">
                        <Users className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        <span className="tabular-nums">
                          {seatInfo.text}
                          {ev.is_demo === 1 ? ' · Demo Data' : ''}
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
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-400 tabular-nums">
                    {ev.event_type === 'PAID' ? `Fee: Rs. ${ev.registration_fee}` : 'Free Entry'}
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigate('event-detail', { eventId: ev.id })}
                    className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-white hover:text-violet-700 dark:hover:text-violet-400 cursor-pointer whitespace-nowrap"
                  >
                    <span>View Details</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Event Categories */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="mb-8">
          <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Explore by Category
          </h2>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
            Select a discipline to filter upcoming workshops, hackathons, sports, and cultural competitions.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => onNavigate('events', { category: cat.slug })}
              className="text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 hover:border-violet-500 dark:hover:border-violet-500 transition-colors cursor-pointer group"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-white group-hover:text-violet-700 dark:group-hover:text-violet-400">
                  {cat.name}
                </h3>
                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {cat.event_count ?? 0} events
                </span>
              </div>
              <p className="mt-2 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {cat.description}
              </p>
            </button>
          ))}
        </div>
      </section>

      {/* Upcoming Schedule & Recent Winners Split */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-7 space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                Upcoming Schedule
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('events', { openCalendar: true })}
                className="text-xs font-semibold text-violet-700 dark:text-violet-400 hover:underline cursor-pointer"
              >
                Open Full Calendar
              </button>
            </div>

            <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              {upcoming.length === 0 ? (
                <p className="p-6 text-sm text-slate-500">No upcoming events scheduled right now.</p>
              ) : (
                upcoming.map((ev) => (
                  <div
                    key={ev.id}
                    className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                            ev.event_type === 'PAID'
                              ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                              : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                          }`}
                        >
                          {ev.event_type === 'PAID' ? `PAID Rs.${ev.registration_fee}` : 'FREE'}
                        </span>
                        <span className="font-semibold text-violet-700 dark:text-violet-400">
                          {ev.event_date}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{ev.category_name}</span>
                        <span aria-hidden="true">·</span>
                        <span>{ev.status}</span>
                      </div>
                      <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                        {ev.title}
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-slate-400">
                        {ev.venue} · {ev.start_time} – {ev.end_time}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onNavigate('event-detail', { eventId: ev.id })}
                      className="rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {ev.event_type === 'PAID' ? 'Register & Pay' : 'View & Register'}
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="lg:col-span-5 space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                Recent Winners
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('winners')}
                className="text-xs font-semibold text-violet-700 dark:text-violet-400 hover:underline cursor-pointer"
              >
                Winners Archive
              </button>
            </div>

            <div className="space-y-3">
              {recentWinners.length === 0 ? (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-sm text-slate-500">
                  Official winners will appear here once event results are published by administrators.
                </div>
              ) : (
                recentWinners.map((w) => (
                  <div
                    key={w.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex items-start gap-4"
                  >
                    <div
                      className={`h-10 w-10 rounded-lg flex items-center justify-center shrink-0 font-display font-bold text-sm ${
                        w.position === 1
                          ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                          : w.position === 2
                            ? 'bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-200'
                            : 'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300'
                      }`}
                    >
                      <Trophy className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-display text-sm font-bold text-slate-900 dark:text-white truncate">
                          {w.student_name}
                        </p>
                        <span className="text-xs font-mono tabular-nums text-violet-700 dark:text-violet-400 shrink-0">
                          {w.score} pts
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                        {w.event_title} · {w.achievement}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                        {w.department}
                        {w.is_demo === 1 ? ' · Demo Data' : ''}
                      </p>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
