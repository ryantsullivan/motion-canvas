import { expect, test } from 'vitest';
import { further, pressed, wholes } from '../src/picking';
import type { Box } from '../src/protocol';
import type { Element } from '../src/studio';

const element = (id: string, name: string, parent?: string, pinned = true) =>
  ({ id, name, parent, pinned, direct: true }) as Element;
const box = (id: string, within: string[], more: Partial<Box> = {}): Box => ({
  id,
  copy: 0,
  within,
  x: 0.4,
  y: 0.4,
  width: 0.1,
  height: 0.1,
  ...more,
});
const all = { x: 0, y: 0, width: 1, height: 1 };

// A boat with a cabin that has a window, in a view that a camera moves over.
const elements = [
  element('Scene/g', 'g', undefined, false),
  element('view', 'g', 'Scene/g'),
  element('boat', 'g', 'view'),
  element('Scene/g/g', 'g', 'boat', false),
  element('cabin', 'g', 'Scene/g/g'),
  element('window', 'rect', 'cabin'),
  element('hull', 'path', 'Scene/g/g'),
  element('sun', 'circle', 'view'),
];
const deck = ['Scene/g', 'view', 'boat', 'Scene/g/g'];
const boxes = [
  box('Scene/g', [], all),
  box('view', ['Scene/g'], all),
  box('boat', ['Scene/g', 'view']),
  box('Scene/g/g', deck.slice(0, 3)),
  box('hull', deck),
  box('cabin', deck),
  box('window', [...deck, 'cabin']),
  box('sun', ['Scene/g', 'view']),
];
const chain = (id: string) =>
  wholes(
    boxes.find((b) => b.id === id)!,
    boxes,
    elements,
  );

test('a thing of several parts is found from any of them', () => {
  expect(chain('window')).toEqual(['boat', 'cabin', 'window']);
  expect(chain('hull')).toEqual(['boat', 'hull']);
  // What holds everything is not one of the things in it.
  expect(chain('sun')).toEqual(['sun']);
});

test('a press picks the whole, until the person has gone into it', () => {
  expect(pressed(chain('window'), [], boxes)).toBe('boat');
  expect(pressed(chain('window'), ['boat'], boxes)).toBe('boat');
  expect(pressed(chain('window'), ['hull'], boxes)).toBe('cabin');
  expect(pressed(chain('hull'), ['window'], boxes)).toBe('hull');
  expect(pressed(chain('sun'), ['window'], boxes)).toBe('sun');
});

test('two presses go one step further in', () => {
  expect(further(chain('window'), ['boat'])).toBe('cabin');
  expect(further(chain('window'), ['cabin'])).toBe('window');
  expect(further(chain('window'), ['window'])).toBe('window');
});

test('what a loop draws is a whole, unless its parts have names', () => {
  const loop = { ...element('Scene/g/g', 'g', 'Scene/g', false), repeated: true };
  const within = ['Scene/g', 'Scene/g/g'];
  const drawn = [box('Scene/g', [], all), box('Scene/g/g', ['Scene/g']), box('bar', within)];
  const found = (pinned: boolean) =>
    wholes(drawn[2]!, drawn, [elements[0]!, loop, element('bar', 'rect', 'Scene/g/g', pinned)]);
  expect(found(false)).toEqual(['Scene/g/g', 'bar']);
  expect(found(true)).toEqual(['bar']);
});
