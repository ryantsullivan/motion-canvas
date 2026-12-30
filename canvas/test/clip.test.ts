import { expect, test } from 'vitest';
import * as Y from 'yjs';
import {
  addScene,
  canMerge,
  freshId,
  freshSceneId,
  mergeScenes,
  plainTrack,
  properties,
  read,
  removeScene,
  rewrite,
  setCaptions,
  setNarration,
  setOrder,
  setScene,
  setTrack,
  timelineOf,
} from '../src/clip';
import { placed } from '../src/review/threads';

const clip = () => {
  const doc = new Y.Doc();
  const put = (map: string, key: string, value: unknown) =>
    doc.getMap(map).set(key, JSON.stringify(value));
  put('clip', 'title', 'One');
  put('clip', 'scenes', ['a', 'b']);
  put('scenes', 'a', { name: 'First', seconds: 2, extra: 'kept' });
  put('scenes', 'b', { name: 'Second', seconds: 3 });
  put('scenes', 'c', { name: 'Not in the order', seconds: 1 });
  put('timelines', 'a/version', 1);
  put('tracks', 'a/title', { enter: { at: 0, dur: 1 } });
  put('tracks', 'ab/title', { enter: { at: 0, dur: 1 } });
  doc.getMap('files').set('scenes/a.tsx', new Y.Text('export default 1'));
  return doc;
};

test('reads a clip, with a scene the order leaves out last', () => {
  const now = read(clip());
  expect(now.scenes.map((s) => s.id)).toEqual(['a', 'b', 'c']);
  expect(now.code).toEqual({ a: 'export default 1' });
  expect(Object.keys(now.timelines)).toEqual(['a']);
  expect(timelineOf(now, 'b').tracks).toEqual({});
});

test('what did not change stays the same object', () => {
  const doc = clip();
  const before = read(doc);
  setScene(doc, 'b', { seconds: 4 });
  const after = read(doc, before);
  expect(after.timelines.a).toBe(before.timelines.a);
  expect(after.scenes).not.toBe(before.scenes);
});

test('keeps fields of a scene that the page does not know', () => {
  const doc = clip();
  setScene(doc, 'a', { name: 'New', words: undefined });
  expect(JSON.parse(doc.getMap('scenes').get('a') as string)).toEqual({
    name: 'New',
    seconds: 2,
    extra: 'kept',
  });
});

test('copies a scene with its code and timing, and takes all of it away', () => {
  const doc = clip();
  addScene(doc, read(doc), 1, { id: 'copy', name: 'Copy', seconds: 2 }, 'a');
  const now = read(doc);
  expect(now.scenes.map((s) => s.id)).toEqual(['a', 'copy', 'b', 'c']);
  expect(now.code.copy).toBe(now.code.a);
  expect(now.timelines.copy).toEqual(now.timelines.a);
  removeScene(doc, now, 'a');
  const left = read(doc);
  expect(left.scenes.map((s) => s.id)).toEqual(['copy', 'b', 'c']);
  expect(left.code.a).toBeUndefined();
  // Another scene whose id only begins the same keeps its tracks.
  expect(doc.getMap('tracks').has('ab/title')).toBe(true);
});

test('writes a track without what says nothing', () => {
  expect(
    plainTrack({
      enter: { at: 0.10004, dur: 0.5, stagger: 0, ease: undefined },
      exit: undefined,
      x: [],
      y: [
        [0, 1, 'in-out'],
        [1.00049, 2, 'out'],
      ],
    }),
  ).toEqual({
    enter: { at: 0.1, dur: 0.5 },
    y: [
      [0, 1],
      [1, 2, 'out'],
    ],
  });
  expect(plainTrack({ enter: undefined })).toBeNull();
  const doc = clip();
  setTrack(doc, 'a', 'title', {});
  expect(doc.getMap('tracks').has('a/title')).toBe(false);
});

test('its own properties come first', () => {
  expect(properties({ x: [[0, 1]], origin: [0, 0], '--days': [[0, 1]] })).toEqual(['--days', 'x']);
});

test('changes only the piece of a text that differs', () => {
  const doc = new Y.Doc();
  const text = doc.getText();
  text.insert(0, 'one 😀 two');
  let deleted = 0;
  text.observe((e) => e.delta.forEach((d) => (deleted += d.delete ?? 0)));
  rewrite(text, 'one 😁 two');
  expect(text.toString()).toBe('one 😁 two');
  expect(deleted).toBe(2);
});

