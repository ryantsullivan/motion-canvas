import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { CLIP, STOPPED, expect, test, type Engine } from './engine';

const show = (page: Page, view: string) =>
  page.getByRole('button', { name: view, exact: true }).click();
const cards = (page: Page) => page.locator('.mc-beat');
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });
interface Scene {
  id: string;
  name: string;
  seconds: number;
  words?: string;
}
const clip = (engine: Engine) =>
  JSON.parse(engine.file('clip.json')) as {
    claim: string;
    brief: { audience?: string; seconds?: number };
    scenes: Scene[];
  };
const ids = (engine: Engine) => clip(engine).scenes.map((s) => s.id);

/** The example, with two more scenes that are not drawn. */
async function board(page: Page, engine: Engine) {
  const add = [
    { id: 'who', name: 'Who waits', seconds: 2, words: 'Everyone.' },
    { id: 'cost', name: 'The cost', seconds: 3, words: 'Three weeks.' },
  ];
  await engine.call('edit_clip', { path: CLIP, add });
  await page.goto(engine.url);
  await show(page, 'Storyboard');
  await expect(cards(page)).toHaveCount(5);
}

test('cards are rewritten, put in order by dragging and by keys, and merged', async ({
  page,
  engine,
}) => {
  await board(page, engine);
  await field(page, 'What scene 1 says').fill('Fifteen days is too long.');
  await field(page, 'Name of scene 2').fill('Month by month');
  await field(page, 'Name of scene 2').press('Enter');
  await field(page, 'Length of scene 2, seconds').fill('5');
  await field(page, 'Length of scene 2, seconds').press('Enter');
  await field(page, 'Who watches').fill('Managers');
  await field(page, 'Who watches').press('Enter');
  await expect.poll(() => clip(engine).brief.audience).toBe('Managers');
  const [first, second] = clip(engine).scenes;
  expect(first!.words).toBe('Fifteen days is too long.');
  expect([second!.name, second!.seconds]).toEqual(['Month by month', 5]);

  const grip = (await cards(page).nth(2).locator('.mc-beat-grip').boundingBox())!;
  const to = (await cards(page).nth(0).boundingBox())!;
  await page.mouse.move(grip.x + 8, grip.y + 8);
  await page.mouse.down();
  await page.mouse.move(to.x + 20, to.y + 60, { steps: 6 });
  await expect(cards(page).nth(0)).toHaveAttribute('data-mark', 'before');
  await page.mouse.up();
  await expect.poll(() => ids(engine)).toEqual(['the-ask', 'the-wait', 'by-month', 'who', 'cost']);

  // What is out of sight comes when the pointer waits at the end of the board, and a drop goes there.
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 700, height: 420 });
  await cards(page).nth(0).scrollIntoViewIfNeeded();
  await expect(cards(page).nth(4)).not.toBeInViewport();
  const held = (await cards(page).nth(0).locator('.mc-beat-grip').boundingBox())!;
  await page.mouse.move(held.x + 8, held.y + 8);
  await page.mouse.down();
  await page.mouse.move(held.x + 30, 410, { steps: 4 });
  await expect(cards(page).nth(4)).toBeInViewport({ ratio: 0.5 });
  await expect(page.locator('.mc-beat[data-mark]')).toBeInViewport();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.locator('.mc-beat[data-mark]')).toHaveCount(0);
  await page.setViewportSize(size);

  await cards(page).nth(0).focus();
  await page.keyboard.press('ArrowRight');
  await expect(cards(page).nth(1)).toBeFocused();
  await page.keyboard.press('Alt+ArrowDown');
  await expect.poll(() => ids(engine)).toEqual(['the-ask', 'by-month', 'the-wait', 'who', 'cost']);

  // Two that are drawn stay two.
  await page.getByRole('button', { name: 'Merge with next' }).nth(0).click();
  await expect(page.getByText(/both have a drawing, so they stay two scenes/)).toBeVisible();
  await expect(cards(page)).toHaveCount(5);
  await page.getByRole('button', { name: 'Merge with next' }).nth(3).click();
  await expect(cards(page)).toHaveCount(4);
  await expect(field(page, 'What scene 4 says')).toHaveValue('Everyone. Three weeks.');
  await expect.poll(() => clip(engine).scenes[3]!.seconds).toBe(5);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cards(page)).toHaveCount(5);
});

