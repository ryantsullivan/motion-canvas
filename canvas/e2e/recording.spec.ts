// Recordings of the screen and the camera, the captions of what is said in them, and the AI voice. The
// browser pretends the devices, and what a model would hear is put where the engine keeps it.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { sound as accessible } from './axe';
import { CLIP, expect, silence, test, type Engine } from './engine';

test.use({
  launchOptions: async ({ launchOptions }, give) => {
    const args = [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--auto-select-desktop-capture-source=Entire screen',
    ];
    await give({ ...launchOptions, args });
  },
});

interface Piece {
  src: string;
  in?: number;
  out: number;
  muted?: boolean;
}
interface Saved {
  audio: { id: string; generated?: boolean; scene?: string }[];
  scenes: { id: string; seconds: number }[];
}
const saved = (engine: Engine) => JSON.parse(engine.file('clip.json')) as Saved;
const films = (engine: Engine, scene: string) => {
  const { tracks } = JSON.parse(engine.file(`scenes/${scene}.timeline.json`)) as {
    tracks: Record<string, { film: Piece[] }>;
  };
  return Object.fromEntries(Object.entries(tracks).map(([id, { film }]) => [id, film]));
};
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
const pick = async (page: Page, list: string, option: string) => {
  await page.getByRole('combobox', { name: list }).click();
  await page.getByRole('option', { name: option }).click();
};

async function open(page: Page, engine: Engine) {
  await page.goto(engine.url);
  await expect(page.getByRole('button', { name: 'Record screen or camera' })).toBeEnabled();
}

/** A second of silence as a sound file of the clip. */
function quiet(engine: Engine, src: string) {
  mkdirSync(join(engine.root, CLIP, 'media'), { recursive: true });
  writeFileSync(join(engine.root, CLIP, src), silence(1));
}

/** Record for a moment, as the dialog is set. */
async function record(page: Page) {
  await press(page, 'Record');
  await expect(page.locator('.mc-elapsed')).toHaveText(/0:(0[1-9]|[1-5]\d)/);
  await press(page, 'Stop');
}

/** Put what was said in a recording where the engine keeps it, once the engine has looked at the file. */
async function heard(engine: Engine, src: string, said: object[]) {
  const kept = join(engine.root, CLIP, 'build/.preview');
  const file = createHash('sha256').update(src).digest('hex').slice(0, 12);
  const copy = () =>
    existsSync(kept) ? readdirSync(kept).find((name) => name.startsWith(`${file}-`)) : undefined;
  await expect.poll(copy).toBeDefined();
  const version = /-([^.]+)\./.exec(copy()!)![1]!;
  mkdirSync(kept, { recursive: true });
  const name = `${file}_whisper_base_any-${version}.json`;
  writeFileSync(join(kept, name), JSON.stringify({ language: 'en', said }));
}

