import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { EMPTY, type Clip } from '../src/clip';
import {
  PEAKS,
  SILENT,
  addCues,
  movedTo,
  placeOf,
  removeCues,
  setCue,
  standIn,
  trimmed,
  type Cue,
  type Mix,
} from '../src/sounds';
import { cutTake, pauseNear, replacedBy } from '../src/takes';

const scenes = [
  { id: 'one', name: 'One', seconds: 4 },
  { id: 'two', name: 'Two', seconds: 6, hidden: true },
  { id: 'three', name: 'Three', seconds: 5 },
];
const tracks = { number: { enter: { at: 1, dur: 0.5, preset: 'fade' } } };
const clip = (audio: Cue[] = []): Clip => ({
  ...EMPTY,
  fps: 30,
  scenes,
  timelines: { three: { version: 1, tracks } as unknown as Clip['timelines'][string] },
  audio,
});
const mix: Mix = {
  ...SILENT,
  recordings: { 'media/a.wav': { seconds: 10, peaks: [] } },
  lengths: { tick: 0.2 },
};
const place = (cue: Cue) => placeOf(cue, clip(), mix);

describe('where a sound is', () => {
  it('counts from the clip, a scene, or what an element does', () => {
    expect(place({ id: 'bed', kind: 'music' })).toEqual({ from: 0, start: 0, length: 9 });
    const tick = { id: 'tick', kind: 'effect', preset: 'tick', scene: 'three', at: 0.25 };
    expect(place(tick)).toEqual({ from: 4, start: 4.25, length: 0.2 });
    expect(place({ ...tick, element: 'number' })?.start).toBe(5.75);
    expect(place({ ...tick, element: 'number', event: 'enter' })?.start).toBe(5.25);
    expect(place({ ...tick, element: 'number', event: 'gone' })).toBeNull();
    expect(place({ ...tick, scene: 'two' })).toBeNull();
  });

  it('is as long as the part of the recording that plays', () => {
    const voice = { id: 'v', kind: 'narration', src: 'media/a.wav' };
    expect(place(voice)?.length).toBe(10);
    expect(place({ ...voice, in: 2, out: 5.5 })?.length).toBe(3.5);
    expect(place({ ...voice, in: 2, seconds: 1 })?.length).toBe(1);
  });
});

it('shows how long an effect is while it is stretched, and where one is that has lost its element', () => {
  const rise = { id: 'rise', kind: 'effect', preset: 'rise', scene: 'three', seconds: 4 };
  expect(placeOf(rise, clip(), { ...mix, lengths: { rise: 2 } })?.length).toBe(4);
  expect(standIn({ ...rise, element: 'gone' }, clip())).toEqual({ from: 4, start: 4, length: 0 });
  expect(standIn({ ...rise, scene: 'two' }, clip())).toBeNull();
});

describe('dragging a sound', () => {
  const voice = { id: 'v', kind: 'narration', src: 'media/a.wav', scene: 'one', in: 1, out: 3 };
  it('keeps its scene while it touches it, and then goes with the one it is in', () => {
    const at = place(voice)!;
    expect(movedTo(voice, at, 3.5, clip())).toEqual({ at: 3.5 });
    expect(movedTo(voice, at, 4.5, clip())).toEqual({ scene: 'three', at: 0.5 });
    expect(movedTo(voice, at, -1, clip())).toEqual({ at: 0 });
  });

  it('trims what plays of a recording, and never past its ends', () => {
    const at = place(voice)!;
    expect(trimmed(voice, at, 'start', 0.5, clip(), mix)).toEqual({ at: 0.5, in: 1.5 });
    expect(trimmed(voice, at, 'start', -5, clip(), mix)).toEqual({ at: -1, in: undefined });
    expect(trimmed(voice, at, 'end', 1, clip(), mix)).toEqual({ out: 2, seconds: undefined });
    expect(trimmed(voice, at, 'end', 60, clip(), mix)).toEqual({
      out: undefined,
      seconds: undefined,
    });
    // The picture says for how long an AI voice speaks.
    const said = { ...voice, generated: true };
    expect(trimmed(said, at, 'end', 60, clip(), mix).out).toBeGreaterThan(2);
  });

  it('leaves music that reaches the end tied to the end', () => {
    const bed = { id: 'bed', kind: 'music' };
    expect(trimmed(bed, place(bed)!, 'end', 6, clip(), mix)).toEqual({ seconds: 6 });
    expect(trimmed(bed, place(bed)!, 'end', 9, clip(), mix)).toEqual({ seconds: undefined });
  });
});

