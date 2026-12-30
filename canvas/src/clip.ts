// The live clip as the page reads and writes it. `docs/FORMAT.md` describes the document: maps of JSON
// texts, and a text for each scene's code. Everything the person does is one transaction, which is one
// step of undo.
import * as Y from 'yjs';
import type { Ease, Key, Move, Timeline, Track } from '@canvas/design/motion';
import { captionsFile, cuesOf, languageOf, readCues, writeCues, type Caption } from './captions';
import { piecesOf, plainPieces, type Piece } from './films';
import { ms, parse } from './json';
import { SCRIPT, narrations, withNarration } from './narration';
import type { Begins } from './begins';
import { copyCuesOf, removeCuesOf, type Cue } from './sounds';

export interface Scene {
  id: string;
  name: string;
  seconds: number;
  words?: string;
  picture?: string;
  hidden?: boolean;
  /** How it takes over from the scene before. A cut when missing. */
  begins?: Begins;
  /** The scenes that were merged into it, and when each begins in it. */
  merged?: { id: string; at: number }[];
}

/** What was asked for. */
export interface Brief {
  audience?: string;
  place?: string;
  seconds?: number;
}

/** How the captions of a clip look. What is missing is as it is by itself. */
export interface CaptionLook {
  size?: 'small' | 'normal' | 'large';
  place?: 'bottom' | 'middle' | 'top';
  color?: string;
  /** What keeps them readable on any picture. An outline when missing. */
  behind?: 'outline' | 'band' | 'none';
}

export interface Clip {
  title: string;
  claim: string;
  brief: Brief;
  kit: string;
  theme: string;
  /** The colors of its own that it has without a brand kit, by name, as `#rrggbb`. */
  colors: Record<string, string>;
  fps: number;
  width: number;
  height: number;
  scenes: Scene[];
  /** The code of the scenes that have some, by scene. */
  code: Record<string, string>;
  timelines: Record<string, Timeline>;
  /** By language. Null for a file that cannot be read. */
  captions: Record<string, Caption[] | null>;
  captionLook: CaptionLook;
  /** The numbers that the person says are right though no row has them, as they are written. */
  knownNumbers: string[];
  /** The files with rows for charts, by their path, such as `data/days.csv`. */
  rows: Record<string, string>;
  /** The drawings that scenes share, by their path, such as `parts/loaf.tsx`. */
  parts: Record<string, string>;
  /** The diagrams that were placed since the clip was opened, each with a hash of its file. */
  drawings: Record<string, string>;
  /** The whole script, and what of it is said in each scene, by scene. */
  script: string;
  narration: Record<string, string>;
  /** Music, effects, narration and other sound. */
  audio: Cue[];
}

export const EMPTY: Clip = {
  title: '',
  claim: '',
  brief: {},
  kit: 'starter',
  theme: 'light',
  colors: {},
  fps: 30,
  width: 1920,
  height: 1080,
  scenes: [],
  code: {},
  timelines: {},
  captions: {},
  captionLook: {},
  knownNumbers: [],
  rows: {},
  parts: {},
  drawings: {},
  script: '',
  narration: {},
  audio: [],
};

export const codeFile = (scene: string) => `scenes/${scene}.tsx`;

/** The shapes a clip is offered in. */
export const SHAPES: [name: string, width: number, height: number, about: string][] = [
  ['16:9', 1920, 1080, 'Wide'],
  ['9:16', 1080, 1920, 'Tall'],
  ['1:1', 1080, 1080, 'Square'],
  ['4:5', 1080, 1350, 'Portrait'],
];

const STILL: Timeline = { version: 1, tracks: {} };

/** The timeline of a scene, or one in which nothing moves. */
export const timelineOf = (clip: Clip, scene: string): Timeline => clip.timelines[scene] ?? STILL;

const ordered = <T extends { id: string }>(map: Y.Map<unknown>, order: unknown): T[] => {
  const ids = Array.isArray(order) ? order.filter((id) => typeof id === 'string') : [];
  // One that the order leaves out goes last, as the engine has it.
  const rest = [...map.keys()].filter((id) => !ids.includes(id)).sort();
  return [...new Set([...ids, ...rest])].flatMap((id) => {
    const thing = parse<object | null>(map.get(id), null);
    return thing ? [{ ...thing, id } as T] : [];
  });
};

