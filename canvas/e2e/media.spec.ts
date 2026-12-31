import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { CLIP, expect, test, type Engine } from './engine';

const preview = (page: Page) => page.frameLocator('iframe[title="Preview"]');
const shown = (page: Page) => preview(page).locator('.scene[data-shown]');
const scenes = (page: Page) => page.getByRole('listbox', { name: 'Scenes' }).getByRole('option');
const pieces = (page: Page) => page.locator('.mc-piece');
interface Piece {
  src: string;
  at: number;
  in?: number;
  out: number;
  muted?: boolean;
}
const film = (engine: Engine, scene: string, element: string) =>
  (
    JSON.parse(engine.file(`scenes/${scene}.timeline.json`)) as {
      tracks: Record<string, { film: Piece[] }>;
    }
  ).tracks[element]!.film;

/** Making the preview's copy of a video takes a moment. */
const COPIED = { timeout: 20_000 };

/** Six seconds: red, green and blue, two each, with a tone. */
function record(engine: Engine): string {
  const folder = join(engine.root, 'from-my-phone');
  mkdirSync(folder, { recursive: true });
  const file = join(folder, 'Desk tour.mp4');
  const colors = ['red', 'lime', 'blue'].flatMap((c) => [
    ...['-f', 'lavfi', '-i', `color=${c}:s=320x180:r=25:d=2`],
  ]);
  execFileSync('ffmpeg', [
    ...['-v', 'error', ...colors, '-f', 'lavfi', '-i', 'sine=d=6'],
    ...['-filter_complex', '[0][1][2]concat=n=3[v]', '-map', '[v]', '-map', '3:a'],
    ...['-pix_fmt', 'yuv420p', file],
  ]);
  return file;
}

async function addVideo(page: Page, engine: Engine) {
  const file = record(engine);
  await page.goto(engine.url);
  await expect(scenes(page)).toHaveCount(3);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Add a video or photo' }).click();
  await (await chooser).setFiles(file);
  await expect(scenes(page)).toHaveCount(4, COPIED);
  await expect(shown(page).locator('video')).toBeVisible(COPIED);
  return file;
}

/** Drop a file on a part of the page. */
async function drop(
  page: Page,
  on: string,
  file: string,
  name: string,
  type: string,
  at: { clientX?: number; clientY?: number } = {},
) {
  const data = await page.evaluateHandle(
    ([bytes, name, type]) => {
      const transfer = new DataTransfer();
      const all = Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0));
      transfer.items.add(new File([all], name, { type }));
      return transfer;
    },
    [readFileSync(file).toString('base64'), name, type] as const,
  );
  await page.dispatchEvent(on, 'dragover', { dataTransfer: data });
  await expect(page.locator('.mc-drop')).toBeVisible();
  await page.dispatchEvent(on, 'drop', { dataTransfer: data, ...at });
  await expect(page.locator('.mc-drop')).toBeHidden();
}

/** The color in the middle of the video that shows. */
const color = (page: Page) =>
  shown(page)
    .locator('video')
    .evaluate((video: HTMLVideoElement) => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const draw = canvas.getContext('2d')!;
      draw.drawImage(video, 0, 0, 1, 1);
      const [r, g, b] = draw.getImageData(0, 0, 1, 1).data as unknown as [number, number, number];
      return r > 150 ? 'red' : g > 150 ? 'green' : b > 150 ? 'blue' : 'none';
    });

