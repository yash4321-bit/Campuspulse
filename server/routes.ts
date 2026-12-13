import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { Express, NextFunction, Request, Response } from 'express';
import { OAuth2Client } from 'google-auth-library';
import type { PoolClient } from 'pg';
import {
  ensureFeedbackModerationColumnsAvailable,
  ensureOptionalTableAvailable,
  ensurePaymentGatewayColumnsAvailable,
  execute,
  getDatabaseHealthState,
  getEventSeatStats,
  isDatabaseConfigured,
  query,
  queryOne,
  releaseExpiredSeatReservations,
  syncEventDeadlinesAndCapacities,
  withTransaction,
} from './db.ts';
import {
  type AuthenticatedRequest,
  type AuthUser,
  clearSessionCookie,
  createNotification,
  createSession,
  getGoogleConfig,
  hashPassword,
  optionalAuth,
  requireAuth,
  requireRole,
  revokeSession,
  sanitizeCsvCell,
  setSessionCookie,
  upsertGoogleStudent,
  verifyGoogleIdToken,
  verifyPassword,
  writeAuditLog,
} from './auth.ts';
import {
  createProviderOrder,
  getGatewayStatus,
  verifyCashfreeWebhookSignature,
  verifyProviderPaymentServerSide,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from './paymentGateway.ts';

const PROOFS_DIR = path.resolve(process.cwd(), 'uploads', 'proofs');
fs.mkdirSync(PROOFS_DIR, { recursive: true });

function asyncRoute<TReq extends Request = Request>(
  handler: (req: TReq, res: Response, next: NextFunction) => Promise<unknown> | unknown
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    Promise.resolve(handler(req as TReq, res, next)).catch(next);
  };
}

function parseIdParam(value: unknown): number | null {
  const num = Number(value);
  if (!Number.isInteger(num) || num <= 0) return null;
  return num;
}

function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '') +
    '-' +
    crypto.randomBytes(2).toString('hex')
  );
}

function maskUsn(usn: string): string {
  if (!usn || usn.length < 6) return '•••';
  return `${usn.slice(0, 5)}••${usn.slice(-3)}`;
}

function getEffectiveAppUrl(req: Request): string {
  const envUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (envUrl && envUrl !== 'MY_APP_URL') return envUrl;
  const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
  const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || 'localhost:3000';
  return `${proto}://${host}`;
}

function validateAndSaveProofImage(dataUrl: string): { filename: string; mime: string } {
  const match = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(
    dataUrl.trim()
  );
  if (!match) {
    throw new Error('Payment proof must be a valid PNG, JPEG, or WebP image.');
  }
  const buf = Buffer.from(match[2], 'base64');
  if (buf.length === 0 || buf.length > 2.5 * 1024 * 1024) {
    throw new Error('Payment proof image must be under 2.5 MB.');
  }

  let ext = '';
  let mime = '';
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    ext = 'png';
    mime = 'image/png';
  } else if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    ext = 'jpg';
    mime = 'image/jpeg';
  } else if (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    ext = 'webp';
    mime = 'image/webp';
  } else {
    throw new Error('Invalid image file contents. Upload a genuine PNG, JPG, or WebP screenshot.');
  }

  const filename = `${crypto.randomUUID()}.${ext}`;
  const targetPath = path.resolve(PROOFS_DIR, filename);
  if (!targetPath.startsWith(PROOFS_DIR + path.sep)) {
    throw new Error('Invalid proof storage path.');
  }
  fs.writeFileSync(targetPath, buf);
  return { filename, mime };
}

async function upsertEventPaymentConfig(
  eventId: number,
  cfg: Record<string, unknown> | undefined,
  client?: PoolClient
): Promise<void> {
  if (!cfg) return;
  await execute(
    `
    INSERT INTO event_payment_configs (
      event_id, upi_enabled, upi_id, upi_recipient_name, upi_qr_image,
      bank_enabled, account_holder_name, bank_name, account_number, ifsc_code, branch_name,
      payment_instructions, verification_mode, updated_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, NOW()::text)
    ON CONFLICT (event_id) DO UPDATE SET
      upi_enabled = EXCLUDED.upi_enabled,
      upi_id = EXCLUDED.upi_id,
      upi_recipient_name = EXCLUDED.upi_recipient_name,
      upi_qr_image = COALESCE(EXCLUDED.upi_qr_image, event_payment_configs.upi_qr_image),
      bank_enabled = EXCLUDED.bank_enabled,
      account_holder_name = EXCLUDED.account_holder_name,
      bank_name = EXCLUDED.bank_name,
      account_number = EXCLUDED.account_number,
      ifsc_code = EXCLUDED.ifsc_code,
      branch_name = EXCLUDED.branch_name,
      payment_instructions = EXCLUDED.payment_instructions,
      verification_mode = EXCLUDED.verification_mode,
      updated_at = NOW()::text
  `,
    [
      eventId,
      cfg.upi_enabled !== false ? 1 : 0,
      cfg.upi_id ? String(cfg.upi_id).trim() : '9036341673@ybl',
      cfg.upi_recipient_name ? String(cfg.upi_recipient_name).trim() : 'PhonePe UPI · CampusPulse BIET',
      cfg.upi_qr_image ? String(cfg.upi_qr_image).trim() : '/assets/phonepe-qr.png',
      cfg.bank_enabled !== false ? 1 : 0,
      cfg.account_holder_name ? String(cfg.account_holder_name).trim() : null,
      cfg.bank_name ? String(cfg.bank_name).trim() : null,
      cfg.account_number ? String(cfg.account_number).trim() : null,
      cfg.ifsc_code ? String(cfg.ifsc_code).trim().toUpperCase() : null,
      cfg.branch_name ? String(cfg.branch_name).trim() : null,
      cfg.payment_instructions
        ? String(cfg.payment_instructions).trim()
        : 'Pay the exact event fee via PhonePe UPI QR or 9036341673@ybl and enter your 12-digit UTR number.',
      String(cfg.verification_mode || 'MANUAL_ADMIN').trim(),
    ],
    client
  );
}

async function fetchTeamMembersMap(registrationIds: number[]): Promise<Map<number, Record<string, unknown>[]>> {
  const map = new Map<number, Record<string, unknown>[]>();
  if (registrationIds.length === 0) return map;
  const rows = await query<Record<string, unknown> & { registration_id: number }>(
    'SELECT * FROM team_members WHERE registration_id = ANY($1::int[]) ORDER BY id ASC',
    [registrationIds]
  );
  for (const row of rows) {
    const list = map.get(row.registration_id) || [];
    list.push(row);
    map.set(row.registration_id, list);
  }
  return map;
}

