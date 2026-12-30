// A clip as one HTML file, opened from the disk as a person opens it.
import { cpSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Page } from '@playwright/test';
import { sound as accessible } from './axe';
import { CLIP, expect, silence, test, type Engine } from './engine';

async function exported(engine: Engine, order: object = {}): Promise<string> {
  const answer = await engine.call('export', { path: CLIP, format: 'html', ...order });
  const { content } = JSON.parse(answer) as { content: { text: string }[] };
  return join(engine.root, (JSON.parse(content[0]!.text) as { file: string }).file);
}

async function openFile(page: Page, file: string) {
  const asked: string[] = [];
  page.on('request', (r) => asked.push(r.url()));
  const wrong: string[] = [];
  page.on('pageerror', (e) => wrong.push(e.message));
  page.on('console', (m) => m.type() === 'error' && wrong.push(m.text()));
  await page.goto(pathToFileURL(file).href);
  return { asked, wrong };
}

const shows = (page: Page, text: string) =>
  expect(page.locator('.scene[data-shown] text', { hasText: text })).toBeVisible();

test('a clip plays from one file, and asks nothing of the network', async ({ page, engine }) => {
  const { asked, wrong } = await openFile(page, await exported(engine));
  await expect(page).toHaveTitle('Access on day one');
  const place = page.getByRole('slider', { name: 'Place in the clip' });
  await expect(place).toHaveAttribute('max', '15.5');
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await expect.poll(async () => Number(await place.inputValue())).toBeGreaterThan(0.6);
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await place.fill('9');
  await shows(page, 'It has not improved all year');
  await page.keyboard.press('End');
  await shows(page, 'Ask for access');
  // The sound is in the file, and can be turned off.
  await page.getByRole('button', { name: 'Sound off' }).click();
  await expect(page.getByRole('button', { name: 'Sound on' })).toBeVisible();
  expect(asked.filter((url) => !/^(file|blob|data):/.test(url))).toEqual([]);
  expect(wrong).toEqual([]);
});

test('words, numbers and timing are changed in the file and kept in a copy', async ({
  page,
  engine,
}) => {
  const { wrong } = await openFile(page, await exported(engine));
  await page.getByRole('button', { name: 'Change words and timing' }).click();
  const editor = page.getByRole('complementary', { name: 'Change this clip' });
  await editor.getByRole('combobox', { name: 'Scene' }).selectOption('the-wait');
  await shows(page, '15');
  await editor.getByRole('textbox', { name: 'Number, days' }).fill('12');
  await editor.getByRole('textbox', { name: 'Number, days' }).press('Enter');
  await shows(page, '12');
  const unit = editor.getByRole('textbox', { name: 'Words of unit' });
  await unit.fill('hours');
  // While the field still has the keys.
  await shows(page, 'hours');
  await expect(unit).toBeFocused();
  const tricky = 'days, it’s "$&" `${1}` \\ </script>';
  await editor.getByRole('textbox', { name: 'Words of unit' }).fill(tricky);
  await editor.getByRole('textbox', { name: 'Words of unit' }).press('Enter');
  await shows(page, tricky);
  await editor.getByRole('textbox', { name: 'Length of the scene' }).fill('6');
  await editor.getByRole('textbox', { name: 'Length of the scene' }).press('Enter');
  const place = page.getByRole('slider', { name: 'Place in the clip' });
  await expect(place).toHaveAttribute('max', '17.5');
  await accessible(page);

  const download = page.waitForEvent('download');
  await editor.getByRole('button', { name: 'Save a copy' }).click();
  const copy = join(engine.root, 'copy.html');
  expect((await download).suggestedFilename()).toBe('access-on-day-one-changed.html');
  await (await download).saveAs(copy);
  await openFile(page, copy);
  await place.fill('3.5');
  await shows(page, tricky);
  await shows(page, '12');
  await expect(place).toHaveAttribute('max', '17.5');
  // The copy still knows how it was.
  await page.getByRole('button', { name: 'Change words and timing' }).click();
  await editor.getByRole('button', { name: 'Start over' }).click();
  await shows(page, '15');
  await expect(place).toHaveAttribute('max', '15.5');
  expect(wrong).toEqual([]);
});

