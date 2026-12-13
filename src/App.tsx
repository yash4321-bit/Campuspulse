import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  ChevronDown,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageCircle,
  Moon,
  ShieldCheck,
  Sun,
  X,
} from 'lucide-react';
import { AuthProvider, ToastProvider, apiFetch, useAuth, useToast } from './api.ts';
import { AboutContactPage } from './pages/AboutContactPage.tsx';
import { AdminDashboard } from './pages/AdminDashboard.tsx';
import { AuthPage } from './pages/AuthPage.tsx';
import { EventDetailPage } from './pages/EventDetailPage.tsx';
import { EventReviewsPage } from './pages/EventReviewsPage.tsx';
import { ExploreEventsPage } from './pages/ExploreEventsPage.tsx';
import { HomePage } from './pages/HomePage.tsx';
import { LeaderboardPage } from './pages/LeaderboardPage.tsx';
import { OrganizerDashboard } from './pages/OrganizerDashboard.tsx';
import { StudentDashboard } from './pages/StudentDashboard.tsx';
import { WebsiteReviewsPage } from './pages/WebsiteReviewsPage.tsx';
import { WinnersPage } from './pages/WinnersPage.tsx';
import type { AppPage, CampusEvent, Category, PlatformStats, WinnerRecord } from './types.ts';

const WHATSAPP_URL =
  'https://wa.me/919036341673?text=Hello%2C%20I%20would%20like%20to%20enquire%20about%20college%20events%20and%20registrations.';

function CampusPulseShell() {
  const { user, unreadNotifications, logout } = useAuth();
  const { pushToast } = useToast();
  const [page, setPage] = useState<AppPage>('home');
  const [selectedEventId, setSelectedEventId] = useState<number | null>(null);
  const [redirectEventId, setRedirectEventId] = useState<number | null>(null);
  const [initialCategory, setInitialCategory] = useState<string>('ALL');
  const [initialEventType, setInitialEventType] = useState<'ALL' | 'FREE' | 'PAID'>('ALL');
  const [openCalendar, setOpenCalendar] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [isDark, setIsDark] = useState(false);
  const profileMenuRef = useRef<HTMLDivElement | null>(null);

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
  }, [loadPublicData, user?.id]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
  }, [isDark]);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setProfileMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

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
      setProfileMenuOpen(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    []
  );

  const handleLogout = async () => {
    setProfileMenuOpen(false);
    await logout();
    pushToast('Signed out of CampusPulse.', 'info');
    navigate('home');
  };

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
    { key: 'event-reviews', label: 'Event Reviews', page: 'event-reviews' },
    { key: 'website-reviews', label: 'Website Reviews', page: 'website-reviews' },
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
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          {/* Zone 1: Wordmark */}
          <button
            type="button"
            onClick={() => navigate('home')}
            className="font-display text-xl font-extrabold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            CampusPulse
          </button>

          {/* Zone 2: Single-line navigation */}
          <nav className="hidden lg:flex items-center gap-3.5 xl:gap-5 text-[13px] xl:text-sm font-medium text-slate-600 dark:text-slate-300">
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
              <div ref={profileMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setProfileMenuOpen((v) => !v)}
                  aria-expanded={profileMenuOpen}
                  aria-haspopup="menu"
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-900 dark:bg-white text-white dark:text-slate-900 pl-2 pr-3 py-1.5 text-xs font-semibold hover:opacity-95 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {user.avatar_url ? (
                    <img
                      src={user.avatar_url}
                      alt={user.name}
                      referrerPolicy="no-referrer"
                      className="h-6 w-6 rounded-full object-cover border border-white/20"
                    />
                  ) : (
                    <span className="h-6 w-6 rounded-full bg-violet-600 text-white flex items-center justify-center text-[11px] font-bold">
                      {user.name.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span className="max-w-[110px] truncate">{user.name}</span>
                  {unreadNotifications > 0 && (
                    <span className="inline-flex items-center gap-0.5 text-violet-300 dark:text-violet-700 font-mono">
                      <Bell className="h-3 w-3" />
                      {unreadNotifications}
                    </span>
                  )}
                  <ChevronDown className="h-3.5 w-3.5 opacity-80" />
                </button>

                {profileMenuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 mt-2 w-72 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl py-2 z-50"
                  >
                    <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center gap-3">
                      {user.avatar_url ? (
                        <img
                          src={user.avatar_url}
                          alt={user.name}
                          referrerPolicy="no-referrer"
                          className="h-10 w-10 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                        />
                      ) : (
                        <span className="h-10 w-10 rounded-full bg-violet-700 text-white flex items-center justify-center text-sm font-bold shrink-0">
                          {user.name.slice(0, 1).toUpperCase()}
                        </span>
                      )}
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {user.name}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {user.email}
                        </p>
                        <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                          <ShieldCheck className="h-3 w-3" />
                          <span>
                            {user.google_sub || user.auth_provider === 'google'
                              ? 'Verified Google Account'
                              : user.role}
                          </span>
                        </p>
                      </div>
                    </div>

                    <div className="p-1.5 space-y-0.5">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => navigate('dashboard')}
                        className="w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <LayoutDashboard className="h-4 w-4 text-violet-600" />
                        <span>Dashboard & My Tickets</span>
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => void handleLogout()}
                        className="w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                      >
                        <LogOut className="h-4 w-4" />
                        <span>Sign Out</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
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
            {user && (
              <div className="pt-2 mt-2 border-t border-slate-200 dark:border-slate-800 space-y-1">
                <button
                  type="button"
                  onClick={() => navigate('dashboard')}
                  className="block w-full text-left px-3 py-2.5 rounded-lg text-sm font-medium text-violet-700 dark:text-violet-400 hover:bg-slate-100 dark:hover:bg-slate-900"
                >
                  Dashboard & Tickets
                </button>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="block w-full text-left px-3 py-2.5 rounded-lg text-sm font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                >
                  Sign Out ({user.email})
                </button>
              </div>
            )}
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

        {page === 'event-reviews' && <EventReviewsPage onNavigate={navigate} />}

        {page === 'website-reviews' && <WebsiteReviewsPage onNavigate={navigate} />}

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
              <button type="button" onClick={() => navigate('event-reviews')} className="text-left hover:underline cursor-pointer">
                Event Reviews
              </button>
              <button type="button" onClick={() => navigate('website-reviews')} className="text-left hover:underline cursor-pointer">
                Website Reviews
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