test('ids come from names, and never twice', () => {
  const taken = new Set(['the-ask', 'the-ask-2', 'scene']);
  expect(freshId('The ask!', (id) => taken.has(id))).toBe('the-ask-3');
  expect(freshId('日本', (id) => taken.has(id))).toBe('scene-2');
  const one = { id: 'one', name: 'One', seconds: 1, merged: [{ id: 'scene-2', at: 1 }] };
  expect(freshSceneId('Scene 2', [one])).toBe('scene-2-2');
});

test('the order names every scene once', () => {
  const doc = clip();
  setOrder(doc, ['b', 'a', 'b']);
  expect(read(doc).scenes.map((s) => s.id)).toEqual(['b', 'a', 'c']);
});

test('two scenes become one, with the words, the sounds and the drawing of both', () => {
  const doc = clip();
  const put = (id: string, cue: object) => doc.getMap('audio').set(id, JSON.stringify(cue));
  setScene(doc, 'a', { words: 'One.' });
  setScene(doc, 'b', { words: 'Two.', picture: 'A bar' });
  setNarration(doc, 'a', 'First words.', ['a', 'b', 'c']);
  setNarration(doc, 'b', 'Then more.', ['a', 'b', 'c']);
  put('hit', { kind: 'effect', scene: 'b', at: 0.5 });
  put('land', { kind: 'effect', scene: 'a', element: 'title' });
  const said = (scene: string, text: string) => ({ scene, at: 0.5, until: 1, text });
  setCaptions(doc, 'en', [said('a', 'One'), said('b', 'Two'), said('c', 'Three')]);
  setCaptions(doc, 'fr', [said('c', 'Trois')]);
  expect(mergeScenes(doc, read(doc), 0)).toBe('a');
  const now = read(doc);
  expect(now.captions).toEqual({
    en: [said('a', 'One'), { scene: 'a', at: 2.5, until: 3, text: 'Two' }, said('c', 'Three')],
    fr: [said('c', 'Trois')],
  });
  expect(now.scenes.map((s) => s.id)).toEqual(['a', 'c']);
  expect(now.scenes[0]).toEqual({
    id: 'a',
    name: 'First',
    seconds: 5,
    extra: 'kept',
    words: 'One. Two.',
    picture: 'A bar',
    merged: [{ id: 'b', at: 2 }],
  });
  const on = (scene: string) => placed(now, { scene, from: 0.5, to: 1 });
  expect(on('b')).toEqual({ scene: 'a', from: 2.5, to: 3 });
  expect(on('gone')).toEqual({ scene: 'gone', from: 0.5, to: 1 });
  expect(now.narration).toEqual({ a: 'First words.\n\nThen more.' });
  expect(now.code.a).toBeDefined();
  const cue = (id: string) => JSON.parse(doc.getMap('audio').get(id) as string) as object;
  expect(cue('hit')).toEqual({ kind: 'effect', scene: 'a', at: 2.5 });
  expect(cue('land')).toEqual({ kind: 'effect', scene: 'a', element: 'title' });
});

test('the drawing of the second scene stays, and two drawings are not merged', () => {
  const doc = clip();
  setOrder(doc, ['b', 'a', 'c']);
  setCaptions(doc, 'en', [
    { scene: 'a', at: 0, until: 1, text: 'Two' },
    { scene: 'b', at: 0, until: 1, text: 'One' },
  ]);
  expect(mergeScenes(doc, read(doc), 0)).toBe('a');
  const now = read(doc);
  expect(now.captions.en).toEqual([
    { scene: 'a', at: 0, until: 1, text: 'One' },
    { scene: 'a', at: 3, until: 4, text: 'Two' },
  ]);
  // Captions of a video stay with it, since it goes on at its time.
  const film = clip();
  setOrder(film, ['b', 'a', 'c']);
  setTrack(film, 'a', 'desk', { film: [{ src: 'media/x.mp4', at: 0, out: 1 }] });
  setCaptions(film, 'en', [{ scene: 'a', at: 0.5, until: 1, text: 'Said in it' }]);
  mergeScenes(film, read(film), 0);
  expect(read(film).captions.en?.[0]?.at).toBe(0.5);
  expect(now.scenes.map(({ id, name }) => [id, name])).toEqual([
    ['a', 'Second'],
    ['c', 'Not in the order'],
  ]);
  expect(now.code.a).toBeDefined();
  expect(canMerge(now, 1)).toBe(false);
  doc.getMap('files').set('scenes/c.tsx', new Y.Text('export default 2'));
  expect(canMerge(read(doc), 0)).toBe(false);
});
