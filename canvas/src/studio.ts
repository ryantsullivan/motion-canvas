// What the page asks the engine over HTTP. Compiling and editing are pure functions of the code, so the
// page puts the answer into its own live clip, and undo has it as the person's.
import type { EmbedVideo } from '@canvas/design';
import { toBase64 } from 'lib0/buffer';
import type { Caption } from './captions';
import type { Finding } from './rows';
import type { Look } from './protocol';
import type { Set, Worked } from './review/suggestions';
import type { Mix, Recording } from './sounds';

export const at = (route: string, about: Record<string, string> = {}) => {
  const query = new URLSearchParams(about).toString();
  return `/api/motion/${route}${query && `?${query}`}`;
};

export const FRAME = at('frame');

/** What a prop is set to: a plain value, or code that the page only shows. */
export type Setting = { value: unknown } | { code: string };

/** One element in a scene's code. */
export interface Element {
  id: string;
  /** The tag as written: `text`, `rect`, `g`. */
  name: string;
  /** The id of the element around it. */
  parent?: string;
  /** The component whose code it is in, when that is not the scene itself. */
  component?: string;
  line: number;
  /** Whether its id is written in the code. Only then can it have a track. */
  pinned: boolean;
  /** Whether a loop draws it, so that it shows several times. */
  repeated: boolean;
  /** Whether it stands in the code by itself inside its parent, so that its place in the order can change. */
  direct: boolean;
  /** Whether it holds only plain words, which can be typed over in place. */
  text: boolean;
  /** Its words, piece by piece. */
  texts: string[];
  /** The ids of its further lines, when it is a text of several. They are not elements of their own then. */
  lines?: string[];
  /** Whether all of those lines begin where the first one does, so that they can move with it. */
  level?: boolean;
  props: Record<string, Setting>;
  /** What its inline `style` sets. */
  style?: Record<string, Setting>;
  /** Whether it takes more from code, as `{...props}`. */
  spread?: boolean;
}

export type Compiled =
  | {
      code: string;
      elements: Element[];
      pictures: string[];
      /** What it imports of the clip's rows and diagrams, as code by name. */
      modules: Record<string, string>;
      /** By the ids in the code that was seen before, the ones that the same elements have now. */
      ids: Record<string, string> | null;
    }
  | { problem: string };

export type Edit =
  | { op: 'setText'; id: string; text: string; run?: number }
  /** Null takes the prop away. */
  | { op: 'setProp'; id: string; name: string; value: unknown }
  /** Set it to something that the code imports, such as `color.accent` of the kit. */
  | { op: 'setName'; id: string; name: string; to: string }
  | { op: 'pin'; id: string }
  | { op: 'duplicate'; id: string }
  | { op: 'remove'; id: string }
  /** Put elements that stand side by side into a new one, whose id is `name`. */
  | { op: 'group'; ids: string[]; tag: 'g'; name: string }
  | { op: 'ungroup'; id: string }
  /** Put it after `index` others that are directly inside `parent`. */
  | { op: 'move'; id: string; parent: string; index: number }
  /** Add an element, written as code, after `index` others that are directly inside `parent`. */
  | { op: 'insert'; parent: string; index: number; jsx: string }
  | { op: 'import'; from: string; name?: string; local: string }
  /** Functions and values of the scene's own, as code. */
  | { op: 'declare'; code: string };

export interface Edited {
  source: string;
  /** Every element that is still there: the id it had, and the one it has now. */
  ids: Record<string, string>;
  /** For each edit, the id of the element it made. */
  created: (string | null)[];
}

export interface Kit extends Look {
  names: { color: Record<string, string>; chart: string[] };
  problems: string[];
  kits: { id: string; label: string }[];
  /** Whether it leaves room for colors of the clip's own. A brand kit does not. */
  ownColors: boolean;
  /** The names of colors that a clip's own look can replace. Its other colors are of what it draws. */
  kitNames: string[];
  /** Whether the kit lets an AI voice read the script. */
  voice: boolean;
}