/** Read the whole clip. Parts that did not change since `was` stay the same objects. */
export function read(doc: Y.Doc, was: Clip = EMPTY): Clip {
  const fields = doc.getMap('clip');
  const field = <T>(name: string, otherwise: T) => parse(fields.get(name), otherwise) ?? otherwise;
  const size = field('size', { width: 1920, height: 1080 });
  const scenes = ordered<Scene>(doc.getMap('scenes'), field<unknown>('scenes', []));
  const audio = ordered<Cue>(doc.getMap('audio'), field<unknown>('audio', []));
  // Without what every object has, since a scene can have the id `constructor`.
  const code = Object.create(null) as Record<string, string>;
  const files = doc.getMap('files');
  for (const { id } of scenes) {
    const text = files.get(codeFile(id));
    if (text instanceof Y.Text) code[id] = text.toString();
  }
  const captions: Record<string, Caption[] | null> = {};
  for (const [file, text] of files) {
    const language = languageOf(file);
    if (language && text instanceof Y.Text) captions[language] = readCues(text.toString());
  }
  const under = (folder: string): Record<string, string> =>
    Object.fromEntries(
      [...files].flatMap(([path, text]) =>
        path.startsWith(folder) && text instanceof Y.Text ? [[path, text.toString()]] : [],
      ),
    );
  const script = String(files.get(SCRIPT) ?? '');
  const timelines = Object.create(null) as Record<string, Timeline>;
  const known = new Set(scenes.map((s) => s.id));
  const part = (key: string): [string, string] | null => {
    const at = key.indexOf('/');
    const scene = key.slice(0, at);
    return known.has(scene) ? [scene, key.slice(at + 1)] : null;
  };
  const timeline = (scene: string) =>
    (timelines[scene] ??= { version: 1, tracks: {} }) as unknown as Record<string, unknown> & {
      tracks: Record<string, Track>;
    };
  for (const [key, value] of doc.getMap('timelines')) {
    const at = part(key);
    if (at && at[1] !== 'tracks') timeline(at[0])[at[1]] = parse(value, undefined);
  }
  for (const [key, value] of doc.getMap('tracks')) {
    const at = part(key);
    const track = parse<Track | null>(value, null);
    if (at && track) timeline(at[0]).tracks[at[1]] = track;
  }
  const same = <T>(now: T, before: T): T =>
    JSON.stringify(now) === JSON.stringify(before) ? before : now;
  for (const id of Object.keys(timelines)) {
    if (was.timelines[id]) timelines[id] = same(timelines[id]!, was.timelines[id]);
  }
  return {
    title: field('title', 'Untitled'),
    claim: field('claim', ''),
    brief: same(field<Brief>('brief', {}), was.brief),
    kit: field('kit', 'starter'),
    theme: field('theme', 'light'),
    colors: same(field<Record<string, string>>('colors', {}), was.colors),
    fps: field('fps', 30),
    width: size.width,
    height: size.height,
    scenes: same(scenes, was.scenes),
    code,
    timelines,
    captions: same(captions, was.captions),
    captionLook: same(field<CaptionLook>('captionLook', {}), was.captionLook),
    knownNumbers: same(field<string[]>('knownNumbers', []), was.knownNumbers),
    rows: under('data/'),
    parts: under('parts/'),
    drawings: Object.fromEntries(doc.getMap<string>('drawings')),
    script,
    narration: script === was.script ? was.narration : narrations(script),
    audio: same(audio, was.audio),
  };
}

/** Change a text by the smallest piece that differs, so that what others type meanwhile stays. */
export function rewrite(text: Y.Text, to: string) {
  const from = text.toString();
  if (from === to) return;
  let start = 0;
  while (start < from.length && start < to.length && from[start] === to[start]) start++;
  let end = 0;
  const most = Math.min(from.length, to.length) - start;
  while (end < most && from[from.length - 1 - end] === to[to.length - 1 - end]) end++;
  // Never between the two halves of one character.
  const low = (c: string | undefined) => c !== undefined && c >= '\udc00' && c <= '\udfff';
  if (start > 0 && (low(from[start]) || low(to[start]))) start--;
  if (end > 0 && (low(from[from.length - end]) || low(to[to.length - end]))) end--;
  const gone = from.length - end - start;
  if (gone > 0) text.delete(start, gone);
  if (to.length - end > start) text.insert(start, to.slice(start, to.length - end));
}

