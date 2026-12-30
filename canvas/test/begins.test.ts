import { expect, test } from 'vitest';
import { beginsOf, partAt, takeOver, takingOf } from '../src/begins';

test('a scene takes over in a way that is known, and else with a cut', () => {
  expect(beginsOf({ begins: { with: 'fade', seconds: 0.5 } })).toEqual({
    with: 'fade',
    seconds: 0.5,
  });
  expect(beginsOf({ begins: { with: 'fade', seconds: 9 } })?.seconds).toBe(3);
  for (const begins of [
    undefined,
    null,
    { with: 'spin', seconds: 1 },
    { with: 'fade', seconds: 0 },
  ])
    expect(beginsOf({ begins })).toBeNull();
});

test('it starts and ends gently, as in a video', () => {
  const half = { with: 'fade', seconds: 0.5 } as const;
  expect([0, 0.25, 0.5, 2].map((time) => partAt(half, 4, time))).toEqual([0, 0.5, 1, 1]);
  // No longer than the scene is.
  expect(partAt({ with: 'wipe', seconds: 3 }, 1, 0.5)).toBe(0.5);
});

test('a circle opens where the scene says and reaches every corner', () => {
  const size = { width: 1920, height: 1080 };
  const middle = takingOf({ with: 'circle', seconds: 1 }, 0.5, size);
  expect(middle).toMatchObject({ how: 'circle', part: 0.5, circle: { x: 50, y: 50 } });
  expect(middle.circle!.reach).toBeCloseTo(Math.SQRT1_2 * 100);
  const corner = beginsOf({ begins: { with: 'circle', seconds: 1, x: -20, y: 0 } })!;
  expect(takingOf(corner, 1, size).circle).toMatchObject({ x: 0, y: 0 });
  expect(takingOf(corner, 1, size).circle!.reach).toBeCloseTo(Math.SQRT2 * 100);
  const [now, before] = [0, 1].map(() => ({ style: {} as CSSStyleDeclaration }));
  takeOver(takingOf(corner, 0.5, size), now!, before!, '#fff');
  expect(now!.style.clipPath).toMatch(/^circle\(70\.71.*% at 0% 0%\)$/);
});
