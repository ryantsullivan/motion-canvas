// The pictures of the README, taken from the real engine on the example clip: `pnpm pictures`. Each one
// also proves that what the README shows still works.
import { cpSync, mkdirSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Page } from '@playwright/test';
import { CLIP, expect, test } from '../e2e/engine';

const OUT =
  process.env.PICTURES_OUT ?? fileURLToPath(new URL('../../assets/readme', import.meta.url));

async function picture(page: Page, name: string) {
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: join(OUT, `${name}.png`), caret: 'hide' });
}

test.beforeEach(async ({ page, engine }) => {
  await page.goto(engine.url);
  const scenes = page.getByRole('listbox', { name: 'Scenes' });
  await expect(scenes.locator('img')).toHaveCount(3, { timeout: 60_000 });
  await scenes.getByRole('option').nth(1).click();
  await expect(preview(page, 'title')).toBeVisible();
  await page.mouse.move(400, 20);
});

const preview = (page: Page, id: string) =>
  page
    .frameLocator('iframe[title="Preview"]')
    .locator(`.scene[data-shown] [data-dc-id="${id}"]`)
    .first();
const row = (page: Page, name: string) => page.getByRole('rowheader', { name, exact: true });

test('the canvas', async ({ page }) => {
  await row(page, 'Last bar').click();
  await page.mouse.move(400, 20);
  await expect(page.locator('.mc-outline[data-kind="picked"]')).toBeVisible();
  await picture(page, 'canvas');
});

test('a number that counts up, on the timeline', async ({ page }) => {
  await page.getByRole('option', { name: /The wait/ }).click();
  await row(page, 'Number').click();
  const ruler = (await page.getByRole('slider', { name: 'Time in the scene' }).boundingBox())!;
  await page.mouse.click(ruler.x + (ruler.width * 1.1) / 4, ruler.y + 8);
  await page.mouse.move(400, 20);
  await expect(page.locator('.mc-now')).toHaveText('0:01.1');
  await picture(page, 'timeline');
});

test('a change by AI', async ({ page, engine }) => {
  await engine.call('set_timing', {
    path: CLIP,
    scene: 'by-month',
    tracks: {
      bar: { enter: { at: 1.4, stagger: 0.4 } },
      'last-bar': { enter: { at: 3 } },
    },
  });
  await expect(page.locator('.mc-outline[data-kind="claude"]').first()).toBeVisible();
  await picture(page, 'ai');
});

