// What a person does first: words, charts and music in a clip that has nothing yet.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { sound } from './axe';
import { STOPPED, expect, test, type Engine } from './engine';

const scene = (page: Page) => page.frameLocator('iframe[title="Preview"]');
const file = (engine: Engine, name: string) => {
  const at = join(engine.root, 'clips/first', name);
  return existsSync(at) ? readFileSync(at, 'utf8') : '';
};
const code = (engine: Engine) => file(engine, 'scenes/scene-1.tsx');
const put = async (page: Page, name: string) => {
  await page.getByRole('button', { name: 'Insert' }).click();
  await page.getByRole('menuitem', { name, exact: true }).first().click();
};
const leave = async (page: Page) => {
  await page.keyboard.press('Escape');
  await expect(scene(page).locator('.typing')).toHaveCount(0);
};

test.beforeEach(async ({ page, engine }) => {
  await engine.call('new_clip', { path: 'clips/first', title: 'First' });
  await page.goto(engine.url.replace('quick-access', 'first'));
  await page.getByRole('button', { name: 'Add a scene' }).last().click();
  await expect(page.getByRole('textbox', { name: 'Name of scene 1' })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Scenes', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Insert' })).toBeEnabled();
});

test('words are typed at once in a scene that is new', async ({ page, engine }) => {
  await put(page, 'Heading');
  await expect(page.getByRole('menu')).toHaveCount(0);
  // Without waiting for the field: the first letters are kept.
  await page.keyboard.type('Ten steps');
  await expect(scene(page).locator('.typing')).toBeFocused();
  await page.keyboard.type(' to start');
  await leave(page);
  await expect.poll(() => code(engine)).toContain('>Ten steps to start</text>');
  await expect(scene(page).getByText('Ten steps to start')).toBeVisible();
});

test('a text has several lines, and can have fewer again', async ({ page, engine }) => {
  await put(page, 'Heading');
  await expect(scene(page).locator('.typing')).toBeFocused();
  await page.keyboard.type('First line');
  await page.keyboard.press('Enter');
  await page.keyboard.type('second line');
  await leave(page);
  await expect.poll(() => code(engine)).toMatch(/<tspan x=\{\d+\} dy="1.2em">\s*second line/);
  await sound(page);
  const words = page.getByRole('textbox', { name: 'Words', exact: true });
  await expect(words).toHaveValue('First line\nsecond line');
  await words.fill('One line');
  await page.locator('.mc-overlay').focus();
  await expect.poll(() => code(engine)).not.toContain('tspan');
  expect(code(engine)).toContain('>One line</text>');
});

test('a text has a width that its lines are broken at', async ({ page, engine }) => {
  await put(page, 'Heading');
  await expect(scene(page).locator('.typing')).toBeFocused();
  await page.keyboard.type('Six words that go on a line');
  await leave(page);
  const lines = () => (code(engine).match(/data-soft="true"/g) ?? []).length;
  expect(lines()).toBe(0);
  const pull = async (side: 'e' | 'w', by: number) => {
    const box = (await page.locator(`.mc-handle[data-side="${side}"]`).boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + by / 3, y, { steps: 3 });
    await page.mouse.move(x + by, y, { steps: 3 });
    await page.waitForTimeout(150);
    await page.mouse.up();
  };
  await pull('e', -200);
  await expect.poll(lines).toBeGreaterThan(0);
  // Wider by its other side, it has fewer lines and another place.
  await page.waitForTimeout(300);
  await pull('w', -260);
  await expect.poll(lines).toBe(0);
  await page.waitForTimeout(300);
  await pull('e', -260);
  // A drag that ends beyond the scene selects none of the page.
  expect(await page.evaluate(() => String(getSelection()))).toBe('');
  await expect.poll(lines).toBeGreaterThan(0);
  expect(code(engine)).toMatch(/data-wrap=\{\d+\}/);
  // The letters stay as large as they are, and other words are broken at the same width.
  expect(code(engine)).toContain('fontSize={96}');
  const words = page.getByRole('textbox', { name: 'Words', exact: true });
  await expect(words).toHaveValue('Six words that go on a line');
  await words.fill('Two');
  await page.locator('.mc-overlay').focus();
  await expect.poll(lines).toBe(0);
  expect(code(engine)).toContain('data-wrap');
});

