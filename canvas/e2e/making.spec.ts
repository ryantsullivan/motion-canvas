// Putting things into a scene, taking them along, and how they look.
import type { Page } from '@playwright/test';
import { sound } from './axe';
import { CLIP, expect, test, type Engine } from './engine';

const scenes = (page: Page) => page.getByRole('listbox', { name: 'Scenes' }).getByRole('option');
const element = (page: Page, id: string) =>
  page.frameLocator('iframe[title="Preview"]').locator(`.scene[data-shown] [data-dc-id="${id}"]`);
const code = (engine: Engine) => engine.file('scenes/by-month.tsx');
const tag = (engine: Engine, id: string) =>
  new RegExp(`<\\w+[^<]*?data-dc-id="${id}"[\\s\\S]*?>`)
    .exec(code(engine))?.[0]
    .replace(/\s+/g, ' ');
const insert = async (page: Page, name: string) => {
  await page.getByRole('button', { name: 'Insert' }).click();
  await page.getByRole('menuitem', { name, exact: true }).first().click();
};
const bar = (page: Page) => page.getByRole('toolbar');
/** The page lies over the scene, so a press is at a place and not on the element. */
const press = async (page: Page, id: string, button: 'left' | 'right' = 'left') => {
  const box = (await element(page, id).boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button });
};
const pick = async (page: Page, id: string) => {
  await press(page, id);
  await expect(bar(page)).toBeVisible();
};

test.beforeEach(async ({ page, engine }) => {
  await page.goto(engine.url);
  await scenes(page).nth(1).click();
  await expect(element(page, 'title')).toBeVisible();
  // Once the page knows where things are.
  await page.locator('#mc-frame').hover({ position: { x: 100, y: 65 } });
  await expect(page.locator('.mc-outline')).toHaveCount(1);
});

test('a heading is inserted and typed over at once', async ({ page, engine }) => {
  await insert(page, 'Heading');
  const typing = page.frameLocator('iframe[title="Preview"]').locator('.typing');
  await expect(typing).toBeFocused();
  await page.keyboard.type('Access on day one');
  await page.keyboard.press('Escape');
  await expect.poll(() => code(engine)).toContain('>Access on day one</text>');
  expect(engine.file('scenes/by-month.timeline.json')).toContain('"heading"');
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => code(engine)).not.toContain('data-dc-id="heading"');
});

test('a chart is inserted with rows of its own', async ({ page, engine }) => {
  await page.getByRole('button', { name: 'Insert' }).click();
  await sound(page);
  await page.getByRole('menuitem', { name: 'Bars' }).click();
  await expect.poll(() => code(engine)).toContain('rows="bar-chart.csv"');
  expect(engine.file('data/bar-chart.csv')).toContain('January,12');
  await expect(bar(page).getByRole('button', { name: 'Edit numbers' })).toBeVisible();
});

