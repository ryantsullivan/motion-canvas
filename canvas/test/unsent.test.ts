import { expect, test } from 'vitest';
import * as Y from 'yjs';
import { resend, snapshot } from '../src/unsent';

const track = (value: object) => {
  const doc = new Y.Doc();
  doc.getMap('tracks').set('one', JSON.stringify(value));
  return doc;
};

test('a change is made again on a clip whose fields are in another order', () => {
  const before = snapshot(track({ dur: 0.5, at: 1 }));
  const after = snapshot(track({ dur: 0.5, at: 2 }));
  const now = track({ at: 1, dur: 0.5 });
  expect(resend(now, { before, after })).toBe(true);
  expect(JSON.parse(now.getMap<string>('tracks').get('one')!)).toEqual({ at: 2, dur: 0.5 });
});

test('what someone else changed meanwhile stays', () => {
  const before = snapshot(track({ at: 1 }));
  const after = snapshot(track({ at: 2 }));
  const now = track({ at: 3 });
  expect(resend(now, { before, after })).toBe(false);
  expect(now.getMap('tracks').get('one')).toBe('{"at":3}');
});

const scripted = (scenes: string[], script: string) => {
  const doc = new Y.Doc();
  doc.getMap('clip').set('scenes', JSON.stringify(scenes));
  doc.getMap('files').set('script.md', new Y.Text(script));
  return doc;
};
const scriptOf = (doc: Y.Doc) => String(doc.getMap('files').get('script.md'));
const script = (said: Record<string, string>) =>
  Object.entries(said)
    .map(([id, words]) => `## ${id}\n\n${words}\n`)
    .join('\n');

test('narration written while away comes back scene by scene', () => {
  const before = snapshot(scripted(['a', 'b'], script({ a: 'A', b: 'B' })));
  const after = snapshot(scripted(['a', 'b'], script({ a: 'Mine', b: 'B' })));

  const other = scripted(['a', 'b'], script({ a: 'A', b: 'Theirs' }));
  expect(resend(other, { before, after })).toBe(true);
  expect(scriptOf(other)).toBe(script({ a: 'Mine', b: 'Theirs' }));

  const same = scripted(['a', 'b'], script({ a: 'Theirs', b: 'B' }));
  expect(resend(same, { before, after })).toBe(false);
  expect(scriptOf(same)).toBe(script({ a: 'Theirs', b: 'B' }));
});

test('narration of a scene that was added while away goes to its place', () => {
  const before = snapshot(scripted(['a', 'b'], script({ a: 'A', b: 'B' })));
  const after = snapshot(scripted(['a', 'b', 'c'], script({ a: 'A', b: 'B', c: 'C' })));
  const now = scripted(['a', 'b'], script({ a: 'Theirs', b: 'B' }));
  expect(resend(now, { before, after })).toBe(true);
  expect(scriptOf(now)).toBe(script({ a: 'Theirs', b: 'B', c: 'C' }));
});

test('narration of a scene that was deleted meanwhile does not come back unseen', () => {
  const before = snapshot(scripted(['a', 'b'], script({ a: 'A' })));
  const after = snapshot(scripted(['a', 'b'], script({ a: 'A', b: 'B' })));
  const now = scripted(['a'], script({ a: 'Theirs' }));
  expect(resend(now, { before, after })).toBe(false);
  expect(scriptOf(now)).toBe(script({ a: 'Theirs' }));
});

test('narration of a scene that was added while away stays when others added one too', () => {
  const add = (doc: Y.Doc, id: string) => {
    doc.getMap('scenes').set(id, '{}');
    return doc;
  };
  const before = snapshot(scripted(['a'], script({ a: 'A' })));
  const after = snapshot(add(scripted(['a', 'c'], script({ a: 'A', c: 'C' })), 'c'));
  const now = add(scripted(['a', 'd'], script({ a: 'Theirs' })), 'd');
  // Their order of the scenes stays, and mine is still there.
  expect(resend(now, { before, after })).toBe(false);
  expect(scriptOf(now)).toBe(script({ a: 'Theirs', c: 'C' }));
});