test('a video gets a scene, and is split, trimmed and muted without changing its file', async ({
  page,
  engine,
}) => {
  const original = readFileSync(await addVideo(page, engine));
  const mine = page.getByRole('option', { name: /Desk tour/ });
  await expect(mine).toContainText('6 s');
  await expect(mine).toHaveAttribute('aria-selected', 'true');
  await expect(pieces(page)).toHaveCount(1);

  // Every moment of the scene shows the same one of the video.
  const ruler = page.getByRole('slider', { name: 'Time in the scene' });
  const box = (await ruler.boundingBox())!;
  const to = (seconds: number) =>
    page.mouse.click(box.x + (box.width * seconds) / 6, box.y + box.height / 2);
  for (const [at, is] of [
    [1, 'red'],
    [3, 'green'],
    [5, 'blue'],
  ] as const) {
    await to(at);
    await expect.poll(() => color(page), COPIED).toBe(is);
  }

  // Out with the green part.
  await to(2);
  await page.keyboard.press('s');
  await expect(pieces(page)).toHaveCount(2);
  await to(4);
  await page.keyboard.press('s');
  await expect(pieces(page)).toHaveCount(3);
  await pieces(page).nth(1).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete this part of the video' }).click();
  await expect(pieces(page)).toHaveCount(2);
  await pieces(page).nth(1).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Close the gap before this part' }).click();
  const src = 'media/Desk-tour.mp4';
  await expect
    .poll(() => film(engine, 'desk-tour', 'desk-tour'))
    .toEqual([
      { src, at: 0, out: 2 },
      { src, at: 2, in: 4, out: 6 },
    ]);
  await to(3);
  await expect.poll(() => color(page)).toBe('blue');

  // Trim its end by dragging, then its sound off, then the scene to its length.
  const second = (await pieces(page).nth(1).boundingBox())!;
  await page.mouse.move(second.x + second.width - 3, second.y + 6);
  await page.mouse.down();
  await page.keyboard.down('Alt');
  await page.mouse.move(second.x + second.width / 2, second.y + 6, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect.poll(() => film(engine, 'desk-tour', 'desk-tour')[1]!.out).toBeCloseTo(5, 0);
  await page.getByRole('switch', { name: 'Sound of the video' }).click();
  await expect.poll(() => film(engine, 'desk-tour', 'desk-tour')[1]!.muted).toBe(true);
  await expect(page.locator('.mc-piece[data-silent]')).toHaveCount(1);
  await page.getByRole('button', { name: /^Make the scene/ }).click();
  await expect(mine).toContainText(/3(\.\d+)? s/);

  // All of it can be taken back, and the file is as it was.
  await page.keyboard.press('ControlOrMeta+z');
  await expect(mine).toContainText('6 s');
  expect(readFileSync(join(engine.root, CLIP, src)).equals(original)).toBe(true);
});

test('a photo dropped on the scene goes into it, and can be placed', async ({ page, engine }) => {
  await page.goto(engine.url);
  await expect(shown(page).locator('[data-dc-id="number"]')).toBeVisible();
  const file = join(engine.root, 'team.png');
  execFileSync('ffmpeg', [
    ...['-v', 'error', '-f', 'lavfi', '-i', 'color=orange:s=600x400', '-frames:v', '1', file],
  ]);
  await drop(page, '.mc-overlay', file, 'Our team.png', 'image/png');
  await expect(shown(page).locator('image[data-dc-id="our-team"]')).toBeVisible(COPIED);
  await expect(scenes(page)).toHaveCount(3);
  await page.getByRole('combobox', { name: 'Where it is' }).selectOption('right');
  await expect
    .poll(() => engine.file('scenes/the-wait.tsx'))
    .toMatch(/data-dc-id="our-team"[^>]*x=\{960\}[^>]*width=\{960\}/s);
  // A side crops it: what is left fills the box.
  const side = (await page.locator('.mc-handle[data-side="w"]').boundingBox())!;
  const at = [side.x + side.width / 2, side.y + side.height / 2] as const;
  await page.mouse.move(...at);
  await page.mouse.down();
  await page.mouse.move(at[0] + 60, at[1], { steps: 3 });
  await expect(shown(page).locator('image[data-dc-id="our-team"]')).toHaveAttribute(
    'preserveAspectRatio',
    'xMidYMid slice',
  );
  await page.mouse.up();
  await expect
    .poll(() => /our-team"[^>]*/.exec(engine.file('scenes/the-wait.tsx'))![0])
    .toMatch(/ width=\{[5-8]\d\d\}/);
  await page.getByRole('combobox', { name: 'Which part shows' }).selectOption('end');
  await expect.poll(() => engine.file('scenes/the-wait.tsx')).toContain('xMaxYMax slice');
  // Elsewhere on the page, it makes a scene.
  await drop(page, '.mc-scenes', file, 'Our team.png', 'image/png');
  await expect(scenes(page)).toHaveCount(4, COPIED);
  await expect(shown(page).locator('image[data-dc-id="our-team"]')).toBeVisible();
});

test('the side of a tall photo takes off as much as it is pulled', async ({ page, engine }) => {
  await page.goto(engine.url);
  await expect(shown(page).locator('[data-dc-id="number"]')).toBeVisible();
  const file = join(engine.root, 'tall.png');
  execFileSync('ffmpeg', [
    ...['-v', 'error', '-f', 'lavfi', '-i', 'color=orange:s=300x600', '-frames:v', '1', file],
  ]);
  // It makes a scene, and shows as a whole in the middle.
  await drop(page, '.mc-scenes', file, 'Tall.png', 'image/png');
  const photo = shown(page).locator('image[data-dc-id="tall"]');
  await expect(photo).toBeVisible(COPIED);
  await expect(photo).toHaveAttribute('preserveAspectRatio', 'xMidYMid meet');
  const frame = (await page.locator('#mc-frame').boundingBox())!;
  await page.mouse.click(frame.x + frame.width / 2, frame.y + frame.height / 2);
  const outline = page.locator('.mc-outline[data-kind="picked"]');
  // The outline is around the photo, and not around the free room beside it.
  await expect
    .poll(async () => (await outline.boundingBox())!.width / frame.height)
    .toBeCloseTo(0.5, 1);
  const side = (await page.locator('.mc-handle[data-side="e"]').boundingBox())!;
  const at = [side.x + side.width / 2, side.y + side.height / 2] as const;
  await page.mouse.move(...at);
  await page.mouse.down();
  await page.mouse.move(at[0] - 15, at[1], { steps: 3 });
  await page.mouse.up();
  await expect(photo).toHaveAttribute('preserveAspectRatio', 'xMidYMid slice');
  const scale = 1080 / frame.height;
  await expect
    .poll(async () => Number(await photo.getAttribute('width')))
    .toBeLessThan(540 - 10 * scale);
  expect(Number(await photo.getAttribute('width'))).toBeGreaterThan(540 - 30 * scale);
  expect(Number(await photo.getAttribute('height'))).toBeCloseTo(1080, -1);
});

test('says in words why a file cannot be used', async ({ page, engine, told }) => {
  told.expected = /422/;
  await page.goto(engine.url);
  await expect(scenes(page)).toHaveCount(3);
  const file = join(engine.root, CLIP, 'script.md');
  await drop(page, '.mc-scenes', file, 'notes.pdf', 'application/pdf');
  await expect(page.locator('.mc-notice[data-problem]')).toContainText('notes.pdf');
  await expect(scenes(page)).toHaveCount(3);
});

test('captions are typed, checked, brought in and shown', async ({ page, engine }) => {
  await page.goto(engine.url);
  await expect(shown(page).locator('[data-dc-id="number"]')).toBeVisible();
  // The example has captions, but none in this scene.
  await expect(shown(page).getByText('fifteen days for access.')).toBeVisible();
  await scenes(page).nth(1).click();
  await expect(shown(page).locator('[data-dc-id="title"]')).toBeVisible();
  const list = page.getByRole('list', { name: 'Captions of this scene' });
  await page.getByRole('slider', { name: 'Time in the scene' }).press('Home');
  await page.keyboard.press('Shift+C');
  const first = page.getByRole('textbox', { name: 'Caption 1', exact: true });
  await expect(first).toBeFocused();
  await page.keyboard.type('Fifteen days is a long time.');
  await page.keyboard.press('Enter');
  await expect(shown(page).getByText('Fifteen days is a long time.')).toBeVisible();
  await expect(() =>
    expect(engine.file('captions/en.json')).toContain('Fifteen days is a long time'),
  ).toPass(COPIED);

  // What Claude writes waits for a person to check it.
  await engine.call('set_captions', {
    path: CLIP,
    mode: 'direct',
    scene: 'by-month',
    cues: [
      { at: 0, until: 2, text: 'Fifteen days.' },
      { at: 2, until: 4, text: 'For one login.' },
    ],
  });
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await expect(page.getByText('2 to check')).toBeVisible();
  await page.getByRole('button', { name: 'Caption 1 looks right' }).click();
  await expect.poll(() => engine.file('captions/en.json').match(/"check"/g)?.length).toBe(1);

  // Dragged on the timeline.
  const bar = page.locator('.mc-cue').nth(1);
  const box = (await bar.boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + 8);
  await page.mouse.down();
  await page.keyboard.down('Alt');
  await page.mouse.move(box.x + 2 + box.width / 2, box.y + 8, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect
    .poll(() => engine.file('captions/en.json'))
    .toMatch(/"at":(2\.9|3|3\.0)\d*,"until":4/);

  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'More for captions' }).click();
  await page.getByRole('menuitem', { name: 'Bring in an SRT or VTT file' }).click();
  await (
    await chooser
  ).setFiles({
    name: 'launch.srt',
    mimeType: 'text/plain',
    buffer: Buffer.from(
      '1\n00:00:05,000 --> 00:00:07,000\nFrom a file\n\n2\n00:00:11,000 --> 00:00:12,000\nIn the next scene\n',
    ),
  });
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(page.getByText(/^2 captions in English/)).toBeVisible();
  await scenes(page).nth(2).click();
  await expect(page.getByRole('textbox', { name: 'Caption 1', exact: true })).toHaveValue(
    'In the next scene',
  );
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: 'More for captions' }).click();
  await page.getByRole('menuitem', { name: 'Save as VTT' }).click();
  expect((await saved).suggestedFilename()).toBe('quick-access.vtt');
  // Until it is gone, the menu has the keys.
  await expect(page.getByRole('menu')).toHaveCount(0);

  // The script has them too, under what is said.
  await page.keyboard.press('Alt+5');
  const ask = page.locator('.mc-said').nth(2);
  await expect(ask.getByRole('textbox', { name: 'Caption 1', exact: true })).toHaveValue(
    'In the next scene',
  );
});