export function registerRoutes(app: Express): void {
  // ── Health & Setup Status ─────────────────────────────────────────────
  app.get('/api/health', async (_req, res) => {
    const dbState = getDatabaseHealthState();
    let tableColumns: Record<string, string[]> | null = null;
    try {
      const cols = await query<{ table_name: string; column_name: string }>(
        `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`
      );
      tableColumns = {};
      for (const c of cols) {
        if (!tableColumns[c.table_name]) tableColumns[c.table_name] = [];
        tableColumns[c.table_name].push(c.column_name);
      }
    } catch {
      tableColumns = null;
    }
    res.json({
      ok: true,
      service: 'CampusPulse API',
      database: 'postgresql',
      databaseConfigured: dbState.configured,
      databaseReady: dbState.ready,
      databaseInitializing: dbState.initializing,
      databaseError: dbState.error,
      optionalTables: dbState.optionalTables,
      tableColumns,
    });
  });

  app.get(
    '/api/auth/setup-status',
    asyncRoute(async (_req, res) => {
      const adminRow = await queryOne<{ c: number }>(
        "SELECT COUNT(*)::int as c FROM users WHERE role = 'ADMIN'"
      );
      const envPasscodeConfigured = Boolean((process.env.ADMIN_BOOTSTRAP_PASSCODE || '').trim());
      res.json({
        hasAdmin: (adminRow?.c ?? 0) > 0,
        envPasscodeConfigured,
      });
    })
  );

  app.post(
    '/api/auth/claim-admin',
    asyncRoute(async (req, res) => {
      const { name, email, password, bootstrapPasscode } = req.body || {};
      const cleanName = String(name || '').trim();
      const cleanEmail = String(email || '').trim().toLowerCase();
      const cleanPassword = String(password || '');

      if (cleanName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        res.status(400).json({ error: 'Provide a valid administrator name and email address.' });
        return;
      }
      if (cleanPassword.length < 8) {
        res.status(400).json({ error: 'Administrator password must be at least 8 characters.' });
        return;
      }

      const envPasscode = (process.env.ADMIN_BOOTSTRAP_PASSCODE || '').trim();
      if (envPasscode && bootstrapPasscode !== envPasscode) {
        res.status(403).json({ error: 'Invalid administrator bootstrap passcode.' });
        return;
      }

      const outcome = await withTransaction(async (client) => {
        const existingAdmin = await queryOne<{ id: number }>(
          "SELECT id FROM users WHERE role = 'ADMIN' LIMIT 1",
          [],
          client
        );
        if (existingAdmin) {
          return { conflict: true as const };
        }
        const existingEmail = await queryOne<{ id: number }>(
          'SELECT id FROM users WHERE lower(email) = lower($1)',
          [cleanEmail],
          client
        );
        if (existingEmail) {
          return { emailExists: true as const };
        }

        const pwHash = hashPassword(cleanPassword);
        const user = await queryOne<AuthUser>(
          `
          INSERT INTO users (name, email, password_hash, role, organizer_approved, department, auth_provider, is_active, is_demo)
          VALUES ($1, $2, $3, 'ADMIN', 1, 'Information Science & Engineering', 'local', 1, 0)
          RETURNING id, name, email, role, organizer_approved, google_sub, avatar_url, usn, department, semester, phone, auth_provider, is_active
        `,
          [cleanName, cleanEmail, pwHash],
          client
        );

        return { user: user!, userId: user!.id };
      });

      if ('conflict' in outcome) {
        res.status(409).json({ error: 'Administrator account has already been claimed.' });
        return;
      }
      if ('emailExists' in outcome) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }

      const token = await createSession(outcome.userId);
      setSessionCookie(req, res, token);
      await writeAuditLog(
        { id: outcome.userId, name: cleanName, role: 'ADMIN' },
        'ADMIN_CLAIMED',
        'user',
        outcome.userId,
        'Initial administrator account claimed'
      );
      res.status(201).json({ token, user: outcome.user });
    })
  );

  // ── Google OAuth 2.0 ──────────────────────────────────────────────────
  app.get('/api/auth/google/status', (req, res) => {
    const cfg = getGoogleConfig();
    const baseUrl = getEffectiveAppUrl(req);
    res.json({
      configured: cfg.hasClientId,
      hasPopupOAuth: cfg.hasPopupOAuth,
      clientId: cfg.hasClientId ? cfg.clientId : null,
      origin: baseUrl,
      callbackUrl: `${baseUrl}/auth/google/callback`,
    });
  });

  app.get('/api/auth/google/url', (req, res) => {
    const cfg = getGoogleConfig();
    if (!cfg.hasPopupOAuth) {
      res.status(400).json({
        error: 'Google OAuth Client ID and Client Secret are not configured.',
      });
      return;
    }
    const baseUrl = getEffectiveAppUrl(req);
    const redirectUri = `${baseUrl}/auth/google/callback`;
    const state = crypto.randomBytes(16).toString('hex');
    const params = new URLSearchParams({
      client_id: cfg.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      access_type: 'online',
      prompt: 'select_account',
      state,
    });
    res.json({ url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}` });
  });

  const googleCallbackHandler = async (req: Request, res: Response) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const errParam = typeof req.query.error === 'string' ? req.query.error : '';
    if (errParam || !code) {
      res.status(400).send(`
        <html><body style="font-family:sans-serif;padding:24px;">
          <script>
            if (window.opener) {
              window.opener.postMessage({ type: 'GOOGLE_OAUTH_ERROR', error: 'Google sign-in was cancelled or denied.' }, '*');
              window.close();
            }
          </script>
          <p>Google sign-in was cancelled. You can close this window.</p>
        </body></html>
      `);
      return;
    }

    try {
      const cfg = getGoogleConfig();
      if (!cfg.hasPopupOAuth) {
        throw new Error('Google OAuth is not configured on the server.');
      }
      const baseUrl = getEffectiveAppUrl(req);
      const redirectUri = `${baseUrl}/auth/google/callback`;
      const oauth2 = new OAuth2Client(cfg.clientId, cfg.clientSecret, redirectUri);
      const { tokens } = await oauth2.getToken(code);
      if (!tokens.id_token) {
        throw new Error('Google did not return an ID token.');
      }
      const profile = await verifyGoogleIdToken(tokens.id_token);
      const user = await upsertGoogleStudent(profile);
      const ticket = crypto.randomBytes(24).toString('hex');
      const expiresAt = new Date(Date.now() + 2 * 60 * 1000).toISOString();
      await execute('INSERT INTO oauth_tickets (ticket, user_id, expires_at) VALUES ($1, $2, $3)', [
        ticket,
        user.id,
        expiresAt,
      ]);
      await writeAuditLog(
        { id: user.id, name: user.name, role: user.role },
        'GOOGLE_OAUTH_LOGIN',
        'user',
        user.id,
        `Verified Google sign-in (${user.email})`
      );

      res.send(`
        <html>
          <body style="font-family:sans-serif;padding:24px;color:#0f172a;">
            <script>
              if (window.opener) {
                window.opener.postMessage({ type: 'GOOGLE_OAUTH_SUCCESS', ticket: ${JSON.stringify(ticket)} }, '*');
                window.close();
              } else {
                window.location.href = '/';
              }
            </script>
            <p>Google sign-in verified. Returning to CampusPulse...</p>
          </body>
        </html>
      `);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Google authentication failed.';
      res.status(400).send(`
        <html><body style="font-family:sans-serif;padding:24px;">
          <script>
            if (window.opener) {
              window.opener.postMessage({ type: 'GOOGLE_OAUTH_ERROR', error: ${JSON.stringify(message)} }, '*');
              window.close();
            }
          </script>
          <p>${message}</p>
        </body></html>
      `);
    }
  };

  app.get(['/auth/google/callback', '/auth/google/callback/'], asyncRoute(googleCallbackHandler));

  app.post(
    '/api/auth/google/exchange',
    asyncRoute(async (req, res) => {
      const ticket = String(req.body?.ticket || '').trim();
      if (!ticket) {
        res.status(400).json({ error: 'Missing OAuth ticket.' });
        return;
      }
      const row = await queryOne<{ ticket: string; user_id: number; expires_at: string }>(
        'SELECT ticket, user_id, expires_at FROM oauth_tickets WHERE ticket = $1',
        [ticket]
      );

      await execute('DELETE FROM oauth_tickets WHERE ticket = $1 OR expires_at < $2', [
        ticket,
        new Date().toISOString(),
      ]);

      if (!row || row.expires_at <= new Date().toISOString()) {
        res.status(401).json({ error: 'OAuth sign-in ticket expired. Please try again.' });
        return;
      }

      const user = await queryOne<AuthUser>(
        'SELECT id, name, email, role, organizer_approved, google_sub, avatar_url, usn, department, semester, phone, auth_provider, is_active FROM users WHERE id = $1 AND is_active = 1',
        [row.user_id]
      );

      if (!user) {
        res.status(403).json({ error: 'User account is inactive.' });
        return;
      }

      const token = await createSession(row.user_id);
      setSessionCookie(req, res, token);
      res.json({ token, user });
    })
  );

  app.post(
    '/api/auth/google/verify-id-token',
    asyncRoute(async (req, res) => {
      try {
        const credential = String(req.body?.credential || '').trim();
        if (!credential) {
          res.status(400).json({ error: 'Missing Google ID token.' });
          return;
        }
        const profile = await verifyGoogleIdToken(credential);
        const user = await upsertGoogleStudent(profile);
        if (user.is_active !== 1) {
          res.status(403).json({ error: 'Account is deactivated.' });
          return;
        }
        const token = await createSession(user.id);
        setSessionCookie(req, res, token);
        await writeAuditLog(
          { id: user.id, name: user.name, role: user.role },
          'GOOGLE_GIS_LOGIN',
          'user',
          user.id,
          `Verified Google GIS sign-in (${user.email})`
        );
        res.json({ token, user });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Invalid Google token.';
        res.status(401).json({ error: msg });
      }
    })
  );

  app.post(
    '/api/auth/dev-student-signin',
    asyncRoute(async (req, res) => {
      const cfg = getGoogleConfig();
      if (cfg.hasClientId || cfg.hasPopupOAuth) {
        res.status(403).json({
          error: 'Development sign-in is disabled when Google OAuth is configured.',
        });
        return;
      }
      const { name, email } = req.body || {};
      const cleanName = String(name || 'Aarav Kulkarni').trim();
      const cleanEmail = String(email || 'aarav.4bd23is001@bietdvg.edu').trim().toLowerCase();
      if (cleanName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        res.status(400).json({ error: 'Provide a valid student name and email for dev mode.' });
        return;
      }

      let user = await queryOne<AuthUser>(
        'SELECT id, name, email, role, organizer_approved, google_sub, avatar_url, usn, department, semester, phone, auth_provider, is_active FROM users WHERE lower(email) = lower($1)',
        [cleanEmail]
      );

      if (user && user.role !== 'STUDENT') {
        res.status(403).json({ error: 'Development sign-in is restricted to student accounts.' });
        return;
      }

      if (!user) {
        user = await queryOne<AuthUser>(
          `
          INSERT INTO users (name, email, role, organizer_approved, auth_provider, is_active, is_demo)
          VALUES ($1, $2, 'STUDENT', 1, 'demo', 1, 1)
          RETURNING id, name, email, role, organizer_approved, google_sub, avatar_url, usn, department, semester, phone, auth_provider, is_active
        `,
          [cleanName, cleanEmail]
        );
      }

      const token = await createSession(user!.id);
      res.json({ token, user, devFallback: true });
    })
  );

  // ── Standard Authentication & Profile ─────────────────────────────────
  app.post(
    '/api/auth/register',
    asyncRoute(async (req, res) => {
      const { name, email, password, role, usn, department, semester, phone } = req.body || {};
      const cleanName = String(name || '').trim();
      const cleanEmail = String(email || '').trim().toLowerCase();
      const cleanPassword = String(password || '');
      const requestedRole = role === 'ORGANIZER' ? 'ORGANIZER' : 'STUDENT';
      const organizerApproved = requestedRole === 'ORGANIZER' ? 0 : 1;

      if (cleanName.length < 2) {
        res.status(400).json({ error: 'Full name is required.' });
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        res.status(400).json({ error: 'Valid college or personal email address is required.' });
        return;
      }
      if (cleanPassword.length < 8) {
        res.status(400).json({ error: 'Password must be at least 8 characters.' });
        return;
      }

      const existing = await queryOne<{ id: number }>(
        'SELECT id FROM users WHERE lower(email) = lower($1)',
        [cleanEmail]
      );
      if (existing) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }

      const pwHash = hashPassword(cleanPassword);
      const user = await queryOne<AuthUser>(
        `
        INSERT INTO users (name, email, password_hash, role, organizer_approved, usn, department, semester, phone, auth_provider, is_active, is_demo)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'local', 1, 0)
        RETURNING id, name, email, role, organizer_approved, google_sub, avatar_url, usn, department, semester, phone, auth_provider, is_active
      `,
        [
          cleanName,
          cleanEmail,
          pwHash,
          requestedRole,
          organizerApproved,
          usn ? String(usn).trim().toUpperCase() : null,
          department ? String(department).trim() : null,
          semester ? String(semester).trim() : null,
          phone ? String(phone).trim() : null,
        ]
      );

      const userId = user!.id;
      const token = await createSession(userId);
      setSessionCookie(req, res, token);
      await createNotification(
        userId,
        'Welcome to CampusPulse',
        requestedRole === 'ORGANIZER'
          ? 'Your organizer request has been recorded and awaits administrator approval.'
          : 'Your BIET CampusPulse student account is active. Browse free and paid events to register.',
        'EVENT_UPDATE',
        null
      );
      res.status(201).json({ token, user });
    })
  );

  app.post(
    '/api/auth/login',
    asyncRoute(async (req, res) => {
      const { email, password } = req.body || {};
      const cleanEmail = String(email || '').trim().toLowerCase();
      const cleanPassword = String(password || '');

      if (!cleanEmail || !cleanPassword) {
        res.status(400).json({ error: 'Email and password are required.' });
        return;
      }

      const row = await queryOne<
        AuthUser & { password_hash: string | null }
      >(
        `
        SELECT id, name, email, password_hash, role, organizer_approved, google_sub, avatar_url,
               usn, department, semester, phone, auth_provider, is_active
        FROM users
        WHERE lower(email) = lower($1)
      `,
        [cleanEmail]
      );

      if (!row || !row.password_hash || !verifyPassword(cleanPassword, row.password_hash)) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }
      if (row.is_active !== 1) {
        res.status(403).json({ error: 'This account has been deactivated by an administrator.' });
        return;
      }

      const token = await createSession(row.id);
      setSessionCookie(req, res, token);
      const { password_hash: _removed, ...safeUser } = row;
      res.json({ token, user: safeUser });
    })
  );

  app.post(
    '/api/auth/logout',
    optionalAuth,
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      if (req.sessionToken) {
        await revokeSession(req.sessionToken);
      }
      clearSessionCookie(req, res);
      res.json({ ok: true });
    })
  );

  app.get('/api/auth/session', optionalAuth, (req: AuthenticatedRequest, res) => {
    res.json({ authenticated: Boolean(req.user), user: req.user || null });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.user });
  });

  app.patch(
    '/api/auth/profile',
    requireAuth,
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const { name, usn, department, semester, phone } = req.body || {};
      const cleanName = String(name || req.user!.name).trim();
      if (cleanName.length < 2) {
        res.status(400).json({ error: 'Name must be at least 2 characters.' });
        return;
      }

      const updated = await queryOne<AuthUser>(
        `
        UPDATE users
        SET name = $1, usn = $2, department = $3, semester = $4, phone = $5
        WHERE id = $6
        RETURNING id, name, email, role, organizer_approved, google_sub, avatar_url, usn, department, semester, phone, auth_provider, is_active
      `,
        [
          cleanName,
          usn !== undefined ? String(usn).trim().toUpperCase() || null : req.user!.usn,
          department !== undefined ? String(department).trim() || null : req.user!.department,
          semester !== undefined ? String(semester).trim() || null : req.user!.semester,
          phone !== undefined ? String(phone).trim() || null : req.user!.phone,
          req.user!.id,
        ]
      );

      res.json({ user: updated });
    })
  );

  // ── Public Platform Stats & Categories ────────────────────────────────
  app.get(
    '/api/stats',
    asyncRoute(async (_req, res) => {
      await syncEventDeadlinesAndCapacities();
      const totalEvents =
        (await queryOne<{ c: number }>("SELECT COUNT(*)::int as c FROM events WHERE approval_status = 'APPROVED'"))?.c ?? 0;
      const freeEventsCount =
        (
          await queryOne<{ c: number }>(
            "SELECT COUNT(*)::int as c FROM events WHERE approval_status = 'APPROVED' AND event_type = 'FREE'"
          )
        )?.c ?? 0;
      const paidEventsCount =
        (
          await queryOne<{ c: number }>(
            "SELECT COUNT(*)::int as c FROM events WHERE approval_status = 'APPROVED' AND event_type = 'PAID'"
          )
        )?.c ?? 0;
      const registeredStudents =
        (
          await queryOne<{ c: number }>(
            "SELECT COUNT(DISTINCT user_id)::int as c FROM registrations WHERE status IN ('APPROVED', 'CONFIRMED')"
          )
        )?.c ?? 0;
      const totalRegistrations =
        (
          await queryOne<{ c: number }>(
            "SELECT COUNT(*)::int as c FROM registrations WHERE status IN ('APPROVED', 'CONFIRMED')"
          )
        )?.c ?? 0;
      const completedEvents =
        (
          await queryOne<{ c: number }>(
            "SELECT COUNT(*)::int as c FROM events WHERE approval_status = 'APPROVED' AND status = 'Completed'"
          )
        )?.c ?? 0;
      const winnersAnnounced =
        (
          await queryOne<{ c: number }>(
            "SELECT COUNT(*)::int as c FROM results WHERE status = 'PUBLISHED' AND position IN (1, 2, 3)"
          )
        )?.c ?? 0;

      res.json({
        totalEvents,
        freeEventsCount,
        paidEventsCount,
        registeredStudents,
        totalRegistrations,
        completedEvents,
        winnersAnnounced,
      });
    })
  );

  app.get(
    '/api/categories',
    asyncRoute(async (_req, res) => {
      const categories = await query(
        `
        SELECT c.*, COUNT(CASE WHEN e.approval_status = 'APPROVED' THEN 1 END)::int as event_count
        FROM categories c
        LEFT JOIN events e ON e.category_id = c.id
        GROUP BY c.id
        ORDER BY c.id ASC
      `
      );
      res.json({ categories });
    })
  );

  // ── Events CRUD & Discovery (with live seat counts) ───────────────────
  app.get(
    '/api/events',
    optionalAuth,
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      await syncEventDeadlinesAndCapacities();
      const search = String(req.query.search || '').trim();
      const category = String(req.query.category || '').trim();
      const status = String(req.query.status || '').trim();
      const eventType = String(req.query.eventType || '').trim().toUpperCase();
      const venue = String(req.query.venue || '').trim();
      const date = String(req.query.date || '').trim();
      const featured = req.query.featured === '1';
      const includeAllApprovals =
        req.query.includeAll === '1' &&
        (req.user?.role === 'ADMIN' || req.user?.role === 'ORGANIZER');

      const nowIso = new Date().toISOString();
      const params: unknown[] = [nowIso];
      const addParam = (val: unknown): string => {
        params.push(val);
        return `$${params.length}`;
      };
      const where: string[] = [];

      if (!includeAllApprovals) {
        where.push("e.approval_status = 'APPROVED'");
      } else if (req.user?.role === 'ORGANIZER') {
        const p = addParam(req.user.id);
        where.push(`(e.approval_status = 'APPROVED' OR e.organizer_id = ${p})`);
      }

      if (search) {
        const p = addParam(`%${search}%`);
        where.push(`(e.title ILIKE ${p} OR e.description ILIKE ${p} OR e.venue ILIKE ${p})`);
      }
      if (category && category !== 'ALL') {
        const p = addParam(category);
        where.push(`(c.slug = ${p} OR c.name = ${p} OR CAST(c.id AS TEXT) = ${p})`);
      }
      if (status && status !== 'ALL') {
        const p = addParam(status);
        where.push(`e.status = ${p}`);
      }
      if (eventType === 'FREE' || eventType === 'PAID') {
        const p = addParam(eventType);
        where.push(`e.event_type = ${p}`);
      }
      if (venue) {
        const p = addParam(`%${venue}%`);
        where.push(`e.venue ILIKE ${p}`);
      }
      if (date) {
        const p = addParam(date);
        where.push(`e.event_date = ${p}`);
      }
      if (featured) {
        where.push('e.is_featured = 1');
      }

      const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

      const rows = await query<{
        max_participants: number;
        unlimited_capacity: number;
        event_type: 'FREE' | 'PAID';
        confirmed_count: number;
        active_reservations_count: number;
        waitlist_count: number;
      }>(
        `
        SELECT e.*,
          c.name as category_name,
          c.slug as category_slug,
          u.name as organizer_name,
          COALESCE(pc.upi_enabled, 0) as upi_enabled,
          COALESCE(pc.bank_enabled, 0) as bank_enabled,
          (SELECT COUNT(*)::int FROM registrations r WHERE r.event_id = e.id AND r.status IN ('APPROVED', 'CONFIRMED')) as confirmed_count,
          (SELECT COUNT(*)::int FROM seat_reservations sr WHERE sr.event_id = e.id AND sr.reservation_status = 'ACTIVE' AND sr.expiration_time > $1) as active_reservations_count,
          (SELECT COUNT(*)::int FROM registrations r WHERE r.event_id = e.id AND r.status = 'WAITLISTED') as waitlist_count,
          (SELECT ROUND(AVG(f.rating)::numeric, 1)::float FROM feedback f WHERE f.event_id = e.id) as avg_rating,
          (SELECT COUNT(*)::int FROM feedback f WHERE f.event_id = e.id) as feedback_count
        FROM events e
        JOIN categories c ON c.id = e.category_id
        LEFT JOIN users u ON u.id = e.organizer_id
        LEFT JOIN event_payment_configs pc ON pc.event_id = e.id
        ${whereClause}
        ORDER BY e.event_date ASC, e.start_time ASC
      `,
        params
      );

      const events = rows.map((ev) => {
        const available_seats =
          ev.event_type === 'FREE' && ev.unlimited_capacity === 1
            ? null
            : Math.max(0, ev.max_participants - ev.confirmed_count - ev.active_reservations_count);
        return {
          ...ev,
          registered_count: ev.confirmed_count,
          available_seats,
        };
      });

      res.json({ events });
    })
  );

  app.get(
    '/api/events/:id',
    optionalAuth,
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      await syncEventDeadlinesAndCapacities();
      const eventId = parseIdParam(req.params.id);
      if (!eventId) {
        res.status(404).json({ error: 'Event not found.' });
        return;
      }
      const nowIso = new Date().toISOString();
      const hasFeedbackModCols = await ensureFeedbackModerationColumnsAvailable();
      const feedbackApprovedFilter = hasFeedbackModCols
        ? "AND COALESCE(f.moderation_status, 'APPROVED') = 'APPROVED'"
        : '';
      const eventRow = await queryOne<{
        id: number;
        status: string;
        approval_status: string;
        organizer_id: number;
        max_participants: number;
        unlimited_capacity: number;
        event_type: 'FREE' | 'PAID';
        confirmed_count: number;
        active_reservations_count: number;
        waitlist_count: number;
        avg_rating: number | null;
        feedback_count: number;
      }>(
        `
        SELECT e.*,
          c.name as category_name,
          c.slug as category_slug,
          u.name as organizer_name,
          COALESCE(pc.upi_enabled, 0) as upi_enabled,
          COALESCE(pc.bank_enabled, 0) as bank_enabled,
          (SELECT COUNT(*)::int FROM registrations r WHERE r.event_id = e.id AND r.status IN ('APPROVED', 'CONFIRMED')) as confirmed_count,
          (SELECT COUNT(*)::int FROM seat_reservations sr WHERE sr.event_id = e.id AND sr.reservation_status = 'ACTIVE' AND sr.expiration_time > $1) as active_reservations_count,
          (SELECT COUNT(*)::int FROM registrations r WHERE r.event_id = e.id AND r.status = 'WAITLISTED') as waitlist_count,
          (SELECT ROUND(AVG(f.rating)::numeric, 1)::float FROM feedback f WHERE f.event_id = e.id ${feedbackApprovedFilter}) as avg_rating,
          (SELECT COUNT(*)::int FROM feedback f WHERE f.event_id = e.id ${feedbackApprovedFilter}) as feedback_count
        FROM events e
        JOIN categories c ON c.id = e.category_id
        LEFT JOIN users u ON u.id = e.organizer_id
        LEFT JOIN event_payment_configs pc ON pc.event_id = e.id
        WHERE e.id = $2
      `,
        [nowIso, eventId]
      );

      if (!eventRow) {
        res.status(404).json({ error: 'Event not found.' });
        return;
      }
      if (
        eventRow.approval_status !== 'APPROVED' &&
        req.user?.role !== 'ADMIN' &&
        req.user?.id !== eventRow.organizer_id
      ) {
        res.status(404).json({ error: 'Event not found.' });
        return;
      }

      const available_seats =
        eventRow.event_type === 'FREE' && eventRow.unlimited_capacity === 1
          ? null
          : Math.max(
              0,
              eventRow.max_participants - eventRow.confirmed_count - eventRow.active_reservations_count
            );

      const event = {
        ...eventRow,
        registered_count: eventRow.confirmed_count,
        available_seats,
      };

      const publishedResults = await query(
        `
        SELECT id, student_name, department, team_name, score, position, achievement, is_demo,
               CASE WHEN length(usn) >= 6 THEN left(usn, 5) || '••' || right(usn, 3) ELSE '•••' END as masked_usn
        FROM results
        WHERE event_id = $1 AND status = 'PUBLISHED'
        ORDER BY CASE WHEN position > 0 THEN position ELSE 999 END ASC, score DESC
      `,
        [eventId]
      );

      const reviews = await query(
        hasFeedbackModCols
          ? `
        SELECT f.id, f.event_id, f.rating, f.organization_rating, f.comments, f.suggestions,
               f.created_at, f.updated_at,
               u.name as reviewer_name, u.department as reviewer_department, u.avatar_url as reviewer_avatar
        FROM feedback f
        JOIN users u ON u.id = f.user_id
        WHERE f.event_id = $1
          AND COALESCE(f.moderation_status, 'APPROVED') = 'APPROVED'
        ORDER BY COALESCE(f.updated_at, f.created_at) DESC
      `
          : `
        SELECT f.id, f.event_id, f.rating, f.organization_rating, f.comments, f.suggestions,
               f.created_at, f.created_at as updated_at,
               u.name as reviewer_name, u.department as reviewer_department, u.avatar_url as reviewer_avatar
        FROM feedback f
        JOIN users u ON u.id = f.user_id
        WHERE f.event_id = $1
        ORDER BY f.created_at DESC
      `,
        [eventId]
      );

      let myRegistration: (Record<string, unknown> & { id: number }) | null = null;
      let myReservation: Record<string, unknown> | null = null;
      let myLatestPayment: Record<string, unknown> | null = null;
      let myReview: Record<string, unknown> | null = null;

      if (req.user) {
        myRegistration =
          (await queryOne<Record<string, unknown> & { id: number }>(
            "SELECT * FROM registrations WHERE event_id = $1 AND (user_id = $2 OR lower(email) = lower($3)) AND status != 'CANCELLED' ORDER BY id DESC LIMIT 1",
            [eventId, req.user.id, req.user.email]
          )) || null;

        if (myRegistration) {
          myReservation =
            (await queryOne(
              "SELECT * FROM seat_reservations WHERE registration_id = $1 AND reservation_status = 'ACTIVE' ORDER BY id DESC LIMIT 1",
              [myRegistration.id]
            )) || null;

          myLatestPayment =
            (await queryOne(
              'SELECT * FROM payments WHERE registration_id = $1 ORDER BY id DESC LIMIT 1',
              [myRegistration.id]
            )) || null;
        }

        myReview =
          (await queryOne(
            hasFeedbackModCols
              ? `
            SELECT f.id, f.event_id, f.rating, f.organization_rating, f.comments, f.suggestions,
                   COALESCE(f.moderation_status, 'APPROVED') as moderation_status,
                   f.moderation_reason, f.created_at, f.updated_at,
                   u.name as reviewer_name, u.department as reviewer_department, u.avatar_url as reviewer_avatar
            FROM feedback f
            JOIN users u ON u.id = f.user_id
            WHERE f.event_id = $1 AND f.user_id = $2
            LIMIT 1
          `
              : `
            SELECT f.id, f.event_id, f.rating, f.organization_rating, f.comments, f.suggestions,
                   'APPROVED'::text as moderation_status,
                   NULL::text as moderation_reason, f.created_at, f.created_at as updated_at,
                   u.name as reviewer_name, u.department as reviewer_department, u.avatar_url as reviewer_avatar
            FROM feedback f
            JOIN users u ON u.id = f.user_id
            WHERE f.event_id = $1 AND f.user_id = $2
            LIMIT 1
          `,
            [eventId, req.user.id]
          )) || null;
      }

      const eventCompleted = eventRow.status === 'Completed';
      const hasConfirmedRegistration = Boolean(
        myRegistration &&
          (myRegistration.status === 'APPROVED' || myRegistration.status === 'CONFIRMED')
      );
      const hasVerifiedPayment =
        eventRow.event_type === 'FREE' ||
        Boolean(myRegistration && myRegistration.payment_status === 'VERIFIED');
      const hasAttended = Boolean(myRegistration && Number(myRegistration.attendance_marked) === 1);
      const eligibleToReview =
        Boolean(req.user) &&
        eventCompleted &&
        hasConfirmedRegistration &&
        hasVerifiedPayment &&
        hasAttended;

      let reviewEligibilityReason = '';
      if (!eventCompleted) {
        reviewEligibilityReason =
          'Reviews unlock once this event is completed or marked Completed by an administrator.';
      } else if (!req.user) {
        reviewEligibilityReason = 'Sign in with your Google student account to write or edit a review.';
      } else if (!hasConfirmedRegistration) {
        reviewEligibilityReason =
          'Only students with a confirmed registration who attended this event can submit a review.';
      } else if (!hasVerifiedPayment) {
        reviewEligibilityReason =
          'Confirmed payment verification is required before reviewing a paid event.';
      } else if (!hasAttended) {
        reviewEligibilityReason =
          'Your QR attendance check-in must be marked as attended before submitting a review.';
      }

      res.json({
        event,
        publishedResults,
        reviews,
        myReview,
        reviewEligibility: {
          eligible: eligibleToReview,
          eventCompleted,
          hasConfirmedRegistration,
          hasVerifiedPayment,
          hasAttended,
          reason: reviewEligibilityReason || undefined,
        },
        myRegistration,
        myReservation,
        myLatestPayment,
      });
    })
  );

  // Participant-facing payment details
  app.get(
    '/api/events/:id/payment-config',
    requireAuth,
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const eventId = parseIdParam(req.params.id);
      if (!eventId) {
        res.status(404).json({ error: 'Event not found.' });
        return;
      }
      const ev = await queryOne<{
        id: number;
        title: string;
        event_type: 'FREE' | 'PAID';
        registration_fee: number;
        organizer_id: number | null;
      }>('SELECT id, title, event_type, registration_fee, organizer_id FROM events WHERE id = $1', [
        eventId,
      ]);

      if (!ev) {
        res.status(404).json({ error: 'Event not found.' });
        return;
      }
      if (ev.event_type !== 'PAID') {
        res.json({ event_type: 'FREE', paymentConfig: null });
        return;
      }

      const cfg = await queryOne<{
        event_id: number;
        upi_enabled: number;
        upi_id: string | null;
        upi_recipient_name: string | null;
        upi_qr_image: string | null;
        bank_enabled: number;
        account_holder_name: string | null;
        bank_name: string | null;
        account_number: string | null;
        ifsc_code: string | null;
        branch_name: string | null;
        payment_instructions: string | null;
        verification_mode: string;
      }>('SELECT * FROM event_payment_configs WHERE event_id = $1', [eventId]);

      const effectiveCfg = cfg
        ? {
            ...cfg,
            upi_id: cfg.upi_id || '9036341673@ybl',
            upi_recipient_name: cfg.upi_recipient_name || 'PhonePe UPI · CampusPulse BIET',
            upi_qr_image: cfg.upi_qr_image || '/assets/phonepe-qr.png',
          }
        : {
            event_id: eventId,
            upi_enabled: 1,
            upi_id: '9036341673@ybl',
            upi_recipient_name: 'PhonePe UPI · CampusPulse BIET',
            upi_qr_image: '/assets/phonepe-qr.png',
            bank_enabled: 0,
            account_holder_name: null,
            bank_name: null,
            account_number: null,
            ifsc_code: null,
            branch_name: null,
            payment_instructions: `Pay exact Rs. ${ev.registration_fee} via PhonePe UPI QR or UPI ID 9036341673@ybl, then enter your 12-digit UTR number.`,
            verification_mode: 'MANUAL_ADMIN',
          };

      const upiUri =
        effectiveCfg.upi_enabled && effectiveCfg.upi_id
          ? `upi://pay?pa=${encodeURIComponent(effectiveCfg.upi_id)}&pn=${encodeURIComponent(
              effectiveCfg.upi_recipient_name || 'PhonePe UPI · CampusPulse BIET'
            )}&am=${Number(ev.registration_fee).toFixed(2)}&cu=INR&tn=${encodeURIComponent(
              `CampusPulse ${ev.title.slice(0, 32)}`
            )}`
          : null;

      res.json({
        event_type: 'PAID',
        paymentConfig: {
          ...effectiveCfg,
          upi_uri: upiUri,
          registration_fee: ev.registration_fee,
          event_title: ev.title,
        },
      });
    })
  );

  app.post(
    '/api/events',
    requireAuth,
    requireRole('ADMIN', 'ORGANIZER'),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const b = req.body || {};
      const title = String(b.title || '').trim();
      const description = String(b.description || '').trim();
      const categoryId = Number(b.category_id);
      const eventDate = String(b.event_date || '').trim();
      const startTime = String(b.start_time || '09:30').trim();
      const endTime = String(b.end_time || '16:30').trim();
      const venue = String(b.venue || '').trim();
      const regOpen = String(b.registration_open_date || new Date().toISOString().slice(0, 10)).trim();
      const regDeadline = String(b.registration_deadline || eventDate).trim();
      const eventType = b.event_type === 'PAID' ? 'PAID' : 'FREE';
      const unlimitedCapacity = eventType === 'FREE' && b.unlimited_capacity ? 1 : 0;
      const maxParticipants = unlimitedCapacity ? 0 : Math.max(1, Number(b.max_participants || 100));
      const fee = eventType === 'PAID' ? Math.max(1, Number(b.registration_fee || 0)) : 0;
      const reservationMinutes = Math.min(60, Math.max(5, Number(b.reservation_minutes || 15)));
      const waitlistEnabled = b.waitlist_enabled === false ? 0 : 1;

      const ptype = ['INDIVIDUAL', 'TEAM', 'BOTH'].includes(b.participation_type)
        ? b.participation_type
        : 'INDIVIDUAL';
      const minTeam = Math.max(1, Number(b.min_team_size || 1));
      const maxTeam = Math.max(minTeam, Number(b.max_team_size || 4));
      const status = [
        'Upcoming',
        'Registration Open',
        'Registration Closed',
        'Ongoing',
        'Completed',
        'Cancelled',
      ].includes(b.status)
        ? b.status
        : 'Registration Open';

      if (title.length < 3 || description.length < 10 || !categoryId || !eventDate || !venue) {
        res.status(400).json({ error: 'Title, description, category, date, and venue are required.' });
        return;
      }

      if (eventType === 'PAID') {
        const pc = b.payment_config || {};
        const hasUpi = pc.upi_enabled !== false && Boolean(String(pc.upi_id || '').trim());
        const hasBank =
          pc.bank_enabled !== false &&
          Boolean(String(pc.account_number || '').trim()) &&
          Boolean(String(pc.ifsc_code || '').trim());
        if (!hasUpi && !hasBank) {
          res.status(400).json({
            error: 'Paid events require at least a UPI ID or complete Bank Transfer details.',
          });
          return;
        }
      }

      const approvalStatus = req.user!.role === 'ADMIN' ? 'APPROVED' : 'PENDING';
      const isFeatured = req.user!.role === 'ADMIN' && b.is_featured ? 1 : 0;

      const event = await withTransaction(async (client) => {
        const inserted = await queryOne<Record<string, unknown> & { id: number }>(
          `
          INSERT INTO events (
            title, slug, description, image_url, category_id, organizer_id,
            event_date, start_time, end_time, venue,
            registration_open_date, registration_deadline, max_participants, unlimited_capacity,
            event_type, reservation_minutes, waitlist_enabled,
            participation_type, min_team_size, max_team_size,
            eligibility, rules, contact_info, registration_fee,
            status, approval_status, is_featured, is_demo
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, 0)
          RETURNING *
        `,
          [
            title,
            slugify(title),
            description,
            b.image_url ? String(b.image_url).trim() : '',
            categoryId,
            req.user!.id,
            eventDate,
            startTime,
            endTime,
            venue,
            regOpen,
            regDeadline,
            maxParticipants,
            unlimitedCapacity,
            eventType,
            reservationMinutes,
            waitlistEnabled,
            ptype,
            minTeam,
            maxTeam,
            String(b.eligibility || 'Open to all BIET students').trim(),
            String(b.rules || 'Valid BIET ID card mandatory.').trim(),
            String(b.contact_info || '+91 9036341673').trim(),
            fee,
            status,
            approvalStatus,
            isFeatured,
          ],
          client
        );
        if (eventType === 'PAID') {
          await upsertEventPaymentConfig(inserted!.id, b.payment_config, client);
        }
        return inserted!;
      });

      await writeAuditLog(
        req.user!,
        'EVENT_CREATED',
        'event',
        event.id,
        `${title} [${eventType}] (${approvalStatus})`
      );
      res.status(201).json({ event });
    })
  );

  app.put(
    '/api/events/:id',
    requireAuth,
    requireRole('ADMIN', 'ORGANIZER'),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const eventId = parseIdParam(req.params.id);
      if (!eventId) {
        res.status(404).json({ error: 'Event not found.' });
        return;
      }
      const existing = await queryOne<{
        id: number;
        organizer_id: number;
        title: string;
        event_date: string;
        venue: string;
        event_type: 'FREE' | 'PAID';
        registration_fee: number;
        unlimited_capacity: number;
      }>('SELECT * FROM events WHERE id = $1', [eventId]);

      if (!existing) {
        res.status(404).json({ error: 'Event not found.' });
        return;
      }
      if (req.user!.role !== 'ADMIN' && existing.organizer_id !== req.user!.id) {
        res.status(403).json({ error: 'You can only edit events you created.' });
        return;
      }

      const b = req.body || {};
      const title = String(b.title || existing.title).trim();
      const eventDate = String(b.event_date || existing.event_date).trim();
      const venue = String(b.venue || existing.venue).trim();
      const nextEventType = b.event_type
        ? b.event_type === 'PAID'
          ? 'PAID'
          : 'FREE'
        : existing.event_type;
      const nextFee =
        nextEventType === 'FREE'
          ? 0
          : b.registration_fee !== undefined
            ? Math.max(1, Number(b.registration_fee))
            : existing.registration_fee;
      const nextUnlimited =
        nextEventType === 'FREE' && b.unlimited_capacity !== undefined
          ? b.unlimited_capacity
            ? 1
            : 0
          : nextEventType === 'PAID'
            ? 0
            : existing.unlimited_capacity;

      const updated = await queryOne(
        `
        UPDATE events SET
          title = $1,
          description = COALESCE($2, description),
          image_url = COALESCE($3, image_url),
          category_id = COALESCE($4, category_id),
          event_date = $5,
          start_time = COALESCE($6, start_time),
          end_time = COALESCE($7, end_time),
          venue = $8,
          registration_open_date = COALESCE($9, registration_open_date),
          registration_deadline = COALESCE($10, registration_deadline),
          max_participants = COALESCE($11, max_participants),
          unlimited_capacity = $12,
          event_type = $13,
          reservation_minutes = COALESCE($14, reservation_minutes),
          waitlist_enabled = COALESCE($15, waitlist_enabled),
          participation_type = COALESCE($16, participation_type),
          min_team_size = COALESCE($17, min_team_size),
          max_team_size = COALESCE($18, max_team_size),
          eligibility = COALESCE($19, eligibility),
          rules = COALESCE($20, rules),
          contact_info = COALESCE($21, contact_info),
          registration_fee = $22,
          status = COALESCE($23, status),
          is_featured = COALESCE($24, is_featured),
          updated_at = NOW()::text
        WHERE id = $25
        RETURNING *
      `,
        [
          title,
          b.description ?? null,
          b.image_url ?? null,
          b.category_id ? Number(b.category_id) : null,
          eventDate,
          b.start_time ?? null,
          b.end_time ?? null,
          venue,
          b.registration_open_date ?? null,
          b.registration_deadline ?? null,
          b.max_participants !== undefined ? Number(b.max_participants) : null,
          nextUnlimited,
          nextEventType,
          b.reservation_minutes ? Number(b.reservation_minutes) : null,
          b.waitlist_enabled !== undefined ? (b.waitlist_enabled ? 1 : 0) : null,
          b.participation_type ?? null,
          b.min_team_size ? Number(b.min_team_size) : null,
          b.max_team_size ? Number(b.max_team_size) : null,
          b.eligibility ?? null,
          b.rules ?? null,
          b.contact_info ?? null,
          nextFee,
          b.status ?? null,
          req.user!.role === 'ADMIN' && b.is_featured !== undefined ? (b.is_featured ? 1 : 0) : null,
          eventId,
        ]
      );

      if (nextEventType === 'PAID' && b.payment_config) {
        await upsertEventPaymentConfig(eventId, b.payment_config);
      }

      if (eventDate !== existing.event_date || venue !== existing.venue) {
        const regs = await query<{ user_id: number }>(
          "SELECT DISTINCT user_id FROM registrations WHERE event_id = $1 AND status IN ('PENDING', 'APPROVED', 'CONFIRMED')",
          [eventId]
        );
        for (const r of regs) {
          await createNotification(
            r.user_id,
            `Event Update: ${title}`,
            `Schedule or venue updated: ${eventDate} at ${venue}.`,
            'EVENT_UPDATE',
            eventId
          );
        }
      }

      await writeAuditLog(req.user!, 'EVENT_UPDATED', 'event', eventId, title);
      res.json({ event: updated });
    })
  );

  app.delete(
    '/api/events/:id',
    requireAuth,
    requireRole('ADMIN', 'ORGANIZER'),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const eventId = parseIdParam(req.params.id);
      if (!eventId) {
        res.status(404).json({ error: 'Event not found.' });
        return;
      }
      const existing = await queryOne<{ id: number; organizer_id: number; title: string }>(
        'SELECT id, organizer_id, title FROM events WHERE id = $1',
        [eventId]
      );

      if (!existing) {
        res.status(404).json({ error: 'Event not found.' });
        return;
      }
      if (req.user!.role !== 'ADMIN' && existing.organizer_id !== req.user!.id) {
        res.status(403).json({ error: 'You can only delete events you created.' });
        return;
      }

      await execute('DELETE FROM events WHERE id = $1', [eventId]);
      await writeAuditLog(req.user!, 'EVENT_DELETED', 'event', eventId, existing.title);
      res.json({ ok: true });
    })
  );

  app.patch(
    '/api/events/:id/approval',
    requireAuth,
    requireRole('ADMIN'),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const eventId = parseIdParam(req.params.id);
      if (!eventId) {
        res.status(404).json({ error: 'Event not found.' });
        return;
      }
      const approval = req.body?.approval_status;
      if (!['APPROVED', 'REJECTED', 'PENDING'].includes(approval)) {
        res.status(400).json({ error: 'Invalid approval status.' });
        return;
      }
      const ev = await queryOne<{ id: number; title: string; organizer_id: number | null }>(
        'SELECT id, title, organizer_id FROM events WHERE id = $1',
        [eventId]
      );
      if (!ev) {
        res.status(404).json({ error: 'Event not found.' });
        return;
      }
      await execute('UPDATE events SET approval_status = $1, updated_at = NOW()::text WHERE id = $2', [
        approval,
        eventId,
      ]);
      if (ev.organizer_id) {
        await createNotification(
          ev.organizer_id,
          `Event ${approval}: ${ev.title}`,
          `Administrator set approval status to ${approval}.`,
          approval === 'APPROVED' ? 'APPROVAL' : 'REJECTION',
          eventId
        );
      }
      await writeAuditLog(req.user!, `EVENT_${approval}`, 'event', eventId, ev.title);
      res.json({ ok: true, approval_status: approval });
    })
  );

  // ── Student Event Registration + Atomic Seat Reservations ─────────────
  app.post(
    '/api/events/:id/register',
    requireAuth,
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const isGoogleVerified = Boolean(req.user!.google_sub || req.user!.auth_provider === 'google');
      if (!isGoogleVerified) {
        res.status(403).json({
          error: 'Google account authentication is required before registering for any event.',
          requiresGoogleAuth: true,
        });
        return;
      }

      const eventId = parseIdParam(req.params.id);
      if (!eventId) {
        res.status(404).json({ error: 'Event not found or not open.' });
        return;
      }
      const b = req.body || {};
      const studentName = String(b.student_name || req.user!.name).trim();
      const usn = String(b.usn || req.user!.usn || '').trim().toUpperCase();
      const email = req.user!.email;
      const department = String(b.department || req.user!.department || '').trim();
      const semester = String(b.semester || req.user!.semester || '').trim();
      const phone = String(b.phone || req.user!.phone || '').trim();
      const mode = b.participation_mode === 'TEAM' ? 'TEAM' : 'INDIVIDUAL';
      const membersInput: Array<{
        member_name: string;
        member_usn: string;
        member_email?: string;
        member_department?: string;
      }> = Array.isArray(b.team_members) ? b.team_members : [];

      if (!studentName || usn.length < 5 || !department || !semester || phone.length < 8) {
        res.status(400).json({
          error: 'Please complete student name, valid USN, department, semester, and phone number.',
        });
        return;
      }

      const outcome = await withTransaction(async (client) => {
        await releaseExpiredSeatReservations(client);

        const event = await queryOne<{
          id: number;
          title: string;
          status: string;
          registration_deadline: string;
          max_participants: number;
          unlimited_capacity: number;
          event_type: 'FREE' | 'PAID';
          reservation_minutes: number;
          waitlist_enabled: number;
          registration_fee: number;
          participation_type: string;
          min_team_size: number;
          max_team_size: number;
          organizer_id: number | null;
        }>(
          "SELECT * FROM events WHERE id = $1 AND approval_status = 'APPROVED' FOR UPDATE",
          [eventId],
          client
        );

        if (!event) {
          return { status: 404 as const, error: 'Event not found or not open.' };
        }
        if (event.status !== 'Registration Open' && event.status !== 'Upcoming') {
          return { status: 400 as const, error: `Registrations are currently ${event.status}.` };
        }
        const today = new Date().toISOString().slice(0, 10);
        if (event.registration_deadline < today) {
          return { status: 400 as const, error: 'Registration deadline has passed.' };
        }

        const duplicate = await queryOne<{ id: number; status: string; payment_status: string }>(
          "SELECT id, status, payment_status FROM registrations WHERE event_id = $1 AND (user_id = $2 OR lower(email) = lower($3)) AND status NOT IN ('CANCELLED', 'REJECTED')",
          [eventId, req.user!.id, email],
          client
        );
        if (duplicate) {
          return {
            status: 409 as const,
            error: `An active registration already exists for ${email} on this event.`,
          };
        }

        if (event.participation_type === 'INDIVIDUAL' && mode === 'TEAM') {
          return { status: 400 as const, error: 'This event only accepts individual registrations.' };
        }
        if (event.participation_type === 'TEAM' && mode === 'INDIVIDUAL') {
          return { status: 400 as const, error: 'This event requires team registration.' };
        }

        const teamName = mode === 'TEAM' ? String(b.team_name || '').trim() : null;
        const teamLeader = mode === 'TEAM' ? String(b.team_leader || studentName).trim() : null;
        const teamSize = mode === 'TEAM' ? Math.max(1, Number(b.team_size || membersInput.length + 1)) : 1;

        if (mode === 'TEAM') {
          if (!teamName) {
            return { status: 400 as const, error: 'Team name is required for team events.' };
          }
          if (teamSize < event.min_team_size || teamSize > event.max_team_size) {
            return {
              status: 400 as const,
              error: `Team size must be between ${event.min_team_size} and ${event.max_team_size} members.`,
            };
          }
        }

        const seatStats = (await getEventSeatStats(eventId, client))!;
        const isSoldOut = seatStats.available_seats !== null && seatStats.available_seats <= 0;
        if (isSoldOut) {
          return {
            status: 409 as const,
            soldOut: true,
            waitlistEnabled: event.waitlist_enabled === 1,
            error: 'All available seats are currently filled or reserved.',
          };
        }

        await execute(
          `
          UPDATE users
          SET usn = COALESCE(NULLIF($1, ''), usn),
              department = COALESCE(NULLIF($2, ''), department),
              semester = COALESCE(NULLIF($3, ''), semester),
              phone = COALESCE(NULLIF($4, ''), phone)
          WHERE id = $5
        `,
          [usn, department, semester, phone, req.user!.id],
          client
        );

        const regCode = `CP-2026-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        const qrSecret = crypto.randomBytes(16).toString('hex');
        const isPaid = event.event_type === 'PAID';
        const initialRegStatus = isPaid ? 'PENDING' : 'CONFIRMED';
        const initialPayStatus = isPaid ? 'PENDING_PAYMENT' : 'NOT_REQUIRED';

        const registration = await queryOne<Record<string, unknown> & { id: number }>(
          `
          INSERT INTO registrations (
            registration_code, qr_secret, event_id, user_id,
            student_name, usn, email, department, semester, phone,
            participation_mode, team_name, team_leader, team_size, status, payment_status, is_demo
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, 0)
          RETURNING *
        `,
          [
            regCode,
            qrSecret,
            eventId,
            req.user!.id,
            studentName,
            usn,
            email,
            department,
            semester,
            phone,
            mode,
            teamName,
            teamLeader,
            teamSize,
            initialRegStatus,
            initialPayStatus,
          ],
          client
        );
        const regId = registration!.id;

        if (mode === 'TEAM' && membersInput.length > 0) {
          for (const m of membersInput) {
            if (m.member_name && m.member_usn) {
              await execute(
                'INSERT INTO team_members (registration_id, member_name, member_usn, member_email, member_department) VALUES ($1, $2, $3, $4, $5)',
                [
                  regId,
                  String(m.member_name).trim(),
                  String(m.member_usn).trim().toUpperCase(),
                  m.member_email ? String(m.member_email).trim() : null,
                  m.member_department ? String(m.member_department).trim() : null,
                ],
                client
              );
            }
          }
        }

        let reservation: Record<string, unknown> | null = null;
        if (isPaid) {
          const mins = event.reservation_minutes || 15;
          const expIso = new Date(Date.now() + mins * 60 * 1000).toISOString();
          reservation =
            (await queryOne(
              `
              INSERT INTO seat_reservations (event_id, user_id, registration_id, seats_reserved, expiration_time, reservation_status)
              VALUES ($1, $2, $3, 1, $4, 'ACTIVE')
              RETURNING *
            `,
              [eventId, req.user!.id, regId, expIso],
              client
            )) || null;
        }

        const teamMembers = await query(
          'SELECT * FROM team_members WHERE registration_id = $1 ORDER BY id ASC',
          [regId],
          client
        );

        return {
          status: 201 as const,
          regId,
          regCode,
          isPaid,
          event,
          reservation,
          registration,
          teamMembers,
        };
      });

      if (outcome.status !== 201) {
        res.status(outcome.status).json(outcome);
        return;
      }

      await syncEventDeadlinesAndCapacities();

      if (!outcome.isPaid) {
        await createNotification(
          req.user!.id,
          `Registration Confirmed: ${outcome.event.title}`,
          `Ticket ID ${outcome.regCode} has been generated. Show your QR pass at the venue check-in desk.`,
          'REGISTRATION',
          eventId
        );
      } else {
        await createNotification(
          req.user!.id,
          `Seat Reserved: ${outcome.event.title}`,
          `Seat temporarily reserved for ${outcome.event.reservation_minutes} minutes. Complete UPI or Bank Transfer and submit your UTR & proof to confirm.`,
          'REGISTRATION',
          eventId
        );
      }

      if (outcome.event.organizer_id) {
        await createNotification(
          outcome.event.organizer_id,
          `New Registration: ${outcome.event.title}`,
          `${studentName} (${usn}) initiated registration (${outcome.regCode}).`,
          'REGISTRATION',
          eventId
        );
      }

      await writeAuditLog(
        req.user!,
        outcome.isPaid ? 'SEAT_RESERVED_PENDING_PAYMENT' : 'EVENT_REGISTERED',
        'registration',
        outcome.regId,
        `${outcome.event.title} (${outcome.regCode})`
      );

      res.status(201).json({
        registration: outcome.registration,
        teamMembers: outcome.teamMembers,
        reservation: outcome.reservation,
        event: outcome.event,
      });
    })
  );

  app.post(
    '/api/events/:id/waitlist',
    requireAuth,
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const isGoogleVerified = Boolean(req.user!.google_sub || req.user!.auth_provider === 'google');
      if (!isGoogleVerified) {
        res.status(403).json({
          error: 'Google account authentication is required before joining the waitlist.',
          requiresGoogleAuth: true,
        });
        return;
      }

      const eventId = parseIdParam(req.params.id);
      if (!eventId) {
        res.status(404).json({ error: 'Event not found.' });
        return;
      }
      const ev = await queryOne<{ id: number; title: string; waitlist_enabled: number }>(
        "SELECT id, title, waitlist_enabled FROM events WHERE id = $1 AND approval_status = 'APPROVED'",
        [eventId]
      );
      if (!ev || ev.waitlist_enabled !== 1) {
        res.status(400).json({ error: 'Waiting list is not available for this event.' });
        return;
      }

      const existing = await queryOne(
        "SELECT id, status FROM registrations WHERE event_id = $1 AND (user_id = $2 OR lower(email) = lower($3)) AND status NOT IN ('CANCELLED', 'REJECTED')",
        [eventId, req.user!.id, req.user!.email]
      );
      if (existing) {
        res.status(409).json({
          error: `An active or waitlisted registration already exists for ${req.user!.email} on this event.`,
        });
        return;
      }

      const b = req.body || {};
      const studentName = String(b.student_name || req.user!.name).trim();
      const usn = String(b.usn || req.user!.usn || 'PENDING').trim().toUpperCase();
      const dept = String(b.department || req.user!.department || 'Information Science & Engineering').trim();
      const sem = String(b.semester || req.user!.semester || '5th Sem').trim();
      const phone = String(b.phone || req.user!.phone || '+91 9000000000').trim();
      const code = `CP-WL-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const secret = crypto.randomBytes(16).toString('hex');

      const ins = await queryOne<{ id: number }>(
        `
        INSERT INTO registrations (
          registration_code, qr_secret, event_id, user_id,
          student_name, usn, email, department, semester, phone,
          participation_mode, team_size, status, payment_status, is_demo
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'INDIVIDUAL', 1, 'WAITLISTED', 'NOT_REQUIRED', 0)
        RETURNING id
      `,
        [code, secret, eventId, req.user!.id, studentName, usn, req.user!.email, dept, sem, phone]
      );

      await createNotification(
        req.user!.id,
        `Waitlisted: ${ev.title}`,
        `You have been added to the waiting list (${code}). You will be notified if a seat opens up.`,
        'EVENT_UPDATE',
        eventId
      );
      res.status(201).json({ ok: true, id: ins!.id, registration_code: code });
    })
  );

  app.get(
    '/api/registrations/my',
    requireAuth,
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      await releaseExpiredSeatReservations();
      const regs = await query<{ id: number }>(
        `
        SELECT r.*,
          e.title as event_title,
          e.event_date,
          e.start_time,
          e.end_time,
          e.venue,
          e.status as event_status,
          e.event_type,
          e.registration_fee,
          e.image_url as event_image,
          c.name as category_name,
          (SELECT COUNT(*)::int FROM feedback f WHERE f.event_id = r.event_id AND f.user_id = r.user_id) as has_feedback,
          (SELECT certificate_code FROM certificates cert WHERE cert.registration_id = r.id LIMIT 1) as certificate_code,
          (SELECT expiration_time FROM seat_reservations sr WHERE sr.registration_id = r.id AND sr.reservation_status = 'ACTIVE' ORDER BY sr.id DESC LIMIT 1) as reservation_expires_at,
          (SELECT rejection_reason FROM payments p WHERE p.registration_id = r.id ORDER BY p.id DESC LIMIT 1) as latest_rejection_reason
        FROM registrations r
        JOIN events e ON e.id = r.event_id
        JOIN categories c ON c.id = e.category_id
        WHERE r.user_id = $1
        ORDER BY r.created_at DESC
      `,
        [req.user!.id]
      );

      const memberMap = await fetchTeamMembersMap(regs.map((r) => r.id));
      const enriched = regs.map((r) => ({
        ...r,
        team_members: memberMap.get(r.id) || [],
      }));

      res.json({ registrations: enriched });
    })
  );

  app.post(
    '/api/registrations/:id/cancel',
    requireAuth,
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const regId = parseIdParam(req.params.id);
      if (!regId) {
        res.status(404).json({ error: 'Registration not found.' });
        return;
      }
      const reg = await queryOne<{
        id: number;
        user_id: number;
        event_id: number;
        registration_code: string;
        event_title: string;
        event_status: string;
        attendance_marked: number;
      }>(
        `
        SELECT r.*, e.title as event_title, e.status as event_status
        FROM registrations r
        JOIN events e ON e.id = r.event_id
        WHERE r.id = $1
      `,
        [regId]
      );

      if (!reg) {
        res.status(404).json({ error: 'Registration not found.' });
        return;
      }
      if (reg.user_id !== req.user!.id && req.user!.role !== 'ADMIN') {
        res.status(403).json({ error: 'Not authorized to cancel this registration.' });
        return;
      }
      if (reg.event_status === 'Completed' || reg.event_status === 'Ongoing' || reg.attendance_marked === 1) {
        res.status(400).json({ error: 'Cannot cancel registration after check-in or event start.' });
        return;
      }

      await withTransaction(async (client) => {
        await execute("UPDATE registrations SET status = 'CANCELLED' WHERE id = $1", [regId], client);
        await execute(
          "UPDATE seat_reservations SET reservation_status = 'RELEASED' WHERE registration_id = $1 AND reservation_status IN ('ACTIVE', 'CONFIRMED')",
          [regId],
          client
        );
      });

      await createNotification(
        reg.user_id,
        `Registration Cancelled: ${reg.event_title}`,
        `Your registration (${reg.registration_code}) has been cancelled and any reserved seat released.`,
        'EVENT_UPDATE',
        reg.event_id
      );
      await writeAuditLog(req.user!, 'REGISTRATION_CANCELLED', 'registration', regId, reg.registration_code);
      res.json({ ok: true });
    })
  );

  // ── Payments Submission, History & Proof Access ───────────────────────
  app.post(
    '/api/payments/submit',
    requireAuth,
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      try {
        const b = req.body || {};
        const registrationId = Number(b.registration_id);
        const method = b.payment_method === 'BANK_TRANSFER' ? 'BANK_TRANSFER' : 'UPI';
        const amount = Number(b.amount);
        const utr = String(b.transaction_reference || '').trim().toUpperCase();
        const proofDataUrl = String(b.proof_data_url || '').trim();

        if (!registrationId || !Number.isInteger(registrationId)) {
          res.status(400).json({ error: 'Valid registration ID is required.' });
          return;
        }
        if (method === 'UPI' && !/^\d{12}$/.test(utr)) {
          res.status(400).json({
            error: 'Please enter a valid 12-digit PhonePe / UPI UTR number (digits only).',
          });
          return;
        }
        if (method === 'BANK_TRANSFER' && !/^[A-Z0-9-]{6,32}$/.test(utr)) {
          res.status(400).json({
            error: 'Please enter a valid Bank Transfer UTR / reference number (6–32 characters).',
          });
          return;
        }

        const savedProof = proofDataUrl ? validateAndSaveProofImage(proofDataUrl) : null;
        const paymentSubmissionId = `CP-PAY-2026-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

        const outcome = await withTransaction(async (client) => {
          await releaseExpiredSeatReservations(client);

          const reg = await queryOne<{
            id: number;
            user_id: number;
            event_id: number;
            registration_code: string;
            status: string;
            payment_status: string;
            event_title: string;
            event_type: string;
            registration_fee: number;
          }>(
            `
            SELECT r.*, e.title as event_title, e.event_type, e.registration_fee
            FROM registrations r
            JOIN events e ON e.id = r.event_id
            WHERE r.id = $1
            FOR UPDATE OF r
          `,
            [registrationId],
            client
          );

          if (!reg) {
            return { status: 404 as const, error: 'Registration record not found.' };
          }
          if (reg.user_id !== req.user!.id) {
            return { status: 403 as const, error: 'You can only submit payment for your own registration.' };
          }
          if (reg.event_type !== 'PAID') {
            return { status: 400 as const, error: 'This is a free event; payment is not required.' };
          }
          if (reg.status === 'CANCELLED' || reg.status === 'REJECTED') {
            return {
              status: 400 as const,
              error: 'Your seat reservation expired or was cancelled. Please register again.',
            };
          }
          if (reg.payment_status === 'VERIFIED') {
            return { status: 409 as const, error: 'Payment for this registration is already verified.' };
          }
          if (reg.payment_status === 'SUBMITTED') {
            return {
              status: 409 as const,
              error: 'A payment submission is already awaiting administrator verification.',
            };
          }
          if (Math.abs(amount - reg.registration_fee) > 0.01) {
            return {
              status: 400 as const,
              error: `Entered amount (Rs. ${amount}) must match the exact event fee (Rs. ${reg.registration_fee}).`,
            };
          }

          const duplicateUtr = await queryOne(
            "SELECT id FROM payments WHERE lower(transaction_reference) = lower($1) AND verification_status IN ('SUBMITTED', 'VERIFIED')",
            [utr],
            client
          );
          if (duplicateUtr) {
            return {
              status: 409 as const,
              error: 'This UTR / transaction reference has already been submitted.',
            };
          }

          const activeRes = await queryOne<{ id: number }>(
            "SELECT id FROM seat_reservations WHERE registration_id = $1 AND reservation_status = 'ACTIVE'",
            [reg.id],
            client
          );

          if (!activeRes) {
            const seatStats = await getEventSeatStats(reg.event_id, client);
            if (seatStats && seatStats.available_seats !== null && seatStats.available_seats <= 0) {
              return {
                status: 409 as const,
                error: 'No seats remain available for this event while your previous hold was released.',
              };
            }
          }

          const hasPayGwCols = await ensurePaymentGatewayColumnsAvailable(client);
          const payment = await queryOne<Record<string, unknown> & { id: number }>(
            hasPayGwCols
              ? `
            INSERT INTO payments (
              payment_submission_id, registration_id, event_id, user_id, payment_method, payment_gateway, amount,
              transaction_reference, proof_filename, proof_mime, verification_status, is_demo
            ) VALUES ($1, $2, $3, $4, $5, 'MANUAL_PHONEPE_UPI', $6, $7, $8, $9, 'SUBMITTED', 0)
            RETURNING *
          `
              : `
            INSERT INTO payments (
              payment_submission_id, registration_id, event_id, user_id, payment_method, amount,
              transaction_reference, proof_filename, proof_mime, verification_status, is_demo
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'SUBMITTED', 0)
            RETURNING *
          `,
            [
              paymentSubmissionId,
              reg.id,
              reg.event_id,
              req.user!.id,
              method,
              amount,
              utr,
              savedProof?.filename || null,
              savedProof?.mime || null,
            ],
            client
          );

          await execute(
            "UPDATE registrations SET payment_status = 'SUBMITTED' WHERE id = $1",
            [reg.id],
            client
          );

          const reviewHoldIso = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();
          if (activeRes) {
            await execute(
              'UPDATE seat_reservations SET expiration_time = $1 WHERE id = $2',
              [reviewHoldIso, activeRes.id],
              client
            );
          } else {
            await execute(
              "INSERT INTO seat_reservations (event_id, user_id, registration_id, seats_reserved, expiration_time, reservation_status) VALUES ($1, $2, $3, 1, $4, 'ACTIVE')",
              [reg.event_id, req.user!.id, reg.id, reviewHoldIso],
              client
            );
          }

          return {
            status: 201 as const,
            paymentId: payment!.id,
            payment,
            reg,
          };
        });

        if (outcome.status !== 201) {
          if (savedProof) {
            const orphanPath = path.resolve(PROOFS_DIR, savedProof.filename);
            if (fs.existsSync(orphanPath)) fs.unlinkSync(orphanPath);
          }
          res.status(outcome.status).json({ error: outcome.error });
          return;
        }

        await createNotification(
          req.user!.id,
          `Payment Submitted (${paymentSubmissionId}): ${outcome.reg.event_title}`,
          `UTR ${utr} (Rs. ${amount}) recorded for Admin verification. Your seat remains held pending verification.`,
          'REGISTRATION',
          outcome.reg.event_id
        );
        await writeAuditLog(
          req.user!,
          'PAYMENT_SUBMITTED',
          'payment',
          outcome.paymentId,
          `${paymentSubmissionId} · ${outcome.reg.registration_code} · ${method} · UTR ${utr} · Rs. ${amount}`
        );

        res.status(201).json({ payment: outcome.payment });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Payment submission failed.';
        res.status(400).json({ error: msg });
      }
    })
  );

  app.get(
    '/api/payments/my',
    requireAuth,
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const payments = await query(
        `
        SELECT p.*, e.title as event_title, e.event_date, e.venue, e.registration_fee as event_fee,
               r.registration_code, r.status as registration_status, r.student_name, r.email as student_email, r.usn, r.department
        FROM payments p
        JOIN events e ON e.id = p.event_id
        JOIN registrations r ON r.id = p.registration_id
        WHERE p.user_id = $1
        ORDER BY p.submitted_at DESC
      `,
        [req.user!.id]
      );
      res.json({ payments });
    })
  );

  app.get(
    '/api/payments/:id/proof',
    requireAuth,
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const paymentId = parseIdParam(req.params.id);
      if (!paymentId) {
        res.status(404).json({ error: 'Payment proof not found.' });
        return;
      }
      const p = await queryOne<{
        id: number;
        user_id: number;
        proof_filename: string | null;
        proof_mime: string | null;
      }>('SELECT id, user_id, proof_filename, proof_mime FROM payments WHERE id = $1', [paymentId]);

      if (!p || !p.proof_filename) {
        res.status(404).json({ error: 'Payment proof not found.' });
        return;
      }
      if (req.user!.role !== 'ADMIN' && p.user_id !== req.user!.id) {
        res.status(403).json({ error: 'Not authorized to view this payment proof.' });
        return;
      }

      const resolved = path.resolve(PROOFS_DIR, p.proof_filename);
      if (!resolved.startsWith(PROOFS_DIR + path.sep) || !fs.existsSync(resolved)) {
        res.status(404).json({ error: 'Payment proof file missing.' });
        return;
      }

      res.setHeader('Content-Type', p.proof_mime || 'image/png');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.sendFile(resolved);
    })
  );

  // ── Admin Payment Verification Dashboard ──────────────────────────────
  app.get(
    '/api/admin/payments',
    requireAuth,
    requireRole('ADMIN'),
    asyncRoute(async (req, res) => {
      const statusFilter = String(req.query.status || '').trim();
      const eventId = req.query.eventId ? Number(req.query.eventId) : null;
      const where: string[] = [];
      const params: unknown[] = [];

      if (statusFilter && statusFilter !== 'ALL') {
        params.push(statusFilter);
        where.push(`p.verification_status = $${params.length}`);
      }
      if (eventId && Number.isInteger(eventId) && eventId > 0) {
        params.push(eventId);
        where.push(`p.event_id = $${params.length}`);
      }

      const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const payments = await query(
        `
        SELECT p.*,
          r.registration_code, r.student_name, r.email as student_email, r.usn, r.department, r.status as registration_status,
          e.title as event_title, e.event_date, e.registration_fee as event_fee,
          v.name as verified_by_name
        FROM payments p
        JOIN registrations r ON r.id = p.registration_id
        JOIN events e ON e.id = p.event_id
        LEFT JOIN users v ON v.id = p.verified_by
        ${whereClause}
        ORDER BY p.submitted_at DESC
      `,
        params
      );

      res.json({ payments });
    })
  );

  app.patch(
    '/api/admin/payments/:id/verify',
    requireAuth,
    requireRole('ADMIN'),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const paymentId = parseIdParam(req.params.id);
      if (!paymentId) {
        res.status(404).json({ error: 'Payment record not found.' });
        return;
      }
      const nextStatus = req.body?.verification_status;
      const rejectionReason = String(req.body?.rejection_reason || '').trim();
      const adminNotes = String(req.body?.admin_notes || '').trim();

      if (!['VERIFIED', 'REJECTED', 'REFUNDED'].includes(nextStatus)) {
        res.status(400).json({ error: 'Invalid verification action.' });
        return;
      }
      if (nextStatus === 'REJECTED' && rejectionReason.length < 3) {
        res.status(400).json({ error: 'Please provide a clear rejection reason for the student.' });
        return;
      }

      const outcome = await withTransaction(async (client) => {
        await releaseExpiredSeatReservations(client);

        const p = await queryOne<{
          id: number;
          payment_submission_id: string | null;
          registration_id: number;
          event_id: number;
          user_id: number;
          amount: number;
          transaction_reference: string;
          verification_status: string;
          registration_code: string;
          student_name: string;
          event_title: string;
        }>(
          `
          SELECT p.*, r.registration_code, r.student_name, e.title as event_title
          FROM payments p
          JOIN registrations r ON r.id = p.registration_id
          JOIN events e ON e.id = p.event_id
          WHERE p.id = $1
          FOR UPDATE OF p
        `,
          [paymentId],
          client
        );

        if (!p) {
          return { status: 404 as const, error: 'Payment record not found.' };
        }
        if (nextStatus === 'VERIFIED' && p.verification_status === 'VERIFIED') {
          return { status: 409 as const, error: 'This payment has already been approved and verified.' };
        }

        if (nextStatus === 'VERIFIED') {
          await execute('SELECT id FROM events WHERE id = $1 FOR UPDATE', [p.event_id], client);
          const activeRes = await queryOne<{ id: number }>(
            "SELECT id FROM seat_reservations WHERE registration_id = $1 AND reservation_status IN ('ACTIVE', 'CONFIRMED')",
            [p.registration_id],
            client
          );

          if (!activeRes) {
            const seatStats = await getEventSeatStats(p.event_id, client);
            if (seatStats && seatStats.available_seats !== null && seatStats.available_seats <= 0) {
              return {
                status: 409 as const,
                error: 'Cannot approve payment: event capacity is full and seat hold had expired.',
              };
            }
            const nowIso = new Date().toISOString();
            await execute(
              "INSERT INTO seat_reservations (event_id, user_id, registration_id, seats_reserved, expiration_time, reservation_status) VALUES ($1, $2, $3, 1, $4, 'CONFIRMED')",
              [p.event_id, p.user_id, p.registration_id, nowIso],
              client
            );
          } else {
            await execute(
              "UPDATE seat_reservations SET reservation_status = 'CONFIRMED' WHERE id = $1",
              [activeRes.id],
              client
            );
          }

          await execute(
            "UPDATE registrations SET status = 'CONFIRMED', payment_status = 'VERIFIED' WHERE id = $1",
            [p.registration_id],
            client
          );
        } else if (nextStatus === 'REJECTED') {
          await execute(
            "UPDATE registrations SET status = 'PENDING', payment_status = 'REJECTED' WHERE id = $1",
            [p.registration_id],
            client
          );
          await execute(
            "UPDATE seat_reservations SET reservation_status = 'RELEASED' WHERE registration_id = $1 AND reservation_status = 'ACTIVE'",
            [p.registration_id],
            client
          );
        } else if (nextStatus === 'REFUNDED') {
          await execute(
            "UPDATE registrations SET status = 'CANCELLED', payment_status = 'REFUNDED' WHERE id = $1",
            [p.registration_id],
            client
          );
          await execute(
            "UPDATE seat_reservations SET reservation_status = 'RELEASED' WHERE registration_id = $1",
            [p.registration_id],
            client
          );
        }

        await execute(
          `
          UPDATE payments
          SET verification_status = $1,
              verified_by = $2,
              verified_at = NOW()::text,
              rejection_reason = $3,
              admin_notes = $4
          WHERE id = $5
        `,
          [
            nextStatus,
            req.user!.id,
            nextStatus === 'REJECTED' ? rejectionReason : null,
            adminNotes || null,
            paymentId,
          ],
          client
        );

        return { status: 200 as const, p };
      });

      if (outcome.status !== 200) {
        res.status(outcome.status).json({ error: outcome.error });
        return;
      }

      const p = outcome.p;
      await syncEventDeadlinesAndCapacities();

      if (nextStatus === 'VERIFIED') {
        await createNotification(
          p.user_id,
          `Payment Approved & Ticket Confirmed: ${p.event_title}`,
          `Payment ${p.payment_submission_id || ''} (UTR ${p.transaction_reference}, Rs. ${p.amount}) was verified. Ticket ${p.registration_code} QR pass is now active.`,
          'APPROVAL',
          p.event_id
        );
      } else if (nextStatus === 'REJECTED') {
        await createNotification(
          p.user_id,
          `Payment Rejected: ${p.event_title}`,
          `Reason: ${rejectionReason}. Your temporary seat hold was released; please resubmit valid UTR details from the event page if seats remain.`,
          'REJECTION',
          p.event_id
        );
      } else {
        await createNotification(
          p.user_id,
          `Payment Refunded: ${p.event_title}`,
          `Your payment (Rs. ${p.amount}) was marked as Refunded.`,
          'EVENT_UPDATE',
          p.event_id
        );
      }

      await writeAuditLog(
        req.user!,
        `PAYMENT_${nextStatus}`,
        'payment',
        paymentId,
        `${p.payment_submission_id || p.registration_code} (${p.student_name}) · UTR ${p.transaction_reference}`
      );
      res.json({ ok: true });
    })
  );

  // ── Automated Payment Gateway Architecture (Razorpay / Cashfree) ────────
  app.get('/api/payments/gateway-status', (_req, res) => {
    res.json(getGatewayStatus());
  });

  app.post(
    '/api/payments/gateway/create-order',
    requireAuth,
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      try {
        const gateway = getGatewayStatus();
        if (gateway.mode === 'MANUAL_UPI') {
          res.status(400).json({
            error:
              'Automatic payment gateway is not enabled on this deployment. Use PhonePe UPI QR manual verification.',
          });
          return;
        }
        if (!(await ensureOptionalTableAvailable('payment_orders'))) {
          res.status(503).json({
            error:
              'Online gateway orders require public.payment_orders in Neon. PhonePe UPI manual verification remains active.',
          });
          return;
        }

        const registrationId = Number(req.body?.registration_id);
        if (!Number.isInteger(registrationId) || registrationId <= 0) {
          res.status(404).json({ error: 'Registration not found.' });
          return;
        }
        const reg = await queryOne<{
          id: number;
          user_id: number;
          event_id: number;
          registration_code: string;
          student_name: string;
          email: string;
          phone: string;
          status: string;
          payment_status: string;
          event_title: string;
          event_type: string;
          registration_fee: number;
        }>(
          `
          SELECT r.*, e.title as event_title, e.event_type, e.registration_fee
          FROM registrations r
          JOIN events e ON e.id = r.event_id
          WHERE r.id = $1
        `,
          [registrationId]
        );

        if (!reg || reg.user_id !== req.user!.id) {
          res.status(404).json({ error: 'Registration not found.' });
          return;
        }
        if (reg.event_type !== 'PAID' || reg.payment_status === 'VERIFIED') {
          res.status(400).json({ error: 'Registration does not require gateway payment.' });
          return;
        }

        const orderCode = `CP-ORD-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
        const providerResult = await createProviderOrder(gateway.mode, {
          orderCode,
          amountInr: reg.registration_fee,
          eventTitle: reg.event_title,
          registrationCode: reg.registration_code,
          customerId: `USR_${req.user!.id}`,
          customerName: reg.student_name,
          customerEmail: reg.email,
          customerPhone: reg.phone,
        });

        await execute(
          `
          INSERT INTO payment_orders (order_code, provider, provider_order_id, registration_id, event_id, user_id, amount, currency, status)
          VALUES ($1, $2, $3, $4, $5, $6, $7, 'INR', 'CREATED')
        `,
          [
            orderCode,
            gateway.mode,
            providerResult.providerOrderId,
            reg.id,
            reg.event_id,
            req.user!.id,
            reg.registration_fee,
          ]
        );

        res.status(201).json({
          provider: gateway.mode,
          orderCode,
          providerOrderId: providerResult.providerOrderId,
          paymentSessionId: providerResult.paymentSessionId || null,
          amount: reg.registration_fee,
          currency: 'INR',
          razorpayKeyId: gateway.razorpayKeyId,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to create gateway payment order.';
        res.status(502).json({ error: msg });
      }
    })
  );

  app.post(
    '/api/payments/gateway/verify',
    requireAuth,
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      try {
        const gateway = getGatewayStatus();
        if (gateway.mode === 'MANUAL_UPI') {
          res.status(400).json({ error: 'Automatic payment gateway is not enabled.' });
          return;
        }
        if (!(await ensureOptionalTableAvailable('payment_orders'))) {
          res.status(503).json({
            error:
              'Online gateway orders require public.payment_orders in Neon. PhonePe UPI manual verification remains active.',
          });
          return;
        }

        const providerOrderId = String(req.body?.provider_order_id || '').trim();
        const providerPaymentId = String(req.body?.provider_payment_id || '').trim();
        const providerSignature = String(req.body?.provider_signature || '').trim();

        const order = await queryOne<{
          id: number;
          provider: 'RAZORPAY' | 'CASHFREE';
          provider_order_id: string;
          registration_id: number;
          event_id: number;
          user_id: number;
          amount: number;
          status: string;
        }>('SELECT * FROM payment_orders WHERE provider_order_id = $1 AND user_id = $2', [
          providerOrderId,
          req.user!.id,
        ]);

        if (!order) {
          res.status(404).json({ error: 'Payment order not found.' });
          return;
        }
        if (order.status === 'PAID') {
          res.json({ ok: true, alreadyVerified: true });
          return;
        }

        if (order.provider === 'RAZORPAY') {
          const sigOk = verifyRazorpayPaymentSignature(
            providerOrderId,
            providerPaymentId,
            providerSignature
          );
          if (!sigOk) {
            res.status(403).json({ error: 'Payment signature verification failed.' });
            return;
          }
        }

        const serverCheck = await verifyProviderPaymentServerSide(
          order.provider,
          order.provider_order_id,
          providerPaymentId
        );
        if (!serverCheck.paid || Math.abs(serverCheck.amountInr - order.amount) > 0.01) {
          res.status(402).json({ error: 'Gateway has not confirmed full payment capture.' });
          return;
        }

        await withTransaction(async (client) => {
          const subId = `CP-PAY-2026-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
          await execute(
            "UPDATE payment_orders SET status = 'PAID', provider_payment_id = $1, verified_at = NOW()::text WHERE id = $2 AND status != 'PAID'",
            [serverCheck.paymentId, order.id],
            client
          );
          await execute(
            "UPDATE registrations SET status = 'CONFIRMED', payment_status = 'VERIFIED' WHERE id = $1",
            [order.registration_id],
            client
          );
          await execute(
            "UPDATE seat_reservations SET reservation_status = 'CONFIRMED' WHERE registration_id = $1 AND reservation_status = 'ACTIVE'",
            [order.registration_id],
            client
          );
          const hasPayGwCols = await ensurePaymentGatewayColumnsAvailable(client);
          if (hasPayGwCols) {
            await execute(
              `
              INSERT INTO payments (
                payment_submission_id, registration_id, event_id, user_id, payment_method, payment_gateway, gateway_order_id,
                amount, transaction_reference, verification_status, verified_at, admin_notes, is_demo
              ) VALUES ($1, $2, $3, $4, 'UPI', $5, $6, $7, $8, 'VERIFIED', NOW()::text, 'Verified via server-side gateway check', 0)
              ON CONFLICT DO NOTHING
            `,
              [
                subId,
                order.registration_id,
                order.event_id,
                order.user_id,
                order.provider,
                order.id,
                order.amount,
                serverCheck.paymentId || order.provider_order_id,
              ],
              client
            );
          } else {
            await execute(
              `
              INSERT INTO payments (
                payment_submission_id, registration_id, event_id, user_id, payment_method,
                amount, transaction_reference, verification_status, verified_at, admin_notes, is_demo
              ) VALUES ($1, $2, $3, $4, 'UPI', $5, $6, 'VERIFIED', NOW()::text, 'Verified via server-side gateway check', 0)
              ON CONFLICT DO NOTHING
            `,
              [
                subId,
                order.registration_id,
                order.event_id,
                order.user_id,
                order.amount,
                serverCheck.paymentId || order.provider_order_id,
              ],
              client
            );
          }
        });

        res.json({ ok: true, verified: true });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Server-side gateway verification failed.';
        res.status(500).json({ error: msg });
      }
    })
  );

  app.post(
    '/api/payments/webhooks/razorpay',
    asyncRoute(async (req, res) => {
      const rawBody = (req as Request & { rawBody?: Buffer }).rawBody || JSON.stringify(req.body || {});
      const signature = String(req.headers['x-razorpay-signature'] || '');
      if (!verifyRazorpayWebhookSignature(rawBody, signature)) {
        res.status(401).json({ error: 'Invalid Razorpay webhook signature.' });
        return;
      }
      if (!(await ensureOptionalTableAvailable('payment_orders'))) {
        res.status(503).json({
          error: 'Online gateway orders require public.payment_orders in Neon.',
        });
        return;
      }

      const eventName = req.body?.event;
      const entity = req.body?.payload?.payment?.entity;
      if (eventName === 'payment.captured' && entity?.order_id && entity?.id) {
        await withTransaction(async (client) => {
          const order = await queryOne<{
            id: number;
            registration_id: number;
            event_id: number;
            user_id: number;
            amount: number;
            status: string;
          }>(
            "SELECT * FROM payment_orders WHERE provider = 'RAZORPAY' AND provider_order_id = $1 FOR UPDATE",
            [String(entity.order_id)],
            client
          );
          if (order && order.status !== 'PAID' && Math.abs(Number(entity.amount || 0) / 100 - order.amount) <= 0.01) {
            const subId = `CP-PAY-2026-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
            await execute(
              "UPDATE payment_orders SET status = 'PAID', provider_payment_id = $1, webhook_verified = 1, verified_at = NOW()::text WHERE id = $2",
              [String(entity.id), order.id],
              client
            );
            await execute(
              "UPDATE registrations SET status = 'CONFIRMED', payment_status = 'VERIFIED' WHERE id = $1",
              [order.registration_id],
              client
            );
            await execute(
              "UPDATE seat_reservations SET reservation_status = 'CONFIRMED' WHERE registration_id = $1 AND reservation_status = 'ACTIVE'",
              [order.registration_id],
              client
            );
            const hasPayGwCols = await ensurePaymentGatewayColumnsAvailable(client);
            if (hasPayGwCols) {
              await execute(
                `
                INSERT INTO payments (
                  payment_submission_id, registration_id, event_id, user_id, payment_method, payment_gateway, gateway_order_id,
                  amount, transaction_reference, verification_status, verified_at, admin_notes, is_demo
                ) VALUES ($1, $2, $3, $4, 'UPI', 'RAZORPAY', $5, $6, $7, 'VERIFIED', NOW()::text, 'Confirmed via authenticated Razorpay webhook', 0)
                ON CONFLICT DO NOTHING
              `,
                [
                  subId,
                  order.registration_id,
                  order.event_id,
                  order.user_id,
                  order.id,
                  order.amount,
                  String(entity.id),
                ],
                client
              );
            } else {
              await execute(
                `
                INSERT INTO payments (
                  payment_submission_id, registration_id, event_id, user_id, payment_method,
                  amount, transaction_reference, verification_status, verified_at, admin_notes, is_demo
                ) VALUES ($1, $2, $3, $4, 'UPI', $5, $6, 'VERIFIED', NOW()::text, 'Confirmed via authenticated Razorpay webhook', 0)
                ON CONFLICT DO NOTHING
              `,
                [
                  subId,
                  order.registration_id,
                  order.event_id,
                  order.user_id,
                  order.amount,
                  String(entity.id),
                ],
                client
              );
            }
          }
        });
      }
      res.json({ received: true });
    })
  );

  app.post(
    '/api/payments/webhooks/cashfree',
    asyncRoute(async (req, res) => {
      const rawBody = (req as Request & { rawBody?: Buffer }).rawBody || JSON.stringify(req.body || {});
      const timestamp = String(req.headers['x-webhook-timestamp'] || '');
      const signature = String(req.headers['x-webhook-signature'] || '');
      if (!verifyCashfreeWebhookSignature(rawBody, timestamp, signature)) {
        res.status(401).json({ error: 'Invalid Cashfree webhook signature.' });
        return;
      }
      if (!(await ensureOptionalTableAvailable('payment_orders'))) {
        res.status(503).json({
          error: 'Online gateway orders require public.payment_orders in Neon.',
        });
        return;
      }

      const data = req.body?.data;
      const orderId = data?.order?.order_id;
      const paymentStatus = data?.payment?.payment_status;
      const cfPaymentId = data?.payment?.cf_payment_id;
      const paidAmount = Number(data?.payment?.payment_amount || 0);

      if (paymentStatus === 'SUCCESS' && orderId) {
        await withTransaction(async (client) => {
          const order = await queryOne<{
            id: number;
            registration_id: number;
            event_id: number;
            user_id: number;
            amount: number;
            status: string;
          }>(
            "SELECT * FROM payment_orders WHERE provider = 'CASHFREE' AND provider_order_id = $1 FOR UPDATE",
            [String(orderId)],
            client
          );
          if (order && order.status !== 'PAID' && Math.abs(paidAmount - order.amount) <= 0.01) {
            const subId = `CP-PAY-2026-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
            await execute(
              "UPDATE payment_orders SET status = 'PAID', provider_payment_id = $1, webhook_verified = 1, verified_at = NOW()::text WHERE id = $2",
              [String(cfPaymentId || orderId), order.id],
              client
            );
            await execute(
              "UPDATE registrations SET status = 'CONFIRMED', payment_status = 'VERIFIED' WHERE id = $1",
              [order.registration_id],
              client
            );
            await execute(
              "UPDATE seat_reservations SET reservation_status = 'CONFIRMED' WHERE registration_id = $1 AND reservation_status = 'ACTIVE'",
              [order.registration_id],
              client
            );
            const hasPayGwCols = await ensurePaymentGatewayColumnsAvailable(client);
            if (hasPayGwCols) {
              await execute(
                `
                INSERT INTO payments (
                  payment_submission_id, registration_id, event_id, user_id, payment_method, payment_gateway, gateway_order_id,
                  amount, transaction_reference, verification_status, verified_at, admin_notes, is_demo
                ) VALUES ($1, $2, $3, $4, 'UPI', 'CASHFREE', $5, $6, $7, 'VERIFIED', NOW()::text, 'Confirmed via authenticated Cashfree webhook', 0)
                ON CONFLICT DO NOTHING
              `,
                [
                  subId,
                  order.registration_id,
                  order.event_id,
                  order.user_id,
                  order.id,
                  order.amount,
                  String(cfPaymentId || orderId),
                ],
                client
              );
            } else {
              await execute(
                `
                INSERT INTO payments (
                  payment_submission_id, registration_id, event_id, user_id, payment_method,
                  amount, transaction_reference, verification_status, verified_at, admin_notes, is_demo
                ) VALUES ($1, $2, $3, $4, 'UPI', $5, $6, 'VERIFIED', NOW()::text, 'Confirmed via authenticated Cashfree webhook', 0)
                ON CONFLICT DO NOTHING
              `,
                [
                  subId,
                  order.registration_id,
                  order.event_id,
                  order.user_id,
                  order.amount,
                  String(cfPaymentId || orderId),
                ],
                client
              );
            }
          }
        });
      }
      res.json({ received: true });
    })
  );

  // ── Organizer & Admin Registration + QR Attendance ────────────────────
  app.get(
    '/api/events/:id/registrations',
    requireAuth,
    requireRole('ADMIN', 'ORGANIZER'),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const eventId = parseIdParam(req.params.id);
      if (!eventId) {
        res.status(404).json({ error: 'Event not found.' });
        return;
      }
      const ev = await queryOne<{ id: number; organizer_id: number | null }>(
        'SELECT id, organizer_id FROM events WHERE id = $1',
        [eventId]
      );
      if (!ev) {
        res.status(404).json({ error: 'Event not found.' });
        return;
      }
      if (req.user!.role !== 'ADMIN' && ev.organizer_id !== req.user!.id) {
        res.status(403).json({ error: 'You can only view registrations for your own events.' });
        return;
      }

      const regs = await query<{ id: number }>(
        'SELECT * FROM registrations WHERE event_id = $1 ORDER BY created_at DESC',
        [eventId]
      );
      const memberMap = await fetchTeamMembersMap(regs.map((r) => r.id));
      const enriched = regs.map((r) => ({ ...r, team_members: memberMap.get(r.id) || [] }));
      res.json({ registrations: enriched });
    })
  );

  app.patch(
    '/api/registrations/:id/status',
    requireAuth,
    requireRole('ADMIN', 'ORGANIZER'),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const regId = parseIdParam(req.params.id);
      if (!regId) {
        res.status(404).json({ error: 'Registration not found.' });
        return;
      }
      const status = req.body?.status;
      if (!['PENDING', 'APPROVED', 'CONFIRMED', 'REJECTED', 'CANCELLED'].includes(status)) {
        res.status(400).json({ error: 'Invalid registration status.' });
        return;
      }

      const reg = await queryOne<{
        id: number;
        user_id: number;
        event_id: number;
        registration_code: string;
        event_title: string;
        organizer_id: number | null;
        event_type: string;
        payment_status: string;
      }>(
        `
        SELECT r.*, e.title as event_title, e.organizer_id, e.event_type
        FROM registrations r
        JOIN events e ON e.id = r.event_id
        WHERE r.id = $1
      `,
        [regId]
      );

      if (!reg) {
        res.status(404).json({ error: 'Registration not found.' });
        return;
      }
      if (req.user!.role !== 'ADMIN' && reg.organizer_id !== req.user!.id) {
        res.status(403).json({ error: 'Forbidden.' });
        return;
      }
      if (
        reg.event_type === 'PAID' &&
        (status === 'CONFIRMED' || status === 'APPROVED') &&
        reg.payment_status !== 'VERIFIED' &&
        req.user!.role !== 'ADMIN'
      ) {
        res.status(403).json({
          error: 'Paid registrations can only be confirmed after Admin payment verification.',
        });
        return;
      }

      await withTransaction(async (client) => {
        await execute('UPDATE registrations SET status = $1 WHERE id = $2', [status, regId], client);
        if (status === 'REJECTED' || status === 'CANCELLED') {
          await execute(
            "UPDATE seat_reservations SET reservation_status = 'RELEASED' WHERE registration_id = $1",
            [regId],
            client
          );
        }
      });

      await createNotification(
        reg.user_id,
        `Registration ${status}: ${reg.event_title}`,
        `Your registration (${reg.registration_code}) is now marked as ${status}.`,
        status === 'REJECTED' ? 'REJECTION' : 'APPROVAL',
        reg.event_id
      );
      await writeAuditLog(
        req.user!,
        `REGISTRATION_${status}`,
        'registration',
        regId,
        reg.registration_code
      );
      res.json({ ok: true, status });
    })
  );

  app.post(
    '/api/attendance/verify-qr',
    requireAuth,
    requireRole('ADMIN', 'ORGANIZER'),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const rawPayload = req.body?.payload ?? req.body?.registration_code;
      const expectedEventId = req.body?.event_id ? Number(req.body.event_id) : null;

      let regCode = '';
      let qrSecret = '';

      if (typeof rawPayload === 'string') {
        const trimmed = rawPayload.trim();
        if (trimmed.startsWith('{')) {
          try {
            const parsed = JSON.parse(trimmed);
            regCode = String(parsed.code || '').trim();
            qrSecret = String(parsed.sig || '').trim();
          } catch {
            res.status(400).json({ error: 'Invalid QR ticket format.' });
            return;
          }
        } else {
          regCode = trimmed.toUpperCase();
        }
      } else if (rawPayload && typeof rawPayload === 'object') {
        regCode = String(rawPayload.code || '').trim();
        qrSecret = String(rawPayload.sig || '').trim();
      }

      if (!regCode) {
        res.status(400).json({ error: 'Registration code or QR payload is required.' });
        return;
      }

      const reg = await queryOne<{
        id: number;
        registration_code: string;
        qr_secret: string;
        event_id: number;
        user_id: number;
        student_name: string;
        usn: string;
        department: string;
        participation_mode: string;
        team_name: string | null;
        status: string;
        payment_status: string;
        attendance_marked: number;
        attendance_marked_at: string | null;
        event_title: string;
        event_type: string;
        organizer_id: number | null;
      }>(
        `
        SELECT r.*, e.title as event_title, e.organizer_id, e.event_date, e.venue, e.event_type
        FROM registrations r
        JOIN events e ON e.id = r.event_id
        WHERE r.registration_code = $1
      `,
        [regCode]
      );

      if (!reg) {
        res.status(404).json({ error: `Ticket ${regCode} not found in database.` });
        return;
      }
      if (expectedEventId && reg.event_id !== expectedEventId) {
        res.status(400).json({
          error: `Ticket belongs to "${reg.event_title}", not the selected event.`,
        });
        return;
      }
      if (req.user!.role !== 'ADMIN' && reg.organizer_id !== req.user!.id) {
        res.status(403).json({ error: 'You are not the organizer for this event.' });
        return;
      }
      if (qrSecret && qrSecret !== reg.qr_secret) {
        res.status(400).json({ error: 'QR ticket verification signature mismatch.' });
        return;
      }
      if (!['APPROVED', 'CONFIRMED'].includes(reg.status)) {
        res.status(400).json({
          error: `Registration status is ${reg.status} (Payment: ${reg.payment_status}); cannot check in.`,
        });
        return;
      }
      if (reg.event_type === 'PAID' && reg.payment_status !== 'VERIFIED') {
        res.status(400).json({ error: 'Paid event ticket has not been payment-verified yet.' });
        return;
      }
      if (reg.attendance_marked === 1) {
        res.status(409).json({
          error: `Duplicate check-in blocked: ${reg.student_name} (${reg.usn}) already checked in at ${reg.attendance_marked_at}.`,
          alreadyCheckedIn: true,
          registration: reg,
        });
        return;
      }

      const now = new Date().toISOString();
      const updated = await queryOne<Record<string, unknown>>(
        `
        UPDATE registrations
        SET attendance_marked = 1, attendance_marked_at = $1, attendance_marked_by = $2
        WHERE id = $3 AND attendance_marked = 0
        RETURNING *
      `,
        [now, req.user!.id, reg.id]
      );

      if (!updated) {
        res.status(409).json({
          error: `Duplicate check-in blocked: ${reg.student_name} (${reg.usn}) already checked in.`,
          alreadyCheckedIn: true,
          registration: reg,
        });
        return;
      }

      await writeAuditLog(
        req.user!,
        'ATTENDANCE_MARKED',
        'registration',
        reg.id,
        `${reg.registration_code} (${reg.student_name})`
      );

      res.json({
        ok: true,
        message: `Verified & checked in ${reg.student_name} (${reg.usn}).`,
        registration: { ...updated, event_title: reg.event_title },
      });
    })
  );

  app.get(
    '/api/events/:id/attendance',
    requireAuth,
    requireRole('ADMIN', 'ORGANIZER'),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const eventId = parseIdParam(req.params.id);
      if (!eventId) {
        res.status(404).json({ error: 'Event not found.' });
        return;
      }
      const ev = await queryOne<{ id: number; title: string; organizer_id: number | null }>(
        'SELECT id, title, organizer_id FROM events WHERE id = $1',
        [eventId]
      );
      if (!ev) {
        res.status(404).json({ error: 'Event not found.' });
        return;
      }
      if (req.user!.role !== 'ADMIN' && ev.organizer_id !== req.user!.id) {
        res.status(403).json({ error: 'Forbidden.' });
        return;
      }
      const rows = await query<{ attendance_marked: number }>(
        "SELECT * FROM registrations WHERE event_id = $1 AND status IN ('APPROVED', 'CONFIRMED') ORDER BY attendance_marked DESC, student_name ASC",
        [eventId]
      );
      const total = rows.length;
      const present = rows.filter((r) => r.attendance_marked === 1).length;
      res.json({ event: ev, rows, stats: { total, present, absent: total - present } });
    })
  );

  // ── Leaderboard & Winners ─────────────────────────────────────────────
  app.get(
    '/api/leaderboard',
    optionalAuth,
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const category = String(req.query.category || '').trim();
      const eventId = req.query.eventId ? Number(req.query.eventId) : null;
      const department = String(req.query.department || '').trim();
      const mode = String(req.query.mode || 'overall').trim();
      const search = String(req.query.search || '').trim().toLowerCase();

      const isPrivileged = req.user?.role === 'ADMIN' || req.user?.role === 'ORGANIZER';

      const where: string[] = ["r.status = 'PUBLISHED'"];
      const params: unknown[] = [];
      const addParam = (val: unknown): string => {
        params.push(val);
        return `$${params.length}`;
      };

      if (category && category !== 'ALL') {
        const p = addParam(category);
        where.push(`(c.slug = ${p} OR c.name = ${p})`);
      }
      if (eventId && Number.isInteger(eventId) && eventId > 0) {
        const p = addParam(eventId);
        where.push(`r.event_id = ${p}`);
      }
      if (department && department !== 'ALL') {
        const p = addParam(department);
        where.push(`r.department = ${p}`);
      }
      if (mode === 'team') {
        where.push("r.team_name IS NOT NULL AND r.team_name != ''");
      }

      const rawRows = await query<{
        id: number;
        event_id: number;
        user_id: number | null;
        student_name: string;
        usn: string;
        department: string;
        team_name: string | null;
        score: number;
        position: number;
        achievement: string;
        rank_delta: number;
        is_demo: number;
        event_title: string;
        event_date: string;
        category_name: string;
      }>(
        `
        SELECT r.*, e.title as event_title, e.event_date, c.name as category_name, c.slug as category_slug
        FROM results r
        JOIN events e ON e.id = r.event_id
        JOIN categories c ON c.id = e.category_id
        WHERE ${where.join(' AND ')}
        ORDER BY r.score DESC, CASE WHEN r.position > 0 THEN r.position ELSE 999 END ASC
      `,
        params
      );

      if (mode === 'department') {
        const deptMap = new Map<
          string,
          { department: string; total_points: number; awards: number; participants: Set<string> }
        >();
        for (const row of rawRows) {
          const entry = deptMap.get(row.department) || {
            department: row.department,
            total_points: 0,
            awards: 0,
            participants: new Set<string>(),
          };
          entry.total_points += row.score;
          if (row.position >= 1 && row.position <= 3) entry.awards += 1;
          entry.participants.add(row.usn);
          deptMap.set(row.department, entry);
        }
        const departments = Array.from(deptMap.values())
          .map((d) => ({
            department: d.department,
            total_points: Math.round(d.total_points),
            awards: d.awards,
            participant_count: d.participants.size,
          }))
          .sort((a, b) => b.total_points - a.total_points)
          .map((d, idx) => ({ rank: idx + 1, ...d }));

        res.json({ mode: 'department', entries: departments });
        return;
      }

      if (mode === 'overall' && !eventId) {
        const studentMap = new Map<
          string,
          {
            key: string;
            student_name: string;
            usn: string;
            department: string;
            total_points: number;
            events_competed: number;
            podiums: number;
            best_achievement: string;
            rank_delta: number;
            is_demo: number;
            history: Array<{ event_title: string; score: number; position: number; achievement: string }>;
          }
        >();
        for (const row of rawRows) {
          const k = row.usn || row.student_name;
          const curr = studentMap.get(k) || {
            key: k,
            student_name: row.student_name,
            usn: isPrivileged ? row.usn : maskUsn(row.usn),
            department: row.department,
            total_points: 0,
            events_competed: 0,
            podiums: 0,
            best_achievement: row.achievement,
            rank_delta: row.rank_delta,
            is_demo: row.is_demo,
            history: [],
          };
          curr.total_points += row.score;
          curr.events_competed += 1;
          if (row.position >= 1 && row.position <= 3) curr.podiums += 1;
          curr.history.push({
            event_title: row.event_title,
            score: row.score,
            position: row.position,
            achievement: row.achievement,
          });
          studentMap.set(k, curr);
        }

        let entries = Array.from(studentMap.values())
          .sort((a, b) => b.total_points - a.total_points || b.podiums - a.podiums)
          .map((item, i) => ({
            rank: i + 1,
            ...item,
            score: item.total_points,
            event_title: `${item.events_competed} Event${item.events_competed > 1 ? 's' : ''}`,
            achievement: item.best_achievement,
          }));

        if (search) {
          entries = entries.filter(
            (e) =>
              e.student_name.toLowerCase().includes(search) ||
              e.department.toLowerCase().includes(search) ||
              e.usn.toLowerCase().includes(search)
          );
        }
        res.json({ mode: 'overall', entries });
        return;
      }

      let entries = rawRows.map((row, idx) => ({
        rank: row.position > 0 ? row.position : idx + 1,
        id: row.id,
        student_name: row.student_name,
        usn: isPrivileged ? row.usn : maskUsn(row.usn),
        department: row.department,
        team_name: row.team_name,
        event_id: row.event_id,
        event_title: row.event_title,
        category_name: row.category_name,
        score: row.score,
        position: row.position,
        achievement: row.achievement,
        rank_delta: row.rank_delta,
        is_demo: row.is_demo,
      }));

      if (search) {
        entries = entries.filter(
          (e) =>
            e.student_name.toLowerCase().includes(search) ||
            e.department.toLowerCase().includes(search) ||
            (e.team_name || '').toLowerCase().includes(search) ||
            e.event_title.toLowerCase().includes(search)
        );
      }

      res.json({ mode, entries });
    })
  );

  app.get(
    '/api/winners',
    optionalAuth,
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const search = String(req.query.search || '').trim().toLowerCase();
      const category = String(req.query.category || '').trim();
      const eventId = req.query.eventId ? Number(req.query.eventId) : null;
      const isPrivileged = req.user?.role === 'ADMIN' || req.user?.role === 'ORGANIZER';

      const where = ["r.status = 'PUBLISHED'", 'r.position IN (1, 2, 3)'];
      const params: unknown[] = [];

      if (category && category !== 'ALL') {
        params.push(category);
        where.push(`(c.slug = $${params.length} OR c.name = $${params.length})`);
      }
      if (eventId && Number.isInteger(eventId) && eventId > 0) {
        params.push(eventId);
        where.push(`r.event_id = $${params.length}`);
      }

      const winners = await query<{
        id: number;
        student_name: string;
        usn: string;
        department: string;
        team_name: string | null;
        event_title: string;
        category_name: string;
        event_date: string;
        position: number;
        score: number;
        achievement: string;
        is_demo: number;
        registration_id: number | null;
      }>(
        `
        SELECT r.*, e.title as event_title, e.event_date, e.image_url as event_image,
               c.name as category_name, c.slug as category_slug,
               u.avatar_url as student_avatar,
               (SELECT cert.certificate_code FROM certificates cert WHERE cert.event_id = r.event_id AND (cert.registration_id = r.registration_id OR cert.usn = r.usn) LIMIT 1) as certificate_code
        FROM results r
        JOIN events e ON e.id = r.event_id
        JOIN categories c ON c.id = e.category_id
        LEFT JOIN users u ON u.id = r.user_id
        WHERE ${where.join(' AND ')}
        ORDER BY e.event_date DESC, r.position ASC
      `,
        params
      );

      const regIds = winners
        .map((w) => w.registration_id)
        .filter((id): id is number => id !== null && id > 0);
      const memberMap = await fetchTeamMembersMap(regIds);

      let formatted = winners.map((w) => ({
        ...w,
        usn: isPrivileged ? w.usn : maskUsn(w.usn),
        team_members: w.registration_id ? memberMap.get(w.registration_id) || [] : [],
      }));

      if (search) {
        formatted = formatted.filter(
          (w) =>
            w.student_name.toLowerCase().includes(search) ||
            w.event_title.toLowerCase().includes(search) ||
            w.department.toLowerCase().includes(search) ||
            (w.team_name || '').toLowerCase().includes(search)
        );
      }

      res.json({ winners: formatted });
    })
  );

  // ── Results Submission (Organizer/Admin) & Publishing (Admin-Only) ────
  app.get(
    '/api/events/:id/results',
    requireAuth,
    requireRole('ADMIN', 'ORGANIZER'),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const eventId = parseIdParam(req.params.id);
      if (!eventId) {
        res.status(404).json({ error: 'Event not found.' });
        return;
      }
      const results = await query(
        'SELECT * FROM results WHERE event_id = $1 ORDER BY CASE WHEN position > 0 THEN position ELSE 999 END ASC, score DESC',
        [eventId]
      );
      res.json({ results });
    })
  );

  app.post(
    '/api/events/:id/results',
    requireAuth,
    requireRole('ADMIN', 'ORGANIZER'),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const eventId = parseIdParam(req.params.id);
      if (!eventId) {
        res.status(404).json({ error: 'Event not found.' });
        return;
      }
      const ev = await queryOne<{ id: number; title: string; organizer_id: number | null }>(
        'SELECT id, title, organizer_id FROM events WHERE id = $1',
        [eventId]
      );
      if (!ev) {
        res.status(404).json({ error: 'Event not found.' });
        return;
      }
      if (req.user!.role !== 'ADMIN' && ev.organizer_id !== req.user!.id) {
        res.status(403).json({ error: 'You can only submit results for your own events.' });
        return;
      }

      const b = req.body || {};
      const registrationId = b.registration_id ? Number(b.registration_id) : null;
      let studentName = String(b.student_name || '').trim();
      let usn = String(b.usn || '').trim().toUpperCase();
      let department = String(b.department || '').trim();
      let teamName = b.team_name ? String(b.team_name).trim() : null;
      let userId: number | null = null;

      if (registrationId) {
        const reg = await queryOne<{
          id: number;
          user_id: number;
          student_name: string;
          usn: string;
          department: string;
          team_name: string | null;
        }>('SELECT * FROM registrations WHERE id = $1 AND event_id = $2', [
          registrationId,
          eventId,
        ]);
        if (reg) {
          userId = reg.user_id;
          studentName = studentName || reg.student_name;
          usn = usn || reg.usn;
          department = department || reg.department;
          teamName = teamName || reg.team_name;
        }
      }

      const score = Number(b.score || 0);
      const position = Math.max(0, Number(b.position || 0));
      const achievement = String(
        b.achievement ||
          (position === 1
            ? '1st Place — Gold Medalist'
            : position === 2
              ? '2nd Place — Silver Medalist'
              : position === 3
                ? '3rd Place — Bronze Medalist'
                : 'Ranked Finalist')
      ).trim();

      if (!studentName || !usn || !department) {
        res.status(400).json({ error: 'Student name, USN, and department are required.' });
        return;
      }

      const status = req.user!.role === 'ADMIN' && b.publish_now ? 'PUBLISHED' : 'SUBMITTED';
      const publishedBy = status === 'PUBLISHED' ? req.user!.id : null;
      const publishedAt = status === 'PUBLISHED' ? new Date().toISOString() : null;

      const created = await queryOne<Record<string, unknown> & { id: number }>(
        `
        INSERT INTO results (
          event_id, registration_id, user_id, student_name, usn, department, team_name,
          score, position, achievement, status, rank_delta, is_demo, submitted_by, published_by, published_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 0, $13, $14, $15)
        RETURNING *
      `,
        [
          eventId,
          registrationId,
          userId,
          studentName,
          usn,
          department,
          teamName,
          score,
          position,
          achievement,
          status,
          Number(b.rank_delta || 0),
          req.user!.id,
          publishedBy,
          publishedAt,
        ]
      );

      const resultId = created!.id;
      if (status === 'PUBLISHED' && userId) {
        await createNotification(
          userId,
          `Result Published: ${ev.title}`,
          `${achievement} (${score} pts) has been published to the official leaderboard.`,
          'WINNER',
          eventId
        );
      }
      await writeAuditLog(
        req.user!,
        status === 'PUBLISHED' ? 'RESULT_PUBLISHED' : 'RESULT_SUBMITTED',
        'result',
        resultId,
        `${ev.title} — ${studentName} (${achievement})`
      );

      res.status(201).json({ result: created });
    })
  );

  app.patch(
    '/api/results/:id/publish',
    requireAuth,
    requireRole('ADMIN'),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const resultId = parseIdParam(req.params.id);
      if (!resultId) {
        res.status(404).json({ error: 'Result record not found.' });
        return;
      }
      const r = await queryOne<{
        id: number;
        event_id: number;
        user_id: number | null;
        student_name: string;
        achievement: string;
        score: number;
        event_title: string;
      }>(
        `
        SELECT res.*, e.title as event_title
        FROM results res
        JOIN events e ON e.id = res.event_id
        WHERE res.id = $1
      `,
        [resultId]
      );

      if (!r) {
        res.status(404).json({ error: 'Result record not found.' });
        return;
      }

      await execute(
        "UPDATE results SET status = 'PUBLISHED', published_by = $1, published_at = NOW()::text WHERE id = $2",
        [req.user!.id, resultId]
      );

      if (r.user_id) {
        await createNotification(
          r.user_id,
          `Winner Announced: ${r.event_title}`,
          `Congratulations! Your result (${r.achievement}) is now live on CampusPulse.`,
          'WINNER',
          r.event_id
        );
      }

      await writeAuditLog(
        req.user!,
        'RESULT_PUBLISHED',
        'result',
        resultId,
        `${r.event_title} — ${r.student_name}`
      );
      res.json({ ok: true });
    })
  );

  app.delete(
    '/api/results/:id',
    requireAuth,
    requireRole('ADMIN'),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const resultId = parseIdParam(req.params.id);
      if (!resultId) {
        res.status(404).json({ error: 'Result record not found.' });
        return;
      }
      const existing = await queryOne<{ id: number; student_name: string }>(
        'SELECT id, student_name FROM results WHERE id = $1',
        [resultId]
      );
      if (!existing) {
        res.status(404).json({ error: 'Result record not found.' });
        return;
      }
      await execute('DELETE FROM results WHERE id = $1', [resultId]);
      await writeAuditLog(req.user!, 'RESULT_DELETED', 'result', resultId, existing.student_name);
      res.json({ ok: true });
    })
  );

  // ── Certificates ──────────────────────────────────────────────────────
  app.get(
    '/api/certificates/my',
    requireAuth,
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const certs = await query(
        'SELECT * FROM certificates WHERE user_id = $1 ORDER BY issued_at DESC',
        [req.user!.id]
      );
      res.json({ certificates: certs });
    })
  );

  app.get(
    '/api/certificates/verify/:code',
    asyncRoute(async (req, res) => {
      const code = String(req.params.code || '').trim();
      const cert = await queryOne(
        'SELECT certificate_code, student_name, department, event_title, event_date, certificate_type, achievement_text, issued_at, is_demo FROM certificates WHERE certificate_code = $1',
        [code]
      );
      if (!cert) {
        res.status(404).json({ error: 'Certificate ID not found.' });
        return;
      }
      res.json({ certificate: cert });
    })
  );

  app.post(
    '/api/events/:id/certificates/issue',
    requireAuth,
    requireRole('ADMIN', 'ORGANIZER'),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const eventId = parseIdParam(req.params.id);
      if (!eventId) {
        res.status(404).json({ error: 'Event not found.' });
        return;
      }
      const ev = await queryOne<{
        id: number;
        title: string;
        event_date: string;
        status: string;
        organizer_id: number | null;
      }>('SELECT id, title, event_date, status, organizer_id FROM events WHERE id = $1', [eventId]);
      if (!ev) {
        res.status(404).json({ error: 'Event not found.' });
        return;
      }
      if (req.user!.role !== 'ADMIN' && ev.organizer_id !== req.user!.id) {
        res.status(403).json({ error: 'Forbidden.' });
        return;
      }

      const issuedCount = await withTransaction(async (client) => {
        let count = 0;
        const pendingNotifications: Array<{ userId: number; title: string; message: string }> = [];

        const winners = await query<{
          registration_id: number | null;
          user_id: number | null;
          student_name: string;
          usn: string;
          department: string;
          position: number;
          achievement: string;
        }>(
          "SELECT * FROM results WHERE event_id = $1 AND status = 'PUBLISHED' AND position IN (1, 2, 3)",
          [eventId],
          client
        );

        for (const w of winners) {
          const certType =
            w.position === 1
              ? 'FIRST_PLACE'
              : w.position === 2
                ? 'SECOND_PLACE'
                : 'THIRD_PLACE';
          const exists = await queryOne(
            'SELECT id FROM certificates WHERE event_id = $1 AND usn = $2 AND certificate_type = $3',
            [eventId, w.usn, certType],
            client
          );
          if (!exists) {
            const code = `BIET-CP-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
            await execute(
              `
              INSERT INTO certificates (
                certificate_code, user_id, event_id, registration_id, student_name, usn, department,
                event_title, event_date, certificate_type, achievement_text, is_demo, issued_by
              ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 0, $12)
            `,
              [
                code,
                w.user_id,
                eventId,
                w.registration_id,
                w.student_name,
                w.usn,
                w.department,
                ev.title,
                ev.event_date,
                certType,
                w.achievement,
                req.user!.id,
              ],
              client
            );
            count++;
            if (w.user_id) {
              pendingNotifications.push({
                userId: w.user_id,
                title: `Certificate Ready: ${ev.title}`,
                message: `Your ${certType.replace('_', ' ')} certificate (${code}) is ready to download.`,
              });
            }
          }
        }

        const attended = await query<{
          id: number;
          user_id: number;
          student_name: string;
          usn: string;
          department: string;
        }>(
          "SELECT * FROM registrations WHERE event_id = $1 AND attendance_marked = 1 AND status IN ('APPROVED', 'CONFIRMED')",
          [eventId],
          client
        );

        for (const reg of attended) {
          const exists = await queryOne(
            "SELECT id FROM certificates WHERE event_id = $1 AND registration_id = $2 AND certificate_type = 'PARTICIPATION'",
            [eventId, reg.id],
            client
          );
          if (!exists) {
            const code = `BIET-CP-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
            await execute(
              `
              INSERT INTO certificates (
                certificate_code, user_id, event_id, registration_id, student_name, usn, department,
                event_title, event_date, certificate_type, achievement_text, is_demo, issued_by
              ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'PARTICIPATION', 'Active Participation & Attendance Verified', 0, $10)
            `,
              [
                code,
                reg.user_id,
                eventId,
                reg.id,
                reg.student_name,
                reg.usn,
                reg.department,
                ev.title,
                ev.event_date,
                req.user!.id,
              ],
              client
            );
            count++;
            pendingNotifications.push({
              userId: reg.user_id,
              title: `Participation Certificate Issued: ${ev.title}`,
              message: `Certificate ${code} is now available in your Student Dashboard.`,
            });
          }
        }

        for (const n of pendingNotifications) {
          await execute(
            'INSERT INTO notifications (user_id, title, message, type, related_event_id) VALUES ($1, $2, $3, $4, $5)',
            [n.userId, n.title, n.message, 'CERTIFICATE', eventId],
            client
          );
        }

        return count;
      });

      await writeAuditLog(
        req.user!,
        'CERTIFICATES_ISSUED',
        'event',
        eventId,
        `Issued ${issuedCount} certificate(s) for ${ev.title}`
      );
      res.json({ ok: true, issuedCount });
    })
  );

  // ── Notifications ─────────────────────────────────────────────────────
  app.get(
    '/api/notifications',
    requireAuth,
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const notifications = await query(
        'SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50',
        [req.user!.id]
      );
      const unreadRow = await queryOne<{ c: number }>(
        'SELECT COUNT(*)::int as c FROM notifications WHERE user_id = $1 AND is_read = 0',
        [req.user!.id]
      );
      res.json({ notifications, unreadCount: unreadRow?.c ?? 0 });
    })
  );

  app.patch(
    '/api/notifications/:id/read',
    requireAuth,
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const notifId = parseIdParam(req.params.id);
      if (notifId) {
        await execute('UPDATE notifications SET is_read = 1 WHERE id = $1 AND user_id = $2', [
          notifId,
          req.user!.id,
        ]);
      }
      res.json({ ok: true });
    })
  );

  app.post(
    '/api/notifications/read-all',
    requireAuth,
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      await execute('UPDATE notifications SET is_read = 1 WHERE user_id = $1', [req.user!.id]);
      res.json({ ok: true });
    })
  );

  // ── System 1: Event-Wise Reviews & Ratings ────────────────────────────
  app.get(
    '/api/event-reviews',
    optionalAuth,
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const eventIdParam = req.query.eventId ? Number(req.query.eventId) : null;
      const hasFeedbackModCols = await ensureFeedbackModerationColumnsAvailable();

      const eventSummaries = await query(
        hasFeedbackModCols
          ? `
        SELECT e.id, e.title, e.event_date, e.venue, e.status, e.event_type, e.registration_fee,
               e.image_url, c.name as category_name,
               ROUND(AVG(CASE WHEN COALESCE(f.moderation_status, 'APPROVED') = 'APPROVED' THEN f.rating END)::numeric, 1)::float as avg_rating,
               COUNT(CASE WHEN COALESCE(f.moderation_status, 'APPROVED') = 'APPROVED' THEN 1 END)::int as review_count
        FROM events e
        JOIN categories c ON c.id = e.category_id
        LEFT JOIN feedback f ON f.event_id = e.id
        WHERE e.approval_status = 'APPROVED'
        GROUP BY e.id, c.name
        ORDER BY CASE WHEN e.status = 'Completed' THEN 0 ELSE 1 END, review_count DESC, e.event_date DESC
      `
          : `
        SELECT e.id, e.title, e.event_date, e.venue, e.status, e.event_type, e.registration_fee,
               e.image_url, c.name as category_name,
               ROUND(AVG(f.rating)::numeric, 1)::float as avg_rating,
               COUNT(f.id)::int as review_count
        FROM events e
        JOIN categories c ON c.id = e.category_id
        LEFT JOIN feedback f ON f.event_id = e.id
        WHERE e.approval_status = 'APPROVED'
        GROUP BY e.id, c.name
        ORDER BY CASE WHEN e.status = 'Completed' THEN 0 ELSE 1 END, review_count DESC, e.event_date DESC
      `
      );

      let where = hasFeedbackModCols
        ? "WHERE COALESCE(f.moderation_status, 'APPROVED') = 'APPROVED' AND e.approval_status = 'APPROVED'"
        : "WHERE e.approval_status = 'APPROVED'";
      const params: unknown[] = [];
      if (eventIdParam && Number.isInteger(eventIdParam) && eventIdParam > 0) {
        params.push(eventIdParam);
        where += ` AND f.event_id = $${params.length}`;
      }

      const reviews = await query(
        hasFeedbackModCols
          ? `
        SELECT f.id, f.event_id, f.rating, f.organization_rating, f.comments, f.suggestions,
               f.created_at, f.updated_at,
               e.title as event_title, e.event_date, e.event_type, c.name as category_name,
               u.name as reviewer_name, u.department as reviewer_department, u.avatar_url as reviewer_avatar
        FROM feedback f
        JOIN events e ON e.id = f.event_id
        JOIN categories c ON c.id = e.category_id
        JOIN users u ON u.id = f.user_id
        ${where}
        ORDER BY COALESCE(f.updated_at, f.created_at) DESC
      `
          : `
        SELECT f.id, f.event_id, f.rating, f.organization_rating, f.comments, f.suggestions,
               f.created_at, f.created_at as updated_at,
               e.title as event_title, e.event_date, e.event_type, c.name as category_name,
               u.name as reviewer_name, u.department as reviewer_department, u.avatar_url as reviewer_avatar
        FROM feedback f
        JOIN events e ON e.id = f.event_id
        JOIN categories c ON c.id = e.category_id
        JOIN users u ON u.id = f.user_id
        ${where}
        ORDER BY f.created_at DESC
      `,
        params
      );

      let eligibleEvents: Array<{
        event_id: number;
        event_title: string;
        event_date: string;
        existing_review_id: number | null;
        existing_rating: number | null;
        existing_comments: string | null;
        existing_suggestions: string | null;
        existing_moderation_status: string | null;
      }> = [];

      if (req.user) {
        eligibleEvents = await query<typeof eligibleEvents[number]>(
          hasFeedbackModCols
            ? `
          SELECT e.id as event_id, e.title as event_title, e.event_date,
                 f.id as existing_review_id, f.rating as existing_rating,
                 f.comments as existing_comments, f.suggestions as existing_suggestions,
                 COALESCE(f.moderation_status, 'APPROVED') as existing_moderation_status
          FROM registrations r
          JOIN events e ON e.id = r.event_id
          LEFT JOIN feedback f ON f.event_id = e.id AND f.user_id = $1
          WHERE r.user_id = $1
            AND r.status IN ('APPROVED', 'CONFIRMED')
            AND r.attendance_marked = 1
            AND e.status = 'Completed'
            AND (e.event_type = 'FREE' OR r.payment_status = 'VERIFIED')
          ORDER BY e.event_date DESC
        `
            : `
          SELECT e.id as event_id, e.title as event_title, e.event_date,
                 f.id as existing_review_id, f.rating as existing_rating,
                 f.comments as existing_comments, f.suggestions as existing_suggestions,
                 CASE WHEN f.id IS NOT NULL THEN 'APPROVED' ELSE NULL END as existing_moderation_status
          FROM registrations r
          JOIN events e ON e.id = r.event_id
          LEFT JOIN feedback f ON f.event_id = e.id AND f.user_id = $1
          WHERE r.user_id = $1
            AND r.status IN ('APPROVED', 'CONFIRMED')
            AND r.attendance_marked = 1
            AND e.status = 'Completed'
            AND (e.event_type = 'FREE' OR r.payment_status = 'VERIFIED')
          ORDER BY e.event_date DESC
        `,
          [req.user.id]
        );
      }

      res.json({ events: eventSummaries, reviews, eligibleEvents });
    })
  );

  app.post(
    '/api/events/:id/feedback',
    requireAuth,
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const eventId = parseIdParam(req.params.id);
      if (!eventId) {
        res.status(404).json({ error: 'Event not found.' });
        return;
      }
      const ev = await queryOne<{ id: number; status: string; title: string; event_type: 'FREE' | 'PAID' }>(
        'SELECT id, status, title, event_type FROM events WHERE id = $1',
        [eventId]
      );
      if (!ev) {
        res.status(404).json({ error: 'Event not found.' });
        return;
      }
      if (ev.status !== 'Completed') {
        res.status(400).json({ error: 'Reviews can only be submitted after the event is completed.' });
        return;
      }

      const reg = await queryOne<{
        id: number;
        status: string;
        payment_status: string;
        attendance_marked: number;
      }>(
        "SELECT id, status, payment_status, attendance_marked FROM registrations WHERE event_id = $1 AND user_id = $2 AND status IN ('APPROVED', 'CONFIRMED') ORDER BY id DESC LIMIT 1",
        [eventId, req.user!.id]
      );

      if (!reg) {
        res.status(403).json({
          error: 'Only students with a confirmed registration who attended this event can submit a review.',
        });
        return;
      }
      if (ev.event_type === 'PAID' && reg.payment_status !== 'VERIFIED') {
        res.status(403).json({
          error: 'Only participants with verified payment and confirmed attendance can review this paid event.',
        });
        return;
      }
      if (Number(reg.attendance_marked) !== 1) {
        res.status(403).json({
          error: 'Attendance must be verified before submitting an event review.',
        });
        return;
      }

      const ratingRaw = Number(req.body?.rating);
      const rating = Number.isFinite(ratingRaw) ? Math.min(5, Math.max(1, Math.round(ratingRaw))) : 0;
      const orgRaw = Number(req.body?.organization_rating || rating);
      const orgRating = Number.isFinite(orgRaw) ? Math.min(5, Math.max(1, Math.round(orgRaw))) : rating;
      const comments = String(req.body?.comments || '').trim();
      const suggestions = String(req.body?.suggestions || '').trim();

      if (rating < 1 || rating > 5) {
        res.status(400).json({ error: 'Please select a star rating between 1 and 5.' });
        return;
      }
      if (comments.length < 5) {
        res.status(400).json({ error: 'Please write at least 5 characters in your event review.' });
        return;
      }

      const duplicate = await queryOne(
        'SELECT id FROM feedback WHERE event_id = $1 AND user_id = $2',
        [eventId, req.user!.id]
      );
      if (duplicate) {
        res.status(409).json({
          error: 'You have already submitted a review for this event. You can edit your existing review instead.',
        });
        return;
      }

      try {
        const hasFeedbackModCols = await ensureFeedbackModerationColumnsAvailable();
        const inserted = await queryOne<{ id: number }>(
          hasFeedbackModCols
            ? `
          INSERT INTO feedback (
            event_id, user_id, registration_id, rating, organization_rating, comments, suggestions,
            moderation_status, updated_at, is_demo
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, 'APPROVED', NOW()::text, 0)
          RETURNING id
        `
            : `
          INSERT INTO feedback (
            event_id, user_id, registration_id, rating, organization_rating, comments, suggestions, is_demo
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, 0)
          RETURNING id
        `,
          [eventId, req.user!.id, reg.id, rating, orgRating, comments, suggestions]
        );

        const created = await queryOne(
          hasFeedbackModCols
            ? `
          SELECT f.id, f.event_id, f.rating, f.organization_rating, f.comments, f.suggestions,
                 f.moderation_status, f.created_at, f.updated_at,
                 u.name as reviewer_name, u.department as reviewer_department, u.avatar_url as reviewer_avatar
          FROM feedback f
          JOIN users u ON u.id = f.user_id
          WHERE f.id = $1
        `
            : `
          SELECT f.id, f.event_id, f.rating, f.organization_rating, f.comments, f.suggestions,
                 'APPROVED'::text as moderation_status, f.created_at, f.created_at as updated_at,
                 u.name as reviewer_name, u.department as reviewer_department, u.avatar_url as reviewer_avatar
          FROM feedback f
          JOIN users u ON u.id = f.user_id
          WHERE f.id = $1
        `,
          [inserted!.id]
        );

        res.status(201).json({ ok: true, review: created });
      } catch {
        res.status(409).json({ error: 'You have already submitted a review for this event.' });
      }
    })
  );

  async function updateOwnEventReview(
    existing: { id: number; event_id: number; user_id: number; moderation_status: string },
    req: AuthenticatedRequest,
    res: Response
  ): Promise<void> {
    if (existing.user_id !== req.user!.id) {
      res.status(403).json({ error: 'Forbidden: you can only edit your own event review.' });
      return;
    }

    const ev = await queryOne<{ id: number; status: string }>(
      'SELECT id, status FROM events WHERE id = $1',
      [existing.event_id]
    );
    if (!ev || ev.status !== 'Completed') {
      res.status(400).json({ error: 'Reviews can only be edited for completed events.' });
      return;
    }
    if (existing.moderation_status === 'HIDDEN') {
      res.status(403).json({
        error: 'This review has been hidden by an administrator and cannot be edited.',
      });
      return;
    }

    const ratingRaw = Number(req.body?.rating);
    const rating = Number.isFinite(ratingRaw) ? Math.min(5, Math.max(1, Math.round(ratingRaw))) : 0;
    const orgRaw = Number(req.body?.organization_rating || rating);
    const orgRating = Number.isFinite(orgRaw) ? Math.min(5, Math.max(1, Math.round(orgRaw))) : rating;
    const comments = String(req.body?.comments || '').trim();
    const suggestions = String(req.body?.suggestions || '').trim();

    if (rating < 1 || rating > 5) {
      res.status(400).json({ error: 'Please select a star rating between 1 and 5.' });
      return;
    }
    if (comments.length < 5) {
      res.status(400).json({ error: 'Please write at least 5 characters in your event review.' });
      return;
    }

    const hasFeedbackModCols = await ensureFeedbackModerationColumnsAvailable();
    await execute(
      hasFeedbackModCols
        ? `
      UPDATE feedback
      SET rating = $1, organization_rating = $2, comments = $3, suggestions = $4, updated_at = NOW()::text
      WHERE id = $5 AND user_id = $6
    `
        : `
      UPDATE feedback
      SET rating = $1, organization_rating = $2, comments = $3, suggestions = $4
      WHERE id = $5 AND user_id = $6
    `,
      [rating, orgRating, comments, suggestions, existing.id, req.user!.id]
    );

    const updated = await queryOne(
      hasFeedbackModCols
        ? `
      SELECT f.id, f.event_id, f.rating, f.organization_rating, f.comments, f.suggestions,
             COALESCE(f.moderation_status, 'APPROVED') as moderation_status, f.created_at, f.updated_at,
             u.name as reviewer_name, u.department as reviewer_department, u.avatar_url as reviewer_avatar
      FROM feedback f
      JOIN users u ON u.id = f.user_id
      WHERE f.id = $1
    `
        : `
      SELECT f.id, f.event_id, f.rating, f.organization_rating, f.comments, f.suggestions,
             'APPROVED'::text as moderation_status, f.created_at, f.created_at as updated_at,
             u.name as reviewer_name, u.department as reviewer_department, u.avatar_url as reviewer_avatar
      FROM feedback f
      JOIN users u ON u.id = f.user_id
      WHERE f.id = $1
    `,
      [existing.id]
    );

    res.json({ ok: true, review: updated });
  }

  app.put(
    '/api/events/:id/feedback',
    requireAuth,
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const eventId = parseIdParam(req.params.id);
      if (!eventId) {
        res.status(404).json({ error: 'Event not found.' });
        return;
      }
      const hasFeedbackModCols = await ensureFeedbackModerationColumnsAvailable();
      const existing = await queryOne<{
        id: number;
        event_id: number;
        user_id: number;
        moderation_status: string;
      }>(
        hasFeedbackModCols
          ? "SELECT id, event_id, user_id, COALESCE(moderation_status, 'APPROVED') as moderation_status FROM feedback WHERE event_id = $1 AND user_id = $2"
          : "SELECT id, event_id, user_id, 'APPROVED'::text as moderation_status FROM feedback WHERE event_id = $1 AND user_id = $2",
        [eventId, req.user!.id]
      );

      if (!existing) {
        res.status(404).json({ error: 'You have not submitted a review for this event yet.' });
        return;
      }
      await updateOwnEventReview(existing, req, res);
    })
  );

  app.put(
    '/api/event-reviews/:reviewId',
    requireAuth,
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const reviewId = parseIdParam(req.params.reviewId);
      if (!reviewId) {
        res.status(404).json({ error: 'Event review not found.' });
        return;
      }
      const hasFeedbackModCols = await ensureFeedbackModerationColumnsAvailable();
      const existing = await queryOne<{
        id: number;
        event_id: number;
        user_id: number;
        moderation_status: string;
      }>(
        hasFeedbackModCols
          ? "SELECT id, event_id, user_id, COALESCE(moderation_status, 'APPROVED') as moderation_status FROM feedback WHERE id = $1"
          : "SELECT id, event_id, user_id, 'APPROVED'::text as moderation_status FROM feedback WHERE id = $1",
        [reviewId]
      );

      if (!existing) {
        res.status(404).json({ error: 'Event review not found.' });
        return;
      }
      await updateOwnEventReview(existing, req, res);
    })
  );

  app.get(
    '/api/feedback',
    requireAuth,
    requireRole('ADMIN', 'ORGANIZER'),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const hasFeedbackModCols = await ensureFeedbackModerationColumnsAvailable();
      const rows =
        req.user!.role === 'ADMIN'
          ? await query(
              hasFeedbackModCols
                ? `
              SELECT f.id, f.event_id, f.user_id, f.registration_id, f.rating, f.organization_rating,
                     f.comments, f.suggestions, COALESCE(f.moderation_status, 'APPROVED') as moderation_status,
                     f.moderation_reason, f.moderated_at, f.created_at, f.updated_at, f.is_demo,
                     e.title as event_title, e.status as event_status,
                     u.name as student_name, u.email as student_email, u.department
              FROM feedback f
              JOIN events e ON e.id = f.event_id
              JOIN users u ON u.id = f.user_id
              ORDER BY COALESCE(f.updated_at, f.created_at) DESC
            `
                : `
              SELECT f.id, f.event_id, f.user_id, f.registration_id, f.rating, f.organization_rating,
                     f.comments, f.suggestions, 'APPROVED'::text as moderation_status,
                     NULL::text as moderation_reason, NULL::text as moderated_at, f.created_at, f.created_at as updated_at, f.is_demo,
                     e.title as event_title, e.status as event_status,
                     u.name as student_name, u.email as student_email, u.department
              FROM feedback f
              JOIN events e ON e.id = f.event_id
              JOIN users u ON u.id = f.user_id
              ORDER BY f.created_at DESC
            `
            )
          : await query(
              hasFeedbackModCols
                ? `
              SELECT f.id, f.event_id, f.user_id, f.registration_id, f.rating, f.organization_rating,
                     f.comments, f.suggestions, COALESCE(f.moderation_status, 'APPROVED') as moderation_status,
                     f.moderation_reason, f.moderated_at, f.created_at, f.updated_at, f.is_demo,
                     e.title as event_title, e.status as event_status,
                     u.name as student_name, u.department
              FROM feedback f
              JOIN events e ON e.id = f.event_id
              JOIN users u ON u.id = f.user_id
              WHERE e.organizer_id = $1
              ORDER BY COALESCE(f.updated_at, f.created_at) DESC
            `
                : `
              SELECT f.id, f.event_id, f.user_id, f.registration_id, f.rating, f.organization_rating,
                     f.comments, f.suggestions, 'APPROVED'::text as moderation_status,
                     NULL::text as moderation_reason, NULL::text as moderated_at, f.created_at, f.created_at as updated_at, f.is_demo,
                     e.title as event_title, e.status as event_status,
                     u.name as student_name, u.department
              FROM feedback f
              JOIN events e ON e.id = f.event_id
              JOIN users u ON u.id = f.user_id
              WHERE e.organizer_id = $1
              ORDER BY f.created_at DESC
            `,
              [req.user!.id]
            );

      const perEventSummary = await query(
        hasFeedbackModCols
          ? `
        SELECT e.id as event_id, e.title as event_title,
               ROUND(AVG(CASE WHEN COALESCE(f.moderation_status, 'APPROVED') = 'APPROVED' THEN f.rating END)::numeric, 1)::float as avg_rating,
               COUNT(CASE WHEN COALESCE(f.moderation_status, 'APPROVED') = 'APPROVED' THEN 1 END)::int as approved_count,
               COUNT(CASE WHEN COALESCE(f.moderation_status, 'APPROVED') = 'HIDDEN' THEN 1 END)::int as hidden_count
        FROM feedback f
        JOIN events e ON e.id = f.event_id
        GROUP BY e.id
        ORDER BY approved_count DESC, e.title ASC
      `
          : `
        SELECT e.id as event_id, e.title as event_title,
               ROUND(AVG(f.rating)::numeric, 1)::float as avg_rating,
               COUNT(f.id)::int as approved_count,
               0::int as hidden_count
        FROM feedback f
        JOIN events e ON e.id = f.event_id
        GROUP BY e.id
        ORDER BY approved_count DESC, e.title ASC
      `
      );

      res.json({ feedback: rows, perEventSummary });
    })
  );

  app.patch(
    '/api/admin/event-reviews/:id',
    requireAuth,
    requireRole('ADMIN'),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      if (!(await ensureFeedbackModerationColumnsAvailable())) {
        res.status(503).json({
          error: 'Event review moderation columns are not provisioned in public.feedback.',
        });
        return;
      }
      const reviewId = parseIdParam(req.params.id);
      if (!reviewId) {
        res.status(404).json({ error: 'Event review not found.' });
        return;
      }
      const moderationStatus = String(req.body?.moderation_status || '').toUpperCase();
      const moderationReason = String(req.body?.moderation_reason || '').trim() || null;

      if (!['APPROVED', 'HIDDEN'].includes(moderationStatus)) {
        res.status(400).json({ error: 'Invalid moderation status. Must be APPROVED or HIDDEN.' });
        return;
      }

      const existing = await queryOne<{
        id: number;
        event_id: number;
        user_id: number;
        event_title: string;
      }>(
        `
        SELECT f.id, f.event_id, f.user_id, e.title as event_title
        FROM feedback f
        JOIN events e ON e.id = f.event_id
        WHERE f.id = $1
      `,
        [reviewId]
      );

      if (!existing) {
        res.status(404).json({ error: 'Event review not found.' });
        return;
      }

      await execute(
        `
        UPDATE feedback
        SET moderation_status = $1, moderation_reason = $2, moderated_by = $3, moderated_at = NOW()::text
        WHERE id = $4
      `,
        [moderationStatus, moderationReason, req.user!.id, reviewId]
      );

      await writeAuditLog(
        req.user!,
        moderationStatus === 'HIDDEN' ? 'EVENT_REVIEW_HIDDEN' : 'EVENT_REVIEW_APPROVED',
        'feedback',
        reviewId,
        `Event "${existing.event_title}" review #${reviewId} marked ${moderationStatus}`
      );

      res.json({ ok: true, moderation_status: moderationStatus });
    })
  );

  app.delete(
    '/api/admin/event-reviews/:id',
    requireAuth,
    requireRole('ADMIN'),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const reviewId = parseIdParam(req.params.id);
      if (!reviewId) {
        res.status(404).json({ error: 'Event review not found.' });
        return;
      }
      const existing = await queryOne<{ id: number; event_id: number }>(
        'SELECT id, event_id FROM feedback WHERE id = $1',
        [reviewId]
      );

      if (!existing) {
        res.status(404).json({ error: 'Event review not found.' });
        return;
      }

      await execute('DELETE FROM feedback WHERE id = $1', [reviewId]);
      await writeAuditLog(
        req.user!,
        'EVENT_REVIEW_DELETED',
        'feedback',
        reviewId,
        `Deleted event review #${reviewId} for event #${existing.event_id}`
      );
      res.json({ ok: true });
    })
  );

  // ── System 2: Website-Wise Reviews & Testimonials (Strict Separation) ──
  app.get(
    '/api/website-reviews',
    optionalAuth,
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      if (!(await ensureOptionalTableAvailable('website_reviews'))) {
        res.json({
          summary: {
            averageRating: 0,
            totalApproved: 0,
            distribution: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 },
          },
          reviews: [],
          myReview: null,
        });
        return;
      }
      const summaryRow = await queryOne<{
        average_rating: number | null;
        total_approved: number;
        star5: number | null;
        star4: number | null;
        star3: number | null;
        star2: number | null;
        star1: number | null;
      }>(
        `
        SELECT ROUND(AVG(rating)::numeric, 1)::float as average_rating,
               COUNT(*)::int as total_approved,
               SUM(CASE WHEN rating = 5 THEN 1 ELSE 0 END)::int as star5,
               SUM(CASE WHEN rating = 4 THEN 1 ELSE 0 END)::int as star4,
               SUM(CASE WHEN rating = 3 THEN 1 ELSE 0 END)::int as star3,
               SUM(CASE WHEN rating = 2 THEN 1 ELSE 0 END)::int as star2,
               SUM(CASE WHEN rating = 1 THEN 1 ELSE 0 END)::int as star1
        FROM website_reviews
        WHERE moderation_status = 'APPROVED'
      `
      );

      const reviews = await query(
        `
        SELECT wr.id, wr.rating, wr.feedback_text, wr.suggestions, wr.created_at, wr.updated_at,
               u.name as reviewer_name, u.department as reviewer_department, u.avatar_url as reviewer_avatar
        FROM website_reviews wr
        JOIN users u ON u.id = wr.user_id
        WHERE wr.moderation_status = 'APPROVED'
        ORDER BY COALESCE(wr.updated_at, wr.created_at) DESC
      `
      );

      let myReview: Record<string, unknown> | null = null;
      if (req.user) {
        const googleSub = req.user.google_sub || '';
        myReview =
          (await queryOne(
            `
            SELECT wr.id, wr.user_id, wr.rating, wr.feedback_text, wr.suggestions,
                   wr.moderation_status, wr.moderation_reason, wr.created_at, wr.updated_at,
                   u.name as reviewer_name, u.department as reviewer_department, u.avatar_url as reviewer_avatar
            FROM website_reviews wr
            JOIN users u ON u.id = wr.user_id
            WHERE wr.user_id = $1 OR ($2::text != '' AND wr.google_sub = $2::text)
            LIMIT 1
          `,
            [req.user.id, googleSub]
          )) || null;
      }

      res.json({
        summary: {
          averageRating: summaryRow?.average_rating ?? 0,
          totalApproved: summaryRow?.total_approved || 0,
          distribution: {
            5: summaryRow?.star5 || 0,
            4: summaryRow?.star4 || 0,
            3: summaryRow?.star3 || 0,
            2: summaryRow?.star2 || 0,
            1: summaryRow?.star1 || 0,
          },
        },
        reviews,
        myReview,
      });
    })
  );

  app.post(
    '/api/website-reviews',
    requireAuth,
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      if (!(await ensureOptionalTableAvailable('website_reviews'))) {
        res.status(503).json({
          error: 'Website reviews require public.website_reviews to be provisioned in Neon.',
        });
        return;
      }
      const isGoogleVerified = Boolean(req.user!.google_sub || req.user!.auth_provider === 'google');
      if (req.user!.role !== 'STUDENT' || !isGoogleVerified) {
        res.status(403).json({
          error: 'Signed-in students with a verified Google account can submit a website review.',
          requiresGoogleAuth: !isGoogleVerified,
        });
        return;
      }

      const googleSub = req.user!.google_sub || null;
      const duplicate = await queryOne(
        "SELECT id FROM website_reviews WHERE user_id = $1 OR ($2::text != '' AND google_sub = $2::text)",
        [req.user!.id, googleSub ?? '']
      );

      if (duplicate) {
        res.status(409).json({
          error: 'One website review per Google account is allowed. You can edit your existing review instead.',
        });
        return;
      }

      const ratingRaw = Number(req.body?.rating);
      const rating = Number.isFinite(ratingRaw) ? Math.min(5, Math.max(1, Math.round(ratingRaw))) : 0;
      const feedbackText = String(req.body?.feedback_text || '').trim();
      const suggestions = String(req.body?.suggestions || '').trim();

      if (rating < 1 || rating > 5) {
        res.status(400).json({ error: 'Please select a star rating between 1 and 5.' });
        return;
      }
      if (feedbackText.length < 5) {
        res.status(400).json({ error: 'Please write at least 5 characters of website feedback.' });
        return;
      }

      try {
        const inserted = await queryOne<{ id: number }>(
          `
          INSERT INTO website_reviews (
            user_id, google_sub, rating, feedback_text, suggestions, moderation_status, is_demo, created_at, updated_at
          ) VALUES ($1, $2, $3, $4, $5, 'PENDING', 0, NOW()::text, NOW()::text)
          RETURNING id
        `,
          [req.user!.id, googleSub, rating, feedbackText, suggestions]
        );

        const created = await queryOne(
          `
          SELECT wr.id, wr.user_id, wr.rating, wr.feedback_text, wr.suggestions,
                 wr.moderation_status, wr.moderation_reason, wr.created_at, wr.updated_at,
                 u.name as reviewer_name, u.department as reviewer_department, u.avatar_url as reviewer_avatar
          FROM website_reviews wr
          JOIN users u ON u.id = wr.user_id
          WHERE wr.id = $1
        `,
          [inserted!.id]
        );

        res.status(201).json({
          ok: true,
          review: created,
          message: 'Website review submitted and awaiting admin approval.',
        });
      } catch {
        res.status(409).json({
          error: 'One website review per Google account is allowed. You can edit your existing review instead.',
        });
      }
    })
  );

  app.put(
    '/api/website-reviews/:id',
    requireAuth,
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      if (!(await ensureOptionalTableAvailable('website_reviews'))) {
        res.status(503).json({
          error: 'Website reviews require public.website_reviews to be provisioned in Neon.',
        });
        return;
      }
      const reviewId = parseIdParam(req.params.id);
      if (!reviewId) {
        res.status(404).json({ error: 'Website review not found.' });
        return;
      }
      const existing = await queryOne<{ id: number; user_id: number; google_sub: string | null }>(
        'SELECT id, user_id, google_sub FROM website_reviews WHERE id = $1',
        [reviewId]
      );

      if (!existing) {
        res.status(404).json({ error: 'Website review not found.' });
        return;
      }
      if (existing.user_id !== req.user!.id) {
        res.status(403).json({ error: 'Forbidden: you can only edit your own website review.' });
        return;
      }

      const isGoogleVerified = Boolean(req.user!.google_sub || req.user!.auth_provider === 'google');
      if (req.user!.role !== 'STUDENT' || !isGoogleVerified) {
        res.status(403).json({
          error: 'Signed-in students with a verified Google account can edit their website review.',
        });
        return;
      }

      const ratingRaw = Number(req.body?.rating);
      const rating = Number.isFinite(ratingRaw) ? Math.min(5, Math.max(1, Math.round(ratingRaw))) : 0;
      const feedbackText = String(req.body?.feedback_text || '').trim();
      const suggestions = String(req.body?.suggestions || '').trim();

      if (rating < 1 || rating > 5) {
        res.status(400).json({ error: 'Please select a star rating between 1 and 5.' });
        return;
      }
      if (feedbackText.length < 5) {
        res.status(400).json({ error: 'Please write at least 5 characters of website feedback.' });
        return;
      }

      await execute(
        `
        UPDATE website_reviews
        SET rating = $1, feedback_text = $2, suggestions = $3,
            moderation_status = 'PENDING', moderation_reason = NULL,
            moderated_by = NULL, moderated_at = NULL, updated_at = NOW()::text
        WHERE id = $4 AND user_id = $5
      `,
        [rating, feedbackText, suggestions, reviewId, req.user!.id]
      );

      const updated = await queryOne(
        `
        SELECT wr.id, wr.user_id, wr.rating, wr.feedback_text, wr.suggestions,
               wr.moderation_status, wr.moderation_reason, wr.created_at, wr.updated_at,
               u.name as reviewer_name, u.department as reviewer_department, u.avatar_url as reviewer_avatar
        FROM website_reviews wr
        JOIN users u ON u.id = wr.user_id
        WHERE wr.id = $1
      `,
        [reviewId]
      );

      res.json({
        ok: true,
        review: updated,
        message: 'Your website review was updated and submitted for admin approval.',
      });
    })
  );

  app.get(
    '/api/admin/website-reviews',
    requireAuth,
    requireRole('ADMIN'),
    asyncRoute(async (_req, res) => {
      if (!(await ensureOptionalTableAvailable('website_reviews'))) {
        res.json({
          summary: {
            averageApprovedRating: 0,
            totalCount: 0,
            approvedCount: 0,
            pendingCount: 0,
            rejectedCount: 0,
          },
          reviews: [],
        });
        return;
      }
      const reviews = await query(
        `
        SELECT wr.*, u.name as student_name, u.email as student_email,
               u.department, u.usn, u.auth_provider, u.avatar_url as reviewer_avatar
        FROM website_reviews wr
        JOIN users u ON u.id = wr.user_id
        ORDER BY CASE wr.moderation_status WHEN 'PENDING' THEN 0 WHEN 'APPROVED' THEN 1 ELSE 2 END,
                 COALESCE(wr.updated_at, wr.created_at) DESC
      `
      );

      const summary = await queryOne<{
        average_approved_rating: number | null;
        total_count: number;
        approved_count: number;
        pending_count: number;
        rejected_count: number;
      }>(
        `
        SELECT ROUND(AVG(CASE WHEN moderation_status = 'APPROVED' THEN rating END)::numeric, 1)::float as average_approved_rating,
               COUNT(*)::int as total_count,
               COUNT(CASE WHEN moderation_status = 'APPROVED' THEN 1 END)::int as approved_count,
               COUNT(CASE WHEN moderation_status = 'PENDING' THEN 1 END)::int as pending_count,
               COUNT(CASE WHEN moderation_status = 'REJECTED' THEN 1 END)::int as rejected_count
        FROM website_reviews
      `
      );

      res.json({
        summary: {
          averageApprovedRating: summary?.average_approved_rating ?? 0,
          totalCount: summary?.total_count || 0,
          approvedCount: summary?.approved_count || 0,
          pendingCount: summary?.pending_count || 0,
          rejectedCount: summary?.rejected_count || 0,
        },
        reviews,
      });
    })
  );

  app.patch(
    '/api/admin/website-reviews/:id',
    requireAuth,
    requireRole('ADMIN'),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      if (!(await ensureOptionalTableAvailable('website_reviews'))) {
        res.status(503).json({
          error: 'Website reviews require public.website_reviews to be provisioned in Neon.',
        });
        return;
      }
      const reviewId = parseIdParam(req.params.id);
      if (!reviewId) {
        res.status(404).json({ error: 'Website review not found.' });
        return;
      }
      const moderationStatus = String(req.body?.moderation_status || '').toUpperCase();
      const moderationReason = String(req.body?.moderation_reason || '').trim() || null;

      if (!['APPROVED', 'REJECTED'].includes(moderationStatus)) {
        res.status(400).json({ error: 'Moderation status must be APPROVED or REJECTED.' });
        return;
      }

      const existing = await queryOne<{ id: number; user_id: number; student_name: string }>(
        `
        SELECT wr.id, wr.user_id, u.name as student_name
        FROM website_reviews wr
        JOIN users u ON u.id = wr.user_id
        WHERE wr.id = $1
      `,
        [reviewId]
      );

      if (!existing) {
        res.status(404).json({ error: 'Website review not found.' });
        return;
      }

      await execute(
        `
        UPDATE website_reviews
        SET moderation_status = $1, moderation_reason = $2, moderated_by = $3, moderated_at = NOW()::text
        WHERE id = $4
      `,
        [moderationStatus, moderationReason, req.user!.id, reviewId]
      );

      await createNotification(
        existing.user_id,
        moderationStatus === 'APPROVED'
          ? 'CampusPulse Website Review Approved'
          : 'CampusPulse Website Review Update',
        moderationStatus === 'APPROVED'
          ? 'Your review for the CampusPulse platform has been approved and published on the Website Reviews page.'
          : `Your CampusPulse website review was not approved${moderationReason ? `: ${moderationReason}` : '. You may edit and resubmit it.'}`,
        'WEBSITE_REVIEW'
      );

      await writeAuditLog(
        req.user!,
        moderationStatus === 'APPROVED' ? 'WEBSITE_REVIEW_APPROVED' : 'WEBSITE_REVIEW_REJECTED',
        'website_reviews',
        reviewId,
        `Website review #${reviewId} by ${existing.student_name} set to ${moderationStatus}`
      );

      res.json({ ok: true, moderation_status: moderationStatus });
    })
  );

  app.delete(
    '/api/admin/website-reviews/:id',
    requireAuth,
    requireRole('ADMIN'),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      if (!(await ensureOptionalTableAvailable('website_reviews'))) {
        res.status(503).json({
          error: 'Website reviews require public.website_reviews to be provisioned in Neon.',
        });
        return;
      }
      const reviewId = parseIdParam(req.params.id);
      if (!reviewId) {
        res.status(404).json({ error: 'Website review not found.' });
        return;
      }
      const existing = await queryOne<{ id: number; user_id: number }>(
        'SELECT id, user_id FROM website_reviews WHERE id = $1',
        [reviewId]
      );

      if (!existing) {
        res.status(404).json({ error: 'Website review not found.' });
        return;
      }

      await execute('DELETE FROM website_reviews WHERE id = $1', [reviewId]);
      await writeAuditLog(
        req.user!,
        'WEBSITE_REVIEW_DELETED',
        'website_reviews',
        reviewId,
        `Deleted website review #${reviewId}`
      );
      res.json({ ok: true });
    })
  );

  // ── Contact Form ──────────────────────────────────────────────────────
  app.post(
    '/api/contact',
    asyncRoute(async (req, res) => {
      const { name, email, subject, message } = req.body || {};
      const cleanName = String(name || '').trim();
      const cleanEmail = String(email || '').trim();
      const cleanSubject = String(subject || '').trim();
      const cleanMessage = String(message || '').trim();

      if (
        cleanName.length < 2 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) ||
        cleanSubject.length < 3 ||
        cleanMessage.length < 10
      ) {
        res.status(400).json({ error: 'Please fill in all fields with a valid email and message.' });
        return;
      }

      await execute(
        'INSERT INTO contact_messages (name, email, subject, message) VALUES ($1, $2, $3, $4)',
        [cleanName, cleanEmail, cleanSubject, cleanMessage]
      );
      res.status(201).json({
        ok: true,
        message: 'Enquiry submitted successfully. The BIET CampusPulse team will respond shortly.',
      });
    })
  );

  // ── Admin Dashboard, Revenue & Seat Analytics, Users, Exports ─────────
  app.get(
    '/api/admin/overview',
    requireAuth,
    requireRole('ADMIN'),
    asyncRoute(async (_req, res) => {
      await syncEventDeadlinesAndCapacities();

      const totalStudents =
        (await queryOne<{ c: number }>("SELECT COUNT(*)::int as c FROM users WHERE role = 'STUDENT'"))?.c ?? 0;
      const totalOrganizers =
        (await queryOne<{ c: number }>("SELECT COUNT(*)::int as c FROM users WHERE role = 'ORGANIZER'"))?.c ?? 0;
      const totalEvents =
        (await queryOne<{ c: number }>('SELECT COUNT(*)::int as c FROM events'))?.c ?? 0;
      const totalFreeEvents =
        (await queryOne<{ c: number }>("SELECT COUNT(*)::int as c FROM events WHERE event_type = 'FREE'"))?.c ?? 0;
      const totalPaidEvents =
        (await queryOne<{ c: number }>("SELECT COUNT(*)::int as c FROM events WHERE event_type = 'PAID'"))?.c ?? 0;
      const activeEvents =
        (
          await queryOne<{ c: number }>(
            "SELECT COUNT(*)::int as c FROM events WHERE status IN ('Upcoming', 'Registration Open', 'Ongoing') AND approval_status = 'APPROVED'"
          )
        )?.c ?? 0;
      const completedEvents =
        (await queryOne<{ c: number }>("SELECT COUNT(*)::int as c FROM events WHERE status = 'Completed'"))?.c ?? 0;
      const totalRegistrations =
        (
          await queryOne<{ c: number }>(
            "SELECT COUNT(*)::int as c FROM registrations WHERE status IN ('APPROVED', 'CONFIRMED')"
          )
        )?.c ?? 0;
      const totalFreeRegistrations =
        (
          await queryOne<{ c: number }>(
            "SELECT COUNT(*)::int as c FROM registrations r JOIN events e ON e.id = r.event_id WHERE e.event_type = 'FREE' AND r.status IN ('APPROVED', 'CONFIRMED')"
          )
        )?.c ?? 0;
      const totalPaidRegistrations =
        (
          await queryOne<{ c: number }>(
            "SELECT COUNT(*)::int as c FROM registrations r JOIN events e ON e.id = r.event_id WHERE e.event_type = 'PAID' AND r.status IN ('APPROVED', 'CONFIRMED')"
          )
        )?.c ?? 0;
      const totalWinners =
        (
          await queryOne<{ c: number }>(
            "SELECT COUNT(*)::int as c FROM results WHERE status = 'PUBLISHED' AND position IN (1, 2, 3)"
          )
        )?.c ?? 0;

      const totalVerifiedPayments =
        (
          await queryOne<{ c: number }>(
            "SELECT COUNT(*)::int as c FROM payments WHERE verification_status = 'VERIFIED'"
          )
        )?.c ?? 0;
      const pendingPaymentVerifications =
        (
          await queryOne<{ c: number }>(
            "SELECT COUNT(*)::int as c FROM payments WHERE verification_status = 'SUBMITTED'"
          )
        )?.c ?? 0;
      const rejectedPayments =
        (
          await queryOne<{ c: number }>(
            "SELECT COUNT(*)::int as c FROM payments WHERE verification_status = 'REJECTED'"
          )
        )?.c ?? 0;
      const totalCollectedRevenue =
        (
          await queryOne<{ total: number }>(
            "SELECT COALESCE(SUM(amount), 0)::float as total FROM payments WHERE verification_status = 'VERIFIED'"
          )
        )?.total ?? 0;

      const hasFeedbackModCols = await ensureFeedbackModerationColumnsAvailable();
      const totalEventReviews = hasFeedbackModCols
        ? (
            await queryOne<{ c: number }>(
              "SELECT COUNT(*)::int as c FROM feedback WHERE COALESCE(moderation_status, 'APPROVED') = 'APPROVED'"
            )
          )?.c ?? 0
        : (
            await queryOne<{ c: number }>('SELECT COUNT(*)::int as c FROM feedback')
          )?.c ?? 0;
      const hiddenEventReviews = hasFeedbackModCols
        ? (
            await queryOne<{ c: number }>(
              "SELECT COUNT(*)::int as c FROM feedback WHERE COALESCE(moderation_status, 'APPROVED') = 'HIDDEN'"
            )
          )?.c ?? 0
        : 0;
      const hasWebsiteReviews = await ensureOptionalTableAvailable('website_reviews');
      const approvedWebsiteReviews = hasWebsiteReviews
        ? (
            await queryOne<{ c: number }>(
              "SELECT COUNT(*)::int as c FROM website_reviews WHERE moderation_status = 'APPROVED'"
            )
          )?.c ?? 0
        : 0;
      const pendingWebsiteReviews = hasWebsiteReviews
        ? (
            await queryOne<{ c: number }>(
              "SELECT COUNT(*)::int as c FROM website_reviews WHERE moderation_status = 'PENDING'"
            )
          )?.c ?? 0
        : 0;
      const avgWebsiteRating = hasWebsiteReviews
        ? (
            await queryOne<{ avg: number | null }>(
              "SELECT ROUND(AVG(rating)::numeric, 1)::float as avg FROM website_reviews WHERE moderation_status = 'APPROVED'"
            )
          )?.avg ?? 0
        : 0;

      const pendingEvents = await query(
        `
        SELECT e.*, c.name as category_name, u.name as organizer_name
        FROM events e
        JOIN categories c ON c.id = e.category_id
        LEFT JOIN users u ON u.id = e.organizer_id
        WHERE e.approval_status = 'PENDING'
        ORDER BY e.created_at DESC
      `
      );

      const pendingResults = await query(
        `
        SELECT r.*, e.title as event_title
        FROM results r
        JOIN events e ON e.id = r.event_id
        WHERE r.status = 'SUBMITTED'
        ORDER BY r.created_at DESC
      `
      );

      const recentRegistrations = await query(
        `
        SELECT r.*, e.title as event_title, e.event_type, e.registration_fee
        FROM registrations r
        JOIN events e ON e.id = r.event_id
        ORDER BY r.created_at DESC
        LIMIT 12
      `
      );

      const eventWise = await query(
        `
        SELECT e.title, COUNT(CASE WHEN r.status IN ('APPROVED', 'CONFIRMED') THEN 1 END)::int as count
        FROM events e
        LEFT JOIN registrations r ON r.event_id = e.id
        GROUP BY e.id
        ORDER BY count DESC, e.event_date ASC
        LIMIT 8
      `
      );

      const categoryWise = await query(
        `
        SELECT c.name as category, COUNT(CASE WHEN r.status IN ('APPROVED', 'CONFIRMED') THEN 1 END)::int as registrations,
               COUNT(DISTINCT e.id)::int as events
        FROM categories c
        LEFT JOIN events e ON e.category_id = c.id
        LEFT JOIN registrations r ON r.event_id = e.id
        GROUP BY c.id
        ORDER BY registrations DESC
      `
      );

      const monthlyTrend = await query(
        `
        SELECT substr(e.event_date::text, 1, 7) as month,
               COUNT(DISTINCT e.id)::int as events,
               COUNT(CASE WHEN r.status IN ('APPROVED', 'CONFIRMED') THEN 1 END)::int as registrations
        FROM events e
        LEFT JOIN registrations r ON r.event_id = e.id
        GROUP BY substr(e.event_date::text, 1, 7)
        ORDER BY month ASC
      `
      );

      const statusBreakdown = await query(
        'SELECT status, COUNT(*)::int as count FROM events GROUP BY status'
      );

      const eventWiseRevenue = await query(
        `
        SELECT e.title,
               COALESCE(SUM(CASE WHEN p.verification_status = 'VERIFIED' THEN p.amount ELSE 0 END), 0)::float as revenue,
               COUNT(CASE WHEN p.verification_status = 'VERIFIED' THEN 1 END)::int as verified_count
        FROM events e
        LEFT JOIN payments p ON p.event_id = e.id
        WHERE e.event_type = 'PAID'
        GROUP BY e.id
        ORDER BY revenue DESC, e.event_date ASC
      `
      );

      const paymentMethodDistribution = await query(
        `
        SELECT payment_method as method, COUNT(*)::int as count,
               COALESCE(SUM(CASE WHEN verification_status = 'VERIFIED' THEN amount ELSE 0 END), 0)::float as verified_amount
        FROM payments
        GROUP BY payment_method
      `
      );

      const paymentVerificationStatus = await query(
        'SELECT verification_status as status, COUNT(*)::int as count FROM payments GROUP BY verification_status'
      );

      const nowIso = new Date().toISOString();
      const seatStats = await query(
        `
        SELECT e.id, e.title, e.event_type, e.max_participants, e.unlimited_capacity,
               (SELECT COUNT(*)::int FROM registrations r WHERE r.event_id = e.id AND r.status IN ('APPROVED', 'CONFIRMED')) as confirmed_count,
               (SELECT COUNT(*)::int FROM seat_reservations sr WHERE sr.event_id = e.id AND sr.reservation_status = 'ACTIVE' AND sr.expiration_time > $1) as reserved_count,
               (SELECT COUNT(*)::int FROM registrations r WHERE r.event_id = e.id AND r.status = 'WAITLISTED') as waitlist_count
        FROM events e
        ORDER BY e.event_date ASC
      `,
        [nowIso]
      );

      const allRegistrations = await query(
        `
        SELECT r.*, e.title as event_title, e.event_type, e.registration_fee
        FROM registrations r
        JOIN events e ON e.id = r.event_id
        ORDER BY r.created_at DESC
      `
      );

      const allResults = await query(
        `
        SELECT r.*, e.title as event_title
        FROM results r
        JOIN events e ON e.id = r.event_id
        ORDER BY r.created_at DESC
      `
      );

      res.json({
        stats: {
          totalStudents,
          totalOrganizers,
          totalEvents,
          totalFreeEvents,
          totalPaidEvents,
          activeEvents,
          completedEvents,
          totalRegistrations,
          totalFreeRegistrations,
          totalPaidRegistrations,
          totalWinners,
          totalVerifiedPayments,
          pendingPaymentVerifications,
          rejectedPayments,
          totalCollectedRevenue,
          totalEventReviews,
          hiddenEventReviews,
          approvedWebsiteReviews,
          pendingWebsiteReviews,
          avgWebsiteRating,
        },
        pendingEvents,
        pendingResults,
        recentRegistrations,
        allRegistrations,
        allResults,
        seatStats,
        charts: {
          eventWise,
          categoryWise,
          monthlyTrend,
          statusBreakdown,
          freeVsPaid: [
            { label: 'Free Events', count: totalFreeRegistrations },
            { label: 'Paid Events', count: totalPaidRegistrations },
          ],
          eventWiseRevenue,
          paymentMethodDistribution,
          paymentVerificationStatus,
        },
      });
    })
  );

  app.get(
    '/api/admin/users',
    requireAuth,
    requireRole('ADMIN'),
    asyncRoute(async (_req, res) => {
      const users = await query(
        'SELECT id, name, email, role, organizer_approved, usn, department, semester, phone, auth_provider, is_active, is_demo, created_at FROM users ORDER BY created_at DESC'
      );
      res.json({ users });
    })
  );

  app.post(
    '/api/admin/users',
    requireAuth,
    requireRole('ADMIN'),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const { name, email, password, role, department, usn, phone } = req.body || {};
      const cleanName = String(name || '').trim();
      const cleanEmail = String(email || '').trim().toLowerCase();
      const cleanPassword = String(password || '');
      const assignedRole = ['ADMIN', 'ORGANIZER', 'STUDENT'].includes(role) ? role : 'ORGANIZER';

      if (cleanName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || cleanPassword.length < 8) {
        res.status(400).json({ error: 'Valid name, email, and 8+ character password required.' });
        return;
      }

      const exists = await queryOne(
        'SELECT id FROM users WHERE lower(email) = lower($1)',
        [cleanEmail]
      );
      if (exists) {
        res.status(409).json({ error: 'Email is already registered.' });
        return;
      }

      const pwHash = hashPassword(cleanPassword);
      const created = await queryOne<Record<string, unknown> & { id: number }>(
        `
        INSERT INTO users (name, email, password_hash, role, organizer_approved, usn, department, phone, auth_provider, is_active, is_demo)
        VALUES ($1, $2, $3, $4, 1, $5, $6, $7, 'local', 1, 0)
        RETURNING id, name, email, role, organizer_approved, usn, department, semester, phone, auth_provider, is_active, is_demo, created_at
      `,
        [
          cleanName,
          cleanEmail,
          pwHash,
          assignedRole,
          usn ? String(usn).trim().toUpperCase() : null,
          department ? String(department).trim() : null,
          phone ? String(phone).trim() : null,
        ]
      );

      const userId = created!.id;
      await writeAuditLog(
        req.user!,
        'USER_CREATED',
        'user',
        userId,
        `${cleanName} (${assignedRole})`
      );
      res.status(201).json({ user: created });
    })
  );

  app.patch(
    '/api/admin/users/:id',
    requireAuth,
    requireRole('ADMIN'),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const targetId = parseIdParam(req.params.id);
      if (!targetId) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      const { role, organizer_approved, is_active } = req.body || {};

      if (targetId === req.user!.id && (is_active === 0 || (role && role !== 'ADMIN'))) {
        res.status(400).json({ error: 'Cannot deactivate or demote your own active admin account.' });
        return;
      }

      const target = await queryOne<{ id: number; name: string; role: string }>(
        'SELECT id, name, role FROM users WHERE id = $1',
        [targetId]
      );
      if (!target) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }

      await execute(
        `
        UPDATE users
        SET role = COALESCE($1, role),
            organizer_approved = COALESCE($2, organizer_approved),
            is_active = COALESCE($3, is_active)
        WHERE id = $4
      `,
        [
          ['ADMIN', 'ORGANIZER', 'STUDENT'].includes(role) ? role : null,
          organizer_approved !== undefined ? (organizer_approved ? 1 : 0) : null,
          is_active !== undefined ? (is_active ? 1 : 0) : null,
          targetId,
        ]
      );

      await writeAuditLog(req.user!, 'USER_UPDATED', 'user', targetId, target.name);
      res.json({ ok: true });
    })
  );

  app.post(
    '/api/admin/categories',
    requireAuth,
    requireRole('ADMIN'),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const name = String(req.body?.name || '').trim();
      const description = String(req.body?.description || '').trim();
      if (name.length < 2) {
        res.status(400).json({ error: 'Category name is required.' });
        return;
      }
      const slug = name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '');
      try {
        const ins = await queryOne<{ id: number }>(
          'INSERT INTO categories (name, slug, description, icon_name) VALUES ($1, $2, $3, $4) RETURNING id',
          [name, slug, description || `${name} campus events.`, 'Layers']
        );
        await writeAuditLog(req.user!, 'CATEGORY_CREATED', 'category', ins!.id, name);
        res.status(201).json({ id: ins!.id, name, slug, description });
      } catch {
        res.status(409).json({ error: 'Category already exists.' });
      }
    })
  );

  app.delete(
    '/api/admin/categories/:id',
    requireAuth,
    requireRole('ADMIN'),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const catId = parseIdParam(req.params.id);
      if (!catId) {
        res.status(404).json({ error: 'Category not found.' });
        return;
      }
      const inUse =
        (
          await queryOne<{ c: number }>('SELECT COUNT(*)::int as c FROM events WHERE category_id = $1', [
            catId,
          ])
        )?.c ?? 0;
      if (inUse > 0) {
        res.status(400).json({ error: 'Cannot delete a category that has assigned events.' });
        return;
      }
      await execute('DELETE FROM categories WHERE id = $1', [catId]);
      await writeAuditLog(req.user!, 'CATEGORY_DELETED', 'category', catId, '');
      res.json({ ok: true });
    })
  );

  app.get(
    '/api/admin/audit-logs',
    requireAuth,
    requireRole('ADMIN'),
    asyncRoute(async (_req, res) => {
      const logs = await query('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 100');
      res.json({ logs });
    })
  );

  app.get(
    '/api/admin/contact-messages',
    requireAuth,
    requireRole('ADMIN'),
    asyncRoute(async (_req, res) => {
      const messages = await query('SELECT * FROM contact_messages ORDER BY created_at DESC LIMIT 50');
      res.json({ messages });
    })
  );

  app.get(
    '/api/admin/export/registrations.csv',
    requireAuth,
    requireRole('ADMIN', 'ORGANIZER'),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      const eventId = req.query.eventId ? Number(req.query.eventId) : null;
      const search = String(req.query.search || '').trim();
      const eventType = String(req.query.eventType || '').trim().toUpperCase();
      const status = String(req.query.status || '').trim().toUpperCase();
      const paymentStatus = String(req.query.paymentStatus || '').trim().toUpperCase();
      const department = String(req.query.department || '').trim();

      const where: string[] = [];
      const params: unknown[] = [];
      const addParam = (val: unknown): string => {
        params.push(val);
        return `$${params.length}`;
      };

      if (eventId && Number.isInteger(eventId) && eventId > 0) {
        where.push(`r.event_id = ${addParam(eventId)}`);
      }
      if (eventType === 'FREE' || eventType === 'PAID') {
        where.push(`e.event_type = ${addParam(eventType)}`);
      }
      if (status && status !== 'ALL') {
        where.push(`r.status = ${addParam(status)}`);
      }
      if (paymentStatus && paymentStatus !== 'ALL') {
        where.push(`r.payment_status = ${addParam(paymentStatus)}`);
      }
      if (department && department !== 'ALL') {
        where.push(`r.department = ${addParam(department)}`);
      }
      if (search) {
        const like = addParam(`%${search}%`);
        where.push(
          `(r.student_name ILIKE ${like} OR r.email ILIKE ${like} OR r.usn ILIKE ${like} OR r.registration_code ILIKE ${like} OR e.title ILIKE ${like})`
        );
      }
      if (req.user!.role === 'ORGANIZER') {
        where.push(`e.organizer_id = ${addParam(req.user!.id)}`);
      }

      const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const rows = await query<Record<string, unknown>>(
        `
        SELECT r.registration_code, e.title as event_title, e.event_type, e.registration_fee, e.event_date,
               r.student_name, r.usn, r.email, r.department, r.semester, r.phone,
               r.participation_mode, r.team_name, r.team_size, r.status, r.payment_status,
               r.attendance_marked, r.created_at
        FROM registrations r
        JOIN events e ON e.id = r.event_id
        ${whereClause}
        ORDER BY r.created_at DESC
      `,
        params
      );

      const headers = [
        'Registration Code',
        'Event Title',
        'Event Type',
        'Fee (INR)',
        'Event Date',
        'Student Name',
        'USN',
        'Email',
        'Department',
        'Semester',
        'Phone',
        'Mode',
        'Team Name',
        'Team Size',
        'Registration Status',
        'Payment Status',
        'Attendance Marked',
        'Registered At',
      ];
      const csvLines = [headers.map(sanitizeCsvCell).join(',')];
      for (const r of rows) {
        csvLines.push(
          [
            r.registration_code,
            r.event_title,
            r.event_type,
            r.registration_fee,
            r.event_date,
            r.student_name,
            r.usn,
            r.email,
            r.department,
            r.semester,
            r.phone,
            r.participation_mode,
            r.team_name || '',
            r.team_size,
            r.status,
            r.payment_status,
            r.attendance_marked ? 'Yes' : 'No',
            r.created_at,
          ]
            .map(sanitizeCsvCell)
            .join(',')
        );
      }

      await writeAuditLog(
        req.user!,
        'CSV_EXPORTED',
        'registrations',
        eventId ?? 'ALL',
        `Exported ${rows.length} rows`
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="campuspulse-registrations.csv"');
      res.send(csvLines.join('\n'));
    })
  );

  app.delete(
    '/api/admin/demo-data',
    requireAuth,
    requireRole('ADMIN'),
    asyncRoute<AuthenticatedRequest>(async (req, res) => {
      await withTransaction(async (client) => {
        await execute('DELETE FROM payments WHERE is_demo = 1', [], client);
        if (await ensureOptionalTableAvailable('website_reviews', client)) {
          await execute('DELETE FROM website_reviews WHERE is_demo = 1', [], client);
        }
        await execute('DELETE FROM feedback WHERE is_demo = 1', [], client);
        await execute('DELETE FROM certificates WHERE is_demo = 1', [], client);
        await execute('DELETE FROM results WHERE is_demo = 1', [], client);
        await execute('DELETE FROM registrations WHERE is_demo = 1', [], client);
        await execute('DELETE FROM events WHERE is_demo = 1', [], client);
        await execute("DELETE FROM users WHERE is_demo = 1 AND role != 'ADMIN'", [], client);
      });
      await writeAuditLog(req.user!, 'DEMO_DATA_CLEARED', 'system', 'demo', 'Removed all demo records');
      res.json({ ok: true });
    })
  );
}
