// What docs/PARITY.md says that no other test shows by itself: the rows that are about a whole clip and
// not about one control. The files are read with ffmpeg, so a machine without it skips those that need it.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { CLIP, expect, startEngine, test, type Engine } from './engine';

const HAS_FFMPEG = spawnSync('ffmpeg', ['-version']).status === 0;
const FOUR = 'clips/four-kinds';

/** What a tool answers, as Claude reads it. */
async function ask<T>(engine: Engine, name: string, args: object): Promise<T> {
  const { content } = JSON.parse(await engine.call(name, args)) as {
    content: { type: string; text?: string }[];
  };
  return JSON.parse(content.find(({ type }) => type === 'text')!.text!) as T;
}

/** The numbers of a file, as ffprobe gives them. */
const probe = (file: string) =>
  JSON.parse(
    execFileSync('ffprobe', [
      ...['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file],
    ]).toString(),
  ) as {
    streams: { codec_type: string; codec_name: string; pix_fmt?: string; width?: number }[];
    format: { duration: string };
  };

/** One frame of a file as RGBA, one byte each. */
const pixels = (file: string, size: string, more: string[] = []) =>
  execFileSync(
    'ffmpeg',
    ['-v', 'error', ...more, '-i', file, '-frames:v', '1', '-s', size].concat([
      ...['-f', 'rawvideo', '-pix_fmt', 'rgba', '-'],
    ]),
    { maxBuffer: 1 << 26 },
  );

/** A clip with each of the four things that Claude Motion animates: words, a chart, a shape, a picture. */
async function fourKinds(engine: Engine, seconds = 1) {
  const names = ['words', 'chart', 'shape', 'picture'];
  await engine.call('new_clip', {
    path: FOUR,
    title: 'Four kinds',
    scenes: names.map((id) => ({ id, name: id, seconds })),
  });
  mkdirSync(join(engine.root, 'photos'), { recursive: true });
  writeFileSync(
    join(engine.root, 'photos/office.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="#b04020"/></svg>',
  );
  await engine.call('import_media', { path: FOUR, files: ['photos/office.svg'] });
  await engine.call('bind_data', {
    path: FOUR,
    file: 'days.csv',
    csv: 'team,days\nNorth,4\nSouth,9',
  });
  const scene = (body: string, imports = '') => `import { color, font } from '@kit';
${imports}
export default function Scene() {
  return (
    <g fontFamily={font.sans}>
      <rect width={1920} height={1080} fill={color.canvas} />
      ${body}
    </g>
  );
}
`;
  const drawn = {
    words: scene(
      '<text data-dc-id="it" x={200} y={560} fontSize={200} fill={color.text}>Fifteen</text>',
    ),
    chart: scene(
      '<BarChart data-dc-id="it" rows="days.csv" x={200} y={200} width={900} height={600} />',
      "import { BarChart } from '@chart';",
    ),
    shape: scene('<circle data-dc-id="it" cx={500} cy={540} r={200} fill={color.accent} />'),
    picture: scene(
      '<image data-dc-id="it" href={office} x={300} y={340} width={400} height={400} />',
      "import office from '../media/office.svg';",
    ),
  };
  const move = {
    enter: { at: 0.1 * seconds, dur: 0.2 * seconds, preset: 'fade' },
    x: [
      [0.4 * seconds, 0],
      [0.6 * seconds, 600],
    ],
    exit: { at: 0.7 * seconds, dur: 0.2 * seconds, preset: 'fade' },
  };
  for (const [id, source] of Object.entries(drawn))
    await engine.call('write_scene', {
      path: FOUR,
      scene: id,
      source,
      timeline: { version: 1, tracks: { it: move } },
    });
}

/** Every frame of the clip as it is now, each as a hash. */
async function frames(engine: Engine): Promise<string[]> {
  const { file } = await ask<{ file: string }>(engine, 'export', {
    path: FOUR,
    format: 'frames',
    height: 360,
  });
  const folder = join(engine.root, file);
  return readdirSync(folder)
    .filter((name) => name.endsWith('.png'))
    .sort()
    .map((name) =>
      createHash('sha256')
        .update(readFileSync(join(folder, name)))
        .digest('hex'),
    );
}
const differing = (before: string[], after: string[]) =>
  before.flatMap((hash, n) => (hash === after[n] ? [] : [n]));

test('M4: words, a chart, a shape and a picture each arrive, move and leave', async ({
  engine,
}) => {
  test.setTimeout(120_000);
  await fourKinds(engine);
  const all = await frames(engine);
  expect(all).toHaveLength(120);
  for (const scene of [0, 1, 2, 3]) {
    const at = (second: number) => all[scene * 30 + Math.round(second * 30)];
    // Nothing before it arrives and after it has left, and the same nothing.
    expect(at(0)).toBe(at(0.95));
    expect(at(0.2)).not.toBe(at(0));
    // It stands still, moves, and stands still in another place.
    expect(at(0.32)).toBe(at(0.38));
    expect(at(0.5)).not.toBe(at(0.38));
    expect(at(0.62)).toBe(at(0.68));
    expect(at(0.62)).not.toBe(at(0.38));
    expect(at(0.8)).not.toBe(at(0.68));
  }
});

test('M6: one word, one number or one length changes only the frames that show it', async ({
  engine,
}) => {
  test.setTimeout(180_000);
  await fourKinds(engine);
  const first = await frames(engine);
  // The same files make the same frames.
  expect(await frames(engine)).toEqual(first);
  const direct = { path: FOUR, mode: 'direct' };

  await engine.call('set_text', { ...direct, scene: 'words', element: 'it', text: 'Fourteen' });
  const word = await frames(engine);
  const shown = differing(first, word);
  expect(shown.length).toBeGreaterThan(15);
  // From when it starts to arrive until it has left, and in its own scene alone.
  expect(shown[0]).toBeGreaterThanOrEqual(3);
  expect(shown.at(-1)).toBeLessThanOrEqual(27);

  await engine.call('bind_data', {
    ...direct,
    file: 'days.csv',
    set: [{ row: 'South', column: 'days', value: 7 }],
  });
  const number = await frames(engine);
  const inChart = differing(word, number);
  expect(inChart.length).toBeGreaterThan(15);
  expect(inChart.every((n) => n >= 30 && n < 60)).toBe(true);

  // The scenes after it start later, with the very same pictures.
  await engine.call('set_timing', { ...direct, scene: 'words', seconds: 1.5 });
  const length = await frames(engine);
  expect(length).toHaveLength(135);
  expect(length.slice(0, 30)).toEqual(number.slice(0, 30));
  expect(length.slice(45)).toEqual(number.slice(30));
});

test('M8: music and four kinds of effect come from code, without a file', async ({ engine }) => {
  test.setTimeout(120_000);
  test.skip(!HAS_FFMPEG, 'Needs ffmpeg.');
  await fourKinds(engine);
  await engine.call('set_audio', {
    path: FOUR,
    add: [
      { kind: 'music', preset: 'calm' },
      ...['tick', 'pop', 'chime', 'whoosh'].map((preset, n) => ({
        kind: 'effect',
        preset,
        scene: ['words', 'chart', 'shape', 'picture'][n],
        element: 'it',
      })),
    ],
  });
  expect(readdirSync(join(engine.root, FOUR, 'media'))).toEqual(['office.svg']);
  const save = async (silent: boolean) => {
    const { file } = await ask<{ file: string }>(engine, 'export', {
      path: FOUR,
      height: 360,
      silent,
    });
    return join(engine.root, file);
  };
  const loud = await save(false);
  expect(probe(loud).streams.map(({ codec_type }) => codec_type)).toContain('audio');
  const heard = spawnSync('ffmpeg', ['-i', loud, '-af', 'volumedetect', '-f', 'null', '-']);
  const peak = /max_volume: (-?[\d.]+)/.exec(heard.stderr.toString())![1];
  expect(Number(peak)).toBeGreaterThan(-20);
  // M18: one export without, and Claude can take the sounds away for good.
  expect(probe(await save(true)).streams.map(({ codec_type }) => codec_type)).toEqual(['video']);
  const { audio } = await ask<{ audio: { id: string }[] }>(engine, 'outline', { path: FOUR });
  await engine.call('set_audio', { path: FOUR, remove: audio.map(({ id }) => id) });
  expect(probe(await save(false)).streams.map(({ codec_type }) => codec_type)).toEqual(['video']);
});

test('M12: thirteen videos of a minute, in MP4, MOV and WebM, fit in a clip', async ({
  engine,
}) => {
  test.setTimeout(180_000);
  test.skip(!HAS_FFMPEG, 'Needs ffmpeg.');
  const make = (name: string, codec: string[]) => {
    execFileSync('ffmpeg', [
      ...['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=320x180:r=5:d=61', '-f', 'lavfi'],
      ...['-i', 'sine=d=61', ...codec, join(engine.root, name)],
    ]);
    return name;
  };
  const files = [
    make('a.mp4', ['-pix_fmt', 'yuv420p', '-preset', 'ultrafast']),
    make('b.mov', ['-c:v', 'mjpeg', '-pix_fmt', 'yuvj420p', '-c:a', 'pcm_s16le']),
    make('c.webm', ['-c:v', 'libvpx', '-deadline', 'realtime', '-c:a', 'libopus']),
  ];
  for (let n = 3; n < 13; n++) {
    // The same picture with other bytes, so that it is another video.
    const name = `${n}.mp4`;
    execFileSync('ffmpeg', [
      ...['-v', 'error', '-i', join(engine.root, 'a.mp4'), '-c', 'copy'],
      ...['-metadata', `title=${n}`, join(engine.root, name)],
    ]);
    files.push(name);
  }
  await engine.call('import_media', { path: CLIP, files });
  const { media } = await ask<{ media: { seconds?: number }[] }>(engine, 'outline', { path: CLIP });
  expect(media).toHaveLength(13);
  for (const { seconds } of media) expect(seconds).toBeGreaterThanOrEqual(60);
});

test('M16, M17: a MOV keeps the clear background, and a scene can be a file of its own', async ({
  engine,
}) => {
  test.setTimeout(120_000);
  test.skip(!HAS_FFMPEG, 'Needs ffmpeg.');
  await fourKinds(engine);
  // An overlay: a shape with nothing behind it.
  await engine.call('write_scene', {
    path: FOUR,
    scene: 'shape',
    edits: [{ old: '<rect width={1920} height={1080} fill={color.canvas} />', new: '' }],
  });
  const { file } = await ask<{ file: string }>(engine, 'export', {
    path: FOUR,
    scene: 'shape',
    format: 'mov',
    clear: true,
    height: 360,
  });
  const mov = join(engine.root, file);
  const { streams, format } = probe(mov);
  expect(streams[0]).toMatchObject({ codec_name: 'prores' });
  expect(streams[0]!.pix_fmt).toMatch(/^yuva444p/);
  expect(Number(format.duration)).toBeCloseTo(1, 1);
  const frame = pixels(mov, '640x360', ['-ss', '0.33']);
  const alpha = (x: number, y: number) => frame[(y * 640 + x) * 4 + 3]!;
  // The circle is at 500, 540 in a frame three times as large.
  expect(alpha(167, 180)).toBeGreaterThan(250);
  expect(alpha(600, 20)).toBe(0);

  for (const [args, seconds] of [
    [{}, 4],
    [{ scene: 'chart' }, 1],
  ] as const)
    for (const format of ['mp4', 'gif']) {
      const { file } = await ask<{ file: string }>(engine, 'export', {
        path: FOUR,
        format,
        height: 360,
        ...args,
      });
      expect(Number(probe(join(engine.root, file)).format.duration)).toBeCloseTo(seconds, 0);
    }
});

test('M22: a clip opens again exactly as it was left', async ({ engine }) => {
  test.setTimeout(120_000);
  await fourKinds(engine);
  // A picture's version goes by its time, which a copy keeps only to about a millisecond.
  utimesSync(join(engine.root, FOUR, 'media/office.svg'), 1_700_000_000, 1_700_000_000);
  await engine.call('set_script', { path: FOUR, narration: { words: 'Fifteen days.' } });
  await engine.call('set_audio', { path: FOUR, add: [{ kind: 'music', preset: 'warm' }] });
  await engine.call('set_captions', {
    path: FOUR,
    scene: 'words',
    cues: [{ at: 0, until: 0.9, text: 'Fifteen days.' }],
  });
  const files = (root: string) =>
    Object.fromEntries(
      readdirSync(join(root, FOUR), { recursive: true, encoding: 'utf8' })
        .filter((name) => !/^build|^\./.test(name) && statSync(join(root, FOUR, name)).isFile())
        .map((name) => [name, readFileSync(join(root, FOUR, name), 'base64')]),
    );
  const outline = await ask<object>(engine, 'outline', { path: FOUR });
  const left = await frames(engine);

  // Another session, on another machine: only the folder comes along.
  const next = await startEngine({ empty: true });
  try {
    cpSync(join(engine.root, FOUR), join(next.root, FOUR), {
      recursive: true,
      preserveTimestamps: true,
      filter: (from) => !/[\\/]build$/.test(from),
    });
    const before = files(next.root);
    expect(await ask<object>(next, 'outline', { path: FOUR })).toEqual(outline);
    expect(await frames(next)).toEqual(left);
    expect(files(next.root)).toEqual(before);
  } finally {
    await next.stop();
  }
});