/** A video or a picture that the clip has. */
export interface Item {
  file: string;
  kind: 'film' | 'picture';
  width?: number;
  height?: number;
  seconds?: number;
  sound?: boolean;
  bytes: number;
  /** Another one when the file has changed. */
  version: string;
  problem?: string;
}

export interface Listed {
  path: string;
  title?: string;
  scenes?: number;
  seconds?: number;
  /** The scene whose picture stands for the clip. */
  cover?: string;
  /** When it was last changed, in milliseconds. */
  changed?: number;
  problem?: string;
}

export type Format = 'mp4' | 'gif' | 'webm' | 'mov' | 'frames' | 'png' | 'html' | 'lottie' | 'otio';

/** A finished clip to start from. Its words and figures are made up. */
export interface Template {
  id: string;
  name: string;
  /** What it is for, in a sentence. */
  about: string;
  /** The scene whose picture stands for it. */
  cover: string;
  seconds: number;
  scenes: { id: string; name: string; words: string }[];
}

export interface Film {
  /** The file, or the folder of frames. */
  file: string;
  format: Format;
  seconds: number;
  frames: number;
  fps: number;
  width: number;
  height: number;
  bytes: number;
  notes: string[];
  /** The file with the captions, beside the video. */
  captions?: string;
}

export interface Exporting {
  done: number;
  total: number;
  film?: Film;
  problem?: string;
}

/** What to make a file of. The engine has the same in `export.rs`. */
export interface Order {
  format?: Format;
  /** Only this scene. */
  scene?: string;
  /** Only the part between these seconds of the clip, or of the scene. */
  from?: number;
  to?: number;
  /** The moment of a picture. */
  at?: number;
  /** The shape of the frame, such as `9:16`, when it is not the clip's. */
  shape?: string;
  /** Fill a frame of another shape, and lose what does not fit. */
  fill?: boolean;
  height?: number;
  fps?: number;
  /** Leave the background out. */
  clear?: boolean;
  /** How it has the captions, when it has them. */
  captions?: 'picture' | 'srt' | 'vtt';
  language?: string;
  /** Leave the sound out. */
  silent?: boolean;
}

/** What an export comes to, before it is made. */
export interface Cost {
  seconds: number;
  frames: number;
  width: number;
  height: number;
  /** How many seconds it takes to make, more or less. */
  takes: number;
}

/** A published version of a clip, as its `clip.v1.json` says it. */
export interface Version {
  version: number;
  published: string;
  seconds: number;
  width: number;
  height: number;
}

export interface Published {
  /** The newest first. */
  versions: Version[];
  /** Whether the clip is another now. Null when nothing can tell. */
  changed: boolean | null;
  /** Whether the newest lacks a format or the sound, and this machine can make it. */
  fuller: boolean;
}

export interface Publishing {
  done: number;
  total: number;
  made?: Version & { unchanged: boolean; notes: string[] };
  problem?: string;
}

export interface Deck {
  path: string;
  title: string;
  slides: number;
}

export interface Imported {
  path: string;
  /** What of the deck is not in the clip. */
  notes: string[];
}

/** What the engine said when it could not do something, in a sentence for the person. */
export class Refused extends Error {}
/** The engine did not answer at all, or nobody waits for its answer any more. */
export class Away extends Refused {}

const STOPPED = 'The canvas has stopped. Try again when it is back.';

async function send(url: string, options?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, options);
  } catch {
    throw new Away(STOPPED);
  }
}

async function answered<T>(response: Response): Promise<T> {
  const answer = (await response.json().catch((error: unknown) => {
    // The rest of the answer did not come.
    if (!(error instanceof SyntaxError)) throw new Away(STOPPED);
    return null;
  })) as (T & { message?: string; refused?: { message: string } }) | null;
  if (answer?.refused) throw new Refused(answer.refused.message);
  if (!response.ok || answer === null) throw new Refused(answer?.message ?? STOPPED);
  return answer;
}