test('the place in the clip shows in high contrast', async ({ page, engine }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await openFile(page, await exported(engine));
  const place = page.getByRole('slider', { name: 'Place in the clip' });
  await expect(place).toHaveCSS('forced-color-adjust', 'none');
  await expect(place).toHaveCSS('background-image', /linear-gradient/);
});

test('a part of a clip is a page of that part', async ({ page, engine }) => {
  const file = await exported(engine, { from: 3, to: 6, silent: true });
  expect(readFileSync(file, 'utf8')).not.toContain('data:audio');
  await openFile(page, file);
  const place = page.getByRole('slider', { name: 'Place in the clip' });
  await expect(place).toHaveAttribute('max', '3');
  // It starts in the middle of a scene, when all of it is there.
  await shows(page, 'is how long a new starter waits for access.');
  await expect(page.getByRole('button', { name: 'Sound off' })).toHaveCount(0);
});

test('charts take their rows along into the file', async ({ page, engine }) => {
  const flow = 'clips/request-flow';
  const example = fileURLToPath(new URL('../../examples/request-flow', import.meta.url));
  cpSync(example, join(engine.root, flow), { recursive: true });
  const { wrong } = await openFile(page, await exported(engine, { path: flow, scene: 'the-days' }));
  await page.getByRole('slider', { name: 'Place in the clip' }).fill('2');
  await shows(page, 'Approve');
  const bars = page.locator('.scene[data-shown] [data-dc-id="days"] path');
  expect(await bars.count()).toBeGreaterThan(2);
  // So does a drawing that it shares with another scene.
  const card = page.locator('.scene[data-shown] [data-dc-id="card"] circle');
  await expect(card).toHaveCount(1);
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(wrong).toEqual([]);
});

test('an AI voice is named in the file, whatever is changed, and not where nobody speaks', async ({
  page,
  engine,
}) => {
  engine.put('media/voice.wav', '');
  writeFileSync(join(engine.root, CLIP, 'media/voice.wav'), silence(1));
  const clip = JSON.parse(engine.file('clip.json')) as { audio: object[] };
  const cue = { id: 'voice', kind: 'narration', src: 'media/voice.wav', scene: 'the-wait', out: 1 };
  clip.audio.push({ ...cue, generated: true });
  engine.put('clip.json', JSON.stringify(clip));
  await expect.poll(() => engine.call('outline', { path: CLIP })).toContain('media/voice.wav');
  const { wrong } = await openFile(page, await exported(engine));
  const label = page.locator('.scene[data-shown] text', { hasText: 'AI-generated voice' });
  await expect(label).toBeVisible();
  await page.getByRole('button', { name: 'Change words and timing' }).click();
  const editor = page.getByRole('complementary', { name: 'Change this clip' });
  await editor.getByRole('combobox', { name: 'Scene' }).selectOption('the-wait');
  await editor.getByRole('textbox', { name: 'Words of unit' }).fill('weeks');
  await editor.getByRole('textbox', { name: 'Words of unit' }).press('Enter');
  await shows(page, 'weeks');
  await expect(label).toBeVisible();
  await page.getByRole('slider', { name: 'Place in the clip' }).fill('9');
  await expect(label).toHaveCount(0);
  // It stays inside a page of another shape that cuts the edges.
  await openFile(page, await exported(engine, { shape: '9:16', fill: true }));
  await page.getByRole('slider', { name: 'Place in the clip' }).fill('3');
  await expect(label).toBeVisible();
  const [frame, words] = [
    (await page.locator('.frame').boundingBox())!,
    (await label.boundingBox())!,
  ];
  expect(words.x).toBeGreaterThan(frame.x);
  expect(words.x + words.width).toBeLessThan(frame.x + frame.width);
  await openFile(page, await exported(engine, { silent: true }));
  await page.getByRole('slider', { name: 'Place in the clip' }).fill('3');
  await shows(page, 'days');
  await expect(label).toHaveCount(0);
  expect(wrong).toEqual([]);
});

