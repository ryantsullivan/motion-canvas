// What of an element changes while it is there, and how it is turned.
import { plainTurn } from './turning';
import { keysOf, properties, type Track } from './clip';
import type { Editor } from './editor';
import { kindOf } from './looks';
import { PROPERTIES } from './names';
import { isChart } from './rows';
import type { Element } from './studio';

/** What else people call a change. */
export const OTHER_WORDS: Record<string, string[]> = {
  x: ['position', 'left', 'right', 'path'],
  y: ['position', 'up', 'path'],
  scale: ['grow', 'shrink', 'zoom'],
  rotate: ['rotate', 'spin'],
  opacity: ['fade', 'transparent'],
  draw: ['trace', 'stroke'],
  blur: ['focus', 'soft'],
  fill: ['color'],
  stroke: ['color', 'outline'],
};

/** Whether a change of this kind does something for it. */
function suits(name: string, element: Element | undefined) {
  const kind = kindOf(element);
  if (name.startsWith('--')) return isChart(element);
  if (name === 'draw') return kind === 'line' || element?.name === 'path';
  if (name === 'fill') return kind === 'text' || kind === 'shape';
  if (name === 'stroke') return kind === 'line' || kind === 'shape';
  return true;
}

/** The changes that an element can get and does not have. */
export const changesFor = (track: Track | undefined, element: Element | undefined) => {
  const has = properties(track);
  const all = Object.entries(PROPERTIES);
  return Object.fromEntries(all.filter(([name]) => !has.includes(name) && suits(name, element)));
};

/** Begin a change of the one element that is picked, from the playhead on. */
export function addChange(editor: Editor, name: string) {
  const [id] = editor.getState().elements;
  if (id === undefined) return;
  const { rest } = PROPERTIES[name]!;
  void editor.setTrack(id, { ...editor.trackOf(id), [name]: [[editor.time, rest]] });
  // Where it goes is then a matter of dragging it.
  if (name === 'x' || name === 'y') {
    editor.seek(editor.time);
    editor.say('Now go to another time, and drag it to where it is then.');
  } else editor.say('Its first keyframe is at the playhead. Add the next one under “Changes”.');
}

/** How far it is turned, in degrees. Undefined when that changes while it is there. */
export function turnOf(track: Track | undefined): number | undefined {
  const values = new Set(keysOf(track, 'rotate').map(([, value]) => Number(value)));
  return values.size > 1 ? undefined : ([...values][0] ?? 0);
}

/** A track with one turn for all of its time. */
export function turnedTo({ rotate: _, ...track }: Track, degrees: number): Track {
  const plain = plainTurn(degrees);
  return plain ? { ...track, rotate: [[0, plain]] } : track;
}

/** Turn what is picked, for all of its time. */
export const turn = (editor: Editor, degrees: number) =>
  editor.changePicked((track) => turnedTo(track, degrees));