test('words on a card are saved while they are typed, and Escape gives a short field back', async ({
  page,
  engine,
}) => {
  await board(page, engine);
  const words = field(page, 'What scene 1 says');
  await words.fill('Fifteen days');
  await expect.poll(() => clip(engine).scenes[0]!.words).toBe('Fifteen days');
  await expect(words).toBeFocused();
  // Someone who never pauses is not left waiting either.
  await words.pressSequentially(' is far too long for anybody at all', { delay: 90 });
  expect(clip(engine).scenes[0]!.words).toContain('Fifteen days is far');
  await words.press('Escape');
  await expect.poll(() => clip(engine).scenes[0]!.words).toMatch(/at all$/);

  const name = field(page, 'Name of scene 2');
  const was = clip(engine).scenes[1]!.name;
  await name.fill('Month');
  await expect.poll(() => clip(engine).scenes[1]!.name).toBe('Month');
  await name.press('Escape');
  await expect(name).toHaveValue(was);
  await expect.poll(() => clip(engine).scenes[1]!.name).toBe(was);

  // A name cannot be empty, and no part of the old one is left in its place.
  await name.press('End');
  await name.press('Backspace');
  await expect.poll(() => clip(engine).scenes[1]!.name).toBe(was.slice(0, -1));
  await name.fill('');
  await name.press('Enter');
  await expect.poll(() => clip(engine).scenes[1]!.name).toBe(was);

  // A number is taken when the field is left, and until then nothing says that it is saved.
  await expect(page.locator('.dc-bar-saved-word')).toHaveText('Saved');
  await field(page, 'Length of scene 2, seconds').fill('7');
  await expect(page.locator('.dc-bar-saved-word')).toHaveText('Saving');
  await page.keyboard.press('Enter');
  await expect(page.locator('.dc-bar-saved-word')).toHaveText('Saved');
});

test('leaving a field keeps what AI wrote after a pause', async ({ page, engine }) => {
  await page.goto(engine.url);
  const scenes = page.getByRole('listbox', { name: 'Scenes' }).getByRole('option');
  await scenes.nth(1).click();
  const name = page.getByRole('textbox', { name: 'Scene name' });
  await name.fill('Mine');
  await expect.poll(() => clip(engine).scenes[1]!.name).toBe('Mine');
  const second = clip(engine).scenes[1]!;
  await engine.call('edit_clip', {
    path: CLIP,
    mode: 'direct',
    change: [{ id: second.id, name: 'Theirs' }],
  });
  await expect(scenes.nth(1)).toContainText('Theirs');
  await name.press('Enter');
  await expect(name).toHaveValue('Theirs');
  await expect.poll(() => clip(engine).scenes[1]!.name).toBe('Theirs');

  // The same in a caption, where a pause does not end what is typed.
  const captions = () => engine.file('captions/en.json');
  await page.getByRole('button', { name: 'Add a caption' }).click();
  const caption = page.getByRole('textbox', { name: 'Caption 1', exact: true });
  await caption.fill('Fifteen');
  await expect.poll(captions).toContain('"Fifteen"');
  await caption.press('End');
  await caption.pressSequentially(' days');
  await caption.press('Enter');
  await expect.poll(captions).toContain('"Fifteen days"');
});

test('a field keeps the keys when the engine goes away', async ({ page, engine, told }) => {
  told.expected = STOPPED;
  await board(page, engine);
  const words = field(page, 'What scene 1 says');
  await words.focus();
  await engine.stop();
  await expect(page.getByText('The canvas has stopped.')).toBeVisible();
  await expect(words).toBeFocused();
  await expect(words).not.toBeEditable();
  await expect(field(page, 'What scene 2 says')).toBeDisabled();
});

test('a card is added with its name ready, and has the menu of a scene', async ({
  page,
  engine,
}) => {
  await board(page, engine);
  await page.getByRole('button', { name: 'Add a scene' }).click();
  await expect(field(page, 'Name of scene 6')).toBeFocused();
  await page.keyboard.type('The end');
  await page.keyboard.press('Enter');
  await expect(cards(page).nth(5)).toBeFocused();
  await expect.poll(() => clip(engine).scenes[5]?.name).toBe('The end');
  await cards(page).nth(3).locator('.mc-beat-picture').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete scene' }).click();
  await expect.poll(() => ids(engine)).not.toContain('who');
});

