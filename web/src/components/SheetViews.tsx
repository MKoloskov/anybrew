import type { Entity } from '../trpc';
import { D20 } from './Icons';

/** The main portrait in its engraved brass frame, or the first letter of the name in the same frame. */
export function FramedPortrait({ fileId, name, className }: { fileId: unknown; name: string; className: string }) {
  return (
    <div className={`portrait-frame shrink-0 overflow-hidden rounded-sm bg-surface-2 ${className}`} data-portrait>
      {typeof fileId === 'string' && fileId ? (
        <img src={`/api/file/${fileId}`} alt={`Portrait of ${name}`} className="h-full w-full object-cover object-top" />
      ) : (
        <span className="display flex h-full w-full items-center justify-center text-muted" style={{ fontSize: '2.5em' }} aria-hidden>
          {name.trim().charAt(0).toUpperCase()}
        </span>
      )}
    </div>
  );
}

/** A thin rule with a small d20 in its middle, between the main parts of a sheet. */
export function D20Divider() {
  return (
    <div className="my-4 flex items-center gap-3 text-accent" role="separator" data-d20-divider>
      <span className="h-px flex-1 bg-line" />
      <D20 className="size-4 opacity-80" />
      <span className="h-px flex-1 bg-line" />
    </div>
  );
}

/** True when the viewer received this field in the sheet, even if it holds nothing yet. */
export function hasField(e: Entity, id: string): boolean {
  type N = { kind: string; id: string; children?: N[] };
  const walk = (nodes: N[]): boolean => nodes.some((n) => (n.kind === 'field' ? n.id === id : walk(n.children ?? [])));
  return walk(e.schema.groups as N[]);
}
