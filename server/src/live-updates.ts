// Live updates (task D1, PLAN.md section 8): one WebSocket per open System, at /api/live.
//
// The socket carries NO content. After a change is committed, the server sends a short notice of
// what to ask for again: an entry (its id and type), a list, "requests", "system" or "all". The browser then
// asks through the usual procedures, so the visibility filter stays the only place where content is
// decided. A notice itself goes only to people who may see what it is about.
//
// One hook finds the changes: every mutation passes `beforeMutation` and `afterMutation` (trpc.ts),
// and the routes outside tRPC pass `flushLive`. The change log is read from where the last notice
// ended, so whoever writes a change, it is found. The few mutations that write no change (requests,
// progression entries, System settings and people) are told by their path.

// The cookie plugin's types are named here because the web app's type check reads this file too (through trpc.ts).
import type {} from '@fastify/cookie';
import websocket from '@fastify/websocket';
import { and, eq, gt, inArray, max } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import { userFromToken } from './auth';
import type { DB } from './db';
import { changes, entities, members, progression, requests } from './db/schema';
import { effectiveSchema, getSchema } from './schemas';
import { KNOWS, spellsPageOpen } from './spells-known';
import { viewerFor } from './trpc';
import { canSeeEntity, isOutsider, type Audience, type Viewer } from './visibility';

/** What the browser is told to ask for again. Never a name or a value. */
export type Notice =
  | { t: 'entity'; id: string; type: string }
  /** The list of one type, or every list when no type is given. */
  | { t: 'list'; type?: string }
  | { t: 'requests' }
  /** The settings of the System (its name, card fields, columns, saved views, invites): the System and the lists. */
  | { t: 'system' }
  /** People, campaigns, parties, or much at once: who sees what may have changed, so everything is asked again. */
  | { t: 'all' };

/** Open connections of one account, over all its tabs and devices. */
export const MAX_CONNECTIONS_PER_USER = 8;
/** The browser sends "ping" only; a longer message closes the connection. */
export const MAX_MESSAGE_BYTES = 64;
/** A connection that has not sent a ping for this long is closed. */
const SILENCE_MS = 90_000;
/** More changes than this in one System at once become one "system" notice. */
const MANY_CHANGES = 50;
const MANY_NOTICES = 30;
/** Close codes of the application (4000-4999 are free for it). */
const CLOSE_SESSION_ENDED = 4401;
/** The account opened more connections than allowed; the browser does not try again soon. */
export const CLOSE_TOO_MANY = 4429;

type Conn = { socket: WebSocket; userId: string; systemId: string; token: string; heard: number };
type EntityRow = typeof entities.$inferSelect;
type Change = Pick<typeof changes.$inferSelect, 'id' | 'systemId' | 'entityId' | 'target'>;

class Hub {
  readonly conns = new Set<Conn>();
  /** The last row of the change log that was looked at; null while nobody is connected. */
  private cursor: number | null = null;

  constructor(private readonly db: DB) {}

  private lastChange(): number {
    return this.db.select({ id: max(changes.id) }).from(changes).get()?.id ?? 0;
  }

  add(conn: Conn): void {
    if (this.cursor === null) this.cursor = this.lastChange();
    this.conns.add(conn);
  }

  remove(conn: Conn): void {
    this.conns.delete(conn);
    if (!this.conns.size) this.cursor = null;
  }

  /**
   * Keeps the connections of one account under the limit: the oldest give way to a new one, so the
   * page opened last is the live one. A page that lost its connection this way asks every ten seconds.
   */
  makeRoom(userId: string): void {
    const own = [...this.conns].filter((c) => c.userId === userId);
    for (const conn of own.slice(0, Math.max(0, own.length - (MAX_CONNECTIONS_PER_USER - 1)))) {
      this.remove(conn);
      conn.socket.close(CLOSE_TOO_MANY, 'too many connections');
    }
  }

  /** Closes the connections whose session ended or whose person left the System. */
  checkSessions(): void {
    for (const conn of [...this.conns]) if (!this.stillIn(conn)) this.close(conn);
  }

  stillIn(conn: Conn): boolean {
    if (userFromToken(this.db, conn.token)?.id !== conn.userId) return false;
    return !!this.db
      .select({ role: members.role })
      .from(members)
      .where(and(eq(members.systemId, conn.systemId), eq(members.userId, conn.userId)))
      .get();
  }

  close(conn: Conn): void {
    this.remove(conn);
    conn.socket.close(CLOSE_SESSION_ENDED, 'session ended');
  }

