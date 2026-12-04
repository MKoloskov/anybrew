import { eq, or } from 'drizzle-orm';
import { strToU8, zipSync } from 'fflate';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { changes, entities, files, links, translations } from '../src/db/schema';
import { answer, errorCode, securityWorld, type SecurityWorld } from './security-world';

// Task F6: an export file can be edited by hand, and whoever runs any System on the server may import
// one. Zed, the DM of the other System, knows ids of the first System and tries to reach into it
// through a file: nothing of another System may be read, written or shown through an import.

let w: SecurityWorld;
beforeAll(async () => {
  w = await securityWorld();
});
afterAll(() => w.close());

const SCRIPT = '<script>steal()</script><img src="x" onerror="steal()"><a href="javascript:steal()">click</a><p onclick="steal()">text</p>';
const expectClean = (value: unknown) => {
  const text = JSON.stringify(value);
  for (const bad of ['<script', 'onerror', 'onclick', 'javascript:', '<img', 'steal()']) expect({ bad, found: text.includes(bad) }).toEqual({ bad, found: false });
};

/** Zed's own System as an export file, for him to edit. */
const fileOfZed = async () => JSON.parse(JSON.stringify(await w.who.zed.system.export({ systemId: w.T }))) as Awaited<ReturnType<SecurityWorld['who']['zed']['system']['export']>>;

describe('an import file that points into another System', () => {
  it('brings in nothing that belongs to an entry the file does not hold', async () => {
    const { db, who } = w;
    const zed = who.zed;
    const file = await fileOfZed();
    const own = file.entities[0]!.id;
    const now = Date.now();
    file.links.push(
      { id: 'stray-link-1', fromId: own, kind: 'involves', toId: w.harbour, data: {}, createdAt: now },
      { id: 'stray-link-2', fromId: w.vault, kind: 'parent', toId: w.harbour, data: {}, createdAt: now },
      { id: 'stray-link-3', fromId: w.borin, kind: 'owns', toId: own, data: { note: 'planted' }, createdAt: now },
    );
    file.translations.push({ entityId: w.pier, fieldId: 'text', lang: 'ru', text: SCRIPT, sourceSnapshot: '', updatedBy: zed.userId(), updatedAt: now });
    file.changes.push({ entityId: w.vault, target: 'field', key: 'summary', oldValue: 'OVERWRITTEN BY ZED', newValue: 'x', userId: zed.userId(), at: now });
    file.files.push({ id: 'stray-file-000000', entityId: w.borin, fieldId: 'portrait', mime: 'image/png', size: 1, createdBy: zed.userId(), createdAt: now });

    const before = w.dump();
    const linksOfHarbour = await answer(() => who.dm.entity.links({ id: w.harbour }));
    const historyOfVault = await answer(() => who.dm.entity.history({ id: w.vault }));
    const { systemId: copy } = await zed.system.import({ data: file });

    const mine = new Set(db.select({ id: entities.id }).from(entities).where(eq(entities.systemId, copy)).all().map((e) => e.id));
    expect(mine.size).toBe(file.entities.length);
    for (const l of db.select().from(links).where(eq(links.systemId, copy)).all()) expect(mine.has(l.fromId) && mine.has(l.toId)).toBe(true);
    for (const c of db.select().from(changes).where(eq(changes.systemId, copy)).all()) expect(mine.has(c.entityId)).toBe(true);
    for (const f of db.select().from(files).where(eq(files.systemId, copy)).all()) expect(mine.has(f.entityId)).toBe(true);
    expect(db.select().from(translations).where(eq(translations.entityId, w.pier)).all()).toEqual([]);
    // The first System reads as before, for its DM and in its tables.
    expect(await answer(() => who.dm.entity.links({ id: w.harbour }))).toBe(linksOfHarbour);
    expect(await answer(() => who.dm.entity.history({ id: w.vault }))).toBe(historyOfVault);
    const after = w.dump();
    for (const table of ['translations', 'files', 'request_files', 'requests', 'request_messages', 'login_pictures', 'invites', 'users']) expect({ table, same: after[table] === before[table] }).toEqual({ table, same: true });
    for (const row of db.select().from(links).where(or(eq(links.toId, w.harbour), eq(links.fromId, w.vault), eq(links.fromId, w.borin))).all()) expect(row.systemId).toBe(w.S);
  });

  it('a restore of such a file brings in as little', async () => {
    const { db, who } = w;
    const file = await fileOfZed();
    const fresh = (id: string) => `restored-${id}`;
    file.system.id = fresh(file.system.id);
    for (const e of file.entities) e.id = fresh(e.id);
    file.links = [{ id: 'restored-link-1', fromId: file.entities[0]!.id, kind: 'involves', toId: w.harbour, data: {}, createdAt: 1 }];
    file.changes = [{ entityId: w.vault, target: 'name', key: null, oldValue: 'RENAMED BY ZED', newValue: 'x', userId: who.zed.userId(), at: 1 }];
    file.translations = [{ entityId: w.pier, fieldId: 'text', lang: 'ru', text: SCRIPT, sourceSnapshot: '', updatedBy: who.zed.userId(), updatedAt: 1 }];
    file.progression = [];
    file.campaigns = [];
    file.parties = [];
    file.requests = [];
    file.files = [];
    const { systemId } = await who.zed.system.import({ data: file, mode: 'restore' });
    expect(db.select().from(links).where(eq(links.systemId, systemId)).all()).toEqual([]);
    expect(db.select().from(changes).where(eq(changes.systemId, systemId)).all()).toEqual([]);
    expect(db.select().from(translations).where(eq(translations.entityId, w.pier)).all()).toEqual([]);
  });
});

