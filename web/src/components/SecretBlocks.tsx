import { NodeRange } from '@tiptap/pm/model';
import { Plugin } from '@tiptap/pm/state';
import { liftTarget } from '@tiptap/pm/transform';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { Node as EditorNode, useEditorState, type Editor } from '@tiptap/react';
import { EyeOff } from 'lucide-react';
import { useMemo, useRef } from 'react';
import { useLocation } from 'wouter';
import { trpc, type Audience, type System } from '../trpc';
import { AudiencePicker } from './AudiencePicker';
import { VisChip } from './Visibility';

// Secret blocks of formatted texts (task W3, PLAN.md 3 and 11.9).
// A secret block is <div data-secret="AUDIENCE">blocks</div> at the top level of a text; AUDIENCE is
// `dm`, or `player:ID` and `party:ID` tokens separated by a space (server/src/secret-html.ts).
// The server sends a wrapper only to the DM and to whoever may edit the text and read the block. Any
// other reader of the block receives plain paragraphs, and everyone else nothing at all, so every
// wrapper that arrives here is shown in the DM-only style, with a chip that names its audience.

const DM = 'dm';
type BlockAudience = { players: string[]; parties: string[] };

function parseSecret(value: string | null): BlockAudience {
  const audience: BlockAudience = { players: [], parties: [] };
  for (const token of (value ?? '').split(' ')) {
    const m = /^(player|party):([\w-]{1,64})$/.exec(token);
    if (m) (m[1] === 'player' ? audience.players : audience.parties).push(m[2]!);
  }
  return audience;
}

const formatSecret = (a: BlockAudience) => [...a.players.map((id) => `player:${id}`), ...a.parties.map((id) => `party:${id}`)].join(' ') || DM;

/** The audience of a block in words: the parties and players it names, or "DM only". A player is not told names they do not know. */
function describeSecret(value: string | null, system: System | undefined, me: string | undefined): string {
  const a = parseSecret(value);
  const total = a.players.length + a.parties.length;
  if (!total) return 'DM only';
  const names = [
    ...(system?.parties ?? []).filter((p) => a.parties.includes(p.id)).map((p) => p.name),
    ...(system?.members ?? []).filter((m) => a.players.includes(m.userId)).map((m) => (m.userId === me ? 'you' : m.displayName)),
  ];
  const others = total - names.length;
  return [...names, ...(others ? [others === 1 ? '1 other' : `${others} others`] : [])].join(', ');
}

/** The System of the page and the reader, for the names of an audience. Every page of a System lies under /s/<systemId>/. */
function useAudienceNames() {
  const [location] = useLocation();
  const systemId = /^\/s\/([^/]+)/.exec(location)?.[1] ?? '';
  const system = trpc.system.get.useQuery({ systemId }, { enabled: !!systemId, staleTime: 10_000 }).data;
  const me = trpc.auth.status.useQuery(undefined, { staleTime: 60_000 }).data?.user?.id;
  return { system, me };
}

/** A secret block as it is read: the DM-only tint and outline, and the chip that names who can see it. */
export function SecretBlockView({ value, children }: { value: string; children: React.ReactNode }) {
  const { system, me } = useAudienceNames();
  const text = describeSecret(value, system, me);
  return (
    <div className="secret-block" data-secret-block={text}>
      <VisChip mark={{ tone: 'secret', text }} className="secret-block-chip" />
      {children}
    </div>
  );
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    secretBlock: {
      /** Makes the top-level blocks of the selection one secret block, or turns the secret block of the cursor back into ordinary text. */
      toggleSecretBlock: (audience: string) => ReturnType;
      setSecretAudience: (audience: string) => ReturnType;
    };
  }
}

const NAME = 'secretBlock';

/**
 * The document of an editor that takes secret blocks: they stand at the top level only, never inside
 * a list, a quote, a table or one another, which is the one shape the server keeps.
 */
const SecretDocument = EditorNode.create({ name: 'doc', topNode: true, content: `(block | ${NAME})+` });

type LabelRef = { current: (value: string | null) => string };

