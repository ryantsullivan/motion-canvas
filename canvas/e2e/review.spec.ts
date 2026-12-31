import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { sound } from './axe';
import { CLIP, expect, test, type Engine } from './engine';

const SOON = { timeout: 2000 };

const scene = (page: Page) => page.frameLocator('iframe[title="Preview"]');
const element = (page: Page, id: string) =>
  scene(page).locator(`.scene[data-shown] [data-dc-id="${id}"]`);
const scenes = (page: Page) => page.getByRole('listbox', { name: 'Scenes' }).getByRole('option');
const row = (page: Page, name: string) =>
  page.getByRole('grid', { name: 'Elements' }).getByRole('rowheader', { name, exact: true });
const lane = (page: Page) => page.getByRole('group', { name: 'Comments on this scene' });
const panel = (page: Page) => page.getByRole('complementary', { name: 'Suggestions and comments' });

async function open(page: Page, engine: Engine) {
  await page.goto(engine.url);
  await scenes(page).nth(1).click();
  await expect(element(page, 'title')).toBeVisible();
}

/** The files of a folder of the clip, as JSON. */
const files = (engine: Engine, folder: string) => {
  try {
    const at = join(engine.root, CLIP, folder);
    return readdirSync(at).map(
      (name) => JSON.parse(readFileSync(join(at, name), 'utf8')) as Record<string, unknown>,
    );
  } catch {
    return [];
  }
};
/** What a tool answered. */
const said = (answer: string) => {
  const { content } = JSON.parse(answer) as { content: { text: string }[] };
  return content.map((part) => part.text).join('\n');
};

const suggest = (engine: Engine, name: string, args: object, reason: string) =>
  engine.call(name, { path: CLIP, scene: 'by-month', mode: 'suggest', reason, ...args });
const sooner = (engine: Engine) =>
  suggest(
    engine,
    'set_timing',
    { tracks: { title: { enter: { at: 1.5 } } } },
    'The title waits until the chart is there.',
  );
const shorter = (engine: Engine) =>
  suggest(
    engine,
    'set_text',
    { element: 'title', text: 'Nothing got better' },
    'Four words are read in time.',
  );

test('a comment on something leaves room for one on a stretch of time', async ({
  page,
  engine,
}) => {
  await open(page, engine);
  await row(page, 'Title').click();
  await page.keyboard.press('Alt+m');
  const field = panel(page).getByRole('textbox', { name: 'Comment', exact: true });
  await field.fill('Shorter, please.');
  await field.press('ControlOrMeta+Enter');
  const mark = lane(page).getByRole('button', { name: /Shorter, please/ });
  await expect(mark).toBeVisible();
  await panel(page).getByRole('button', { name: 'Close the review' }).click();
  await expect(lane(page).getByText('Drag here to comment on a stretch of time')).toBeVisible();
  const from = panel(page).getByRole('textbox', { name: 'From, seconds' });
  const box = (await lane(page).boundingBox())!;
  const pull = async (start: number, end: number) => {
    await page.mouse.move(box.x + box.width * start, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * end, box.y + 10, { steps: 6 });
    await page.mouse.up();
  };
  // Beside it, and from the mark itself.
  await pull(0.6, 0.8);
  await expect(from).toHaveValue('3.9');
  await page.keyboard.press('Escape');
  await expect(from).toHaveCount(0);
  await pull(0.02, 0.4);
  await expect(from).toHaveValue('0.1');
  await page.keyboard.press('Escape');
  await expect(from).toHaveCount(0);
  await mark.click();
  await expect(mark).toHaveAttribute('aria-pressed', 'true');
});

