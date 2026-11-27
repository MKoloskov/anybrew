import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { Term } from '../glossary-match';

type Props = { term: Term; lang: 'en' | 'ru'; children: React.ReactNode };

/**
 * A glossary term, underlined with dots. Its definition opens on hover, on keyboard focus and on a tap,
 * and closes on leaving, on a tap elsewhere or on Escape. A Russian reader sees the Russian form first.
 * Everything in it is rendered as text.
 */
export function TermPopover({ term, lang, children }: Props) {
  const [open, setOpen] = useState(false);
  const [shift, setShift] = useState(0);
  const ref = useRef<HTMLSpanElement>(null);
  const box = useRef<HTMLSpanElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const escape = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  // Keeps the box on the screen when the term is near the right edge, as on a phone.
  useLayoutEffect(() => {
    if (!open || !box.current) return setShift(0);
    // Measured once per opening, while the box still sits at the start of the term.
    setShift(Math.max(0, box.current.getBoundingClientRect().right - (window.innerWidth - 8)));
  }, [open]);

  return (
    <span
      ref={ref}
      className="relative cursor-help underline decoration-dotted underline-offset-2"
      tabIndex={0}
      data-term={term.term}
      aria-describedby={open ? id : undefined}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      onClick={() => setOpen(true)}
    >
      {children}
      {open && (
        <span
          ref={box}
          id={id}
          role="tooltip"
          data-term-popover={term.term}
          style={{ left: -shift }}
          className="card absolute top-full z-30 mt-1 block w-64 max-w-[calc(100vw-1rem)] cursor-auto p-2 text-left text-sm font-normal whitespace-normal text-fg not-italic shadow-lg"
        >
          {lang === 'ru' && term.ru && <span className="block font-semibold">{term.ru}</span>}
          <span className="block whitespace-pre-wrap">{term.definition}</span>
        </span>
      )}
    </span>
  );
}
