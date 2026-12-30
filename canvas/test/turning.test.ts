import { expect, test } from 'vitest';
import type { Drawn } from '../src/protocol';
import { plainTurn, standing, swing, tilted, turnsAround } from '../src/turning';

/** The corners of a box of 200 by 100 whose upper left one is at 10 and 20, turned and maybe mirrored. */
const stands = (degrees: number, mirrored = 1) =>
  [
    [0, 0],
    [200, 0],
    [200, 100],
    [0, 100],
  ].map(([x, y]) => {
    const by = swing({ x: mirrored * x!, y: y! }, degrees);
    return [10 + by.x, 20 + by.y];
  }) as Drawn['stands'];

test('says how something stands, unless it is mirrored or leans over', () => {
  const it = standing({ stands: stands(30) })!;
  expect([it.width, it.height, it.angle].map(Math.round)).toEqual([200, 100, 30]);
  expect(standing({ stands: stands(180) })!.angle).toBeCloseTo(180);
  expect(standing({ stands: stands(30, -1) })).toBeNull();
  expect(standing({ stands: null })).toBeNull();
  const leaning = stands(0)!;
  leaning[2] = [260, 120];
  leaning[3] = [60, 120];
  expect(standing({ stands: leaning })).toBeNull();
  expect(tilted({ stands: stands(0) })).toBeNull();
  expect(tilted({ stands: stands(-20) })!.angle).toBeCloseTo(-20);
});

test('says where the point is that something turns around', () => {
  const box = { x: 0, y: 0, width: 100, height: 50 };
  const turns = { x: 0, y: 0, width: 50, height: 50 };
  // Drawn at twice its size, and a text with room for more turns around the middle of its letters.
  const at = turnsAround({ box, turns, stands: stands(90) }, { origin: [0.5, 0.5] })!;
  expect([at.x, at.y].map(Math.round)).toEqual([-40, 70]);
  expect(turnsAround({ box, turns, stands: stands(30, -1) }, { origin: [0.5, 0.5] })).toBeNull();
  expect(turnsAround({ box: turns, turns, stands: stands(0) }, { origin: [0.5, 0.5] })).toBeNull();
  // An arrival can stretch it meanwhile, and a line has no height.
  const pose = { origin: [0.5, 0.5], scaleX: 2 } as const;
  expect(turnsAround({ box: turns, turns, stands: stands(0) }, pose)).not.toBeNull();
  const flat = { x: 0, y: 0, width: 100, height: 0 };
  const [a, b] = stands(90)!;
  const line = turnsAround({ box: flat, turns: flat, stands: [a, b, b, a] }, pose)!;
  expect([line.x, line.y].map(Math.round)).toEqual([10, 120]);
});

test('writes a turn as a person would', () => {
  expect([12.3, 370, -190, 180, -180, 360, 0].map(plainTurn)).toEqual([
    12.3, 10, 170, 180, 180, 0, 0,
  ]);
});
