import { TRPCError } from '@trpc/server';
import type { DB } from './db';
import type { Ctx } from './trpc';

// The limits of task F27 (Security-review.md, point A): how often a login may fail, how many pictures
// an account may upload in a day, and how large a call may be. All numbers are here. Two older ones
// stay where they were: 8 MB for a picture (images.ts) and 1 GB for a ZIP archive (archive.ts).
//
// The counts are kept in memory: the app is one process, and a restart clears them.

const KB = 1024;
const MB = 1024 * KB;

export const LIMITS = {
  /** Failed logins per login name, and per address, in one window. */
  loginFailures: 10,
  loginWindowMs: 15 * 60 * 1000,
  /** Pictures one account may upload in 24 hours, over all upload routes together. */
  uploadsPerDay: 300,
  uploadWindowMs: 24 * 60 * 60 * 1000,
  /** The body of a tRPC call (one batch of calls). The largest honest call in the tests' data is 2 kB. */
  trpcBodyBytes: 1 * MB,
  /** The body of a tRPC call that carries a file, from someone who runs a System. */
  trpcFileBodyBytes: 50 * MB,
  /** A JSON body of a route outside tRPC (the order and the titles of the login pictures). */
  otherBodyBytes: 64 * KB,
  /** The data of one link, as it is stored. The largest in the tests' data is 2 kB. */
  linkDataBytes: 100 * KB,
} as const;

/** The tRPC procedures that take a whole file. Only a DM may call them, so only a DM gets their limit. */
export const FILE_PROCEDURES = ['system.import', 'translation.importFile', 'entity.importTalents', 'entity.importClass', 'handbook.import'];

/** The clock of the limits. The tests move it instead of waiting. */
export const limitClock = { now: () => Date.now() };

/** Counts per key in a window that starts at the first count and ends `windowMs` later. */
class Windows {
  private map = new Map<string, { n: number; until: number }>();
  constructor(
    private max: number,
    private windowMs: number,
  ) {}

  private live(key: string) {
    const w = this.map.get(key);
    if (w && w.until <= limitClock.now()) this.map.delete(key);
    return this.map.get(key);
  }
  /** How long the key is still closed, in milliseconds; 0 while it is under the limit. */
  closedFor(key: string): number {
    const w = this.live(key);
    return w && w.n >= this.max ? w.until - limitClock.now() : 0;
  }
  /** Counts one; true when this count is the one that closes the key. */
  add(key: string): boolean {
    const w = this.live(key);
    if (w) w.n += 1;
    else this.map.set(key, { n: 1, until: limitClock.now() + this.windowMs });
    // Windows that have passed are dropped now and then, so the map cannot grow without end.
    if (this.map.size > 5000) for (const k of [...this.map.keys()]) this.live(k);
    return this.map.get(key)?.n === this.max;
  }
  /** Takes one count back. */
  undo(key: string): void {
    const w = this.live(key);
    if (w && (w.n -= 1) <= 0) this.map.delete(key);
  }
  clear(key: string): void {
    this.map.delete(key);
  }
}

// One set of counts per database: the server has one, and every test world has its own.
const states = new WeakMap<DB, { attempts: Windows; uploads: Windows }>();
function stateOf(db: DB) {
  let state = states.get(db);
  if (!state) {
    state = { attempts: new Windows(LIMITS.loginFailures, LIMITS.loginWindowMs), uploads: new Windows(LIMITS.uploadsPerDay, LIMITS.uploadWindowMs) };
    states.set(db, state);
  }
  return state;
}

/**
 * The key an address is counted under. A home or a phone has one IPv4 address but a whole range of
 * IPv6 addresses (a /64), so an IPv6 address is counted by its range: otherwise every attempt could
 * come from a new address.
 */
export function addressKey(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1]!;
  if (!ip.includes(':')) return ip;
  const [head = '', tail] = ip.split('%')[0]!.split('::');
  const first = head ? head.split(':') : [];
  const last = tail ? tail.split(':') : [];
  const groups = tail === undefined ? first : [...first, ...Array<string>(Math.max(0, 8 - first.length - last.length)).fill('0'), ...last];
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '').toLowerCase()).join(':')}::/64`;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * What is being guessed: a password at the login, the current password of a logged-in account, or
 * an invite link. Each kind has its own counts, so a dead invite link never closes the login.
 */
export type AttemptKind = 'login' | 'password' | 'invite';

/**
 * Call before a password or an invite link is checked. Refuses, without any check, when the name or
 * the address has failed too often in the window. Otherwise the attempt is counted at once (so that
 * many attempts sent at the same moment cannot all slip through) and the answer tells how to end it:
 * `passed()` after a right password takes the count back and clears the name; after a wrong one
 * nothing is called and the count stays.
 */
export function attempt(db: DB, kind: AttemptKind, who: { name?: string; ip?: string }, log?: Ctx['log']): { passed: () => void } {
  const { attempts } = stateOf(db);
  const nameKey = who.name === undefined ? null : `${kind}:name:${who.name}`;
  const ipKey = who.ip === undefined ? null : `${kind}:ip:${addressKey(who.ip)}`;
  const keys = [nameKey, ipKey].filter((k): k is string => k !== null);
  const closed = Math.max(0, ...keys.map((k) => attempts.closedFor(k)));
  if (closed > 0)
    throw new TRPCError({ code: 'TOO_MANY_REQUESTS', message: `Too many attempts. Try again in ${plural(Math.ceil(closed / 60_000), 'minute')}.` });
  const reached = keys.filter((k) => attempts.add(k));
  // One line when a name or an address reaches the limit (task F33), so the owner sees an attack and
  // which address to block. Never the password, and nothing else of the request.
  if (reached.length > 0)
    log?.warn(
      { lockout: kind, limit: reached.map((k) => (k === nameKey ? 'name' : 'address')).join(' and '), name: who.name, address: who.ip },
      `Too many failed attempts (${kind}): ${who.name ?? '-'} from ${who.ip ?? '-'} is closed for ${Math.round(LIMITS.loginWindowMs / 60_000)} minutes`,
    );
  return {
    passed: () => {
      if (nameKey) attempts.clear(nameKey);
      // The count of the address is not cleared: someone with an account of their own could otherwise
      // log in between guesses at other names and never reach the limit.
      if (ipKey) attempts.undo(ipKey);
    },
  };
}

/** Why this account may not upload another picture now; null when it may. */
export function uploadRefusal(db: DB, userId: string): string | null {
  const closed = stateOf(db).uploads.closedFor(userId);
  if (closed <= 0) return null;
  return `You have uploaded ${LIMITS.uploadsPerDay} pictures in 24 hours, which is the limit. Try again in ${plural(Math.ceil(closed / 3_600_000), 'hour')}.`;
}

/** Counts a picture that was stored. */
export function countUpload(db: DB, userId: string): void {
  stateOf(db).uploads.add(userId);
}

/** Refuses link data that is longer than any honest use. Called with the data as it would be stored. */
export function checkLinkDataSize(data: unknown): void {
  if (Buffer.byteLength(JSON.stringify(data ?? null)) > LIMITS.linkDataBytes)
    throw new TRPCError({ code: 'PAYLOAD_TOO_LARGE', message: `This is too long to save: ${LIMITS.linkDataBytes / KB} kB at most.` });
}

/** "1 MB" or "64 kB", for the messages. */
export const sizeText = (bytes: number) => (bytes >= MB ? `${Math.round(bytes / MB)} MB` : `${Math.round(bytes / KB)} kB`);
