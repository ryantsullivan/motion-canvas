// The story that the plan ends its second phase with, from one line in the terminal to a clip in a deck,
// with nobody stepping in. What Claude would write is written out here.
import { execFileSync, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, startEngine, test as base, type Engine } from './engine';

const HAS_FFMPEG = spawnSync('ffmpeg', ['-version']).status === 0;
const PATH = 'clips/onboarding-numbers';
const SOON = { timeout: 5000 };

const test = base.extend({
  // A project with nothing in it that the story needs.
  // eslint-disable-next-line no-empty-pattern
  engine: async ({}, give) => {
    const engine = await startEngine({ empty: true });
    await give(engine);
    await engine.stop();
  },
  launchOptions: async ({ launchOptions }, give) => {
    const args = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'];
    await give({ ...launchOptions, args });
  },
});

async function ask<T>(engine: Engine, name: string, args: object): Promise<T> {
  const { content } = JSON.parse(await engine.call(name, args)) as { content: { text?: string }[] };
  return JSON.parse(content[0]!.text!) as T;
}

/** The five beats, with the words of each and what is said. */
const BEATS = [
  ['the-wait', 'The wait', 8, 'A new starter waits 15 days', 'A new starter waits fifteen days.'],
  ['the-steps', 'The steps', 8, 'Five teams, one after another', 'Five teams each take a turn.'],
  ['the-cost', 'The cost', 10, 'Three weeks of work, lost', 'That is three weeks of work, lost.'],
  ['the-fix', 'The fix', 8, 'Ask all five on the same day', 'Ask all five on the same day.'],
  ['the-ask', 'The ask', 6, 'Send the form before day one', 'So send the form before day one.'],
] as const;

const drawn = (words: string, n: number) => ({
  source: `import { color, font } from '@kit';

export default function Beat() {
  return (
    <g fontFamily={font.sans}>
      <rect width={1920} height={1080} fill={color.canvas} />
      <text data-dc-id="title" x={160} y={330} fontSize={96} fontWeight={600} fill={color.text}>
        ${words}
      </text>
      <rect data-dc-id="bar" x={160} y={560} width={${400 + n * 250}} height={160} fill={color.accent} />
    </g>
  );
}
`,
  timeline: {
    version: 1,
    tracks: {
      title: { enter: { at: 0.2, dur: 0.6, preset: 'rise' } },
      bar: { enter: { at: 1, dur: 0.8, preset: 'grow-right' } },
    },
  },
});

const scene = (page: Page) => page.frameLocator('iframe[title="Preview"]');
const element = (page: Page, id: string) =>
  scene(page).locator(`.scene[data-shown] [data-dc-id="${id}"]`);
const scenes = (page: Page) => page.getByRole('listbox', { name: 'Scenes' }).getByRole('option');
const panel = (page: Page) => page.getByRole('complementary', { name: 'Suggestions and comments' });

/** Say something about a stretch of the scene that is open, in seconds of it. */
async function comment(page: Page, from: number, to: number, long: number, words: string) {
  const lane = page.getByRole('group', { name: 'Comments on this scene' });
  const box = (await lane.boundingBox())!;
  const x = (at: number) => box.x + (box.width * at) / long;
  await page.mouse.move(x(from), box.y + 10);
  await page.mouse.down();
  await page.mouse.move(x(to), box.y + 10, { steps: 6 });
  await page.mouse.up();
  const field = panel(page).getByRole('textbox', { name: 'Comment', exact: true });
  await expect(field).toBeFocused();
  await field.fill(words);
  await field.press('ControlOrMeta+Enter');
  await expect(lane.getByRole('button', { name: new RegExp(words) })).toBeVisible();
}