test('Delete on a card removes it, and on a button or in a menu nothing happens to it', async ({
  page,
  engine,
}) => {
  await board(page, engine);
  await cards(page).nth(3).focus();
  await page.getByRole('button', { name: 'Merge with next' }).nth(3).focus();
  await page.keyboard.press('Delete');
  await expect(cards(page)).toHaveCount(5);

  // A press in the menu that moves a little does not drag the card under it.
  await cards(page).nth(3).getByRole('button', { name: /^More/ }).click();
  const item = (await page.getByRole('menu').getByText('Delete scene').boundingBox())!;
  await page.mouse.move(item.x + 5, item.y + 5);
  await page.mouse.down();
  await page.mouse.move(item.x + 40, item.y - 60, { steps: 5 });
  await expect(page.locator('.mc-beat[data-mark]')).toHaveCount(0);
  // Let go beside the menu, since letting go on another item picks that one.
  const menu = (await page.getByRole('menu').boundingBox())!;
  await page.mouse.move(menu.x - 10, item.y);
  await expect(page.locator('.mc-beat[data-mark]')).toHaveCount(0);
  await page.mouse.up();
  await page.keyboard.press('Escape');
  // A menu that closes gives the keys back a moment later, and would take them from the card.
  await expect(cards(page).nth(3).getByRole('button', { name: /^More/ })).toBeFocused();

  await cards(page).nth(3).focus();
  await page.keyboard.press('Delete');
  await expect(cards(page)).toHaveCount(4);
  await expect(cards(page).nth(3)).toBeFocused();
  await expect.poll(() => ids(engine)).toEqual(['the-wait', 'by-month', 'the-ask', 'cost']);
});

test('the script shows the scene that is current', async ({ page, engine }) => {
  await page.setViewportSize({ width: 1000, height: 420 });
  await board(page, engine);
  await cards(page).nth(4).focus();
  await show(page, 'Script');
  await expect(field(page, 'Narration of The cost')).toBeInViewport();
});

