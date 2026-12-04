import { useCallback, useEffect, useState } from 'react';
import { Bell, Menu, MessageCircle, Moon, Sun, User as UserIcon, X } from 'lucide-react';
import { AuthProvider, ToastProvider, apiFetch, useAuth } from './api.ts';
import { AboutContactPage } from './pages/AboutContactPage.tsx';
import { AdminDashboard } from './pages/AdminDashboard.tsx';
import { AuthPage } from './pages/AuthPage.tsx';
import { EventDetailPage } from './pages/EventDetailPage.tsx';
import { ExploreEventsPage } from './pages/ExploreEventsPage.tsx';
import { HomePage } from './pages/HomePage.tsx';
import { LeaderboardPage } from './pages/LeaderboardPage.tsx';
import { OrganizerDashboard } from './pages/OrganizerDashboard.tsx';
import { StudentDashboard } from './pages/StudentDashboard.tsx';
import { WinnersPage } from './pages/WinnersPage.tsx';
import type { AppPage, CampusEvent, Category, PlatformStats, WinnerRecord } from './types.ts';

const WHATSAPP_URL =
  'https://wa.me/919036341673?text=Hello%2C%20I%20would%20like%20to%20enquire%20about%20college%20events%20and%20registrations.';

function CampusPulseShell() {
  const { user, unreadNotifications } = useAuth();
  const [page, setPage] = useState<AppPage>('home');
  const [selectedEventId, setSelectedEventId] = useState<number | null>(null);
  const [redirectEventId, setRedirectEventId] = useState<number | null>(null);
  const [initialCategory, setInitialCategory] = useState<string>('ALL');
  const [initialEventType, setInitialEventType] = useState<'ALL' | 'FREE' | 'PAID'>('ALL');
  const [openCalendar, setOpenCalendar] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [isDark, setIsDark] = useState(false);

  const [stats, setStats] = useState<PlatformStats | null>(null);
  const [events, setEvents] = useState<CampusEvent[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [winners, setWinners] = useState<WinnerRecord[]>([]);

  const loadPublicData = useCallback(async () => {
    try {
      const [statsRes, eventsRes, catRes, winRes] = await Promise.all([
        apiFetch<PlatformStats>('/api/stats'),
        apiFetch<{ events: CampusEvent[] }>('/api/events'),
        apiFetch<{ categories: Category[] }>('/api/categories'),
        apiFetch<{ winners: WinnerRecord[] }>('/api/winners'),
      ]);
      setStats(statsRes);
      setEvents(eventsRes.events || []);
      setCategories(catRes.categories || []);
      setWinners(winRes.winners || []);
    } catch {
      // ignore transient startup
    }
  }, []);

  useEffect(() => {
    void loadPublicData();
  }, [loadPublicData]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
  }, [isDark]);

  const navigate = useCallback(
    (
      nextPage: AppPage,
      opts?: {
        eventId?: number;
        category?: string;
        eventType?: 'ALL' | 'FREE' | 'PAID';
        openCalendar?: boolean;
        redirectEventId?: number;
      }
    ) => {
      if (opts?.eventId !== undefined) setSelectedEventId(opts.eventId);
      if (opts?.redirectEventId !== undefined) setRedirectEventId(opts.redirectEventId);
      else if (nextPage !== 'auth') setRedirectEventId(null);

      setInitialCategory(opts?.category || 'ALL');
      setInitialEventType(opts?.eventType || 'ALL');
      setOpenCalendar(Boolean(opts?.openCalendar));
      setPage(nextPage);
      setMobileNavOpen(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    []
  );

  const navItems: Array<{
    key: string;
    label: string;
    page: AppPage;
    eventType?: 'ALL' | 'FREE' | 'PAID';
  }> = [
    { key: 'home', label: 'Home', page: 'home' },
    { key: 'events-all', label: 'All Events', page: 'events', eventType: 'ALL' },
    { key: 'events-free', label: 'Free Events', page: 'events', eventType: 'FREE' },
    { key: 'events-paid', label: 'Paid Events', page: 'events', eventType: 'PAID' },
    { key: 'leaderboard', label: 'Leaderboard', page: 'leaderboard' },
    { key: 'winners', label: 'Winners', page: 'winners' },
    { key: 'about', label: 'About', page: 'about' },
  ];

  const isNavItemActive = (item: (typeof navItems)[number]) => {
    if (item.page !== page) return false;
    if (item.page === 'events') {
      return (item.eventType || 'ALL') === initialEventType;
    }
    return true;
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Top Bar: 3 clean zones separated by gap-8 */}
      <header className="sticky top-0 z-40 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-6">
          {/* Zone 1: Wordmark */}
          <button
            type="button"
            onClick={() => navigate('home')}
            className="font-display text-xl font-extrabold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            CampusPulse
          </button>

          {/* Zone 2: Single-line navigation */}
          <nav className="hidden lg:flex items-center gap-5 text-sm font-medium text-slate-600 dark:text-slate-300">
            {navItems.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() =>
                  navigate(item.page, item.eventType ? { eventType: item.eventType } : undefined)
                }
                className={`whitespace-nowrap shrink-0 transition-colors hover:text-slate-900 dark:hover:text-white cursor-pointer ${
                  isNavItemActive(item)
                    ? 'text-violet-700 dark:text-violet-400 font-semibold underline underline-offset-8 decoration-2'
                    : ''
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: Theme switcher + Primary Action */}
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setIsDark(!isDark)}
              aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
              className="rounded-lg border border-slate-200 dark:border-slate-800 p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-900 cursor-pointer"
            >
              {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            {user ? (
              <button
                type="button"
                onClick={() => navigate('dashboard')}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 px-3.5 py-2 text-xs font-semibold hover:opacity-90 cursor-pointer whitespace-nowrap shrink-0"
              >
                <UserIcon className="h-3.5 w-3.5" />
                <span className="max-w-[120px] truncate">{user.name}</span>
                {unreadNotifications > 0 && (
                  <span className="inline-flex items-center gap-0.5 text-violet-300 dark:text-violet-700 font-mono">
                    <Bell className="h-3 w-3" />
                    {unreadNotifications}
                  </span>
                )}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => navigate('auth')}
                className="rounded-lg bg-violet-700 hover:bg-violet-800 text-white px-4 py-2 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                Sign In / Register
              </button>
            )}

            <button
              type="button"
              onClick={() => setMobileNavOpen(!mobileNavOpen)}
              aria-label="Toggle navigation menu"
              className="lg:hidden rounded-lg border border-slate-200 dark:border-slate-800 p-2 text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              {mobileNavOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        {mobileNavOpen && (
          <div className="lg:hidden border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-4 py-3 space-y-1">
            {navItems.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() =>
                  navigate(item.page, item.eventType ? { eventType: item.eventType } : undefined)
                }
                className="block w-full text-left px-3 py-2.5 rounded-lg text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-900"
              >
                {item.label}
              </button>
            ))}
          </div>
        )}
      </header>

      {/* Main Viewport */}
      <main className="flex-1">
        {page === 'home' && (
          <HomePage
            stats={stats}
            events={events}
            categories={categories}
            winners={winners}
            onNavigate={navigate}
          />
        )}

        {page === 'events' && (
          <ExploreEventsPage
            events={events}
            categories={categories}
            initialCategory={initialCategory}
            initialEventType={initialEventType}
            initialCalendarMode={openCalendar}
            onNavigate={navigate}
          />
        )}

        {page === 'event-detail' && selectedEventId && (
          <EventDetailPage
            eventId={selectedEventId}
            onNavigate={navigate}
            onEventsChanged={() => void loadPublicData()}
          />
        )}

        {page === 'leaderboard' && <LeaderboardPage events={events} categories={categories} />}

        {page === 'winners' && <WinnersPage categories={categories} />}

        {page === 'about' && <AboutContactPage />}

        {page === 'auth' && (
          <AuthPage redirectEventId={redirectEventId} onSuccessNavigate={navigate} />
        )}

        {page === 'dashboard' &&
          (user?.role === 'ADMIN' ? (
            <AdminDashboard
              categories={categories}
              onEventsChanged={() => void loadPublicData()}
              onNavigate={navigate}
            />
          ) : user?.role === 'ORGANIZER' ? (
            <OrganizerDashboard
              categories={categories}
              onEventsChanged={() => void loadPublicData()}
              onNavigate={navigate}
            />
          ) : user ? (
            <StudentDashboard onNavigate={navigate} />
          ) : (
            <AuthPage onSuccessNavigate={navigate} />
          ))}
      </main>

      {/* Quiet Institutional Footer */}
      <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 grid grid-cols-1 md:grid-cols-12 gap-8 text-sm">
          <div className="md:col-span-5 space-y-2">
            <p className="font-display text-lg font-extrabold text-slate-900 dark:text-white">
              CampusPulse
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              College Event Management and Registration Platform · Bapuji Institute of Engineering
              and Technology (BIET), Davangere · Department of Information Science & Engineering
              (Academic Year 2026–2027).
            </p>
            <p className="text-xs text-slate-500">
              Guided by Dr. Santhosh T · Team: Manoj Kumar C G, Yashwanth H, Praveen Shrishail
              Karadiguddi, S Ganesh
            </p>
          </div>

          <div className="md:col-span-4 space-y-2">
            <p className="text-xs font-semibold text-slate-900 dark:text-white">Quick Navigation</p>
            <div className="grid grid-cols-2 gap-1.5 text-xs text-slate-600 dark:text-slate-400">
              <button type="button" onClick={() => navigate('home')} className="text-left hover:underline cursor-pointer">
                Home
              </button>
              <button type="button" onClick={() => navigate('events', { eventType: 'FREE' })} className="text-left hover:underline cursor-pointer">
                Free Events
              </button>
              <button type="button" onClick={() => navigate('events', { eventType: 'PAID' })} className="text-left hover:underline cursor-pointer">
                Paid Events
              </button>
              <button type="button" onClick={() => navigate('events', { openCalendar: true })} className="text-left hover:underline cursor-pointer">
                Event Calendar
              </button>
              <button type="button" onClick={() => navigate('leaderboard')} className="text-left hover:underline cursor-pointer">
                Leaderboard
              </button>
              <button type="button" onClick={() => navigate('winners')} className="text-left hover:underline cursor-pointer">
                Winners
              </button>
              <button type="button" onClick={() => navigate('about')} className="text-left hover:underline cursor-pointer">
                About & Contact
              </button>
            </div>
          </div>

          <div className="md:col-span-3 space-y-2.5">
            <p className="text-xs font-semibold text-slate-900 dark:text-white">
              Campus Helpdesk & Enquiries
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              WhatsApp Enquiry: +91 9036341673
            </p>
            <a
              href={WHATSAPP_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-2 text-xs font-semibold transition-colors"
            >
              <MessageCircle className="h-3.5 w-3.5" />
              <span>Chat on WhatsApp</span>
            </a>
          </div>
        </div>
      </footer>

      {/* Floating WhatsApp Enquiry Button */}
      <a
        href={WHATSAPP_URL}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="WhatsApp Enquiry +91 9036341673"
        className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-3 text-xs font-semibold shadow-lg transition-transform hover:scale-[1.02]"
      >
        <MessageCircle className="h-4 w-4" />
        <span className="hidden sm:inline">WhatsApp Enquiry</span>
      </a>
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <CampusPulseShell />
      </AuthProvider>
    </ToastProvider>
  );
}