test('the screen and the camera land as a scene, with captions of what is said', async ({
  page,
  engine,
}) => {
  await open(page, engine);
  await page.keyboard.press('Shift+V');
  await expect(page.getByRole('dialog', { name: 'Record screen or camera' })).toBeVisible();
  await expect(page.locator('.mc-shoot video').first()).toBeVisible();
  await accessible(page);
  await record(page);

  // No model is here, and none comes without a yes.
  const asks = page.getByRole('dialog', { name: 'Write captions' });
  await expect(asks).toContainText('May it be downloaded?');
  for (const fact of ['Whisper base, by OpenAI', 'MB', 'huggingface.co', 'MIT'])
    await expect(asks).toContainText(fact);
  await accessible(page);
  await press(page, 'Not now');
  await expect(asks).toBeHidden();
  expect(existsSync(join(engine.root, '.models'))).toBe(false);

  await expect.poll(() => saved(engine).scenes.map(({ id }) => id)).toContain('screen-and-camera');
  const { screen, camera } = films(engine, 'screen-and-camera');
  expect(screen![0]).toMatchObject({ src: 'media/screen.webm' });
  expect(camera![0]).toMatchObject({ src: 'media/camera.webm' });
  expect(camera![0]!.muted).toBeUndefined();
  const long = ({ in: from = 0, out }: Piece) => out - from;
  expect(long(screen![0]!)).toBeCloseTo(long(camera![0]!), 2);

  // The pretended screen has a sound of its own, in which nobody speaks.
  await heard(engine, 'media/screen.webm', []);
  await heard(engine, 'media/camera.webm', [{ at: 0.2, until: 1, text: 'It takes two days now.' }]);
  await press(page, 'Write what is said');
  await expect(page.getByText('One caption was written. Check its words.')).toBeVisible();
  await expect(page.getByText('Not checked yet')).toBeVisible();
  await expect
    .poll(() => engine.file('captions/en.json'))
    .toMatch(/It takes two days now\.","check":true/);
  // The recording is one step, and its captions are the next.
  await press(page, 'Undo');
  await expect.poll(() => engine.file('captions/en.json')).not.toContain('two days now');
  await press(page, 'Undo');
  await expect.poll(() => saved(engine).scenes).toHaveLength(3);
});

test('the camera is recorded by itself, with a blurred background', async ({ page, engine }) => {
  await open(page, engine);
  await page.keyboard.press('Shift+V');
  await pick(page, 'What to record', 'Only the camera');
  await page.getByRole('switch', { name: 'Blur the background' }).click();
  await page.getByRole('switch', { name: 'Write captions of what is said' }).click();
  await expect(page.locator('.mc-shoot video')).toBeVisible();
  await record(page);
  await expect(page.getByRole('button', { name: 'Record another' })).toBeVisible();
  await expect.poll(() => saved(engine).scenes.map(({ id }) => id)).toContain('camera-recording');
  expect(Object.keys(films(engine, 'camera-recording'))).toEqual(['camera']);
});

test('without a camera, the page says what to do', async ({ page, engine }) => {
  await page.addInitScript(() => {
    const ask = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (what) =>
      what?.video ? Promise.reject(new DOMException('No', 'NotFoundError')) : ask(what);
  });
  await open(page, engine);
  await page.keyboard.press('Shift+V');
  await expect(page.getByRole('alert')).toContainText('No camera was found');
  await pick(page, 'What to record', 'Only the screen');
  await expect(page.getByRole('alert')).toBeHidden();
  await page.getByRole('switch', { name: 'Write captions of what is said' }).click();
  await record(page);
  await expect.poll(() => saved(engine).scenes.map(({ id }) => id)).toContain('screen-recording');
});

test('a download that fails can be tried again, or done elsewhere', async ({
  page,
  engine,
  told,
}) => {
  told.expected = /status of (422|502)/;
  await page.route('**/speech/model*', async (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status: 502, json: { error: 'huggingface.co cannot be reached.' } })
      : route.continue(),
  );
  await page.route('**/speech/listen*', (route) =>
    route.fulfill({ json: { needs: 'whisper-base' } }),
  );
  await open(page, engine);
  quiet(engine, 'media/talk.wav');
  await engine.call('set_audio', {
    path: CLIP,
    add: [{ id: 'talk', kind: 'narration', src: 'media/talk.wav', scene: 'by-month' }],
  });
  await page.getByRole('option', { name: /^By month/ }).click();
  await press(page, 'Write what is said');
  await press(page, 'Get it');
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByText('Bring the files yourself').click();
  await accessible(page);
  const choosing = page.waitForEvent('filechooser');
  await press(page, 'Choose the files');
  const files = [
    { name: 'a.bin', mimeType: 'application/octet-stream', buffer: Buffer.from('no') },
  ];
  await (await choosing).setFiles(files);
  await expect(page.getByRole('alert')).toContainText('not one of the files');
});

