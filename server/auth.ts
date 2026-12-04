import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { OAuth2Client } from 'google-auth-library';
import { db } from './db.ts';

export type UserRole = 'ADMIN' | 'ORGANIZER' | 'STUDENT';

export interface AuthUser {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  organizer_approved: number;
  google_sub: string | null;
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

export function createSession(userId: number): string {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashSessionToken(token);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(
    tokenHash,
    userId,
    expiresAt
  );
  return token;
}

export function revokeSession(token: string): void {
  const tokenHash = hashSessionToken(token);
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

export function getUserFromToken(token: string | undefined): AuthUser | undefined {
  if (!token) return undefined;
  const tokenHash = hashSessionToken(token);
  const row = db
    .prepare(
      `
    SELECT u.id, u.name, u.email, u.role, u.organizer_approved, u.google_sub, u.avatar_url,
           u.usn, u.department, u.semester, u.phone, u.auth_provider, u.is_active
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ? AND u.is_active = 1
  `
    )
    .get(tokenHash, new Date().toISOString()) as AuthUser | undefined;
  return row;
}

export function extractBearerToken(req: Request): string | undefined {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return undefined;
}

export function optionalAuth(req: AuthenticatedRequest, _res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (token) {
    const user = getUserFromToken(token);
    if (user) {
      req.user = user;
      req.sessionToken = token;
    }
  }
  next();
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  const user = getUserFromToken(token);
  if (!user) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  req.user = user;
  req.sessionToken = token;
  next();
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
  const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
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

export function upsertGoogleStudent(profile: {
  sub: string;
  email: string;
  name: string;
  picture: string | null;
}): AuthUser {
  const bySub = db
    .prepare(
      'SELECT id, name, email, role, organizer_approved, google_sub, avatar_url, usn, department, semester, phone, auth_provider, is_active FROM users WHERE google_sub = ?'
    )
    .get(profile.sub) as AuthUser | undefined;

  if (bySub) {
    db.prepare('UPDATE users SET name = ?, avatar_url = ? WHERE id = ?').run(
      profile.name,
      profile.picture,
      bySub.id
    );
    return { ...bySub, name: profile.name, avatar_url: profile.picture };
  }

  const byEmail = db
    .prepare(
      'SELECT id, name, email, role, organizer_approved, google_sub, avatar_url, usn, department, semester, phone, auth_provider, is_active FROM users WHERE lower(email) = lower(?)'
    )
    .get(profile.email) as AuthUser | undefined;

  if (byEmail) {
    db.prepare(
      'UPDATE users SET google_sub = ?, avatar_url = COALESCE(?, avatar_url), auth_provider = ? WHERE id = ?'
    ).run(profile.sub, profile.picture, 'google', byEmail.id);
    return {
      ...byEmail,
      google_sub: profile.sub,
      avatar_url: profile.picture || byEmail.avatar_url,
      auth_provider: 'google',
    };
  }

  const inserted = db
    .prepare(
      `
    INSERT INTO users (name, email, role, organizer_approved, google_sub, avatar_url, auth_provider, is_active, is_demo)
    VALUES (?, ?, 'STUDENT', 1, ?, ?, 'google', 1, 0)
  `
    )
    .run(profile.name, profile.email, profile.sub, profile.picture);

  return db
    .prepare(
      'SELECT id, name, email, role, organizer_approved, google_sub, avatar_url, usn, department, semester, phone, auth_provider, is_active FROM users WHERE id = ?'
    )
    .get(Number(inserted.lastInsertRowid)) as AuthUser;
}

export function createNotification(
  userId: number,
  title: string,
  message: string,
  type: string,
  relatedEventId?: number | null
): void {
  db.prepare(
    'INSERT INTO notifications (user_id, title, message, type, related_event_id) VALUES (?, ?, ?, ?, ?)'
  ).run(userId, title, message, type, relatedEventId ?? null);
}

export function writeAuditLog(
  actor: { id?: number | null; name: string; role: string },
  action: string,
  entityType: string,
  entityId: string | number | null,
  details?: string
): void {
  db.prepare(
    'INSERT INTO audit_logs (actor_id, actor_name, actor_role, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(
    actor.id ?? null,
    actor.name,
    actor.role,
    action,
    entityType,
    entityId !== null ? String(entityId) : null,
    details ?? null
  );
}

export function sanitizeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}