describe('were such rows in the database all the same', () => {
  it('a link of another System is not shown on an entry, and an entry of another System is never the other end', async () => {
    const { db, who } = w;
    const before = await answer(() => who.dm.entity.links({ id: w.harbour }));
    const forAlice = await answer(() => who.alice.entity.links({ id: w.harbour }));
    // A link of Zed's System that ends on the Harbour, and a link of the first System that ends on Zed's page.
    db.insert(links).values({ id: 'planted-link-1', systemId: w.T, fromId: w.tPage, kind: 'involves', toId: w.harbour, data: {}, createdAt: 1 }).run();
    db.insert(links).values({ id: 'planted-link-2', systemId: w.S, fromId: w.harbour, kind: 'involves', toId: w.tPage, data: {}, createdAt: 1 }).run();
    expect(await answer(() => who.dm.entity.links({ id: w.harbour }))).toBe(before);
    expect(await answer(() => who.alice.entity.links({ id: w.harbour }))).toBe(forAlice);
    // Nor does Zed read anything of the first System at his own end.
    const forZed = await answer(() => who.zed.entity.links({ id: w.tPage }));
    expect(forZed).toBe('{"ok":[]}');
    db.delete(links).where(or(eq(links.id, 'planted-link-1'), eq(links.id, 'planted-link-2'))).run();
  });

  it('the DM of one System cannot undo a change onto an entry or a link of another', async () => {
    const { db, who } = w;
    const plant = (target: 'field' | 'name' | 'link', key: string | null, oldValue: unknown) =>
      db.insert(changes).values({ systemId: w.T, entityId: w.vault, target, key, oldValue, newValue: 'x', userId: who.zed.userId(), at: 1 }).returning({ id: changes.id }).get().id;
    const before = w.dump();
    const stored = () => db.select().from(entities).where(eq(entities.id, w.vault)).get()!;
    const was = stored();
    for (const changeId of [plant('field', 'summary', 'OVERWRITTEN BY ZED'), plant('name', null, 'RENAMED BY ZED'), plant('link', w.ownsRope, { kind: 'owns', toId: w.rope, data: { quantity: 9999 } })]) {
      expect(await answer(() => who.zed.entity.revert({ changeId }))).toBe('{"error":"NOT_FOUND","message":"NOT_FOUND"}');
      db.delete(changes).where(eq(changes.id, changeId)).run();
    }
    expect(stored()).toEqual(was);
    expect(w.dump()).toEqual(before);
    // Inside one System: a logged link change is undone only on the entry it was logged for.
    const own = db.insert(changes).values({ systemId: w.S, entityId: w.harbour, target: 'link', key: w.ownsRope, oldValue: { kind: 'owns', toId: w.rope, data: { quantity: 9999 } }, newValue: {}, userId: who.dm.userId(), at: 1 }).returning({ id: changes.id }).get().id;
    expect(errorCode(await answer(() => who.dm.entity.revert({ changeId: own })))).toBe('BAD_REQUEST');
    db.delete(changes).where(eq(changes.id, own)).run();
    expect(w.dump()).toEqual(before);
  });
});

