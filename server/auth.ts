import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { OAuth2Client } from 'google-auth-library';
import {
  DatabaseNotConfiguredError,
  execute,
  isDatabaseConfigured,
  queryOne,
} from './db.ts';

export type UserRole = 'ADMIN' | 'ORGANIZER' | 'STUDENT';

export interface AuthUser {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  organizer_approved: number;
  google_sub: string | null;
  firebase_uid?: string | null;
  avatar_url: string | null;
  usn: string | null;
  department: string | null;
  semester: string | null;
  phone: string | null;
  auth_provider: string;
  is_active: number;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
  sessionToken?: string;
}

const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
export const SESSION_COOKIE_NAME = 'cp_session';
export const DEFAULT_GOOGLE_CLIENT_ID =
  '298086710771-dtl5h7tcam6fqt7hhn830utuifp10hef.apps.googleusercontent.com';

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string | null): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function hashSessionToken(token: string): string {
  return crypto.createHmac('sha256', SESSION_SECRET).update(token).digest('hex');
}

export async function createSession(userId: number): Promise<string> {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashSessionToken(token);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  await execute('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [
    tokenHash,
    userId,
    expiresAt,
  ]);
  return token;
}

export async function revokeSession(token: string): Promise<void> {
  const tokenHash = hashSessionToken(token);
  await execute('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]);
}

export async function getUserFromToken(token: string | undefined): Promise<AuthUser | undefined> {
  if (!token || !isDatabaseConfigured()) return undefined;
  const tokenHash = hashSessionToken(token);
  const row = await queryOne<AuthUser>(
    `
    SELECT u.id, u.name, u.email, u.role, u.organizer_approved, u.google_sub, u.firebase_uid, u.avatar_url,
           u.usn, u.department, u.semester, u.phone, u.auth_provider, u.is_active
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = $1 AND s.expires_at > $2 AND u.is_active = 1
  `,
    [tokenHash, new Date().toISOString()]
  );
  return row;
}

export function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function isHttpsRequest(req: Request): boolean {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return req.secure || forwardedProto === 'https';
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const maxAge = 7 * 24 * 60 * 60;
  const attrs = isHttpsRequest(req)
    ? `HttpOnly; Path=/; Max-Age=${maxAge}; Secure; SameSite=None; Partitioned`
    : `HttpOnly; Path=/; Max-Age=${maxAge}; SameSite=Lax`;
  res.setHeader('Set-Cookie', `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; ${attrs}`);
}

export function clearSessionCookie(req: Request, res: Response): void {
  const attrs = isHttpsRequest(req)
    ? 'HttpOnly; Path=/; Max-Age=0; Secure; SameSite=None; Partitioned'
    : 'HttpOnly; Path=/; Max-Age=0; SameSite=Lax';
  res.setHeader('Set-Cookie', `${SESSION_COOKIE_NAME}=; ${attrs}`);
}

export function extractBearerToken(req: Request): string | undefined {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }
  const cookies = parseCookies(req);
  return cookies[SESSION_COOKIE_NAME] || undefined;
}

export async function optionalAuth(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const token = extractBearerToken(req);
    if (token && isDatabaseConfigured()) {
      const user = await getUserFromToken(token);
      if (user) {
        req.user = user;
        req.sessionToken = token;
      }
    }
    next();
  } catch (err) {
    next(err);
  }
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!isDatabaseConfigured()) {
      next(new DatabaseNotConfiguredError());
      return;
    }
    const token = extractBearerToken(req);
    const user = await getUserFromToken(token);
    if (!user) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }
    req.user = user;
    req.sessionToken = token;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({ error: 'Insufficient permissions for this action.' });
      return;
    }
    if (req.user.role === 'ORGANIZER' && req.user.organizer_approved !== 1) {
      res.status(403).json({ error: 'Organizer account is awaiting administrator approval.' });
      return;
    }
    next();
  };
}

