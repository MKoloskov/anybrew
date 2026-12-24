import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

// Live updates (task D1): one WebSocket per open System, at /api/live. The server sends no content
// over it, only short notices of what to ask for again; the matching queries are then asked through
// the usual procedures, which filter what this person may see.

/** While the connection is open, each query is still asked now and then, in case a notice was lost. */
const SAFETY_MS = 60_000;
/** Without the connection the app asks as it did before live updates. */
const FALLBACK_MS = 10_000;
const PING_MS = 25_000;
const RETRY_MAX_MS = 30_000;

let connected = false;

/**
 * The `refetchInterval` of every query that shows what other people may change: slow while the
 * live connection is open, every ten seconds while it is not.
 */
export const liveInterval = (): number => (connected ? SAFETY_MS : FALLBACK_MS);

type Notice = { t: 'entity'; id: string; type: string } | { t: 'list'; type?: string } | { t: 'requests' } | { t: 'system' };

/** Whether a notice is about the query with this key. A tRPC key is [path, { input }]. */
function touches(n: Notice, key: readonly unknown[]): boolean {
  const [path, opts] = key as [unknown, { input?: Record<string, unknown> }?];
  if (!Array.isArray(path)) return false;
  const [area, name] = path as string[];
  const input = opts?.input ?? {};
  if (n.t === 'system') return true;
  if (n.t === 'requests') return area === 'request';
  if (area === 'entity' && name === 'list') return !n.type || !input.typeKey || input.typeKey === n.type;
  // The DM table (D2) shows every character: a changed one, a new one, a deleted one.
  if (area === 'dmTable') return !('type' in n) || !n.type || n.type === 'character';
  // The characters with their owners on the People tab (U14), as the table.
  if (area === 'owner') return !('type' in n) || !n.type || n.type === 'character';
  if (n.t === 'list') return area === 'entity' && name === 'listDeleted';
  if (n.t !== 'entity') return false;
  if (area === 'progression') return true;
  // What the classes of a character still offer (C6).
  if (area === 'classAbility') return true;
  // What can be chosen inside an ability, and what is chosen (C7).
  if (area === 'choice') return true;
  // What a handbook lists, and the handbooks of an entry (M4).
  if (area === 'handbook') return true;
  // The limits of today's list of spells (U12): a tick, a class level or an ability score changes them.
  if (area === 'spells') return true;
  if (area === 'mention') return name === 'in';
  // The list of conditions (U9) is a setting of the System: only a "system" notice is about it.
  if (area === 'combat') return false;
  if (area !== 'entity') return false;
  // The entry itself and its history by id; the glossary only for a glossary term.
  if (name === 'get' || name === 'history') return input.id === n.id;
  if (name === 'glossary') return n.type === 'glossary';
  if (name === 'types') return false;
  // Links, class information and the like show other entries too (an item in an inventory), so they are all asked again.
  return true;
}

function apply(queryClient: QueryClient, n: Notice) {
  void queryClient.invalidateQueries({ predicate: (q) => touches(n, q.queryKey) });
}

function setConnected(queryClient: QueryClient, on: boolean) {
  // For the browser tests, and for anyone who wants to know: <html data-live="on">.
  document.documentElement.dataset.live = on ? 'on' : 'off';
  if (connected === on) return;
  connected = on;
  // A query takes its new interval when it is next updated. Marking it out of date does that at once
  // without asking, so the ten-second fallback starts now and not after the slow interval.
  if (!on) void queryClient.invalidateQueries({ refetchType: 'none' });
}

function connect(systemId: string, queryClient: QueryClient): () => void {
  const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/live?system=${encodeURIComponent(systemId)}`;
  let socket: WebSocket | null = null;
  let stopped = false;
  let first = true;
  let attempt = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let ping: ReturnType<typeof setInterval> | undefined;

  const open = () => {
    const ws = new WebSocket(url);
    socket = ws;
    ws.onopen = () => {
      attempt = 0;
      setConnected(queryClient, true);
      // After a reconnect notices were missed: everything is asked for once.
      if (!first) void queryClient.invalidateQueries();
      first = false;
      ping = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send('ping'), PING_MS);
    };
    ws.onmessage = (e) => {
      if (typeof e.data !== 'string' || e.data === 'pong') return;
      try {
        for (const n of JSON.parse(e.data) as Notice[]) apply(queryClient, n);
      } catch {
        /* not a notice */
      }
    };
    ws.onclose = (e) => {
      clearInterval(ping);
      if (stopped || socket !== ws) return;
      first = false;
      setConnected(queryClient, false);
      // The server closed this tab's connection to make room for a newer tab of the same account
      // (code 4429). Connecting again would push another tab out in turn, so this one stays on the
      // ten-second refresh.
      if (e.code === 4429) return;
      // Tried again after 1, 2, 4… seconds, at most every 30.
      retry = setTimeout(open, Math.min(RETRY_MAX_MS, 1000 * 2 ** attempt++));
    };
  };
  open();

  return () => {
    stopped = true;
    clearTimeout(retry);
    clearInterval(ping);
    socket?.close();
    setConnected(queryClient, false);
  };
}

/** Keeps the live connection of the open System. Used once, by the page of the System. */
export function useLive(systemId: string) {
  const queryClient = useQueryClient();
  useEffect(() => connect(systemId, queryClient), [systemId, queryClient]);
}
