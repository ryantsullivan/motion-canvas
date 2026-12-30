import { expect, test } from 'vitest';
import { EMPTY, type Clip } from '../src/clip';
import type { State } from '../src/editor';
import { boxOf } from '../src/films';
import { together } from '../src/landing';
import { voicedIn, type Mix } from '../src/sounds';
import { canHear } from '../src/speech';

const screen = { file: 'media/screen.webm', seconds: 10 };
const camera = { file: 'media/camera.webm', seconds: 9.9 };

test('both files of a recording start at the same moment', () => {
  // The camera's file begins a fifth of a second after the one of the screen.
  expect(together(screen, camera, 0.2)).toEqual({
    screen: { src: screen.file, at: 0, in: 0.2, out: 10 },
    camera: { src: camera.file, at: 0, out: 9.8 },
    seconds: 9.8,
  });
  expect(together(screen, camera, -0.4)).toEqual({
    screen: { src: screen.file, at: 0, out: 9.5 },
    camera: { src: camera.file, at: 0, in: 0.4, out: 9.9 },
    seconds: 9.5,
  });
  // By itself, a file is shown from its start.
  expect(together(undefined, camera, 0)).toEqual({
    camera: { src: camera.file, at: 0, out: 9.9 },
    seconds: 9.9,
  });
});

test('a camera in the corner stays in the frame, in wide and in tall ones', () => {
  for (const [width, height] of [
    [1920, 1080],
    [1080, 1920],
    [1080, 1080],
  ] as const) {
    const box = boxOf('corner', { width, height }, 16 / 9);
    expect(box.width / box.height).toBeCloseTo(16 / 9, 1);
    expect(box.x + box.width).toBeLessThan(width);
    expect(box.y + box.height).toBeLessThan(height);
    expect(box.x).toBeGreaterThan(width / 2);
  }
});

const scenes = [
  { id: 'one', name: 'One', seconds: 4 },
  { id: 'two', name: 'Two', seconds: 6, hidden: true },
  { id: 'three', name: 'Three', seconds: 5 },
];
const clip = (changes: Partial<Clip>): Clip => ({ ...EMPTY, fps: 30, scenes, ...changes });
const film = (muted?: boolean) =>
  ({
    one: { version: 1, tracks: { talk: { film: [{ src: 'media/a.mp4', at: 0, out: 4, muted }] } } },
  }) as unknown as Clip['timelines'];

test('captions can be written where somebody can be heard', () => {
  const hears = (changes: Partial<Clip>, sound: boolean, scene?: string) =>
    canHear(
      { clip: clip(changes), media: [{ file: 'media/a.mp4', sound }] } as unknown as State,
      scene,
    );
  expect(hears({ timelines: film() }, true)).toBe(true);
  expect(hears({ timelines: film() }, true, 'three')).toBe(false);
  expect(hears({ timelines: film() }, false)).toBe(false);
  expect(hears({ timelines: film(true) }, true)).toBe(false);
  const audio = [{ id: 'v', kind: 'narration', src: 'media/v.wav', scene: 'three' }];
  expect(hears({ audio } as Partial<Clip>, false, 'three')).toBe(true);
  expect(hears({ audio } as Partial<Clip>, false, 'one')).toBe(false);
  expect(hears({}, true)).toBe(false);
});

test('the label of an AI voice is on every scene in which it is heard', () => {
  const heard = (cue: object) => {
    const audio = [{ id: 'v', kind: 'narration', src: 'media/v.wav', out: 3, ...cue }];
    const mix = { recordings: {} } as unknown as Mix;
    return voicedIn(clip({ audio } as Partial<Clip>), mix);
  };
  expect(heard({ scene: 'one' })).toEqual([]);
  expect(heard({ scene: 'one', generated: true })).toEqual(['one']);
  expect(heard({ scene: 'one', generated: true, muted: true })).toEqual([]);
  // It goes on into the next scene that plays.
  expect(heard({ scene: 'one', at: 2, generated: true })).toEqual(['one', 'three']);
  // A scene that is left out can still be looked at.
  expect(heard({ scene: 'two', generated: true })).toEqual(['two']);
});
