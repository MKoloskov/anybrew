// The tree of the world wiki (task W1). A page has at most one parent page, stored as a link of
// kind `parent` from the page to its parent (PLAN.md section 2: relations are links).

import { TRPCError } from '@trpc/server';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { DB } from './db';
import { entities, links } from './db/schema';
import { canSeeEntity, type Viewer } from './visibility';

export const WIKI = 'wiki';
export const PARENT = 'parent';

type Reader = Pick<DB, 'select'>;
type Page = { id: string; systemId: string; typeKey: string };

const refuse = (message: string) => {
  throw new TRPCError({ code: 'BAD_REQUEST', message });
};

/** The parent link of a page, if it has one. */
function parentLinkOf(db: Reader, pageId: string) {
  return db
    .select()
    .from(links)
    .where(and(eq(links.fromId, pageId), eq(links.kind, PARENT)))
    .get();
}

/**
 * Refuses a parent that would not keep the wiki a tree: a second parent, a parent that is not a wiki
 * page of the same System, the page itself, or a page that lies under this one.
 */
export function checkParent(db: Reader, page: Page, parent: Page): void {
  if (page.typeKey !== WIKI || parent.typeKey !== WIKI) refuse('Only a wiki page can be the parent of a wiki page');
  if (page.systemId !== parent.systemId) refuse('The parent page must be in the same System');
  if (page.id === parent.id) refuse('A page cannot be its own parent');
  if (parentLinkOf(db, page.id)) refuse('This page already has a parent page');
  // Up from the new parent: meeting the page itself means the parent lies under it.
  const seen = new Set<string>();
  for (let id: string | undefined = parent.id; id && !seen.has(id); id = parentLinkOf(db, id)?.toId) {
    if (id === page.id) refuse('The parent page lies under this page');
    seen.add(id);
  }
}

/**
 * The parent of each wiki page as one viewer may know it: a page whose parent the viewer may not see
 * (or that is deleted) is at the top level for them, and nothing of that parent is returned.
 */
export function parentsFor(db: Reader, systemId: string, viewer: Viewer): (pageId: string) => string | null {
  const rows = db
    .select({ fromId: links.fromId, toId: links.toId })
    .from(links)
    .where(and(eq(links.systemId, systemId), eq(links.kind, PARENT)))
    .all();
  const parentIds = [...new Set(rows.map((r) => r.toId))];
  const visible = new Set<string>();
  for (let i = 0; i < parentIds.length; i += 500)
    for (const p of db
      .select()
      .from(entities)
      .where(and(inArray(entities.id, parentIds.slice(i, i + 500)), isNull(entities.deletedAt)))
      .all())
      if (canSeeEntity(viewer, p)) visible.add(p.id);
  const parentOf = new Map(rows.filter((r) => visible.has(r.toId)).map((r) => [r.fromId, r.toId]));
  return (pageId) => parentOf.get(pageId) ?? null;
}

/** The links that hang child pages under a page, for freeing them when the page is deleted. */
export function childLinksOf(db: Reader, pageId: string) {
  return db
    .select()
    .from(links)
    .where(and(eq(links.toId, pageId), eq(links.kind, PARENT)))
    .all();
}

/** What the Wiki tab searches and filters by, from the values the viewer may see. */
export function wikiInfo(seen: Record<string, unknown>) {
  return {
    summary: typeof seen.summary === 'string' ? seen.summary : '',
    categories: Array.isArray(seen.categories) ? seen.categories.filter((c): c is string => typeof c === 'string') : [],
  };
}