it('adds, changes and removes sounds in the live clip', () => {
  const doc = new Y.Doc();
  const order = () => JSON.parse(doc.getMap('clip').get('audio') as string) as string[];
  const [bed, tick] = [
    { id: 'bed', kind: 'music' },
    { id: 'tick', kind: 'effect', preset: 'tick' },
  ];
  addCues(doc, clip(), [bed]);
  addCues(doc, clip([bed]), [tick]);
  expect(order()).toEqual(['bed', 'tick']);
  setCue(doc, 'bed', { gain: -3, muted: true });
  setCue(doc, 'bed', { muted: undefined });
  expect(JSON.parse(doc.getMap('audio').get('bed') as string)).toEqual({ ...bed, gain: -3 });
  removeCues(doc, clip([bed, tick]), ['bed']);
  expect(order()).toEqual(['tick']);
  expect(doc.getMap('audio').has('bed')).toBe(false);
});

/** Loud from one second to another, and the room in between. */
const spoken = (seconds: number, ...loud: [number, number][]) => ({
  seconds,
  peaks: Array.from({ length: seconds * PEAKS }, (_, i) =>
    loud.some(([from, to]) => i / PEAKS >= from && i / PEAKS < to) ? 60 : 1,
  ),
});

describe('a take', () => {
  it('is cut in the pause that is nearest', () => {
    const { peaks } = spoken(6, [0.5, 2.9], [3.1, 5]);
    expect(pauseNear(peaks, 2.8)).toBeCloseTo(2.92, 1);
    expect(pauseNear(peaks, 3)).toBe(3);
  });

  it('gives each scene its words from its start, at the own pace', () => {
    const { cues, lengths } = cutTake(clip(), {
      src: 'media/a.wav',
      recording: spoken(12, [1, 6], [7, 9]),
      marks: [
        { scene: 'one', at: 0 },
        { scene: 'three', at: 6.5 },
      ],
      along: false,
    });
    expect(cues).toEqual([
      { id: 'voice-one', kind: 'narration', src: 'media/a.wav', scene: 'one', in: 0.75, out: 6.35 },
      {
        id: 'voice-three',
        kind: 'narration',
        src: 'media/a.wav',
        scene: 'three',
        in: 6.75,
        out: 9.35,
      },
    ]);
    // Only the scene that is too short grows.
    expect(lengths).toEqual({ one: 5.6 });
  });

  it('keeps every word at its moment when the clip played along', () => {
    const { cues, lengths } = cutTake(clip(), {
      src: 'media/a.wav',
      recording: spoken(10, [1, 4.2], [4.5, 9]),
      marks: [
        { scene: 'one', at: 0.1 },
        { scene: 'three', at: 4.1 },
      ],
      along: true,
    });
    expect(cues[0]).toMatchObject({ scene: 'one', in: 0.1 });
    // The cut moved out of a word, and the sound moved with it.
    expect(cues[1]!.at).toBeCloseTo(cues[1]!.in! - 4.1);
    expect(cues[1]!.in).toBeGreaterThan(4.2);
    expect(cues[0]!.out).toBe(cues[1]!.in);
    expect(lengths).toEqual({ three: 5.3 });
  });

  it('leaves out a scene in which nothing was said, and takes the place of earlier narration', () => {
    const recording = spoken(8, [1, 3]);
    const marks = [
      { scene: 'one', at: 0 },
      { scene: 'three', at: 4 },
    ];
    const { cues } = cutTake(clip(), { src: 'a', recording, marks, along: false });
    expect(cues.map((cue) => cue.scene)).toEqual(['one']);
    const old = [
      { id: 'a', kind: 'narration', scene: 'one' },
      { id: 'b', kind: 'narration' },
      { id: 'c', kind: 'music' },
    ];
    expect(replacedBy(clip(old), ['one'], ['one'])).toEqual(['a']);
    expect(replacedBy(clip(old), ['one'], ['one', 'three'])).toEqual(['a', 'b']);
  });
});
