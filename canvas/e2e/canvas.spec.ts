import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { CLIP, STOPPED, expect, test, type Engine } from './engine';
import { sound } from './axe';

const scene = (page: Page) => page.frameLocator('iframe[title="Preview"]');
const element = (page: Page, id: string) =>
  scene(page).locator(`.scene[data-shown] [data-dc-id="${id}"]`);
const scenes = (page: Page) => page.getByRole('listbox', { name: 'Scenes' }).getByRole('option');
const row = (page: Page, name: string) =>
  page.getByRole('grid', { name: 'Elements' }).getByRole('rowheader', { name, exact: true });
const timeline = (engine: Engine, id: string) =>
  JSON.parse(engine.file(`scenes/${id}.timeline.json`)) as {
    tracks: Record<string, Record<string, unknown>>;
  };
const lengths = (engine: Engine) =>
  (JSON.parse(engine.file('clip.json')) as { scenes: { seconds: number }[] }).scenes.map(
    (s) => s.seconds,
  );

/**
 * Within a second, which is what a change may take from one side to the other. The Windows machine of
 * CI runs two browsers and two engines at once and scans every file that is saved, so it gets longer,
 * and the engine's slow answers are in the log.
 */
const SOON = { timeout: process.env.CI && process.platform === 'win32' ? 5000 : 1000 };

async function open(page: Page, engine: Engine, at = 'By month') {
  await page.goto(engine.url);
  await expect(element(page, 'number')).toBeVisible();
  if (at === 'By month') {
    await scenes(page).nth(1).click();
    await expect(element(page, 'title')).toBeVisible();
  }
}

/** Double-click an element where it is on the frame. */
async function type(page: Page, id: string, words: string) {
  const box = (await element(page, id).boundingBox())!;
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  const field = scene(page).getByRole('textbox', { name: 'Words' });
  await expect(field).toBeFocused();
  await field.fill(words);
  await field.press('Escape');
}

test('opens on a scene as it looks best, and scrubs without waiting', async ({ page, engine }) => {
  await open(page, engine, 'The wait');
  await expect(page).toHaveTitle('Access on day one');
  await expect(element(page, 'number')).toHaveText('15');
  const ruler = page.getByRole('slider', { name: 'Time in the scene' });
  const box = (await ruler.boundingBox())!;
  await page.mouse.click(box.x + (box.width * 0.6) / 4, box.y + 8);
  await expect(page.locator('.mc-now')).toHaveText('0:00.6');
  await expect(element(page, 'number')).not.toHaveText('15');
  await page.keyboard.press('Shift+ArrowRight');
  await expect(page.locator('.mc-now')).toHaveText('0:01.6');
  await expect(page.locator('.mc-here')).toContainText('2.4 s left');
  // On into the next scene.
  await scenes(page).nth(0).click();
  await page.keyboard.press('End');
  await expect(scenes(page).nth(2)).toHaveAttribute('aria-selected', 'true');
});

test('plays from the beginning of a scene, on into the next', async ({ page, engine }) => {
  await open(page, engine, 'The wait');
  await scenes(page).nth(0).click();
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await expect(scenes(page).nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
});

test('words, a number and a length change on the canvas and show in the files', async ({
  page,
  engine,
}) => {
  await open(page, engine);
  await type(page, 'title', 'It got worse all year');
  await expect(element(page, 'title')).toHaveText('It got worse all year');
  await expect
    .poll(() => engine.call('read_scene', { path: CLIP, scene: 'by-month' }), SOON)
    .toContain('It got worse all year');

  await scenes(page).nth(0).click();
  await row(page, 'Number').click();
  const value = page.getByRole('textbox', { name: 'Days, keyframe 2: value' });
  await value.fill('21');
  await value.press('Enter');
  await expect(element(page, 'number')).toHaveText('21');
  await expect
    .poll(() => engine.call('read_scene', { path: CLIP, scene: 'the-wait' }), SOON)
    .toContain('[2.2,21,');

  // The edge of the scene in the strip of the clip.
  const edge = (await page.locator('.mc-whole .mc-edge').first().boundingBox())!;
  const strip = (await page.locator('.mc-whole .mc-line-track').boundingBox())!;
  await page.mouse.move(edge.x + 4, edge.y + 10);
  await page.mouse.down();
  await page.mouse.move(edge.x + 4 + strip.width / 15.5, edge.y + 10, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => lengths(engine)[0]).toBe(5);

  // Each was one step.
  for (let i = 0; i < 3; i++) await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => lengths(engine)[0]).toBe(4);
  await expect.poll(() => engine.file('scenes/by-month.tsx')).toContain('It has not improved');
});