describe('text that an import stores as its file holds it', () => {
  it('is cleaned before it reaches a browser: fields, their Russian, the own texts of an item copy, messages, the campaign overview', async () => {
    const { who } = w;
    const zed = who.zed;
    // Zed builds the content in his own System, exports it, and writes scripts into the file.
    const { id: page } = await zed.entity.create({ systemId: w.T, typeKey: 'wiki', name: 'Scripted page' });
    await zed.entity.setField({ id: page, fieldId: 'text', value: '<p>English</p>' });
    await zed.entity.setTranslation({ id: page, fieldId: 'text', text: '<p>Русский</p>' });
    const { id: item } = await zed.entity.create({ systemId: w.T, typeKey: 'item', name: 'Scripted item' });
    const { id: hero } = await zed.entity.create({ systemId: w.T, typeKey: 'character', name: 'Scripted hero' });
    await zed.entity.link({ fromId: hero, kind: 'owns', toId: item, data: { overrides: { values: { description: '<p>Own text</p>' } } } });
    const { id: campaign } = await zed.system.createCampaign({ systemId: w.T, name: 'Scripted campaign' });
    await zed.system.updateCampaign({ systemId: w.T, campaignId: campaign, overview: '<p>Overview</p>' });

    const file = await fileOfZed();
    file.entities.find((e) => e.id === page)!.values.text = `<p>English</p>${SCRIPT}`;
    file.entities.find((e) => e.id === item)!.values.description = SCRIPT;
    file.translations.find((t) => t.entityId === page)!.text = `<p>Русский</p>${SCRIPT}`;
    (file.links.find((l) => l.fromId === hero)!.data as { overrides: { values: Record<string, string> } }).overrides.values.description = `<p>Own text</p>${SCRIPT}`;
    file.campaigns[0]!.overview = `<p>Overview</p>${SCRIPT}`;
    const { systemId: copy } = await zed.system.import({ data: file });

    const list = await zed.entity.list({ systemId: copy });
    const idOf = (name: string) => list.find((r) => r.name === name)!.id;
    const pageDto = await zed.entity.get({ id: idOf('Scripted page') });
    expect(pageDto.values.text).toContain('<p>English</p>');
    expect(pageDto.translations.text!.text).toContain('<p>Русский</p>');
    expectClean(pageDto);
    expectClean(await zed.entity.get({ id: idOf('Scripted item') }));
    const copyLinks = await zed.entity.links({ id: idOf('Scripted hero') });
    expect(JSON.stringify(copyLinks)).toContain('<p>Own text</p>');
    expectClean(copyLinks);
    expectClean(await zed.system.get({ systemId: copy }));
    expectClean(list);
    expectClean(await zed.search.system({ systemId: copy, query: 'text' }));
  });
});

describe('the ZIP of an import', () => {
  const post = (payload: Uint8Array, mode: string) =>
    w.app.inject({ method: 'POST', url: `/api/import?mode=${mode}`, headers: { 'content-type': 'application/zip' }, cookies: w.cookiesOf(w.who.zed), payload: Buffer.from(payload) });
  const outside = () => fs.readdirSync(path.dirname(w.uploads)).filter((name) => name.includes('escaped'));

  it('never writes a picture outside the uploads folder, whatever the file names its pictures', async () => {
    const file = await fileOfZed();
    const entityId = file.entities[0]!.id;
    for (const id of ['../escaped', '..\\escaped', '/tmp/escaped', 'escaped/../../escaped'])
      file.files.push({ id, entityId, fieldId: 'portrait', mime: 'image/png', size: 4, createdBy: w.who.zed.userId(), createdAt: 1 });
    const zip = zipSync({
      'export.json': strToU8(JSON.stringify(file)),
      'pictures/../escaped.png': strToU8('evil'),
      '../escaped.png': strToU8('evil'),
      'pictures/..\\escaped.png': strToU8('evil'),
      '/tmp/escaped.png': strToU8('evil'),
    });
    const names = () => fs.readdirSync(w.uploads).sort();
    const before = names();
    expect((await post(zip, 'copy')).statusCode).toBe(200);
    // Not one of them was a picture of the ZIP by its name, so no file was written at all.
    expect(names()).toEqual(before);
    expect(outside()).toEqual([]);
    // A restore keeps ids, so it refuses a file whose ids are not plain.
    file.system.id = 'restored-again';
    for (const e of file.entities) e.id = `again-${e.id}`;
    for (const f of file.files) f.entityId = file.entities[0]!.id;
    file.links = [];
    file.changes = [];
    file.translations = [];
    file.progression = [];
    file.campaigns = [];
    file.parties = [];
    const restore = zipSync({ 'export.json': strToU8(JSON.stringify(file)), 'pictures/escaped.png': strToU8('evil') });
    expect((await post(restore, 'restore')).statusCode).toBe(200);
    expect(names()).toEqual(before);
    file.system.id = 'restored-third';
    for (const e of file.entities) e.id = `third-${e.id}`;
    file.files = [{ id: '../escaped', entityId: file.entities[0]!.id, fieldId: 'portrait', mime: 'image/png', size: 4, createdBy: w.who.zed.userId(), createdAt: 1 }];
    // The id of a picture row that has bytes must be plain; here the ZIP holds none under that name, so the row is left out.
    expect([200, 400]).toContain((await post(zipSync({ 'export.json': strToU8(JSON.stringify(file)) }), 'restore')).statusCode);
    expect(names()).toEqual(before);
    expect(outside()).toEqual([]);
  });

  it('takes no file that only claims to be small', async () => {
    // Anything in the ZIP that is not export.json or a picture by its name is not unpacked at all.
    const zip = zipSync({ 'export.json': strToU8('{"format":"something else"}'), 'big.bin': new Uint8Array(1024 * 1024) });
    expect((await post(zip, 'copy')).json()).toEqual({ error: 'This is not a system export file' });
    expect((await post(strToU8('not a zip at all'), 'copy')).json()).toEqual({ error: 'This is not a system export file' });
  });
});