test('one line becomes a clip that both have worked on, and it plays in a deck', async ({
  page,
  engine,
}) => {
  test.setTimeout(300_000);
  // Claude has asked who watches, where it plays and how long, and drafts five beats.
  const made = await engine.call('new_clip', {
    path: PATH,
    title: 'Access on day one',
    claim: 'New starters could have access on their first day.',
    audience: 'Everyone, new to it',
    place: 'The all-hands, on a large screen',
    seconds: 40,
    scenes: BEATS.map(([id, name, seconds, words]) => ({ id, name, seconds, words })),
  });
  await engine.call('set_script', {
    path: PATH,
    narration: Object.fromEntries(BEATS.map(([id, , , , said]) => [id, said])),
  });
  await page.goto(/http:\/\/[^\s"\\)]+/.exec(made)![0]);
  // It opens as a storyboard, as long as was asked for.
  const cards = page.locator('.mc-beat');
  await expect(cards).toHaveCount(5);

  // The scenes fill in while the person watches.
  await page.keyboard.press('Alt+4');
  for (const [n, [id, , , words]] of BEATS.entries()) {
    await engine.call('write_scene', { path: PATH, scene: id, ...drawn(words, n) });
    await scenes(page).nth(n).click();
    await expect(element(page, 'title')).toHaveText(words, SOON);
  }

  // The third scene is dragged shorter: ten seconds to eight, in a strip of forty.
  const strip = (await page.locator('.mc-whole .mc-line-track').boundingBox())!;
  const edge = (await page.locator('.mc-whole .mc-edge').nth(2).boundingBox())!;
  await page.mouse.move(edge.x + 4, edge.y + 10);
  await page.mouse.down();
  await page.mouse.move(edge.x + 4 - (2 * strip.width) / 40, edge.y + 10, { steps: 6 });
  await page.mouse.up();
  const outline = () =>
    ask<{ seconds: number; scenes: { seconds: number }[] }>(engine, 'outline', { path: PATH });
  await expect.poll(async () => (await outline()).scenes[2]!.seconds).toBeCloseTo(8, 0);

  // 15 days are 14, typed on the frame.
  await scenes(page).nth(0).click();
  const box = (await element(page, 'title').boundingBox())!;
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  const field = scene(page).getByRole('textbox', { name: 'Words' });
  await field.fill('A new starter waits 14 days');
  await field.press('Escape');
  await expect
    .poll(() => engine.call('read_scene', { path: PATH, scene: 'the-wait' }))
    .toContain('waits 14 days');

  // Their own voice, a scene at a time.
  await page.keyboard.press('Shift+R');
  const recorder = page.getByRole('region', { name: 'Record narration' });
  await recorder.getByRole('button', { name: 'Record', exact: true }).click();
  await expect(recorder.getByRole('button', { name: 'Next scene' })).toBeEnabled();
  for (const [n] of BEATS.entries()) {
    await page.waitForTimeout(1200);
    if (n < BEATS.length - 1) await page.keyboard.press('Space');
  }
  await recorder.getByRole('button', { name: 'Finish' }).click();
  await expect(recorder).toContainText('5 scenes have their part of it');
  await recorder.getByRole('button', { name: 'Done' }).click();

  // Two comments between second 18 and 22 of the clip, which are 2 to 6 of the third scene.
  await scenes(page).nth(2).click();
  await expect(element(page, 'title')).toHaveText(BEATS[2][3]);
  await page.keyboard.press('Alt+c');
  await comment(page, 2, 4, 8, 'The bar comes too late');
  await comment(page, 4.2, 6, 8, 'Say it in fewer words');

  // Claude answers both with a suggestion.
  const { requests } = await ask<{ requests: { thread: string }[] }>(engine, 'get_feedback', {
    path: PATH,
  });
  const thread = (words: string) =>
    requests.find((each) => JSON.stringify(each).includes(words))!.thread;
  const [late, long] = [thread('too late'), thread('fewer words')];
  await engine.call('set_timing', {
    path: PATH,
    scene: 'the-cost',
    thread: late,
    tracks: { bar: { enter: { at: 0.4 } } },
    reason: 'The bar arrives with the title.',
  });
  await engine.call('set_text', {
    path: PATH,
    scene: 'the-cost',
    element: 'title',
    thread: long,
    text: 'Three weeks lost',
    reason: 'Three words are read at once.',
  });
  for (const [id, body] of [
    [late, 'I suggest that it arrives with the title.'],
    [long, 'I suggest three words.'],
  ] as const)
    await engine.call('reply', { path: PATH, thread: id, body });

  // Ghost bars on the timeline, and nothing has moved.
  const ghost = page.locator('[data-row="bar"] .mc-ghost');
  await expect(ghost).toBeVisible(SOON);
  await expect(element(page, 'title')).toHaveText(BEATS[2][3]);
  // One is taken.
  await ghost.getByRole('button').click();
  await page.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(page.getByText('The change is in the clip.')).toBeVisible();
  const { timeline } = await ask<{
    timeline: { tracks: { bar: { enter: { at: number } } } };
  }>(engine, 'read_scene', { path: PATH, scene: 'the-cost' });
  expect(timeline.tracks.bar.enter.at).toBe(0.4);
  if (process.env.NORTH_STAR) await page.screenshot({ path: process.env.NORTH_STAR });

  // Captions from what is said, and the video with them.
  test.skip(!HAS_FFMPEG, 'The rest needs ffmpeg.');
  await engine.call('set_captions', {
    path: PATH,
    cues: BEATS.map(([id, , , , text]) => ({ scene: id, at: 0, until: 4, text })),
  });
  const { file } = await ask<{ file: string }>(engine, 'export', {
    path: PATH,
    height: 360,
    captions: 'picture',
  });
  const { streams, format } = JSON.parse(
    execFileSync('ffprobe', [
      ...['-v', 'error', '-show_streams', '-show_format', '-of', 'json'],
      join(engine.root, file),
    ]).toString(),
  ) as { streams: { codec_type: string }[]; format: { duration: string } };
  expect(streams.map(({ codec_type }) => codec_type).sort()).toEqual(['audio', 'video']);
  expect(Number(format.duration)).toBeCloseTo((await outline()).seconds, 0);

  // A deck asks for the clip by the contract that the canvases share, and gets a video that plays.
  const { embed } = await ask<{ embed: { kind: string; src: string; view: string } }>(
    engine,
    'publish',
    { path: PATH },
  );
  expect(embed).toMatchObject({ kind: 'motion', src: PATH, view: 'v1' });
  const plays = await page.evaluate(async (query) => {
    const answer = await fetch(`/api/embed?${query}`);
    const { video } = (await answer.json()) as { video: { files: { url: string }[] } };
    const player = document.createElement('video');
    const [first] = video.files;
    player.src = first!.url;
    player.muted = true;
    await player.play();
    return player.duration;
  }, new URLSearchParams(embed).toString());
  expect(plays).toBeCloseTo((await outline()).seconds, 0);
});
