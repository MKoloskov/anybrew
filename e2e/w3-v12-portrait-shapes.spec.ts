import { expect, test, type Page } from '@playwright/test';
import zlib from 'node:zlib';
import { openPage } from './sheet-pages';

// V12 (owner, 2026-12-05): the frame of a portrait has one shape, upright 4 to 5, whatever the shape of
// the picture: in the header of a sheet and on every card of the Characters page. A tall picture used to
// make its card taller than the others.
// Runs after the first setup, in the same database: the DM account exists.

/** A plain PNG of one colour, made here so the test has a picture that is much taller than wide. */
function png(width: number, height: number, [r, g, b]: [number, number, number]): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (data: Buffer) => {
    let c = 0xffffffff;
    for (const byte of data) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8 bits, RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, Buffer.from([r, g, b]))]);
  const pixels = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function addCharacter(dm: Page, name: string, picture: Buffer | null) {
  await dm.getByRole('link', { name: 'Characters', exact: true }).click();
  await dm.getByPlaceholder('New character…').fill(name);
  await dm.getByRole('button', { name: 'Add' }).click();
  await expect(dm.getByLabel('Name', { exact: true })).toHaveValue(name);
  if (picture) {
    const gallery = dm.locator('[data-gallery]');
    await gallery.locator('input[type=file]').setInputFiles([{ name: 'portrait.png', mimeType: 'image/png', buffer: picture }]);
    await expect(gallery.locator('[data-picture]')).toHaveCount(1);
    // The header: upright, 4 to 5.
    const header = dm.locator('[data-sheet-header] [data-portrait]');
    await expect(header.locator('img')).toBeVisible();
    const box = (await header.boundingBox())!;
    expect(Math.round((box.width / box.height) * 100)).toBe(80);
  }
  await dm.getByRole('link', { name: '← Characters' }).click();
}

test('portrait frames: a tall, a wide and no picture give the same upright frame on the cards and in the header', async ({ browser }) => {
  const context = await browser.newContext();
  const dm = await context.newPage();
  await dm.goto('/');
  await dm.getByLabel('Login name').fill('dm');
  await dm.getByLabel('Password').fill('dm-password');
  await dm.getByRole('button', { name: 'Log in' }).click();
  await expect(dm.locator('header.bar')).toBeVisible();

  await addCharacter(dm, 'Shape Tall', png(200, 600, [120, 40, 40]));
  await addCharacter(dm, 'Shape Wide', png(600, 200, [40, 40, 120]));
  await addCharacter(dm, 'Shape None', null);

  const frame = (name: string) => dm.locator(`li[data-entity="${name}"] [data-card-portrait]`);
  await expect(frame('Shape Tall').locator('img')).toBeVisible();
  await expect(frame('Shape Wide').locator('img')).toBeVisible();
  // The pictures are loaded before the frames are measured.
  for (const name of ['Shape Tall', 'Shape Wide'])
    await expect.poll(() => frame(name).locator('img').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  const boxes = await Promise.all(['Shape Tall', 'Shape Wide', 'Shape None'].map(async (name) => (await frame(name).boundingBox())!));
  for (const box of boxes) {
    expect(Math.round((box.width / box.height) * 100)).toBe(80);
    expect(Math.abs(box.height - boxes[0]!.height)).toBeLessThan(1);
    expect(Math.abs(box.width - boxes[0]!.width)).toBeLessThan(1);
  }
  // And the cards themselves are equally tall.
  const cards = await Promise.all(['Shape Tall', 'Shape Wide', 'Shape None'].map(async (name) => (await dm.locator(`li[data-entity="${name}"]`).boundingBox())!));
  for (const card of cards) expect(Math.abs(card.height - cards[0]!.height)).toBeLessThan(1);

  // The same on a sheet opened from the list: the header frame around the tall picture.
  await dm.locator('li[data-entity="Shape Tall"] a').click();
  await openPage(dm, 'Stats', false);
  const header = (await dm.locator('[data-sheet-header] [data-portrait]').boundingBox())!;
  expect(Math.round((header.width / header.height) * 100)).toBe(80);
  await context.close();
});
