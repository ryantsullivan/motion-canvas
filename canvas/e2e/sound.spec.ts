// The sounds of a clip: heard with the preview, changed on the timeline, spoken into a microphone.
import type { Page } from '@playwright/test';
import { sound as accessible } from './axe';
import { CLIP, expect, test, type Engine } from './engine';

// The browser's own pretended microphone, which beeps twice a second.
test.use({
  launchOptions: async ({ launchOptions }, give) => {
    const args = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'];
    await give({ ...launchOptions, args });
  },
});

interface Cue {
  id: string;
  kind: string;
  [field: string]: unknown;
}
const saved = (engine: Engine) =>
  JSON.parse(engine.file('clip.json')) as { audio: Cue[]; scenes: { seconds: number }[] };
const cue = (engine: Engine, id: string) => saved(engine).audio.find((each) => each.id === id);
const bar = (page: Page, id: string) => page.locator(`[data-sound="${id}"]`);
const press = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true }).click();

/** Open the clip, and note what the page plays: from where in the sound, and whether it stopped. */
async function open(page: Page, engine: Engine) {
  await page.addInitScript(() => {
    const played: { from: number; long: number; on: boolean }[] = [];
    Object.assign(window, { played });
    const { start, stop } = AudioBufferSourceNode.prototype;
    const of = new WeakMap<AudioBufferSourceNode, (typeof played)[number]>();
    AudioBufferSourceNode.prototype.start = function (when, from = 0) {
      const one = { from, long: this.buffer!.duration, on: true };
      of.set(this, one);
      played.push(one);
      start.call(this, when, from);
    };
    AudioBufferSourceNode.prototype.stop = function (when) {
      of.get(this)!.on = false;
      stop.call(this, when);
    };
  });
  const mixed = page.waitForResponse(/sound\/file/);
  await page.goto(engine.url);
  await mixed;
  await expect(bar(page, 'bed')).toBeVisible();
}
const played = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { played: { from: number; long: number; on: boolean }[] }).played,
  );
const sounding = async (page: Page) => (await played(page)).filter(({ on }) => on);