test('undo works from a number that was typed', async ({ page, engine }) => {
  await put(page, 'Heading');
  await expect(scene(page).locator('.typing')).toBeFocused();
  await page.keyboard.type('Large');
  await leave(page);
  const size = page.getByRole('textbox', { name: 'Size of the letters, pixels' });
  await size.fill('140');
  await size.press('Enter');
  await expect.poll(() => code(engine)).toContain('fontSize={140}');
  await expect(size).toBeFocused();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => code(engine)).toContain('fontSize={96}');
});

test('a size goes to what was picked when it was typed', async ({ page, engine }) => {
  await put(page, 'Heading');
  await expect(scene(page).locator('.typing')).toBeFocused();
  await page.keyboard.type('Large');
  await leave(page);
  await page.getByRole('textbox', { name: 'Size of the letters, pixels' }).fill('140');
  const paper = (await page.locator('.mc-overlay').boundingBox())!;
  await page.mouse.click(paper.x + 8, paper.y + 8);
  await expect.poll(() => code(engine)).toContain('fontSize={140}');
});

test('a pause before the end of typing changes no line', async ({ page, engine }) => {
  await put(page, 'Heading');
  await expect(scene(page).locator('.typing')).toBeFocused();
  await page.keyboard.type('Sign-ups doubled in');
  await expect.poll(() => code(engine)).toContain('doubled in');
  // The scene is drawn anew with these words, and the field goes on.
  await page.waitForTimeout(600);
  await page.keyboard.type(' September');
  await leave(page);
  await expect.poll(() => code(engine)).toContain('>Sign-ups doubled in September</text>');
  await page.waitForTimeout(500);
  expect(code(engine)).toContain('>Sign-ups doubled in September</text>');
});

test('a field that is done gives the keys back to the scene', async ({ page, engine }) => {
  await put(page, 'Heading');
  await expect(scene(page).locator('.typing')).toBeFocused();
  await page.keyboard.type('Keys');
  await leave(page);
  const bar = page.locator('.mc-beside');
  const size = bar.getByRole('textbox', { name: 'Size of the letters' });
  await size.fill('140');
  await size.press('Enter');
  await expect(page.locator('#mc-frame')).toBeFocused();
  await expect.poll(() => code(engine)).toContain('fontSize={140}');
  const bold = bar.getByRole('button', { name: 'Bold' });
  const was = await bold.getAttribute('aria-pressed');
  await page.keyboard.press('ControlOrMeta+b');
  await expect(bold).not.toHaveAttribute('aria-pressed', was!);
  // A menu of the bar keeps them.
  await bar.getByRole('button', { name: /^Color/ }).click();
  const hex = page.getByRole('textbox', { name: 'Color: another color' });
  await hex.fill('#123456');
  await hex.press('Enter');
  await expect.poll(() => code(engine)).toContain('#123456');
  await expect(page.locator('#mc-frame')).not.toBeFocused();
  await page.keyboard.press('Escape');
  const words = page.getByRole('textbox', { name: 'Words', exact: true });
  for (const key of ['Enter', 'Escape']) {
    await words.fill(`Left by ${key}`);
    await words.press(key);
    await expect(page.locator('#mc-frame')).toBeFocused();
    await expect.poll(() => code(engine)).toContain(`>Left by ${key}<`);
  }
});

test('what is picked is as large in a window of any size', async ({ page }) => {
  await put(page, 'Heading');
  await expect(scene(page).locator('.typing')).toBeFocused();
  await page.keyboard.type('The same size');
  await leave(page);
  const sizes = () =>
    Promise.all(
      ['From the left', 'From the top', 'Width', 'Height'].map((name) =>
        page.getByRole('textbox', { name: `${name}, pixels` }).inputValue(),
      ),
    );
  await expect.poll(async () => (await sizes())[2]).not.toBe('');
  const at = page.viewportSize()!;
  const first = await sizes();
  for (const by of [37, 101, 210]) {
    await page.setViewportSize({ width: at.width - by, height: at.height - by });
    await page.waitForTimeout(250);
    expect(await sizes()).toEqual(first);
  }
});

