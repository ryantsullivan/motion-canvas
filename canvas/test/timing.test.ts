import { describe, expect, it, test } from 'vitest';
import type { Track } from '../src/clip';
import {
  awayAt,
  movedAt,
  pointsOf,
  clock,
  landed,
  lengthOf,
  onFrame,
  presence,
  shifted,
  shiftedAll,
  snap,
  spanAt,
  spans,
} from '../src/timing';

const scenes = [
  { id: 'a', name: 'A', seconds: 0.1 },
  { id: 'b', name: 'B', seconds: 0.2 },
  { id: 'c', name: 'C', seconds: 5, hidden: true },
  { id: 'd', name: 'D', seconds: 1 },
];

test('scenes follow each other without drifting, and a hidden one takes no time', () => {
  expect(spans(scenes).map((s) => [s.scene.id, s.start, s.end])).toEqual([
    ['a', 0, 0.1],
    ['b', 0.1, 0.3],
    ['d', 0.3, 1.3],
  ]);
  expect(lengthOf(scenes)).toBe(1.3);
  expect(spanAt(spans(scenes), 0.1)?.scene.id).toBe('b');
  expect(spanAt(spans(scenes), 1.3)?.scene.id).toBe('d');
  expect(spanAt([], 1)).toBeUndefined();
});

test('says a time as a clock does', () => {
  expect(clock(4.25)).toBe('0:04.2');
  expect(clock(59.99)).toBe('0:59.9');
  expect(clock(65, 0)).toBe('1:05');
  expect(clock(3661.5)).toBe('1:01:01.5');
  // 0.3 is a little less than three tenths.
  expect(clock(0.1 + 0.2)).toBe('0:00.3');
});

test('goes by whole frames', () => {
  expect(onFrame(0.51, 30)).toBe(0.5);
  expect(onFrame(0.52, 30)).toBe(0.533);
});

test('knows when an element is there', () => {
  const track = { enter: { at: 1, dur: 0.5 }, exit: { at: 3, dur: 0.5 } };
  expect(presence(track, 5)).toMatchObject({ from: 1, to: 3.5 });
  expect(presence(undefined, 5)).toMatchObject({ from: 0, to: 5 });
});

test('moves everything of a track, no further than the scene goes', () => {
  const track = {
    enter: { at: 1, dur: 0.5 },
    x: [
      [2, 0],
      [3, 10, 'out'],
    ],
  } as const;
  expect(shifted(track, 0.5, 5)).toEqual({
    enter: { at: 1.5, dur: 0.5 },
    x: [
      [2.5, 0],
      [3.5, 10, 'out'],
    ],
  });
  expect(shifted(track, 9, 5).enter?.at).toBe(3);
  expect(shifted(track, -9, 5).enter?.at).toBe(0);
});

test('several tracks stay as they are among themselves', () => {
  const tracks = { a: { enter: { at: 1, dur: 1 } }, b: { enter: { at: 3, dur: 1 } } };
  const moved = shiftedAll(['a', 'b'], (id) => tracks[id as 'a'], 9, 5);
  expect([moved.a?.enter?.at, moved.b?.enter?.at]).toEqual([2, 4]);
});

test('a scene looks best once all has come and nothing has left', () => {
  expect(landed({}, 4)).toBe(2);
  expect(landed({ a: { enter: { at: 1, dur: 0.5 } } }, 4)).toBeCloseTo(1.6);
  expect(landed({ a: { enter: { at: 1, dur: 0.5 }, exit: { at: 1.2, dur: 1 } } }, 4)).toBe(1.2);
  expect(
    landed(
      {
        a: {
          x: [
            [0, 0],
            [9, 1],
          ],
        },
      },
      4,
    ),
  ).toBe(4);
});

test('jumps to the nearest moment in reach', () => {
  expect(snap(1.04, [0, 1, 1.05], 0.1)).toEqual([1.05, true]);
  expect(snap(1.5, [0, 1], 0.1)).toEqual([1.5, false]);
});

describe('something that goes from place to place', () => {
  const track: Track = { x: [[0.6, 0]] };
  it('gets a point where it is dragged to', () => {
    const moved = movedAt(track, 2, { x: 300, y: 40 });
    expect(moved).toEqual({
      x: [
        [0.6, 0],
        [2, 300],
      ],
      y: [
        [0.6, 0],
        [2, 40],
      ],
    });
    expect(pointsOf(moved)).toEqual([0.6, 2]);
    // On a point it is that one which changes, with its ease.
    const eased: Track = {
      x: [
        [0, 0],
        [1, 100, 'out'],
      ],
    };
    expect(movedAt(eased, 1, { x: 10, y: 0 })).toEqual({
      x: [
        [0, 0],
        [1, 110, 'out'],
      ],
    });
    expect(awayAt(eased, 1)).toEqual({ x: 100, y: 0 });
  });
  it('is told from what only stands somewhere else', () => {
    expect(pointsOf({ x: [[0, 50]] })).toEqual([]);
    expect(pointsOf({ x: [[0, 0]] })).toEqual([0]);
    expect(pointsOf({ enter: { at: 0, dur: 1 } })).toEqual([]);
  });
});
