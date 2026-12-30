// The bar at the top, which every canvas has: its order, its keys, and what it does in a narrow window.
import { barProblems } from '../../vendor/canvas-design/plugin/bar-check.mjs';
import type { Locator } from '@playwright/test';
import { CLIP, expect, test, type Engine } from './engine';

const SOON = { timeout: 10_000 };
async function suggest(engine: Engine, text = 'Nothing got better') {
  await engine.call('set_text', {
    path: CLIP,
    scene: 'by-month',
    mode: 'suggest',
    reason: 'Says it plainly.',
    element: 'title',
    text,
  });
}

test('the bar has everything in its place, and gives up words, views and more as it narrows', async ({
  page,
  engine,
}) => {
  await page.goto(engine.url);
  await expect(page.getByRole('listbox', { name: 'Scenes' })).toBeVisible(SOON);
  expect(
    await barProblems(page, { own: ['Storyboard', 'Scenes', 'Script'], presents: true }),
  ).toEqual([]);
  await page.setViewportSize({ width: 620, height: 800 });
  await expect(page.getByRole('button', { name: 'More', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Script' }).click();
  await expect(page.locator('.mc-script')).toBeVisible();
  expect(
    await page.locator('.dc-topbar').evaluate((bar) => bar.scrollWidth <= bar.clientWidth),
  ).toBe(true);
});

test('the shared keys go through what the AI suggests, also while words are typed', async ({
  page,
  engine,
}) => {
  await page.goto(engine.url);
  await expect(page.getByRole('listbox', { name: 'Scenes' })).toBeVisible(SOON);
  await suggest(engine);
  await expect(page.getByRole('button', { name: 'Review 1: 1 suggestion' })).toBeVisible(SOON);
  await page.keyboard.press('ControlOrMeta+Alt+r');
  const panel = page.getByRole('complementary', { name: 'Suggestions and comments' });
  // Accept comes before Reject wherever both stand.
  await expect(panel.locator('article footer button')).toHaveText(['Show', 'Accept', 'Reject']);
  await page.keyboard.press('Alt+m');
  await panel.getByRole('textbox', { name: 'Comment', exact: true }).fill('Is this true?');
  await page.keyboard.press('ControlOrMeta+Alt+.');
  const strip = page.getByRole('region', { name: 'The suggestion that shows' });
  await expect(strip.getByRole('button', { name: /^(Accept|Reject)$/ })).toHaveText([
    'Accept',
    'Reject',
  ]);
  await page.keyboard.press('ControlOrMeta+Alt+Backspace');
  await expect(strip).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Review', exact: true })).toBeVisible();
});

test('the key that accepts a suggestion neither posts a comment nor leaves a field', async ({
  page,
  engine,
}) => {
  await page.goto(engine.url);
  await expect(page.getByRole('listbox', { name: 'Scenes' })).toBeVisible(SOON);
  const strip = page.getByRole('region', { name: 'The suggestion that shows' });
  let said = 0;
  const length = page.getByRole('textbox', { name: 'Length of the scene' });
  const accepted = async (field: Locator, words: string) => {
    await suggest(engine, `Nothing got better, ${++said}`);
    await expect(page.getByRole('button', { name: 'Review 1: 1 suggestion' })).toBeVisible(SOON);
    await field.fill(words);
    await page.keyboard.press('ControlOrMeta+Alt+.');
    await expect(strip).toBeVisible();
    await field.focus();
    await page.keyboard.press('ControlOrMeta+Alt+Enter');
    await expect(strip).toHaveCount(0);
    await expect(field).toHaveValue(words);
    await expect(field).toBeFocused();
  };
  // The scene that the suggestion is for.
  await page.getByRole('listbox', { name: 'Scenes' }).getByRole('option').nth(1).click();
  await accepted(length, '7');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Alt+m');
  const comment = page.getByRole('textbox', { name: 'Comment', exact: true });
  await accepted(comment, 'Is this true?');
  await expect(page.getByRole('article', { name: 'New comment on By month' })).toBeVisible();
  await expect(page.locator('.dc-comment')).toHaveCount(0);
});

test('the theme is chosen in the View menu and stays', async ({ page, engine }) => {
  await page.goto(engine.url);
  await page.getByRole('button', { name: 'View', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Theme' }).press('ArrowRight');
  await page.getByRole('menuitemcheckbox', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('Present plays the clip on the whole screen, also from the storyboard', async ({
  page,
  engine,
}) => {
  await page.goto(engine.url);
  await page.getByRole('button', { name: 'Storyboard', exact: true }).click();
  await page.getByRole('button', { name: 'Present', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => document.fullscreenElement?.className))
    .toContain('mc-preview');
});
