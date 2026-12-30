import { expect, test } from 'vitest';
import { called } from '../src/names';
import type { Element } from '../src/studio';

test('an element with a made-up id is called by its words', () => {
  const element = (name: string, texts: string[]) => ({ name, texts, pinned: true }) as Element;
  expect(called(element('text', ['October']), 'text-03e9d1')).toBe('October');
  expect(called(element('Label', ['October']), 'label-03e9d1')).toBe('October');
  expect(called(element('motion.text', ['October']), 'text-03e9d1')).toBe('October');
  expect(called(element('text', ['October']), 'last-month')).toBe('Last month');
  // What Insert names is only its kind.
  expect(called(element('text', ['October']), 'text-2')).toBe('October');
  expect(called(element('text', ['October']), 'heading')).toBe('October');
});
