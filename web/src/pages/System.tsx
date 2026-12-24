import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { Centered } from '../App';
import { ClassImport } from '../components/Classes';
import { HandbookImport } from '../components/Handbook';
import { EntityEditor, markNew } from '../components/EntityEditor';
import { GlobalSearch } from '../components/GlobalSearch';
import { CharacterList } from '../components/CharacterList';
import { D20, EmptyState, SectionIcon } from '../components/Icons';
import { LIBRARIES } from '../components/libraries';
import { SpellListsPanel } from '../components/SpellLists';
import { LibraryBrowser, type ListRow } from '../components/Lists';
import { entityMark, VisChip } from '../components/Visibility';
import { StoryTab } from '../components/StoryTab';
import { WikiTab } from '../components/WikiTree';
import { LangProvider, useBilingual, type Lang } from '../lang';
import { ENTITY_TABS, type EntityTabDef } from '../tabs';
import { useTheme, type ThemeChoice } from '../theme';
import { trpc, type System } from '../trpc';
import { liveInterval, useLive } from '../live';
import { DataTab } from './Data';
import { PeopleTab } from './People';
import { RequestsTab } from './Requests';

type Props = { systemId: string; tab: string; entityId?: string; page?: string; user: { id: string; displayName: string; language: Lang } };

