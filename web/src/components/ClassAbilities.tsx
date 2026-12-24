import { useBilingual } from '../lang';
import { trpc } from '../trpc';

type Props = {
  entityId: string;
  /** Class Abilities lists the classes of the character, Subclass Abilities its chosen subclasses. */
  part: 'class' | 'subclass';
  /** `ask`: the links of the added abilities that hold a choice (C7). */
  onAdded: (ask: string[]) => void;
};

/**
 * The Add panel of Class Abilities and Subclass Abilities (task C6), for the DM in Edit: one block per
 * class of the character with the abilities that class gives up to the character's level and that it
 * does not have yet. An ability given at several levels has one line per level. The list is worked
 * out on the server, which sends it to the DM only.
 */
export function ClassAbilityAdd({ entityId, part, onAdded }: Props) {
  const utils = trpc.useUtils();
  const offered = trpc.classAbility.offered.useQuery({ id: entityId });
  const bilingual = useBilingual();
  const add = trpc.classAbility.add.useMutation({
    onSuccess: ({ ask }) => {
      void utils.classAbility.offered.invalidate({ id: entityId });
      void utils.progression.list.invalidate({ id: entityId });
      onAdded(ask);
    },
  });
  const blocks = offered.data?.[part] ?? [];
  if (!blocks.length) return null;
  return (
    <div className="mt-3" data-ability-add={part}>
      {blocks.map((b) => (
        <div key={b.classId} className="mb-2 rounded-md border border-line p-2" data-ability-block={b.name} data-ability-count={b.abilities.length}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              <span className="font-medium">{bilingual(b.name, b.nameRu)}</span>
              {b.subclass && <span> · {b.subclass}</span>}
              <span className="text-muted"> · level {b.level}</span>
            </span>
            {b.abilities.length > 0 && (
              <button
                type="button"
                className="btn btn-primary px-2 py-0.5 text-xs"
                disabled={add.isPending}
                onClick={() => add.mutate({ id: entityId, classId: b.classId, part })}
              >
                Add all up to level {b.level}
              </button>
            )}
          </div>
          {b.abilities.length === 0 ? (
            <p className="muted mt-1 text-xs">Nothing left to add up to level {b.level}.</p>
          ) : (
            <ul className="mt-1 space-y-1">
              {b.abilities.map((a) => (
                <li key={`${a.featureId}:${a.level}`} className="flex items-baseline justify-between gap-2" data-ability={a.name} data-ability-level={a.level}>
                  <span>
                    {bilingual(a.name, a.nameRu)} <span className="text-muted">· level {a.level}</span>
                  </span>
                  <button
                    type="button"
                    className="btn px-2 py-0.5 text-xs"
                    aria-label={`Add ${a.name}, level ${a.level}`}
                    disabled={add.isPending}
                    onClick={() => add.mutate({ id: entityId, classId: b.classId, part, only: { featureId: a.featureId, level: a.level } })}
                  >
                    + Add
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
      {add.error && <p className="text-xs text-red-600 dark:text-red-400">Not added: {add.error.message}</p>}
    </div>
  );
}