export async function ask<T>(url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const file = body instanceof Blob;
  return answered(
    await send(
      url,
      body === undefined
        ? undefined
        : {
            method: 'POST',
            headers: { 'content-type': file ? 'application/octet-stream' : 'application/json' },
            body: file ? body : JSON.stringify(body),
            signal,
          },
    ),
  );
}

export const clips = () => ask<{ clips: Listed[] }>(at('clips'));
/** Make a clip. One from a template can fill an empty clip, `over`, which then has it at the same place. */
export const newClip = (
  title: string,
  from: { shape: string } | { template: string; over?: string },
) => ask<{ path: string; doc: string }>(at('clips'), { title, ...from });
/** Keep a copy of a file for Claude to work from, in the folder of the ones before it. */
export async function giveFile(file: File, of: string, folder?: string) {
  const about = { name: file.name, of, ...(folder && { folder }) };
  const response = await send(`/api/home/context?${new URLSearchParams(about).toString()}`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
    body: file,
  });
  if (response.ok) return (await response.json()) as { path: string; folder: string };
  const plain = response.headers.get('content-type')?.startsWith('text/plain');
  throw new Refused((plain && (await response.text())) || `“${file.name}” was not stored.`);
}
export const templates = () => ask<{ templates: Template[] }>(at('templates'));
export const templateCardUrl = (template: string, scene: string) =>
  at('templates/card', { template, scene });
/** What browsers send for a page that is gone: 64 KiB in all. */
const MOST_LEFT = 60_000;
/** Tells one version of a scene's code from another, as `mark_of` in the engine does: its bytes, and FNV-1a of them. */
export function markOf(code: string): string {
  const bytes = new TextEncoder().encode(code);
  const hash = bytes.reduce((hash, byte) => Math.imul(hash ^ byte, 0x01000193) >>> 0, 0x811c9dc5);
  return `${bytes.length}-${hash.toString(16)}`;
}
/** Words that a page still had, as edits of the code `seen`. */
export interface LeftWords {
  scene: string;
  seen: string;
  edits: Edit[];
}
/**
 * Give the engine what it has not confirmed, and the words that are in no code yet, while the page goes away, which
 * hears no answer any more. It goes together, since the words come after the changes.
 */
export function leaveWith(path: string, update: Uint8Array | null, words: LeftWords[]) {
  const changes = update && { update: toBase64(update) };
  const bytes = (text: string) => new Blob([text]).size;
  // The mark of the code in place of all of it, which does as long as the engine has the same code.
  const brief = words.map(({ scene, seen, edits }) => ({ scene, mark: markOf(seen), edits }));
  // As much as goes for sure. Where nothing does, all of it may still get there.
  const ways = [
    { path, words, ...changes },
    { path, words: brief, ...changes },
    ...(words.length
      ? [
          { path, words },
          { path, words: brief },
        ]
      : []),
  ].map((way) => JSON.stringify(way));
  const body = ways.find((way) => bytes(way) <= MOST_LEFT) ?? ways[0]!;
  void send(at('left'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
    keepalive: bytes(body) <= MOST_LEFT,
  }).catch(() => {});
}
/** The look of the clip, or of the clip with a suggestion. */
export const kit = (path: string, suggestion?: string) =>
  ask<Kit>(at('kit', suggestion === undefined ? { path } : { path, suggestion }));
/** `files` are the rows that the code names, as the page has them. */
export const compile = (
  path: string,
  scene: string,
  source: string,
  files: Record<string, string>,
  seen?: string,
) => ask<Compiled>(at('compile'), { path, scene, source, files, seen });
/** The elements that an edit is about. */
export const idsOf = (edit: Edit): string[] =>
  'ids' in edit ? edit.ids : 'id' in edit ? [edit.id] : [];