const SecretBlock = EditorNode.create<{ label: LabelRef }>({
  name: NAME,
  content: 'block+',
  defining: true,
  addOptions() {
    return { label: { current: () => '' } };
  },
  addAttributes() {
    return {
      audience: {
        default: DM,
        parseHTML: (el: HTMLElement) => el.getAttribute('data-secret') || DM,
        // Written out in the shape the server stores, so an unchanged text stays equal to itself.
        renderHTML: (attrs: { audience?: string | null }) => ({ 'data-secret': attrs.audience || DM }),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-secret]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', HTMLAttributes, 0];
  },
  addCommands() {
    return {
      toggleSecretBlock:
        (audience) =>
        ({ state, tr, dispatch }) => {
          const { $from, $to } = state.selection;
          const range = $from.blockRange($to, (node) => node.type.name === 'doc');
          if (!range) return false;
          const type = state.schema.nodes[NAME]!;
          if (range.endIndex - range.startIndex === 1 && range.parent.child(range.startIndex).type === type) {
            // The whole block of the cursor becomes ordinary text again.
            const block = range.parent.child(range.startIndex);
            const inner = new NodeRange(tr.doc.resolve(range.start + 1), tr.doc.resolve(range.start + block.nodeSize - 1), 1);
            const target = liftTarget(inner);
            if (target === null) return false;
            if (dispatch) tr.lift(inner, target).scrollIntoView();
            return true;
          }
          // A selection that already holds a secret block cannot become one: blocks do not nest.
          for (let i = range.startIndex; i < range.endIndex; i++) if (range.parent.child(i).type === type) return false;
          if (dispatch) tr.wrap(range, [{ type, attrs: { audience } }]).scrollIntoView();
          return true;
        },
      setSecretAudience:
        (audience) =>
        ({ commands }) =>
          commands.updateAttributes(NAME, { audience }),
    };
  },
  addProseMirrorPlugins() {
    const label = this.options.label;
    return [
      new Plugin({
        props: {
          // The chip of a block in the editor: a label drawn by the style sheet, not part of the text.
          decorations: (state) => {
            const marks: Decoration[] = [];
            state.doc.forEach((node, offset) => {
              if (node.type.name === NAME)
                marks.push(Decoration.node(offset, offset + node.nodeSize, { 'data-secret-label': label.current(node.attrs.audience as string) }));
            });
            return DecorationSet.create(state.doc, marks);
          },
        },
      }),
    ];
  },
});

/**
 * Secret blocks in the formatted-text editor: the extensions to give the editor, with the Document of
 * the starter kit switched off. Nothing when the text takes no secret blocks.
 */
export function useSecretBlocks(enabled: boolean) {
  const { system, me } = useAudienceNames();
  const label = useRef<(value: string | null) => string>(() => '');
  label.current = (value) => describeSecret(value, system, me);
  return useMemo(() => (enabled ? [SecretDocument, SecretBlock.configure({ label })] : []), [enabled]);
}

/**
 * What the toolbar of the editor shows for secret blocks: the button that makes the paragraphs of the
 * selection a secret block (or ordinary again), and, inside one, the choice of its audience. The DM
 * marks blocks DM-only and chooses parties and players; a player marks a block for themselves and
 * may add others, never leave.
 */
export function SecretBlockTools({ editor }: { editor: Editor }) {
  const { system, me } = useAudienceNames();
  // The toolbar follows the cursor: it is drawn again whenever the block under it changes.
  const at = useEditorState({
    editor,
    selector: ({ editor: e }) => ({ active: e.isActive(NAME), value: (e.getAttributes(NAME).audience as string | undefined) ?? DM }),
  });
  if (!system || !me) return null;
  const own = system.role !== 'dm' ? me : undefined;
  const { active, value } = at;
  const audience: Audience = { all: false, ...parseSecret(value) };
  return (
    <>
      <button
        type="button"
        title={active ? 'Make this secret block ordinary text again' : 'Make the selected paragraphs a secret block'}
        aria-pressed={active}
        data-secret-toggle
        // Keeps the cursor in the text, so pressing the button does not count as leaving the field.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => editor.chain().focus().toggleSecretBlock(own ? `player:${own}` : DM).run()}
        className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium ${active ? 'bg-accent text-accent-ink' : 'hover:bg-surface-2'}`}
      >
        <EyeOff className="size-3" strokeWidth={1.75} aria-hidden />
        Secret
      </button>
      {active && (
        <span data-secret-audience>
          <AudiencePicker
            system={system}
            value={audience}
            compact
            noAll
            own={own}
            align="left"
            mark={{ tone: 'secret', text: describeSecret(value, system, me) }}
            onChange={(next) => {
              const players = next?.players ?? [];
              const chosen = { players: own && !players.includes(own) ? [own, ...players] : players, parties: next?.parties ?? [] };
              // The cursor goes back into the text, so the change is saved when the field is left, like any other.
              editor.chain().focus().setSecretAudience(formatSecret(chosen)).run();
            }}
          />
        </span>
      )}
    </>
  );
}
