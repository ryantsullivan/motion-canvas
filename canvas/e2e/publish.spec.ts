import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { CLIP, expect, test, type Engine } from './engine';

const publishing = async (page: Page) => {
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Publish the clip' }).click();
};
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Publish the clip' });
const DRAWN = { timeout: 60_000 };

/** A clip that is drawn in a moment. */
const short = (engine: Engine) =>
  engine.call('edit_clip', {
    path: CLIP,
    remove: ['by-month', 'the-ask'],
    change: [{ id: 'the-wait', seconds: 1 }],
  });

async function sound(page: Page) {
  await page.evaluate(() =>
    Promise.allSettled(document.getAnimations().map((animation) => animation.finished)),
  );
  const { violations } = await new AxeBuilder({ page })
    .exclude('iframe')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
  ).toEqual([]);
}

test('a clip is published, plays, and says when it has changed since', async ({ page, engine }) => {
  test.setTimeout(150_000);
  await short(engine);
  await page.goto(engine.url);
  await expect(page.getByRole('heading', { name: 'Access on day one' })).toBeAttached();
  await publishing(page);
  await expect(dialog(page)).toContainText('Nothing is published yet.');
  await sound(page);
  await dialog(page).getByRole('button', { name: 'Publish version 1' }).click();
  await expect(dialog(page).getByRole('progressbar', { name: 'Publishing' })).toBeVisible();
  // It goes on while the dialog is closed.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Shift+p');
  await expect(dialog(page)).toContainText('The clip has not changed since version 1.', DRAWN);
  await expect(dialog(page).getByRole('button', { name: 'Publish version 2' })).toBeDisabled();
  await sound(page);
  const files = join(engine.root, CLIP, 'published/v1');
  expect(existsSync(join(files, 'clip.mp4')) && existsSync(join(files, 'poster.png'))).toBe(true);

  const video = dialog(page).getByRole('figure', { name: 'Access on day one' }).locator('video');
  await video.evaluate(async (player: HTMLVideoElement) => {
    player.muted = true;
    await player.play();
    if (!(player.duration > 0.9 && player.duration < 1.1)) throw new Error(`${player.duration}`);
  });
  // The last button has nothing to do now, and the keys stay in the dialog.
  expect(await dialog(page).evaluate((it) => it.contains(document.activeElement))).toBe(true);
  const [play, pause] = ['Play', 'Pause'].map((name) =>
    dialog(page).getByRole('button', { name, exact: true }),
  );
  await expect(play!).toBeAttached();
  await video.evaluate((player: HTMLVideoElement) => (player.playbackRate = 0.1));
  await video.click();
  await expect(pause!).toBeAttached();
  await page.keyboard.press('Space');
  await expect(play!).toBeAttached();
  await dialog(page).getByText('Transcript').click();
  await expect(dialog(page)).toContainText('Access on day one');

  // Claude changes the clip, and publishes it too.
  await engine.call('edit_clip', { path: CLIP, change: [{ id: 'the-wait', seconds: 1.2 }] });
  await expect(dialog(page)).toContainText('The clip has changed since version 1.');
  await engine.call('publish', { path: CLIP });
  await expect(dialog(page).getByRole('combobox', { name: 'Version' })).toHaveValue('2');
  await dialog(page).getByRole('combobox', { name: 'Version' }).selectOption('1');
  await expect(dialog(page)).toContainText(`${CLIP}/published/v1`);
});

test('publishing can be stopped, and leaves nothing behind', async ({ page, engine }) => {
  await page.goto(engine.url);
  await expect(page.getByRole('listbox', { name: 'Scenes' }).getByRole('option')).toHaveCount(3);
  await publishing(page);
  await dialog(page).getByRole('button', { name: 'Publish version 1' }).click();
  await dialog(page).getByRole('button', { name: 'Stop' }).click();
  await expect(dialog(page).getByRole('button', { name: 'Publish version 1' })).toBeEnabled();
  expect(existsSync(join(engine.root, CLIP, 'published/v1'))).toBe(false);
});

test('a stop counts before the engine has answered', async ({ page, engine }) => {
  let stopped = false;
  await page.route('**/api/motion/publish', async (route) => {
    await new Promise((done) => setTimeout(done, 500));
    await route.continue();
  });
  await page.route('**/api/motion/publish/stop', async (route) => {
    stopped = true;
    await route.continue();
  });
  await page.goto(engine.url);
  await publishing(page);
  await dialog(page).getByRole('button', { name: 'Publish version 1' }).click();
  await dialog(page).getByRole('button', { name: 'Stop' }).click();
  await expect.poll(() => stopped).toBe(true);
  await expect(dialog(page).getByRole('button', { name: 'Publish version 1' })).toBeEnabled();
});

test('a deck becomes a clip', async ({ page, engine }) => {
  const deck = join(engine.root, 'decks/review.deck');
  mkdirSync(join(deck, 'slides'), { recursive: true });
  mkdirSync(join(deck, 'notes'));
  const put = (file: string, content: object | string) =>
    writeFileSync(
      join(deck, file),
      typeof content === 'string' ? content : JSON.stringify(content),
    );
  put('deck.json', { version: 1, title: 'Access review', slides: ['s-1', 's-2'] });
  for (const [id, text] of [
    ['s-1', 'Fifteen days to wait'],
    ['s-2', 'Ask early'],
  ])
    put(`slides/${id}.json`, { id, elements: [{ id: 'e', zone: 'title', type: 'text', text }] });
  put('notes/s-1.md', 'New colleagues wait fifteen days.\n');

  await page.setViewportSize({ width: 720, height: 800 });
  await page.goto(engine.home);
  await page.getByRole('button', { name: 'Import a deck' }).click();
  const importing = page.getByRole('dialog', { name: 'Import a deck' });
  await expect(importing).toContainText('2 slides, decks/review.deck');
  await sound(page);
  // It goes on while the dialog is closed, and waits there with what it has to say.
  await page.route('**/api/motion/decks', async (route) => {
    if (route.request().method() === 'POST') await new Promise((done) => setTimeout(done, 500));
    await route.continue();
  });
  await importing.getByRole('button', { name: /Access review/ }).click();
  const answered = page.waitForResponse((answer) => answer.request().method() === 'POST');
  await page.keyboard.press('Escape');
  await expect(importing).toBeHidden();
  await answered;
  await page.getByRole('button', { name: 'Import a deck' }).click();
  // Nothing here draws decks, and it says what that means for the clip.
  await expect(importing).toContainText('The clip is ready.');
  await expect(importing).toContainText('Install the deck canvas');
  await sound(page);
  await importing.getByRole('link', { name: 'Open the clip' }).click();
  await expect(page.getByRole('heading', { name: 'Access review' })).toBeAttached();
  await expect(page.getByText('Fifteen days to wait').first()).toBeVisible();
  const script = readFileSync(join(engine.root, 'clips/access-review/script.md'), 'utf8');
  expect(script).toContain('New colleagues wait fifteen days.');
});
