// Comment threads as they are in the live clip: the thread's entry in `threads`, and each comment in
// `comments` under `<thread>/<comment>`. docs/FORMAT.md is the contract.
import { authorName, asksAi } from '@canvas/design';
import type * as Y from 'yjs';
import { keysOf, properties, timelineOf, type Clip, type Track } from '../clip';
import { ms, parse } from '../json';

export interface Author {
  kind: 'person' | 'claude';
  name: string;
}

/** What a thread is about: a stretch of a scene, a scene, or the whole clip when it names none. */
export interface Anchor {
  scene?: string;
  /** Seconds from the start of the scene. */
  from?: number;
  to?: number;
  /** The ids of the elements it is on, the main one first. */
  elements?: string[];
  /** When the main element started to move as the stretch was chosen. The stretch moves with it. */
  movedAt?: number;
  /** The words of the element then. */
  quote?: string;
}

export interface Comment {
  id: string;
  author: Author;
  body: string;
  createdAt: string;
  toClaude?: boolean;
  /** `copy` when a reviewer wrote it in an exported web page. It is no request to Claude, whatever it says. */
  via?: string;
  /** When it was last worded differently. */
  editedAt?: string;
}

export interface Thread {
  id: string;
  anchor: Anchor;
  status: string;
  /** Oldest first, and never empty. */
  comments: Comment[];
}

/** When an element first does something, as the engine has it (`starts` in `talk.rs`). */
export function starts(track: Track | undefined): number | undefined {
  if (track?.enter) return track.enter.at ?? 0;
  const first = properties(track).flatMap((name) => keysOf(track, name)[0]?.[0] ?? []);
  return first.length ? Math.min(...first) : undefined;
}

/** From when to when a thread is about, in its scene as it is now. Null when that is no stretch. */
export function rangeOf(clip: Clip, anchor: Anchor): [number, number] | null {
  const scene = clip.scenes.find((s) => s.id === anchor.scene);
  if (!scene || anchor.from === undefined) return null;
  const [main] = anchor.elements ?? [];
  const now =
    main === undefined
      ? undefined
      : starts((timelineOf(clip, scene.id).tracks as Record<string, Track>)[main]);
  const shift = now === undefined || anchor.movedAt === undefined ? 0 : now - anchor.movedAt;
  const within = (at: number) => ms(Math.min(Math.max(0, at + shift), scene.seconds));
  const from = within(anchor.from);
  return [from, Math.max(from, within(anchor.to ?? anchor.from))];
}

/** Where a comment is now, when its scene was merged into another. */
export function placed(clip: Clip, anchor: Anchor): Anchor {
  const { scene, from, to } = anchor;
  if (scene === undefined || clip.scenes.some((s) => s.id === scene)) return anchor;
  for (const { id, merged } of clip.scenes) {
    const at = merged?.find((gone) => gone.id === scene)?.at;
    if (at === undefined) continue;
    const out: Anchor = { ...anchor, scene: id };
    if (from !== undefined) out.from = ms(from + at);
    if (to !== undefined) out.to = ms(to + at);
    return out;
  }
  return anchor;
}

const read = <T>(text: unknown) => parse<T | null>(text, null);

const millis = (c: Comment): number => Date.parse(c.createdAt) || 0;

/** Every thread that says something, in the order they were begun. */
export function readThreads(doc: Y.Doc): Thread[] {
  const said = new Map<string, Comment[]>();
  for (const [key, text] of doc.getMap('comments')) {
    const [thread, id] = key.split('/') as [string, string?];
    const comment = read<Comment>(text);
    if (!id || !comment?.author || typeof comment.body !== 'string') continue;
    // Older clips have it as "Claude".
    const author = { ...comment.author, name: authorName(comment.author) };
    said.set(thread, [...(said.get(thread) ?? []), { ...comment, author, id }]);
  }
  const threads = [...doc.getMap('threads')].flatMap(([id, text]): Thread[] => {
    const entry = read<Partial<Thread>>(text);
    const comments = said.get(id);
    if (!entry || !comments) return [];
    comments.sort((a, b) => millis(a) - millis(b) || (a.id < b.id ? -1 : 1));
    return [{ id, anchor: entry.anchor ?? {}, status: entry.status ?? 'open', comments }];
  });
  return threads.sort((a, b) => millis(a.comments[0]!) - millis(b.comments[0]!));
}

