import { Mention } from '@tiptap/extension-mention';
import type { SuggestionKeyDownProps, SuggestionProps } from '@tiptap/suggestion';
import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation } from 'wouter';
import { useBilingual } from '../lang';
import { tabOfType } from '../tabs';
import { trpc } from '../trpc';

// @mentions of entries in formatted texts (task W2, PLAN.md 4.4).
// A mention is <a data-mention="ID" data-type="TYPE">Name</a>. The server sends it only for an entry the
// reader may see, with the entry's current name; a mention of anything else arrives as plain words.

type Choice = { id: string; name: string; nameRu: string | null; typeKey: string };

/** Every page of a System lies under /s/<systemId>/. */
function useSystemId(): string | null {
  const [location] = useLocation();
  return /^\/s\/([^/]+)/.exec(location)?.[1] ?? null;
}

const pageOf = (systemId: string, typeKey: string, id: string) => `/s/${systemId}/${tabOfType(typeKey)?.key ?? 'notes'}/${id}`;
const nounOf = (typeKey: string) => tabOfType(typeKey)?.noun ?? typeKey;

/** A mention as it is read: a link to the page of the entry, in the tab of its type. */
export function MentionLink({ id, type, children }: { id: string; type: string; children: React.ReactNode }) {
  const systemId = useSystemId();
  if (!systemId) return <>{children}</>;
  return (
    <Link href={pageOf(systemId, type, id)} data-mention={id}>
      {children}
    </Link>
  );
}

/** The mention inside the editor. It is written out in the same shape the server sends, so an unchanged text stays equal to itself. */
const EntryMention = Mention.extend({
  addAttributes() {
    return {
      id: {
        default: null,
        parseHTML: (el: HTMLElement) => el.getAttribute('data-mention'),
        renderHTML: (attrs: { id?: string | null }) => (attrs.id ? { 'data-mention': attrs.id } : {}),
      },
      type: {
        default: null,
        parseHTML: (el: HTMLElement) => el.getAttribute('data-type'),
        renderHTML: (attrs: { type?: string | null }) => (attrs.type ? { 'data-type': attrs.type } : {}),
      },
      label: { default: null, parseHTML: (el: HTMLElement) => el.textContent, renderHTML: () => ({}) },
    };
  },
  parseHTML() {
    return [{ tag: 'a[data-mention]', priority: 60 }];
  },
  renderHTML({ node, HTMLAttributes }) {
    return ['a', HTMLAttributes, String(node.attrs.label ?? '')];
  },
  renderText({ node }) {
    return String(node.attrs.label ?? '');
  },
});

const MAX_CHOICES = 8;

function matching(all: Choice[], query: string): Choice[] {
  const q = query.trim().toLowerCase();
  const rank = (c: Choice) => {
    const names = [c.name.toLowerCase(), (c.nameRu ?? '').toLowerCase()];
    return names.some((n) => n.startsWith(q)) ? 0 : names.some((n) => n.includes(q)) ? 1 : 2;
  };
  return all
    .map((c) => ({ c, rank: rank(c) }))
    .filter((r) => r.rank < 2)
    .sort((a, b) => a.rank - b.rank)
    .slice(0, MAX_CHOICES)
    .map((r) => r.c);
}

type Asked = { query: string; pick: (attrs: { id: string; label: string; type: string }) => void; host: HTMLElement };

/**
 * The `@` choice of the formatted-text editor: the extension to give the editor, and the list to render
 * beside it. Typing `@` and a part of a name (English or Russian) lists the entries the writer may see,
 * each with its type; Enter, Tab or a click puts the mention into the text. The entries are asked from
 * the server the first time `@` is typed.
 */