const set = (map: Y.Map<unknown>, key: string, value: unknown) => {
  const text = JSON.stringify(value);
  if (map.get(key) !== text) map.set(key, text);
};

/** Change fields of the clip itself. Undefined takes a field away. */
export function setClip(doc: Y.Doc, fields: Record<string, unknown>) {
  const clip = doc.getMap('clip');
  for (const [name, value] of Object.entries(fields)) {
    if (value === undefined) clip.delete(name);
    else set(clip, name, value);
  }
}

/** Change fields of a scene. Undefined takes a field away. */
export function setScene(doc: Y.Doc, id: string, fields: Partial<Scene>) {
  const scenes = doc.getMap('scenes');
  const was = parse<Record<string, unknown> | null>(scenes.get(id), null);
  if (!was) return;
  const now: Record<string, unknown> = { ...was, ...fields };
  for (const [name, value] of Object.entries(now)) if (value === undefined) delete now[name];
  set(scenes, id, now);
}

export const setOrder = (doc: Y.Doc, ids: string[]) => setClip(doc, { scenes: ids });

/** Set what is said in a scene. A script without words has no file. */
export function setNarration(doc: Y.Doc, scene: string, words: string, order: string[]) {
  const files = doc.getMap('files');
  const text = files.get(SCRIPT);
  const now = withNarration(String(text ?? ''), scene, words, order);
  if (!now) files.delete(SCRIPT);
  else if (text instanceof Y.Text) rewrite(text, now);
  else files.set(SCRIPT, new Y.Text(now));
}

/** An id made from a name, that no scene has. */
export function freshId(
  name: string,
  taken: (id: string) => boolean,
  /** When the name has no plain letters. */
  otherwise = 'scene',
): string {
  // An accent goes and its letter stays.
  const plain = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/ß/g, 'ss')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  const id = plain || otherwise;
  if (!taken(id)) return id;
  for (let n = 2; ; n++) if (!taken(`${id}-${n}`)) return `${id}-${n}`;
}

/** An id for a new scene. One that was merged into another keeps its id, for the comments that are on it. */
export const freshSceneId = (name: string, scenes: readonly Scene[]) =>
  freshId(name, (id) =>
    scenes.some((s) => s.id === id || s.merged?.some((gone) => gone.id === id)),
  );

/** Put a new scene at `index`, with the code and the timing of another when it is a copy. */
export function addScene(doc: Y.Doc, clip: Clip, index: number, scene: Scene, copyOf?: string) {
  set(doc.getMap('scenes'), scene.id, scene);
  const ids = clip.scenes.map((s) => s.id);
  ids.splice(index, 0, scene.id);
  setOrder(doc, ids);
  if (copyOf === undefined) return;
  for (const [language, cues] of Object.entries(clip.captions)) {
    const mine = cuesOf(cues ?? [], copyOf).map((cue) => ({ ...cue, scene: scene.id }));
    if (cues && mine.length) setCaptions(doc, language, [...cues, ...mine]);
  }
  const said = clip.narration[copyOf];
  if (said) setNarration(doc, scene.id, said, ids);
  copyCuesOf(doc, clip, copyOf, scene.id);
  const code = clip.code[copyOf];
  if (code !== undefined) doc.getMap('files').set(codeFile(scene.id), new Y.Text(code));
  for (const map of [doc.getMap('timelines'), doc.getMap('tracks')]) {
    for (const [key, value] of [...map]) {
      if (key.startsWith(`${copyOf}/`)) map.set(scene.id + key.slice(copyOf.length), value);
    }
  }
}