test('an AI voice is offered only by a kit, and is labelled', async ({ page, engine }) => {
  const find = async () => {
    await page.keyboard.press('ControlOrMeta+k');
    await page.getByRole('combobox', { name: /command/i }).fill('AI voice');
    return page.getByRole('option', { name: /Read the script with an AI voice/ });
  };
  await open(page, engine);
  await expect(await find()).toHaveCount(0);
  await page.keyboard.press('Escape');

  const kit = join(engine.root, 'kits/acme/kit');
  mkdirSync(join(kit, 'canvases/motion'), { recursive: true });
  const about = { canvasKit: 1, id: 'acme', label: 'Acme', version: '1.0.0', tokens: {} };
  const manifest = { ...about, canvases: { motion: 'canvases/motion' } };
  writeFileSync(join(kit, 'kit.json'), JSON.stringify(manifest));
  mkdirSync(join(engine.root, '.canvas'), { recursive: true });
  writeFileSync(join(engine.root, '.canvas/config.json'), JSON.stringify({ kitDev: 'kits/acme' }));
  const rules = JSON.stringify({ voice: { ai: true } });
  writeFileSync(join(kit, 'canvases/motion/motion.json'), rules);
  await engine.call('edit_clip', { path: CLIP, kit: 'acme' });
  await engine.call('set_script', { path: CLIP, narration: { 'the-wait': 'Fifteen days.' } });

  // What the engine would make with the model.
  quiet(engine, 'media/voice.wav');
  const takes = [{ scene: 'the-wait', src: 'media/voice.wav', seconds: 1, unsure: ['Acme'] }];
  await page.route('**/speech/speak*', (route) => route.fulfill({ json: { id: 7 } }));
  await page.route('**/speech/task*', (route) =>
    route.fulfill({ json: { done: 1, result: { takes } } }),
  );
  await open(page, engine);
  await (await find()).click();
  await expect(page.getByText('Listen to how it says Acme.')).toBeVisible();
  await expect
    .poll(() => saved(engine).audio.find(({ generated }) => generated))
    .toMatchObject({ scene: 'the-wait', src: 'media/voice.wav' });
  const label = page.frameLocator('iframe[title="Preview"]').getByText('AI-generated voice');
  await expect(label).toBeVisible();
});

test('a camera that cannot be blurred stays off until the person says otherwise', async ({
  page,
  engine,
  told,
}) => {
  told.expected = /ERR_FAILED/;
  await page.route('**/person*.wasm', (route) => route.abort());
  await open(page, engine);
  await page.keyboard.press('Shift+V');
  await pick(page, 'What to record', 'Only the camera');
  const seen = page.locator('.mc-shoot video');
  await expect(seen).toBeVisible();
  const blurs = page.getByRole('switch', { name: 'Blur the background' });
  await blurs.click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(seen).toHaveCount(0);
  await expect(blurs).toBeChecked();
  await expect(page.getByRole('button', { name: 'Record', exact: true })).toHaveCount(0);
  await blurs.click();
  await expect(seen).toBeVisible();
});

test('it waits for the microphone, and can be cancelled as it starts', async ({ page, engine }) => {
  await page.addInitScript(() => {
    const ask = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (what) => {
      if (what?.audio) await new Promise((done) => Object.assign(window, { allow: done }));
      return ask(what);
    };
    // A machine that is slow to begin.
    AudioContext.prototype.resume = () => new Promise((done) => setTimeout(done, 1500));
  });
  await open(page, engine);
  await page.keyboard.press('Shift+V');
  await pick(page, 'What to record', 'Only the camera');
  await expect(page.locator('.mc-shoot video')).toBeVisible();
  const begin = page.getByRole('button', { name: 'Record', exact: true });
  await expect(begin).toBeDisabled();
  await expect(page.getByText('Turning the microphone on.')).toBeVisible();
  await page.evaluate(() => (window as unknown as { allow: () => void }).allow());
  await begin.click();
  await page.waitForTimeout(3500);
  await press(page, 'Cancel');
  await page.waitForTimeout(1500);
  await expect(begin).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  expect(saved(engine).scenes).toHaveLength(3);
});

test('a recording made while another is listened to has its captions next', async ({
  page,
  engine,
}) => {
  const asked: (string | undefined)[] = [];
  let done = false;
  await page.route('**/speech/listen*', (route) => {
    asked.push((route.request().postDataJSON() as { src?: string }).src);
    return route.fulfill({ json: { id: asked.length } });
  });
  await page.route('**/speech/task*', (route) =>
    route.fulfill({ json: done ? { done: 1, stopped: true } : { done: 0.4 } }),
  );
  await open(page, engine);
  quiet(engine, 'media/talk.wav');
  await engine.call('set_audio', {
    path: CLIP,
    add: [{ id: 'talk', kind: 'narration', src: 'media/talk.wav', scene: 'by-month' }],
  });
  await page.getByRole('option', { name: /^By month/ }).click();
  await press(page, 'Write what is said');
  await expect(page.getByRole('progressbar', { name: 'Write captions' })).toBeVisible();
  await press(page, 'Close');
  await page.keyboard.press('Shift+V');
  await pick(page, 'What to record', 'Only the camera');
  await record(page);
  await expect(page.getByText('The captions of this recording are written next.')).toBeVisible();
  expect(asked).toHaveLength(1);
  done = true;
  await expect.poll(() => asked[1]).toBe('media/camera.webm');
});
