import { expect, test } from 'vitest';
import { figuresOf, withFigure } from '../player/film';

test('a number keeps its way when it was the same as its start for a moment', () => {
  const first = {
    version: 1 as const,
    tracks: {
      days: {
        '--n': [
          [0, 0],
          [1, 15],
          [2, 15],
        ] as [number, number][],
      },
    },
  };
  const [figure] = figuresOf(first);
  const none = withFigure(first, { ...figure!, value: 0 }, first);
  const twelve = withFigure(none, { ...figure!, value: 12 }, first);
  expect(twelve.tracks?.days).toEqual({
    '--n': [
      [0, 0],
      [1, 12],
      [2, 12],
    ],
  });
});