test('what is typed is kept before it is done', async ({ page, engine }) => {
  await put(page, 'Heading');
  await expect(scene(page).locator('.typing')).toBeFocused();
  await page.keyboard.type('Kept words');
  await expect.poll(() => code(engine)).toContain('Kept words');
  await page.reload();
  await expect(scene(page).getByText('Kept words')).toBeVisible();
});

test('a chart is put into a scene that is empty', async ({ page, engine }) => {
  await put(page, 'Bars');
  await expect.poll(() => code(engine)).toContain('rows="bar-chart.csv"');
  await expect(scene(page).getByText('January')).toBeVisible();
});

test('the clip gets another shape, and AI is asked to fit it', async ({ page, engine }) => {
  await put(page, 'Heading');
  await expect(scene(page).locator('.typing')).toBeFocused();
  await leave(page);
  await page.locator('.mc-overlay').press('Escape');
  await page.getByRole('combobox', { name: 'Shape of the clip' }).selectOption('9:16');
  await expect.poll(() => file(engine, 'clip.json')).toMatch(/"width": 1080,\s*"height": 1920/);
  await expect(page.getByRole('textbox', { name: 'Comment', exact: true })).toHaveValue(
    'Fit every scene to the new shape, tall 1080 × 1920',
  );
});

const sounds = (engine: Engine): object[] =>
  (JSON.parse(file(engine, 'clip.json')) as { audio?: object[] }).audio ?? [];

/** A WAV file with a tone. */
const tone = (seconds: number) => {
  const samples = Buffer.alloc(44 + 16000 * seconds);
  samples.write('RIFF', 0);
  samples.writeUInt32LE(samples.length - 8, 4);
  samples.write('WAVEfmt ', 8);
  samples.writeUInt32LE(16, 16);
  samples.writeUInt16LE(1, 20);
  samples.writeUInt16LE(1, 22);
  samples.writeUInt32LE(8000, 24);
  samples.writeUInt32LE(16000, 28);
  samples.writeUInt16LE(2, 32);
  samples.writeUInt16LE(16, 34);
  samples.write('data', 36);
  samples.writeUInt32LE(samples.length - 44, 40);
  for (let i = 44; i < samples.length; i += 2) samples.writeInt16LE(Math.sin(i / 9) * 9000, i);
  return samples;
};

test('a sound file of the person is the music', async ({ page, engine }) => {
  await put(page, 'Heading');
  await expect(scene(page).locator('.typing')).toBeFocused();
  await leave(page);
  const samples = tone(2);
  await page
    .getByLabel('A sound file', { exact: true })
    .first()
    .setInputFiles({ name: 'Our tune.wav', mimeType: 'audio/wav', buffer: samples });
  await expect.poll(() => file(engine, 'clip.json')).toContain('media/our-tune.wav');

  // One piece of music makes way for the next, whatever they are made of.
  await page.getByRole('button', { name: 'Sound', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Change the music' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Calm' }).click();
  await expect.poll(() => sounds(engine)).toMatchObject([{ kind: 'music', preset: 'calm' }]);
  await page
    .getByLabel('A sound file', { exact: true })
    .first()
    .setInputFiles({ name: 'Our tune.wav', mimeType: 'audio/wav', buffer: samples });
  await expect
    .poll(() => sounds(engine))
    .toMatchObject([{ kind: 'media', src: 'media/our-tune.wav' }]);
  expect(sounds(engine)).toHaveLength(1);

  // A short one that is dropped sounds at the playhead, and the music stays.
  const drop = async (name: string, bytes: Buffer) => {
    const data = await page.evaluateHandle(
      ([name, bytes]) => {
        const data = new DataTransfer();
        const all = Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0));
        data.items.add(new File([all], name, { type: 'audio/wav' }));
        return data;
      },
      [name, bytes.toString('base64')] as const,
    );
    for (const type of ['dragenter', 'dragover', 'drop'])
      await page.locator('.mc-overlay').dispatchEvent(type, { dataTransfer: data });
  };
  await drop('Bell.wav', tone(1));
  await expect
    .poll(() => sounds(engine))
    .toMatchObject([
      { kind: 'media', src: 'media/our-tune.wav' },
      { kind: 'media', src: 'media/bell.wav', scene: 'scene-1' },
    ]);
  await drop('Song.wav', tone(12));
  await expect
    .poll(() => sounds(engine))
    .toMatchObject([{ src: 'media/song.wav' }, { src: 'media/bell.wav' }]);
});