export function useMentionChoice(enabled: boolean) {
  const systemId = useSystemId();
  const [asked, setAsked] = useState<Asked | null>(null);
  const [selected, setSelected] = useState(0);
  const [wanted, setWanted] = useState(false);
  const choices = trpc.mention.choices.useQuery({ systemId: systemId ?? '' }, { enabled: enabled && wanted && !!systemId, staleTime: 30_000 });
  const bilingual = useBilingual();

  const shown = asked ? matching(choices.data ?? [], asked.query) : [];
  // What the key handler of the editor reads: it is made once, so it looks through this.
  const live = useRef({ asked, shown, selected });
  live.current = { asked, shown, selected };
  const choose = (c: Choice | undefined) => {
    if (c) live.current.asked?.pick({ id: c.id, label: c.name, type: c.typeKey });
  };

  const extension = useMemo(() => {
    if (!enabled) return null;
    return EntryMention.configure({
      suggestion: {
        char: '@',
        render: () => {
          let unmount: (() => void) | null = null;
          const ask = (props: SuggestionProps, host: HTMLElement) => {
            setAsked({ query: props.query, pick: props.command, host });
            setSelected(0);
          };
          let host: HTMLElement | null = null;
          return {
            onStart: (props: SuggestionProps) => {
              setWanted(true);
              host = document.createElement('div');
              host.style.zIndex = '60';
              // The editor's suggestion plugin places the list at the cursor and keeps it there on scroll.
              unmount = props.mount(host);
              ask(props, host);
            },
            onUpdate: (props: SuggestionProps) => host && ask(props, host),
            onExit: () => {
              unmount?.();
              unmount = host = null;
              setAsked(null);
            },
            onKeyDown: ({ event }: SuggestionKeyDownProps) => {
              const { shown: list, selected: at } = live.current;
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                if (list.length) setSelected((at + (event.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length);
                return true;
              }
              if ((event.key === 'Enter' || event.key === 'Tab') && list.length) {
                const c = list[Math.min(at, list.length - 1)];
                if (c) live.current.asked?.pick({ id: c.id, label: c.name, type: c.typeKey });
                return true;
              }
              return false;
            },
          };
        },
      },
    });
  }, [enabled]);

  const list =
    asked &&
    createPortal(
      <ul role="listbox" aria-label="Mention an entry" data-mention-choices className="card max-h-64 max-w-[calc(100vw-1rem)] min-w-48 overflow-y-auto p-1 text-sm shadow-lg">
        {shown.map((c, i) => (
          <li
            key={c.id}
            role="option"
            aria-selected={i === Math.min(selected, shown.length - 1)}
            data-mention-choice={c.name}
            className={`flex cursor-pointer items-baseline justify-between gap-3 rounded px-2 py-1 ${i === Math.min(selected, shown.length - 1) ? 'bg-accent text-accent-ink' : 'hover:bg-surface-2'}`}
            // Keeps the cursor in the text, so choosing does not count as leaving the field.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => choose(c)}
          >
            <span className="[overflow-wrap:anywhere]">{bilingual(c.name, c.nameRu)}</span>
            <span className="text-xs opacity-70">{nounOf(c.typeKey)}</span>
          </li>
        ))}
        {!shown.length && <li className="muted px-2 py-1">{choices.isLoading ? 'Loading…' : 'No entry with this name'}</li>}
      </ul>,
      asked.host,
    );

  return { extension, list };
}

/** "Mentioned in": the entries whose texts mention this one, as far as the reader may see them. Nothing when there are none. */
export function MentionedIn({ entityId, systemId }: { entityId: string; systemId: string }) {
  const rows = trpc.mention.in.useQuery({ id: entityId });
  const bilingual = useBilingual();
  if (!rows.data?.length) return null;
  return (
    <section className="card mt-6 mb-3 p-3" data-mentioned-in>
      <h2 className="display mb-2 text-base">Mentioned in</h2>
      <ul className="grid gap-1 text-sm">
        {rows.data.map((r) => (
          <li key={r.id} data-mentioned-in-row={r.name}>
            <Link href={pageOf(systemId, r.typeKey, r.id)} className="text-accent underline">
              {bilingual(r.name, r.nameRu)}
            </Link>
            <span className="text-muted"> · {nounOf(r.typeKey)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
