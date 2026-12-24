import { useState } from 'react';
import type { Out } from './trpc';

// The saved views of the DM summary table (task D3): what the table and its view bar share.

export type DmTableView = Out['dmTable']['get']['views'][number];
/** The filters of the Characters page that a view keeps: kind tab, tags, campaign, "No owner". */
export type TableFilters = DmTableView['filters'];

const storeKey = (systemId: string) => `dm-table-view:${systemId}`;

/** The view last used in this browser, one per System; null for the table without a view. */
export function useRememberedView(systemId: string): [string | null, (id: string | null) => void] {
  const [id, setId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(storeKey(systemId)) || null;
    } catch {
      return null;
    }
  });
  const choose = (next: string | null) => {
    setId(next);
    try {
      if (next) localStorage.setItem(storeKey(systemId), next);
      else localStorage.removeItem(storeKey(systemId));
    } catch {
      /* private window or blocked storage: the view just is not remembered */
    }
  };
  return [id, choose];
}

const tagsKey = (tags: string[]) => [...tags].sort().join('\n');

/** Whether the page's filters are those of the view. */
export const sameFilters = (a: TableFilters, b: TableFilters) =>
  a.tab === b.tab && a.campaign === b.campaign && a.noOwner === b.noOwner && tagsKey(a.tags) === tagsKey(b.tags);