/** Whether what a person says in a thread goes to Claude whatever it says. */
export function goesToClaude({ comments }: Thread): boolean {
  const [first] = comments;
  return (
    !!first?.toClaude ||
    (first?.via === undefined && asksAi(first?.body ?? '')) ||
    comments.some((c) => c.author.kind === 'claude')
  );
}

const random = () =>
  [...crypto.getRandomValues(new Uint8Array(6))].map((n) => (n % 36).toString(36)).join('');
const newId = (kind: string) => `${kind}-${Date.now().toString(36)}${random()}`;

/** The time now, and always after `last`, also when that one comes from a clock that is ahead. */
const after = (last?: Comment) =>
  new Date(Math.max(Date.now(), last ? millis(last) + 1 : 0)).toISOString();

export interface Words {
  author: Author;
  body: string;
  toClaude: boolean;
}

function put(doc: Y.Doc, thread: string, { author, body, toClaude }: Words, last?: Comment) {
  const id = newId('c');
  const comment = { id, author, body, createdAt: after(last), ...(toClaude && { toClaude }) };
  doc.getMap('comments').set(`${thread}/${id}`, JSON.stringify(comment));
}

/** Begin a thread, and give its id. */
export function begin(doc: Y.Doc, anchor: Anchor, words: Words): string {
  const id = newId('t');
  doc.transact(() => {
    doc.getMap('threads').set(id, JSON.stringify({ version: 1, anchor, status: 'open' }));
    put(doc, id, words);
  });
  return id;
}

/** Say something in a thread. One that was resolved opens again. */
export function answer(doc: Y.Doc, thread: Thread, words: Words) {
  doc.transact(() => {
    put(doc, thread.id, words, thread.comments.at(-1));
    if (thread.status !== 'open') setStatus(doc, thread.id, 'open');
  });
}

export function setStatus(doc: Y.Doc, id: string, status: 'open' | 'resolved') {
  const threads = doc.getMap('threads');
  const entry = read<object>(threads.get(id));
  if (entry) threads.set(id, JSON.stringify({ ...entry, status }));
}

export function reword(doc: Y.Doc, thread: string, comment: string, body: string) {
  const comments = doc.getMap('comments');
  const key = `${thread}/${comment}`;
  const now = read<Comment>(comments.get(key));
  if (!now) return;
  comments.set(key, JSON.stringify({ ...now, body, editedAt: after() }));
}

/** Take one comment away, and the whole thread with its last one. */
export function takeBack(doc: Y.Doc, thread: string, comment: string) {
  const comments = doc.getMap('comments');
  doc.transact(() => {
    comments.delete(`${thread}/${comment}`);
    if (![...comments.keys()].some((key) => key.startsWith(`${thread}/`)))
      doc.getMap('threads').delete(thread);
  });
}

/** Take a thread away with everything said in it. */
export function removeThread(doc: Y.Doc, id: string) {
  const comments = doc.getMap('comments');
  doc.transact(() => {
    doc.getMap('threads').delete(id);
    for (const key of [...comments.keys()]) if (key.startsWith(`${id}/`)) comments.delete(key);
  });
}

/** How long ago something was said, in a few words. */
export function ago(then: string, now: number): string {
  const at = Date.parse(then);
  if (Number.isNaN(at)) return '';
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
  const days = Math.floor(minutes / (24 * 60));
  if (days < 7) return days === 1 ? 'yesterday' : `${days} days ago`;
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return new Date(at).toLocaleDateString('en', {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}