test('a video that fills the frame is picked on the scene, and its bar shows frames', async ({
  page,
  engine,
}) => {
  await addVideo(page, engine);
  await page.keyboard.press('Escape');
  await page.locator('.mc-overlay').click();
  await expect(page.getByRole('group', { name: 'Video' })).toBeVisible();
  await expect(page.locator('.mc-reel')).toBeVisible(COPIED);
});

test('a photo lands where it is dropped', async ({ page, engine }) => {
  await page.goto(engine.url);
  await expect(shown(page).locator('[data-dc-id="number"]')).toBeVisible();
  const file = join(engine.root, 'team.png');
  execFileSync('ffmpeg', [
    ...['-v', 'error', '-f', 'lavfi', '-i', 'color=orange:s=600x400', '-frames:v', '1', file],
  ]);
  const frame = (await page.locator('.mc-overlay').boundingBox())!;
  const at = { clientX: frame.x + frame.width * 0.95, clientY: frame.y + frame.height * 0.9 };
  await drop(page, '.mc-overlay', file, 'Our team.png', 'image/png', at);
  // As near to that corner as all of it fits.
  await expect
    .poll(() => engine.file('scenes/the-wait.tsx'), COPIED)
    .toMatch(/data-dc-id="our-team"[^>]*x=\{786\} y=\{324\} width=\{1134\} height=\{756\}/s);
});