test('the keys copy, cut, paste and duplicate what is picked', async ({
  page,
  engine,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await pick(page, 'title');
  await page.keyboard.press('ControlOrMeta+c');
  await page.keyboard.press('ControlOrMeta+v');
  // A little aside, so that both can be seen, and with the same motion.
  await expect.poll(() => tag(engine, 'title-2')).toContain('x={200} y={230}');
  await expect.poll(() => engine.file('scenes/by-month.timeline.json')).toContain('"title-2"');
  await expect(bar(page)).toBeVisible();
  await page.keyboard.press('ControlOrMeta+d');
  await expect.poll(() => tag(engine, 'title-3')).toContain('x={240} y={270}');
  await page.keyboard.press('ControlOrMeta+x');
  await expect.poll(() => tag(engine, 'title-3')).toBeUndefined();
  // After a cut it goes back to where it was.
  await page.keyboard.press('ControlOrMeta+v');
  await expect.poll(() => tag(engine, 'title-3')).toContain('x={240} y={270}');
  // At once, too.
  await page.keyboard.press('ControlOrMeta+x');
  await page.keyboard.press('ControlOrMeta+v');
  await expect(bar(page)).toBeVisible();
  await expect.poll(() => tag(engine, 'title-3')).toContain('x={240} y={270}');
  // Also when that was undone, as a step of its own. One more stands beside it.
  await page.keyboard.press('ControlOrMeta+x');
  await expect.poll(() => tag(engine, 'title-3')).toBeUndefined();
  await page.waitForTimeout(800);
  await page.keyboard.press('ControlOrMeta+v');
  await expect.poll(() => tag(engine, 'title-3')).toContain('x={240} y={270}');
  await page.waitForTimeout(800);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => tag(engine, 'title-3')).toBeUndefined();
  await page.locator('#mc-frame').focus();
  await page.keyboard.press('ControlOrMeta+v');
  await expect.poll(() => tag(engine, 'title-3')).toContain('x={240} y={270}');
  await page.keyboard.press('ControlOrMeta+v');
  await expect.poll(() => tag(engine, 'title-4')).toContain('x={280} y={310}');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => tag(engine, 'title-4')).toBeUndefined();
  await pick(page, 'title-3');
  await page.keyboard.press('ControlOrMeta+x');
  await expect.poll(() => tag(engine, 'title-3')).toBeUndefined();
  // In another scene it goes where it was.
  await scenes(page).nth(0).click();
  await expect(element(page, 'number')).toBeVisible();
  await page.locator('#mc-frame').focus();
  await page.keyboard.press('ControlOrMeta+v');
  await expect.poll(() => engine.file('scenes/the-wait.tsx')).toContain('x={240} y={270}');
});

