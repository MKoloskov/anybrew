import { useEffect, useRef } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import { tabOfType } from '../tabs';
import { trpc, type System } from '../trpc';
import { EntityEditor } from './EntityEditor';

/**
 * The side panel (PLAN 4.2, 4.3): one entity in Read mode beside the page that opened it. The open
 * entity is part of the address (`?open=<id>`), so Back closes the panel and a reload keeps it.
 * It is not tied to a type: items open in it from the inventory, spells will next.
 */

const PARAM = 'open';
/** Marks the history entry that opening the panel added, so closing it can step back over it. */
type PanelState = { sidePanel?: true } | null;

/** The id open in the panel, and how to open and close it. */
export function useSidePanel() {
  const [path, navigate] = useLocation();
  const search = useSearch();
  const params = new URLSearchParams(search);
  const openId = params.get(PARAM);
  const address = (id: string | null) => {
    const next = new URLSearchParams(search);
    if (id) next.set(PARAM, id);
    else next.delete(PARAM);
    const q = next.toString();
    return q ? `${path}?${q}` : path;
  };
  return {
    openId,
    // Another entity opened while the panel is open takes the same history entry, so Back still closes it.
    open: (id: string) =>
      navigate(address(id), openId ? { replace: true, state: history.state as PanelState } : { state: { sidePanel: true } satisfies PanelState }),
    close: () => {
      if ((history.state as PanelState)?.sidePanel) history.back();
      else navigate(address(null), { replace: true });
    },
  };
}

/**
 * A link that opens an entity in the side panel. It keeps the real address of the entity's page,
 * so a click with Ctrl, Shift or the middle button still opens the full page in a new tab.
 */
export function PanelLink({ id, href, className, children }: { id: string; href: string; className?: string; children: React.ReactNode }) {
  const panel = useSidePanel();
  return (
    <a
      href={href}
      className={className}
      data-panel-link={id}
      onClick={(ev) => {
        if (ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
        ev.preventDefault();
        panel.open(id);
      }}
    >
      {children}
    </a>
  );
}

type Props = {
  system: System;
  /** What the opening page adds above the entity, such as a copy's own name and values. */
  top?: (id: string) => React.ReactNode;
};

/**
 * The panel itself, shown while the address has `?open=`. On a wide screen it stands on the right
 * and the page beside it moves over, so nothing of the page is covered; on a phone it covers the screen.
 */
export function SidePanel({ system, top }: Props) {
  const { openId, close } = useSidePanel();
  if (!openId) return null;
  return <Panel key={openId} id={openId} system={system} top={top} close={close} />;
}

function Panel({ id, system, top, close }: Props & { id: string; close: () => void }) {
  // The same query as the editor inside, so it costs no second request. Hidden from the viewer: an error.
  const entity = trpc.entity.get.useQuery({ id });
  const tab = entity.data ? tabOfType(entity.data.typeKey) : undefined;
  const closeButton = useRef<HTMLButtonElement>(null);
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    closeButton.current?.focus({ preventScroll: true });
    const onKey = (ev: KeyboardEvent) => ev.key === 'Escape' && closeRef.current();
    window.addEventListener('keydown', onKey);
    // The page beside the panel gives up the panel's width on a wide screen.
    document.body.classList.add('lg:pr-[30rem]');
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.classList.remove('lg:pr-[30rem]');
    };
  }, []);

  return (
    <aside
      className="fixed inset-0 z-40 flex flex-col bg-bg text-base lg:left-auto lg:w-[30rem] lg:border-l lg:border-line lg:shadow-xl"
      aria-label="Side panel"
      data-side-panel={id}
    >
      <div className="flex items-center gap-2 border-b border-line bg-surface px-4 py-2 text-sm">
        {entity.data && tab && (
          <Link href={`/s/${system.id}/${tab.key}/${id}`} className="text-accent underline" data-panel-full>
            Open the full page
          </Link>
        )}
        <button ref={closeButton} type="button" className="btn ml-auto" aria-label="Close the side panel" title="Close (Escape)" onClick={close}>
          ✕ Close
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {entity.data && top?.(id)}
        <EntityEditor key={id} entityId={id} system={system} noun={tab?.noun ?? 'page'} onClose={close} />
      </div>
    </aside>
  );
}
