import { sqliteTable, text, integer, primaryKey, index } from 'drizzle-orm/sqlite-core';
import type { SchemaGroup } from '../schemas/types';
import type { Audience } from '../visibility';

export type Role = 'dm' | 'player';
export type Language = 'en' | 'ru';

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  // Lower-cased login name.
  username: text('username').notNull().unique(),
  displayName: text('display_name').notNull(),
  passwordHash: text('password_hash').notNull(),
  language: text('language').$type<Language>().notNull().default('en'),
  createdAt: integer('created_at').notNull(),
});

export const sessions = sqliteTable('sessions', {
  // SHA-256 of the cookie token, so a leaked database does not leak live sessions.
  tokenHash: text('token_hash').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: integer('expires_at').notNull(),
});

/** Choices the DM makes once for everyone in a System. */
export type SystemSettings = {
  /** Keys of the fields shown on the cards of the character list, beyond portrait, name and allegiance. */
  cardFields?: string[];
  /** Keys of the fields another player receives of a character, beyond portrait, name and kind (schemas/preview.ts). */
  previewFields?: string[];
  /** Keys of the item fields shown as columns of the inventory table (inventory-columns.ts). */
  inventoryColumns?: string[];
  /** The spell table views the DM saved (spell-table.ts). */
  spellViews?: SpellViewSetting[];
  /** The DM summary table of the Characters page (dm-table.ts). */
  dmTable?: DmTableSetting;
  /** The views of the DM summary table the DMs saved (dm-table-views.ts). */
  dmTableViews?: DmTableViewSetting[];
  /** The conditions the DM added to the 5E list, offered on the Combat page of every character (combat.ts). */
  conditions?: string[];
};

/** The columns of the DM summary table: keys of character fields, in order. */
export type DmTableSetting = { columns: string[] };

/** A saved view of the DM summary table: the columns in order and the filters of the Characters page. */
export type DmTableViewSetting = {
  id: string;
  name: string;
  columns: string[];
  filters: { tab: 'all' | 'pc' | 'npc' | 'aux'; tags: string[]; campaign: string; noOwner: boolean };
};

/** A saved view of the spell table: the columns in order, the filters, the sort order and a grouping. */
export type SpellViewSetting = {
  id: string;
  name: string;
  columns: string[];
  filters: Record<string, string>;
  sort: { key: string; down: boolean }[];
  grouping: 'circle' | 'school' | 'list' | null;
};

export const systems = sqliteTable('systems', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  settings: text('settings', { mode: 'json' }).$type<SystemSettings>().notNull().default({}),
  // The version of the schemas its stored data fits (schemas/versions.ts). Every insert of a System
  // names it: a new System is at the current version, an imported one at the version of its file.
  // Systems from before versioning are at 0.
  schemaVersion: integer('schema_version').notNull().default(0),
  createdAt: integer('created_at').notNull(),
});

export const members = sqliteTable(
  'members',
  {
    systemId: text('system_id').notNull().references(() => systems.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').$type<Role>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.systemId, t.userId] })],
);

// A campaign is not a container. It is a tag on content inside a system, and a group of players:
// content tagged with a campaign is invisible to players outside that campaign.
export const campaigns = sqliteTable('campaigns', {
  id: text('id').primaryKey(),
  systemId: text('system_id').notNull().references(() => systems.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  createdAt: integer('created_at').notNull(),
  // The DM's overview of the campaign: cleaned formatted text, shown to the members of the campaign (task W5).
  overview: text('overview').notNull().default(''),
});

export const campaignMembers = sqliteTable(
  'campaign_members',
  {
    campaignId: text('campaign_id').notNull().references(() => campaigns.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.userId] })],
);

export const parties = sqliteTable('parties', {
  id: text('id').primaryKey(),
  systemId: text('system_id').notNull().references(() => systems.id, { onDelete: 'cascade' }),
  // Every party belongs to exactly one campaign and holds only that campaign's players.
  campaignId: text('campaign_id').notNull().references(() => campaigns.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
});

export const partyMembers = sqliteTable(
  'party_members',
  {
    partyId: text('party_id').notNull().references(() => parties.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.partyId, t.userId] })],
);

export const invites = sqliteTable('invites', {
  token: text('token').primaryKey(),
  systemId: text('system_id').notNull().references(() => systems.id, { onDelete: 'cascade' }),
  role: text('role').$type<Role>().notNull(),
  // A player invite may also add the new member to one campaign.
  campaignId: text('campaign_id').references(() => campaigns.id, { onDelete: 'cascade' }),
  // A player invite may also carry one character: whoever joins owns it, if it still has no owner (task U14).
  characterId: text('character_id'),
  createdBy: text('created_by').notNull(),
  usedBy: text('used_by'),
  createdAt: integer('created_at').notNull(),
  expiresAt: integer('expires_at').notNull(),
});