test('the preview sounds from the playhead, and can be silent', async ({ page, engine }) => {
  await open(page, engine);
  await page.getByRole('listbox', { name: 'Scenes' }).getByRole('option').nth(1).click();
  await page.keyboard.press('Space');
  await expect.poll(async () => (await sounding(page)).length).toBe(1);
  const [first] = await sounding(page);
  // The scene begins four seconds into the clip.
  expect(first!.from).toBeGreaterThanOrEqual(4);
  expect(first!.from).toBeLessThan(5);
  expect(first!.long).toBeCloseTo(15.5, 1);
  await page.keyboard.press('m');
  await expect(page.getByRole('button', { name: 'Hear the sound' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await expect.poll(async () => (await sounding(page)).length).toBe(0);
  await page.keyboard.press('m');
  await expect.poll(async () => (await sounding(page)).length).toBe(1);
  await page.keyboard.press('Space');
  await expect.poll(async () => (await sounding(page)).length).toBe(0);
});

test('sounds are muted, moved, made louder and deleted on the timeline', async ({
  page,
  engine,
}) => {
  await open(page, engine);
  await press(page, 'Mute effects');
  await expect
    .poll(() => saved(engine).audio.map((each) => each.muted))
    .toEqual([undefined, true, true]);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => cue(engine, 'to-the-ask')!.muted).toBe(undefined);

  // From the last scene into the first, which it goes with from then on.
  const strip = (await page.locator('.mc-whole .mc-line-track').boundingBox())!;
  const rise = (await bar(page, 'to-the-ask').boundingBox())!;
  const second = strip.width / 15.5;
  await page.mouse.move(rise.x + 20, rise.y + 8);
  await page.mouse.down();
  await page.mouse.move(rise.x + 20 - 7 * second, rise.y + 8, { steps: 5 });
  await page.keyboard.down('Alt');
  await page.mouse.move(rise.x + 20 - 8 * second, rise.y + 8, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect.poll(() => cue(engine, 'to-the-ask')!.scene).toBe('the-wait');
  expect(cue(engine, 'to-the-ask')!.at).toBeCloseTo(1, 1);

  // What is picked shows on the right.
  await expect(page.getByRole('heading', { name: 'Rise' })).toBeVisible();
  await page.getByRole('slider', { name: 'Volume' }).press('ArrowRight');
  await expect.poll(() => cue(engine, 'to-the-ask')!.gain).toBe(1);
  const lasts = page.getByRole('textbox', { name: 'Lasts, seconds' });
  await lasts.fill('2');
  await lasts.press('Enter');
  await expect.poll(() => cue(engine, 'to-the-ask')!.seconds).toBe(2);
  await page.getByRole('combobox', { name: 'Counts from' }).selectOption('number landed');
  // It ends as the number lands.
  await expect.poll(() => cue(engine, 'to-the-ask')).toMatchObject({ element: 'number', at: -2 });

  await bar(page, 'to-the-ask').focus();
  await page.keyboard.press('Delete');
  await expect.poll(() => cue(engine, 'to-the-ask')).toBe(undefined);
  await bar(page, 'bed').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Mute this sound' }).click();
  await expect.poll(() => cue(engine, 'bed')!.muted).toBe(true);

  // Beside a scene that is not drawn, the key is the sound's and does not merge scenes.
  await page.getByRole('option', { name: 'The wait 4 s' }).click();
  await press(page, 'Add a scene');
  await expect.poll(() => saved(engine).scenes.length).toBe(4);
  await bar(page, 'bed').click();
  await page.keyboard.press('Shift+M');
  await expect.poll(() => cue(engine, 'bed')!.muted).toBe(undefined);
  expect(saved(engine).scenes).toHaveLength(4);
});

test('music and effects are added from the timeline', async ({ page, engine }) => {
  await open(page, engine);
  await press(page, 'Sound');
  await page.getByRole('menuitem', { name: 'Effect at the playhead' }).click();
  await page.getByRole('menuitem', { name: 'Chime' }).click();
  await expect(page.getByRole('heading', { name: 'Chime' })).toBeVisible();
  await expect
    .poll(() => cue(engine, 'chime'))
    .toMatchObject({ scene: 'the-wait', preset: 'chime' });
  await press(page, 'Sound');
  await page.getByRole('menuitem', { name: 'Change the music' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Calm' }).click();
  await expect.poll(() => cue(engine, 'bed')).toEqual({ id: 'bed', kind: 'music', preset: 'calm' });
  // What Claude does shows at once.
  await engine.call('set_audio', { path: CLIP, mode: 'direct', remove: ['bed'] });
  await expect(bar(page, 'bed')).toBeHidden();
});

test('narration is recorded scene by scene, at the own pace', async ({ page, engine }) => {
  await open(page, engine);
  await page.keyboard.press('Shift+R');
  const recorder = page.getByRole('region', { name: 'Record narration' });
  await expect(recorder.getByRole('button', { name: 'Record', exact: true })).toBeEnabled();
  await accessible(page);
  await press(page, 'Record');
  const reading = recorder.locator('[aria-current]');
  await expect(recorder.getByRole('button', { name: 'Next scene' })).toBeEnabled();
  await expect(reading).toContainText('A new starter waits fifteen days for access.');
  await page.waitForTimeout(1500);
  await page.keyboard.press('Space');
  await expect(reading).toContainText('It has not improved all year.');
  await page.waitForTimeout(1500);
  await page.keyboard.press('Space');
  // Longer than the scene, which grows.
  await page.waitForTimeout(5600);
  await press(page, 'Finish');
  await expect(recorder).toContainText('3 scenes have their part of it. One scene is longer now');
  const voices = () => saved(engine).audio.filter(({ kind }) => kind === 'narration');
  await expect
    .poll(() => voices().map(({ scene }) => scene))
    .toEqual(['the-wait', 'by-month', 'the-ask']);
  expect(new Set(voices().map(({ src }) => src))).toEqual(new Set(['media/narration-1.wav']));
  const [, , last] = saved(engine).scenes;
  expect(last!.seconds).toBeGreaterThan(5);
  // It is one step to take back.
  await press(page, 'Done');
  await expect(page.getByRole('group', { name: 'Narration' }).locator('.mc-wave')).toHaveCount(3);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => voices().length).toBe(0);
  expect(saved(engine).scenes[2]!.seconds).toBe(5);
});

test('the script is recorded beside the pictures', async ({ page, engine }) => {
  await open(page, engine);
  await page.keyboard.press('Alt+5');
  await press(page, 'Record narration');
  await expect(page.getByRole('region', { name: 'Record narration' })).toBeVisible();
  await expect(page.locator('iframe[title="Preview"]')).toBeVisible();
  // Another view would stop the take.
  await expect(page.getByRole('button', { name: 'Script', exact: true })).toBeDisabled();
  await press(page, 'Close');
  await expect(page.getByRole('button', { name: 'Script', exact: true })).toBeEnabled();
});

test('a take that cannot be saved is kept until it is', async ({ page, engine, told }) => {
  told.expected = /ERR_FAILED/;
  await open(page, engine);
  await page.route(/\/take/, (route) => route.abort(), { times: 1 });
  await page.keyboard.press('Shift+R');
  await press(page, 'Record');
  await expect(page.locator('.mc-elapsed')).toBeVisible();
  await page.waitForTimeout(1200);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('alert')).toContainText('The take is not saved yet.');
  await expect(page.getByRole('button', { name: 'Close' })).toBeDisabled();
  await press(page, 'Save it again');
  await expect(page.getByText('One scene has it.')).toBeVisible();
  await press(page, 'Done');
  // Again, it is about that scene alone.
  await bar(page, 'voice-the-wait').click();
  await press(page, 'Record again');
  await expect(page.getByRole('combobox', { name: 'What to record' })).toHaveValue('scene');
  await expect(page.getByRole('button', { name: 'Record again' })).toBeDisabled();
});

test('a sound that lost what it goes with can still be deleted', async ({ page, engine }) => {
  await open(page, engine);
  await engine.call('set_timing', { path: CLIP, scene: 'the-wait', tracks: { number: null } });
  const tick = bar(page, 'number-lands');
  await expect(tick).toHaveAttribute('aria-label', /has a problem/);
  await bar(page, 'bed').click();
  // The keys are for the sound that has them, and not for the one before.
  await tick.focus();
  await expect(page.getByText('It does not play, because')).toBeVisible();
  await page.keyboard.press('Delete');
  await expect.poll(() => cue(engine, 'number-lands')).toBe(undefined);
  expect(cue(engine, 'bed')).toBeDefined();
});

test('narration of one scene is recorded while it plays', async ({ page, engine }) => {
  await open(page, engine);
  await page.keyboard.press('Shift+R');
  await page.getByRole('combobox', { name: 'What to record' }).selectOption('scene');
  await page.getByRole('combobox', { name: 'Pace' }).selectOption('clip');
  await press(page, 'Record');
  await expect(page.locator('.mc-elapsed')).toBeVisible();
  // Nothing of the clip goes into the microphone.
  expect(await sounding(page)).toEqual([]);
  await expect(page.getByText('One scene has it.')).toBeVisible();
  const voice = () => cue(engine, 'voice-the-wait');
  await expect.poll(voice).toMatchObject({ kind: 'narration', scene: 'the-wait' });
  expect(saved(engine).scenes[0]!.seconds).toBeLessThan(4.5);
  await press(page, 'Play it');
  await expect.poll(async () => (await sounding(page)).length).toBe(1);
});

test('without a microphone, a recording made elsewhere is used', async ({ page, engine, told }) => {
  told.expected = /status of 422/;
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () =>
      Promise.reject(new DOMException('No', 'NotAllowedError'));
  });
  await open(page, engine);
  await page.keyboard.press('Shift+R');
  await expect(page.getByRole('alert')).toContainText('does not let this page hear the microphone');
  const choosing = page.waitForEvent('filechooser');
  await press(page, 'Use a recording');
  const chooser = await choosing;
  await chooser.setFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('no') });
  await expect(page.getByRole('alert')).toContainText('Choose a sound file');
  const again = page.waitForEvent('filechooser');
  await press(page, 'Use a recording');
  await (await again).setFiles({ name: 'voice.wav', mimeType: 'audio/wav', buffer: beep(2) });
  await expect.poll(() => cue(engine, 'recording')?.src).toBe('media/voice-1.wav');
  await expect(bar(page, 'recording')).toHaveAttribute('aria-label', /2 s long/);
  await page.keyboard.press('Escape');

  // From the menu it goes with the scene, and a second one takes the place of the first.
  const voices = () => saved(engine).audio!.filter(({ kind }) => kind === 'narration');
  const bring = async (seconds: number) => {
    const file = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Sound', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Use a recording' }).click();
    await (await file).setFiles({ name: 'v.wav', mimeType: 'audio/wav', buffer: beep(seconds) });
  };
  await bring(1);
  await expect(page.getByText('Another narration plays at the same time.')).toBeVisible();
  await expect.poll(() => voices().length).toBe(2);
  const [, first] = voices();
  await bring(1.5);
  await expect.poll(() => voices().some(({ id }) => id === first!.id)).toBe(false);
  expect(voices()).toHaveLength(2);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => voices().map(({ src }) => src)).toContain(first!.src);
});

