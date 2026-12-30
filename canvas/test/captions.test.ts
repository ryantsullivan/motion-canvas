import { expect, test } from 'vitest';
import * as Y from 'yjs';
import {
  inOrder,
  languageOf,
  readCues,
  retime,
  lastRoom,
  roomFor,
  writeCues,
  placeOf,
  swapped,
  type Caption,
} from '../src/captions';
import { languageIn } from '../src/captioning';
import { addScene, read, removeScene, setCaptions } from '../src/clip';

const cue = (at: number, until: number, text = 'x', scene = 'a'): Caption => ({
  scene,
  at,
  until,
  text,
});
const scenes = [{ id: 'b' }, { id: 'a' }];

test('writes the file just as the engine does', () => {
  // The same text is in the tests of `crates/clip-model/src/captions.rs`.
  const cues = [{ ...cue(1.5, 2.25, 'Second “one”\nline'), check: true }, cue(0, 1.5, 'First')];
  const text = writeCues(cues, scenes);
  expect(text).toBe(
    '{\n  "version": 1,\n  "cues": [\n' +
      '    {"scene":"a","at":0,"until":1.5,"text":"First"},\n' +
      '    {"scene":"a","at":1.5,"until":2.25,"text":"Second “one”\\nline","check":true}\n' +
      '  ]\n}\n',
  );
  expect(readCues(text)).toEqual([cues[1], cues[0]]);
  expect(writeCues([], scenes)).toBe('{\n  "version": 1,\n  "cues": []\n}\n');
});

test('says when a file cannot be read', () => {
  for (const text of ['', '{', '{"version":2,"cues":[]}', '{"version":1,"cues":[{"at":1}]}'])
    expect(readCues(text)).toBeNull();
  expect(languageOf('captions/pt-BR.json')).toBe('pt-BR');
  expect(languageOf('captions/notes.txt')).toBeUndefined();
});

test('captions follow the order of the scenes', () => {
  const all = [cue(3, 4, '3'), cue(1, 2, '1'), cue(5, 6, '0', 'b'), cue(0, 1, '9', 'gone')];
  expect(inOrder(all, scenes).map((c) => c.text)).toEqual(['0', '1', '3', '9']);
});

test('a new caption goes where there is room', () => {
  expect(roomFor([], 9.8, 10)).toBeNull();
  expect(lastRoom([], 10)).toEqual([8, 10]);
  expect(lastRoom([cue(2, 4), cue(8, 9.9)], 10)).toEqual([6, 8]);
  expect(lastRoom([cue(0, 10)], 10)).toBeNull();
  // One of them can last longer than the next.
  expect(lastRoom([cue(0, 10), cue(2, 3)], 10)).toBeNull();
  expect(lastRoom([cue(0, 6), cue(2, 3)], 10)).toEqual([8, 10]);
  expect(roomFor([], 1, 10)).toEqual([1, 3]);
  expect(roomFor([cue(2, 4)], 1, 10)).toEqual([1, 2]);
  expect(roomFor([cue(2, 4)], 3, 10)).toEqual([4, 6]);
  // Too little room before the first one.
  expect(roomFor([cue(0.2, 4)], 0, 10)).toEqual([4, 6]);
  expect(roomFor([cue(0, 10)], 3, 10)).toBeNull();
});

test('a caption moves and is trimmed between those beside it', () => {
  const all = [cue(0, 1), cue(2, 3), cue(5, 6)];
  expect(retime(all, 1, 'whole', 9, 10)).toMatchObject({ at: 4, until: 5 });
  expect(retime(all, 1, 'whole', 0, 10)).toMatchObject({ at: 1, until: 2 });
  expect(retime(all, 1, 'start', 0, 10)).toMatchObject({ at: 1, until: 3 });
  expect(retime(all, 1, 'end', 0, 10)).toMatchObject({ at: 2, until: 2.2 });
  expect(retime(all, 2, 'end', 20, 10)).toMatchObject({ until: 10 });
});

test('captions go along when a scene is copied or taken away', () => {
  const doc = new Y.Doc();
  doc.getMap('clip').set('scenes', '["a"]');
  doc.getMap('scenes').set('a', '{"name":"A","seconds":3}');
  setCaptions(doc, 'en', [cue(0, 1, 'Hello')]);
  addScene(doc, read(doc), 1, { id: 'c', name: 'C', seconds: 3 }, 'a');
  expect(read(doc).captions.en!.map((c) => [c.scene, c.text])).toEqual([
    ['a', 'Hello'],
    ['c', 'Hello'],
  ]);
  removeScene(doc, read(doc), 'a');
  expect(read(doc).captions.en!.map((c) => c.scene)).toEqual(['c']);
});

test('a caption is found again after others came before it, and a change of one keeps the rest', () => {
  const mine = cue(2, 3, 'mine');
  const now = [cue(0, 1, 'new'), cue(2, 3, 'mine'), cue(4, 5, 'also new')];
  expect(placeOf(now, mine)).toBe(1);
  expect(placeOf(now, cue(2, 3, 'before'))).toBe(-1);
  expect(swapped(now, mine, cue(2.5, 3, 'mine')).map(({ at }) => at)).toEqual([0, 2.5, 4]);
  expect(swapped(now, cue(9, 10), mine)).toEqual(now);
});

test('takes a language from the name of a file, and not any other word', () => {
  const of = (name: string) => languageIn(`launch${name}`);
  expect(['.en.srt', '.pt-BR.vtt', '.en.sdh.srt'].map(of)).toEqual(['en', 'pt-BR', 'en']);
  expect(['.srt', '.mov.srt', '.sdh.srt', '.new.srt', '.v2.srt'].map(of)).toEqual(
    Array(5).fill(undefined),
  );
});
