// Comments that people wrote in an exported web page, brought into the live clip. The page keeps them in a
// copy of itself (`canvas/player`). Whoever wrote them may be outside the project, so everything in the file
// is checked, and none of it is a request to Claude: `via` says where it is from.
import type * as Y from 'yjs';
import { changesOf, type Film, type Remark } from '../../player/film';
import type { Clip } from '../clip';
import { ms } from '../json';
import { placed, type Anchor } from './threads';

const MOST = 500;
const LONGEST = 5000;

export interface FromPage {
  /** The title of the clip it was exported from. */
  title: string;
  /** In sentences, what was changed in the page. */
  changes: string[];
  comments: Remark[];
  /** The ids of the film's scenes. */
  scenes: string[];
}

const isObject = (it: unknown): it is Record<string, unknown> =>
  typeof it === 'object' && it !== null && !Array.isArray(it);

/** So much of a text. Half of a character, which JSON has a way to write, could not be read by the engine. */
const cut = (text: string, most: number) =>
  text.slice(0, most).replace(/\p{Surrogate}/gu, '\ufffd');
const line = (text: unknown, most: number) =>
  typeof text === 'string' ? cut(text.replace(/\s+/g, ' ').trim(), most) : '';

/** A clip's title as a page has it. */
export const titleOf = ({ title }: { title: string }) => line(title, LONGEST);

function remarkOf(it: unknown): Remark[] {
  if (!isObject(it)) return [];
  const { id, scene, at, name, body, createdAt } = it;
  const said = typeof body === 'string' ? cut(body.trim(), LONGEST) : '';
  if (typeof id !== 'string' || !/^[a-z0-9]{8,40}$/.test(id) || !said) return [];
  const time = typeof createdAt === 'string' ? Date.parse(createdAt) : NaN;
  // A clock that is ahead would put every answer after a time that has not come.
  const then = new Date(Math.min(Number.isNaN(time) ? Date.now() : time, Date.now()));
  return [
    {
      id,
      scene: typeof scene === 'string' ? scene : '',
      at: typeof at === 'number' && Number.isFinite(at) ? Math.max(0, at) : 0,
      name: line(name, 80),
      body: said,
      createdAt: then.toISOString(),
    },
  ];
}

/** What an exported page has to say, or null when the text is no such page. */
export function readPage(html: string): FromPage | null {
  // It is only read: nothing in it runs or loads.
  const text = new DOMParser().parseFromString(html, 'text/html').getElementById('film');
  try {
    const film: unknown = JSON.parse(text?.textContent ?? '');
    if (!isObject(film) || !Array.isArray(film.scenes)) return null;
    return pageOf(film as unknown as Film);
  } catch {
    return null;
  }
}

export function pageOf(film: Film): FromPage {
  const remarks: unknown[] = Array.isArray(film.comments) ? film.comments : [];
  return {
    title: titleOf(film),
    changes: changesOf(film),
    comments: remarks.flatMap(remarkOf).slice(0, MOST),
    scenes: film.scenes.map(({ id }) => id),
  };
}

/** The same text has the same id, so what is brought in twice is there once. */
function idOf(text: string): string {
  let [a, b] = [0x811c9dc5, 0x1000193];
  for (const char of text) {
    a = Math.imul(a ^ char.codePointAt(0)!, 0x1000193);
    b = Math.imul(b + char.codePointAt(0)!, 0x5bd1e995) ^ (b >>> 13);
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

/** Put what a page says into the clip, and give how many threads that began. */
export function bringIn(doc: Y.Doc, clip: Clip, { changes, comments }: FromPage): string[] {
  const threads = doc.getMap('threads');
  const begun: string[] = [];
  const put = (id: string, anchor: Anchor, name: string, body: string, createdAt: string) => {
    if (threads.has(id)) return;
    const author = { kind: 'person', name: name || 'Someone' };
    const comment = { id: 'c-1', author, body, createdAt, via: 'copy' };
    threads.set(id, JSON.stringify({ version: 1, anchor, status: 'open' }));
    doc.getMap('comments').set(`${id}/c-1`, JSON.stringify(comment));
    begun.push(id);
  };
  doc.transact(() => {
    for (const { id, scene, at, name, body, createdAt } of comments) {
      // It can have been merged into another since.
      const now = placed(clip, { scene, from: at });
      const there = clip.scenes.find((s) => s.id === now.scene);
      // The comment keeps its own scene, as one from the canvas does, so that it is right after an undo too.
      const shift = (now.from ?? at) - at;
      const from = there && ms(Math.max(0, Math.min(at, there.seconds - shift)));
      const anchor = there ? { scene, from, to: from } : {};
      put(`t-${id}`, anchor, name, body, createdAt);
    }
    if (changes.length) {
      const text = cut(changes.join('\n'), LONGEST);
      // Whoever changed it is only known when one person alone has given a name.
      const [name = '', ...others] = new Set(comments.map((it) => it.name).filter(Boolean));
      const body = `Changed in the web page:\n${text}`;
      put(`t-page-${idOf(text)}`, {}, others.length ? '' : name, body, new Date().toISOString());
    }
  });
  return begun;
}
