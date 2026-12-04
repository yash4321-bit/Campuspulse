import { useEffect, useState } from 'react';
import { apiFetch, useAuth, useToast } from '../api.ts';
import type { GoogleAuthStatus, User } from '../types.ts';
import { AlertCircle, CheckCircle2, Copy, ChevronDown, ChevronUp } from 'lucide-react';

interface GoogleSignInButtonProps {
  onSuccess?: (user: User) => void;
  label?: string;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (cfg: { client_id: string; callback: (resp: { credential: string }) => void }) => void;
          prompt: () => void;
        };
      };
    };
  }
}

export function GoogleSignInButton({
  onSuccess,
  label = 'Continue with Google',
}: GoogleSignInButtonProps) {
  const { setSession } = useAuth();
  const { pushToast } = useToast();
  const [status, setStatus] = useState<GoogleAuthStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [showSetup, setShowSetup] = useState(false);
  const [showDevForm, setShowDevForm] = useState(false);
  const [devName, setDevName] = useState('Aarav Kulkarni');
  const [devEmail, setDevEmail] = useState('aarav.4bd23is001@bietdvg.edu');

  useEffect(() => {
    apiFetch<GoogleAuthStatus>('/api/auth/google/status')
      .then((res) => setStatus(res))
      .catch(() => {});
  }, []);

  // Listen for OAuth popup postMessage
  useEffect(() => {
    const onMessage = async (event: MessageEvent) => {
      if (
        !event.origin.endsWith('.run.app') &&
        !event.origin.includes('localhost') &&
        event.origin !== window.location.origin
      ) {
        return;
      }
      if (event.data?.type === 'GOOGLE_OAUTH_SUCCESS' && event.data?.ticket) {
        setLoading(true);
        try {
          const res = await apiFetch<{ token: string; user: User }>('/api/auth/google/exchange', {
            method: 'POST',
            body: JSON.stringify({ ticket: event.data.ticket }),
          });
          setSession(res.token, res.user);
          pushToast(`Signed in with Google as ${res.user.name}`, 'success');
          onSuccess?.(res.user);
        } catch (err) {
          pushToast(err instanceof Error ? err.message : 'Google sign-in failed', 'error');
        } finally {
          setLoading(false);
        }
      } else if (event.data?.type === 'GOOGLE_OAUTH_ERROR') {
        setLoading(false);
        pushToast(event.data.error || 'Google sign-in failed', 'error');
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [onSuccess, pushToast, setSession]);

  const handleGoogleClick = async () => {
    if (!status?.configured) {
      setShowSetup(true);
      pushToast('Google OAuth credentials are not configured on the server yet.', 'info');
      return;
    }

    if (status.hasPopupOAuth) {
      setLoading(true);
      try {
        const { url } = await apiFetch<{ url: string }>('/api/auth/google/url');
        const popup = window.open(url, 'campuspulse_google_oauth', 'width=540,height=660');
        if (!popup) {
          setLoading(false);
          pushToast('Please allow popups in your browser to sign in with Google.', 'error');
        }
      } catch (err) {
        setLoading(false);
        pushToast(err instanceof Error ? err.message : 'Unable to start Google sign-in', 'error');
      }
      return;
    }

    // Fallback to Google Identity Services if only GOOGLE_CLIENT_ID is set
    if (status.clientId && window.google?.accounts?.id) {
      window.google.accounts.id.initialize({
        client_id: status.clientId,
        callback: async (resp) => {
          setLoading(true);
          try {
            const data = await apiFetch<{ token: string; user: User }>(
              '/api/auth/google/verify-id-token',
              {
                method: 'POST',
                body: JSON.stringify({ credential: resp.credential }),
              }
            );
            setSession(data.token, data.user);
            pushToast(`Signed in with Google as ${data.user.name}`, 'success');
            onSuccess?.(data.user);
          } catch (err) {
            pushToast(err instanceof Error ? err.message : 'Google verification failed', 'error');
          } finally {
            setLoading(false);
          }
        },
      });
      window.google.accounts.id.prompt();
    }
  };

  const handleDevSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: User }>('/api/auth/dev-student-signin', {
        method: 'POST',
        body: JSON.stringify({ name: devName, email: devEmail }),
      });
      setSession(res.token, res.user);
      pushToast(`Signed in (Development Mode) as ${res.user.name}`, 'success');
      onSuccess?.(res.user);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Development sign-in failed', 'error');
    } finally {
      setLoading(false);
    }
  };

  const copyText = (val: string) => {
    void navigator.clipboard?.writeText(val);
    pushToast('Copied to clipboard', 'success');
  };

  return (
    <div className="space-y-3">
      <button
        type="button"
        onClick={handleGoogleClick}
        disabled={loading}
        className="w-full flex items-center justify-center gap-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2.5 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-600 disabled:opacity-60 cursor-pointer whitespace-nowrap"
      >
        <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
          <path
            fill="#4285F4"
            d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
          />
          <path
            fill="#34A853"
            d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
          />
          <path
            fill="#FBBC05"
            d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
          />
          <path
            fill="#EA4335"
            d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
          />
        </svg>
        <span>{loading ? 'Connecting to Google...' : label}</span>
      </button>

      {status && !status.configured && (
        <div className="rounded-lg border border-amber-300 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/30 p-3.5 text-xs text-amber-950 dark:text-amber-100 space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2">
              <AlertCircle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Google OAuth 2.0 Credentials Not Configured</p>
                <p className="text-amber-800 dark:text-amber-200 mt-0.5">
                  Set <code className="font-mono">GOOGLE_CLIENT_ID</code> and{' '}
                  <code className="font-mono">GOOGLE_CLIENT_SECRET</code> in Secrets to enable live
                  Google account verification.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowSetup(!showSetup)}
              className="text-amber-800 dark:text-amber-200 hover:underline flex items-center gap-1 shrink-0 cursor-pointer"
            >
              <span>Guide</span>
              {showSetup ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          </div>

          {showSetup && (
            <div className="pt-2 border-t border-amber-200 dark:border-amber-800/60 space-y-2 text-[11px]">
              <p className="font-semibold">Google Cloud Console Setup:</p>
              <ol className="list-decimal list-inside space-y-1 text-amber-900 dark:text-amber-200">
                <li>Open Google Cloud Console → APIs & Services → Credentials → OAuth 2.0 Client ID.</li>
                <li>
                  Add Authorized JavaScript Origin:
                  <span className="mt-1 flex items-center gap-1.5 font-mono bg-white/80 dark:bg-slate-900 px-2 py-1 rounded border border-amber-200 dark:border-amber-800">
                    <span className="truncate">{status.origin}</span>
                    <button type="button" onClick={() => copyText(status.origin)} className="shrink-0">
                      <Copy className="h-3 w-3" />
                    </button>
                  </span>
                </li>
                <li>
                  Add Authorized Redirect URI:
                  <span className="mt-1 flex items-center gap-1.5 font-mono bg-white/80 dark:bg-slate-900 px-2 py-1 rounded border border-amber-200 dark:border-amber-800">
                    <span className="truncate">{status.callbackUrl}</span>
                    <button type="button" onClick={() => copyText(status.callbackUrl)} className="shrink-0">
                      <Copy className="h-3 w-3" />
                    </button>
                  </span>
                </li>
              </ol>
            </div>
          )}

          <div className="pt-1 border-t border-amber-200 dark:border-amber-800/60">
            <button
              type="button"
              onClick={() => setShowDevForm(!showDevForm)}
              className="font-semibold text-violet-700 dark:text-violet-300 hover:underline cursor-pointer"
            >
              {showDevForm
                ? 'Hide Development-Only Student Sign-In'
                : 'Use Development-Only Student Alternative (Demo Mode)'}
            </button>

            {showDevForm && (
              <form onSubmit={handleDevSignIn} className="mt-2.5 space-y-2">
                <p className="text-[11px] text-amber-800 dark:text-amber-300">
                  Development-only helper when OAuth secrets are absent. Does not simulate production Google OAuth.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={devName}
                    onChange={(e) => setDevName(e.target.value)}
                    placeholder="Student Name"
                    required
                    className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                  />
                  <input
                    type="email"
                    value={devEmail}
                    onChange={(e) => setDevEmail(e.target.value)}
                    placeholder="College or Gmail"
                    required
                    className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 py-1.5 text-xs font-semibold hover:opacity-90 cursor-pointer"
                >
                  Continue in Development Student Mode
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {status?.configured && (
        <p className="flex items-center justify-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
          <span>Verified Google OAuth 2.0 enabled</span>
        </p>
      )}
    </div>
  );
}