export function SystemPage({ systemId, tab, entityId, page, user }: Props) {
  const utils = trpc.useUtils();
  const [, navigate] = useLocation();
  const [theme, setTheme] = useTheme();
  // Live updates (task D1): the server tells this page what to ask for again; the queries marked
  // `liveInterval` are asked slowly besides, and every 10 seconds while the connection is down.
  useLive(systemId);
  const system = trpc.system.get.useQuery({ systemId }, { refetchInterval: liveInterval });
  const systems = trpc.system.list.useQuery();
  // Open requests whose last message is from the other side.
  const waiting = trpc.request.waiting.useQuery({ systemId }, { refetchInterval: liveInterval });
  const createSystem = trpc.system.create.useMutation({
    onSuccess: async ({ systemId: id }) => {
      await utils.system.list.invalidate();
      navigate(`/s/${id}`);
    },
  });
  const setLanguage = trpc.auth.setLanguage.useMutation({ onSuccess: () => utils.auth.status.invalidate() });
  const logout = trpc.auth.logout.useMutation({
    onSuccess: async () => {
      navigate('/');
      await utils.invalidate();
    },
  });

  if (system.error) return <Centered>This system does not exist, or you are not a member of it.</Centered>;
  if (!system.data) return <Centered>Loading…</Centered>;
  const c = system.data;
  const isDm = c.role === 'dm';
  // Inside a character sheet the site navigation gives way to one way back to the list.
  // "table" in the place of a character is the DM summary table of the list (D2), not a sheet.
  const sheetId = entityId === 'table' ? undefined : entityId;
  const focused = tab === 'characters' && !!sheetId;
  const tabs = [
    ...ENTITY_TABS.map((t) => ({ key: t.key, label: t.label })),
    { key: 'requests', label: 'Requests' },
    { key: 'people', label: 'People' },
    ...(isDm ? [{ key: 'data', label: 'Data' }] : []),
  ];

  return (
    <LangProvider lang={user.language} systemId={systemId}>
    <div className="flex min-h-dvh flex-col">
      <header className="bar border-b border-accent bg-bar text-bar-fg">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-2 px-4 pt-2.5">
        <div className="mb-2.5 flex items-center gap-2">
          <D20 className="size-5 shrink-0 text-accent" />
          {systems.data && systems.data.length > 1 ? (
            <select className="input display w-auto text-base" value={c.id} onChange={(e) => navigate(`/s/${e.target.value}`)}>
              {systems.data.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          ) : (
            <h1 className="display text-xl">{c.name}</h1>
          )}
        </div>
        {isDm && (
          <button
            className="btn mb-2.5 px-2 py-0.5 text-xs"
            title="A system is a separate rule set with its own content, for example a different game"
            onClick={() => {
              const name = prompt('Name of the new system (a separate rule set with its own content):');
              if (name?.trim()) createSystem.mutate({ name });
            }}
          >
            + System
          </button>
        )}
        <GlobalSearch system={c} />
        {focused ? (
          <nav className="flex items-center pb-2.5">
            <Link href={`/s/${c.id}/characters`} className="btn px-3 py-1 text-sm">
              ← Characters
            </Link>
          </nav>
        ) : (
        <nav className="flex max-w-full overflow-x-auto md:flex-wrap md:gap-x-1 md:overflow-visible">
          {tabs.map((t) => (
            <Link
              key={t.key}
              href={`/s/${c.id}/${t.key}`}
              aria-current={tab === t.key ? 'page' : undefined}
              title={t.label}
              className={`relative flex shrink-0 items-center gap-1.5 border-b-2 px-1 pt-1.5 pb-2.5 text-sm font-medium md:px-3 ${
                tab === t.key ? 'border-accent text-bar-fg' : 'border-transparent text-bar-fg/70 hover:text-bar-fg'
              }`}
            >
              <SectionIcon section={t.key} className="size-5 md:size-4" />
              {/* On a phone the labels drop and the icons stay; the label is still the link's name and its tooltip. */}
              <span className="sr-only md:not-sr-only">{t.label}</span>
              {t.key === 'requests' && !!waiting.data?.count && (
                // On a phone the count sits on the corner of the icon, so the icons still fit on one line.
                <span
                  data-requests-count
                  title={`${waiting.data.count} waiting for you`}
                  className="absolute top-0 right-0 rounded-full bg-accent px-1 text-[10px] leading-4 font-semibold text-accent-ink md:static md:px-1.5 md:text-xs md:leading-5"
                >
                  {waiting.data.count}
                </span>
              )}
            </Link>
          ))}
        </nav>
        )}
        <div className="mb-2.5 ml-auto flex flex-wrap items-center gap-3 text-sm">
          <span className="text-bar-fg/70">
            {user.displayName} · {isDm ? 'DM' : 'player'}
          </span>
          <select
            className="input w-auto"
            aria-label="Reading language"
            title="Reading language: Russian adds Russian names and labels and shows translated texts"
            value={user.language}
            onChange={(e) => setLanguage.mutate({ language: e.target.value as Lang })}
          >
            <option value="en">English</option>
            <option value="ru">Русский</option>
          </select>
          <select
            className="input w-auto"
            aria-label="Light or dark mode"
            title="Light or dark mode, kept on this device. System follows the device setting."
            value={theme}
            onChange={(e) => setTheme(e.target.value as ThemeChoice)}
          >
            <option value="system">System</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
          <button className="btn" onClick={() => logout.mutate()}>
            Log out
          </button>
        </div>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-7xl flex-1 flex-col">

      {tab === 'requests' ? (
        <RequestsTab system={c} requestId={entityId} />
      ) : tab === 'people' ? (
        <PeopleTab system={c} userId={user.id} />
      ) : tab === 'data' && isDm ? (
        <DataTab system={c} />
      ) : tab === 'characters' ? (
        // Characters: a page of cards; a card opens the sheet alone, with a way back to the list.
        sheetId ? (
          <main className="min-w-0">
            <EntityEditor
              key={sheetId}
              entityId={sheetId}
              system={c}
              noun="character"
              page={page}
              pageHref={(p) => `/s/${c.id}/characters/${sheetId}/${p}`}
              onClose={() => navigate(`/s/${c.id}/characters`)}
            />
          </main>
        ) : (
          <CharacterList system={c} view={entityId === 'table' ? 'table' : 'cards'} />
        )
      ) : tab === 'wiki' ? (
        <WikiTab system={c} entityId={entityId} />
      ) : tab === 'story' ? (
        <StoryTab system={c} entityId={entityId} page={page} />
      ) : (
        <EntityTab
          key={tab}
          system={c}
          entityId={entityId}
          def={ENTITY_TABS.find((t) => t.key === tab) ?? ENTITY_TABS[0]!}
        />
      )}
      </div>
    </div>
    </LangProvider>
  );
}

type EntityTabProps = { system: System; entityId?: string; def: EntityTabDef };

function EntityTab({ system, entityId, def }: EntityTabProps) {
  const { key: tab, typeKey, noun, plural } = def;
  const utils = trpc.useUtils();
  const [, navigate] = useLocation();
  const list = trpc.entity.list.useQuery({ systemId: system.id, typeKey }, { refetchInterval: liveInterval });
  const [name, setName] = useState('');
  const create = trpc.entity.create.useMutation({
    onSuccess: async ({ id }) => {
      setName('');
      markNew(id);
      await utils.entity.list.invalidate();
      navigate(`/s/${system.id}/${tab}/${id}`);
    },
  });
  const types = trpc.entity.types.useQuery({ systemId: system.id });
  const canCreate = types.data?.find((t) => t.key === typeKey)?.canCreate ?? false;
  const bilingual = useBilingual();
  const memberName = (id: string | null) => system.members.find((m) => m.userId === id)?.displayName;
  // The campaign filter only narrows the list. '' shows everything, 'none' what is outside campaigns.
  const [filter, setFilter] = useState('');
  const chosen = system.campaigns.find((c) => c.id === filter);
  const shown = list.data?.filter((e) => (filter === '' ? true : filter === 'none' ? !e.campaignIds.length : e.campaignIds.includes(filter)));
  const campaignNames = (ids: string[]) => system.campaigns.filter((c) => ids.includes(c.id)).map((c) => c.name).join(', ');

  const href = (id: string) => `/s/${system.id}/${tab}/${id}`;
  const library = LIBRARIES[typeKey];
  const row = (e: ListRow) => {
    // Only the DM receives who can see a row; an entry players cannot see is tinted, with its chip.
    const secret = entityMark(system, e);
    const facts = [
      e.isClass ? 'Class' : null,
      e.isHandbook ? 'Handbook' : null,
      secret ? null : e.ownerId ? `Owner: ${memberName(e.ownerId) ?? 'former member'}` : 'Shared',
      e.campaignIds.length > 0 ? campaignNames(e.campaignIds) : null,
    ].filter(Boolean);
    return (
      <li key={e.id} data-entity={e.name}>
        <Link
          href={href(e.id)}
          className={`block rounded-md px-3 py-2 text-sm ${secret ? 'secret-row' : ''} ${e.id === entityId ? 'bg-accent/15' : 'hover:bg-surface-2'}`}
        >
          <span className="font-medium">{bilingual(e.name, e.nameRu)}</span>
          <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted">
            {secret && <VisChip mark={secret} />}
            {facts.join(' · ')}
          </span>
        </Link>
      </li>
    );
  };

  return (
    // The library table (features, spells) needs more room than a list of names.
    // The spell table can be wide (S2): on a wide screen it takes the room, and the open spell keeps a column of reading width.
    <div
      className={`grid flex-1 ${library ? 'md:grid-cols-[22rem_1fr] lg:grid-cols-[34rem_1fr]' : 'md:grid-cols-[18rem_1fr]'} ${
        library?.views ? 'xl:grid-cols-[minmax(0,1fr)_40rem]' : ''
      }`}
    >
      {/* On a phone the list and the editor are separate screens. */}
      {/* min-w-0: a wide table scrolls inside the column instead of widening it. */}
      <aside className={`min-w-0 border-line p-4 md:border-r ${entityId ? 'hidden md:block' : ''}`}>
        {canCreate && (
          <form
            className="mb-3 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim()) create.mutate({ systemId: system.id, typeKey, name, campaignIds: chosen ? [chosen.id] : [] });
            }}
          >
            <input className="input" placeholder={`New ${noun}…`} value={name} onChange={(e) => setName(e.target.value)} />
            <button className="btn btn-primary" disabled={!name.trim() || create.isPending}>
              Add
            </button>
          </form>
        )}
        {typeKey === 'spell' && system.role === 'dm' && <SpellListsPanel system={system} />}
        {typeKey === 'rule' && system.role === 'dm' && <ClassImport systemId={system.id} onImported={(id) => navigate(href(id))} />}
        {typeKey === 'rule' && system.role === 'dm' && <HandbookImport systemId={system.id} onImported={(id) => navigate(href(id))} />}
        {system.campaigns.length > 0 && (
          <div className="mb-3">
            <select className="input" aria-label="Campaign filter" value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option value="">Everything</option>
              {system.campaigns.map((c) => (
                <option key={c.id} value={c.id}>
                  Campaign: {c.name}
                </option>
              ))}
              <option value="none">Outside campaigns</option>
            </select>
            {chosen && <p className="mt-1 text-xs text-muted">New {plural} are filed under {chosen.name}.</p>}
          </div>
        )}
        {list.data?.length === 0 && <EmptyState>No {plural} yet.</EmptyState>}
        {list.data && list.data.length > 0 && shown?.length === 0 && <EmptyState>Nothing here.</EmptyState>}
        {library ? (
          <LibraryBrowser system={system} library={library} rows={shown ?? []} selectedId={entityId} href={href} />
        ) : (
          <>
            <ul className="space-y-1">{shown?.filter((e) => !e.oneOff).map(row)}</ul>
            {/* One-off items of characters, for the people who may see them: kept out of the library list. */}
            {shown?.some((e) => e.oneOff) && (
              <div className="mt-4" data-one-off-items>
                <h3 className="mb-1 text-xs font-semibold tracking-wide text-muted uppercase">One-off items</h3>
                <ul className="space-y-1">{shown.filter((e) => e.oneOff).map(row)}</ul>
              </div>
            )}
          </>
        )}
      </aside>
      <main className={`min-w-0 ${entityId ? '' : 'hidden md:block'}`}>
        {entityId ? (
          <EntityEditor key={entityId} entityId={entityId} system={system} noun={noun} onClose={() => navigate(`/s/${system.id}/${tab}`)} />
        ) : (
          <p className="muted p-6">
            Choose a {noun}, or add one.
          </p>
        )}
      </main>
    </div>
  );
}
