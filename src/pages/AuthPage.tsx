import { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { apiFetch, useAuth, useToast } from '../api.ts';
import { GoogleSignInButton } from '../components/GoogleSignInButton.tsx';
import type { AppPage, User } from '../types.ts';

interface AuthPageProps {
  redirectEventId?: number | null;
  onSuccessNavigate: (page: AppPage, opts?: { eventId?: number }) => void;
}

const DEPARTMENTS = [
  'Information Science & Engineering',
  'Computer Science & Engineering',
  'AI & Machine Learning',
  'Electronics & Communication',
  'Mechanical Engineering',
  'Civil Engineering',
  'MCA',
];

export function AuthPage({ redirectEventId, onSuccessNavigate }: AuthPageProps) {
  const { setSession } = useAuth();
  const { pushToast } = useToast();
  const [tab, setTab] = useState<'login' | 'register' | 'claim-admin'>('login');
  const [setupStatus, setSetupStatus] = useState<{
    hasAdmin: boolean;
    envPasscodeConfigured: boolean;
  } | null>(null);
  const [loading, setLoading] = useState(false);

  // Login fields
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // Register fields
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regRole, setRegRole] = useState<'STUDENT' | 'ORGANIZER'>('STUDENT');
  const [regUsn, setRegUsn] = useState('');
  const [regDept, setRegDept] = useState(DEPARTMENTS[0]);
  const [regSem, setRegSem] = useState('5th Sem');
  const [regPhone, setRegPhone] = useState('');

  // Initial Admin Claim fields
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [bootstrapPasscode, setBootstrapPasscode] = useState('');

  useEffect(() => {
    apiFetch<{ hasAdmin: boolean; envPasscodeConfigured: boolean }>('/api/auth/setup-status')
      .then((res) => setSetupStatus(res))
      .catch(() => {});
  }, []);

  const routeAfterAuth = () => {
    if (redirectEventId) {
      onSuccessNavigate('event-detail', { eventId: redirectEventId });
    } else {
      onSuccessNavigate('dashboard');
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: User }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: loginEmail, password: loginPassword }),
      });
      setSession(res.token, res.user);
      pushToast(`Welcome back, ${res.user.name}`, 'success');
      routeAfterAuth();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Sign-in failed', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: User }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          name: regName,
          email: regEmail,
          password: regPassword,
          role: regRole,
          usn: regUsn,
          department: regDept,
          semester: regSem,
          phone: regPhone,
        }),
      });
      setSession(res.token, res.user);
      pushToast('Account created successfully.', 'success');
      routeAfterAuth();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Registration failed', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleClaimAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: User }>('/api/auth/claim-admin', {
        method: 'POST',
        body: JSON.stringify({
          name: adminName,
          email: adminEmail,
          password: adminPassword,
          bootstrapPasscode: bootstrapPasscode || undefined,
        }),
      });
      setSession(res.token, res.user);
      pushToast('Primary Administrator account configured.', 'success');
      onSuccessNavigate('dashboard');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Setup failed', 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-lg mx-auto px-4 sm:px-6 py-12">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 space-y-6">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            {redirectEventId ? 'Sign In to Complete Registration' : 'CampusPulse Account Access'}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Sign in with Google for instant student access, or use your CampusPulse credentials.
          </p>
        </div>

        {/* Mode Tabs */}
        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
          <button
            type="button"
            onClick={() => setTab('login')}
            className={`flex-1 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              tab === 'login'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => setTab('register')}
            className={`flex-1 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              tab === 'register'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Register
          </button>
          {setupStatus && !setupStatus.hasAdmin && (
            <button
              type="button"
              onClick={() => setTab('claim-admin')}
              className={`flex-1 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                tab === 'claim-admin'
                  ? 'bg-white dark:bg-slate-900 text-violet-700 dark:text-violet-300 shadow-sm'
                  : 'text-violet-700 dark:text-violet-400'
              }`}
            >
              First-Run Admin
            </button>
          )}
        </div>

        {tab !== 'claim-admin' && (
          <>
            <GoogleSignInButton onSuccess={() => routeAfterAuth()} />
            <div className="relative flex items-center">
              <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
              <span className="flex-shrink mx-3 text-xs text-slate-400">or with email & password</span>
              <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
            </div>
          </>
        )}

        {tab === 'login' && (
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Email Address
              </label>
              <input
                type="email"
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Password
              </label>
              <input
                type="password"
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 py-2.5 text-sm font-semibold hover:opacity-90 cursor-pointer disabled:opacity-60"
            >
              {loading ? 'Signing In...' : 'Sign In'}
            </button>

            {setupStatus && !setupStatus.hasAdmin && (
              <p className="text-xs text-center text-slate-500">
                First-time setup?{' '}
                <button
                  type="button"
                  onClick={() => setTab('claim-admin')}
                  className="font-semibold text-violet-700 dark:text-violet-400 hover:underline cursor-pointer"
                >
                  Claim initial Administrator account
                </button>
              </p>
            )}
          </form>
        )}

        {tab === 'register' && (
          <form onSubmit={handleRegister} className="space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Account Type
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setRegRole('STUDENT')}
                    className={`rounded-lg border py-2 text-xs font-semibold cursor-pointer ${
                      regRole === 'STUDENT'
                        ? 'border-violet-600 bg-violet-600/10 text-violet-700 dark:text-violet-300'
                        : 'border-slate-300 dark:border-slate-700'
                    }`}
                  >
                    Student
                  </button>
                  <button
                    type="button"
                    onClick={() => setRegRole('ORGANIZER')}
                    className={`rounded-lg border py-2 text-xs font-semibold cursor-pointer ${
                      regRole === 'ORGANIZER'
                        ? 'border-violet-600 bg-violet-600/10 text-violet-700 dark:text-violet-300'
                        : 'border-slate-300 dark:border-slate-700'
                    }`}
                  >
                    Event Organizer
                  </button>
                </div>
                {regRole === 'ORGANIZER' && (
                  <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">
                    Organizer accounts require Administrator approval before publishing events.
                  </p>
                )}
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Full Name
                </label>
                <input
                  type="text"
                  value={regName}
                  onChange={(e) => setRegName(e.target.value)}
                  required
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Email Address
                </label>
                <input
                  type="email"
                  value={regEmail}
                  onChange={(e) => setRegEmail(e.target.value)}
                  required
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  USN / Faculty ID
                </label>
                <input
                  type="text"
                  value={regUsn}
                  onChange={(e) => setRegUsn(e.target.value.toUpperCase())}
                  placeholder="4BD23IS001"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono uppercase"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Phone
                </label>
                <input
                  type="tel"
                  value={regPhone}
                  onChange={(e) => setRegPhone(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Department
                </label>
                <select
                  value={regDept}
                  onChange={(e) => setRegDept(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-sm"
                >
                  {DEPARTMENTS.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Semester
                </label>
                <select
                  value={regSem}
                  onChange={(e) => setRegSem(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-sm"
                >
                  {['1st Sem', '2nd Sem', '3rd Sem', '4th Sem', '5th Sem', '6th Sem', '7th Sem', '8th Sem', 'Faculty'].map(
                    (s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    )
                  )}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Password (min 8 chars)
                </label>
                <input
                  type="password"
                  value={regPassword}
                  onChange={(e) => setRegPassword(e.target.value)}
                  minLength={8}
                  required
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-violet-700 hover:bg-violet-800 text-white py-2.5 text-sm font-semibold cursor-pointer disabled:opacity-60"
            >
              {loading ? 'Creating Account...' : 'Create Account'}
            </button>
          </form>
        )}

        {tab === 'claim-admin' && setupStatus && !setupStatus.hasAdmin && (
          <form onSubmit={handleClaimAdmin} className="space-y-4">
            <div className="rounded-lg border border-violet-200 dark:border-violet-800 bg-violet-50/70 dark:bg-violet-950/30 p-3.5 text-xs text-violet-950 dark:text-violet-200 flex items-start gap-2.5">
              <ShieldCheck className="h-4 w-4 text-violet-700 dark:text-violet-400 shrink-0 mt-0.5" />
              <p>
                One-time initialization: set the primary Administrator credentials for this BIET
                CampusPulse deployment. Once claimed, this setup locks permanently.
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Administrator Name
              </label>
              <input
                type="text"
                value={adminName}
                onChange={(e) => setAdminName(e.target.value)}
                placeholder="Dr. Santhosh T / Platform Admin"
                required
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Administrator Email
              </label>
              <input
                type="email"
                value={adminEmail}
                onChange={(e) => setAdminEmail(e.target.value)}
                placeholder="admin@bietdvg.edu"
                required
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Administrator Password (min 8 chars)
              </label>
              <input
                type="password"
                value={adminPassword}
                onChange={(e) => setAdminPassword(e.target.value)}
                minLength={8}
                required
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            {setupStatus.envPasscodeConfigured && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Server Bootstrap Passcode
                </label>
                <input
                  type="password"
                  value={bootstrapPasscode}
                  onChange={(e) => setBootstrapPasscode(e.target.value)}
                  required
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
            )}
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-violet-700 hover:bg-violet-800 text-white py-2.5 text-sm font-semibold cursor-pointer disabled:opacity-60"
            >
              {loading ? 'Setting Up...' : 'Claim Administrator Access'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