test('a comment that AI answers', async ({ page, engine }) => {
  await row(page, 'Title').click();
  const lane = (await page.getByRole('group', { name: 'Comments on this scene' }).boundingBox())!;
  await page.mouse.move(lane.x + lane.width * 0.02, lane.y + 10);
  await page.mouse.down();
  await page.mouse.move(lane.x + lane.width * 0.33, lane.y + 10, { steps: 5 });
  await page.mouse.up();
  const field = page.getByRole('textbox', { name: 'Comment', exact: true });
  await field.fill('Too early. Let the bars come first.');
  await field.press('ControlOrMeta+Enter');
  await expect(page.getByText(/Sent to the AI|Kept for the AI/)).toBeVisible();
  let thread = '';
  await expect
    .poll(async () => {
      const waiting = await engine.call('get_feedback', { path: CLIP });
      return (thread = /thread\\*":\s*\\*"(t-[^"\\]+)/.exec(waiting)?.[1] ?? '');
    })
    .not.toBe('');
  await engine.call('set_timing', {
    path: CLIP,
    scene: 'by-month',
    thread,
    reason: 'The title waits until the first bars are there.',
    tracks: { title: { enter: { at: 1.9 } } },
  });
  await engine.call('reply', {
    path: CLIP,
    thread,
    body: 'I suggest that it arrives at 1.9 s, once the first three bars are there.',
  });
  await expect(page.locator('.mc-ghost')).toBeVisible();
  // The mark of what Claude did last goes by itself.
  await page.mouse.move(400, 20);
  await page.waitForTimeout(5500);
  await picture(page, 'comments');
});

test('a suggestion beside the scene as it is', async ({ page, engine }) => {
  await engine.call('set_text', {
    path: CLIP,
    scene: 'by-month',
    element: 'title',
    text: 'Fifteen days, all year long',
    mode: 'suggest',
    reason: 'Says the number that the last bar shows.',
  });
  await page.getByRole('button', { name: 'Show it' }).click();
  await page.keyboard.press('Shift+B');
  await expect(preview(page, 'title')).toHaveText('Fifteen days, all year long');
  await expect(
    page.frameLocator('iframe[title="Before"]').locator('[data-dc-id="title"]'),
  ).toBeVisible();
  await page.mouse.move(400, 20);
  await page.waitForTimeout(5500);
  await picture(page, 'suggestion');
});

test('a chart and its rows', async ({ page, engine }) => {
  const example = fileURLToPath(new URL('../../examples/request-flow', import.meta.url));
  cpSync(example, join(engine.root, 'clips/request-flow'), { recursive: true });
  const opened = await engine.call('open_clip', { path: 'clips/request-flow' });
  await page.goto(/http:\/\/[^\s"\\)]+/.exec(opened)![0]);
  const scenes = page.getByRole('listbox', { name: 'Scenes' });
  await expect(scenes.locator('img')).toHaveCount(3, { timeout: 60_000 });
  await scenes.getByRole('option').nth(1).click();
  await row(page, 'Days').click();
  await expect(page.getByRole('textbox', { name: /^days, / }).first()).toBeVisible();
  // Before the bars go on to the rows of the second file.
  const ruler = (await page.getByRole('slider', { name: 'Time in the scene' }).boundingBox())!;
  await page.mouse.click(ruler.x + (ruler.width * 3) / 7, ruler.y + 8);
  await page.mouse.move(400, 20);
  await page.waitForTimeout(500);
  await picture(page, 'chart');
});

test('a sound that is picked', async ({ page }) => {
  await page.locator('[data-sound="bed"]').click();
  await expect(page.getByRole('complementary', { name: 'Properties' })).toContainText('Volume');
  await page.mouse.move(400, 20);
  await picture(page, 'sound');
});

test('narration that is being recorded', async ({ page }) => {
  await page.keyboard.press('Shift+R');
  await page.getByRole('button', { name: 'Record', exact: true }).click();
  const recorder = page.getByRole('region', { name: 'Record narration' });
  const next = recorder.getByRole('button', { name: 'Next scene' });
  await expect(next).toBeEnabled({ timeout: 8000 });
  await page.waitForTimeout(2500);
  await page.mouse.move(400, 20);
  await picture(page, 'narration');
});

/** Give the page a made-up screen and a drawn person in place of devices. */
const pretend = () => {
  const drawn = (width: number, height: number, draw: (on: CanvasRenderingContext2D) => void) => {
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    const on = canvas.getContext('2d')!;
    // Again and again, since a stream has a frame only when something is drawn.
    draw(on);
    setInterval(() => draw(on), 100);
    return canvas.captureStream(10);
  };
  const box = (
    on: CanvasRenderingContext2D,
    fill: string,
    ...at: [number, number, number, number]
  ) => {
    on.fillStyle = fill;
    on.beginPath();
    on.roundRect(...at, 10);
    on.fill();
  };
  const person = (on: CanvasRenderingContext2D) => {
    box(on, '#cfd8cf', -20, -20, 1320, 760);
    box(on, '#f3efe4', 90, 70, 300, 380);
    box(on, '#a9c4d6', 110, 90, 260, 340);
    box(on, '#8a6b4f', 900, 300, 300, 22);
    box(on, '#c2703d', 930, 190, 40, 110);
    box(on, '#3f6b5c', 980, 170, 36, 130);
    box(on, '#d9a441', 1026, 200, 44, 100);
    const round = (fill: string, x: number, y: number, w: number, h: number) => {
      on.fillStyle = fill;
      on.beginPath();
      on.ellipse(x, y, w, h, 0, 0, 7);
      on.fill();
    };
    round('#2f2622', 640, 285, 150, 170);
    round('#2c5a85', 640, 760, 330, 260);
    box(on, '#b57c5a', 590, 420, 100, 130);
    round('#c68b67', 640, 320, 112, 145);
    round('#2f2622', 640, 200, 120, 62);
    round('#2f2622', 598, 315, 9, 12);
    round('#2f2622', 682, 315, 9, 12);
    on.strokeStyle = '#7d3f2c';
    on.lineWidth = 8;
    on.lineCap = 'round';
    on.beginPath();
    on.arc(640, 365, 42, 0.5, 2.64);
    on.stroke();
  };
  const screen = (on: CanvasRenderingContext2D) => {
    box(on, '#ffffff', -20, -20, 1960, 1120);
    box(on, '#eef1f5', 0, 0, 1920, 90);
    on.fillStyle = '#1d2733';
    on.font = '600 40px Inter, sans-serif';
    on.fillText('Access requests', 60, 60);
    on.font = '34px Inter, sans-serif';
    const rows = [
      'Laptop',
      'Mail and calendar',
      'Building pass',
      'Finance system',
      'Shared folders',
    ];
    rows.forEach((name, i) => {
      const y = 170 + i * 150;
      box(on, '#f6f8fa', 60, y, 1800, 120);
      on.fillStyle = '#1d2733';
      on.fillText(name, 110, y + 72);
      box(on, i < 3 ? '#cfe8d8' : '#f7e3b8', 800, y + 30, 230, 60);
      on.fillStyle = i < 3 ? '#1c5a38' : '#6b4a06';
      on.fillText(i < 3 ? 'Ready' : 'Waiting', 850, y + 72);
    });
  };
  const { mediaDevices } = navigator;
  const ask = mediaDevices.getUserMedia.bind(mediaDevices);
  mediaDevices.getUserMedia = (what) =>
    what?.video ? Promise.resolve(drawn(1280, 720, person)) : ask(what);
  mediaDevices.getDisplayMedia = () => Promise.resolve(drawn(1920, 1080, screen));
  const all = mediaDevices.enumerateDevices.bind(mediaDevices);
  mediaDevices.enumerateDevices = async () =>
    (await all()).map((device) => ({
      kind: device.kind,
      deviceId: device.deviceId,
      groupId: device.groupId,
      label: device.kind === 'audioinput' ? 'Built-in microphone' : 'Built-in camera',
      toJSON: () => ({}),
    }));
};

test('a recording of the screen and the camera', async ({ page, engine }) => {
  await page.addInitScript(pretend);
  await page.goto(engine.url);
  await page.getByRole('button', { name: 'Record screen or camera' }).click();
  await page.getByRole('button', { name: 'Record', exact: true }).click();
  await expect(page.locator('.mc-elapsed')).toHaveText(/0:03/, { timeout: 12_000 });
  await page.mouse.move(700, 20);
  await picture(page, 'record');
});

test('a video that is split, and captions to check', async ({ page, engine }) => {
  test.setTimeout(240_000);
  // Another clip stands in for a recording: a short film of the scene with the bars.
  await engine.call('export', { path: CLIP, scene: 'by-month', height: 720 });
  const made = readdirSync(join(engine.root, CLIP, 'build')).find((file) => file.endsWith('.mp4'))!;
  const recording = join(engine.root, 'Dashboard tour.mp4');
  renameSync(join(engine.root, CLIP, 'build', made), recording);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Add a video or photo' }).click();
  await (await chooser).setFiles(recording);
  const mine = page.getByRole('option', { name: /Dashboard tour/ });
  await expect(mine).toHaveAttribute('aria-selected', 'true', { timeout: 60_000 });
  await engine.call('set_captions', {
    path: CLIP,
    scene: 'dashboard-tour',
    mode: 'direct',
    cues: [
      { at: 0.4, until: 3, text: 'This is the wait for access, month by month.' },
      { at: 3.2, until: 6, text: 'It is still fifteen days in October.' },
    ],
  });
  await expect(page.getByText('2 to check')).toBeVisible();
  const ruler = (await page.getByRole('slider', { name: 'Time in the scene' }).boundingBox())!;
  const to = (part: number) => page.mouse.click(ruler.x + ruler.width * part, ruler.y + 8);
  await to(0.38);
  await page.keyboard.press('s');
  await expect(page.locator('.mc-piece')).toHaveCount(2);
  await to(0.75);
  await page.mouse.move(400, 20);
  // The page plays a copy that is easy to jump in.
  await expect(page.locator('.mc-film-waits')).toHaveCount(0, { timeout: 60_000 });
  await page.waitForTimeout(1000);
  await picture(page, 'video');
});

test('an export', async ({ page }) => {
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByRole('menuitem', { name: /Choose a format/ }).click();
  await page.getByRole('combobox', { name: 'Size' }).selectOption('720');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.getByText('The video is ready.')).toBeVisible({ timeout: 80_000 });
  await picture(page, 'export');
});

test('comments in an exported web page', async ({ page, engine }) => {
  const answer = await engine.call('export', { path: CLIP, format: 'html' });
  const { content } = JSON.parse(answer) as { content: { text: string }[] };
  const { file } = JSON.parse(content[0]!.text) as { file: string };
  await page.clock.setFixedTime('2026-01-15T10:20:00');
  await page.goto(pathToFileURL(join(engine.root, file)).href);
  const place = page.getByRole('slider', { name: 'Place in the clip' });
  await place.fill('2.5');
  await page.getByRole('button', { name: 'Comments' }).click();
  const said = page.getByRole('complementary', { name: 'Comments' });
  await said.getByRole('textbox', { name: 'Your name' }).fill('Grace');
  const field = said.getByRole('textbox', { name: 'Comment at' });
  await field.fill('Say that this is an average.');
  await field.press('Control+Enter');
  await place.fill('9');
  await field.fill('Can October be the first thing that I see?');
  await field.press('Control+Enter');
  await expect(said.getByRole('listitem')).toHaveCount(2);
  await page.mouse.move(400, 20);
  await picture(page, 'web-page');
});

test('a published version', async ({ page, engine }) => {
  test.setTimeout(240_000);
  await engine.call('publish', { path: CLIP });
  await page.keyboard.press('Shift+p');
  const dialog = page.getByRole('dialog', { name: 'Publish the clip' });
  await expect(dialog).toContainText('The clip has not changed since version 1.');
  await expect(dialog.locator('video')).toBeVisible();
  // The browser's own wheel turns until it has looked at the video.
  await page.waitForTimeout(2000);
  await page.mouse.move(400, 20);
  await picture(page, 'publish');
});

test('the storyboard', async ({ page, engine }) => {
  // Two scenes that are only planned, as in the middle of making a clip.
  await engine.call('edit_clip', {
    path: CLIP,
    seconds: 25,
    add: [
      {
        name: 'What it costs',
        seconds: 4,
        words: 'That is three weeks of work, for every new starter.',
        picture: 'Fifteen squares that stay empty, one for each day.',
        after: 'by-month',
      },
      {
        name: 'Who can fix it',
        seconds: 4,
        words: 'A team lead can ask two weeks ahead.',
        picture: 'One person, and a form with a single line.',
      },
    ],
  });
  await page.getByRole('button', { name: 'Storyboard' }).click();
  await expect(page.locator('.mc-beat img')).toHaveCount(3, { timeout: 60_000 });
  await page.mouse.move(400, 20);
  await picture(page, 'storyboard');
});

test('the script', async ({ page }) => {
  await page.getByRole('button', { name: 'Script' }).click();
  await page
    .getByRole('textbox', { name: 'Narration of The ask' })
    .fill(
      'So ask for access before the first day. It takes one form, and two weeks of notice, and then day one is a day of work.',
    );
  await page.getByRole('heading', { name: 'Script' }).click();
  await expect(page.locator('.mc-said img')).toHaveCount(3, { timeout: 60_000 });
  await expect(page.getByRole('button', { name: /^Make the scene/ })).toBeVisible();
  await page.mouse.move(400, 20);
  await picture(page, 'script');
});

test('the dark theme', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.getByRole('option', { name: /The ask/ }).click();
  await row(page, 'Access').click({ button: 'right' });
  await expect(page.getByRole('menu')).toBeVisible();
  await page.waitForTimeout(300);
  await picture(page, 'dark');
});

test('the brief of a new clip', async ({ page, engine }) => {
  await engine.call('new_clip', { path: 'clips/day-one', title: 'Day one' });
  await page.goto(engine.url.replace(/motion(%3A|:)[^&]*/, 'motion$1clips%2Fday-one'));
  await page
    .getByRole('textbox', { name: 'What the clip is about' })
    .fill(
      'New starters wait 15 days for access to our systems, and could have it on day one. Five teams approve in turn. We want managers to send the access form before the first day.',
    );
  await page.getByRole('textbox', { name: 'Who watches' }).fill('Team leads');
  await page.getByRole('textbox', { name: 'Where it plays' }).fill('Our monthly meeting');
  await page.getByLabel('Length wanted').fill('30');
  await page.getByLabel('Length wanted').blur();
  await page.mouse.move(700, 5);
  await picture(page, 'brief');
});

test('the templates', async ({ page, engine }) => {
  await page.goto(engine.home);
  const templates = page.getByRole('region', { name: 'Start from a template' });
  await expect(templates.locator('img')).toHaveCount(6, { timeout: 60_000 });
  await page.mouse.move(700, 5);
  await picture(page, 'templates');
});
