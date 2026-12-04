import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { Express, Request, Response } from 'express';
import { OAuth2Client } from 'google-auth-library';
import {
  db,
  getEventSeatStats,
  releaseExpiredSeatReservations,
  syncEventDeadlinesAndCapacities,
} from './db.ts';
import {
  type AuthenticatedRequest,
  createNotification,
  createSession,
  getGoogleConfig,
  hashPassword,
  optionalAuth,
  requireAuth,
  requireRole,
  revokeSession,
  sanitizeCsvCell,
  upsertGoogleStudent,
  verifyGoogleIdToken,
  verifyPassword,
  writeAuditLog,
} from './auth.ts';

const PROOFS_DIR = path.resolve(process.cwd(), 'uploads', 'proofs');
fs.mkdirSync(PROOFS_DIR, { recursive: true });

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

  // Magic-byte verification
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

function upsertEventPaymentConfig(eventId: number, cfg: Record<string, unknown> | undefined): void {
  if (!cfg) return;
  db.prepare(
    `
    INSERT INTO event_payment_configs (
      event_id, upi_enabled, upi_id, upi_recipient_name, upi_qr_image,
      bank_enabled, account_holder_name, bank_name, account_number, ifsc_code, branch_name,
      payment_instructions, verification_mode, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(event_id) DO UPDATE SET
      upi_enabled = excluded.upi_enabled,
      upi_id = excluded.upi_id,
      upi_recipient_name = excluded.upi_recipient_name,
      upi_qr_image = COALESCE(excluded.upi_qr_image, event_payment_configs.upi_qr_image),
      bank_enabled = excluded.bank_enabled,
      account_holder_name = excluded.account_holder_name,
      bank_name = excluded.bank_name,
      account_number = excluded.account_number,
      ifsc_code = excluded.ifsc_code,
      branch_name = excluded.branch_name,
      payment_instructions = excluded.payment_instructions,
      verification_mode = excluded.verification_mode,
      updated_at = datetime('now')
  `
  ).run(
    eventId,
    cfg.upi_enabled !== false ? 1 : 0,
    cfg.upi_id ? String(cfg.upi_id).trim() : null,
    cfg.upi_recipient_name ? String(cfg.upi_recipient_name).trim() : null,
    cfg.upi_qr_image ? String(cfg.upi_qr_image).trim() : null,
    cfg.bank_enabled !== false ? 1 : 0,
    cfg.account_holder_name ? String(cfg.account_holder_name).trim() : null,
    cfg.bank_name ? String(cfg.bank_name).trim() : null,
    cfg.account_number ? String(cfg.account_number).trim() : null,
    cfg.ifsc_code ? String(cfg.ifsc_code).trim().toUpperCase() : null,
    cfg.branch_name ? String(cfg.branch_name).trim() : null,
    cfg.payment_instructions ? String(cfg.payment_instructions).trim() : null,
    String(cfg.verification_mode || 'MANUAL_ADMIN').trim()
  );
}