test('a duplicate of a sound follows it', async ({ page, engine }) => {
  await open(page, engine);
  await page.getByRole('button', { name: 'Sound', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Effect at the playhead' }).click();
  await page.getByRole('menuitem', { name: 'Tick', exact: true }).click();
  const ticks = () => saved(engine).audio!.filter(({ preset }) => preset === 'tick');
  await expect.poll(() => ticks().length).toBe(2);
  const had = ticks();
  await page.keyboard.press('ControlOrMeta+d');
  await expect.poll(() => ticks().length).toBe(had.length + 1);
  const added = ticks().at(-1)! as { at?: number };
  const first = had.at(-1)! as { at?: number };
  expect(added.at ?? 0).toBeGreaterThan(first.at ?? 0);
});

test('a part to export is typed from its start to its end', async ({ page, engine }) => {
  await open(page, engine);
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Choose a format and size' }).click();
  const dialog = page.getByRole('dialog', { name: 'Export' });
  await dialog.getByRole('combobox', { name: 'What' }).click();
  await page.getByRole('option', { name: 'A part of the clip' }).click();
  await dialog.getByRole('textbox', { name: 'To, seconds' }).fill('2');
  await page.keyboard.press('Tab');
  // It begins after the end that was there, which goes along.
  await dialog.getByRole('textbox', { name: 'From, seconds' }).fill('5');
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await page.keyboard.type('10');
  const asked = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/export'));
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  expect((await asked).postDataJSON()).toMatchObject({ from: 5, to: 10 });
  await dialog.getByRole('button', { name: 'Stop' }).click();
});

test('a video is exported without sound when that is asked for', async ({ page, engine }) => {
  await open(page, engine);
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Choose a format and size' }).click();
  const dialog = page.getByRole('dialog', { name: 'Export' });
  await dialog.getByRole('switch', { name: 'Sound in the video' }).click();
  // What the engine makes of it is tested there.
  const asked = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/export'));
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  expect((await asked).postDataJSON()).toMatchObject({ silent: true });
  await dialog.getByRole('button', { name: 'Stop' }).click();
});

test('the sounds can be read and reached in the dark', async ({ page, engine }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await open(page, engine);
  await press(page, 'Mute music');
  await expect(page.getByRole('button', { name: 'Unmute music' })).toBeVisible();
  await bar(page, 'to-the-ask').click();
  await accessible(page);
});

/** A second-long tone, some times over, as a WAV file. */
function beep(seconds: number) {
  const rate = 8000;
  const data = Buffer.alloc(seconds * rate * 2);
  for (let n = 0; n < seconds * rate; n++)
    data.writeInt16LE(Math.round(Math.sin((n * 2 * Math.PI * 440) / rate) * 8000), n * 2);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

test('in a low window the words to read come into sight, scene by scene', async ({
  page,
  engine,
}) => {
  await page.setViewportSize({ width: 720, height: 450 });
  await open(page, engine);
  await page.keyboard.press('Shift+R');
  const recorder = page.getByRole('region', { name: 'Record narration' });
  await press(page, 'Record');
  const reading = recorder.locator('[aria-current] p');
  const next = recorder.locator('.mc-recorder-side button').first();
  await expect(recorder.getByRole('button', { name: 'Next scene' })).toBeEnabled();
  for (const words of ['A new starter', 'It has not improved', 'Ask for access']) {
    await expect(reading).toContainText(words);
    await expect(reading).toBeInViewport({ ratio: 1 });
    await expect(next).toBeInViewport({ ratio: 1 });
    await expect(recorder.getByRole('button', { name: 'Stop' })).toBeInViewport({ ratio: 1 });
    await page.waitForTimeout(700);
    if (words !== 'Ask for access') await page.keyboard.press('Space');
  }
});
