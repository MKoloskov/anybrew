import { useEffect, useRef, useState } from 'react';

const sameSet = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join(',') === [...b].sort().join(',');

/**
 * A choice of keys that is ticked here and saved on the server: the tick shows at once, and the saved
 * choice replaces it when it arrives. While a save is awaited, an older choice from the server is
 * not taken (after five seconds it is, so a refused save does not hold the choice back for good):
 * otherwise a second tick made before the first answer has come back would be lost. With live
 * updates (task D1) such answers come more often, as with the table editor (F24).
 */
export function useSavedChoice(saved: string[]): [string[], (next: string[]) => void] {
  const [chosen, setChosen] = useState(saved);
  const awaited = useRef<{ next: string[]; at: number } | null>(null);
  const savedKey = saved.join(',');
  useEffect(() => {
    const now = savedKey ? savedKey.split(',') : [];
    const a = awaited.current;
    if (a && !sameSet(a.next, now) && Date.now() - a.at < 5000) return;
    awaited.current = null;
    setChosen(now);
  }, [savedKey]);
  const choose = (next: string[]) => {
    awaited.current = { next, at: Date.now() };
    setChosen(next);
  };
  return [chosen, choose];
}

/**
 * Saves that leave one after another: the next is sent when the one before has been answered. Two
 * saves sent side by side may reach the server in the other order, and the older choice would then
 * be the one that stays (seen in CI on the inventory columns, three ticks in a row).
 */
export function useInOrder(): (send: () => Promise<unknown>) => void {
  const last = useRef<Promise<unknown>>(Promise.resolve());
  return (send) => {
    last.current = last.current.then(send).catch(() => undefined);
  };
}
