import { expect, test } from 'vitest';
import {
  boxOf,
  closeGap,
  gainOf,
  movePiece,
  percentOf,
  plainPieces,
  sceneCode,
  splitPieces,
  trimPiece,
  withoutPiece,
  type Piece,
} from '../src/films';

const one: Piece[] = [{ src: 'media/a.mp4', at: 1, in: 2, out: 6 }];

test('a split leaves the same moments of the file at the same times', () => {
  const two = splitPieces(one, 2.5)!;
  expect(two).toEqual([
    { src: 'media/a.mp4', at: 1, in: 2, out: 3.5 },
    { src: 'media/a.mp4', at: 2.5, in: 3.5, out: 6 },
  ]);
  // Nothing to cut at an edge, or where nothing plays.
  for (const at of [0.5, 1, 1.05, 4.95, 5, 7]) expect(splitPieces(one, at)).toBeNull();
});

test('trimming goes as far as the file and the pieces beside it', () => {
  expect(trimPiece(one, 0, 'start', 1.5)[0]).toMatchObject({ at: 1.5, in: 2.5, out: 6 });
  // There are two seconds before it in the file, and only one in the scene.
  expect(trimPiece(one, 0, 'start', -4)[0]).toMatchObject({ at: 0, in: 1 });
  expect(trimPiece(one, 0, 'end', 60, 8)[0]).toMatchObject({ at: 1, in: 2, out: 8 });
  expect(trimPiece(one, 0, 'end', 0)[0]!.out).toBe(2.1);
  const two = splitPieces(one, 2.5)!;
  expect(trimPiece(two, 0, 'end', 4)[0]!.out).toBe(3.5);
  expect(trimPiece(two, 1, 'start', 0)[1]).toMatchObject({ at: 2.5, in: 3.5 });
});

test('a piece moves between those beside it, and the last one can run over the end', () => {
  const [a, b] = splitPieces(one, 2.5)! as [Piece, Piece];
  const apart = [a, { ...b, at: 4 }];
  expect(movePiece(apart, 0, 9, 10)[0]!.at).toBe(2.5);
  expect(movePiece(apart, 1, 0, 10)[1]!.at).toBe(2.5);
  expect(movePiece(apart, 1, 9.95, 10)[1]!.at).toBe(9.9);
  expect(closeGap(apart, 1)[1]!.at).toBe(2.5);
  expect(closeGap(withoutPiece(apart, 0), 0)[0]!.at).toBe(0);
});

test('writes pieces as the files have them', () => {
  const [plain] = plainPieces([
    { src: 'a.mp4', at: 0.10004, in: 0, out: 2.00049, gain: 0, muted: false },
  ]);
  expect(plain).toEqual({ src: 'a.mp4', at: 0.1, out: 2 });
});

test('volume in percent and in decibels', () => {
  expect(percentOf()).toBe(100);
  expect(gainOf(100)).toBe(0);
  expect(gainOf(0)).toBe(-60);
  expect(percentOf(gainOf(50))).toBe(50);
  expect(gainOf(100000)).toBe(12);
});

test('places on the frame keep the shape of what is in the middle', () => {
  const frame = { width: 1920, height: 1080 };
  const { width, height } = boxOf('middle', frame, 9 / 16);
  expect(width / height).toBeCloseTo(9 / 16, 2);
  expect(height).toBeLessThan(1080);
  expect(boxOf('right', frame)).toEqual({ x: 960, y: 0, width: 960, height: 1080 });
});

test('the code of a scene for a photo takes any name of a file', () => {
  const clip = { width: 1920, height: 1080 };
  const code = sceneCode('<image href={photo} />', { film: false, src: "media/a 'b'.png" }, clip);
  expect(code).toMatch(/^import photo from (["']).*\1;$/m);
  expect(code).toContain(`"../media/a 'b'.png"`);
});
