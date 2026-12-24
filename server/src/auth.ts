import { hash, verify } from '@node-rs/argon2';
import { createHash, randomBytes } from 'node:crypto';
import { eq, lt } from 'drizzle-orm';
import type { DB } from './db';
import { sessions, users } from './db/schema';

const SESSION_DAYS = 90;
export const SESSION_MAX_AGE_SECONDS = SESSION_DAYS * 24 * 60 * 60;

export const hashPassword = (password: string) => hash(password);
/** Stored for an account that has no password yet (made again by a restore). No password matches it. */
export const NO_PASSWORD = '';
export const verifyPassword = async (passwordHash: string, password: string) =>
  passwordHash !== NO_PASSWORD && (await verify(passwordHash, password));

// A hash no password is known for. The login checks the password of a name that does not exist
// against it, so that it takes as long as for a name that exists (Security-review.md, point E).
let dummyHash: Promise<string> | undefined;
/**
 * The password check of the login: `passwordHash` is undefined for a name that does not exist.
 * The hash check runs in every case, and only the right password of a real account passes.
 */
export async function checkLoginPassword(passwordHash: string | undefined, password: string): Promise<boolean> {
  const real = passwordHash !== undefined && passwordHash !== NO_PASSWORD;
  dummyHash ??= hash(randomBytes(32).toString('base64url'));
  const matches = await verify(real ? passwordHash : await dummyHash, password);
  return real && matches;
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Creates a session and returns the cookie token. Only its hash is stored. */
export function createSession(db: DB, userId: string): string {
  const token = newToken();
  db.delete(sessions).where(lt(sessions.expiresAt, Date.now())).run();
  db.insert(sessions)
    .values({ tokenHash: sha256(token), userId, expiresAt: Date.now() + SESSION_MAX_AGE_SECONDS * 1000 })
    .run();
  return token;
}

export function destroySession(db: DB, token: string): void {
  db.delete(sessions).where(eq(sessions.tokenHash, sha256(token))).run();
}

export function destroyUserSessions(db: DB, userId: string): void {
  db.delete(sessions).where(eq(sessions.userId, userId)).run();
}

export type SessionUser = { id: string; username: string; displayName: string; language: 'en' | 'ru' };

export function userFromToken(db: DB, token: string | undefined): SessionUser | null {
  if (!token) return null;
  const row = db
    .select({
      id: users.id,
      username: users.username,
      displayName: users.displayName,
      language: users.language,
      expiresAt: sessions.expiresAt,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.tokenHash, sha256(token)))
    .get();
  if (!row || row.expiresAt < Date.now()) return null;
  const { expiresAt: _unused, ...user } = row;
  return user;
}