test('what is copied into another clip brings the colors that it is drawn in', async ({
  page,
  engine,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const colors = { crust: '#b5682a', crumb: '#f6e7cf' };
  await engine.call('edit_clip', { path: CLIP, colors, mode: 'direct' });
  const drawn = code(engine).replace(
    /(data-dc-id="title"[^>]*?)fill=\{color\.\w+\}/,
    '$1fill={color.crust}',
  );
  expect(drawn).toContain('color.crust');
  engine.put('scenes/by-month.tsx', drawn);
  await expect(element(page, 'title')).toHaveAttribute('fill', '#b5682a');
  const made = await engine.call('new_clip', { path: 'clips/other', title: 'Other' });
  await pick(page, 'title');
  await page.keyboard.press('ControlOrMeta+c');
  await page.goto(/http:\/\/[^\s"\\)]+/.exec(made)![0]);
  await expect(page.getByRole('button', { name: 'Insert' })).toBeEnabled();
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.keyboard.press('ControlOrMeta+v');
  // And no others.
  await expect
    .poll(() => JSON.parse(engine.file('../other/clip.json')).colors)
    .toEqual({ crust: '#b5682a' });
  await expect(element(page, 'title')).toHaveAttribute('fill', '#b5682a');
});

test('words from another program become a text', async ({ page, engine, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate(() => navigator.clipboard.writeText('Fewer than {3} & more'));
  await page.locator('#mc-frame').focus();
  await page.keyboard.press('ControlOrMeta+v');
  await expect(element(page, 'text')).toHaveText('Fewer than {3} & more');
  await expect.poll(() => code(engine)).toContain('data-dc-id="text"');
});

test('two quick pastes after a cut give two things, one beside the other', async ({
  page,
  engine,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await pick(page, 'title');
  await page.keyboard.press('ControlOrMeta+x');
  await expect.poll(() => tag(engine, 'title')).toBeUndefined();
  await page.keyboard.press('ControlOrMeta+v');
  await page.keyboard.press('ControlOrMeta+v');
  const code = () => engine.file('scenes/by-month.tsx');
  await expect.poll(code).toContain('x={160} y={190}');
  await expect.poll(code).toContain('x={200} y={230}');
  // The same holds in another scene.
  await scenes(page).nth(0).click();
  await expect(element(page, 'number')).toBeVisible();
  await page.locator('#mc-frame').focus();
  await page.keyboard.press('ControlOrMeta+v');
  await page.keyboard.press('ControlOrMeta+v');
  const other = () => engine.file('scenes/the-wait.tsx');
  await expect.poll(other).toContain('x={160} y={190}');
  await expect.poll(other).toContain('x={200} y={230}');
});

test('with nothing picked the scene is what is copied', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await scenes(page).nth(1).click();
  await page.keyboard.press('ControlOrMeta+c');
  await page.keyboard.press('ControlOrMeta+v');
  await expect(scenes(page)).toHaveCount(4);
  await expect(scenes(page).nth(2)).toContainText('By month copy');
});

test('the menu of something has the clipboard first and delete last', async ({ page, engine }) => {
  await press(page, 'title', 'right');
  const items = page.getByRole('menuitem');
  await expect(items.first()).toContainText('Cut');
  await expect(items.last()).toContainText('Delete');
  await items.filter({ hasText: 'Duplicate' }).click();
  await expect.poll(() => tag(engine, 'title-2')).toBeTruthy();
});

test('the small toolbar changes the look and how it arrives', async ({ page, engine }) => {
  await pick(page, 'title');
  await sound(page);
  const toolbar = bar(page);
  await toolbar.getByRole('button', { name: 'Bold' }).click();
  await expect.poll(() => tag(engine, 'title')).toContain('fontWeight={400}');
  await toolbar.getByRole('spinbutton').or(toolbar.getByRole('textbox')).first().fill('120');
  await page.keyboard.press('Enter');
  await expect.poll(() => tag(engine, 'title')).toContain('fontSize={120}');
  await toolbar.getByRole('button', { name: 'Color' }).click();
  await page.getByRole('radio', { name: 'Accent', exact: true }).click();
  await expect.poll(() => tag(engine, 'title')).toContain('fill={color.accent}');
  await expect(page.getByRole('radio', { name: 'Accent', exact: true })).toBeHidden();
  await toolbar.getByRole('button', { name: /how it arrives/ }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Scale' }).click();
  await expect
    .poll(() => engine.file('scenes/by-month.timeline.json'))
    .toMatch(/"title"[\s\S]{0,120}"scale"/);
});

test('the timeline is made higher by its edge, and stays so', async ({ page }) => {
  const timeline = page.getByRole('region', { name: 'Timeline' });
  const was = (await timeline.boundingBox())!;
  await page.mouse.move(was.x + 400, was.y);
  await page.mouse.down();
  await page.mouse.move(was.x + 400, was.y - 50);
  await page.mouse.move(was.x + 400, was.y - 100);
  await page.mouse.up();
  await expect
    .poll(async () => (await timeline.boundingBox())!.height)
    .toBeCloseTo(was.height + 100, 0);
  await page.reload();
  await expect
    .poll(async () => (await timeline.boundingBox())!.height)
    .toBeCloseTo(was.height + 100, 0);
  await page.getByRole('separator', { name: 'Height of the timeline' }).dblclick();
  await expect.poll(async () => (await timeline.boundingBox())!.height).toBeCloseTo(was.height, 0);
});

test('a press on the background picks nothing, and two presses pick it', async ({ page }) => {
  await pick(page, 'title');
  const overlay = page.locator('.mc-overlay');
  await overlay.click({ position: { x: 20, y: 20 } });
  await expect(bar(page)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Scene', exact: true })).toBeVisible();
  await overlay.dblclick({ position: { x: 20, y: 20 } });
  await expect(page.getByRole('heading', { name: 'Background', exact: true })).toBeVisible();
});

test('a low window keeps room for the preview', async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 450 });
  await expect
    .poll(async () => (await page.locator('.mc-preview').boundingBox())!.height)
    .toBeGreaterThan(210);
});

test('the menu of a scene on the timeline is for that scene', async ({ page }) => {
  const spans = page.locator('.mc-span');
  await expect(spans).toHaveCount(3);
  const first = (await spans.nth(0).boundingBox())!;
  // The menu opens over the scene beside it.
  await page.mouse.click(first.x + first.width - 14, first.y + 10, { button: 'right' });
  await page.getByRole('menuitem', { name: /^Delete/ }).click();
  await expect(spans).toHaveCount(2);
  await expect(page.locator('.mc-span-name')).toHaveText(['By month', 'The ask']);
  // Undo goes to the scene that comes back.
  await page.keyboard.press('ControlOrMeta+z');
  await expect(spans).toHaveCount(3);
  await expect(page.getByRole('option', { name: /The wait/ }).first()).toHaveAttribute(
    'aria-selected',
    'true',
  );
});

test('what is copied goes into a scene that is new', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await pick(page, 'title');
  await page.keyboard.press('ControlOrMeta+c');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Shift+n');
  await expect(scenes(page)).toHaveCount(4);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('textbox', { name: 'Name of scene 4' })).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+v');
  await expect(
    page.frameLocator('iframe[title="Preview"]').locator('.scene[data-shown] text'),
  ).toHaveText('It has not improved all year');
});

test('the timeline is zoomed, and what shows can be moved', async ({ page }) => {
  const ruler = page.getByRole('slider', { name: 'Time in the scene' });
  const wide = async () => (await ruler.boundingBox())!.width;
  const before = await wide();
  await page.getByRole('button', { name: 'Zoom in on the timeline' }).click();
  await expect.poll(wide).toBeGreaterThan(before * 1.5);
  // The time under the pointer stays there.
  const box = (await page.locator('.mc-rows').boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.8, box.y + 20);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -120);
  await page.keyboard.up('Control');
  await expect.poll(wide).toBeGreaterThan(before * 2);
  const part = page.getByRole('scrollbar', { name: 'Part of the scene that shows' });
  const at = Number(await part.getAttribute('aria-valuenow'));
  await part.press('ArrowRight');
  await expect
    .poll(async () => Number(await part.getAttribute('aria-valuenow')))
    .toBeGreaterThan(at);
  await page.keyboard.press('0');
  await expect(part).toHaveCount(0);
  expect(await wide()).toBeCloseTo(before, 0);
});