test("AI's changes show at once, marked, and can be undone", async ({ page, engine }) => {
  await open(page, engine);
  await engine.call('set_text', {
    path: CLIP,
    scene: 'by-month',
    element: 'title',
    text: 'Nothing got better',
  });
  await expect(element(page, 'title')).toHaveText('Nothing got better', SOON);
  await expect(page.locator('.mc-outline[data-kind="claude"]').first()).toBeAttached(SOON);
  await engine.call('set_timing', {
    path: CLIP,
    scene: 'by-month',
    tracks: { title: { enter: { at: 1.5 } } },
  });
  await row(page, 'Title').click();
  await expect(page.getByRole('textbox', { name: 'Arrives: starts at, seconds' })).toHaveValue(
    '1.5',
    SOON,
  );
  await engine.call('edit_clip', {
    path: CLIP,
    change: [{ id: 'by-month', seconds: 8 }],
  });
  await expect(scenes(page).nth(1)).toContainText('8 s', SOON);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByText("The AI's change was undone.")).toBeVisible();
  await expect(scenes(page).nth(1)).toContainText('6.5 s');
  // Once more with the keys that take back only what Claude did.
  await page.keyboard.press('Alt+z');
  await expect(page.getByRole('textbox', { name: 'Arrives: starts at, seconds' })).not.toHaveValue(
    '1.5',
  );
  await page.getByRole('listbox', { name: 'Scenes' }).getByRole('option').nth(1).click();
  await page.keyboard.press('ControlOrMeta+d');
  await expect(scenes(page)).toHaveCount(4);
  await page.keyboard.press('Alt+z');
  await expect(page.getByText('The last change was made here or in the files.')).toBeVisible();
  await expect(scenes(page)).toHaveCount(4);
});