export function getGoogleConfig() {
  const clientId = (process.env.GOOGLE_CLIENT_ID || DEFAULT_GOOGLE_CLIENT_ID).trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || '').trim();
  const appUrl = (process.env.APP_URL || '').replace(/\/+$/, '');
  return {
    clientId,
    clientSecret,
    appUrl,
    hasClientId: Boolean(clientId),
    hasPopupOAuth: Boolean(clientId && clientSecret),
  };
}

export async function verifyGoogleIdToken(idToken: string) {
  const { clientId } = getGoogleConfig();
  if (!clientId) {
    throw new Error('Google OAuth Client ID is not configured on the server.');
  }
  const client = new OAuth2Client(clientId);
  const ticket = await client.verifyIdToken({
    idToken,
    audience: clientId,
  });
  const payload = ticket.getPayload();
  if (!payload || !payload.email || !payload.email_verified || !payload.sub) {
    throw new Error('Google account email is not verified.');
  }
  return {
    sub: payload.sub,
    email: payload.email.toLowerCase(),
    name: payload.name || payload.email.split('@')[0],
    picture: payload.picture || null,
  };
}

export async function upsertGoogleStudent(profile: {
  sub: string;
  email: string;
  name: string;
  picture: string | null;
}): Promise<AuthUser> {
  const bySub = await queryOne<AuthUser>(
    'SELECT id, name, email, role, organizer_approved, google_sub, avatar_url, usn, department, semester, phone, auth_provider, is_active FROM users WHERE google_sub = $1',
    [profile.sub]
  );

  if (bySub) {
    await execute(
      'UPDATE users SET name = $1, email = $2, avatar_url = $3, auth_provider = $4 WHERE id = $5',
      [profile.name, profile.email, profile.picture, 'google', bySub.id]
    );
    return {
      ...bySub,
      name: profile.name,
      email: profile.email,
      avatar_url: profile.picture,
      auth_provider: 'google',
    };
  }

  const byEmail = await queryOne<AuthUser>(
    'SELECT id, name, email, role, organizer_approved, google_sub, avatar_url, usn, department, semester, phone, auth_provider, is_active FROM users WHERE lower(email) = lower($1)',
    [profile.email]
  );

  if (byEmail) {
    await execute(
      'UPDATE users SET google_sub = $1, avatar_url = COALESCE($2, avatar_url), auth_provider = $3 WHERE id = $4',
      [profile.sub, profile.picture, 'google', byEmail.id]
    );
    return {
      ...byEmail,
      google_sub: profile.sub,
      avatar_url: profile.picture || byEmail.avatar_url,
      auth_provider: 'google',
    };
  }

  const inserted = await queryOne<AuthUser>(
    `
    INSERT INTO users (name, email, role, organizer_approved, google_sub, avatar_url, auth_provider, is_active, is_demo)
    VALUES ($1, $2, 'STUDENT', 1, $3, $4, 'google', 1, 0)
    RETURNING id, name, email, role, organizer_approved, google_sub, avatar_url, usn, department, semester, phone, auth_provider, is_active
  `,
    [profile.name, profile.email, profile.sub, profile.picture]
  );

  return inserted!;
}

export async function createNotification(
  userId: number,
  title: string,
  message: string,
  type: string,
  relatedEventId?: number | null
): Promise<void> {
  await execute(
    'INSERT INTO notifications (user_id, title, message, type, related_event_id) VALUES ($1, $2, $3, $4, $5)',
    [userId, title, message, type, relatedEventId ?? null]
  );
}

export async function writeAuditLog(
  actor: { id?: number | null; name: string; role: string },
  action: string,
  entityType: string,
  entityId: string | number | null,
  details?: string
): Promise<void> {
  await execute(
    'INSERT INTO audit_logs (actor_id, actor_name, actor_role, action, entity_type, entity_id, details) VALUES ($1, $2, $3, $4, $5, $6, $7)',
    [
      actor.id ?? null,
      actor.name,
      actor.role,
      action,
      entityType,
      entityId !== null ? String(entityId) : null,
      details ?? null,
    ]
  );
}

export function sanitizeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}