/** Take a scene away with everything it has. Undo brings all of it back. */
export function removeScene(doc: Y.Doc, clip: Clip, id: string) {
  for (const [language, cues] of Object.entries(clip.captions)) {
    if (cues?.some((cue) => cue.scene === id))
      setCaptions(
        doc,
        language,
        cues.filter((cue) => cue.scene !== id),
      );
  }
  setOrder(
    doc,
    clip.scenes.map((s) => s.id).filter((other) => other !== id),
  );
  setNarration(doc, id, '', []);
  doc.getMap('scenes').delete(id);
  removeCuesOf(doc, clip, id);
  doc.getMap('files').delete(codeFile(id));
  for (const map of [doc.getMap('timelines'), doc.getMap('tracks')]) {
    for (const key of [...map.keys()]) if (key.startsWith(`${id}/`)) map.delete(key);
  }
}

const joined = (between: string, ...all: (string | undefined)[]) =>
  all
    .map((text) => text?.trim())
    .filter(Boolean)
    .join(between) || undefined;

/** Whether a scene has something on it yet. */
export const isDrawn = (clip: Clip, scene: string) => Object.hasOwn(clip.code, scene);

/** The longest a scene can be, in seconds. */
const LONGEST = 3600;

/** Whether a scene has one after it that it can become one with, or that can be said why it cannot. */
export const hasNext = ({ scenes }: Clip, index: number) => index >= 0 && index < scenes.length - 1;
/** Whether a scene and the one after it can become one. Two drawings cannot, nor two that are too long. */
export function canMerge(clip: Clip, index: number): boolean {
  const [first, second] = [clip.scenes[index], clip.scenes[index + 1]];
  if (!first || !second || first.seconds + second.seconds > LONGEST) return false;
  return !(isDrawn(clip, first.id) && isDrawn(clip, second.id));
}

/**
 * Make one scene of the one at `index` and the one after it: as long as both, with the words of both.
 * It keeps the drawing that one of them has, and the sounds and captions of both. Answers the id of the one that stays.
 */
export function mergeScenes(doc: Y.Doc, clip: Clip, index: number): string | null {
  if (!canMerge(clip, index)) return null;
  const [first, second] = [clip.scenes[index]!, clip.scenes[index + 1]!];
  const [stays, goes] = isDrawn(clip, second.id) ? [second, first] : [first, second];
  const order = clip.scenes.map((s) => s.id);
  // Undo leaves what people said alone, so the comments on the scene that goes find their place by this.
  const by = stays === second ? 0 : first.seconds;
  const gone = [{ id: goes.id, at: 0 }, ...(goes.merged ?? [])];
  setScene(doc, stays.id, {
    name: first.name,
    merged: [...(stays.merged ?? []), ...gone.map(({ id, at }) => ({ id, at: ms(at + by) }))],
    seconds: ms(first.seconds + second.seconds),
    words: joined(' ', first.words, second.words),
    picture: joined(' ', first.picture, second.picture),
    hidden: (first.hidden && second.hidden) || undefined,
    begins: first.begins,
  });
  const said = joined('\n\n', clip.narration[first.id], clip.narration[second.id]);
  setNarration(doc, stays.id, said ?? '', order);
  const audio = doc.getMap('audio');
  for (const [id, text] of [...audio]) {
    const cue = parse<Record<string, unknown> | null>(text, null);
    if (cue?.scene !== first.id && cue?.scene !== second.id) continue;
    // What belongs to the drawing that stays goes on with it. The rest comes after the first scene.
    const later =
      cue.scene === second.id &&
      cue.element === undefined &&
      (goes === second || cue.kind === 'narration');
    const at = typeof cue.at === 'number' ? cue.at : 0;
    set(audio, id, { ...cue, scene: stays.id, ...(later && { at: ms(at + first.seconds) }) });
  }
  // Captions go with what is said, so those of the second scene come after the first, as its narration
  // does. What is said in a video goes on at its time.
  const narrated = clip.audio.some(
    (cue) =>
      cue.kind === 'narration' &&
      cue.scene === second.id &&
      cue.element === undefined &&
      !cue.muted,
  );
  const speaks = Object.values(timelineOf(clip, second.id).tracks ?? {}).some((track) =>
    piecesOf(track as Track).some((piece) => !piece.muted),
  );
  const later = stays === second && speaks && !narrated ? 0 : first.seconds;
  const captions = Object.fromEntries(
    Object.entries(clip.captions).map(([language, cues]) => [
      language,
      cues?.map((cue) => {
        if (cue.scene !== first.id && cue.scene !== second.id) return cue;
        const by = cue.scene === second.id ? later : 0;
        return { ...cue, scene: stays.id, at: cue.at + by, until: cue.until + by };
      }) ?? null,
    ]),
  );
  for (const [language, cues] of Object.entries(captions))
    if (
      cues &&
      clip.captions[language]?.some(({ scene }) => scene === first.id || scene === second.id)
    )
      setCaptions(doc, language, cues);
  // Its sounds and captions are the other's now.
  removeScene(doc, { ...clip, audio: [], captions }, goes.id);
  return stays.id;
}