export const entities = sqliteTable(
  'entities',
  {
    id: text('id').primaryKey(),
    systemId: text('system_id').notNull().references(() => systems.id, { onDelete: 'cascade' }),
    typeKey: text('type_key').notNull(),
    name: text('name').notNull(),
    // Russian form of the name, shown after the English one to a Russian reader.
    nameRu: text('name_ru'),
    ownerId: text('owner_id'),
    // Campaigns this entity belongs to. Empty means campaign-agnostic (rules, items, spells).
    campaignIds: text('campaign_ids', { mode: 'json' }).$type<string[]>().notNull(),
    // Keys of the sheet modules attached to this entity.
    modules: text('modules', { mode: 'json' }).$type<string[]>().notNull().default([]),
    // Sections and fields added to this one entity only.
    customSchema: text('custom_schema', { mode: 'json' }).$type<SchemaGroup[]>().notNull().default([]),
    visibility: text('visibility', { mode: 'json' }).$type<Audience>().notNull(),
    // Per-entity audience overrides, keyed by group id or field id.
    fieldVisibility: text('field_visibility', { mode: 'json' }).$type<Record<string, Audience>>().notNull(),
    values: text('values', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (t) => [index('entities_system_type').on(t.systemId, t.typeKey)],
);

export const links = sqliteTable(
  'links',
  {
    id: text('id').primaryKey(),
    systemId: text('system_id').notNull().references(() => systems.id, { onDelete: 'cascade' }),
    fromId: text('from_id').notNull(),
    kind: text('kind').notNull(),
    toId: text('to_id').notNull(),
    data: text('data', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('links_from').on(t.fromId), index('links_to').on(t.toId)],
);

/**
 * The index of @mentions (task W2): which entry mentions which entry, and in which formatted-text field
 * (its English or its Russian). It is only a way to find them: who may see a row is decided when it is
 * read, from the entry and the field. Written whenever such a text is saved (server/src/mentions.ts),
 * and built again from the texts each time the database is opened.
 */
export const mentions = sqliteTable(
  'mentions',
  {
    systemId: text('system_id').notNull().references(() => systems.id, { onDelete: 'cascade' }),
    sourceId: text('source_id').notNull().references(() => entities.id, { onDelete: 'cascade' }),
    fieldId: text('field_id').notNull(),
    targetId: text('target_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.sourceId, t.fieldId, t.targetId] }), index('mentions_target').on(t.targetId)],
);

export type ChangeTarget =
  | 'create'
  | 'delete'
  | 'restore'
  | 'name'
  | 'field'
  | 'owner'
  | 'campaigns'
  | 'modules'
  | 'nameRu'
  | 'customSchema'
  | 'translation'
  | 'visibility'
  | 'fieldVisibility'
  | 'link'
  // A short or long rest (C8): the use counters it reset, as one change.
  | 'rest';

export const changes = sqliteTable(
  'changes',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    systemId: text('system_id').notNull().references(() => systems.id, { onDelete: 'cascade' }),
    entityId: text('entity_id').notNull(),
    target: text('target').$type<ChangeTarget>().notNull(),
    // Field id, group id or link id, depending on the target.
    key: text('key'),
    oldValue: text('old_value', { mode: 'json' }).$type<unknown>(),
    newValue: text('new_value', { mode: 'json' }).$type<unknown>(),
    userId: text('user_id').notNull(),
    at: integer('at').notNull(),
  },
  (t) => [index('changes_entity').on(t.entityId, t.id)],
);

export type ProgressionKind =
  // Since when the progression of a character that existed before is recorded. Not an entry of the page.
  | 'start'
  | 'class_taken'
  | 'class_dropped'
  | 'level_up'
  | 'level_down'
  | 'feature_added'
  | 'feature_removed'
  | 'spell_added'
  | 'spell_removed'
  | 'talent_taken'
  | 'talent_returned';

/**
 * The Progression History of a character, recorded by the app (task U8, server/src/progression.ts).
 * Rows of their own and not a reading of `changes`: the change log is the DM's and holds ids, while an
 * entry is read by the owner and keeps the name as it was, a session number, a note and a hidden mark.
 */
export const progression = sqliteTable(
  'progression',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    systemId: text('system_id').notNull().references(() => systems.id, { onDelete: 'cascade' }),
    entityId: text('entity_id').notNull().references(() => entities.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<ProgressionKind>().notNull(),
    // The total level of the character at that moment; 0 when it had none.
    level: integer('level').notNull(),
    // The class, feature or spell (an entity id), or the id of the talent. Who may read it is decided when it is read.
    subjectId: text('subject_id'),
    // Its name as it was, so the entry reads the same after a rename or a delete.
    subjectName: text('subject_name').notNull().default(''),
    // For a class: the level in that class after the change, and the one before it.
    // For a feature taken from a class (C6): that class, its name as it was, and the level gained.
    // For an option, feat or spell chosen inside an ability (C7): the mark, that ability and its name as it was.
    detail: text('detail', { mode: 'json' })
      .$type<{ classLevel?: number; from?: number; classId?: string; className?: string; gained?: number; choice?: boolean; ofId?: string; ofName?: string }>()
      .notNull()
      .default({}),
    // The row of `changes` that caused it: entries of one change sit together, and its undo marks them.
    changeId: integer('change_id'),
    // The session number set by hand by the owner or the DM. Null: worked out from the dates of the session logs (U13).
    session: integer('session'),
    note: text('note'),
    hiddenAt: integer('hidden_at'),
    // Set when the change was undone in History.
    undoneAt: integer('undone_at'),
    userId: text('user_id').notNull(),
    at: integer('at').notNull(),
  },
  (t) => [index('progression_entity').on(t.entityId, t.id)],
);

/** Russian text of one long-text field. English is always the source. */
export const translations = sqliteTable(
  'translations',
  {
    entityId: text('entity_id').notNull().references(() => entities.id, { onDelete: 'cascade' }),
    fieldId: text('field_id').notNull(),
    lang: text('lang').$type<Language>().notNull(),
    text: text('text').notNull(),
    // The English text this was translated from. When the English no longer equals it, the translation is outdated.
    sourceSnapshot: text('source_snapshot').notNull(),
    updatedBy: text('updated_by').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.entityId, t.fieldId, t.lang] })],
);

/** Uploaded images. The bytes live in the uploads folder next to the database. */
export const files = sqliteTable(
  'files',
  {
    id: text('id').primaryKey(),
    systemId: text('system_id').notNull().references(() => systems.id, { onDelete: 'cascade' }),
    entityId: text('entity_id').notNull(),
    fieldId: text('field_id').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('files_entity').on(t.entityId)],
);

/**
 * Pictures of the login page (PLAN.md 11.5). They are public: anyone with the address of the site
 * can load them. So they are their own table and their own folder (`login-pictures` next to
 * `uploads`), never a row of `files` or `request_files`.
 */
export const loginPictures = sqliteTable(
  'login_pictures',
  {
    id: text('id').primaryKey(),
    systemId: text('system_id').notNull().references(() => systems.id, { onDelete: 'cascade' }),
    title: text('title').notNull().default(''),
    position: integer('position').notNull().default(0),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('login_pictures_system').on(t.systemId, t.position)],
);

export type RequestStatus = 'open' | 'resolved';

/**
 * A thread between one player and the DMs of a System (PLAN.md 10.4).
 * Not an entity: no schema, no audience. Its player and the DMs see it, nobody else.
 */
export const requests = sqliteTable(
  'requests',
  {
    id: text('id').primaryKey(),
    systemId: text('system_id').notNull().references(() => systems.id, { onDelete: 'cascade' }),
    // The player the thread belongs to. It stays when the player leaves the System, so the DM keeps the thread.
    playerId: text('player_id').notNull(),
    subject: text('subject').notNull(),
    status: text('status').$type<RequestStatus>().notNull().default('open'),
    // Who started it: the player, or a DM writing to the player.
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
    // Time of the last message, or of the last resolve or reopen.
    updatedAt: integer('updated_at').notNull(),
    resolvedAt: integer('resolved_at'),
  },
  (t) => [index('requests_system').on(t.systemId, t.playerId)],
);

/** One message of a request: rich text, cleaned on the server. Never changed after it is sent. */
export const requestMessages = sqliteTable(
  'request_messages',
  {
    id: text('id').primaryKey(),
    requestId: text('request_id').notNull().references(() => requests.id, { onDelete: 'cascade' }),
    authorId: text('author_id').notNull(),
    body: text('body').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('request_messages_request').on(t.requestId, t.createdAt)],
);

/**
 * A picture attached to a message of a request. Kept apart from `files` because the rule for who may
 * see it is another one: the request's player and the DMs, nobody else. The bytes lie in the same
 * uploads folder. A picture is uploaded first and attached when its message is sent; while `messageId`
 * is empty it belongs to no message and is served to nobody.
 */
export const requestFiles = sqliteTable(
  'request_files',
  {
    id: text('id').primaryKey(),
    systemId: text('system_id').notNull().references(() => systems.id, { onDelete: 'cascade' }),
    messageId: text('message_id').references(() => requestMessages.id, { onDelete: 'cascade' }),
    // Order of the pictures under their message.
    position: integer('position').notNull().default(0),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('request_files_message').on(t.messageId), index('request_files_waiting').on(t.createdBy, t.messageId)],
);