/** `seen` is the code that the ids are from, when it is not this one. */
export const edit = (scene: string, source: string, edits: Edit[], seen?: string) =>
  // Later edits of the scene wait for this one, so without an answer it is asked for again.
  ask<Edited>(at('edit'), { scene, source, edits, seen }, AbortSignal.timeout(30_000));
export interface Copied {
  imports: Edit[];
  /** `ids` are those it had, inside it too, and the ones it has now. */
  elements: { id: string; jsx: string; ids: Record<string, string> }[];
}
/** Elements of one scene's code as another can take them. */
export const copy = (from: {
  scene: string;
  source: string;
  ids: string[];
  into: string;
  /** Changes to them before they are taken. */
  aside: Edit[];
}) => ask<Copied>(at('copy'), from);
export const depth = (path: string) => ask<{ undo: number; redo: number }>(at('history', { path }));
export interface Taken {
  taken: { author: 'person' | 'claude' | 'files'; scenes: string[] } | null;
  left: { undo: number; redo: number };
}
export const step = (path: string, way: 'undo' | 'redo', by?: 'claude') =>
  // Later changes wait for it.
  ask<Taken>(at(way), { path, by }, AbortSignal.timeout(30_000));
/** What each open suggestion makes of the clip as it is, and all of them together. */
export const suggested = (path: string) =>
  ask<{ order: string[]; each: Record<string, Worked>; all: Set[] }>(at('suggestions', { path }));
/** Take suggestions in or turn them down. `left` says why some could not be. */
export const settle = (path: string, ids: string[], accept: boolean) =>
  ask<{ done: string[]; left: Record<string, string> }>(at('suggestions'), { path, ids, accept });
/** How each question to Claude stands, by its thread. */
export const questions = (path: string) =>
  ask<{ questions: Record<string, 'waiting' | 'seen' | 'away'> }>(at('questions', { path }));
/** What the person is called. */
export const me = () => ask<{ name: string }>(at('me'));
export const startExport = (path: string, order: Order) =>
  ask<{ id: number }>(at('export'), { path, ...order });
/** Work out an export, or say why it cannot be made. */
export const cost = (path: string, order: Order, signal?: AbortSignal) =>
  ask<Cost | { problem: string }>(at('export/cost'), { path, ...order }, signal);
/** What needs a look in an export. With `drawn`, also what only shows once its scenes are drawn. */
export const check = (path: string, order: Order, drawn: boolean, signal?: AbortSignal) =>
  ask<{ problems: string[]; findings: Finding[] }>(
    at('export/check'),
    { path, ...order, drawn },
    signal,
  );
export const exporting = (id: number) => ask<Exporting>(at('export', { id: String(id) }));
export const stopExport = (id: number) => ask<object>(at('export/stop'), { id });
export const filmUrl = (id: number) => at('export/file', { id: String(id) });

/** Mix the sound of the clip as the page has it: `clip` is what `clip.json` holds of it. */
export const mix = (path: string, clip: object, timelines: object) =>
  ask<Mix>(at('sound'), { path, clip, timelines });
export const soundUrl = (key: string) => at('sound/file', { key });
/** Keep a recording with the clip. `name` says what kind of file it is. */
export async function keepTake(path: string, name: string, recording: Blob) {
  if (recording.size > LARGEST)
    throw new Refused('This file is larger than 256 MB. Save its sound by itself, such as an MP3.');
  return ask<{ src: string; recording: Recording; generated: boolean }>(
    at('take', { path, name }),
    recording,
  );
}
/** What the engine takes at most (`LARGEST_TAKE` in `routes.rs`). */
const LARGEST = 256 * 1024 * 1024;
export const published = (path: string) => ask<Published>(at('published', { path }));
export const startPublishing = (path: string) => ask<{ id: number }>(at('publish'), { path });
export const publishing = (id: number) => ask<Publishing>(at('publish', { id: String(id) }));
export const stopPublishing = (id: number) => ask<object>(at('publish/stop'), { id });
/** A version as the pages of the other canvases get it. */
export const embedded = (path: string, view: string) =>
  ask<{ title: string; video?: EmbedVideo; problem?: string }>(
    `/api/embed?${new URLSearchParams({ kind: 'motion', src: path, view, w: '640', h: '360' })}`,
  );

