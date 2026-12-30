import { expect, test } from 'vitest';
import { ownRows, renamed } from '../src/carrying';
import { usedBy } from '../src/rows';

const code = "import Loaf from '../parts/loaf';\nimport days from '../data/days.csv';\n";
const files = {
  rows: { 'data/days.csv': 'a,1', 'data/loaf.csv': 'b,2' },
  parts: { 'parts/loaf.tsx': 'one', 'parts/loaf-of.tsx': 'two' },
};

test('a scene is drawn with the drawings that it names', () => {
  expect(usedBy(code, files)).toEqual({ 'data/days.csv': 'a,1', 'parts/loaf.tsx': 'one' });
});

test('one that comes into a clip with another of its name gets a name of its own', () => {
  const { rows, names } = ownRows({ 'parts/loaf.tsx': 'theirs' }, usedBy(code, files));
  expect(rows).toEqual({ 'data/days.csv': 'a,1', 'parts/loaf-2.tsx': 'one' });
  expect(renamed(code, names)).toBe(code.replace('parts/loaf', 'parts/loaf-2'));
});
