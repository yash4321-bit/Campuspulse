import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Info } from 'lucide-react';
import { apiFetch, useAuth, useToast } from '../api.ts';
import type { GoogleAuthStatus, User } from '../types.ts';

const FALLBACK_GOOGLE_CLIENT_ID =
  '298086710771-dtl5h7tcam6fqt7hhn830utuifp10hef.apps.googleusercontent.com';

interface GoogleSignInButtonProps {
  onSuccess?: (user: User) => void;
  label?: string;
}

interface GisButtonConfig {
  type?: 'standard' | 'icon';
  theme?: 'outline' | 'filled_blue' | 'filled_black';
  size?: 'large' | 'medium' | 'small';
  text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
  shape?: 'rectangular' | 'pill' | 'circle' | 'square';
  logo_alignment?: 'left' | 'center';
  width?: number;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (cfg: {
            client_id: string;
            callback: (resp: { credential: string }) => void;
            ux_mode?: 'popup' | 'redirect';
            auto_select?: boolean;
          }) => void;
          renderButton: (parent: HTMLElement, options: GisButtonConfig) => void;
          prompt: () => void;
          disableAutoSelect?: () => void;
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
  const [gisReady, setGisReady] = useState(false);
  const [gisFailed, setGisFailed] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onSuccessRef = useRef(onSuccess);
  onSuccessRef.current = onSuccess;

  useEffect(() => {
    apiFetch<GoogleAuthStatus>('/api/auth/google/status')
      .then((res) => setStatus(res))
      .catch(() => {});
  }, []);

  const handleCredential = useCallback(
    async (resp: { credential?: string }) => {
      if (!resp.credential) {
        pushToast('Google did not return an ID token. Please try again.', 'error');
        return;
      }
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

        onSuccessRef.current?.(data.user);
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Google verification failed', 'error');
      } finally {
        setLoading(false);
      }
    },
    [pushToast, setSession]
  );

  // Initialize & render the genuine Google Identity Services button
  useEffect(() => {
    const clientId = status?.clientId || FALLBACK_GOOGLE_CLIENT_ID;
    let cancelled = false;
    let attempts = 0;

    const tryInitGis = () => {
      if (cancelled) return true;
      const gsi = window.google?.accounts?.id;
      const target = containerRef.current;
      if (!gsi || !target) return false;

      try {
        const isDark = document.documentElement.classList.contains('dark');
        const width = Math.min(Math.max(target.clientWidth || 320, 220), 400);

        gsi.initialize({
          client_id: clientId,
          callback: (resp) => {
            void handleCredential(resp);
          },
          ux_mode: 'popup',
          auto_select: false,
        });

        target.innerHTML = '';
        gsi.renderButton(target, {
          type: 'standard',
          theme: isDark ? 'filled_black' : 'outline',
          size: 'large',
          text: 'continue_with',
          shape: 'rectangular',
          logo_alignment: 'left',
          width,
        });
        setGisReady(true);
        setGisFailed(false);
        return true;
      } catch {
        return false;
      }
    };

    if (tryInitGis()) return;

    const interval = window.setInterval(() => {
      attempts += 1;
      if (tryInitGis()) {
        window.clearInterval(interval);
      } else if (attempts >= 40) {
        window.clearInterval(interval);
        if (!cancelled) setGisFailed(true);
      }
    }, 150);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [status?.clientId, handleCredential]);

  const handleFallbackClick = () => {
    const gsi = window.google?.accounts?.id;
    const clientId = status?.clientId || FALLBACK_GOOGLE_CLIENT_ID;
    if (gsi) {
      gsi.initialize({
        client_id: clientId,
        callback: (resp) => {
          void handleCredential(resp);
        },
        ux_mode: 'popup',
        auto_select: false,
      });
      gsi.prompt();
      return;
    }
    pushToast(
      'Google Sign-In library could not load. Please disable script blockers or check network access.',
      'error'
    );
  };

  return (
    <div className="space-y-2.5">
      <div className="relative w-full">
        {/* Official Google Identity Services rendered button */}
        <div
          ref={containerRef}
          className={`flex justify-center min-h-[44px] w-full overflow-hidden rounded-lg ${
            loading ? 'opacity-60 pointer-events-none' : ''
          }`}
        />

        {/* Styled fallback button only while GIS script loads or if blocked */}
        {!gisReady && (
          <button
            type="button"
            onClick={handleFallbackClick}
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
            <span>{loading ? 'Verifying Google account...' : label}</span>
          </button>
        )}
      </div>

      {gisFailed && (
        <p className="flex items-start gap-1.5 text-[11px] text-amber-700 dark:text-amber-300">
          <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />
          <span>
            Google Identity script is unavailable right now. Ensure third-party scripts from{' '}
            <code>accounts.google.com</code> are allowed in your browser.
          </span>
        </p>
      )}

      <p className="flex items-center justify-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
        <span>
          {loading
            ? 'Verifying Google ID token on server...'
            : 'Verified Google Sign-In · Name, Email & Profile Photo synced'}
        </span>
      </p>
    </div>
  );
}
