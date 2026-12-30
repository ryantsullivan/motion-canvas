import { expect, test } from 'vitest';
import { hueOf } from '../src/looks';

test('colors are called what people call them', () => {
  const names = {
    '#b3261e': 'Red',
    '#8a5a00': 'Brown',
    '#b8860b': 'Gold',
    '#1d6b3f': 'Green',
    '#d9702b': 'Orange',
    '#128a74': 'Teal',
    '#2456c7': 'Blue',
    '#a04db8': 'Purple',
    '#c2416b': 'Pink',
    '#fbe9e7': 'Pale red',
    '#808488': 'Gray',
  };
  expect(Object.fromEntries(Object.keys(names).map((hex) => [hex, hueOf(hex)]))).toEqual(names);
});