test('the last scene is made longer past the edge of the window', async ({ page, engine }) => {
  const length = () =>
    (JSON.parse(engine.file('clip.json')) as { scenes: { seconds: number }[] }).scenes.at(-1)!
      .seconds;
  const before = length();
  const edge = (await page.locator('.mc-span').last().locator('.mc-edge').boundingBox())!;
  await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
  await page.mouse.down();
  await page.mouse.move(1439, edge.y + edge.height / 2, { steps: 4 });
  await page.waitForTimeout(800);
  await page.mouse.up();
  await expect.poll(length).toBeGreaterThan(before + 0.5);
  // To a tenth of a second, and not to a frame.
  expect((length() * 10) % 1).toBeCloseTo(0, 5);
});

test('the keys pick everything, and delete a scene from the list', async ({ page }) => {
  await press(page, 'title');
  await page.keyboard.press('ControlOrMeta+a');
  await expect(page.getByText(/^\d+ elements$/).first()).toBeVisible();
  const second = scenes(page).nth(1);
  const name = await second.textContent();
  await second.click();
  await page.keyboard.press('Delete');
  await expect(scenes(page)).toHaveCount(2);
  await expect(scenes(page).nth(1)).not.toHaveText(name!);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(scenes(page)).toHaveCount(3);
});

test('things are lined up with each other', async ({ page }) => {
  await pick(page, 'title');
  await page.keyboard.down('Shift');
  await press(page, 'measure');
  await page.keyboard.up('Shift');
  const right = async (id: string) => {
    // The scene is drawn anew after a change, and the element looked at can be the one before.
    const box = await element(page, id).boundingBox();
    return box ? Math.round(box.x + box.width) : NaN;
  };
  expect(await right('title')).not.toBe(await right('measure'));
  await page.getByRole('button', { name: 'Line up the right sides' }).click();
  await expect
    .poll(async () => Math.abs((await right('title')) - (await right('measure'))))
    .toBeLessThan(3);
  await page.keyboard.press('ControlOrMeta+z');
  await expect
    .poll(async () => Math.abs((await right('title')) - (await right('measure'))))
    .toBeGreaterThan(3);
});
