import { expect, test } from 'vitest';
import { roughly } from '../src/Export';

test('says how long an export takes as exactly as a guess can', () => {
  const said = [1, 12, 52, 54, 70, 100, 600, 3400, 9000].map(roughly);
  expect(said).toEqual([
    'a few seconds',
    'about 10 seconds',
    'about 50 seconds',
    'about 55 seconds',
    'about a minute',
    'about 2 minutes',
    'about 10 minutes',
    'about an hour',
    'about 3 hours',
  ]);
});