test('what is typed is kept, however late the scene is and wherever the person goes', async ({
  page,
  engine,
}) => {
  await page.route('**/api/motion/compile*', async (route) => {
    await new Promise((done) => setTimeout(done, 3000));
    await route.continue().catch(() => {});
  });
  await page.keyboard.press('Escape');
  await page.keyboard.press('t');
  await page.keyboard.type('Said early');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect.poll(() => code(engine), { timeout: 15_000 }).toContain('>Said early</text>');
});

test('Delete right after Duplicate takes away the copy', async ({ page, engine }) => {
  await put(page, 'Box');
  await expect(page.getByRole('toolbar', { name: 'Box' })).toBeVisible();
  await page.locator('.mc-overlay').focus();
  const boxes = () => (code(engine).match(/data-dc-id="box/g) ?? []).length;
  await expect.poll(boxes).toBe(1);
  await page.keyboard.press('Control+d');
  await page.keyboard.press('Delete');
  await page.waitForTimeout(800);
  await expect.poll(boxes).toBe(1);
  await expect(page.getByText('too far')).toHaveCount(0);
});

test('things are found by the words that people use for them', async ({ page }) => {
  await put(page, 'Heading');
  await expect(scene(page).locator('.typing')).toBeFocused();
  await leave(page);
  await page.locator('.mc-overlay').press('Escape');
  for (const [said, field] of [
    ['resize', 'Shape of the clip'],
    ['speed', 'Length of the scene, seconds'],
  ] as const) {
    await page.keyboard.press('ControlOrMeta+k');
    await page.keyboard.type(said);
    await expect(page.getByRole('option').first()).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.getByLabel(field, { exact: true })).toBeFocused();
    await page.locator('.mc-overlay').focus();
  }
});

test('words are kept when the page is left at once', async ({ page, engine }) => {
  await put(page, 'Heading');
  await expect(scene(page).locator('.typing')).toBeFocused();
  // On a slow machine too, where the page is drawn more slowly than letters come.
  const browser = await page.context().newCDPSession(page);
  await browser.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.keyboard.type('Gone at once', { delay: 20 });
  // The page has the last letter by then, and has not put it in the code yet.
  await page.waitForTimeout(100);
  page.on('dialog', (dialog) => void dialog.accept());
  await page.reload();
  await expect.poll(() => code(engine)).toContain('Gone at once');
  await expect(scene(page).getByText('Gone at once')).toBeVisible();
});

test('words typed beside the scene show at once, and are kept without leaving the field', async ({
  page,
  engine,
}) => {
  await put(page, 'Heading');
  await expect(scene(page).locator('.typing')).toBeFocused();
  await page.keyboard.type('Before');
  await leave(page);
  await expect.poll(() => code(engine)).toContain('Before');
  const words = page.getByRole('textbox', { name: 'Words', exact: true });
  await words.fill('');
  await words.pressSequentially('After a pause');
  await expect(scene(page).getByText('After a pause')).toBeVisible({ timeout: 500 });
  await expect.poll(() => code(engine)).toContain('After a pause');
  await expect(words).toBeFocused();
  await words.pressSequentially(', and in two lines');
  await words.press('Shift+Enter');
  await words.pressSequentially('gone at once');
  page.on('dialog', (dialog) => void dialog.accept());
  await page.reload();
  await expect.poll(() => code(engine)).toContain('>After a pause, and in two lines<tspan');
  expect(code(engine)).toContain('gone at once');
  await expect(scene(page).getByText('gone at once')).toBeVisible();
});

test('a change that is on its way to the engine is kept when the page closes', async ({
  page,
  engine,
}) => {
  let held = false;
  await page.routeWebSocket(/\/ws/, (page) => {
    const server = page.connectToServer();
    // As if the page was gone before the last of it was sent.
    page.onMessage((message) => {
      if (!held) server.send(message);
    });
  });
  page.on('dialog', (dialog) => void dialog.accept());
  await page.reload();
  await put(page, 'Heading');
  await expect(scene(page).locator('.typing')).toBeFocused();
  await page.keyboard.type('Before');
  await leave(page);
  await expect.poll(() => code(engine)).toContain('Before');
  held = true;
  const edited = page.waitForResponse('**/api/motion/edit*');
  await page.getByRole('textbox', { name: 'Words', exact: true }).fill('After');
  await edited;
  await page.waitForTimeout(500);
  expect(code(engine)).toContain('Before');
  // And more that is in no code yet, which goes on top of that.
  await page.getByRole('textbox', { name: 'Words', exact: true }).pressSequentially(' all');
  await page.goto('about:blank');
  await expect.poll(() => code(engine)).toContain('>After all<');
});

test('words are kept in a scene with very long code when the page closes', async ({
  page,
  engine,
}) => {
  await put(page, 'Heading');
  await expect(scene(page).locator('.typing')).toBeFocused();
  await page.keyboard.type('Before');
  await leave(page);
  await expect.poll(() => code(engine)).toContain('>Before<');
  // Longer than all that a browser sends for a page that is gone.
  const long = `// ${'A long note. '.repeat(6000)}\n${code(engine).replace('>Before<', '>Between<')}`;
  writeFileSync(join(engine.root, 'clips/first/scenes/scene-1.tsx'), long);
  const words = page.getByRole('textbox', { name: 'Words', exact: true });
  await expect(words).toHaveValue('Between');
  page.on('dialog', (dialog) => void dialog.accept());
  // The page is gone before any of it is in the code.
  await page.route('**/api/motion/edit*', () => {});
  await words.pressSequentially(' and after');
  await page.goto('about:blank');
  await expect.poll(() => code(engine)).toContain('>Between and after<');
});

test('other scripts and emoji come from fonts that are in the video too', async ({
  page,
  engine,
}) => {
  await put(page, 'Heading');
  await expect(scene(page).locator('.typing')).toBeFocused();
  await page.keyboard.insertText('今日 👩‍🚀');
  await leave(page);
  await expect.poll(() => code(engine)).toContain('今日');
  const loaded = () =>
    page
      .frames()
      .at(-1)!
      .evaluate(() =>
        [...document.fonts]
          .filter((font) => font.family.includes('Letters') && font.status === 'loaded')
          .map((font) => font.unicodeRange)
          .join(),
      );
  await expect.poll(loaded).toMatch(/U\+4ECA/i);
  await expect.poll(loaded).toMatch(/U\+1F469/i);
  await expect(page.getByText(/will show boxes/)).toHaveCount(0);
});

test('a text that no font of the clip can write is pointed out', async ({ page, engine }) => {
  await put(page, 'Heading');
  await expect(scene(page).locator('.typing')).toBeFocused();
  await page.keyboard.insertText('Hello ᏣᎳ');
  await leave(page);
  await expect.poll(() => code(engine)).toContain('ᏣᎳ');
  // The scene is drawn once for this, which takes a while on a busy machine.
  const warning = page.getByText(/will show boxes in a video for Ꮳ Ꮃ/).first();
  await expect(warning).toBeVisible({ timeout: 15_000 });
});

test('a size that is typed is the size it has, also while it arrives', async ({ page, engine }) => {
  await put(page, 'Circle');
  await expect.poll(() => code(engine)).toContain('<ellipse');
  await page.getByRole('combobox', { name: 'How it arrives' }).selectOption('scale');
  const starts = page.getByRole('textbox', { name: 'Arrives: starts at, seconds' });
  await starts.fill('1');
  await starts.press('Enter');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  const ruler = page.locator('.mc-ruler .mc-line-track');
  const { width } = (await ruler.boundingBox())!;
  await ruler.click({ position: { x: width * 0.27, y: 6 } });
  // What it is halfway is no number to work with, and the panel says why.
  const wide = page.getByRole('textbox', { name: 'Width, pixels' });
  await expect(wide).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Show where it comes to rest' })).toBeVisible();
  await wide.fill('400');
  await wide.press('Enter');
  await expect.poll(() => code(engine)).toContain('rx={200}');
  await expect(wide).toHaveValue('400');
  // Escape leaves the field, and what was typed is not taken.
  await wide.fill('90');
  await wide.press('Escape');
  await expect(wide).not.toBeFocused();
  await expect(wide).toHaveValue('400');
  expect(code(engine)).toContain('rx={200}');
});

test('a size that is typed counts from the size at rest when the scene begins to play', async ({
  page,
  engine,
}) => {
  await put(page, 'Circle');
  await expect.poll(() => code(engine)).toContain('<ellipse');
  await page.getByRole('combobox', { name: 'How it arrives' }).selectOption('scale');
  const play = page.getByRole('button', { name: 'Play', exact: true });
  const wide = page.getByRole('textbox', { name: 'Width, pixels' });
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await expect(play).toBeVisible();
  // Just as it begins to arrive.
  const ruler = page.locator('.mc-ruler .mc-line-track');
  const { width } = (await ruler.boundingBox())!;
  await ruler.click({ position: { x: width * 0.03, y: 6 } });
  await expect(wide).toHaveValue('');
  await wide.fill('400');
  // What was changed plays by itself, also after someone went on to the next field.
  await play.evaluate((button: HTMLElement) => button.click());
  await wide.press('Enter');
  await expect.poll(() => code(engine)).toMatch(/ rx=\{(?!160)/);
  expect(code(engine)).toContain('rx={200}');
  await expect(play).toBeVisible();
});

test('the background has its color beside the scene', async ({ page, engine }) => {
  await put(page, 'Circle');
  await expect.poll(() => code(engine)).toContain('<ellipse');
  await page.locator('#mc-frame').click({ position: { x: 8, y: 8 } });
  await page.getByRole('button', { name: 'Background: Background' }).click();
  await page.getByRole('textbox', { name: 'Background: another color' }).fill('#123456');
  await expect.poll(() => code(engine)).toContain('fill="#123456"');
  await page.getByLabel('None', { exact: true }).click();
  await expect.poll(() => code(engine)).not.toContain('<rect');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Background: None', exact: true })).toBeVisible();
  // Undo brings it back, and picks it.
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByRole('button', { name: 'Fill: #123456' }).first()).toBeVisible();
  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.getByPlaceholder('Search commands and files')).toBeFocused();
  await page.keyboard.type('clear background');
  await page.keyboard.press('Enter');
  await expect(page.getByText('The scene has no background now.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Background: None', exact: true })).toBeVisible();
});

