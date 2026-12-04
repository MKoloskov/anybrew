import { useEffect, useRef, useState } from 'react';

const sameSet = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join(',') === [...b].sort().join(',');

/**
 * A choice of keys that is ticked here and saved on the server as a whole: the tick shows at once,
 * and the saved choice replaces it when it arrives. Two things keep quick ticks from being lost:
 *
 * - One save at a time. A tick made while a save is on its way waits for it, and only the newest
 *   choice is sent then: two saves sent together may be handled by the server in the other order.
 * - While a save is awaited, an older choice from the server is not taken (after five seconds it is,
 *   so a refused save does not hold the choice back for good), as in the table editor (F24). With
 *   live updates (task D1) such answers come more often.
 */
export function useSavedChoice(saved: string[], save: (next: string[]) => Promise<unknown>): [string[], (next: string[]) => void] {
  const [chosen, setChosen] = useState(saved);
  const awaited = useRef<{ next: string[]; at: number } | null>(null);
  const sending = useRef(false);
  const waiting = useRef<string[] | null>(null);
  const savedKey = saved.join(',');
  useEffect(() => {
    const now = savedKey ? savedKey.split(',') : [];
    const a = awaited.current;
    if (a && !sameSet(a.next, now) && Date.now() - a.at < 5000) return;
    awaited.current = null;
    setChosen(now);
  }, [savedKey]);

  const send = (next: string[]) => {
    sending.current = true;
    awaited.current = { next, at: Date.now() };
    // A refused save is told by the caller's own handler; here only the queue goes on.
    void save(next)
      .catch(() => undefined)
      .finally(() => {
        const later = waiting.current;
        waiting.current = null;
        if (later) send(later);
        else sending.current = false;
      });
  };
  const choose = (next: string[]) => {
    awaited.current = { next, at: Date.now() };
    setChosen(next);
    if (sending.current) waiting.current = next;
    else send(next);
  };
  return [chosen, choose];
}