test('timing is dragged on the timeline, in one step', async ({ page, engine }) => {
  await open(page, engine);
  const bar = page.locator('[data-row="title"] .mc-bar');
  const box = (await bar.boundingBox())!;
  const track = (await page.locator('[data-row="title"] .mc-line-track').first().boundingBox())!;
  const second = track.width / 6.5;
  await page.mouse.move(box.x + box.width / 2, box.y + 8);
  await page.mouse.down();
  await page.keyboard.down('Alt');
  await page.mouse.move(box.x + box.width / 2 + second, box.y + 8, { steps: 6 });
  // Nothing is saved until it is let go.
  expect(timeline(engine, 'by-month').tracks.title!.enter).toMatchObject({ at: 0.1 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect
    .poll(() => (timeline(engine, 'by-month').tracks.title!.enter as { at: number }).at)
    .toBeCloseTo(1.1, 1);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect
    .poll(() => (timeline(engine, 'by-month').tracks.title!.enter as { at: number }).at)
    .toBe(0.1);

  // Escape takes a drag back.
  await page.mouse.move(box.x + box.width / 2, box.y + 8);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + second, box.y + 8, { steps: 4 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect((await bar.boundingBox())!.x).toBeCloseTo(box.x, 0);
});

test('an element without a name of its own can be timed', async ({ page, engine }) => {
  await open(page, engine);
  await row(page, 'October').click();
  await page.getByRole('combobox', { name: 'How it arrives' }).selectOption('fade');
  await expect.poll(() => Object.keys(timeline(engine, 'by-month').tracks).length).toBe(8);
  const outline = await engine.call('outline', { path: CLIP });
  expect(outline).toContain('"problems":[]');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => Object.keys(timeline(engine, 'by-month').tracks).length).toBe(7);
});

test('a clip without a brand gets colors of its own, and gives them up', async ({
  page,
  engine,
}) => {
  await open(page, engine);
  const saved = () => (JSON.parse(engine.file('clip.json')) as { colors?: object }).colors;
  await page.keyboard.press('Escape');
  const colors = page.getByRole('combobox', { name: 'Colors' });
  await colors.selectOption('own');
  await expect(page.getByRole('button', { name: 'Accent of the clip' })).toBeVisible();
  await expect.poll(() => Object.keys(saved() ?? {}), SOON).toEqual(['canvas', 'text', 'accent']);
  await page.getByRole('button', { name: 'Background of the clip' }).click();
  const field = page.getByRole('textbox', { name: /color/i });
  await field.fill('#23304d');
  await field.press('Enter');
  await expect.poll(saved, SOON).toMatchObject({ canvas: '#23304d' });
  await expect
    .poll(() =>
      scene(page)
        .locator('.scene[data-shown] rect')
        .first()
        .evaluate((ground) => getComputedStyle(ground).fill),
    )
    .toBe('rgb(35, 48, 77)');
  await page.keyboard.press('Escape');
  // What the scenes draw with stays, whatever the ground is.
  await engine.call('edit_clip', {
    path: CLIP,
    colors: { crust: '#b5682a' },
    mode: 'direct',
  });
  await expect.poll(saved, SOON).toMatchObject({ canvas: '#23304d', crust: '#b5682a' });
  await expect(page.getByRole('button', { name: 'Crust of the clip' })).toBeVisible();
  await colors.selectOption('light');
  await expect.poll(saved, SOON).toEqual({ crust: '#b5682a' });
});

test('scenes are added, named, moved, copied and deleted', async ({ page, engine }) => {
  await open(page, engine);
  await page.getByRole('button', { name: 'Add a scene' }).click();
  await page.keyboard.type('What changed');
  await page.keyboard.press('Enter');
  await expect(scenes(page)).toHaveCount(4);
  await expect(scenes(page).nth(2)).toContainText('What changed');
  await expect(page.getByRole('button', { name: 'Ask AI to draw it' })).toBeVisible();
  await page.keyboard.press('Alt+ArrowUp');
  await expect(scenes(page).nth(1)).toContainText('What changed');
  await scenes(page).nth(0).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Duplicate scene' }).click();
  await expect(scenes(page).nth(1)).toContainText('The wait copy');
  await expect(element(page, 'number')).toHaveText('15');
  // Two changes of the same thing at once are one step.
  await page.waitForTimeout(800);
  await page.keyboard.press('ControlOrMeta+Backspace');
  await expect(scenes(page)).toHaveCount(4);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(scenes(page)).toHaveCount(5);
  await expect.poll(() => lengths(engine)).toEqual([4, 4, 4, 6.5, 5]);
});

test('code that does not work leaves the scene as it was, and says so', async ({
  page,
  engine,
}) => {
  await open(page, engine);
  const code = engine.file('scenes/by-month.tsx');
  engine.put('scenes/by-month.tsx', code.replace('</g>', ''));
  await expect(page.getByText('The last change to this scene does not work')).toBeVisible();
  await expect(element(page, 'title')).toBeVisible();
  // One that compiles and then fails as it draws is the same to the person.
  engine.put('scenes/by-month.tsx', code.replace('MONTHS.map', '(null as never as []).map'));
  await expect(page.getByText(/reading 'map'/)).toBeAttached();
  await expect(element(page, 'title')).toBeVisible();
  const length = page.getByRole('textbox', { name: 'Length of the scene, seconds' });
  await length.fill('7');
  await length.press('Enter');
  await expect.poll(() => lengths(engine)[1]).toBe(7);
  await expect(element(page, 'title')).toBeVisible();
  await expect(page.getByText('The last change to this scene does not work')).toBeVisible();
  engine.put('scenes/by-month.tsx', code);
  await expect(page.getByText('The last change to this scene does not work')).toBeHidden();
});

test('export makes a short clip at once, unless something is worth a look first', async ({
  page,
  engine,
}) => {
  // The scenes are drawn before each of the two, to know how long it takes and what is worth a look.
  test.setTimeout(120_000);
  // How long it takes depends on the machine, and more than a minute is asked about first.
  await page.route('**/export/cost*', async (route) => {
    const response = await route.fetch({ maxRetries: 2 });
    await route.fulfill({ response, json: { ...(await response.json()), takes: 12 } });
  });
  await open(page, engine);
  const button = page.getByRole('button', { name: 'Export', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Export' });
  const arrives = (at: number) =>
    engine.call('set_timing', {
      path: CLIP,
      scene: 'the-wait',
      tracks: { sentence: { enter: { at } } },
      mode: 'direct',
    });
  // A sentence goes before it can be read.
  await arrives(2.5);
  const video = page.getByRole('menuitem', { name: 'Export a video' });
  await button.click();
  await video.click();
  await expect(dialog.getByText('Worth a look first')).toBeVisible({ timeout: 60_000 });
  await expect(dialog.getByRole('progressbar')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await arrives(0.6);
  const asked = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/export'));
  await button.click();
  await video.click();
  expect((await asked).postDataJSON()).toMatchObject({ format: 'mp4', height: 1080 });
  await expect(dialog).toBeVisible();
});

test('a scene is exported as a video', async ({ page, engine }) => {
  test.setTimeout(120_000);
  await open(page, engine);
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Choose a format and size' }).click();
  const dialog = page.getByRole('dialog', { name: 'Export' });
  await dialog.getByRole('combobox', { name: 'What to export' }).selectOption('scene');
  await dialog.getByRole('combobox', { name: 'Size' }).selectOption('720');
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  const ready = dialog.getByText('The video is ready.');
  const cannot = dialog.getByRole('alert');
  await expect(ready.or(cannot)).toBeVisible({ timeout: 100_000 });
  // A machine without ffmpeg is told so, and nothing else can stop it.
  if (await cannot.isVisible()) return expect(cannot).toContainText('ffmpeg');
  await expect(dialog).toContainText('1280 × 720');
  const file = (await dialog.locator('code').textContent())!;
  expect(existsSync(join(engine.root, file))).toBe(true);
  expect(statSync(join(engine.root, file)).size).toBeGreaterThan(10_000);
  const download = page.waitForEvent('download');
  await dialog.getByRole('link', { name: 'Download' }).click();
  const saved = await (await download).path();
  expect(readFileSync(saved).subarray(4, 8).toString()).toBe('ftyp');
  // What can be chosen comes next, and not what was made before.
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Choose a format and size' }).click();
  await expect(dialog.getByRole('combobox', { name: 'What to export' })).toBeVisible();
});

test('the export has another shape, and says first what is worth a look', async ({
  page,
  engine,
}) => {
  await engine.call('set_text', {
    path: CLIP,
    scene: 'by-month',
    element: 'title',
    mode: 'direct',
    text: 'A title that is far too long to be read by anyone in the few seconds that this scene has for all of its words, and then some more',
  });
  await open(page, engine);
  await page.keyboard.press('ControlOrMeta+Shift+e');
  const dialog = page.getByRole('dialog', { name: 'Export' });
  const look = dialog.getByRole('region', { name: 'Worth a look first' });
  await expect(look.getByRole('button').first()).toBeVisible({ timeout: 15_000 });
  await dialog.getByRole('combobox', { name: 'Format' }).selectOption('png');
  await dialog.getByRole('combobox', { name: 'Shape' }).selectOption('9:16');
  await dialog.getByRole('combobox', { name: 'Picture' }).selectOption('fill');
  await dialog.getByRole('combobox', { name: 'Size' }).selectOption('720');
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(dialog.getByText('The picture is ready.')).toBeVisible({ timeout: 60_000 });
  await expect(dialog).toContainText('720 × 1280');
  await dialog.getByRole('button', { name: 'Export another' }).click();
  await dialog.getByRole('button', { name: 'Close' }).click();
  // It goes to what it is about from every view.
  await page.getByRole('button', { name: 'Storyboard' }).click();
  await expect(page.locator('iframe[title="Preview"]')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+Shift+e');
  await look.getByRole('button').first().click();
  await expect(dialog).toBeHidden();
  await expect(element(page, 'title')).toBeVisible();
});

test('a part of the clip is exported as a GIF, and one frame as a picture', async ({
  page,
  engine,
}) => {
  test.setTimeout(120_000);
  await open(page, engine);
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Choose a format and size' }).click();
  const dialog = page.getByRole('dialog', { name: 'Export' });
  await dialog.getByRole('combobox', { name: 'Format' }).selectOption('gif');
  await dialog.getByRole('combobox', { name: 'What to export' }).selectOption('part');
  const wide = async (name: string) =>
    (await dialog.getByRole('textbox', { name: `${name}, seconds` }).boundingBox())!.width;
  expect(await wide('To')).toBeCloseTo(await wide('From'), 0);
  await dialog.getByRole('textbox', { name: 'From, seconds' }).fill('1');
  await dialog.getByRole('textbox', { name: 'To, seconds' }).fill('2.5');
  await dialog.getByRole('textbox', { name: 'To, seconds' }).press('Enter');
  await dialog.getByRole('combobox', { name: 'Size' }).selectOption('360');
  // What it comes to is said before it is made.
  await expect(dialog).toContainText('1.5 s, 30 frames. Takes', { timeout: 60_000 });
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  const ready = dialog.getByText('The GIF is ready.');
  const cannot = dialog.getByRole('alert');
  await expect(ready.or(cannot)).toBeVisible({ timeout: 60_000 });
  if (await cannot.isVisible()) await expect(cannot).toContainText('ffmpeg');
  else {
    await expect(dialog).toContainText('From 0:01.0 to 0:02.5, 0:01.5, 640 × 360');
    await expect(dialog.locator('code')).toContainText('-1s-2.5s.gif');
    await dialog.getByRole('button', { name: 'Export another' }).click();
  }

  // Pictures need no ffmpeg. A folder of them comes as one file.
  await dialog.getByRole('combobox', { name: 'Format' }).selectOption('frames');
  await dialog.getByRole('combobox', { name: 'Background' }).selectOption('clear');
  // What will not be clear is said before anything is made.
  await expect(dialog.getByRole('note')).toContainText('so nothing shows through');
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(dialog.getByText('The pictures are ready.')).toBeVisible({ timeout: 60_000 });
  const download = page.waitForEvent('download');
  await dialog.getByRole('link', { name: 'Download' }).click();
  expect((await download).suggestedFilename()).toMatch(/-frames\.zip$/);
  expect(
    readFileSync(await (await download).path())
      .subarray(0, 2)
      .toString(),
  ).toBe('PK');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();

  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('save this frame');
  await page.keyboard.press('Enter');
  // The dialog still has the pictures from before.
  await expect(dialog.getByText('The picture is ready.')).toBeVisible({ timeout: 60_000 });
  await expect(dialog).toContainText('1920 × 1080');
});

test('words that are typed go to their scene, though another one is picked at once', async ({
  page,
  engine,
}) => {
  await open(page, engine);
  const box = (await element(page, 'title').boundingBox())!;
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  const field = scene(page).getByRole('textbox', { name: 'Words' });
  await field.fill('It got worse all year');
  await scenes(page).nth(2).click();
  await expect
    .poll(() => engine.file('scenes/by-month.tsx'), { timeout: 3000 })
    .toContain('It got worse all year');
});

test('what is typed while the connection is away is taken when it is back', async ({
  page,
  engine,
  told,
}) => {
  told.expected = STOPPED;
  let away = false;
  const sockets = new Set<{ close(): Promise<void> }>();
  await page.routeWebSocket(/\/ws\?/, (socket) => {
    if (away) return void socket.close();
    socket.connectToServer();
    sockets.add(socket);
  });
  await open(page, engine);
  const said = page.getByRole('textbox', { name: 'What this scene says' });
  await said.fill('It is as slow as it was in January.');
  away = true;
  for (const socket of sockets) await socket.close();
  await expect(page.getByText('Offline', { exact: true })).toBeVisible();
  await expect(said).toBeFocused();
  await said.press('Enter');
  expect(engine.file('clip.json')).not.toContain('as slow as it was');
  // The clip changes meanwhile, and nothing is there twice.
  await engine.call('set_text', {
    path: CLIP,
    scene: 'by-month',
    element: 'title',
    text: 'Nothing got better',
  });
  away = false;
  await expect
    .poll(() => engine.file('clip.json'))
    .toContain('It is as slow as it was in January.');
  await expect(element(page, 'title')).toHaveText('Nothing got better');
  expect(engine.file('scenes/by-month.tsx').match(/Nothing got better/g)).toHaveLength(1);
});

test('what is typed in a field goes where it was typed', async ({ page, engine }) => {
  await open(page, engine);
  await page.getByRole('textbox', { name: 'What this scene says' }).fill('Still slow.');
  await scenes(page).nth(0).click();
  await expect.poll(() => engine.file('clip.json')).toContain('Still slow.');
  const words = (JSON.parse(engine.file('clip.json')) as { scenes: { words?: string }[] }).scenes;
  expect(words.map((s) => s.words === 'Still slow.')).toEqual([false, true, false]);
});

test('a keyframe keeps the keys while they move it', async ({ page, engine }) => {
  await open(page, engine, 'The wait');
  await row(page, 'Number').click();
  const key = page.getByRole('button', { name: /^Days at/ }).last();
  await key.focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(key).toBeFocused();
  await expect
    .poll(() => JSON.stringify(timeline(engine, 'the-wait').tracks.number))
    .toContain('[2.133,15');
});

test('a group goes with what is in it, and with their timing', async ({ page, engine }) => {
  await open(page, engine);
  const code = engine.file('scenes/by-month.tsx');
  engine.put(
    'scenes/by-month.tsx',
    code
      .replace('<rect data-dc-id="last-bar"', '<g data-dc-id="group"><rect data-dc-id="last-bar"')
      .replace('</g>\n  );', '</g></g>\n  );'),
  );
  await row(page, 'Group').click();
  await row(page, 'Last bar').click({ modifiers: ['Shift'] });
  await page.keyboard.press('Delete');
  await expect(row(page, 'Group')).toBeHidden();
  await expect(row(page, 'Last bar')).toBeHidden();
  await expect.poll(() => engine.file('scenes/by-month.tsx')).not.toContain('last-bar');
  expect(Object.keys(timeline(engine, 'by-month').tracks)).not.toContain('last-days');
});

test('a clip that cannot be read says why', async ({ page, engine, told }) => {
  told.expected = /Unexpected response code/;
  await page.goto('about:blank');
  engine.put('../broken/clip.json', '{');
  await page.goto(engine.url.replace('quick-access', 'broken'));
  await expect(
    page.getByText('This clip cannot be opened. Its file clip.json is damaged.'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Ask AI to repair it' }).click();
  await expect(page.locator('.mc-home-note')).toContainText('Your request is kept until it is.');
});

test('words go to the element they are typed over, whatever AI puts before it', async ({
  page,
  engine,
}) => {
  await open(page, engine);
  const words = scene(page).locator('.scene[data-shown] text').filter({ hasText: 'October' });
  const box = (await words.boundingBox())!;
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  const field = scene(page).getByRole('textbox', { name: 'Words' });
  await field.fill('Now');
  await engine.call('write_scene', {
    path: CLIP,
    scene: 'by-month',
    edits: [
      {
        old: '      <text x={1540} y={950}',
        new: '      <text x={1540} y={1010} fontSize={30}>\n        So far\n      </text>\n      <text x={1540} y={950}',
      },
    ],
  });
  await expect(element(page, 'title')).toBeVisible();
  await expect(
    scene(page).locator('.scene[data-shown] text', { hasText: 'So far' }),
  ).toBeAttached();
  await field.press('Escape');
  await expect.poll(() => engine.file('scenes/by-month.tsx')).toContain('Now');
  expect(engine.file('scenes/by-month.tsx')).toContain('So far');
  expect(engine.file('scenes/by-month.tsx')).not.toContain('October');
  // It is still what is picked.
  await expect(page.getByRole('textbox', { name: 'Words' })).toHaveValue('Now');
});

test('something is timed after a pick in another scene, and keeps its name', async ({
  page,
  engine,
}) => {
  await open(page, engine, 'The wait');
  await row(page, 'Number').click();
  await scenes(page).nth(1).click();
  await row(page, 'October').click();
  await page.getByRole('combobox', { name: 'How it arrives' }).selectOption('fade');
  await expect(page.getByRole('textbox', { name: 'Arrives: starts at, seconds' })).toBeVisible();
  await expect.poll(() => engine.file('scenes/by-month.tsx').match(/data-dc-id/g)?.length).toBe(8);
  await expect(page.getByRole('heading', { name: 'October' })).toBeVisible();
});

test('a bar is added to what is picked', async ({ page, engine }) => {
  await open(page, engine);
  await row(page, 'Title').click();
  const bars = page.getByRole('grid', { name: 'Elements' }).locator('.mc-bar');
  await bars.nth(1).click({ modifiers: ['ControlOrMeta'] });
  await expect(page.getByRole('heading', { name: '2 elements' })).toBeVisible();
});

test('a scene that cannot be drawn has no picture, which is no error', async ({ page, engine }) => {
  await open(page, engine);
  const picture = scenes(page).nth(1).locator('img');
  // A busy machine takes seconds to draw it.
  await expect(picture).toBeVisible();
  const code = engine.file('scenes/by-month.tsx');
  const answer = page.waitForResponse(
    (r) => r.url().includes('/card?') && r.url().includes('by-month') && r.status() !== 200,
  );
  engine.put('scenes/by-month.tsx', code.replace('</g>', ''));
  expect((await answer).status()).toBe(204);
  // The last picture stays.
  await expect(picture).toBeVisible();
});

test('a scene takes over from the one before in another way', async ({ page, engine }) => {
  await open(page, engine);
  await page.locator('.mc-joint').first().getByRole('button').click();
  await page.getByRole('menuitemcheckbox', { name: 'Crossfade' }).click();
  const second = () => JSON.parse(engine.file('clip.json')).scenes[1];
  await expect.poll(() => second().begins).toEqual({ with: 'fade', seconds: 0.5 });
  // It plays at once, with both scenes in sight, and only one of them can be picked.
  await expect(
    page.frameLocator('iframe[title="Preview"]').locator('.scene[data-shown]'),
  ).toHaveCount(1);
  await page.getByRole('listbox', { name: 'Scenes' }).getByRole('option').nth(1).click();
  const how = page.getByRole('combobox', { name: 'How the scene begins' });
  await expect(how).toHaveValue('fade');
  await how.selectOption('wipe');
  await expect.poll(() => second().begins.with).toBe('wipe');
  await how.selectOption('circle');
  await expect.poll(() => second().begins.with).toBe('circle');
  await how.selectOption('cut');
  await expect.poll(() => second().begins).toBeUndefined();
});

test('a drawing that scenes share changes in each of them', async ({ page, engine }) => {
  const part = (more: object) =>
    engine.call('write_part', { path: CLIP, part: 'dot', mode: 'direct', ...more });
  await part({ source: 'export default () => <circle r={40} data-dc-id="inner" />;' });
  const code = engine.file('scenes/by-month.tsx');
  const named = code.replace(/^import/, "import Dot from '../parts/dot';\nimport");
  const source = named.replace(/<\/g>(?=\s*\);)/, '<g data-dc-id="shared"><Dot /></g></g>');
  await engine.call('write_scene', { path: CLIP, scene: 'by-month', source, mode: 'direct' });
  await open(page, engine);
  const dot = page
    .frameLocator('iframe[title="Preview"]')
    .locator('.scene[data-shown] [data-dc-id="shared"] circle');
  await expect(dot).toHaveAttribute('r', '40');
  // What is picked on the scene is the group around it.
  await expect(dot).not.toHaveAttribute('data-dc-id');
  await part({ edits: [{ old: 'r={40}', new: 'r={90}' }] });
  await expect(dot).toHaveAttribute('r', '90');
  await expect.poll(() => engine.file('parts/dot.tsx')).toContain('r={90}');
});

test('the clip is watched on the whole screen', async ({ page, engine }) => {
  await open(page, engine);
  await page.keyboard.press('f');
  await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true);
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  // Nothing lies over the clip once the pointer rests.
  const controls = page.locator('.mc-transport');
  await expect(controls).toHaveCSS('opacity', '0');
  await page.mouse.move(300, 300);
  await expect(controls).toHaveCSS('opacity', '1');
  // Any time of the clip is a press away.
  const line = page.getByRole('slider', { name: 'Time in the clip' });
  const { x, y, width, height } = (await line.boundingBox())!;
  await page.mouse.click(x + width * 0.75, y + height / 2);
  await expect(scenes(page).nth(2)).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  // What opens beside the clip shows the page again.
  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(false);
  await page.keyboard.press('Escape');
  await page.keyboard.press('f');
  await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true);
  // There a press on the picture stops it and plays it, and the button leads back.
  const player = page.getByRole('region', { name: 'Preview' });
  await expect(player.getByRole('button', { name: 'Pause' })).toBeVisible();
  await page.mouse.click(500, 300);
  await expect(player.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await page.mouse.click(500, 300);
  await expect(player.getByRole('button', { name: 'Pause' })).toBeVisible();
  await expect(player.getByRole('button', { name: 'Leave full screen' })).toBeVisible();
  await page.keyboard.press('f');
  await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(false);
});

test('in the list of scenes the keys go along with the choice', async ({ page, engine }) => {
  await page.goto(engine.url);
  await scenes(page).first().click();
  await page.keyboard.press('ArrowDown');
  await expect(scenes(page).nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(scenes(page).nth(1)).toBeFocused();
  await page.keyboard.press('Shift+F10');
  await expect(page.getByRole('menu', { name: 'By month' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(scenes(page).nth(1)).toBeFocused();
  await page.keyboard.press('Delete');
  await expect(scenes(page)).toHaveCount(2);
  await expect(scenes(page).and(page.locator('[aria-selected="true"]'))).toBeFocused();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(scenes(page)).toHaveCount(3);
  await expect(scenes(page).and(page.locator('[aria-selected="true"]'))).toBeFocused();
});

test('the list of scenes follows a scene that the keys move', async ({ page, engine }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.goto(engine.url);
  await scenes(page).first().click();
  const chosen = scenes(page).and(page.locator('[aria-selected="true"]'));
  const name = (await chosen.getAttribute('aria-label')) ?? '';
  await page.keyboard.press('Alt+ArrowDown');
  await page.keyboard.press('Alt+ArrowDown');
  await expect(scenes(page).nth(2)).toHaveAttribute('aria-selected', 'true');
  expect((await chosen.getAttribute('aria-label')) ?? '').toBe(name);
  await expect(chosen).toBeFocused();
  await expect(chosen).toBeInViewport({ ratio: 0.99 });
  await page.keyboard.press('Alt+ArrowUp');
  await page.keyboard.press('Alt+ArrowUp');
  await expect(scenes(page).first()).toHaveAttribute('aria-selected', 'true');
  await expect(chosen).toBeInViewport({ ratio: 0.99 });
});

test('escape closes a list in a dialog, and then the dialog', async ({ page, engine }) => {
  await open(page, engine);
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Choose a format and size' }).click();
  const dialog = page.getByRole('dialog', { name: 'Export' });
  const shape = dialog.getByRole('combobox', { name: 'Shape' });
  await shape.click();
  await expect(shape.getByRole('option').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(shape.getByRole('option').first()).toBeHidden();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('a page that is loaded again is at the same scene', async ({ page, engine }) => {
  await open(page, engine);
  await scenes(page).nth(2).click();
  await expect(scenes(page).nth(2)).toHaveAttribute('aria-selected', 'true');
  await page.reload();
  await expect(scenes(page).nth(2)).toHaveAttribute('aria-selected', 'true');
});

test('a new thing goes beside what only comes later', async ({ page, engine }) => {
  await open(page, engine);
  await page.getByRole('slider', { name: 'Time in the scene' }).press('Home');
  const there = await scene(page)
    .locator('.scene[data-shown] [data-dc-id]')
    .evaluateAll((all) => all.length);
  expect(there).toBeGreaterThan(1);
  await page.getByRole('button', { name: 'Insert' }).click();
  await page.getByRole('menuitem', { name: 'Heading' }).click();
  await expect(scene(page).locator('.typing')).toBeVisible();
  await page.keyboard.type('Beside');
  await page.keyboard.press('Escape');
  await page.getByRole('slider', { name: 'Time in the scene' }).press('End');
  await expect(
    scene(page).locator('.scene[data-shown] text').filter({ hasText: 'Beside' }),
  ).toBeVisible();
  const boxes = await scene(page)
    .locator('.scene[data-shown] text')
    .evaluateAll((all) =>
      all.map((e) => ({ said: e.textContent, ...e.getBoundingClientRect().toJSON() })),
    );
  const mine = boxes.find((b) => b.said === 'Beside')!;
  const over = boxes.filter(
    (b) =>
      b !== mine &&
      b.top < mine.bottom &&
      mine.top < b.bottom &&
      b.left < mine.right &&
      mine.left < b.right,
  );
  expect(over).toEqual([]);
});

test('each dialog has its buttons in reach at 200%', async ({ page, engine }) => {
  // A sentence that goes before it can be read is said before an export.
  await engine.call('set_timing', {
    path: CLIP,
    scene: 'the-wait',
    tracks: { sentence: { enter: { at: 2.5 } } },
    mode: 'direct',
  });
  await page.goto(engine.url);
  await page.setViewportSize({ width: 720, height: 450 });
  await expect(page.getByRole('button', { name: 'Export', exact: true })).toBeVisible();
  for (const [command, button] of [
    ['Choose a format and size', 'Export'],
    ['Publish the clip', /^Publish version/],
    ['Record screen or camera', /./],
  ] as const) {
    await page.keyboard.press('ControlOrMeta+K');
    await page.locator('.dc-command-input').fill(command);
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    const last = dialog.getByRole('button', { name: button }).last();
    await expect(last).toBeVisible();
    if (button === 'Export')
      await expect(dialog.getByText('Worth a look first')).toBeVisible({ timeout: 15_000 });
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport({ ratio: 0.95 });
    await sound(page);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  }
});

test('a menu scrolls to its last row in a low window', async ({ page, engine }) => {
  await page.goto(engine.url);
  await page.setViewportSize({ width: 720, height: 450 });
  await page.getByRole('button', { name: 'Insert' }).click();
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('End');
  const last = page.getByRole('menuitem', { name: 'Add a scene' });
  await expect(last).toBeInViewport({ ratio: 0.95 });
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 360, height: 225 });
  await page.locator('.mc-span').first().click({ button: 'right' });
  await page.keyboard.press('End');
  await expect(page.getByRole('menuitem').last()).toBeInViewport({ ratio: 0.95 });
});