  /** Closes what has been silent for too long: a browser that is gone without saying so. */
  sweep(now = Date.now()): void {
    for (const conn of [...this.conns])
      if (now - conn.heard > SILENCE_MS) {
        this.remove(conn);
        conn.socket.terminate();
      }
  }

  /** The people connected to a System, each with their standing in it. Someone who is no longer a member is closed. */
  private audience(systemId: string): { viewer: Viewer; conns: Conn[] }[] {
    const byUser = new Map<string, Conn[]>();
    for (const c of this.conns) if (c.systemId === systemId) byUser.set(c.userId, [...(byUser.get(c.userId) ?? []), c]);
    const out: { viewer: Viewer; conns: Conn[] }[] = [];
    for (const [userId, conns] of byUser) {
      try {
        out.push({ viewer: viewerFor(this.db, userId, systemId), conns });
      } catch {
        conns.forEach((c) => this.close(c));
      }
    }
    return out;
  }

  /** Sends to each person of a System the notices `pick` gives for them. */
  private send(systemId: string, pick: (viewer: Viewer) => Notice[]): void {
    for (const { viewer, conns } of this.audience(systemId)) {
      const unique = new Map(pick(viewer).map((n) => [JSON.stringify(n), n]));
      if (!unique.size) continue;
      const notices: Notice[] = unique.size > MANY_NOTICES ? [{ t: 'all' }] : [...unique.values()];
      const message = JSON.stringify(notices);
      for (const c of conns) if (c.socket.readyState === c.socket.OPEN) c.socket.send(message);
    }
  }

  system(systemId: string, everything = false): void {
    this.send(systemId, () => [{ t: everything ? 'all' : 'system' }]);
  }

  /** A request notice goes to its player and the DMs only. */
  requests(systemId: string, playerId: string): void {
    this.send(systemId, (viewer) => (viewer.role === 'dm' || viewer.userId === playerId ? [{ t: 'requests' }] : []));
  }

  /** Something of an entry that the change log does not hold (its progression entries). */
  entity(entityId: string): void {
    const row = this.db.select().from(entities).where(eq(entities.id, entityId)).get();
    if (row) this.send(row.systemId, (viewer) => (canSeeEntity(viewer, row) ? [{ t: 'entity', id: row.id, type: row.typeKey }] : []));
  }

  /** Reads the change log from where the last notice ended and tells who may know. */
  flush(): void {
    if (this.cursor === null) return;
    const rows: Change[] = this.db
      .select({ id: changes.id, systemId: changes.systemId, entityId: changes.entityId, target: changes.target })
      .from(changes)
      .where(gt(changes.id, this.cursor))
      .orderBy(changes.id)
      .limit(MANY_CHANGES * 4 + 1)
      .all();
    if (!rows.length) return;
    // More than is worth reading one by one (an import, a restore): everyone asks for everything once.
    if (rows.length > MANY_CHANGES * 4) {
      this.cursor = this.lastChange();
      for (const systemId of new Set([...this.conns].map((c) => c.systemId))) this.system(systemId, true);
      return;
    }
    this.cursor = rows[rows.length - 1]!.id;
    const bySystem = new Map<string, Change[]>();
    for (const r of rows) bySystem.set(r.systemId, [...(bySystem.get(r.systemId) ?? []), r]);
    for (const [systemId, list] of bySystem) {
      if (list.length > MANY_CHANGES) this.system(systemId, true);
      else this.tell(systemId, list);
    }
  }

  private tell(systemId: string, list: Change[]): void {
    const rowOf = new Map<string, EntityRow | undefined>();
    const load = (id: string) => {
      // A deleted entry is read too: its deletion is told to those who could see it.
      if (!rowOf.has(id)) rowOf.set(id, this.db.select().from(entities).where(eq(entities.id, id)).get());
      const row = rowOf.get(id);
      return row?.systemId === systemId ? row : undefined;
    };
    // The old and new values are read only for the changes that need them, and never sent.
    const needValues = list.filter((c) => VALUE_TARGETS.has(c.target)).map((c) => c.id);
    const values = new Map(
      needValues.length
        ? this.db
            .select({ id: changes.id, oldValue: changes.oldValue, newValue: changes.newValue })
            .from(changes)
            .where(inArray(changes.id, needValues))
            .all()
            .map((v) => [v.id, v])
        : [],
    );
    this.send(systemId, (viewer) => list.flatMap((c) => noticesFor(viewer, c, values.get(c.id), load)));
  }
}

const VALUE_TARGETS = new Set<string>(['visibility', 'owner', 'campaigns', 'link']);