export function registerRoutes(app: Express): void {
  // ── Health & Setup Status ─────────────────────────────────────────────
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'CampusPulse API' });
  });

  app.get('/api/auth/setup-status', (_req, res) => {
    const adminRow = db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'ADMIN'").get() as {
      c: number;
    };
    const envPasscodeConfigured = Boolean((process.env.ADMIN_BOOTSTRAP_PASSCODE || '').trim());
    res.json({
      hasAdmin: adminRow.c > 0,
      envPasscodeConfigured,
    });
  });

  app.post('/api/auth/claim-admin', (req, res) => {
    try {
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

      const claimTx = db.transaction(() => {
        const existingAdmin = db
          .prepare("SELECT id FROM users WHERE role = 'ADMIN' LIMIT 1")
          .get() as { id: number } | undefined;
        if (existingAdmin) {
          return { conflict: true as const };
        }
        const existingEmail = db
          .prepare('SELECT id FROM users WHERE lower(email) = lower(?)')
          .get(cleanEmail) as { id: number } | undefined;
        if (existingEmail) {
          return { emailExists: true as const };
        }

        const pwHash = hashPassword(cleanPassword);
        const inserted = db
          .prepare(
            `
          INSERT INTO users (name, email, password_hash, role, organizer_approved, department, auth_provider, is_active, is_demo)
          VALUES (?, ?, ?, 'ADMIN', 1, 'Information Science & Engineering', 'local', 1, 0)
        `
          )
          .run(cleanName, cleanEmail, pwHash);

        const userId = Number(inserted.lastInsertRowid);
        const user = db
          .prepare(
            'SELECT id, name, email, role, organizer_approved, google_sub, avatar_url, usn, department, semester, phone, auth_provider, is_active FROM users WHERE id = ?'
          )
          .get(userId);
        return { user, userId };
      });

      const outcome = claimTx();
      if ('conflict' in outcome) {
        res.status(409).json({ error: 'Administrator account has already been claimed.' });
        return;
      }
      if ('emailExists' in outcome) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }

      const token = createSession(outcome.userId);
      writeAuditLog(
        { id: outcome.userId, name: cleanName, role: 'ADMIN' },
        'ADMIN_CLAIMED',
        'user',
        outcome.userId,
        'Initial administrator account claimed'
      );
      res.status(201).json({ token, user: outcome.user });
    } catch (err) {
      console.error('Claim admin error:', err);
      res.status(500).json({ error: 'Failed to claim administrator account.' });
    }
  });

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
      const user = upsertGoogleStudent(profile);
      const ticket = crypto.randomBytes(24).toString('hex');
      const expiresAt = new Date(Date.now() + 2 * 60 * 1000).toISOString();
      db.prepare('INSERT INTO oauth_tickets (ticket, user_id, expires_at) VALUES (?, ?, ?)').run(
        ticket,
        user.id,
        expiresAt
      );
      writeAuditLog(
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

  app.get(['/auth/google/callback', '/auth/google/callback/'], googleCallbackHandler);

  app.post('/api/auth/google/exchange', (req, res) => {
    const ticket = String(req.body?.ticket || '').trim();
    if (!ticket) {
      res.status(400).json({ error: 'Missing OAuth ticket.' });
      return;
    }
    const row = db
      .prepare('SELECT ticket, user_id, expires_at FROM oauth_tickets WHERE ticket = ?')
      .get(ticket) as { ticket: string; user_id: number; expires_at: string } | undefined;

    db.prepare('DELETE FROM oauth_tickets WHERE ticket = ? OR expires_at < ?').run(
      ticket,
      new Date().toISOString()
    );

    if (!row || row.expires_at <= new Date().toISOString()) {
      res.status(401).json({ error: 'OAuth sign-in ticket expired. Please try again.' });
      return;
    }

    const user = db
      .prepare(
        'SELECT id, name, email, role, organizer_approved, google_sub, avatar_url, usn, department, semester, phone, auth_provider, is_active FROM users WHERE id = ? AND is_active = 1'
      )
      .get(row.user_id);

    if (!user) {
      res.status(403).json({ error: 'User account is inactive.' });
      return;
    }

    const token = createSession(row.user_id);
    res.json({ token, user });
  });

  app.post('/api/auth/google/verify-id-token', async (req, res) => {
    try {
      const credential = String(req.body?.credential || '').trim();
      if (!credential) {
        res.status(400).json({ error: 'Missing Google ID token.' });
        return;
      }
      const profile = await verifyGoogleIdToken(credential);
      const user = upsertGoogleStudent(profile);
      if (user.is_active !== 1) {
        res.status(403).json({ error: 'Account is deactivated.' });
        return;
      }
      const token = createSession(user.id);
      writeAuditLog(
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
  });

  app.post('/api/auth/dev-student-signin', (req, res) => {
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

    let user = db
      .prepare(
        'SELECT id, name, email, role, organizer_approved, google_sub, avatar_url, usn, department, semester, phone, auth_provider, is_active FROM users WHERE lower(email) = lower(?)'
      )
      .get(cleanEmail) as { id: number; role: string; is_active: number } | undefined;

    if (user && user.role !== 'STUDENT') {
      res.status(403).json({ error: 'Development sign-in is restricted to student accounts.' });
      return;
    }

    if (!user) {
      const r = db
        .prepare(
          `
        INSERT INTO users (name, email, role, organizer_approved, auth_provider, is_active, is_demo)
        VALUES (?, ?, 'STUDENT', 1, 'demo', 1, 1)
      `
        )
        .run(cleanName, cleanEmail);
      user = db
        .prepare(
          'SELECT id, name, email, role, organizer_approved, google_sub, avatar_url, usn, department, semester, phone, auth_provider, is_active FROM users WHERE id = ?'
        )
        .get(Number(r.lastInsertRowid)) as { id: number; role: string; is_active: number };
    }

    const token = createSession(user.id);
    res.json({ token, user, devFallback: true });
  });

  // ── Standard Authentication & Profile ─────────────────────────────────
  app.post('/api/auth/register', (req, res) => {
    try {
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

      const existing = db
        .prepare('SELECT id FROM users WHERE lower(email) = lower(?)')
        .get(cleanEmail) as { id: number } | undefined;
      if (existing) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }

      const pwHash = hashPassword(cleanPassword);
      const inserted = db
        .prepare(
          `
        INSERT INTO users (name, email, password_hash, role, organizer_approved, usn, department, semester, phone, auth_provider, is_active, is_demo)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'local', 1, 0)
      `
        )
        .run(
          cleanName,
          cleanEmail,
          pwHash,
          requestedRole,
          organizerApproved,
          usn ? String(usn).trim().toUpperCase() : null,
          department ? String(department).trim() : null,
          semester ? String(semester).trim() : null,
          phone ? String(phone).trim() : null
        );

      const userId = Number(inserted.lastInsertRowid);
      const user = db
        .prepare(
          'SELECT id, name, email, role, organizer_approved, google_sub, avatar_url, usn, department, semester, phone, auth_provider, is_active FROM users WHERE id = ?'
        )
        .get(userId);

      const token = createSession(userId);
      createNotification(
        userId,
        'Welcome to CampusPulse',
        requestedRole === 'ORGANIZER'
          ? 'Your organizer request has been recorded and awaits administrator approval.'
          : 'Your BIET CampusPulse student account is active. Browse free and paid events to register.',
        'EVENT_UPDATE',
        null
      );
      res.status(201).json({ token, user });
    } catch (err) {
      console.error('Register error:', err);
      res.status(500).json({ error: 'Registration failed.' });
    }
  });

  app.post('/api/auth/login', (req, res) => {
    try {
      const { email, password } = req.body || {};
      const cleanEmail = String(email || '').trim().toLowerCase();
      const cleanPassword = String(password || '');

      if (!cleanEmail || !cleanPassword) {
        res.status(400).json({ error: 'Email and password are required.' });
        return;
      }

      const row = db
        .prepare(
          `
        SELECT id, name, email, password_hash, role, organizer_approved, google_sub, avatar_url,
               usn, department, semester, phone, auth_provider, is_active
        FROM users
        WHERE lower(email) = lower(?)
      `
        )
        .get(cleanEmail) as
        | {
            id: number;
            name: string;
            email: string;
            password_hash: string | null;
            role: 'ADMIN' | 'ORGANIZER' | 'STUDENT';
            organizer_approved: number;
            is_active: number;
          }
        | undefined;

      if (!row || !row.password_hash || !verifyPassword(cleanPassword, row.password_hash)) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }
      if (row.is_active !== 1) {
        res.status(403).json({ error: 'This account has been deactivated by an administrator.' });
        return;
      }

      const token = createSession(row.id);
      const { password_hash: _removed, ...safeUser } = row;
      res.json({ token, user: safeUser });
    } catch (err) {
      console.error('Login error:', err);
      res.status(500).json({ error: 'Sign-in failed.' });
    }
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
    if (req.sessionToken) {
      revokeSession(req.sessionToken);
    }
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.user });
  });

  app.patch('/api/auth/profile', requireAuth, (req: AuthenticatedRequest, res) => {
    const { name, usn, department, semester, phone } = req.body || {};
    const cleanName = String(name || req.user!.name).trim();
    if (cleanName.length < 2) {
      res.status(400).json({ error: 'Name must be at least 2 characters.' });
      return;
    }

    db.prepare(
      `
      UPDATE users
      SET name = ?, usn = ?, department = ?, semester = ?, phone = ?
      WHERE id = ?
    `
    ).run(
      cleanName,
      usn !== undefined ? String(usn).trim().toUpperCase() || null : req.user!.usn,
      department !== undefined ? String(department).trim() || null : req.user!.department,
      semester !== undefined ? String(semester).trim() || null : req.user!.semester,
      phone !== undefined ? String(phone).trim() || null : req.user!.phone,
      req.user!.id
    );

    const updated = db
      .prepare(
        'SELECT id, name, email, role, organizer_approved, google_sub, avatar_url, usn, department, semester, phone, auth_provider, is_active FROM users WHERE id = ?'
      )
      .get(req.user!.id);

    res.json({ user: updated });
  });

  // ── Public Platform Stats & Categories ────────────────────────────────
  app.get('/api/stats', (_req, res) => {
    syncEventDeadlinesAndCapacities();
    const totalEvents = (
      db.prepare("SELECT COUNT(*) as c FROM events WHERE approval_status = 'APPROVED'").get() as {
        c: number;
      }
    ).c;
    const freeEventsCount = (
      db
        .prepare(
          "SELECT COUNT(*) as c FROM events WHERE approval_status = 'APPROVED' AND event_type = 'FREE'"
        )
        .get() as { c: number }
    ).c;
    const paidEventsCount = (
      db
        .prepare(
          "SELECT COUNT(*) as c FROM events WHERE approval_status = 'APPROVED' AND event_type = 'PAID'"
        )
        .get() as { c: number }
    ).c;
    const registeredStudents = (
      db
        .prepare(
          "SELECT COUNT(DISTINCT user_id) as c FROM registrations WHERE status IN ('APPROVED', 'CONFIRMED')"
        )
        .get() as { c: number }
    ).c;
    const totalRegistrations = (
      db
        .prepare(
          "SELECT COUNT(*) as c FROM registrations WHERE status IN ('APPROVED', 'CONFIRMED')"
        )
        .get() as { c: number }
    ).c;
    const completedEvents = (
      db
        .prepare(
          "SELECT COUNT(*) as c FROM events WHERE approval_status = 'APPROVED' AND status = 'Completed'"
        )
        .get() as { c: number }
    ).c;
    const winnersAnnounced = (
      db
        .prepare("SELECT COUNT(*) as c FROM results WHERE status = 'PUBLISHED' AND position IN (1, 2, 3)")
        .get() as { c: number }
    ).c;

    res.json({
      totalEvents,
      freeEventsCount,
      paidEventsCount,
      registeredStudents,
      totalRegistrations,
      completedEvents,
      winnersAnnounced,
    });
  });

  app.get('/api/categories', (_req, res) => {
    const categories = db
      .prepare(
        `
      SELECT c.*, COUNT(CASE WHEN e.approval_status = 'APPROVED' THEN 1 END) as event_count
      FROM categories c
      LEFT JOIN events e ON e.category_id = c.id
      GROUP BY c.id
      ORDER BY c.id ASC
    `
      )
      .all();
    res.json({ categories });
  });

  // ── Events CRUD & Discovery (with live seat counts) ───────────────────
  app.get('/api/events', optionalAuth, (req: AuthenticatedRequest, res) => {
    syncEventDeadlinesAndCapacities();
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

    const where: string[] = [];
    const params: unknown[] = [];

    if (!includeAllApprovals) {
      where.push("e.approval_status = 'APPROVED'");
    } else if (req.user?.role === 'ORGANIZER') {
      where.push("(e.approval_status = 'APPROVED' OR e.organizer_id = ?)");
      params.push(req.user.id);
    }

    if (search) {
      where.push('(e.title LIKE ? OR e.description LIKE ? OR e.venue LIKE ?)');
      params.push(`%${search}%`, `%${search}%`, `%${search}%`);
    }
    if (category && category !== 'ALL') {
      where.push('(c.slug = ? OR c.name = ? OR CAST(c.id AS TEXT) = ?)');
      params.push(category, category, category);
    }
    if (status && status !== 'ALL') {
      where.push('e.status = ?');
      params.push(status);
    }
    if (eventType === 'FREE' || eventType === 'PAID') {
      where.push('e.event_type = ?');
      params.push(eventType);
    }
    if (venue) {
      where.push('e.venue LIKE ?');
      params.push(`%${venue}%`);
    }
    if (date) {
      where.push('e.event_date = ?');
      params.push(date);
    }
    if (featured) {
      where.push('e.is_featured = 1');
    }

    const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const nowIso = new Date().toISOString();

    const rows = db
      .prepare(
        `
      SELECT e.*,
        c.name as category_name,
        c.slug as category_slug,
        u.name as organizer_name,
        COALESCE(pc.upi_enabled, 0) as upi_enabled,
        COALESCE(pc.bank_enabled, 0) as bank_enabled,
        (SELECT COUNT(*) FROM registrations r WHERE r.event_id = e.id AND r.status IN ('APPROVED', 'CONFIRMED')) as confirmed_count,
        (SELECT COUNT(*) FROM seat_reservations sr WHERE sr.event_id = e.id AND sr.reservation_status = 'ACTIVE' AND sr.expiration_time > ?) as active_reservations_count,
        (SELECT COUNT(*) FROM registrations r WHERE r.event_id = e.id AND r.status = 'WAITLISTED') as waitlist_count,
        (SELECT ROUND(AVG(f.rating), 1) FROM feedback f WHERE f.event_id = e.id) as avg_rating,
        (SELECT COUNT(*) FROM feedback f WHERE f.event_id = e.id) as feedback_count
      FROM events e
      JOIN categories c ON c.id = e.category_id
      LEFT JOIN users u ON u.id = e.organizer_id
      LEFT JOIN event_payment_configs pc ON pc.event_id = e.id
      ${whereClause}
      ORDER BY e.event_date ASC, e.start_time ASC
    `
      )
      .all(nowIso, ...params) as Array<{
      max_participants: number;
      unlimited_capacity: number;
      event_type: 'FREE' | 'PAID';
      confirmed_count: number;
      active_reservations_count: number;
      waitlist_count: number;
    }>;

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
  });

  app.get('/api/events/:id', optionalAuth, (req: AuthenticatedRequest, res) => {
    syncEventDeadlinesAndCapacities();
    const eventId = Number(req.params.id);
    const nowIso = new Date().toISOString();
    const eventRow = db
      .prepare(
        `
      SELECT e.*,
        c.name as category_name,
        c.slug as category_slug,
        u.name as organizer_name,
        COALESCE(pc.upi_enabled, 0) as upi_enabled,
        COALESCE(pc.bank_enabled, 0) as bank_enabled,
        (SELECT COUNT(*) FROM registrations r WHERE r.event_id = e.id AND r.status IN ('APPROVED', 'CONFIRMED')) as confirmed_count,
        (SELECT COUNT(*) FROM seat_reservations sr WHERE sr.event_id = e.id AND sr.reservation_status = 'ACTIVE' AND sr.expiration_time > ?) as active_reservations_count,
        (SELECT COUNT(*) FROM registrations r WHERE r.event_id = e.id AND r.status = 'WAITLISTED') as waitlist_count
      FROM events e
      JOIN categories c ON c.id = e.category_id
      LEFT JOIN users u ON u.id = e.organizer_id
      LEFT JOIN event_payment_configs pc ON pc.event_id = e.id
      WHERE e.id = ?
    `
      )
      .get(nowIso, eventId) as
      | {
          id: number;
          approval_status: string;
          organizer_id: number;
          max_participants: number;
          unlimited_capacity: number;
          event_type: 'FREE' | 'PAID';
          confirmed_count: number;
          active_reservations_count: number;
          waitlist_count: number;
        }
      | undefined;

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

    const publishedResults = db
      .prepare(
        `
      SELECT id, student_name, department, team_name, score, position, achievement, is_demo,
             substr(usn, 1, 5) || '••' || substr(usn, -3) as masked_usn
      FROM results
      WHERE event_id = ? AND status = 'PUBLISHED'
      ORDER BY CASE WHEN position > 0 THEN position ELSE 999 END ASC, score DESC
    `
      )
      .all(eventId);

    const reviews = db
      .prepare(
        `
      SELECT f.id, f.rating, f.organization_rating, f.comments, f.suggestions, f.created_at,
             u.name as reviewer_name, u.department as reviewer_department
      FROM feedback f
      JOIN users u ON u.id = f.user_id
      WHERE f.event_id = ?
      ORDER BY f.created_at DESC
    `
      )
      .all(eventId);

    let myRegistration: Record<string, unknown> | null = null;
    let myReservation: Record<string, unknown> | null = null;
    let myLatestPayment: Record<string, unknown> | null = null;

    if (req.user) {
      myRegistration =
        (db
          .prepare(
            "SELECT * FROM registrations WHERE event_id = ? AND user_id = ? AND status != 'CANCELLED' ORDER BY id DESC LIMIT 1"
          )
          .get(eventId, req.user.id) as Record<string, unknown> | undefined) || null;

      if (myRegistration) {
        myReservation =
          (db
            .prepare(
              "SELECT * FROM seat_reservations WHERE registration_id = ? AND reservation_status = 'ACTIVE' ORDER BY id DESC LIMIT 1"
            )
            .get(myRegistration.id) as Record<string, unknown> | undefined) || null;

        myLatestPayment =
          (db
            .prepare(
              'SELECT * FROM payments WHERE registration_id = ? ORDER BY id DESC LIMIT 1'
            )
            .get(myRegistration.id) as Record<string, unknown> | undefined) || null;
      }
    }

    res.json({
      event,
      publishedResults,
      reviews,
      myRegistration,
      myReservation,
      myLatestPayment,
    });
  });

  // Participant-facing payment details (protected: authenticated users or Admin/Organizer)
  app.get('/api/events/:id/payment-config', requireAuth, (req: AuthenticatedRequest, res) => {
    const eventId = Number(req.params.id);
    const ev = db
      .prepare('SELECT id, title, event_type, registration_fee, organizer_id FROM events WHERE id = ?')
      .get(eventId) as
      | {
          id: number;
          title: string;
          event_type: 'FREE' | 'PAID';
          registration_fee: number;
          organizer_id: number | null;
        }
      | undefined;

    if (!ev) {
      res.status(404).json({ error: 'Event not found.' });
      return;
    }
    if (ev.event_type !== 'PAID') {
      res.json({ event_type: 'FREE', paymentConfig: null });
      return;
    }

    const cfg = db
      .prepare('SELECT * FROM event_payment_configs WHERE event_id = ?')
      .get(eventId) as
      | {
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
        }
      | undefined;

    if (!cfg) {
      res.json({ event_type: 'PAID', paymentConfig: null });
      return;
    }

    const upiUri =
      cfg.upi_enabled && cfg.upi_id
        ? `upi://pay?pa=${encodeURIComponent(cfg.upi_id)}&pn=${encodeURIComponent(
            cfg.upi_recipient_name || 'BIET CampusPulse'
          )}&am=${ev.registration_fee.toFixed(2)}&cu=INR&tn=${encodeURIComponent(
            `CampusPulse ${ev.title.slice(0, 32)}`
          )}`
        : null;

    res.json({
      event_type: 'PAID',
      paymentConfig: {
        ...cfg,
        upi_uri: upiUri,
        registration_fee: ev.registration_fee,
        event_title: ev.title,
      },
    });
  });

  app.post('/api/events', requireAuth, requireRole('ADMIN', 'ORGANIZER'), (req: AuthenticatedRequest, res) => {
    try {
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

      const createTx = db.transaction(() => {
        const r = db
          .prepare(
            `
          INSERT INTO events (
            title, slug, description, image_url, category_id, organizer_id,
            event_date, start_time, end_time, venue,
            registration_open_date, registration_deadline, max_participants, unlimited_capacity,
            event_type, reservation_minutes, waitlist_enabled,
            participation_type, min_team_size, max_team_size,
            eligibility, rules, contact_info, registration_fee,
            status, approval_status, is_featured, is_demo
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
        `
          )
          .run(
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
            isFeatured
          );
        const newId = Number(r.lastInsertRowid);
        if (eventType === 'PAID') {
          upsertEventPaymentConfig(newId, b.payment_config);
        }
        return newId;
      });

      const createdId = createTx();
      const event = db.prepare('SELECT * FROM events WHERE id = ?').get(createdId);
      writeAuditLog(
        req.user!,
        'EVENT_CREATED',
        'event',
        createdId,
        `${title} [${eventType}] (${approvalStatus})`
      );
      res.status(201).json({ event });
    } catch (err) {
      console.error('Create event error:', err);
      res.status(500).json({ error: 'Failed to create event.' });
    }
  });

  app.put('/api/events/:id', requireAuth, requireRole('ADMIN', 'ORGANIZER'), (req: AuthenticatedRequest, res) => {
    const eventId = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM events WHERE id = ?').get(eventId) as
      | {
          id: number;
          organizer_id: number;
          title: string;
          event_date: string;
          venue: string;
          event_type: 'FREE' | 'PAID';
          registration_fee: number;
          unlimited_capacity: number;
        }
      | undefined;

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

    db.prepare(
      `
      UPDATE events SET
        title = ?,
        description = COALESCE(?, description),
        image_url = COALESCE(?, image_url),
        category_id = COALESCE(?, category_id),
        event_date = ?,
        start_time = COALESCE(?, start_time),
        end_time = COALESCE(?, end_time),
        venue = ?,
        registration_open_date = COALESCE(?, registration_open_date),
        registration_deadline = COALESCE(?, registration_deadline),
        max_participants = COALESCE(?, max_participants),
        unlimited_capacity = ?,
        event_type = ?,
        reservation_minutes = COALESCE(?, reservation_minutes),
        waitlist_enabled = COALESCE(?, waitlist_enabled),
        participation_type = COALESCE(?, participation_type),
        min_team_size = COALESCE(?, min_team_size),
        max_team_size = COALESCE(?, max_team_size),
        eligibility = COALESCE(?, eligibility),
        rules = COALESCE(?, rules),
        contact_info = COALESCE(?, contact_info),
        registration_fee = ?,
        status = COALESCE(?, status),
        is_featured = COALESCE(?, is_featured),
        updated_at = datetime('now')
      WHERE id = ?
    `
    ).run(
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
      eventId
    );

    if (nextEventType === 'PAID' && b.payment_config) {
      upsertEventPaymentConfig(eventId, b.payment_config);
    }

    if (eventDate !== existing.event_date || venue !== existing.venue) {
      const regs = db
        .prepare(
          "SELECT DISTINCT user_id FROM registrations WHERE event_id = ? AND status IN ('PENDING', 'APPROVED', 'CONFIRMED')"
        )
        .all(eventId) as { user_id: number }[];
      for (const r of regs) {
        createNotification(
          r.user_id,
          `Event Update: ${title}`,
          `Schedule or venue updated: ${eventDate} at ${venue}.`,
          'EVENT_UPDATE',
          eventId
        );
      }
    }

    writeAuditLog(req.user!, 'EVENT_UPDATED', 'event', eventId, title);
    const updated = db.prepare('SELECT * FROM events WHERE id = ?').get(eventId);
    res.json({ event: updated });
  });

  app.delete('/api/events/:id', requireAuth, requireRole('ADMIN', 'ORGANIZER'), (req: AuthenticatedRequest, res) => {
    const eventId = Number(req.params.id);
    const existing = db.prepare('SELECT id, organizer_id, title FROM events WHERE id = ?').get(eventId) as
      | { id: number; organizer_id: number; title: string }
      | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Event not found.' });
      return;
    }
    if (req.user!.role !== 'ADMIN' && existing.organizer_id !== req.user!.id) {
      res.status(403).json({ error: 'You can only delete events you created.' });
      return;
    }

    db.prepare('DELETE FROM events WHERE id = ?').run(eventId);
    writeAuditLog(req.user!, 'EVENT_DELETED', 'event', eventId, existing.title);
    res.json({ ok: true });
  });

  app.patch('/api/events/:id/approval', requireAuth, requireRole('ADMIN'), (req: AuthenticatedRequest, res) => {
    const eventId = Number(req.params.id);
    const approval = req.body?.approval_status;
    if (!['APPROVED', 'REJECTED', 'PENDING'].includes(approval)) {
      res.status(400).json({ error: 'Invalid approval status.' });
      return;
    }
    const ev = db.prepare('SELECT id, title, organizer_id FROM events WHERE id = ?').get(eventId) as
      | { id: number; title: string; organizer_id: number | null }
      | undefined;
    if (!ev) {
      res.status(404).json({ error: 'Event not found.' });
      return;
    }
    db.prepare("UPDATE events SET approval_status = ?, updated_at = datetime('now') WHERE id = ?").run(
      approval,
      eventId
    );
    if (ev.organizer_id) {
      createNotification(
        ev.organizer_id,
        `Event ${approval}: ${ev.title}`,
        `Administrator set approval status to ${approval}.`,
        approval === 'APPROVED' ? 'APPROVAL' : 'REJECTION',
        eventId
      );
    }
    writeAuditLog(req.user!, `EVENT_${approval}`, 'event', eventId, ev.title);
    res.json({ ok: true, approval_status: approval });
  });

  // ── Student Event Registration + Atomic Seat Reservations ─────────────
  app.post('/api/events/:id/register', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const eventId = Number(req.params.id);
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

      const atomicRegisterTx = db.transaction(() => {
        releaseExpiredSeatReservations();

        const event = db
          .prepare("SELECT * FROM events WHERE id = ? AND approval_status = 'APPROVED'")
          .get(eventId) as
          | {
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
            }
          | undefined;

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

        const duplicate = db
          .prepare(
            "SELECT id, status, payment_status FROM registrations WHERE event_id = ? AND user_id = ? AND status NOT IN ('CANCELLED', 'REJECTED')"
          )
          .get(eventId, req.user!.id) as
          | { id: number; status: string; payment_status: string }
          | undefined;
        if (duplicate) {
          return { status: 409 as const, error: 'You are already registered or have an active reservation for this event.' };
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

        const seatStats = getEventSeatStats(eventId)!;
        const isSoldOut = seatStats.available_seats !== null && seatStats.available_seats <= 0;
        if (isSoldOut) {
          return {
            status: 409 as const,
            soldOut: true,
            waitlistEnabled: event.waitlist_enabled === 1,
            error: 'All available seats are currently filled or reserved.',
          };
        }

        db.prepare(
          `
          UPDATE users
          SET usn = COALESCE(NULLIF(?, ''), usn),
              department = COALESCE(NULLIF(?, ''), department),
              semester = COALESCE(NULLIF(?, ''), semester),
              phone = COALESCE(NULLIF(?, ''), phone)
          WHERE id = ?
        `
        ).run(usn, department, semester, phone, req.user!.id);

        const regCode = `CP-2026-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        const qrSecret = crypto.randomBytes(16).toString('hex');
        const isPaid = event.event_type === 'PAID';
        const initialRegStatus = isPaid ? 'PENDING' : 'CONFIRMED';
        const initialPayStatus = isPaid ? 'PENDING_PAYMENT' : 'NOT_REQUIRED';

        const ins = db
          .prepare(
            `
          INSERT INTO registrations (
            registration_code, qr_secret, event_id, user_id,
            student_name, usn, email, department, semester, phone,
            participation_mode, team_name, team_leader, team_size, status, payment_status, is_demo
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
        `
          )
          .run(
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
            initialPayStatus
          );
        const regId = Number(ins.lastInsertRowid);

        if (mode === 'TEAM' && membersInput.length > 0) {
          const insertMember = db.prepare(
            'INSERT INTO team_members (registration_id, member_name, member_usn, member_email, member_department) VALUES (?, ?, ?, ?, ?)'
          );
          for (const m of membersInput) {
            if (m.member_name && m.member_usn) {
              insertMember.run(
                regId,
                String(m.member_name).trim(),
                String(m.member_usn).trim().toUpperCase(),
                m.member_email ? String(m.member_email).trim() : null,
                m.member_department ? String(m.member_department).trim() : null
              );
            }
          }
        }

        let reservation: Record<string, unknown> | null = null;
        if (isPaid) {
          const mins = event.reservation_minutes || 15;
          const expIso = new Date(Date.now() + mins * 60 * 1000).toISOString();
          const resIns = db
            .prepare(
              `
            INSERT INTO seat_reservations (event_id, user_id, registration_id, seats_reserved, expiration_time, reservation_status)
            VALUES (?, ?, ?, 1, ?, 'ACTIVE')
          `
            )
            .run(eventId, req.user!.id, regId, expIso);
          reservation = db
            .prepare('SELECT * FROM seat_reservations WHERE id = ?')
            .get(Number(resIns.lastInsertRowid)) as Record<string, unknown>;
        }

        return {
          status: 201 as const,
          regId,
          regCode,
          isPaid,
          event,
          reservation,
        };
      });

      // Use immediate lock so two concurrent students cannot reserve the final seat simultaneously
      const outcome = atomicRegisterTx.immediate();
      if (outcome.status !== 201) {
        res.status(outcome.status).json(outcome);
        return;
      }

      syncEventDeadlinesAndCapacities();

      if (!outcome.isPaid) {
        createNotification(
          req.user!.id,
          `Registration Confirmed: ${outcome.event.title}`,
          `Ticket ID ${outcome.regCode} has been generated. Show your QR pass at the venue check-in desk.`,
          'REGISTRATION',
          eventId
        );
      } else {
        createNotification(
          req.user!.id,
          `Seat Reserved: ${outcome.event.title}`,
          `Seat temporarily reserved for ${outcome.event.reservation_minutes} minutes. Complete UPI or Bank Transfer and submit your UTR & proof to confirm.`,
          'REGISTRATION',
          eventId
        );
      }

      if (outcome.event.organizer_id) {
        createNotification(
          outcome.event.organizer_id,
          `New Registration: ${outcome.event.title}`,
          `${studentName} (${usn}) initiated registration (${outcome.regCode}).`,
          'REGISTRATION',
          eventId
        );
      }

      writeAuditLog(
        req.user!,
        outcome.isPaid ? 'SEAT_RESERVED_PENDING_PAYMENT' : 'EVENT_REGISTERED',
        'registration',
        outcome.regId,
        `${outcome.event.title} (${outcome.regCode})`
      );

      const registration = db.prepare('SELECT * FROM registrations WHERE id = ?').get(outcome.regId);
      const teamMembers = db
        .prepare('SELECT * FROM team_members WHERE registration_id = ?')
        .all(outcome.regId);

      res.status(201).json({
        registration,
        teamMembers,
        reservation: outcome.reservation,
        event: outcome.event,
      });
    } catch (err) {
      console.error('Event register error:', err);
      res.status(500).json({ error: 'Registration failed.' });
    }
  });

  app.post('/api/events/:id/waitlist', requireAuth, (req: AuthenticatedRequest, res) => {
    const eventId = Number(req.params.id);
    const ev = db
      .prepare("SELECT * FROM events WHERE id = ? AND approval_status = 'APPROVED'")
      .get(eventId) as { id: number; title: string; waitlist_enabled: number } | undefined;
    if (!ev || ev.waitlist_enabled !== 1) {
      res.status(400).json({ error: 'Waiting list is not available for this event.' });
      return;
    }

    const existing = db
      .prepare(
        "SELECT id, status FROM registrations WHERE event_id = ? AND user_id = ? AND status NOT IN ('CANCELLED', 'REJECTED')"
      )
      .get(eventId, req.user!.id);
    if (existing) {
      res.status(409).json({ error: 'You already have an active or waitlisted registration for this event.' });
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

    const ins = db
      .prepare(
        `
      INSERT INTO registrations (
        registration_code, qr_secret, event_id, user_id,
        student_name, usn, email, department, semester, phone,
        participation_mode, team_size, status, payment_status, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'INDIVIDUAL', 1, 'WAITLISTED', 'NOT_REQUIRED', 0)
    `
      )
      .run(code, secret, eventId, req.user!.id, studentName, usn, req.user!.email, dept, sem, phone);

    createNotification(
      req.user!.id,
      `Waitlisted: ${ev.title}`,
      `You have been added to the waiting list (${code}). You will be notified if a seat opens up.`,
      'EVENT_UPDATE',
      eventId
    );
    res.status(201).json({ ok: true, id: Number(ins.lastInsertRowid), registration_code: code });
  });

  app.get('/api/registrations/my', requireAuth, (req: AuthenticatedRequest, res) => {
    releaseExpiredSeatReservations();
    const regs = db
      .prepare(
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
        (SELECT COUNT(*) FROM feedback f WHERE f.event_id = r.event_id AND f.user_id = r.user_id) as has_feedback,
        (SELECT certificate_code FROM certificates cert WHERE cert.registration_id = r.id LIMIT 1) as certificate_code,
        (SELECT expiration_time FROM seat_reservations sr WHERE sr.registration_id = r.id AND sr.reservation_status = 'ACTIVE' ORDER BY sr.id DESC LIMIT 1) as reservation_expires_at,
        (SELECT rejection_reason FROM payments p WHERE p.registration_id = r.id ORDER BY p.id DESC LIMIT 1) as latest_rejection_reason
      FROM registrations r
      JOIN events e ON e.id = r.event_id
      JOIN categories c ON c.id = e.category_id
      WHERE r.user_id = ?
      ORDER BY r.created_at DESC
    `
      )
      .all(req.user!.id) as Array<{ id: number }>;

    const memberStmt = db.prepare('SELECT * FROM team_members WHERE registration_id = ?');
    const enriched = regs.map((r) => ({
      ...r,
      team_members: memberStmt.all(r.id),
    }));

    res.json({ registrations: enriched });
  });

  app.post('/api/registrations/:id/cancel', requireAuth, (req: AuthenticatedRequest, res) => {
    const regId = Number(req.params.id);
    const reg = db
      .prepare(
        `
      SELECT r.*, e.title as event_title, e.status as event_status
      FROM registrations r
      JOIN events e ON e.id = r.event_id
      WHERE r.id = ?
    `
      )
      .get(regId) as
      | {
          id: number;
          user_id: number;
          event_id: number;
          registration_code: string;
          event_title: string;
          event_status: string;
          attendance_marked: number;
        }
      | undefined;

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

    const cancelTx = db.transaction(() => {
      db.prepare("UPDATE registrations SET status = 'CANCELLED' WHERE id = ?").run(regId);
      db.prepare(
        "UPDATE seat_reservations SET reservation_status = 'RELEASED' WHERE registration_id = ? AND reservation_status IN ('ACTIVE', 'CONFIRMED')"
      ).run(regId);
    });
    cancelTx();

    createNotification(
      reg.user_id,
      `Registration Cancelled: ${reg.event_title}`,
      `Your registration (${reg.registration_code}) has been cancelled and any reserved seat released.`,
      'EVENT_UPDATE',
      reg.event_id
    );
    writeAuditLog(req.user!, 'REGISTRATION_CANCELLED', 'registration', regId, reg.registration_code);
    res.json({ ok: true });
  });

  // ── Payments Submission, History & Proof Access ───────────────────────
  app.post('/api/payments/submit', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      releaseExpiredSeatReservations();
      const b = req.body || {};
      const registrationId = Number(b.registration_id);
      const method = b.payment_method === 'BANK_TRANSFER' ? 'BANK_TRANSFER' : 'UPI';
      const amount = Number(b.amount);
      const utr = String(b.transaction_reference || '').trim();
      const proofDataUrl = String(b.proof_data_url || '').trim();

      if (!registrationId || utr.length < 6) {
        res.status(400).json({ error: 'Valid registration and UTR / transaction reference (min 6 chars) are required.' });
        return;
      }
      if (!proofDataUrl) {
        res.status(400).json({ error: 'Please upload a payment screenshot proof (PNG, JPG, or WebP).' });
        return;
      }

      const reg = db
        .prepare(
          `
        SELECT r.*, e.title as event_title, e.event_type, e.registration_fee
        FROM registrations r
        JOIN events e ON e.id = r.event_id
        WHERE r.id = ?
      `
        )
        .get(registrationId) as
        | {
            id: number;
            user_id: number;
            event_id: number;
            registration_code: string;
            status: string;
            payment_status: string;
            event_title: string;
            event_type: string;
            registration_fee: number;
          }
        | undefined;

      if (!reg) {
        res.status(404).json({ error: 'Registration record not found.' });
        return;
      }
      if (reg.user_id !== req.user!.id) {
        res.status(403).json({ error: 'You can only submit payment for your own registration.' });
        return;
      }
      if (reg.event_type !== 'PAID') {
        res.status(400).json({ error: 'This is a free event; payment is not required.' });
        return;
      }
      if (reg.status === 'CANCELLED' || reg.status === 'REJECTED') {
        res.status(400).json({ error: 'Your seat reservation expired or was cancelled. Please reserve again.' });
        return;
      }
      if (reg.payment_status === 'VERIFIED') {
        res.status(409).json({ error: 'Payment for this registration is already verified.' });
        return;
      }
      if (reg.payment_status === 'SUBMITTED') {
        res.status(409).json({ error: 'A payment proof is already awaiting administrator verification.' });
        return;
      }
      if (Math.abs(amount - reg.registration_fee) > 0.01) {
        res.status(400).json({
          error: `Entered amount (Rs. ${amount}) must match the exact event fee (Rs. ${reg.registration_fee}).`,
        });
        return;
      }

      const duplicateUtr = db
        .prepare(
          "SELECT id FROM payments WHERE lower(transaction_reference) = lower(?) AND verification_status IN ('SUBMITTED', 'VERIFIED')"
        )
        .get(utr);
      if (duplicateUtr) {
        res.status(409).json({ error: 'This UTR / transaction reference has already been submitted.' });
        return;
      }

      const savedProof = validateAndSaveProofImage(proofDataUrl);

      const submitTx = db.transaction(() => {
        const ins = db
          .prepare(
            `
          INSERT INTO payments (
            registration_id, event_id, user_id, payment_method, amount,
            transaction_reference, proof_filename, proof_mime, verification_status, is_demo
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'SUBMITTED', 0)
        `
          )
          .run(
            reg.id,
            reg.event_id,
            req.user!.id,
            method,
            amount,
            utr,
            savedProof.filename,
            savedProof.mime
          );

        db.prepare("UPDATE registrations SET payment_status = 'SUBMITTED' WHERE id = ?").run(reg.id);

        // Hold reservation safely while Admin reviews (extend expiration by 72h during manual review)
        const reviewHoldIso = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();
        const activeRes = db
          .prepare(
            "SELECT id FROM seat_reservations WHERE registration_id = ? AND reservation_status = 'ACTIVE'"
          )
          .get(reg.id) as { id: number } | undefined;
        if (activeRes) {
          db.prepare('UPDATE seat_reservations SET expiration_time = ? WHERE id = ?').run(
            reviewHoldIso,
            activeRes.id
          );
        } else {
          db.prepare(
            "INSERT INTO seat_reservations (event_id, user_id, registration_id, seats_reserved, expiration_time, reservation_status) VALUES (?, ?, ?, 1, ?, 'ACTIVE')"
          ).run(reg.event_id, req.user!.id, reg.id, reviewHoldIso);
        }

        return Number(ins.lastInsertRowid);
      });

      const paymentId = submitTx();
      createNotification(
        req.user!.id,
        `Payment Submitted for Verification: ${reg.event_title}`,
        `UTR ${utr} (Rs. ${amount}) received. Your seat remains held until an administrator verifies your payment.`,
        'REGISTRATION',
        reg.event_id
      );
      writeAuditLog(
        req.user!,
        'PAYMENT_SUBMITTED',
        'payment',
        paymentId,
        `${reg.registration_code} · ${method} · UTR ${utr} · Rs. ${amount}`
      );

      const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
      res.status(201).json({ payment });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Payment submission failed.';
      res.status(400).json({ error: msg });
    }
  });

  app.get('/api/payments/my', requireAuth, (req: AuthenticatedRequest, res) => {
    const payments = db
      .prepare(
        `
      SELECT p.*, e.title as event_title, e.event_date, e.venue,
             r.registration_code, r.status as registration_status, r.student_name, r.usn, r.department
      FROM payments p
      JOIN events e ON e.id = p.event_id
      JOIN registrations r ON r.id = p.registration_id
      WHERE p.user_id = ?
      ORDER BY p.submitted_at DESC
    `
      )
      .all(req.user!.id);
    res.json({ payments });
  });

  app.get('/api/payments/:id/proof', requireAuth, (req: AuthenticatedRequest, res) => {
    const paymentId = Number(req.params.id);
    const p = db
      .prepare('SELECT id, user_id, proof_filename, proof_mime FROM payments WHERE id = ?')
      .get(paymentId) as
      | { id: number; user_id: number; proof_filename: string | null; proof_mime: string | null }
      | undefined;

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
  });

  // ── Admin Payment Verification Dashboard ──────────────────────────────
  app.get('/api/admin/payments', requireAuth, requireRole('ADMIN'), (req, res) => {
    const statusFilter = String(req.query.status || '').trim();
    const eventId = req.query.eventId ? Number(req.query.eventId) : null;
    const where: string[] = [];
    const params: unknown[] = [];

    if (statusFilter && statusFilter !== 'ALL') {
      where.push('p.verification_status = ?');
      params.push(statusFilter);
    }
    if (eventId) {
      where.push('p.event_id = ?');
      params.push(eventId);
    }

    const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const payments = db
      .prepare(
        `
      SELECT p.*,
        r.registration_code, r.student_name, r.email as student_email, r.usn, r.department, r.status as registration_status,
        e.title as event_title, e.event_date,
        v.name as verified_by_name
      FROM payments p
      JOIN registrations r ON r.id = p.registration_id
      JOIN events e ON e.id = p.event_id
      LEFT JOIN users v ON v.id = p.verified_by
      ${whereClause}
      ORDER BY p.submitted_at DESC
    `
      )
      .all(...params);

    res.json({ payments });
  });

  app.patch('/api/admin/payments/:id/verify', requireAuth, requireRole('ADMIN'), (req: AuthenticatedRequest, res) => {
    const paymentId = Number(req.params.id);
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

    const p = db
      .prepare(
        `
      SELECT p.*, r.registration_code, r.student_name, e.title as event_title
      FROM payments p
      JOIN registrations r ON r.id = p.registration_id
      JOIN events e ON e.id = p.event_id
      WHERE p.id = ?
    `
      )
      .get(paymentId) as
      | {
          id: number;
          registration_id: number;
          event_id: number;
          user_id: number;
          amount: number;
          transaction_reference: string;
          registration_code: string;
          student_name: string;
          event_title: string;
        }
      | undefined;

    if (!p) {
      res.status(404).json({ error: 'Payment record not found.' });
      return;
    }

    const verifyTx = db.transaction(() => {
      db.prepare(
        `
        UPDATE payments
        SET verification_status = ?,
            verified_by = ?,
            verified_at = datetime('now'),
            rejection_reason = ?,
            admin_notes = ?
        WHERE id = ?
      `
      ).run(
        nextStatus,
        req.user!.id,
        nextStatus === 'REJECTED' ? rejectionReason : null,
        adminNotes || null,
        paymentId
      );

      if (nextStatus === 'VERIFIED') {
        db.prepare(
          "UPDATE registrations SET status = 'CONFIRMED', payment_status = 'VERIFIED' WHERE id = ?"
        ).run(p.registration_id);
        db.prepare(
          "UPDATE seat_reservations SET reservation_status = 'CONFIRMED' WHERE registration_id = ? AND reservation_status = 'ACTIVE'"
        ).run(p.registration_id);
      } else if (nextStatus === 'REJECTED') {
        db.prepare(
          "UPDATE registrations SET status = 'PENDING', payment_status = 'REJECTED' WHERE id = ?"
        ).run(p.registration_id);
        db.prepare(
          "UPDATE seat_reservations SET reservation_status = 'RELEASED' WHERE registration_id = ? AND reservation_status = 'ACTIVE'"
        ).run(p.registration_id);
      } else if (nextStatus === 'REFUNDED') {
        db.prepare(
          "UPDATE registrations SET status = 'CANCELLED', payment_status = 'REFUNDED' WHERE id = ?"
        ).run(p.registration_id);
        db.prepare(
          "UPDATE seat_reservations SET reservation_status = 'RELEASED' WHERE registration_id = ?"
        ).run(p.registration_id);
      }
    });

    verifyTx();
    syncEventDeadlinesAndCapacities();

    if (nextStatus === 'VERIFIED') {
      createNotification(
        p.user_id,
        `Payment Verified & Ticket Confirmed: ${p.event_title}`,
        `Your payment (UTR ${p.transaction_reference}, Rs. ${p.amount}) is verified. Ticket ${p.registration_code} QR pass is now active.`,
        'APPROVAL',
        p.event_id
      );
    } else if (nextStatus === 'REJECTED') {
      createNotification(
        p.user_id,
        `Payment Rejected: ${p.event_title}`,
        `Reason: ${rejectionReason}. Please resubmit valid UTR and screenshot proof from the event page.`,
        'REJECTION',
        p.event_id
      );
    } else {
      createNotification(
        p.user_id,
        `Payment Refunded: ${p.event_title}`,
        `Your payment (Rs. ${p.amount}) was marked as Refunded.`,
        'EVENT_UPDATE',
        p.event_id
      );
    }

    writeAuditLog(
      req.user!,
      `PAYMENT_${nextStatus}`,
      'payment',
      paymentId,
      `${p.registration_code} (${p.student_name}) · UTR ${p.transaction_reference}`
    );
    res.json({ ok: true });
  });

  // ── Organizer & Admin Registration + QR Attendance ────────────────────
  app.get(
    '/api/events/:id/registrations',
    requireAuth,
    requireRole('ADMIN', 'ORGANIZER'),
    (req: AuthenticatedRequest, res) => {
      const eventId = Number(req.params.id);
      const ev = db.prepare('SELECT id, organizer_id FROM events WHERE id = ?').get(eventId) as
        | { id: number; organizer_id: number | null }
        | undefined;
      if (!ev) {
        res.status(404).json({ error: 'Event not found.' });
        return;
      }
      if (req.user!.role !== 'ADMIN' && ev.organizer_id !== req.user!.id) {
        res.status(403).json({ error: 'You can only view registrations for your own events.' });
        return;
      }

      const regs = db
        .prepare('SELECT * FROM registrations WHERE event_id = ? ORDER BY created_at DESC')
        .all(eventId) as Array<{ id: number }>;
      const memberStmt = db.prepare('SELECT * FROM team_members WHERE registration_id = ?');
      const enriched = regs.map((r) => ({ ...r, team_members: memberStmt.all(r.id) }));
      res.json({ registrations: enriched });
    }
  );

  app.patch(
    '/api/registrations/:id/status',
    requireAuth,
    requireRole('ADMIN', 'ORGANIZER'),
    (req: AuthenticatedRequest, res) => {
      const regId = Number(req.params.id);
      const status = req.body?.status;
      if (!['PENDING', 'APPROVED', 'CONFIRMED', 'REJECTED', 'CANCELLED'].includes(status)) {
        res.status(400).json({ error: 'Invalid registration status.' });
        return;
      }

      const reg = db
        .prepare(
          `
        SELECT r.*, e.title as event_title, e.organizer_id, e.event_type
        FROM registrations r
        JOIN events e ON e.id = r.event_id
        WHERE r.id = ?
      `
        )
        .get(regId) as
        | {
            id: number;
            user_id: number;
            event_id: number;
            registration_code: string;
            event_title: string;
            organizer_id: number | null;
            event_type: string;
            payment_status: string;
          }
        | undefined;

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
        res.status(403).json({ error: 'Paid registrations can only be confirmed after Admin payment verification.' });
        return;
      }

      db.prepare('UPDATE registrations SET status = ? WHERE id = ?').run(status, regId);
      if (status === 'REJECTED' || status === 'CANCELLED') {
        db.prepare(
          "UPDATE seat_reservations SET reservation_status = 'RELEASED' WHERE registration_id = ?"
        ).run(regId);
      }

      createNotification(
        reg.user_id,
        `Registration ${status}: ${reg.event_title}`,
        `Your registration (${reg.registration_code}) is now marked as ${status}.`,
        status === 'REJECTED' ? 'REJECTION' : 'APPROVAL',
        reg.event_id
      );
      writeAuditLog(
        req.user!,
        `REGISTRATION_${status}`,
        'registration',
        regId,
        reg.registration_code
      );
      res.json({ ok: true, status });
    }
  );

  app.post(
    '/api/attendance/verify-qr',
    requireAuth,
    requireRole('ADMIN', 'ORGANIZER'),
    (req: AuthenticatedRequest, res) => {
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

      const reg = db
        .prepare(
          `
        SELECT r.*, e.title as event_title, e.organizer_id, e.event_date, e.venue, e.event_type
        FROM registrations r
        JOIN events e ON e.id = r.event_id
        WHERE r.registration_code = ?
      `
        )
        .get(regCode) as
        | {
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
          }
        | undefined;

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
      db.prepare(
        'UPDATE registrations SET attendance_marked = 1, attendance_marked_at = ?, attendance_marked_by = ? WHERE id = ?'
      ).run(now, req.user!.id, reg.id);

      writeAuditLog(
        req.user!,
        'ATTENDANCE_MARKED',
        'registration',
        reg.id,
        `${reg.registration_code} (${reg.student_name})`
      );

      const updated = db.prepare('SELECT * FROM registrations WHERE id = ?').get(reg.id) as Record<
        string,
        unknown
      >;
      res.json({
        ok: true,
        message: `Verified & checked in ${reg.student_name} (${reg.usn}).`,
        registration: { ...updated, event_title: reg.event_title },
      });
    }
  );

  app.get(
    '/api/events/:id/attendance',
    requireAuth,
    requireRole('ADMIN', 'ORGANIZER'),
    (req: AuthenticatedRequest, res) => {
      const eventId = Number(req.params.id);
      const ev = db.prepare('SELECT id, title, organizer_id FROM events WHERE id = ?').get(eventId) as
        | { id: number; title: string; organizer_id: number | null }
        | undefined;
      if (!ev) {
        res.status(404).json({ error: 'Event not found.' });
        return;
      }
      if (req.user!.role !== 'ADMIN' && ev.organizer_id !== req.user!.id) {
        res.status(403).json({ error: 'Forbidden.' });
        return;
      }
      const rows = db
        .prepare(
          "SELECT * FROM registrations WHERE event_id = ? AND status IN ('APPROVED', 'CONFIRMED') ORDER BY attendance_marked DESC, student_name ASC"
        )
        .all(eventId) as Array<{ attendance_marked: number }>;
      const total = rows.length;
      const present = rows.filter((r) => r.attendance_marked === 1).length;
      res.json({ event: ev, rows, stats: { total, present, absent: total - present } });
    }
  );

  // ── Leaderboard & Winners ─────────────────────────────────────────────
  app.get('/api/leaderboard', optionalAuth, (req: AuthenticatedRequest, res) => {
    const category = String(req.query.category || '').trim();
    const eventId = req.query.eventId ? Number(req.query.eventId) : null;
    const department = String(req.query.department || '').trim();
    const mode = String(req.query.mode || 'overall').trim();
    const search = String(req.query.search || '').trim().toLowerCase();

    const isPrivileged = req.user?.role === 'ADMIN' || req.user?.role === 'ORGANIZER';

    const where: string[] = ["r.status = 'PUBLISHED'"];
    const params: unknown[] = [];

    if (category && category !== 'ALL') {
      where.push('(c.slug = ? OR c.name = ?)');
      params.push(category, category);
    }
    if (eventId) {
      where.push('r.event_id = ?');
      params.push(eventId);
    }
    if (department && department !== 'ALL') {
      where.push('r.department = ?');
      params.push(department);
    }
    if (mode === 'team') {
      where.push("r.team_name IS NOT NULL AND r.team_name != ''");
    }

    const rawRows = db
      .prepare(
        `
      SELECT r.*, e.title as event_title, e.event_date, c.name as category_name, c.slug as category_slug
      FROM results r
      JOIN events e ON e.id = r.event_id
      JOIN categories c ON c.id = e.category_id
      WHERE ${where.join(' AND ')}
      ORDER BY r.score DESC, CASE WHEN r.position > 0 THEN r.position ELSE 999 END ASC
    `
      )
      .all(...params) as Array<{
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
    }>;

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
  });

  app.get('/api/winners', optionalAuth, (req: AuthenticatedRequest, res) => {
    const search = String(req.query.search || '').trim().toLowerCase();
    const category = String(req.query.category || '').trim();
    const eventId = req.query.eventId ? Number(req.query.eventId) : null;
    const isPrivileged = req.user?.role === 'ADMIN' || req.user?.role === 'ORGANIZER';

    const where = ["r.status = 'PUBLISHED'", 'r.position IN (1, 2, 3)'];
    const params: unknown[] = [];

    if (category && category !== 'ALL') {
      where.push('(c.slug = ? OR c.name = ?)');
      params.push(category, category);
    }
    if (eventId) {
      where.push('r.event_id = ?');
      params.push(eventId);
    }

    const winners = db
      .prepare(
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
    `
      )
      .all(...params) as Array<{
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
    }>;

    const memberStmt = db.prepare('SELECT member_name, member_usn FROM team_members WHERE registration_id = ?');
    let formatted = winners.map((w) => ({
      ...w,
      usn: isPrivileged ? w.usn : maskUsn(w.usn),
      team_members: w.registration_id ? memberStmt.all(w.registration_id) : [],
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
  });

  // ── Results Submission (Organizer/Admin) & Publishing (Admin-Only) ────
  app.get(
    '/api/events/:id/results',
    requireAuth,
    requireRole('ADMIN', 'ORGANIZER'),
    (req: AuthenticatedRequest, res) => {
      const eventId = Number(req.params.id);
      const results = db
        .prepare(
          'SELECT * FROM results WHERE event_id = ? ORDER BY CASE WHEN position > 0 THEN position ELSE 999 END ASC, score DESC'
        )
        .all(eventId);
      res.json({ results });
    }
  );

  app.post(
    '/api/events/:id/results',
    requireAuth,
    requireRole('ADMIN', 'ORGANIZER'),
    (req: AuthenticatedRequest, res) => {
      const eventId = Number(req.params.id);
      const ev = db.prepare('SELECT id, title, organizer_id FROM events WHERE id = ?').get(eventId) as
        | { id: number; title: string; organizer_id: number | null }
        | undefined;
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
        const reg = db.prepare('SELECT * FROM registrations WHERE id = ? AND event_id = ?').get(
          registrationId,
          eventId
        ) as
          | {
              id: number;
              user_id: number;
              student_name: string;
              usn: string;
              department: string;
              team_name: string | null;
            }
          | undefined;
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

      const ins = db
        .prepare(
          `
        INSERT INTO results (
          event_id, registration_id, user_id, student_name, usn, department, team_name,
          score, position, achievement, status, rank_delta, is_demo, submitted_by, published_by, published_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
      `
        )
        .run(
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
          publishedAt
        );

      const resultId = Number(ins.lastInsertRowid);
      if (status === 'PUBLISHED' && userId) {
        createNotification(
          userId,
          `Result Published: ${ev.title}`,
          `${achievement} (${score} pts) has been published to the official leaderboard.`,
          'WINNER',
          eventId
        );
      }
      writeAuditLog(
        req.user!,
        status === 'PUBLISHED' ? 'RESULT_PUBLISHED' : 'RESULT_SUBMITTED',
        'result',
        resultId,
        `${ev.title} — ${studentName} (${achievement})`
      );

      const created = db.prepare('SELECT * FROM results WHERE id = ?').get(resultId);
      res.status(201).json({ result: created });
    }
  );

  app.patch('/api/results/:id/publish', requireAuth, requireRole('ADMIN'), (req: AuthenticatedRequest, res) => {
    const resultId = Number(req.params.id);
    const r = db
      .prepare(
        `
      SELECT res.*, e.title as event_title
      FROM results res
      JOIN events e ON e.id = res.event_id
      WHERE res.id = ?
    `
      )
      .get(resultId) as
      | {
          id: number;
          event_id: number;
          user_id: number | null;
          student_name: string;
          achievement: string;
          score: number;
          event_title: string;
        }
      | undefined;

    if (!r) {
      res.status(404).json({ error: 'Result record not found.' });
      return;
    }

    db.prepare(
      "UPDATE results SET status = 'PUBLISHED', published_by = ?, published_at = datetime('now') WHERE id = ?"
    ).run(req.user!.id, resultId);

    if (r.user_id) {
      createNotification(
        r.user_id,
        `Winner Announced: ${r.event_title}`,
        `Congratulations! Your result (${r.achievement}) is now live on CampusPulse.`,
        'WINNER',
        r.event_id
      );
    }

    writeAuditLog(
      req.user!,
      'RESULT_PUBLISHED',
      'result',
      resultId,
      `${r.event_title} — ${r.student_name}`
    );
    res.json({ ok: true });
  });

  app.delete('/api/results/:id', requireAuth, requireRole('ADMIN'), (req: AuthenticatedRequest, res) => {
    const resultId = Number(req.params.id);
    const existing = db.prepare('SELECT id, student_name FROM results WHERE id = ?').get(resultId) as
      | { id: number; student_name: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Result record not found.' });
      return;
    }
    db.prepare('DELETE FROM results WHERE id = ?').run(resultId);
    writeAuditLog(req.user!, 'RESULT_DELETED', 'result', resultId, existing.student_name);
    res.json({ ok: true });
  });

  // ── Certificates ──────────────────────────────────────────────────────
  app.get('/api/certificates/my', requireAuth, (req: AuthenticatedRequest, res) => {
    const certs = db
      .prepare('SELECT * FROM certificates WHERE user_id = ? ORDER BY issued_at DESC')
      .all(req.user!.id);
    res.json({ certificates: certs });
  });

  app.get('/api/certificates/verify/:code', (req, res) => {
    const code = String(req.params.code || '').trim();
    const cert = db
      .prepare(
        'SELECT certificate_code, student_name, department, event_title, event_date, certificate_type, achievement_text, issued_at, is_demo FROM certificates WHERE certificate_code = ?'
      )
      .get(code);
    if (!cert) {
      res.status(404).json({ error: 'Certificate ID not found.' });
      return;
    }
    res.json({ certificate: cert });
  });

  app.post(
    '/api/events/:id/certificates/issue',
    requireAuth,
    requireRole('ADMIN', 'ORGANIZER'),
    (req: AuthenticatedRequest, res) => {
      const eventId = Number(req.params.id);
      const ev = db
        .prepare('SELECT id, title, event_date, status, organizer_id FROM events WHERE id = ?')
        .get(eventId) as
        | { id: number; title: string; event_date: string; status: string; organizer_id: number | null }
        | undefined;
      if (!ev) {
        res.status(404).json({ error: 'Event not found.' });
        return;
      }
      if (req.user!.role !== 'ADMIN' && ev.organizer_id !== req.user!.id) {
        res.status(403).json({ error: 'Forbidden.' });
        return;
      }

      let issuedCount = 0;

      const tx = db.transaction(() => {
        const winners = db
          .prepare(
            "SELECT * FROM results WHERE event_id = ? AND status = 'PUBLISHED' AND position IN (1, 2, 3)"
          )
          .all(eventId) as Array<{
          registration_id: number | null;
          user_id: number | null;
          student_name: string;
          usn: string;
          department: string;
          position: number;
          achievement: string;
        }>;

        for (const w of winners) {
          const certType =
            w.position === 1
              ? 'FIRST_PLACE'
              : w.position === 2
                ? 'SECOND_PLACE'
                : 'THIRD_PLACE';
          const exists = db
            .prepare(
              'SELECT id FROM certificates WHERE event_id = ? AND usn = ? AND certificate_type = ?'
            )
            .get(eventId, w.usn, certType);
          if (!exists) {
            const code = `BIET-CP-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
            db.prepare(
              `
              INSERT INTO certificates (
                certificate_code, user_id, event_id, registration_id, student_name, usn, department,
                event_title, event_date, certificate_type, achievement_text, is_demo, issued_by
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
            `
            ).run(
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
              req.user!.id
            );
            issuedCount++;
            if (w.user_id) {
              createNotification(
                w.user_id,
                `Certificate Ready: ${ev.title}`,
                `Your ${certType.replace('_', ' ')} certificate (${code}) is ready to download.`,
                'CERTIFICATE',
                eventId
              );
            }
          }
        }

        const attended = db
          .prepare(
            "SELECT * FROM registrations WHERE event_id = ? AND attendance_marked = 1 AND status IN ('APPROVED', 'CONFIRMED')"
          )
          .all(eventId) as Array<{
          id: number;
          user_id: number;
          student_name: string;
          usn: string;
          department: string;
        }>;

        for (const reg of attended) {
          const exists = db
            .prepare(
              "SELECT id FROM certificates WHERE event_id = ? AND registration_id = ? AND certificate_type = 'PARTICIPATION'"
            )
            .get(eventId, reg.id);
          if (!exists) {
            const code = `BIET-CP-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
            db.prepare(
              `
              INSERT INTO certificates (
                certificate_code, user_id, event_id, registration_id, student_name, usn, department,
                event_title, event_date, certificate_type, achievement_text, is_demo, issued_by
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PARTICIPATION', 'Active Participation & Attendance Verified', 0, ?)
            `
            ).run(
              code,
              reg.user_id,
              eventId,
              reg.id,
              reg.student_name,
              reg.usn,
              reg.department,
              ev.title,
              ev.event_date,
              req.user!.id
            );
            issuedCount++;
            createNotification(
              reg.user_id,
              `Participation Certificate Issued: ${ev.title}`,
              `Certificate ${code} is now available in your Student Dashboard.`,
              'CERTIFICATE',
              eventId
            );
          }
        }
      });

      tx();
      writeAuditLog(
        req.user!,
        'CERTIFICATES_ISSUED',
        'event',
        eventId,
        `Issued ${issuedCount} certificate(s) for ${ev.title}`
      );
      res.json({ ok: true, issuedCount });
    }
  );

  // ── Notifications ─────────────────────────────────────────────────────
  app.get('/api/notifications', requireAuth, (req: AuthenticatedRequest, res) => {
    const notifications = db
      .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50')
      .all(req.user!.id);
    const unreadCount = (
      db
        .prepare('SELECT COUNT(*) as c FROM notifications WHERE user_id = ? AND is_read = 0')
        .get(req.user!.id) as { c: number }
    ).c;
    res.json({ notifications, unreadCount });
  });

  app.patch('/api/notifications/:id/read', requireAuth, (req: AuthenticatedRequest, res) => {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(
      Number(req.params.id),
      req.user!.id
    );
    res.json({ ok: true });
  });

  app.post('/api/notifications/read-all', requireAuth, (req: AuthenticatedRequest, res) => {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user!.id);
    res.json({ ok: true });
  });

  // ── Feedback & Ratings ────────────────────────────────────────────────
  app.post('/api/events/:id/feedback', requireAuth, (req: AuthenticatedRequest, res) => {
    const eventId = Number(req.params.id);
    const ev = db.prepare('SELECT id, status, title FROM events WHERE id = ?').get(eventId) as
      | { id: number; status: string; title: string }
      | undefined;
    if (!ev) {
      res.status(404).json({ error: 'Event not found.' });
      return;
    }
    if (ev.status !== 'Completed') {
      res.status(400).json({ error: 'Feedback can only be submitted after the event is completed.' });
      return;
    }

    const reg = db
      .prepare(
        "SELECT id FROM registrations WHERE event_id = ? AND user_id = ? AND status IN ('APPROVED', 'CONFIRMED')"
      )
      .get(eventId, req.user!.id) as { id: number } | undefined;
    if (!reg) {
      res.status(403).json({ error: 'Only registered participants can submit feedback.' });
      return;
    }

    const rating = Math.min(5, Math.max(1, Number(req.body?.rating || 5)));
    const orgRating = Math.min(5, Math.max(1, Number(req.body?.organization_rating || rating)));
    const comments = String(req.body?.comments || '').trim();
    const suggestions = String(req.body?.suggestions || '').trim();

    if (comments.length < 5) {
      res.status(400).json({ error: 'Please share a brief comment about your experience.' });
      return;
    }

    try {
      db.prepare(
        `
        INSERT INTO feedback (event_id, user_id, registration_id, rating, organization_rating, comments, suggestions, is_demo)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0)
      `
      ).run(eventId, req.user!.id, reg.id, rating, orgRating, comments, suggestions);
      res.status(201).json({ ok: true });
    } catch {
      res.status(409).json({ error: 'You have already submitted feedback for this event.' });
    }
  });

  app.get('/api/feedback', requireAuth, requireRole('ADMIN', 'ORGANIZER'), (req: AuthenticatedRequest, res) => {
    const rows =
      req.user!.role === 'ADMIN'
        ? db
            .prepare(
              `
          SELECT f.*, e.title as event_title, u.name as student_name, u.department
          FROM feedback f
          JOIN events e ON e.id = f.event_id
          JOIN users u ON u.id = f.user_id
          ORDER BY f.created_at DESC
        `
            )
            .all()
        : db
            .prepare(
              `
          SELECT f.*, e.title as event_title, u.name as student_name, u.department
          FROM feedback f
          JOIN events e ON e.id = f.event_id
          JOIN users u ON u.id = f.user_id
          WHERE e.organizer_id = ?
          ORDER BY f.created_at DESC
        `
            )
            .all(req.user!.id);
    res.json({ feedback: rows });
  });

  // ── Contact Form ──────────────────────────────────────────────────────
  app.post('/api/contact', (req, res) => {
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

    db.prepare('INSERT INTO contact_messages (name, email, subject, message) VALUES (?, ?, ?, ?)').run(
      cleanName,
      cleanEmail,
      cleanSubject,
      cleanMessage
    );
    res.status(201).json({
      ok: true,
      message: 'Enquiry submitted successfully. The BIET CampusPulse team will respond shortly.',
    });
  });

  // ── Admin Dashboard, Revenue & Seat Analytics, Users, Exports ─────────
  app.get('/api/admin/overview', requireAuth, requireRole('ADMIN'), (_req, res) => {
    syncEventDeadlinesAndCapacities();

    const totalStudents = (
      db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'STUDENT'").get() as { c: number }
    ).c;
    const totalOrganizers = (
      db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'ORGANIZER'").get() as { c: number }
    ).c;
    const totalEvents = (db.prepare('SELECT COUNT(*) as c FROM events').get() as { c: number }).c;
    const totalFreeEvents = (
      db.prepare("SELECT COUNT(*) as c FROM events WHERE event_type = 'FREE'").get() as { c: number }
    ).c;
    const totalPaidEvents = (
      db.prepare("SELECT COUNT(*) as c FROM events WHERE event_type = 'PAID'").get() as { c: number }
    ).c;
    const activeEvents = (
      db
        .prepare(
          "SELECT COUNT(*) as c FROM events WHERE status IN ('Upcoming', 'Registration Open', 'Ongoing') AND approval_status = 'APPROVED'"
        )
        .get() as { c: number }
    ).c;
    const completedEvents = (
      db.prepare("SELECT COUNT(*) as c FROM events WHERE status = 'Completed'").get() as {
        c: number;
      }
    ).c;
    const totalRegistrations = (
      db
        .prepare("SELECT COUNT(*) as c FROM registrations WHERE status IN ('APPROVED', 'CONFIRMED')")
        .get() as { c: number }
    ).c;
    const totalFreeRegistrations = (
      db
        .prepare(
          "SELECT COUNT(*) as c FROM registrations r JOIN events e ON e.id = r.event_id WHERE e.event_type = 'FREE' AND r.status IN ('APPROVED', 'CONFIRMED')"
        )
        .get() as { c: number }
    ).c;
    const totalPaidRegistrations = (
      db
        .prepare(
          "SELECT COUNT(*) as c FROM registrations r JOIN events e ON e.id = r.event_id WHERE e.event_type = 'PAID' AND r.status IN ('APPROVED', 'CONFIRMED')"
        )
        .get() as { c: number }
    ).c;
    const totalWinners = (
      db
        .prepare("SELECT COUNT(*) as c FROM results WHERE status = 'PUBLISHED' AND position IN (1, 2, 3)")
        .get() as { c: number }
    ).c;

    // Payment & Revenue metrics (STRICTLY count VERIFIED payments as revenue)
    const totalVerifiedPayments = (
      db
        .prepare("SELECT COUNT(*) as c FROM payments WHERE verification_status = 'VERIFIED'")
        .get() as { c: number }
    ).c;
    const pendingPaymentVerifications = (
      db
        .prepare("SELECT COUNT(*) as c FROM payments WHERE verification_status = 'SUBMITTED'")
        .get() as { c: number }
    ).c;
    const rejectedPayments = (
      db
        .prepare("SELECT COUNT(*) as c FROM payments WHERE verification_status = 'REJECTED'")
        .get() as { c: number }
    ).c;
    const totalCollectedRevenue = (
      db
        .prepare(
          "SELECT COALESCE(SUM(amount), 0) as total FROM payments WHERE verification_status = 'VERIFIED'"
        )
        .get() as { total: number }
    ).total;

    const pendingEvents = db
      .prepare(
        `
      SELECT e.*, c.name as category_name, u.name as organizer_name
      FROM events e
      JOIN categories c ON c.id = e.category_id
      LEFT JOIN users u ON u.id = e.organizer_id
      WHERE e.approval_status = 'PENDING'
      ORDER BY e.created_at DESC
    `
      )
      .all();

    const pendingResults = db
      .prepare(
        `
      SELECT r.*, e.title as event_title
      FROM results r
      JOIN events e ON e.id = r.event_id
      WHERE r.status = 'SUBMITTED'
      ORDER BY r.created_at DESC
    `
      )
      .all();

    const recentRegistrations = db
      .prepare(
        `
      SELECT r.*, e.title as event_title, e.event_type, e.registration_fee
      FROM registrations r
      JOIN events e ON e.id = r.event_id
      ORDER BY r.created_at DESC
      LIMIT 12
    `
      )
      .all();

    const eventWise = db
      .prepare(
        `
      SELECT e.title, COUNT(CASE WHEN r.status IN ('APPROVED', 'CONFIRMED') THEN 1 END) as count
      FROM events e
      LEFT JOIN registrations r ON r.event_id = e.id
      GROUP BY e.id
      ORDER BY count DESC, e.event_date ASC
      LIMIT 8
    `
      )
      .all();

    const categoryWise = db
      .prepare(
        `
      SELECT c.name as category, COUNT(CASE WHEN r.status IN ('APPROVED', 'CONFIRMED') THEN 1 END) as registrations,
             COUNT(DISTINCT e.id) as events
      FROM categories c
      LEFT JOIN events e ON e.category_id = c.id
      LEFT JOIN registrations r ON r.event_id = e.id
      GROUP BY c.id
      ORDER BY registrations DESC
    `
      )
      .all();

    const monthlyTrend = db
      .prepare(
        `
      SELECT substr(e.event_date, 1, 7) as month,
             COUNT(DISTINCT e.id) as events,
             COUNT(CASE WHEN r.status IN ('APPROVED', 'CONFIRMED') THEN 1 END) as registrations
      FROM events e
      LEFT JOIN registrations r ON r.event_id = e.id
      GROUP BY substr(e.event_date, 1, 7)
      ORDER BY month ASC
    `
      )
      .all();

    const statusBreakdown = db
      .prepare('SELECT status, COUNT(*) as count FROM events GROUP BY status')
      .all();

    const eventWiseRevenue = db
      .prepare(
        `
      SELECT e.title,
             COALESCE(SUM(CASE WHEN p.verification_status = 'VERIFIED' THEN p.amount ELSE 0 END), 0) as revenue,
             COUNT(CASE WHEN p.verification_status = 'VERIFIED' THEN 1 END) as verified_count
      FROM events e
      LEFT JOIN payments p ON p.event_id = e.id
      WHERE e.event_type = 'PAID'
      GROUP BY e.id
      ORDER BY revenue DESC, e.event_date ASC
    `
      )
      .all();

    const paymentMethodDistribution = db
      .prepare(
        `
      SELECT payment_method as method, COUNT(*) as count,
             COALESCE(SUM(CASE WHEN verification_status = 'VERIFIED' THEN amount ELSE 0 END), 0) as verified_amount
      FROM payments
      GROUP BY payment_method
    `
      )
      .all();

    const paymentVerificationStatus = db
      .prepare(
        'SELECT verification_status as status, COUNT(*) as count FROM payments GROUP BY verification_status'
      )
      .all();

    const nowIso = new Date().toISOString();
    const seatStats = db
      .prepare(
        `
      SELECT e.id, e.title, e.event_type, e.max_participants, e.unlimited_capacity,
             (SELECT COUNT(*) FROM registrations r WHERE r.event_id = e.id AND r.status IN ('APPROVED', 'CONFIRMED')) as confirmed_count,
             (SELECT COUNT(*) FROM seat_reservations sr WHERE sr.event_id = e.id AND sr.reservation_status = 'ACTIVE' AND sr.expiration_time > ?) as reserved_count,
             (SELECT COUNT(*) FROM registrations r WHERE r.event_id = e.id AND r.status = 'WAITLISTED') as waitlist_count
      FROM events e
      ORDER BY e.event_date ASC
    `
      )
      .all(nowIso);

    const allRegistrations = db
      .prepare(
        `
      SELECT r.*, e.title as event_title, e.event_type, e.registration_fee
      FROM registrations r
      JOIN events e ON e.id = r.event_id
      ORDER BY r.created_at DESC
    `
      )
      .all();

    const allResults = db
      .prepare(
        `
      SELECT r.*, e.title as event_title
      FROM results r
      JOIN events e ON e.id = r.event_id
      ORDER BY r.created_at DESC
    `
      )
      .all();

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
  });

  app.get('/api/admin/users', requireAuth, requireRole('ADMIN'), (_req, res) => {
    const users = db
      .prepare(
        'SELECT id, name, email, role, organizer_approved, usn, department, semester, phone, auth_provider, is_active, is_demo, created_at FROM users ORDER BY created_at DESC'
      )
      .all();
    res.json({ users });
  });

  app.post('/api/admin/users', requireAuth, requireRole('ADMIN'), (req: AuthenticatedRequest, res) => {
    const { name, email, password, role, department, usn, phone } = req.body || {};
    const cleanName = String(name || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanPassword = String(password || '');
    const assignedRole = ['ADMIN', 'ORGANIZER', 'STUDENT'].includes(role) ? role : 'ORGANIZER';

    if (cleanName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || cleanPassword.length < 8) {
      res.status(400).json({ error: 'Valid name, email, and 8+ character password required.' });
      return;
    }

    const exists = db
      .prepare('SELECT id FROM users WHERE lower(email) = lower(?)')
      .get(cleanEmail);
    if (exists) {
      res.status(409).json({ error: 'Email is already registered.' });
      return;
    }

    const pwHash = hashPassword(cleanPassword);
    const ins = db
      .prepare(
        `
      INSERT INTO users (name, email, password_hash, role, organizer_approved, usn, department, phone, auth_provider, is_active, is_demo)
      VALUES (?, ?, ?, ?, 1, ?, ?, ?, 'local', 1, 0)
    `
      )
      .run(
        cleanName,
        cleanEmail,
        pwHash,
        assignedRole,
        usn ? String(usn).trim().toUpperCase() : null,
        department ? String(department).trim() : null,
        phone ? String(phone).trim() : null
      );

    const userId = Number(ins.lastInsertRowid);
    writeAuditLog(
      req.user!,
      'USER_CREATED',
      'user',
      userId,
      `${cleanName} (${assignedRole})`
    );
    const created = db
      .prepare(
        'SELECT id, name, email, role, organizer_approved, usn, department, semester, phone, auth_provider, is_active, is_demo, created_at FROM users WHERE id = ?'
      )
      .get(userId);
    res.status(201).json({ user: created });
  });

  app.patch('/api/admin/users/:id', requireAuth, requireRole('ADMIN'), (req: AuthenticatedRequest, res) => {
    const targetId = Number(req.params.id);
    const { role, organizer_approved, is_active } = req.body || {};

    if (targetId === req.user!.id && (is_active === 0 || (role && role !== 'ADMIN'))) {
      res.status(400).json({ error: 'Cannot deactivate or demote your own active admin account.' });
      return;
    }

    const target = db.prepare('SELECT id, name, role FROM users WHERE id = ?').get(targetId) as
      | { id: number; name: string; role: string }
      | undefined;
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    db.prepare(
      `
      UPDATE users
      SET role = COALESCE(?, role),
          organizer_approved = COALESCE(?, organizer_approved),
          is_active = COALESCE(?, is_active)
      WHERE id = ?
    `
    ).run(
      ['ADMIN', 'ORGANIZER', 'STUDENT'].includes(role) ? role : null,
      organizer_approved !== undefined ? (organizer_approved ? 1 : 0) : null,
      is_active !== undefined ? (is_active ? 1 : 0) : null,
      targetId
    );

    writeAuditLog(req.user!, 'USER_UPDATED', 'user', targetId, target.name);
    res.json({ ok: true });
  });

  app.post('/api/admin/categories', requireAuth, requireRole('ADMIN'), (req: AuthenticatedRequest, res) => {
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
      const ins = db
        .prepare('INSERT INTO categories (name, slug, description, icon_name) VALUES (?, ?, ?, ?)')
        .run(name, slug, description || `${name} campus events.`, 'Layers');
      writeAuditLog(req.user!, 'CATEGORY_CREATED', 'category', Number(ins.lastInsertRowid), name);
      res.status(201).json({ id: Number(ins.lastInsertRowid), name, slug, description });
    } catch {
      res.status(409).json({ error: 'Category already exists.' });
    }
  });

  app.delete('/api/admin/categories/:id', requireAuth, requireRole('ADMIN'), (req: AuthenticatedRequest, res) => {
    const catId = Number(req.params.id);
    const inUse = (
      db.prepare('SELECT COUNT(*) as c FROM events WHERE category_id = ?').get(catId) as {
        c: number;
      }
    ).c;
    if (inUse > 0) {
      res.status(400).json({ error: 'Cannot delete a category that has assigned events.' });
      return;
    }
    db.prepare('DELETE FROM categories WHERE id = ?').run(catId);
    writeAuditLog(req.user!, 'CATEGORY_DELETED', 'category', catId, '');
    res.json({ ok: true });
  });

  app.get('/api/admin/audit-logs', requireAuth, requireRole('ADMIN'), (_req, res) => {
    const logs = db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 100').all();
    res.json({ logs });
  });

  app.get('/api/admin/contact-messages', requireAuth, requireRole('ADMIN'), (_req, res) => {
    const messages = db
      .prepare('SELECT * FROM contact_messages ORDER BY created_at DESC LIMIT 50')
      .all();
    res.json({ messages });
  });

  app.get(
    '/api/admin/export/registrations.csv',
    requireAuth,
    requireRole('ADMIN', 'ORGANIZER'),
    (req: AuthenticatedRequest, res) => {
      const eventId = req.query.eventId ? Number(req.query.eventId) : null;
      const where: string[] = [];
      const params: unknown[] = [];

      if (eventId) {
        where.push('r.event_id = ?');
        params.push(eventId);
      }
      if (req.user!.role === 'ORGANIZER') {
        where.push('e.organizer_id = ?');
        params.push(req.user!.id);
      }

      const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const rows = db
        .prepare(
          `
        SELECT r.registration_code, e.title as event_title, e.event_type, e.registration_fee, e.event_date,
               r.student_name, r.usn, r.email, r.department, r.semester, r.phone,
               r.participation_mode, r.team_name, r.team_size, r.status, r.payment_status,
               r.attendance_marked, r.created_at
        FROM registrations r
        JOIN events e ON e.id = r.event_id
        ${whereClause}
        ORDER BY r.created_at DESC
      `
        )
        .all(...params) as Array<Record<string, unknown>>;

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

      writeAuditLog(
        req.user!,
        'CSV_EXPORTED',
        'registrations',
        eventId ?? 'ALL',
        `Exported ${rows.length} rows`
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="campuspulse-registrations.csv"');
      res.send(csvLines.join('\n'));
    }
  );

  app.delete('/api/admin/demo-data', requireAuth, requireRole('ADMIN'), (req: AuthenticatedRequest, res) => {
    const tx = db.transaction(() => {
      db.prepare('DELETE FROM payments WHERE is_demo = 1').run();
      db.prepare('DELETE FROM feedback WHERE is_demo = 1').run();
      db.prepare('DELETE FROM certificates WHERE is_demo = 1').run();
      db.prepare('DELETE FROM results WHERE is_demo = 1').run();
      db.prepare('DELETE FROM registrations WHERE is_demo = 1').run();
      db.prepare('DELETE FROM events WHERE is_demo = 1').run();
      db.prepare("DELETE FROM users WHERE is_demo = 1 AND role != 'ADMIN'").run();
    });
    tx();
    writeAuditLog(req.user!, 'DEMO_DATA_CLEARED', 'system', 'demo', 'Removed all demo records');
    res.json({ ok: true });
  });
}