test('a comment on a stretch of time goes to AI, which answers', async ({ page, engine }) => {
  await open(page, engine);
  await row(page, 'Title').click();
  const box = (await lane(page).boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.2, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + 10, { steps: 6 });
  await page.mouse.up();
  const field = panel(page).getByRole('textbox', { name: 'Comment', exact: true });
  await expect(field).toBeFocused();
  await expect(panel(page).getByRole('textbox', { name: 'From, seconds' })).toHaveValue('1.3');
  await expect(panel(page).getByRole('textbox', { name: 'To, seconds' })).toHaveValue('3.9');
  await field.fill('This comes too early.');
  await field.press('ControlOrMeta+Enter');
  await expect(page.getByText('Kept for the AI, which is not listening now.')).toBeVisible();
  // Nothing here listens for it, and the page does not pretend otherwise.
  await expect(panel(page).getByText(/^The AI is not listening now\./)).toBeVisible();

  const mark = lane(page).getByRole('button', { name: /This comes too early/ });
  await expect(mark).toBeVisible();
  await expect.poll(() => files(engine, 'comments').length).toBe(1);
  const [thread] = files(engine, 'comments') as [{ anchor: object }];
  expect(thread.anchor).toMatchObject({
    scene: 'by-month',
    from: 1.3,
    to: 3.9,
    elements: ['title'],
  });
  const waiting = said(await engine.call('get_feedback', { path: CLIP }));
  expect(waiting).toContain('This comes too early.');
  const id = /"thread":\s*"([^"]+)"/.exec(waiting)![1]!;

  // An answer while the panel is closed is news.
  await panel(page).getByRole('button', { name: 'Close the review' }).click();
  await engine.call('reply', { path: CLIP, thread: id, body: 'It comes later now.' });
  await expect(page.getByText('The AI answered: It comes later now.')).toBeVisible(SOON);
  await lane(page)
    .getByRole('button', { name: /New answer/ })
    .click();
  await expect(panel(page).getByText('It comes later now.')).toBeVisible();
  await panel(page).getByRole('button', { name: 'Resolve', exact: true }).click();
  await expect(mark).toHaveCount(0);
  await panel(page).getByRole('button', { name: 'Resolved' }).click();
  await panel(page)
    .getByRole('button', { name: /This comes too early/ })
    .click();
  await panel(page).getByRole('button', { name: 'Reopen' }).click();
  // The list goes along with it.
  await expect(panel(page).getByRole('button', { name: 'Open', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(mark).toBeVisible();
});

test('a note for people stays with them, is worded again and deleted', async ({ page, engine }) => {
  await open(page, engine);
  await page.keyboard.press('Alt+m');
  await panel(page).getByRole('button', { name: 'Clip', exact: true }).click();
  await panel(page).getByRole('checkbox', { name: 'Send to the AI' }).uncheck();
  await panel(page).getByRole('textbox', { name: 'Comment', exact: true }).fill('Ask legal first.');
  await panel(page).getByRole('button', { name: 'Comment', exact: true }).last().click();
  await expect(page.getByText('Comment added.')).toBeVisible();
  await expect.poll(() => files(engine, 'comments')).toMatchObject([{ anchor: {} }]);
  expect(said(await engine.call('get_feedback', { path: CLIP }))).not.toContain('"waiting": true');

  await panel(page).getByRole('button', { name: 'Edit the comment' }).click();
  const field = panel(page).getByRole('textbox', { name: 'Edit the comment' });
  await field.fill('Ask the lawyers first.');
  await field.press('ControlOrMeta+Enter');
  await expect(panel(page).getByText('Ask the lawyers first.')).toBeVisible();
  // What is said is no step of undo.
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
  await panel(page).getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Delete the thread' }).click();
  await panel(page).getByRole('button', { name: 'Delete', exact: true }).click();
  await expect.poll(() => files(engine, 'comments').length).toBe(0);

  // One that names AI goes there, whatever the tick says.
  await page.keyboard.press('Alt+m');
  await panel(page).getByRole('textbox', { name: 'Comment', exact: true }).fill('@ai, slower?');
  await expect(panel(page).getByText('The AI will be asked to answer this.')).toBeVisible();
  await panel(page).getByRole('button', { name: 'Comment', exact: true }).last().click();
  await expect
    .poll(async () => said(await engine.call('get_feedback', { path: CLIP })))
    .toContain('@ai, slower?');
  // And its thread says how it stands with it.
  await expect(panel(page).locator('.dc-question-status, .dc-sent-to-claude')).toBeVisible();
});

test('a suggested timing shows beside the real one until it is accepted', async ({
  page,
  engine,
}) => {
  await open(page, engine);
  const before = engine.file('scenes/by-month.timeline.json');
  await sooner(engine);
  const ghost = page.locator('[data-row="title"] .mc-ghost');
  await expect(ghost).toBeVisible(SOON);
  // Nothing moves by itself.
  await expect(page.getByText('1 suggestion', { exact: true })).toBeVisible();
  await row(page, 'Title').click();
  const at = page.getByRole('textbox', { name: 'Arrives: starts at, seconds' });
  const was = await at.inputValue();
  expect(was).not.toBe('1.5');

  await ghost.getByRole('button').click();
  await expect(at).toHaveValue('1.5');
  await expect(at).toBeDisabled();
  await expect(page.getByRole('region', { name: 'The suggestion that shows' })).toContainText(
    'The title waits until the chart is there.',
  );
  await page.keyboard.press('b');
  await expect(at).toHaveValue(was);
  await page.keyboard.press('b');
  await expect(at).toHaveValue('1.5');
  expect(engine.file('scenes/by-month.timeline.json')).toBe(before);

  await page.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(page.getByText('The change is in the clip.')).toBeVisible();
  await expect(ghost).toHaveCount(0);
  await expect(at).toBeEnabled();
  await expect(at).toHaveValue('1.5');
  await expect.poll(() => engine.file('scenes/by-month.timeline.json')).not.toBe(before);
  await expect.poll(() => files(engine, 'suggestions')).toEqual([]);
  // Accepting is one step, which can be taken back.
  await page.keyboard.press('ControlOrMeta+z');
  await expect(at).toHaveValue(was);
  await expect(ghost).toBeVisible();
});

test('suggested words show on the frame, side by side, and can be rejected', async ({
  page,
  engine,
}) => {
  await open(page, engine);
  await shorter(engine);
  const words = page.getByRole('button', { name: 'AI suggests: Nothing got better' });
  await expect(words).toBeVisible(SOON);
  await expect(element(page, 'title')).not.toHaveText('Nothing got better');
  await words.click();
  await expect(element(page, 'title')).toHaveText('Nothing got better');
  await page.keyboard.press('Shift+B');
  const live = page.frameLocator('iframe[title="Before"]').locator('[data-dc-id="title"]');
  await expect(live).toBeVisible();
  await expect(live).not.toHaveText('Nothing got better');
  await page.keyboard.press('ControlOrMeta+Backspace');
  await expect(page.getByText('The change is rejected.')).toBeVisible();
  await expect(element(page, 'title')).not.toHaveText('Nothing got better');
  await expect(page.locator('iframe[title="Before"]')).toHaveCount(0);
  await expect(scenes(page)).toHaveCount(3);
  await expect.poll(() => files(engine, 'suggestions').length).toBe(0);
});

test('several suggestions are gone through, or taken all at once', async ({ page, engine }) => {
  await open(page, engine);
  await sooner(engine);
  await shorter(engine);
  await engine.call('edit_clip', {
    path: CLIP,
    mode: 'suggest',
    reason: 'The end needs a moment more.',
    change: [{ id: 'by-month', seconds: 8 }],
  });
  await expect(page.getByText('3 suggestions', { exact: true })).toBeVisible(SOON);
  await page.keyboard.press('Shift+S');
  await expect(page.getByText('1 of 3')).toBeVisible();
  await page.keyboard.press(']');
  await expect(page.getByText('2 of 3')).toBeVisible();
  // Accepting one goes on to the next.
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(element(page, 'title')).toHaveText('Nothing got better');
  await expect(page.getByText('2 of 2')).toBeVisible();
  await expect(scenes(page).nth(1)).toContainText('8 s');
  await page.keyboard.press('Escape');
  await expect(scenes(page).nth(1)).toContainText('6.5 s');
  await page.getByRole('button', { name: 'Go through them' }).click();
  await page.getByRole('button', { name: 'Show all at once' }).click();
  await page.getByRole('button', { name: 'Accept all 2' }).click();
  await expect(page.getByText('2 changes are in the clip.')).toBeVisible();
  await expect(scenes(page).nth(1)).toContainText('8 s');
  await expect(page.getByRole('region', { name: 'The suggestion that shows' })).toHaveCount(0);
});

test('a suggested look shows on the frame, and the clip keeps its own beside it', async ({
  page,
  engine,
}) => {
  await open(page, engine);
  // The frame can load again at any moment, which this waits out.
  const paper = (frame: string) =>
    expect(page.frameLocator(`iframe[title="${frame}"]`).locator('body'));
  const light = await page
    .frameLocator('iframe[title="Preview"]')
    .locator('body')
    .evaluate((body) => getComputedStyle(body).backgroundColor);
  await engine.call('edit_clip', { path: CLIP, mode: 'suggest', theme: 'dark' });
  await page.getByRole('button', { name: 'Show it' }).click();
  await paper('Preview').not.toHaveCSS('background-color', light);
  await page.keyboard.press('Shift+B');
  await paper('Before').toHaveCSS('background-color', light);
  await page.keyboard.press('Escape');
  await paper('Preview').toHaveCSS('background-color', light);
});

test('a suggestion for something without an id shows on its row, and is picked to edit', async ({
  page,
  engine,
}) => {
  await open(page, engine);
  const read = said(await engine.call('read_scene', { path: CLIP, scene: 'by-month' }));
  const { elements } = JSON.parse(read) as { elements: { id: string }[] };
  const { id } = elements.find((e) => JSON.stringify(e).includes('October'))!;
  await engine.call('set_timing', {
    path: CLIP,
    scene: 'by-month',
    mode: 'suggest',
    tracks: { [id]: { enter: { at: 1.5, dur: 0.4 } } },
  });
  const ghost = page.locator('.mc-ghost');
  await expect(ghost).toHaveCount(1, SOON);
  await ghost.getByRole('button').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Accept and edit' }).click();
  await expect(page.getByRole('textbox', { name: 'Arrives: starts at, seconds' })).toHaveValue(
    '1.5',
  );
});

test('an answer that comes while another view shows is news', async ({ page, engine }) => {
  await open(page, engine);
  await page.keyboard.press('Alt+a');
  await panel(page).getByRole('textbox', { name: 'Comment', exact: true }).fill('Why?');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(panel(page).getByText('Why?')).toBeVisible();
  await expect.poll(() => files(engine, 'comments').length).toBe(1);
  await page.keyboard.press('Alt+3');
  await expect(panel(page)).toHaveCount(0);
  const { requests } = JSON.parse(said(await engine.call('get_feedback', { path: CLIP }))) as {
    requests: { thread: string }[];
  };
  const { thread } = requests[0]!;
  await engine.call('reply', { path: CLIP, thread, body: 'Because.' });
  await expect(page.getByText('The AI answered: Because.')).toBeVisible();
  await page.getByRole('button', { name: /^Review/ }).click();
  await expect(panel(page).getByText('Because.')).toBeVisible();
});

test('words that were not sent are cleared by Cancel', async ({ page, engine }) => {
  await open(page, engine);
  await page.keyboard.press('Alt+m');
  const field = panel(page).getByRole('textbox', { name: 'Comment', exact: true });
  await field.fill('One');
  await page.keyboard.press('ControlOrMeta+Enter');
  const reply = panel(page).getByRole('textbox', { name: 'Reply' });
  await reply.fill('Not sent');
  // Folded and opened again, it is still there.
  await panel(page).getByRole('button', { name: 'Fold the thread' }).click();
  await panel(page).getByText('One').click();
  await expect(reply).toHaveValue('Not sent');
  await reply.press('Escape');
  await expect(reply).toHaveValue('');
});

test('words that were not sent are there when the clip is opened again', async ({
  page,
  engine,
}) => {
  await open(page, engine);
  await page.keyboard.press('Alt+m');
  const field = panel(page).getByRole('textbox', { name: 'Comment', exact: true });
  await field.fill('Why so long?');
  await page.reload();
  await expect(field).toHaveValue('Why so long?');
  await expect(panel(page).getByText('By month').first()).toBeVisible();
  await field.press('ControlOrMeta+Enter');
  // A comment that waits while a thread is open is not forgotten.
  await page.keyboard.press('Alt+m');
  await field.fill('One more');
  await panel(page).getByText('Why so long?').click();
  await page.reload();
  await expect(field).toHaveValue('One more');
  await field.press('ControlOrMeta+Enter');
  const reply = panel(page).getByRole('textbox', { name: 'Reply' });
  await reply.fill('And another thing');
  await page.getByRole('link', { name: 'All files' }).click();
  await expect(page.getByRole('heading', { name: 'All files', exact: true })).toBeVisible();
  await page.goto(engine.url);
  await expect(reply).toHaveValue('And another thing');
  await reply.press('ControlOrMeta+Enter');
  await expect(reply).toHaveValue('');
  await page.reload();
  await expect(scenes(page).first()).toBeVisible();
  await expect(panel(page)).toBeHidden();
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the review can be read and reached, ${colorScheme}`, async ({ page, engine }) => {
    await page.emulateMedia({ colorScheme });
    await open(page, engine);
    await sooner(engine);
    await shorter(engine);
    await expect(page.getByText('2 suggestions', { exact: true })).toBeVisible(SOON);
    await page.keyboard.press('Alt+a');
    await sound(page);
    await panel(page).getByRole('textbox', { name: 'Comment', exact: true }).fill('Why so long?');
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(panel(page).getByText('Why so long?')).toBeVisible();
    await sound(page);
    await page.locator('.mc-ghost').first().getByRole('button').click();
    await expect(page.getByRole('button', { name: 'Accept', exact: true })).toBeVisible();
    await sound(page);
  });
}

test('in a narrow window the review goes over the scene and closes with Escape', async ({
  page,
  engine,
}) => {
  await page.setViewportSize({ width: 800, height: 700 });
  await page.goto(engine.url);
  await expect(element(page, 'number')).toBeVisible();
  await page.keyboard.press('Alt+c');
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  await page.keyboard.press('Alt+c');
  await page.keyboard.press('Alt+2');
  await expect(page.getByRole('complementary', { name: 'Properties' })).toBeVisible();
});

test('beside a suggestion the clip keeps its own captions, and a file is made without it', async ({
  page,
  engine,
}) => {
  await open(page, engine);
  await scenes(page).nth(0).click();
  await engine.call('set_captions', {
    path: CLIP,
    scene: 'the-wait',
    mode: 'suggest',
    cues: [{ at: 0, until: 4, text: 'Half a month.' }],
  });
  await page.getByRole('button', { name: 'Show it' }).click();
  await expect(scene(page).getByText('Half a month.')).toBeVisible();
  await page.keyboard.press('Shift+B');
  const before = page.frameLocator('iframe[title="Before"]');
  await expect(before.getByText('fifteen days for access.')).toBeVisible();
  await expect(before.getByText('Half a month.')).toHaveCount(0);
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Export a video' }).click();
  await expect(page.getByRole('dialog', { name: 'Export' })).toBeVisible();
  await expect(page.locator('iframe[title="Before"]')).toHaveCount(0);
  await expect(page.getByText('without the suggestion')).toBeAttached();
});

test('the review can be closed with its button in a narrow window', async ({ page, engine }) => {
  await page.setViewportSize({ width: 720, height: 800 });
  await page.goto(engine.url);
  await page.getByRole('button', { name: /^Review/ }).click();
  const close = page.getByRole('button', { name: 'Close the review' });
  await close.click();
  await expect(close).toHaveCount(0);
});

test('the keys of a suggestion never delete the scene, also when it no longer fits', async ({
  page,
  engine,
}) => {
  await open(page, engine);
  await shorter(engine);
  await suggest(engine, 'set_text', { element: 'title', text: 'All year the same' }, 'Shorter.');
  // Both can be read, one below the other.
  const words = page.locator('.mc-suggested-words');
  await expect(words).toHaveCount(2);
  const [a, b] = [(await words.nth(0).boundingBox())!, (await words.nth(1).boundingBox())!];
  expect(a.y + a.height).toBeLessThanOrEqual(b.y);
  await page.keyboard.press('Shift+S');
  await page.keyboard.press('ControlOrMeta+Enter');
  const strip = page.getByRole('region', { name: 'The suggestion that shows' });
  await expect(strip).toContainText('This cannot be accepted.');
  await expect(strip.getByRole('button', { name: 'Side by side' })).toBeDisabled();
  await page.keyboard.press('ControlOrMeta+Backspace');
  await expect(strip).toHaveCount(0);
  await expect(page.getByText('The change is rejected.')).toBeVisible();
  await expect(scenes(page)).toHaveCount(3);
  // Nor while the clip as it was is looked at.
  await sooner(engine);
  await expect(page.getByRole('button', { name: /^Show it/ }).first()).toBeVisible();
  await page.keyboard.press('Shift+S');
  await strip.getByRole('button', { name: 'Before' }).click();
  await page.keyboard.press('ControlOrMeta+Backspace');
  await expect(strip).toHaveCount(0);
  await expect(scenes(page)).toHaveCount(3);
});

test('a suggested timing is shown at a time when it makes a difference', async ({
  page,
  engine,
}) => {
  await open(page, engine);
  await page.getByRole('slider', { name: 'Time in the scene' }).press('End');
  await sooner(engine);
  await expect(page.getByRole('button', { name: /^Show it/ }).first()).toBeVisible();
  await page.keyboard.press('Shift+S');
  const shows = () =>
    element(page, 'title').evaluate((title) =>
      title.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
    );
  const strip = page.getByRole('region', { name: 'The suggestion that shows' });
  await expect.poll(shows).toBe(false);
  await strip.getByRole('button', { name: 'Before' }).click();
  await expect.poll(shows).toBe(true);
  await strip.getByRole('button', { name: 'After' }).click();
  // Playing stays in the scene, and comes back.
  const time = page.locator('.mc-time').first();
  const before = await time.textContent();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible({
    timeout: 20_000,
  });
  expect(await time.textContent()).toBe(before);
  await expect(scenes(page).nth(1)).toHaveAttribute('aria-selected', 'true');
  // From another time it goes on from there, and still comes back.
  await page.getByRole('slider', { name: 'Time in the scene' }).press('End');
  await page.keyboard.press('Shift+ArrowLeft');
  const later = await time.textContent();
  expect(later).not.toBe(before);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  const seconds = (text: string | null) => Number(/0:(\d+\.\d)/.exec(text ?? '')?.[1]);
  expect(seconds(await time.textContent())).toBeGreaterThanOrEqual(seconds(later));
});

test('suggested words stay on the frame in a small window', async ({ page, engine }) => {
  await open(page, engine);
  await page.setViewportSize({ width: 720, height: 450 });
  for (const element of ['title', 'measure', 'title', 'measure', 'title', 'measure'])
    await suggest(engine, 'set_text', { element, text: `Other words ${element}` }, 'Shorter.');
  const words = page.locator('.mc-suggested-words');
  await expect(words).toHaveCount(6);
  await expect(async () => {
    const frame = (await page.locator('.mc-frame').boundingBox())!;
    const boxes = await words.filter({ visible: true }).all();
    expect(boxes.length).toBeGreaterThan(2);
    for (const one of boxes) {
      const box = (await one.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(frame.y);
      expect(box.y + box.height).toBeLessThanOrEqual(frame.y + frame.height);
    }
  }).toPass();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
});

test('other words for the script and a card are read before they are taken', async ({
  page,
  engine,
}) => {
  await open(page, engine);
  await scenes(page).nth(0).click();
  await engine.call('set_script', {
    path: CLIP,
    mode: 'suggest',
    reason: 'Says it plainly.',
    narration: { 'by-month': 'Nothing got better.' },
  });
  await engine.call('edit_clip', {
    path: CLIP,
    mode: 'suggest',
    reason: 'A shorter claim.',
    change: [{ id: 'by-month', words: 'No month was faster.' }],
  });
  await expect(page.getByText('2 suggestions', { exact: true })).toBeVisible(SOON);
  // Under the scene, where before and after look the same.
  await page.keyboard.press('Shift+S');
  const strip = page.getByRole('region', { name: 'The suggestion that shows' });
  await expect(strip.locator('del')).toContainText('It has not improved all year.');
  await expect(strip.locator('ins')).toContainText('Nothing got better.');
  await sound(page);
  await expect(scenes(page).nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Review 2: 2 suggestions' }).click();
  const card = (name: string) => page.getByRole('article', { name: `Suggestion from AI: ${name}` });
  const script = card('Says it plainly.');
  await expect(script).toContainText('By month');
  await expect(script.locator('del')).toContainText('It has not improved all year.');
  await expect(script.locator('ins')).toContainText('Nothing got better.');
  await expect(card('A shorter claim.').locator('ins')).toContainText('No month was faster.');
  await script.getByRole('button', { name: 'Show' }).click();
  await expect(scenes(page).nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Escape');
  // The views that have the words say so too.
  await page.getByRole('button', { name: 'Storyboard', exact: true }).click();
  const cards = page.locator('.mc-beat');
  await expect(cards.nth(1).getByText('The AI suggests other words')).toBeVisible();
  await expect(cards.nth(0).getByText(/AI suggests/)).toBeHidden();
  await page.getByRole('button', { name: 'Script', exact: true }).click();
  const said = page.locator('.mc-said');
  await expect(page.getByText('The AI suggests other words')).toHaveCount(1);
  await sound(page);
  await said.nth(1).getByRole('button', { name: 'Show it' }).click();
  await expect(strip.locator('ins')).toContainText('Nothing got better.');
});

test('a suggestion that takes a scene out says so, and shows which', async ({ page, engine }) => {
  await open(page, engine);
  await engine.call('edit_clip', {
    path: CLIP,
    mode: 'suggest',
    reason: 'Nobody asked for it.',
    remove: ['by-month'],
  });
  await expect(page.getByText('1 suggestion', { exact: true })).toBeVisible(SOON);
  await page.keyboard.press('Shift+S');
  const strip = page.getByRole('region', { name: 'The suggestion that shows' });
  await expect(strip).toContainText('Nobody asked for it.');
  await expect(strip).toContainText('The scene “By month” is taken out');
  await expect(scenes(page)).toHaveCount(2);
  const beside = page.getByRole('button', { name: 'Side by side' });
  await beside.click();
  await expect(page.getByText('Before: By month')).toBeVisible();
  const before = page.frameLocator('iframe[title="Before"]');
  await expect(before.locator('.scene[data-shown] [data-dc-id="title"]')).toHaveText(
    /It has not improved/,
  );
  await sound(page);
  await page.getByRole('button', { name: 'Before', exact: true }).click();
  await expect(beside).toHaveAttribute('aria-pressed', 'false');
});

test('an accepted suggestion that is undone is the one that shows again', async ({
  page,
  engine,
}) => {
  await open(page, engine);
  await sooner(engine);
  await shorter(engine);
  await expect(page.getByText('2 suggestions', { exact: true })).toBeVisible(SOON);
  // Starting again goes on to the next, since they show already.
  await page.keyboard.press('Shift+S');
  const strip = page.getByRole('region', { name: 'The suggestion that shows' });
  await expect(strip).toContainText('The title waits');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(strip).toContainText('Four words are read');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(strip).toContainText('The title waits');
  await expect(strip).toContainText('1 of 2');
  await page.keyboard.press('Shift+S');
  await expect(strip).toContainText('Four words are read');
});

test('long words and the numbers of a chart are read before they are taken', async ({
  page,
  engine,
}) => {
  await open(page, engine);
  const text = `${'Fifteen days is a long time to wait. '.repeat(4)}Ask for less.`;
  await suggest(engine, 'set_text', { element: 'title', text }, 'It says more.');
  await expect(page.getByText('1 suggestion', { exact: true })).toBeVisible(SOON);
  await page.keyboard.press('Shift+S');
  const words = page.getByRole('group', { name: 'Other words' });
  await expect(words.locator('ins')).toContainText(/^Add Fifteen days .* Ask for less\.$/);
  await page.keyboard.press('ControlOrMeta+Backspace');
  await expect(words).toBeHidden();
  // Until the first one is gone, the key would open it again.
  await expect(page.getByText('1 suggestion', { exact: true })).toBeHidden();

  await engine.call('bind_data', {
    path: CLIP,
    file: 'days.csv',
    csv: 'month,days\nJanuary,14\nApril,16\nJuly,9\nOctober,15\n',
    mode: 'suggest',
    reason: 'July was better.',
  });
  await expect(page.getByText('1 suggestion', { exact: true })).toBeVisible(SOON);
  await page.keyboard.press('Shift+S');
  await expect(words).toContainText('July, days');
  await expect(words.locator('del')).toHaveText('Delete 15');
  await expect(words.locator('ins')).toHaveText('Add 9');
  await sound(page);
});

test('a long script that is suggested leaves the picture its room in a low window', async ({
  page,
  engine,
}) => {
  await open(page, engine);
  const long = `${'People wait for access every month of the year. '.repeat(4)}Nobody has asked why.`;
  const reason = 'It is easier to say, and it ends with what the people who watch can do. '.repeat(
    3,
  );
  const write = (mode: string, narration: object) =>
    engine.call('set_script', {
      path: CLIP,
      mode,
      narration,
      ...(mode === 'suggest' && { reason }),
    });
  await write('direct', { 'by-month': long });
  await write('suggest', {
    'by-month': long.replace('Nobody has asked why.', 'We should ask today.'),
    'the-wait': 'Other words. '.repeat(20),
    'the-ask': 'Ask today.',
  });
  await page.setViewportSize({ width: 720, height: 450 });
  await expect(page.getByRole('button', { name: 'Show it' })).toBeVisible(SOON);
  await page.keyboard.press('Shift+S');
  const words = page.getByRole('group', { name: 'Other words' });
  // What is different is whole, and not only the beginning of both.
  await expect(words.locator('del').nth(1)).toHaveText('Delete Nobody has asked why.');
  await expect(words.locator('ins').nth(1)).toHaveText('Add We should ask today.');
  const frame = async () => (await page.locator('.mc-frame').boundingBox())!.height;
  await expect.poll(frame).toBeGreaterThan(90);
  await words.focus();
  await words
    .locator('ins')
    .nth(1)
    .evaluate((it) => it.scrollIntoView({ block: 'center' }));
  await expect(words.locator('ins').nth(1)).toBeInViewport({ ratio: 1 });
  await sound(page);
});