const isAudience = (v: unknown): v is Audience =>
  !!v && typeof v === 'object' && typeof (v as Audience).all === 'boolean' && Array.isArray((v as Audience).players) && Array.isArray((v as Audience).parties);

/** The entry as it was before a change to who may see it; null when the old value cannot be read. */
function before(row: EntityRow, target: string, old: unknown): EntityRow | null {
  if (target === 'visibility') return isAudience(old) ? { ...row, visibility: old } : null;
  if (target === 'owner') return old === null || typeof old === 'string' ? { ...row, ownerId: old } : null;
  if (target === 'campaigns') return Array.isArray(old) ? { ...row, campaignIds: old.filter((c): c is string => typeof c === 'string') } : null;
  return null;
}

/** As in the entity routes: what an entry with an outside view is linked to stays with its owner and the DM. */
const closedTo = (viewer: Viewer, row: EntityRow) => !!getSchema(row.typeKey)?.outside && isOutsider(viewer, row);

/** Whether the viewer receives a link of this kind from `from` to `to`, by the rule of `entity.links`. */
function seesLink(viewer: Viewer, from: EntityRow, to: EntityRow | undefined, kind: unknown): boolean {
  if (!canSeeEntity(viewer, from)) return false;
  if (to && (!canSeeEntity(viewer, to) || closedTo(viewer, to))) return false;
  if (!closedTo(viewer, from)) return true;
  const schema = effectiveSchema(from.typeKey, from.modules, from.customSchema);
  return kind === KNOWS && !!schema && spellsPageOpen(schema, from, viewer);
}

/**
 * The notices one change gives one viewer. An entry notice goes only to whoever may see the entry
 * at all, by the rule the lists use (`canSeeEntity`); a link only to whoever may see both of its
 * ends; a change to who may see an entry to those who gain and to those who lose it.
 */
function noticesFor(
  viewer: Viewer,
  change: Change,
  values: { oldValue: unknown; newValue: unknown } | undefined,
  load: (id: string) => EntityRow | undefined,
): Notice[] {
  const row = load(change.entityId);
  if (!row) return [];
  const about = (r: EntityRow): Notice => ({ t: 'entity', id: r.id, type: r.typeKey });
  switch (change.target) {
    case 'visibility':
    case 'owner':
    case 'campaigns': {
      const was = before(row, change.target, values?.oldValue);
      // It appears in or leaves lists and the links of other entries, so every list is asked for again.
      return canSeeEntity(viewer, row) || (was && canSeeEntity(viewer, was)) ? [about(row), { t: 'list' }] : [];
    }
    case 'delete':
    case 'restore':
      return canSeeEntity(viewer, row) ? [about(row), { t: 'list' }] : [];
    case 'link': {
      const link = (values?.newValue ?? values?.oldValue) as { kind?: unknown; toId?: unknown } | null | undefined;
      const to = typeof link?.toId === 'string' ? load(link.toId) : undefined;
      if (!seesLink(viewer, row, to, link?.kind)) return [];
      return to ? [about(row), about(to)] : [about(row)];
    }
    default:
      return canSeeEntity(viewer, row) ? [about(row)] : [];
  }
}

// ---- The hook of the mutations ----

const hubs = new WeakMap<DB, Hub>();

/** After a route outside tRPC wrote something (a picture upload, a restore). */
export function flushLive(db: DB): void {
  const hub = hubs.get(db);
  if (!hub?.conns.size) return;
  try {
    hub.flush();
    hub.checkSessions();
  } catch (e) {
    console.error('live updates: flush failed', e);
  }
}

/** The mutations of the System that change its settings only, not who may see what. */
const SETTINGS = new Set(['system.setCardFields', 'system.setInventoryColumns', 'system.rename', 'system.createInvite', 'system.revokeInvite']);

type Before = { request?: { systemId: string; playerId: string }; entityId?: string; systemId?: string };

const requestOf = (db: DB, id: unknown) =>
  typeof id === 'string' ? db.select({ systemId: requests.systemId, playerId: requests.playerId }).from(requests).where(eq(requests.id, id)).get() : undefined;

/**
 * Before a mutation runs: what it is about, for the mutations that write no change. Read before,
 * because a deleted request is gone afterwards. Never fails the mutation.
 */
export async function beforeMutation(db: DB, path: string, getRawInput: () => Promise<unknown>): Promise<Before | null> {
  if (!hubs.get(db)?.conns.size) return null;
  try {
    const raw = await getRawInput();
    const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const area = path.split('.')[0];
    if (area === 'request') return { request: requestOf(db, input.id), systemId: typeof input.systemId === 'string' ? input.systemId : undefined };
    if (area === 'progression' && typeof input.id === 'number')
      return { entityId: db.select({ entityId: progression.entityId }).from(progression).where(eq(progression.id, input.id)).get()?.entityId };
    return { systemId: typeof input.systemId === 'string' ? input.systemId : undefined };
  } catch {
    return {};
  }
}