test('a page has another shape, with all of the picture or filled', async ({ page, engine }) => {
  const ratio = async (what: string) => {
    const box = (await page.locator(what).boundingBox())!;
    return { ...box, ratio: box.width / box.height };
  };
  await openFile(page, await exported(engine, { shape: '9:16' }));
  await page.getByRole('slider', { name: 'Place in the clip' }).fill('9');
  await shows(page, 'It has not improved all year');
  let [frame, picture] = [await ratio('.frame'), await ratio('.picture')];
  expect(frame.ratio).toBeCloseTo(9 / 16, 2);
  expect(picture.ratio).toBeCloseTo(16 / 9, 2);
  expect(picture.width).toBeCloseTo(frame.width, 0);
  await openFile(page, await exported(engine, { shape: '9:16', fill: true }));
  [frame, picture] = [await ratio('.frame'), await ratio('.picture')];
  expect(frame.ratio).toBeCloseTo(9 / 16, 2);
  expect(picture.height).toBeCloseTo(frame.height, 0);
});

test('comments in a web page come back into the clip, once, and ask AI for nothing', async ({
  page,
  engine,
}) => {
  const { wrong } = await openFile(page, await exported(engine));
  await page.getByRole('slider', { name: 'Place in the clip' }).fill('9');
  await page.getByRole('button', { name: 'Comments' }).click();
  const said = page.getByRole('complementary', { name: 'Comments' });
  const field = said.getByRole('textbox', { name: 'Comment at' });
  await said.getByRole('textbox', { name: 'Your name' }).fill('Grace');
  await field.fill('@claude this number is <b>last</b> year’s.');
  await said.getByRole('button', { name: 'Add comment' }).click();
  await field.fill('One too many.');
  await field.press('Control+Enter');
  await expect(said.getByRole('listitem')).toHaveCount(2);
  await said
    .getByRole('listitem')
    .filter({ hasText: 'One too many' })
    .getByRole('button', { name: 'Delete this comment' })
    .click();
  await expect(said.getByRole('listitem')).toHaveCount(1);
  await accessible(page);
  await page.getByRole('button', { name: 'Change words and timing' }).click();
  const editor = page.getByRole('complementary', { name: 'Change this clip' });
  await editor.getByRole('textbox', { name: 'Length of the scene' }).fill('6');
  await editor.getByRole('textbox', { name: 'Length of the scene' }).press('Enter');
  const download = page.waitForEvent('download');
  await editor.getByRole('button', { name: 'Save a copy' }).click();
  const copy = join(engine.root, 'copy.html');
  await (await download).saveAs(copy);
  // The copy shows them to whoever opens it next.
  await openFile(page, copy);
  await page.getByRole('button', { name: 'Comments' }).click();
  await expect(said.getByRole('listitem')).toContainText('Grace');
  await said.getByRole('button', { name: '0:09' }).click();
  expect(wrong).toEqual([]);

  await page.goto(engine.url);
  const bring = async () => {
    await page.getByRole('option').first().waitFor();
    await page.getByLabel('A web page with comments').setInputFiles(copy);
  };
  await bring();
  await expect(page.getByText('2 comments brought in.')).toBeVisible();
  const panel = page.getByRole('complementary', { name: 'Suggestions and comments' });
  await expect(panel.getByText('@claude this number is <b>last</b> year’s.')).toBeVisible();
  const changed = panel.getByText('Changed in the web page:');
  await expect(changed).toBeVisible();
  await expect(changed).not.toContainText('`');
  await bring();
  await expect(page.getByText('Those comments are here already.')).toBeVisible();
  const threads = () => readdirSync(join(engine.root, CLIP, 'comments'));
  await expect.poll(() => threads().length).toBe(2);
  const all = threads().map((name) =>
    readFileSync(join(engine.root, CLIP, 'comments', name), 'utf8'),
  );
  for (const thread of all) expect(thread).toContain('"via": "copy"');
  expect(all.join()).toContain('"scene": "by-month"');

  // A page of a clip with another title is asked about first.
  const text = readFileSync(copy, 'utf8').replaceAll('Access on day one', 'Another clip');
  const other = { name: 'o.html', mimeType: 'text/html', buffer: Buffer.from(text) };
  await page.getByLabel('A web page with comments').setInputFiles(other);
  await expect(page.getByText('That web page is of “Another clip”.')).toBeVisible();
  await page.getByLabel('A web page with comments').setInputFiles(other);
  await expect(page.getByText('Those comments are here already.')).toBeVisible();

  await page.getByLabel('A web page with comments').setInputFiles({
    name: 'other.html',
    mimeType: 'text/html',
    buffer: Buffer.from('<p>Hello</p>'),
  });
  await expect(page.getByText('That file is not a web page exported from a clip.')).toBeVisible();
});
