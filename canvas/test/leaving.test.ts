import { expect, test } from 'vitest';
import { markOf } from '../src/studio';

test('a mark of code is the one that the engine makes', () => {
  // The same is in the tests of routes.rs.
  expect(markOf('Zoë 🚀\n')).toBe('10-b58a2cf3');
  expect(markOf('a')).not.toBe(markOf('b'));
});
