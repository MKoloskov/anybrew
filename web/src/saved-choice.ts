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