export const decks = () => ask<{ decks: Deck[] }>(at('decks'));
export const importDeck = (path: string, over?: string) =>
  ask<Imported>(at('decks'), { path, over });

/** The picture of a scene. `version` changes when it would look different. */
export const cardUrl = (path: string, scene: string, version: string) =>
  at('card', { path, scene, v: version });

/** A picture of the clip as a data address, since the preview can load nothing by itself. */
export async function picture(path: string, src: string): Promise<string> {
  const response = await fetch(at('media', { path, src }));
  if (!response.ok) {
    const said = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new Refused(said?.message ?? STOPPED);
  }
  const blob = await response.blob();
  return new Promise((done, failed) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result as string);
    reader.onerror = () => failed(new Refused(`The picture ${src} could not be read.`));
    reader.readAsDataURL(blob);
  });
}

export const allMedia = (path: string) => ask<{ media: Item[] }>(at('media/all', { path }));
/** Copy a file into the clip. */
export const addMedia = async (path: string, file: File): Promise<Item> =>
  answered(await send(at('media', { path, name: file.name }), { method: 'POST', body: file }));

/** The copy of a video that the preview plays, or how much of it is made. */
export async function film(path: string, src: string): Promise<Blob | { done: number }> {
  const response = await send(at('film', { path, src }));
  if (response.status !== 200) return answered(response);
  try {
    return await response.blob();
  } catch {
    throw new Away(STOPPED);
  }
}

/** Read an SRT or WebVTT file, scene by scene. */
export const readCaptions = (path: string, file: File) =>
  ask<{ cues: Caption[] }>(at('captions/read', { path }), file);
/** A model for speech, which runs on this machine once it is here. */
export interface Model {
  id: string;
  name: string;
  /** What it is good for, in a sentence. */
  about: string;
  licence: string;
  maker: string;
  for: 'captions' | 'voice';
  bytes: number;
  files: { url: string; bytes: number }[];
  here: boolean;
}
export const speech = (path: string) =>
  ask<{ models: Model[]; chosen: string }>(at('speech', { path }));
/** A task that began, or the model that has to be here first. */
export type Begun = { id: number } | { needs: string };
/** Listen to the recordings of a scene, of one file, or of the whole clip. */
export const listen = (path: string, which: { scene?: string; src?: string }) =>
  ask<Begun>(at('speech/listen'), { path, ...which });
/** Have an AI voice read the script of these scenes. */
export const speak = (path: string, scenes: string[]) =>
  ask<Begun>(at('speech/speak'), { path, scenes });
/** Download a model. Ask the person first. */
export const fetchModel = (model: string) => ask<{ id: number }>(at('speech/model'), { model });
/** Take in a file of a model that the person has. */
export const takeModel = async (file: File): Promise<{ model: string; here: boolean }> =>
  answered(await send(at('speech/model'), { method: 'PUT', body: file }));

export interface SpeechTask {
  /** From 0 to 1. */
  done: number;
  problem?: string;
  stopped?: boolean;
  result?: {
    language?: string;
    /** Every caption in that language. */
    cues?: Caption[];
    /** How many of them are new. */
    new?: number;
    takes?: { scene: string; src: string; seconds: number; unsure: string[] }[];
  };
}
export const speechTask = (id: number) => ask<SpeechTask>(at('speech/task', { id: String(id) }));
export const stopSpeech = (id: number) => ask<object>(at('speech/stop'), { id });

export const captionsUrl = (path: string, language: string, kind: 'srt' | 'vtt') =>
  at('captions/file', { path, language, kind });
