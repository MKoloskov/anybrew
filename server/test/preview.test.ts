import cookie from '@fastify/cookie';
import Fastify from 'fastify';
import fs from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { CLASS_MODULE } from '../src/classes';
import { classAndLevel } from '../src/preview';
import { registerFileRoutes } from '../src/files';
import { PREVIEW_FIELDS, previewOutside } from '../src/schemas/preview';
import { allFields } from '../src/schemas/types';
import { code, world, type Client } from './helpers';
import { testDir } from './tmp';

// The Preview by the owner's design (task U5, PLAN.md 15.2): what another player of the campaign
// receives of a character is the DM's choice for the System, and nothing else reaches them.

const ALL = { all: true, players: [], parties: [] };
const NOBODY = { all: false, players: [], parties: [] };
const SECRET = 'SECRET-';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const KEYS = PREVIEW_FIELDS.map((f) => f.key);

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

/**
 * Alice's character Calissa in a campaign with Bob, open to all its players, with every Preview
 * field filled and four pictures: the main one, two marked "Show on Preview" and one not marked.
 * Carol is a player of the System outside the campaign. The class Wizard is open to players.
 */
async function calissa() {
  const w = await world(['alice', 'bob', 'carol']);
  const { dm, systemId } = w;
  const alice = w.players.alice!;
  const bob = w.players.bob!;
  const carol = w.players.carol!;
  const dir = testDir('preview-');
  dirs.push(dir);
  const app = Fastify();
  await app.register(cookie);
  registerFileRoutes(app, w.db, 'sid', dir);

  const { id: campaignId } = await dm.system.createCampaign({ systemId, name: 'Campaign A' });
  await dm.system.updateCampaign({ systemId, campaignId, memberIds: [alice.userId(), bob.userId()] });
  const { id } = await alice.entity.create({ systemId, typeKey: 'character', name: 'Calissa' });
  await dm.entity.setCampaigns({ id, campaignIds: [campaignId] });
  await dm.entity.setVisibility({ id, audience: ALL });
  await dm.entity.setField({ id, fieldId: 'kind', value: 'pc' });

  const wizard = await dm.entity.create({ systemId, typeKey: 'rule', name: 'Wizard' });
  await dm.entity.setModules({ id: wizard.id, modules: [CLASS_MODULE] });
  await dm.entity.setField({ id: wizard.id, fieldId: 'subclasses', value: ['Evoker'] });
  await dm.entity.setVisibility({ id: wizard.id, audience: ALL });

  const filled = {
    faction: 'Cormyr',
    race: 'Human',
    description: '<p>A court wizard.</p>',
    public_title: 'Court wizard of Suzail',
    gender: 'Female',
    status: 'alive',
    classes: [{ classId: wizard.id, subclass: 'Evoker', level: 5 }],
  };
  const closed = { background: `${SECRET}background`, disposition: `${SECRET}disposition`, notes: `<p>${SECRET}notes</p>`, hp: 41 };
  for (const [fieldId, value] of Object.entries({ ...filled, ...closed })) await alice.entity.setField({ id, fieldId, value });

  const upload = async (c: Client, fieldId: string) => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/upload?entityId=${id}&fieldId=${fieldId}`,
      headers: { 'content-type': 'image/png' },
      cookies: { sid: c.token() },
      payload: PNG,
    });
    return res.statusCode === 200 ? (res.json().id as string) : res.statusCode;
  };
  const load = async (c: Client, fileId: string) => (await app.inject({ method: 'GET', url: `/api/file/${fileId}`, cookies: { sid: c.token() } })).statusCode;
  const main = (await upload(alice, 'gallery')) as string;
  const shownA = (await upload(alice, 'gallery')) as string;
  const shownB = (await upload(alice, 'gallery')) as string;
  const unmarked = (await upload(alice, 'gallery')) as string;
  const mark = (c: Client, fileId: string, on = true) => c.entity.markPicture({ id, fieldId: 'preview_pictures', fileId, on });
  await mark(alice, shownA);
  await mark(alice, shownB);
  const tick = (fields: string[]) => dm.system.setPreviewFields({ systemId, fields: fields as never });
  return { ...w, alice, bob, carol, id, wizard, main, shownA, shownB, unmarked, upload, load, mark, tick };
}

describe('the list of Preview fields', () => {
  it('starts as the Preview of before, with the extra pictures; names every field once', () => {
    expect(KEYS).toEqual(['allegiance', 'race', 'history', 'title', 'gender', 'status', 'player', 'pictures', 'class']);
    expect(PREVIEW_FIELDS.filter((f) => f.start).map((f) => f.key)).toEqual(['allegiance', 'race', 'history', 'pictures']);
    expect(previewOutside(undefined).sort()).toEqual(['description', 'faction', 'kind', 'portrait', 'preview_pictures', 'race']);
    expect(previewOutside([])).toEqual(['portrait', 'kind']);
    expect(previewOutside(['gender', 'no-such-key'])).toEqual(['portrait', 'kind', 'gender']);
  });
});

describe('what another player of the campaign receives', () => {
  it('each field arrives only while it is ticked, and alone when it is ticked alone', async () => {
    const { bob, id, main, shownA, shownB, tick } = await calissa();
    const expected: Record<string, Record<string, unknown>> = {
      allegiance: { faction: 'Cormyr' },
      race: { race: 'Human' },
      history: { description: '<p>A court wizard.</p>' },
      title: { public_title: 'Court wizard of Suzail' },
      gender: { gender: 'Female' },
      status: { status: 'alive' },
      player: {},
      pictures: { preview_pictures: [shownA, shownB] },
      class: {},
    };
    for (const key of KEYS) {
      await tick([key]);
      const sheet = await bob.entity.get({ id });
      // Portrait and kind always; then the one ticked field and nothing else, neither as a value nor in the sheet.
      expect(sheet.values, key).toEqual({ portrait: main, kind: 'pc', ...expected[key] });
      expect(allFields(sheet.schema).map((f) => f.id).sort(), key).toEqual(['kind', 'portrait', ...Object.keys(expected[key]!)].sort());
      expect(sheet.schema.outside!.sort(), key).toEqual(['kind', 'portrait', ...Object.keys(expected[key]!)].sort());
      expect(sheet.preview, key).toEqual({
        fields: [key],
        ...(key === 'player' ? { playerName: 'alice' } : {}),
        ...(key === 'class' ? { classLevel: 'Wizard 5' } : {}),
      });
      expect(sheet).toMatchObject({ name: 'Calissa', canEdit: false, editableFields: [], modules: [], access: null });
    }
    // Nothing ticked: the main portrait, the name and the kind.
    await tick([]);
    const bare = await bob.entity.get({ id });
    expect(bare.values).toEqual({ portrait: main, kind: 'pc' });
    expect(bare.preview).toEqual({ fields: [] });
    // Everything ticked.
    await tick(KEYS);
    const full = await bob.entity.get({ id });
    expect(Object.keys(full.values).sort()).toEqual(['description', 'faction', 'gender', 'kind', 'portrait', 'preview_pictures', 'public_title', 'race', 'status']);
    expect(full.preview).toEqual({ fields: KEYS, playerName: 'alice', classLevel: 'Wizard 5' });
    expect(JSON.stringify([full, await bob.entity.links({ id }), await bob.entity.classInfo({ id })])).not.toContain(SECRET);
  });

  it('an unticked field is not found by the search either, and the card does not show it', async () => {
    const { bob, dm, id, systemId, tick } = await calissa();
    const hits = async (c: Client, query: string) => JSON.stringify(await c.search.system({ systemId, query }));
    await tick(['title', 'allegiance']);
    expect(await hits(bob, 'Suzail')).toContain(id);
    expect(await hits(bob, 'Cormyr')).toContain(id);
    await tick([]);
    expect(await hits(bob, 'Suzail')).not.toContain(id);
    expect(await hits(bob, 'Cormyr')).not.toContain(id);
    expect(await hits(dm, 'Suzail')).toContain(id);
    const card = (await bob.entity.list({ systemId, typeKey: 'character' })).find((c) => c.id === id)!.card!;
    expect(card.allegiance).toBeNull();
  });

  it('a marked picture is served only while "extra pictures" is ticked, and an unmarked one never', async () => {
    const { alice, bob, dm, id, main, shownA, shownB, unmarked, load, mark, tick } = await calissa();
    // Ticked at the start.
    expect(await load(bob, main)).toBe(200);
    expect(await load(bob, shownA)).toBe(200);
    expect(await load(bob, shownB)).toBe(200);
    expect(await load(bob, unmarked)).toBe(404);
    expect((await bob.entity.get({ id })).values.gallery).toBeUndefined();

    await tick(['allegiance']);
    expect(await load(bob, main)).toBe(200);
    expect(await load(bob, shownA)).toBe(404);
    expect(await load(bob, shownB)).toBe(404);
    expect((await bob.entity.get({ id })).values.preview_pictures).toBeUndefined();
    // The owner and the DM keep every picture.
    for (const c of [alice, dm]) for (const p of [main, shownA, shownB, unmarked]) expect(await load(c, p)).toBe(200);

    await tick(['pictures']);
    expect(await load(bob, shownA)).toBe(200);
    expect(await load(bob, unmarked)).toBe(404);
    // A mark that is taken away closes the picture; a removed picture loses its mark.
    await mark(alice, shownA, false);
    expect(await load(bob, shownA)).toBe(404);
    await alice.entity.removePicture({ id, fieldId: 'gallery', fileId: shownB });
    expect(await load(bob, shownB)).toBe(404);
    expect((await alice.entity.get({ id })).values.preview_pictures).toBeUndefined();
    expect((await bob.entity.get({ id })).values.preview_pictures).toBeUndefined();
  });

  it('"Class and level" is the text only: no class list, class details, links or level-ups', async () => {
    const { alice, bob, dm, id, wizard, systemId, tick } = await calissa();
    const feature = await dm.entity.create({ systemId, typeKey: 'feature', name: 'Arcane Recovery' });
    await dm.entity.setVisibility({ id: feature.id, audience: ALL });
    await dm.entity.link({ fromId: id, kind: 'has', toId: feature.id });
    await tick(['class']);
    const sheet = await bob.entity.get({ id });
    expect(sheet.preview).toEqual({ fields: ['class'], classLevel: 'Wizard 5' });
    expect(sheet.values).not.toHaveProperty('classes');
    expect(sheet.values).not.toHaveProperty('class');
    expect(sheet.values).not.toHaveProperty('level');
    const all = JSON.stringify([sheet, await bob.entity.links({ id }), await bob.entity.classInfo({ id })]);
    // The level-ups stay closed: the Progression History of the character does not exist for him.
    expect(await code(bob.progression.list({ id }))).toBe('NOT_FOUND');
    expect(all).not.toContain(wizard.id);
    expect(all).not.toContain('Evoker');
    expect(all).not.toContain(feature.id);
    expect(await bob.entity.links({ id })).toEqual([]);
    expect(await bob.entity.classInfo({ id })).toEqual([]);
    // The owner still has the class itself.
    expect(await alice.entity.classInfo({ id })).toHaveLength(1);

    // A class the other player may not see is not named: the level alone is told.
    await dm.entity.setVisibility({ id: wizard.id, audience: NOBODY });
    const hidden = await bob.entity.get({ id });
    expect(hidden.preview).toEqual({ fields: ['class'], classLevel: 'Level 5' });
    expect(JSON.stringify(hidden)).not.toContain('Wizard');
  });

  it('writes "Class and level" from the class list, else from the typed class', () => {
    const name = (id: string) => ({ w: 'Wizard', r: 'Rogue' })[id] ?? null;
    const picks = [
      { classId: 'w', subclass: 'Evoker', level: 5 },
      { classId: 'r', subclass: null, level: 2 },
    ];
    expect(classAndLevel({ classes: picks, class: 'ignored', level: 7 }, name)).toBe('Wizard 5 / Rogue 2');
    expect(classAndLevel({ classes: picks }, () => null)).toBe('Level 7');
    expect(classAndLevel({ class: ' Bard ', level: 3 }, name)).toBe('Bard 3');
    expect(classAndLevel({ class: 'Bard 3 / Monk 1', level: 4 }, name)).toBe('Bard 3 / Monk 1');
    expect(classAndLevel({ class: 'Bard' }, name)).toBe('Bard');
    expect(classAndLevel({ class: 'B4rd', level: 3 }, name)).toBe('B4rd 3');
    expect(classAndLevel({ level: 2 }, name)).toBe('Level 2');
    expect(classAndLevel({}, name)).toBeNull();
  });

  it('"Player name" brings the display name of the owner only', async () => {
    const { bob, dm, id, alice, tick } = await calissa();
    await tick(['player']);
    const sheet = await bob.entity.get({ id });
    expect(sheet.preview).toEqual({ fields: ['player'], playerName: 'alice' });
    // Nothing else of the account: no login name, no password. (Here the login name equals the display name, so the keys are looked at.)
    expect(Object.keys(sheet.preview!).sort()).toEqual(['fields', 'playerName']);
    expect(JSON.stringify(sheet)).not.toContain('alice-password');
    // A character without an owner has no player name.
    await dm.entity.setOwner({ id, ownerId: null });
    expect((await bob.entity.get({ id })).preview).toEqual({ fields: ['player'], playerName: null });
    expect((await alice.entity.get({ id })).preview).toEqual({ fields: ['player'], playerName: null });
  });

  it('the owner and the DM receive everything as before, with the choice to show what others see', async () => {
    const { alice, dm, id, main, shownA, shownB, unmarked, tick } = await calissa();
    await tick([]);
    for (const c of [alice, dm]) {
      const sheet = await c.entity.get({ id });
      expect(sheet.values).toMatchObject({
        faction: 'Cormyr',
        race: 'Human',
        public_title: 'Court wizard of Suzail',
        gender: 'Female',
        status: 'alive',
        hp: 41,
        background: `${SECRET}background`,
        gallery: [main, shownA, shownB, unmarked],
        preview_pictures: [shownA, shownB],
      });
      expect(sheet.preview).toEqual({ fields: [] });
      expect(sheet.canEdit).toBe(true);
    }
    await tick(['player', 'class', 'gender']);
    expect((await alice.entity.get({ id })).preview).toEqual({ fields: ['gender', 'player', 'class'], playerName: 'alice', classLevel: 'Wizard 5' });
    // The owner writes the Public title; the marks are set by marking only.
    expect((await alice.entity.get({ id })).editableFields).toContain('public_title');
    expect((await alice.entity.get({ id })).editableFields).not.toContain('preview_pictures');
    expect(await code(alice.entity.setField({ id, fieldId: 'preview_pictures', value: [unmarked] }))).toBe('FORBIDDEN');
    expect(await code(dm.entity.setField({ id, fieldId: 'preview_pictures', value: [unmarked] }))).toBe('FORBIDDEN');
  });

  it('the DM still opens a single field or section on one character, whatever is ticked', async () => {
    const { bob, dm, id, tick } = await calissa();
    await tick([]);
    await dm.entity.setFieldVisibility({ id, nodeId: 'gender', audience: ALL });
    await dm.entity.setFieldVisibility({ id, nodeId: 'secondary', audience: { all: false, players: [bob.userId()], parties: [] } });
    const sheet = await bob.entity.get({ id });
    expect(sheet.values).toMatchObject({ gender: 'Female', hp: 41 });
    expect(sheet.values).not.toHaveProperty('race');
    // And closes a ticked field on one character.
    await tick(['race', 'allegiance']);
    await dm.entity.setFieldVisibility({ id, nodeId: 'race', audience: NOBODY });
    const narrowed = await bob.entity.get({ id });
    expect(narrowed.values).toMatchObject({ faction: 'Cormyr', gender: 'Female' });
    expect(narrowed.values).not.toHaveProperty('race');
  });

  it('a player outside the campaign still gets nothing', async () => {
    const { carol, id, systemId, main, shownA, load, tick } = await calissa();
    await tick(KEYS);
    expect(await code(carol.entity.get({ id }))).toBe('NOT_FOUND');
    expect(await code(carol.entity.links({ id }))).toBe('NOT_FOUND');
    expect((await carol.entity.list({ systemId, typeKey: 'character' })).map((c) => c.id)).not.toContain(id);
    expect(await load(carol, main)).toBe(404);
    expect(await load(carol, shownA)).toBe(404);
    expect(JSON.stringify(await carol.search.system({ systemId, query: 'Calissa' }))).not.toContain(id);
    // Nor someone who is not logged in.
    expect(await load({ token: () => 'no-such-session' } as Client, main)).toBe(404);
  });
});

describe('"Show on Preview" marks', () => {
  it('a fourth mark is refused; a mark is set by the owner or the DM only, on a picture of the gallery', async () => {
    const { alice, bob, dm, id, main, shownA, shownB, unmarked, upload, mark } = await calissa();
    await mark(dm, unmarked);
    expect((await alice.entity.get({ id })).values.preview_pictures).toEqual([shownA, shownB, unmarked]);
    // Marking a marked picture again changes nothing and is no fourth mark.
    expect(await code(mark(alice, shownA))).toBe('OK');
    expect(await code(mark(alice, main))).toBe('BAD_REQUEST');
    expect(await code(mark(dm, main))).toBe('BAD_REQUEST');
    expect((await alice.entity.get({ id })).values.preview_pictures).toEqual([shownA, shownB, unmarked]);
    // After a mark is taken away there is room again.
    await mark(alice, shownA, false);
    expect(await code(mark(alice, main))).toBe('OK');
    expect((await dm.entity.get({ id })).values.preview_pictures).toEqual([shownB, unmarked, main]);

    expect(await code(mark(bob, shownA))).toBe('FORBIDDEN');
    expect(await code(mark(bob, shownB, false))).toBe('FORBIDDEN');
    expect(await code(mark(alice, 'not-in-the-gallery'))).toBe('NOT_FOUND');
    expect(await code(alice.entity.markPicture({ id, fieldId: 'gallery', fileId: shownA, on: true }))).toBe('FORBIDDEN');
    expect(await code(alice.entity.markPicture({ id, fieldId: 'race', fileId: shownA, on: true }))).toBe('FORBIDDEN');
    // Nothing is uploaded into the marks, and they are not a gallery to remove from or to choose a main picture in.
    expect(await upload(alice, 'preview_pictures')).toBe(404);
    expect(await upload(dm, 'preview_pictures')).toBe(404);
    expect(await code(alice.entity.removePicture({ id, fieldId: 'preview_pictures', fileId: shownB }))).toBe('FORBIDDEN');
    expect(await code(alice.entity.setMainPicture({ id, fieldId: 'preview_pictures', fileId: shownB }))).toBe('FORBIDDEN');
    expect((await dm.entity.get({ id })).values.preview_pictures).toEqual([shownB, unmarked, main]);
  });
});

describe('the choice of the DM', () => {
  it('is set by the DM only, kept in the order of the list, and told to every member', async () => {
    const { alice, bob, dm, systemId } = await calissa();
    const system = await dm.system.get({ systemId });
    expect(system.previewFields).toEqual(['allegiance', 'race', 'history', 'pictures']);
    expect(system.previewFieldOptions.map((o) => o.key)).toEqual(KEYS);

    expect(await code(alice.system.setPreviewFields({ systemId, fields: ['gender'] }))).toBe('FORBIDDEN');
    expect(await code(bob.system.setPreviewFields({ systemId, fields: [] }))).toBe('FORBIDDEN');
    expect(await code(dm.system.setPreviewFields({ systemId, fields: ['hp'] as never }))).toBe('BAD_REQUEST');
    expect((await dm.system.get({ systemId })).previewFields).toEqual(['allegiance', 'race', 'history', 'pictures']);

    await dm.system.setPreviewFields({ systemId, fields: ['class', 'gender', 'gender', 'race'] });
    expect((await dm.system.get({ systemId })).previewFields).toEqual(['race', 'gender', 'class']);
    expect((await alice.system.get({ systemId })).previewFields).toEqual(['race', 'gender', 'class']);
    // The card fields are another choice and stay as they were.
    expect((await dm.system.get({ systemId })).cardFields).toEqual([]);
  });

  it('is of one System only', async () => {
    const { dm, bob, id, systemId, tick } = await calissa();
    const second = await dm.system.create({ name: 'Second' });
    await dm.system.setPreviewFields({ systemId: second.systemId, fields: KEYS });
    expect((await dm.system.get({ systemId })).previewFields).toEqual(['allegiance', 'race', 'history', 'pictures']);
    await tick(['race']);
    expect((await dm.system.get({ systemId: second.systemId })).previewFields).toEqual(KEYS);
    expect((await bob.entity.get({ id })).values).not.toHaveProperty('faction');
  });

  it('survives the export and the import, as a copy and as a restore', async () => {
    const { dm, systemId, tick } = await calissa();
    await tick(['title', 'player']);
    const exported = JSON.parse(JSON.stringify(await dm.system.export({ systemId })));
    expect(exported.system.settings.previewFields).toEqual(['title', 'player']);
    const copy = await dm.system.import({ data: JSON.parse(JSON.stringify(exported)) });
    expect((await dm.system.get({ systemId: copy.systemId })).previewFields).toEqual(['title', 'player']);

    // A restore, on a server that does not hold the System.
    const other = await world([]);
    const restored = await other.dm.system.import({ data: JSON.parse(JSON.stringify(exported)), mode: 'restore' });
    expect((await other.dm.system.get({ systemId: restored.systemId })).previewFields).toEqual(['title', 'player']);

    // A choice of nothing is a choice and stays one; a file from before the choice existed starts with the first choice.
    await tick([]);
    const empty = JSON.parse(JSON.stringify(await dm.system.export({ systemId })));
    const emptyCopy = await dm.system.import({ data: JSON.parse(JSON.stringify(empty)) });
    expect((await dm.system.get({ systemId: emptyCopy.systemId })).previewFields).toEqual([]);
    delete empty.system.settings.previewFields;
    const old = await dm.system.import({ data: empty });
    expect((await dm.system.get({ systemId: old.systemId })).previewFields).toEqual(['allegiance', 'race', 'history', 'pictures']);
  });

  it('a copy holds no mark on a picture that its gallery does not hold', async () => {
    const { dm, systemId, id } = await calissa();
    const exported = JSON.parse(JSON.stringify(await dm.system.export({ systemId })));
    const copy = await dm.system.import({ data: exported });
    const twin = (await dm.entity.list({ systemId: copy.systemId, typeKey: 'character' })).find((c) => c.name === 'Calissa')!;
    expect(twin.id).not.toBe(id);
    const values = (await dm.entity.get({ id: twin.id })).values;
    // The JSON export carries no picture bytes, so the pictures of the copy are gone and no mark is left pointing at one.
    for (const p of (values.preview_pictures as string[] | undefined) ?? []) expect(values.gallery as string[]).toContain(p);
  });
});

