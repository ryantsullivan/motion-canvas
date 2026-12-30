// What the person changed that the engine had not yet confirmed when the connection dropped. The page
// starts again on a fresh document, so those changes are made again there, wherever nobody else
// changed the same thing meanwhile.
import * as Y from 'yjs';
import { rewrite } from './clip';
import { parse } from './json';
import { SCRIPT, narrations, withNarration } from './narration';

const MAPS = [
  'clip',
  'scenes',
  'audio',
  'timelines',
  'tracks',
  'files',
  'threads',
  'comments',
] as const;

/** Everything in a clip, as plain text by map and key. */
export type Snapshot = Record<(typeof MAPS)[number], Map<string, string>>;

export const snapshot = (doc: Y.Doc): Snapshot =>
  Object.fromEntries(
    MAPS.map((name) => [name, new Map([...doc.getMap(name)].map(([k, v]) => [k, String(v)]))]),
  ) as Snapshot;

export interface Unsent {
  before: Snapshot;
  after: Snapshot;
}

/** Whether two values are the same. The engine can write the fields of one in another order. */
function same(name: string, a: string | undefined, b: string | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || name === 'files') return false;
  try {
    return inOrder(JSON.parse(a)) === inOrder(JSON.parse(b));
  } catch {
    return false;
  }
}

const inOrder = (value: unknown): string =>
  JSON.stringify(value, (_key, part: unknown) =>
    part !== null && typeof part === 'object' && !Array.isArray(part)
      ? Object.fromEntries(Object.entries(part).sort(([a], [b]) => (a < b ? -1 : 1)))
      : part,
  );

const ids = (order: unknown): string[] => {
  const read = parse<unknown>(order, []);
  return Array.isArray(read) ? read.filter((id) => typeof id === 'string') : [];
};

/** Their script with my narration of the scenes in which they left it as it was. */
function bothSaid(was = '', mine = '', there = '', order: string[]) {
  const [before, said, theirs] = [was, mine, there].map(narrations) as [Said, Said, Said];
  let [text, whole] = [there, true];
  for (const id of new Set([...Object.keys(before), ...Object.keys(said)])) {
    if (said[id] === before[id] || said[id] === theirs[id]) continue;
    const gone = said[id] !== undefined && !order.includes(id);
    if (theirs[id] === before[id] && !gone) text = withNarration(text, id, said[id] ?? '', order);
    else whole = false;
  }
  return { text, whole };
}
type Said = Record<string, string>;

/** Make the changes again in `doc`. Returns false when some could not be. */
export function resend(doc: Y.Doc, { before, after }: Unsent): boolean {
  let whole = true;
  const now = snapshot(doc);
  doc.transact(() => {
    for (const name of MAPS) {
      const map = doc.getMap(name);
      for (const key of new Set([...before[name].keys(), ...after[name].keys()])) {
        const [was, mine, there] = [before, after, now].map((all) => all[name].get(key));
        if (same(name, was, mine) || same(name, there, mine)) continue;
        if (name === 'files' && key === SCRIPT && !same(name, there, was)) {
          // The scenes as they are now, with those that I added.
          const listed = ids(doc.getMap('clip').get('scenes'));
          // One that the list leaves out is still a scene, and comes last.
          const order = [...new Set([...listed, ...[...doc.getMap('scenes').keys()].sort()])];
          const script = bothSaid(was, mine, there, order);
          whole &&= script.whole;
          if (!script.text) map.delete(key);
          else if (map.get(key) instanceof Y.Text) rewrite(map.get(key) as Y.Text, script.text);
          else map.set(key, new Y.Text(script.text));
        } else if (!same(name, there, was)) whole = false;
        else if (mine === undefined) map.delete(key);
        else if (name !== 'files') map.set(key, mine);
        else {
          const text = map.get(key);
          if (text instanceof Y.Text) rewrite(text, mine);
          else map.set(key, new Y.Text(mine));
        }
      }
    }
  });
  return whole;
}
