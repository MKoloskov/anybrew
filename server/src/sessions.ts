// Session logs (task W5, PLAN.md section 4.5): the story beats a log touched, and what lists show of a log.

import { TRPCError } from '@trpc/server';
import { and, eq } from 'drizzle-orm';
import type { DB } from './db';
import { links, type entities } from './db/schema';
import { htmlToText } from './richtext';
import { STORYBEAT } from './storybeats';

export const SESSION = 'session';
export const TOUCHES = 'touches';

type Row = typeof entities.$inferSelect;

const refuse = (message: string) => {
  throw new TRPCError({ code: 'BAD_REQUEST', message });
};

/**
 * Refuses a `touches` link that is not from a session log to a story beat, or that is there already.
 * The caller has checked that the DM makes it and that both ends are in one System.
 */
export function checkTouches(db: Pick<DB, 'select'>, from: Row, to: Row): void {
  if (from.typeKey !== SESSION) refuse('Only a session log touches story beats');
  if (to.typeKey !== STORYBEAT) refuse('A session log touches story beats only');
  const twice = db
    .select({ id: links.id })
    .from(links)
    .where(and(eq(links.fromId, from.id), eq(links.kind, TOUCHES), eq(links.toId, to.id)))
    .get();
  if (twice) refuse('This story beat is touched already');
}

const EXCERPT = 300;

/** What the Sessions list and the summary show of a log, from the values the viewer may see. `resolve` hides mentions the viewer may not follow. */
export function sessionInfo(row: Pick<Row, 'createdAt'>, seen: Record<string, unknown>, resolve: (html: string) => string) {
  const text = typeof seen.summary === 'string' ? htmlToText(resolve(seen.summary)) : '';
  return {
    number: typeof seen.number === 'number' ? seen.number : null,
    date: typeof seen.date === 'string' ? seen.date : '',
    made: row.createdAt,
    excerpt: text.length > EXCERPT ? `${text.slice(0, EXCERPT).trimEnd()}…` : text,
  };
}
