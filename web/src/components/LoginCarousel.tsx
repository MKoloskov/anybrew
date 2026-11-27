import { useEffect, useState } from 'react';

type Picture = { id: string; title: string };

/** How long one picture stays. */
const SHOW_MS = 8000;
const address = (id: string) => `/api/login-picture/${id}`;

/** Loads a picture into the browser's cache. Says whether it could be loaded. */
const preload = (id: string) =>
  new Promise<boolean>((resolve) => {
    const img = new Image();
    img.onload = () => resolve(true);
    img.onerror = () => resolve(false);
    img.src = address(id);
  });

/**
 * The artwork behind the card of the login and invite pages (PLAN.md section 11.5): the pictures the
 * DMs chose for it, one after the other, each with its title. They are public by design.
 * It draws nothing when there are no pictures, so the stone texture of the page shows as before.
 */
export function LoginCarousel() {
  const [pictures, setPictures] = useState<Picture[]>([]);
  const [index, setIndex] = useState(0);
  // The picture shown before this one stays underneath while the new one fades in.
  const [previous, setPrevious] = useState<Picture | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const response = await fetch('/api/login-pictures');
        const list = response.ok ? ((await response.json()) as Picture[]) : [];
        if (!Array.isArray(list) || !list.length) return;
        // Every visit starts at another picture.
        const start = Math.floor(Math.random() * list.length);
        await preload(list[start]!.id);
        if (!alive) return;
        setIndex(start);
        setPictures(list);
      } catch {
        /* no pictures: the stone texture stays */
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (pictures.length < 2) return;
    let alive = true;
    const timer = setTimeout(async () => {
      const next = (index + 1) % pictures.length;
      // The next picture is loaded first, so it never appears half drawn.
      const loaded = await preload(pictures[next]!.id);
      if (!alive) return;
      if (loaded) {
        setPrevious(pictures[index]!);
        setIndex(next);
      } else {
        // A picture that is gone (the DM removed it) leaves the round.
        setPictures(pictures.filter((_, i) => i !== next));
        setIndex(next < index ? index - 1 : index);
      }
    }, SHOW_MS);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [pictures, index]);

  const current = pictures[index];
  if (!current) return null;
  return (
    <div className="pointer-events-none fixed inset-0 overflow-hidden" data-login-art={current.id}>
      {previous && previous.id !== current.id && (
        <img key={previous.id} src={address(previous.id)} alt="" className="absolute inset-0 size-full object-cover" />
      )}
      <img key={current.id} src={address(current.id)} alt="" className="login-art-fade absolute inset-0 size-full object-cover" data-login-art-picture />
      <div className="login-art-veil absolute inset-0" />
      {current.title && (
        <p key={`title-${current.id}`} className="login-art-title login-art-fade display absolute bottom-4 left-5 max-w-[80%] text-lg sm:bottom-6 sm:left-8 sm:text-2xl" data-login-art-title>
          {current.title}
        </p>
      )}
    </div>
  );
}