export function setCode(doc: Y.Doc, scene: string, source: string) {
  const files = doc.getMap('files');
  const text = files.get(codeFile(scene));
  if (text instanceof Y.Text) rewrite(text, source);
  else files.set(codeFile(scene), new Y.Text(source));
}

/** Set all captions of a language. */
export function setCaptions(doc: Y.Doc, language: string, cues: readonly Caption[]) {
  const files = doc.getMap('files');
  const order = parse(doc.getMap('clip').get('scenes'), null);
  const written = writeCues(cues, ordered<Scene>(doc.getMap('scenes'), order));
  const text = files.get(captionsFile(language));
  if (text instanceof Y.Text) rewrite(text, written);
  else files.set(captionsFile(language), new Y.Text(written));
}

/** Write a file of rows. */
export function setRows(doc: Y.Doc, path: string, to: string) {
  const text = doc.getMap('files').get(path);
  if (text instanceof Y.Text) rewrite(text, to);
}

/** Give the clip a file of rows, where it has none of that name. */
export function addRows(doc: Y.Doc, path: string, text: string) {
  const files = doc.getMap('files');
  if (!files.has(path)) files.set(path, new Y.Text(text));
}

/** A keyframe as the file writes it. */
const plainKey = ([at, value, ease]: Key): Key =>
  ease === undefined || ease === 'in-out' ? [ms(at), value] : [ms(at), value, ease];

const plainMove = (move: Move): Move => {
  const out: Move = { ...move, at: ms(move.at), dur: ms(move.dur) };
  if (!out.stagger) delete out.stagger;
  if (out.ease === undefined) delete out.ease;
  return out;
};

/** A track with rounded times, and without what says nothing. */
export function plainTrack(track: Track): Track | null {
  const out: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(track)) {
    if (value === undefined || value === null) continue;
    if (name === 'enter' || name === 'exit') out[name] = plainMove(value as Move);
    else if (name === 'film') {
      if ((value as Piece[]).length) out[name] = plainPieces(value as Piece[]);
    } else if (Array.isArray(value) && name !== 'origin') {
      if (value.length) out[name] = (value as Key[]).map(plainKey);
    } else out[name] = value;
  }
  return Object.keys(out).length ? (out as Track) : null;
}

/** Set how an element moves. Null, or a track that says nothing, takes it away. */
export function setTrack(doc: Y.Doc, scene: string, element: string, track: Track | null) {
  const map = doc.getMap('tracks');
  const key = `${scene}/${element}`;
  const plain = track && plainTrack(track);
  if (!plain) return map.delete(key);
  // A scene without a timeline file gets one with its first track.
  set(doc.getMap('timelines'), `${scene}/version`, 1);
  set(map, key, plain);
}

/** The names of a track's keyframed properties, its own ones first. */
export const properties = (track: Track | undefined): string[] =>
  Object.entries(track ?? {})
    .filter(
      ([name, value]) =>
        Array.isArray(value) && !['enter', 'exit', 'origin', 'film'].includes(name),
    )
    .map(([name]) => name)
    .sort((a, b) => Number(b.startsWith('--')) - Number(a.startsWith('--')));

export const keysOf = (track: Track | undefined, property: string): Key[] =>
  ((track as Record<string, unknown> | undefined)?.[property] as Key[] | undefined) ?? [];

export type { Cue, Ease, Key, Move, Timeline, Track };
