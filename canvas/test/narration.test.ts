import { expect, test } from 'vitest';
import { narrations, secondsToSay, unplaced, withNarration } from '../src/narration';

const ORDER = ['the-wait', 'by-month', 'the-ask'];
const SCRIPT =
  '# Access\n\n## the-wait\n\nFifteen days.\n\nFor access.\n\n## the-ask\n\nAsk early.\n';

// The same cases as in `crates/clip-model/src/script.rs`.
test('reads what is said in each scene', () => {
  expect(narrations(SCRIPT)).toEqual({
    'the-wait': 'Fifteen days.\n\nFor access.',
    'the-ask': 'Ask early.',
  });
  expect(narrations('## a\n\n## b\nB')).toEqual({ b: 'B' });
  expect(narrations('## a\r\n\r\nOne.\r\nTwo.\r\n')).toEqual({ a: 'One.\nTwo.' });
  expect(narrations('## a\n### b\n## Not An Id\n')).toEqual({ a: '### b\n## Not An Id' });
});

test('changes one scene and nothing else', () => {
  const set = (id: string, words: string, from = SCRIPT, order = ORDER) =>
    withNarration(from, id, words, order);
  expect(set('the-ask', ' Ask today.\n')).toBe(SCRIPT.replace('Ask early.', 'Ask today.'));
  const more = set('by-month', 'No better.');
  expect(more).toBe(SCRIPT.replace('## the-ask', '## by-month\n\nNo better.\n\n## the-ask'));
  expect(set('by-month', '', more)).toBe(SCRIPT);
  expect(set('by-month', ' ')).toBe(SCRIPT);
  expect(set('a', 'One.', '', ['a'])).toBe('## a\n\nOne.\n');
  expect(set('a', '', '## a\n\nOne.\n', ['a'])).toBe('');
  expect(set('a', 'A', '## b\n\nB\n', ['a', 'b'])).toBe('## a\n\nA\n\n## b\n\nB\n');
  expect(set('b', 'B\nC', '## a\r\n\r\nA\r\n', ['a', 'b'])).toBe(
    '## a\r\n\r\nA\r\n\r\n## b\r\n\r\nB\r\nC\r\n',
  );
  expect(set('a', '', '## a\n\nNew\n\n## b\n\nB\n\n## a\n\nOld\n', ['a', 'b'])).toBe('## b\n\nB\n');
  expect(narrations('').constructor).toBeUndefined();
  expect(narrations(set('a', 'One.\n## b\nTwo.', '', ['a', 'b']))).toEqual({ a: 'One.\nb\nTwo.' });
});

test('says which words have no scene', () => {
  expect(unplaced(SCRIPT, ORDER)).toBe('');
  expect(unplaced(SCRIPT, ['the-wait'])).toBe('Ask early.');
  expect(unplaced('# T\n\nOne.\n\n## a\n\nA\n', ['a'])).toBe('One.');
});

test('says how long words take', () => {
  expect(secondsToSay('A new starter waits fifteen days for access, in 2026.')).toBe(4);
  expect(secondsToSay('')).toBe(0);
});