test('a caption on the timeline has its own menu, and is pasted at its length', async ({
  page,
  engine,
}) => {
  await page.goto(engine.url);
  await scenes(page).nth(2).click();
  await page.locator('.mc-overlay').waitFor();
  const bar = page.getByRole('button', { name: /^Caption: / }).first();
  const long = (await bar.boundingBox())!.width;
  const menu = page.getByRole('menu');
  // From nothing picked, and again once it is picked.
  for (let n = 0; n < 2; n++) {
    await bar.click({ button: 'right' });
    await expect(menu.getByRole('menuitem', { name: 'Edit words' })).toHaveCount(1);
    await expect(menu.getByRole('menuitem', { name: 'Delete scene' })).toHaveCount(0);
    await expect(menu.getByRole('menuitem', { name: 'Order' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
  }
  await bar.click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Cut' }).click();
  await expect(bar).toHaveCount(0);
  await page.getByRole('slider', { name: 'Time in the scene' }).press('Home');
  await page.keyboard.press('ControlOrMeta+v');
  await expect(bar).toBeVisible();
  expect(Math.abs((await bar.boundingBox())!.width - long)).toBeLessThan(2);
  // The button between two scenes shows its transitions there too.
  await page
    .getByRole('button', { name: /begins: / })
    .first()
    .click({ button: 'right' });
  await expect(menu.getByRole('menuitemcheckbox', { name: 'Crossfade' })).toBeVisible();
});

test('captions are picked on the scene and get another look', async ({ page, engine }) => {
  await page.goto(engine.url);
  await scenes(page).nth(1).click();
  await expect(shown(page).locator('[data-dc-id="title"]')).toBeVisible();
  await page.getByRole('slider', { name: 'Time in the scene' }).press('Home');
  await page.getByRole('button', { name: 'Add a caption' }).click();
  await page.keyboard.type('Look here');
  // The words show while they are typed.
  const caption = shown(page).locator('[data-caption]');
  await expect(caption).toContainText('Look here');
  await page.keyboard.press('Escape');
  await expect(caption).toContainText('Look here');
  const low = (await caption.boundingBox())!;
  await page.getByRole('combobox', { name: 'Place of all captions' }).selectOption('top');
  await page.getByRole('combobox', { name: 'Size of all captions' }).selectOption('large');
  await expect.poll(async () => (await caption.boundingBox())!.y).toBeLessThan(low.y - 100);
  await expect
    .poll(() => (JSON.parse(engine.file('clip.json')) as { captionLook?: object }).captionLook)
    .toEqual({ place: 'top', size: 'large' });
  const now = (await caption.boundingBox())!;
  await page.mouse.dblclick(now.x + now.width / 2, now.y + now.height / 2);
  await expect(page.getByRole('textbox', { name: 'Caption 1', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  // One more goes before the first when only there is room, and takes the keys too.
  const add = page.getByRole('button', { name: 'Add a caption' });
  await page.getByRole('slider', { name: 'Time in the scene' }).press('End');
  await add.click();
  await page.keyboard.type('At the end');
  await page.keyboard.press('Escape');
  await add.click();
  await page.keyboard.type('Two more days');
  await expect(page.getByRole('textbox', { name: 'Caption 2', exact: true })).toHaveValue(
    'Two more days',
  );
});

test('the last color stays when an earlier one is answered late', async ({ page, engine }) => {
  await addVideo(page, engine);
  let late = 0;
  await page.route('**/api/motion/edit*', async (route) => {
    // Only the first time, so that it is worked out again on the color after it.
    if (route.request().postData()?.includes('#222222') && !late++)
      await new Promise((done) => setTimeout(done, 1000));
    await route.continue();
  });
  await page.getByRole('button', { name: /^Background: / }).click();
  const other = page.getByRole('textbox', { name: 'Background: another color' });
  for (const one of ['#222222', '#654321']) await other.fill(one);
  // The scene is new, so its file can still be on its way.
  await expect(() =>
    expect(engine.file('scenes/desk-tour.tsx')).toContain('fill="#654321"'),
  ).toPass({ timeout: 15_000 });
  // Long enough for the one that was late to be written after it.
  await page.waitForTimeout(2000);
  expect(late).toBeGreaterThan(0);
  expect(engine.file('scenes/desk-tour.tsx')).toContain('fill="#654321"');
  // Undo waits for what was asked before it, and takes that back.
  late = 0;
  for (const one of ['#222222', '#abcdef']) await other.fill(one);
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => late).toBeGreaterThan(0);
  await page.waitForTimeout(3000);
  expect(engine.file('scenes/desk-tour.tsx')).not.toContain('fill="#abcdef"');
  // What is asked for after an undo stays.
  await page.getByRole('button', { name: /^Background: / }).click();
  late = 0;
  await other.fill('#222222');
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(other).toHaveCount(0);
  await page.getByRole('button', { name: /^Background: / }).click();
  await other.fill('#fedcba');
  // Pictures of scenes can be asked for before it.
  await expect
    .poll(() => engine.file('scenes/desk-tour.tsx'), { timeout: 20_000 })
    .toContain('fill="#fedcba"');
  await page.waitForTimeout(1000);
  expect(late).toBeGreaterThan(0);
  expect(engine.file('scenes/desk-tour.tsx')).toContain('fill="#fedcba"');
});

test('what is behind a photo or a video has a color', async ({ page, engine }) => {
  await addVideo(page, engine);
  const color = page.getByRole('button', { name: /^Background: / });
  await color.click();
  await page.getByRole('textbox', { name: 'Background: another color' }).fill('#123456');
  await expect(() =>
    expect(engine.file('scenes/desk-tour.tsx')).toContain('fill="#123456"'),
  ).toPass({ timeout: 15_000 });
  await page.keyboard.press('Escape');
  // Also in a scene that was made without one.
  const bare = engine.file('scenes/desk-tour.tsx').replace(/ *<rect[^>]*\/>\n/, '');
  engine.put('scenes/desk-tour.tsx', bare);
  await expect(page.getByRole('button', { name: 'Background: #123456' })).toHaveCount(0);
  await color.click();
  const other = page.getByRole('textbox', { name: 'Background: another color' });
  // Several, before the code has a place for the first.
  for (const one of ['#111111', '#222222', '#654321']) await other.fill(one);
  await expect
    .poll(() => engine.file('scenes/desk-tour.tsx'))
    .toMatch(/<rect data-dc-id="background"[^>]*fill="#654321"[^>]*\/>\s*<Film/);
  expect(engine.file('scenes/desk-tour.tsx').match(/data-dc-id="background/g)).toHaveLength(1);
  // The last one stays, also for someone who goes on to another scene right away.
  engine.put('scenes/desk-tour.tsx', bare);
  await expect(page.getByRole('button', { name: 'Background: #654321' })).toHaveCount(0);
  for (const one of ['#111111', '#abcdef']) await other.fill(one);
  await page.keyboard.press('Escape');
  await page
    .getByRole('listbox', { name: 'Scenes' })
    .getByRole('option')
    .first()
    .click({ delay: 0 });
  await expect
    .poll(() => engine.file('scenes/desk-tour.tsx'), { timeout: 10_000 })
    .toMatch(/<rect data-dc-id="background[^>]*fill="#abcdef"/);
});
