import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sound } from './axe';
import { CLIP, expect, startEngine, test } from './engine';

/** What a tool answered, as Claude reads it. */
const said = (answer: string) =>
  (JSON.parse(answer) as { content: { text: string }[] }).content[0]!.text;

test('a clip starts from its title, and all files has it', async ({ page, engine }) => {
  await page.goto(engine.home);
  await expect(page.getByRole('heading', { name: 'New clip' })).toBeVisible();
  await sound(page);
  await page.getByRole('textbox', { name: 'Title of the new clip' }).fill('Why we moved');
  await page.getByRole('combobox', { name: 'Shape' }).selectOption('9:16');
  await page.getByRole('button', { name: 'New clip' }).click();
  await expect(page.getByRole('heading', { name: 'What is this clip about?' })).toBeVisible();
  await sound(page);
  await page.getByRole('button', { name: 'Add a scene' }).last().click();
  // Nothing is drawn yet, so it begins as a storyboard, with the new card's name ready to type.
  await expect(page.getByRole('textbox', { name: 'Name of scene 1' })).toBeFocused();
  await page.getByRole('button', { name: 'Scenes', exact: true }).click();
  await expect(page.getByRole('listbox', { name: 'Scenes' }).getByRole('option')).toHaveCount(1);
  await expect(page.getByRole('combobox', { name: 'Shape of the clip' })).toHaveValue('9:16');
  // Each way to begin can be read, however narrow the frame is.
  for (const size of [
    { width: 1280, height: 720 },
    { width: 720, height: 450 },
  ]) {
    await page.setViewportSize(size);
    const ways = page.locator('.mc-unbuilt button');
    await expect(ways).toHaveCount(4);
    const play = (await page.getByRole('button', { name: 'Play', exact: true }).boundingBox())!;
    for (const way of await ways.all()) {
      const { y, height } = (await way.boundingBox())!;
      expect(y + height).toBeLessThan(play.y);
      expect(height).toBeLessThan(32);
      expect(await way.evaluate((b) => b.scrollHeight - b.clientHeight)).toBeLessThanOrEqual(0);
    }
  }
  await page.getByRole('button', { name: 'Heading', exact: true }).first().click();
  await expect(page.locator('.mc-unbuilt')).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole('link', { name: 'All files' }).click();
  await expect(page).toHaveURL(/\/k\/home\//);
  await expect(page.getByRole('link', { name: /Why we moved/ })).toBeVisible();
  // All of a tall one shows.
  const picture = page.getByRole('link', { name: /Why we moved/ }).locator('img');
  await expect(picture).toBeVisible({ timeout: 20_000 });
  await expect(picture).toHaveCSS('object-fit', 'contain');
  const [card, drawn] = [picture.locator('..'), picture];
  expect((await drawn.boundingBox())!.height).toBeCloseTo((await card.boundingBox())!.height, 0);
});

test('a template takes the title that is typed already', async ({ page, engine }) => {
  await page.goto(engine.home);
  await page.getByRole('textbox', { name: 'Title of the new clip' }).fill('Boats for spring');
  await page.getByRole('combobox', { name: 'Shape' }).selectOption('9:16');
  await page.getByRole('button', { name: 'Title card' }).click();
  const dialog = page.getByRole('dialog', { name: 'Title card' });
  await expect(dialog.getByRole('textbox', { name: 'Title' })).toHaveValue('Boats for spring');
  await expect(dialog).toContainText('Templates are wide, 16:9.');
  // Also in a low window, and the keys go on from where they were.
  await page.setViewportSize({ width: 720, height: 450 });
  await sound(page);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Title card' })).toBeFocused();
});

test('a clip starts from a template', async ({ page, engine }) => {
  // The engine draws eleven scenes for it, which takes a busy machine a while.
  test.setTimeout(90_000);
  await page.goto(engine.home);
  const templates = page.getByRole('region', { name: 'Start from a template' });
  await expect(templates.getByRole('button')).toHaveCount(6);
  await expect(templates.locator('img')).toHaveCount(6, { timeout: 60_000 });
  await templates.getByRole('button', { name: 'Data story' }).click();
  const dialog = page.getByRole('dialog', { name: 'Data story' });
  await expect(dialog.getByRole('listitem')).toHaveCount(5);
  await expect(dialog.locator('img')).toHaveCount(5, { timeout: 60_000 });
  await sound(page);
  // The title is ready to type over.
  await page.keyboard.type('Why we need a ramp');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Its names and figures are made up')).toBeVisible();
  await expect(page.getByRole('listbox', { name: 'Scenes' }).getByRole('option')).toHaveCount(5);
  await expect(page).toHaveTitle(/Why we need a ramp/);
  await page.reload();
  await expect(page.getByRole('listbox', { name: 'Scenes' })).toBeVisible();
  await expect(page.getByText('Its names and figures are made up')).toHaveCount(0);
});

test('a press on a drawing of a template picks all of it, and two go inside', async ({
  page,
  engine,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  test.setTimeout(90_000);
  await page.goto(engine.home);
  await page.getByRole('button', { name: 'Data story' }).click();
  await page.getByRole('dialog').getByRole('textbox', { name: 'Title' }).fill('A ramp');
  await page.keyboard.press('Enter');
  await page.getByRole('listbox', { name: 'Scenes' }).getByRole('option').last().click();
  const boat = page
    .frameLocator('iframe[title="Preview"]')
    .locator('.scene[data-shown] [data-dc-id="first-boat"]');
  const [hull, cabin] = [boat.locator('path').first(), boat.locator('rect').first()];
  await expect(hull).toBeVisible();
  const title = page.locator('.mc-properties h2').first();
  const at = async (piece: typeof hull) => {
    const b = (await piece.boundingBox())!;
    return [b.x + b.width / 2, b.y + b.height / 2] as const;
  };
  const between = async () => {
    const [[ax, ay], [bx, by]] = [await at(hull), await at(cabin)];
    return [Math.round(bx - ax), Math.round(by - ay)];
  };
  const was = await between();
  const [x, y] = await at(hull);
  await page.mouse.move(x, y);
  await expect(page.locator('.mc-outline')).toHaveCount(1);
  await page.mouse.down();
  await page.mouse.move(x + 20, y - 40, { steps: 3 });
  await page.waitForTimeout(100);
  await page.mouse.move(x + 20, y - 60, { steps: 3 });
  await page.mouse.up();
  await expect(title).toHaveText('First boat');
  await expect.poll(async () => Math.round((await at(hull))[1] - y)).toBeLessThan(-50);
  expect(await between()).toEqual(was);
  // What is inside is two presses away, and then one.
  await page.mouse.dblclick(...(await at(hull)));
  await expect(title).toHaveText('Shape');
  await page.mouse.click(...(await at(cabin)));
  await expect(title).toHaveText('Box');
  await page.keyboard.press('Escape');
  await page.mouse.click(...(await at(cabin)));
  await expect(title).toHaveText('First boat');
  // The keys go inside and out again too.
  await page.keyboard.press('Enter');
  await expect(title).toHaveText('Shape');
  await expect(page.getByText('The scene draws this 2 times.')).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(title).toHaveText('Box');
  await page.keyboard.press('Shift+Enter');
  await expect(title).toHaveText('First boat');
  // They are for the scene after a corner was pulled.
  const code = () => engine.file('../a-ramp/scenes/the-ask.tsx');
  const corner = page.locator('.mc-handle[data-side="nw"]');
  const { x: cx, y: cy } = (await corner.boundingBox())!;
  const before = code();
  await page.mouse.move(cx + 10, cy + 10);
  await page.mouse.down();
  await page.mouse.move(cx, cy, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator('#mc-frame')).toBeFocused();
  // A box that is drawn around one of them picks that one.
  await page.keyboard.press('Escape');
  // The scene is drawn anew with what was pulled, and between the two there is no box.
  await expect.poll(code).not.toBe(before);
  let b = { x: 0, y: 0, width: 0, height: 0 };
  await expect(async () => {
    const [one, two] = [await boat.boundingBox(), await boat.boundingBox()];
    expect(one).not.toBeNull();
    expect(two).toEqual(one);
    b = one!;
  }).toPass();
  await page.mouse.move(b.x + b.width + 12, b.y - 12);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(title).toHaveText('First boat');
  // A copy goes beside it, and into another scene with the code that draws it.
  await page.keyboard.press('ControlOrMeta+d');
  await expect.poll(code).toContain('data-dc-id="first-boat-2"');
  expect(code().match(/function Boat/g)).toHaveLength(1);
  await page.keyboard.press('ControlOrMeta+c');
  await page.getByRole('listbox', { name: 'Scenes' }).getByRole('option').first().click();
  await expect(boat).toBeHidden();
  await page.locator('#mc-frame').focus();
  await page.keyboard.press('ControlOrMeta+v');
  await expect
    .poll(() => engine.file('../a-ramp/scenes/last-year.tsx'))
    .toMatch(/function Boat[^]*export default[^]*data-dc-id="first-boat/);
  // The scene takes more after that.
  await page.keyboard.press('ControlOrMeta+v');
  await expect
    .poll(() => engine.file('../a-ramp/scenes/last-year.tsx'))
    .toContain('data-dc-id="first-boat-2"');
  // One that was gone into from the second boat leads back to that one.
  await page.getByRole('listbox', { name: 'Scenes' }).getByRole('option').last().click();
  const second = page
    .frameLocator('iframe[title="Preview"]')
    .locator('.scene[data-shown] [data-dc-id="second-boat"] path')
    .first();
  await expect(second).toBeVisible();
  await page.mouse.click(...(await at(second)));
  await expect(title).toHaveText('Second boat');
  await page.keyboard.press('Enter');
  await expect(title).toHaveText('Shape');
  await page.keyboard.press('Shift+Enter');
  await expect(title).toHaveText('Second boat');
});

test('a template has a menu of its own', async ({ page, engine }) => {
  await page.goto(engine.home);
  await page.getByRole('button', { name: 'Title card' }).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Copy a request for the AI' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Start from this template' }).click();
  await expect(page.getByRole('dialog', { name: 'Title card' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a wrong link leads to all files', async ({ page, engine, told }) => {
  told.expected = /Unexpected response code: 404/;
  await page.goto(engine.url.replace('quick-access', 'gone'));
  await expect(page.getByText('This clip is not here.')).toBeVisible();
  await page.getByRole('link', { name: 'All files' }).click();
  await expect(page).toHaveURL(/\/k\/home\//);
  await expect(page.getByRole('link', { name: /Access on day one/ })).toBeVisible();
});

test('all files finds what is written in a clip, and opens it at that scene', async ({
  page,
  engine,
}) => {
  await page.goto(new URL('/k/home/', engine.url).href + new URL(engine.url).search);
  await expect(page.locator('.dc-file img')).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('Day 15');
  await page.getByRole('option', { name: /scene 3/ }).click();
  await expect(
    page.getByRole('listbox', { name: 'Scenes' }).getByRole('option').nth(2),
  ).toHaveAttribute('aria-selected', 'true');
  expect(page.url()).not.toContain('at=');
  await expect(page).toHaveTitle('Access on day one');
});

test('a clip is deleted on all files without what else is in its folder, and comes back', async ({
  page,
  engine,
}) => {
  engine.put('brief.md', '# Brief');
  // The first scene cannot be drawn, so the next one is its picture.
  engine.put('scenes/the-wait.tsx', 'export default function () { return <svg');
  await page.goto(
    new URL('/k/home/', engine.url).href + new URL(engine.url).search + '&kind=motion',
  );
  await expect(page.locator('.dc-file img')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('link', { name: /Access on day one/ }).focus();
  await page.keyboard.press('Delete');
  await expect(page.getByText('“Access on day one” was deleted.')).toBeVisible();
  expect(readdirSync(join(engine.root, CLIP))).toEqual(['brief.md']);
  await page.getByRole('button', { name: 'Undo' }).first().click();
  await expect(page.getByRole('link', { name: /Access on day one/ })).toBeVisible();
  expect(engine.file('scenes/the-wait.tsx')).toContain('<svg');
  expect(engine.file('brief.md')).toBe('# Brief');
});

test('an empty clip leads to the templates and decks', async ({ page }) => {
  const engine = await startEngine({ empty: true });
  await page.goto(engine.url);
  await page.getByRole('button', { name: 'Start from a template' }).click();
  const templates = page.getByRole('region', { name: 'Start from a template' });
  // It fills the clip that the person came from, with its title.
  await templates.getByRole('button', { name: /Title card/ }).click();
  const title = page.getByRole('textbox', { name: 'Title', exact: true });
  await expect(title).not.toHaveValue('Title card');
  const own = await title.inputValue();
  const clips = readdirSync(join(engine.root, 'clips'));
  await page.getByRole('button', { name: 'Use this template' }).click();
  await expect(page.getByRole('listbox', { name: 'Scenes' })).toBeVisible();
  await expect(page).toHaveTitle(new RegExp(own));
  expect(readdirSync(join(engine.root, 'clips'))).toEqual(clips);
  await page.close();
  await engine.stop();
});

test('a project without clips says how to begin', async ({ page }) => {
  const engine = await startEngine({ empty: true });
  await page.goto(engine.url);
  const about = page.getByRole('textbox', { name: 'What the clip is about' });
  await expect(page.getByRole('heading', { name: 'What is this clip about?' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add a scene' })).toBeVisible();
  await sound(page);

  // Nothing is sent before there is something to go on.
  const go = page.getByRole('button', { name: 'Draft the clip' });
  await go.click();
  await expect(page.getByRole('alert')).toContainText('Say what the clip is about first');
  await about.fill('New starters wait 15 days for access.');
  await page.getByRole('textbox', { name: 'Who watches' }).fill('Team leads');
  await page.getByRole('textbox', { name: 'Who watches' }).press('Enter');
  await page.reload();
  await expect(about).toHaveValue('New starters wait 15 days for access.');
  await page.getByLabel('Files to work from').setInputFiles({
    name: 'notes.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Notes'),
  });
  await expect(page.getByRole('list', { name: 'Files to work from' })).toContainText('notes.md');
  await go.click();
  await expect(page.getByRole('heading', { name: 'Your first draft was asked for' })).toBeVisible();

  const { requests } = JSON.parse(said(await engine.call('get_feedback', {}))) as {
    requests: { path: string; thread: string; note: string; comments: { body: string }[] }[];
  };
  const [{ path, thread, note, comments }] = requests as [(typeof requests)[0]];
  expect(note).toContain('Nothing is drawn');
  expect(comments[0]!.body).toContain('New starters wait 15 days for access.');
  const given = /Work from `(.+)`/.exec(comments[0]!.body)![1]!;
  expect(readFileSync(join(engine.root, given), 'utf8')).toBe('# Notes');
  const outline = JSON.parse(said(await engine.call('outline', { path }))) as { brief: object };
  expect(outline.brief).toMatchObject({ audience: 'Team leads' });
  // The draft shows as it comes, and nothing of it waits for a yes.
  const add = [{ name: 'The wait', seconds: 4 }];
  await engine.call('edit_clip', { path, thread, add });
  await expect(page.getByRole('listbox', { name: 'Scenes' })).toContainText('The wait');
  await page.close();
  await engine.stop();
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`everything can be read and reached, ${colorScheme}`, async ({ page, engine }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto(engine.url);
    const rows = page.getByRole('grid', { name: 'Elements' }).getByRole('rowheader');
    await rows.first().click();
    await sound(page);
    await page.locator('#mc-frame').click({ button: 'right', position: { x: 20, y: 20 } });
    await expect(page.getByRole('menu')).toBeVisible();
    await sound(page);
    await page.keyboard.press('Escape');
    await page.keyboard.press('ControlOrMeta+k');
    await expect(page.getByRole('dialog')).toBeVisible();
    await sound(page);
    await page.keyboard.press('Escape');
    for (const view of ['Storyboard', 'Script']) {
      await page.getByRole('button', { name: view, exact: true }).click();
      await expect(page.getByRole('region', { name: view })).toBeVisible();
      await sound(page);
    }
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Choose a format and size' }).click();
    await expect(page.getByRole('dialog', { name: 'Export' })).toBeVisible();
    await sound(page);
  });
}

test('works in a window as narrow as 720', async ({ page, engine }) => {
  await page.setViewportSize({ width: 720, height: 800 });
  await page.goto(engine.url);
  await expect(page.locator('.mc-now')).toBeVisible();
  const wide = () => page.evaluate(() => document.documentElement.scrollWidth);
  expect(await wide()).toBe(720);
  await page.getByRole('button', { name: 'Show the scenes' }).click();
  await expect(page.getByRole('listbox', { name: 'Scenes' })).toBeVisible();
  await page.keyboard.press('Alt+2');
  await expect(page.getByRole('listbox', { name: 'Scenes' })).toBeHidden();
  await expect(page.getByRole('complementary', { name: 'Properties' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('complementary', { name: 'Properties' })).toBeHidden();
  for (const view of ['Storyboard', 'Script']) {
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitemcheckbox', { name: view }).click();
    await expect(page.getByRole('region', { name: view })).toBeVisible();
    expect(await wide()).toBe(720);
  }
});