test('a clip with nothing drawn opens as a storyboard, which AI can go on with', async ({
  page,
  engine,
}) => {
  const made = await engine.call('new_clip', {
    path: 'clips/plan',
    title: 'Plan',
    scenes: [{ name: 'One', seconds: 2, picture: 'A door' }],
  });
  await page.goto(/http:\/\/[^\s"\\)]+/.exec(made)![0]);
  await expect(field(page, 'What scene 1 shows')).toHaveValue('A door');
  await expect(page.getByRole('button', { name: 'Not drawn yet' })).toBeVisible();
  const words = field(page, 'What scene 1 says');
  await words.fill('Come in');
  await engine.call('write_scene', {
    path: 'clips/plan',
    scene: 'one',
    source: 'export default () => <rect width={400} height={400} />;',
  });
  await expect(cards(page).locator('img')).toBeVisible({ timeout: 20_000 });
  // What is being typed is not lost to that.
  await expect(words).toBeFocused();
  await expect(words).toHaveValue('Come in');
});

test('the script is written beside the pictures, and lands in script.md', async ({
  page,
  engine,
}) => {
  await page.goto(engine.url);
  await show(page, 'Script');
  const said = field(page, 'Narration of The wait');
  await expect(said).toHaveValue('A new starter waits fifteen days for access.');
  await said.fill(
    'A new starter waits fifteen days.\nFifteen working days, that is, before the first login, the first file and the first real piece of work.',
  );
  await said.press('Escape');
  await expect
    .poll(() => engine.file('script.md'))
    .toContain('## the-wait\n\nA new starter waits fifteen days.\nFifteen working days');
  await page.getByRole('button', { name: 'Make the scene 10 s' }).click();
  await expect.poll(() => clip(engine).scenes[0]!.seconds).toBe(10);

  await engine.call('set_script', {
    path: CLIP,
    mode: 'direct',
    narration: { 'the-ask': 'Ask on Monday.' },
  });
  await expect(field(page, 'Narration of The ask')).toHaveValue('Ask on Monday.');
  await page.reload();
  await expect(field(page, 'Narration of The ask')).toHaveValue('Ask on Monday.');
  await page.getByRole('button', { name: 'Show By month in the scenes' }).click();
  await expect(page.locator('.mc-here')).toContainText('By month');
});

test('an empty script starts from the storyboard', async ({ page, engine }) => {
  engine.put('script.md', 'Words from before.\n');
  await page.goto(`${engine.url}#script`);
  await expect(page.getByText('Words from before.')).toBeVisible();
  await page.getByRole('button', { name: 'Start from the storyboard' }).click();
  await expect(field(page, 'Narration of By month')).toHaveValue('It has not improved all year.');
  await expect.poll(() => engine.file('script.md')).toContain('Words from before.\n\n## the-wait');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(field(page, 'Narration of By month')).toHaveValue('');
});

test('a damaged clip file is said, and the open clip can be saved over it', async ({
  page,
  engine,
}) => {
  await page.goto(engine.url);
  await expect(page.locator('.dc-connection')).toHaveText('Saved');
  const file = join(engine.root, CLIP, 'clip.json');
  const damaged = `<<<<<<< HEAD\n${readFileSync(file, 'utf8')}`;
  writeFileSync(file, damaged);
  await field(page, 'Clip title').fill('Changed since');
  await field(page, 'Clip title').press('Enter');
  await expect(page.locator('.dc-connection')).toHaveText('Not saved');
  const said = page.getByRole('status').filter({ hasText: 'Your changes are not being saved.' });
  await expect(said).toContainText('still has both sides of a git merge in it');
  await said.getByRole('button', { name: 'Ask AI to repair it' }).click();
  await expect(said).toContainText('Your request is kept until it is');
  await said.getByRole('button', { name: 'Save this clip over it' }).click();
  await expect(page.locator('.dc-connection')).toHaveText('Saved');
  await expect(said).toHaveCount(0);
  expect((JSON.parse(engine.file('clip.json')) as { title: string }).title).toBe('Changed since');
  expect(engine.file('clip.damaged.json')).toBe(damaged);
});

test('an export that ends while its dialog is closed is said, and stays to be found', async ({
  page,
  engine,
}) => {
  await page.goto(engine.url);
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  let closed = () => {};
  const away = new Promise<void>((done) => (closed = done));
  await page.route('**/api/motion/export?*', async (route) => {
    await away;
    await route.continue();
  });
  await page.getByRole('menuitem', { name: 'Save this frame as a picture' }).click();
  await expect(page.getByRole('dialog', { name: 'Export' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  closed();
  const said = page.getByRole('status').filter({ hasText: 'The picture is ready.' });
  await expect(said).toBeVisible({ timeout: 20_000 });
  await said.getByRole('button', { name: 'Show it' }).click();
  await expect(page.getByRole('dialog').getByRole('link', { name: 'Download' })).toBeVisible();
});

test('an export goes on when the page is left, and an old one is not taken for the clip', async ({
  page,
  engine,
}) => {
  await page.goto(engine.url);
  const answers = '**/api/motion/export?*';
  await page.route(answers, () => new Promise(() => {}));
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Save this frame as a picture' }).click();
  await expect(page.getByRole('dialog')).toContainText('Drawing the frames.');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.reload();
  const said = page.locator('.mc-notice').filter({ hasText: 'The picture is ready.' });
  await expect(said).toBeVisible({ timeout: 20_000 });
  // It is still to be looked at after a step back in the clip.
  await page.getByRole('option', { name: /The wait/ }).click();
  await page.keyboard.press('Alt+ArrowDown');
  await expect(page.getByRole('button', { name: 'Undo' })).toBeEnabled();
  await said.getByRole('button', { name: 'Show it' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('The clip was changed since this was made.');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+z');
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
  // Seen once, it is over.
  await page.reload();
  await expect(page.locator('.mc-detail .mc-bar').first()).toBeVisible();
  await expect(said).toHaveCount(0);
});

test('the rows of the timeline stay where they are when it is zoomed', async ({ page, engine }) => {
  await page.goto(engine.url);
  const row = page.locator('.mc-rows .mc-line').first();
  await expect(row).toBeVisible();
  const before = (await row.boundingBox())!.y;
  await page.getByRole('button', { name: 'Zoom in on the timeline' }).click();
  await expect(page.locator('.mc-pan')).toBeVisible();
  expect((await row.boundingBox())!.y - before).toBe(0);
});

test('two fingers on the timeline zoom it, and move nothing', async ({ page, engine }) => {
  await page.goto(engine.url);
  await expect(page.locator('.mc-detail .mc-bar').first()).toBeVisible();
  const before = engine.file('scenes/the-wait.timeline.json');
  const box = (await page.locator('.mc-detail .mc-bar').nth(1).boundingBox())!;
  const y = box.y + box.height / 2;
  const from = box.x + box.width / 2;
  const session = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', at: number[]) =>
    session.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: at.map((x, id) => ({ x, y, id })),
    });
  await touch('touchStart', [from]);
  await touch('touchStart', [from, from + 60]);
  for (let by = 10; by <= 100; by += 10) await touch('touchMove', [from - by, from + 60 + by]);
  await touch('touchEnd', []);
  await expect(page.locator('.mc-detail')).toHaveAttribute('data-zoomed', 'true');
  await page.waitForTimeout(700);
  expect(engine.file('scenes/the-wait.timeline.json')).toBe(before);
});

test('the diamonds of a row cover nothing of the row above', async ({ page, engine }) => {
  await page.goto(engine.url);
  await page.locator('.mc-rows .mc-line-label').filter({ hasText: 'Number' }).click();
  await expect(page.locator('.mc-sub .mc-key').first()).toBeVisible();
  const keys = await page.locator('.mc-detail .mc-key').evaluateAll((all) =>
    all.map((key) => {
      const { left, right, top, bottom } = key.getBoundingClientRect();
      return { left, right, top, bottom };
    }),
  );
  for (const [i, a] of keys.entries()) {
    expect(a.bottom - a.top).toBeGreaterThanOrEqual(24);
    for (const b of keys.slice(i + 1).filter((b) => a.left < b.right && b.left < a.right))
      expect(a.bottom <= b.top || b.bottom <= a.top).toBe(true);
  }
});

test('in a low window, as at 200% zoom, the rows of the timeline are all in reach', async ({
  page,
  engine,
}) => {
  await page.setViewportSize({ width: 720, height: 450 });
  await page.goto(engine.url);
  const timeline = page.getByRole('region', { name: 'Timeline' });
  const seen = (await timeline.boundingBox())!;
  expect(seen.height).toBeGreaterThanOrEqual(180);
  const last = page.locator('.mc-rows .mc-row').last();
  await page.mouse.move(400, seen.y + 40);
  // The timeline can still get a line while the clip loads, so that its end is further down.
  await expect(async () => {
    await page.mouse.wheel(0, 600);
    await expect(last).toBeInViewport({ ratio: 1, timeout: 1000 });
  }).toPass();
  // The times stay above the rows, and three rows show between them and the lower edge.
  const ruler = (await page.locator('.mc-ruler').boundingBox())!;
  expect(ruler.y).toBeGreaterThanOrEqual(seen.y);
  const rows = await page.locator('.mc-rows .mc-line').evaluateAll(
    (all, [top, bottom]) =>
      all.filter((row) => {
        const box = row.getBoundingClientRect();
        return box.top >= top! - 1 && box.bottom <= bottom! + 1;
      }).length,
    [ruler.y + ruler.height, seen.y + seen.height],
  );
  expect(rows).toBeGreaterThanOrEqual(3);
});

test('an export is followed through a lost answer, and one that is gone is said', async ({
  page,
  engine,
  told,
}) => {
  told.expected = /Failed to load resource/;
  await page.goto(engine.url);
  const save = async () => {
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Save this frame as a picture' }).click();
    await expect(page.getByRole('dialog', { name: 'Export' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  };
  let answers = 0;
  let open = () => {};
  const closed = new Promise<void>((done) => (open = done));
  await page.route('**/api/motion/export?*', async (route) => {
    await closed;
    return answers++ < 2 ? route.abort() : route.continue();
  });
  await save();
  open();
  const said = page.locator('.mc-notice');
  await expect(said).toContainText('The picture is ready.', { timeout: 20_000 });
  expect(answers).toBeGreaterThan(2);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  let gone = () => {};
  const left = new Promise<void>((done) => (gone = done));
  await page.route('**/api/motion/export?*', async (route) => {
    await left;
    await route.fulfill({ status: 404, json: { error: 'There is no such export.' } });
  });
  await save();
  gone();
  await expect(said).toContainText('The canvas was started again while the export was going on.');
});

test('a long title leaves the way to all files on one line', async ({ page, engine }) => {
  await page.setViewportSize({ width: 720, height: 700 });
  await page.goto(engine.url);
  const title = page.getByRole('textbox', { name: 'Clip title' });
  await title.fill('Why new starters wait for access');
  await title.press('Enter');
  const home = page.getByRole('link', { name: 'All files' });
  expect((await home.boundingBox())!.height).toBeLessThan(32);
});

test('the list of scenes over the scene has a way to close it', async ({ page, engine }) => {
  await page.setViewportSize({ width: 720, height: 700 });
  await page.goto(engine.url);
  await page.getByRole('button', { name: 'Show the scenes' }).click();
  const list = page.getByRole('complementary', { name: 'Scenes' });
  await list.getByRole('button', { name: 'Close' }).click();
  await expect(list).toHaveCount(0);
});