test('a new thing can go over what a list of the scene draws', async ({ page, engine }) => {
  await page.goto(engine.url);
  await page.getByRole('listbox', { name: 'Scenes' }).getByRole('option').first().click();
  const frame = page.frameLocator('iframe[title="Preview"]').locator('.scene[data-shown]');
  await expect(frame.locator('[data-dc-id="day"]').first()).toBeVisible();
  await page.getByRole('button', { name: 'Insert', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Box', exact: true }).click();
  const source = () => engine.file('scenes/the-wait.tsx');
  const over = () => source().indexOf('data-dc-id="box"') > source().indexOf('DAYS.map(');
  await expect.poll(source).toContain('data-dc-id="box"');
  expect(over()).toBe(true);
  // It goes behind them and in front again.
  const press = (keys: string) => page.locator('#mc-frame').press(keys);
  await press('ControlOrMeta+[');
  await expect.poll(over).toBe(false);
  await press('ControlOrMeta+Alt+]');
  await expect.poll(over).toBe(true);
  // A list on the right side gives the keys back with Escape.
  const how = page.getByRole('combobox').first();
  await how.focus();
  await how.press('Escape');
  await expect(page.locator('#mc-frame')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('.mc-outline[data-kind="picked"]')).toHaveCount(0);
});

test('pasted lines stay lines, and a long one is broken', async ({ page, engine, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const paste = async (text: string) => {
    await page.evaluate((words) => navigator.clipboard.writeText(words), text);
    await page.keyboard.press('ControlOrMeta+v');
  };
  await paste('Fast setup\r\nNo code\r\n24/7 help');
  await expect.poll(() => code(engine)).toMatch(/fontSize=\{44\}[^>]*>Fast setup<tspan/);
  expect(code(engine).match(/<tspan/g)).toHaveLength(2);
  expect(code(engine)).not.toContain('data-soft');
  await page.keyboard.press('Delete');
  await expect.poll(() => code(engine)).not.toContain('Fast setup');
  await paste('A small team can publish a clip on the same day that it has the idea. '.repeat(5));
  await expect.poll(() => code(engine)).toMatch(/fontSize=\{44\}[^>]*data-wrap=/);
  expect(code(engine).match(/data-soft/g)!.length).toBeGreaterThan(2);
  await expect(page.getByRole('textbox', { name: 'Words', exact: true })).toHaveValue(
    /same day that it has the idea\. A small team/,
  );
});

test('typed words stay in sight while the canvas is stopped', async ({ page, engine, told }) => {
  told.expected = STOPPED;
  await put(page, 'Heading');
  await expect(scene(page).locator('.typing')).toBeFocused();
  await page.keyboard.type('Before');
  await leave(page);
  await expect.poll(() => code(engine)).toContain('Before');
  await page.keyboard.press('Enter');
  await expect(scene(page).locator('.typing')).toBeFocused();
  await engine.stop();
  await expect(page.getByText('The canvas has stopped')).toBeVisible();
  await page.keyboard.type('One line');
  await page.keyboard.press('Enter');
  await page.keyboard.type('and another');
  await leave(page);
  await expect(page.getByRole('textbox', { name: 'Words', exact: true })).toHaveValue(
    'One line\nand another',
  );
  await expect(scene(page).getByText('and another')).toBeVisible();
});

test('words that the engine refuses do not stay on the scene', async ({ page, told }) => {
  told.expected = /422/;
  await put(page, 'Heading');
  await expect(scene(page).locator('.typing')).toBeFocused();
  await leave(page);
  await page.route('**/api/motion/edit*', (route) =>
    route.fulfill({ status: 422, json: { message: 'The scene has changed.' } }),
  );
  await page.locator('.mc-overlay').press('Enter');
  await expect(scene(page).locator('.typing')).toBeFocused();
  await page.keyboard.type('Other words');
  await leave(page);
  await expect(page.getByText('The scene has changed.')).toBeVisible();
  await expect(scene(page).locator('.scene[data-shown] text')).toHaveText('Heading');
});

test('a long sentence does not push the panel out of the window', async ({ page }) => {
  await put(page, 'Text');
  await expect(scene(page).locator('.typing')).toBeFocused();
  await page.keyboard.type(
    'We moved MORE than 12,000 commuters to work this autumn, and WHY it matters',
  );
  await leave(page);
  const panel = page.locator('.mc-right');
  await expect(panel.getByRole('heading').first()).toContainText('We moved');
  expect(await panel.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
});

test('the first thing of a scene is let go when it is undone, and picked when it is back', async ({
  page,
  engine,
}) => {
  await put(page, 'Box');
  const wide = page.getByRole('textbox', { name: 'Width, pixels' });
  await expect(wide).toHaveValue('480');
  await page.waitForTimeout(900);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByText('Nothing is drawn in this scene yet.')).toBeVisible();
  await expect(wide).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(wide).toHaveValue('480');
  await page.waitForTimeout(200);
  // The keys are the scene's again.
  await expect(page.locator('#mc-frame')).toBeFocused();
  const place = page.getByRole('textbox', { name: 'From the left, pixels' });
  const was = Number(await place.inputValue());
  await expect(page.locator('.mc-handle').first()).toBeAttached();
  await page.waitForTimeout(100);
  await page.keyboard.press('ArrowRight');
  await expect(place).toHaveValue(String(was + 1));
  expect(code(engine)).toContain('<rect');
});