/** After a mutation, whether it succeeded or not: what it committed is told. Never fails the mutation. */
export function afterMutation(db: DB, path: string, was: Before | null, result: unknown): void {
  const hub = hubs.get(db);
  if (!hub?.conns.size || !was) return;
  try {
    hub.flush();
    const area = path.split('.')[0];
    const data = (result && typeof result === 'object' ? result : {}) as Record<string, unknown>;
    if (area === 'request') {
      // A new request is found by the id the mutation answered with.
      const request = was.request ?? requestOf(db, data.id);
      if (request) hub.requests(request.systemId, request.playerId);
    } else if (area === 'progression') {
      if (was.entityId) hub.entity(was.entityId);
    } else if (area === 'system' || area === 'spellView' || area === 'auth') {
      // A logout, a new password, a removal from the System: those connections end here.
      hub.checkSessions();
      // Joining answers with the System joined.
      const systemId = was.systemId ?? (area === 'auth' && typeof data.systemId === 'string' ? data.systemId : undefined);
      // Settings change the System and its lists; people, campaigns and parties change what everyone may see.
      if (systemId && path !== 'auth.setup') hub.system(systemId, !SETTINGS.has(path) && area !== 'spellView');
    }
  } catch (e) {
    console.error('live updates: notice failed', e);
  }
}

// ---- The endpoint ----

/**
 * GET /api/live?system=<id>, upgraded to a WebSocket. Open only to a logged-in session (the cookie of
 * the API) from the site's own pages (the Origin is checked: a browser sends cookies with a WebSocket
 * to any site that asks) and for a System the person is a member of. Anything else is refused before
 * the upgrade, a System that does not exist like one the person is not in.
 */
export async function registerLive(app: FastifyInstance, db: DB, cookieName: string): Promise<void> {
  const hub = new Hub(db);
  hubs.set(db, hub);
  await app.register(websocket, { options: { maxPayload: MAX_MESSAGE_BYTES } });

  const timer = setInterval(() => hub.sweep(), SILENCE_MS / 3);
  timer.unref();
  app.addHook('onClose', async () => {
    clearInterval(timer);
    for (const conn of [...hub.conns]) {
      hub.remove(conn);
      conn.socket.terminate();
    }
    hubs.delete(db);
  });
  // Routes outside tRPC that write (a picture upload, a restore of the System) are found here.
  app.addHook('onResponse', async (req) => {
    if (req.method !== 'GET' && req.method !== 'HEAD' && !req.url.startsWith('/trpc')) flushLive(db);
  });

  const sameSite = (origin: string | undefined, host: string | undefined) => {
    if (!origin || !host) return false;
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  };

  app.get(
    '/api/live',
    {
      websocket: true,
      preValidation: async (req, reply) => {
        if (!sameSite(req.headers.origin, req.headers.host)) return reply.code(403).send({ error: 'Forbidden' });
        const user = userFromToken(db, req.cookies[cookieName] ?? undefined);
        if (!user) return reply.code(401).send({ error: 'Log in first' });
        const systemId = (req.query as { system?: unknown }).system;
        const member =
          typeof systemId === 'string' &&
          db.select({ role: members.role }).from(members).where(and(eq(members.systemId, systemId), eq(members.userId, user.id))).get();
        if (!member) return reply.code(404).send({ error: 'Not found' });
      },
    },
    (socket, req) => {
      const token = req.cookies[cookieName] ?? '';
      const conn: Conn = { socket, userId: userFromToken(db, token)?.id ?? '', systemId: String((req.query as { system?: unknown }).system), token, heard: Date.now() };
      // The session may have ended between the check and the upgrade.
      if (!conn.userId || !hub.stillIn(conn)) return socket.close(CLOSE_SESSION_ENDED, 'session ended');
      hub.makeRoom(conn.userId);
      hub.add(conn);
      socket.on('close', () => hub.remove(conn));
      socket.on('error', () => hub.remove(conn));
      // Whatever the browser sends is ignored, except a ping, which also keeps the connection open.
      socket.on('message', (data, isBinary) => {
        if (isBinary || data.toString() !== 'ping') return;
        conn.heard = Date.now();
        if (!hub.stillIn(conn)) return hub.close(conn);
        socket.send('pong');
      });
    },
  );
}
