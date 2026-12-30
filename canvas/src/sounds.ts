// The sounds of a clip as the page reads, places and changes them. `docs/FORMAT.md` lists the fields of
// a sound, and the engine mixes them (`crates/motion-canvas/src/sound.rs`).
import type * as Y from 'yjs';
import { freshId, timelineOf, type Clip, type Track } from './clip';
import { ms, parse } from './json';
import { lengthOf, spans } from './timing';

export interface Cue {
  id: string;
  /** `music`, `effect`, `narration` or `media`. */
  kind: string;
  muted?: boolean;
  /** The scene that `at` counts from. The start of the clip when missing. */
  scene?: string;
  /** An element of that scene that `at` counts from, and what it does then. */
  element?: string;
  event?: string;
  at?: number;
  seconds?: number;
  gain?: number;
  fadeIn?: number;
  fadeOut?: number;
  duck?: number;
  preset?: string;
  tempo?: number;
  key?: string;
  seed?: number;
  src?: string;
  in?: number;
  out?: number;
  /** An AI voice said it. The scenes it is heard in say so in the picture. */
  generated?: boolean;
}

/** A recording: how long it is, and how loud it is fifty times a second, from 0 to 100. */
export interface Recording {
  seconds: number;
  peaks: number[];
}
export const PEAKS = 50;

/** What the engine says of the sounds after it mixed them. */
export interface Mix {
  /** What the mixed sound is fetched by. Nothing when nothing sounds. */
  key: string | null;
  problems: { cue: string; message: string }[];
  recordings: Record<string, Recording>;
  /** How long each effect rings, by the sound's id. */
  lengths: Record<string, number>;
}
export const SILENT: Mix = { key: null, problems: [], recordings: {}, lengths: {} };

export const MUSIC: [string, string][] = [
  ['warm', 'Warm'],
  ['bright', 'Bright'],
  ['calm', 'Calm'],
  ['drive', 'Driving'],
];
export const EFFECTS: [string, string][] = [
  ['tick', 'Tick'],
  ['pop', 'Pop'],
  ['chime', 'Chime'],
  ['thud', 'Thud'],
  ['whoosh', 'Whoosh'],
  ['rise', 'Rise'],
];
/** The kinds of sound, in the order of their rows, with what a row of them is called. */
export const KINDS: [string, string][] = [
  ['music', 'Music'],
  ['narration', 'Narration'],
  ['media', 'Your sounds'],
  ['effect', 'Effects'],
];
/** The effects that can be made longer or shorter. */
const STRETCHES = ['whoosh', 'rise'];
/** How much earlier than what it goes with a sound can start, in seconds. The mixer takes no more. */
export const EARLIEST = -60;

/** Whether it is music under the clip: made from code, or a file that goes with no scene. */
export const isMusic = ({ kind, scene, at }: Cue) =>
  kind === 'music' || (kind === 'media' && scene === undefined && !at);

/** What a sound is called on the page. */
export function soundName(cue: Cue, clip: Clip): string {
  const named = (all: [string, string][], otherwise: string) =>
    all.find(([preset]) => preset === cue.preset)?.[1] ?? otherwise;
  if (cue.kind === 'music') return `${named(MUSIC, 'Warm')} music`;
  if (cue.kind === 'effect') return named(EFFECTS, 'Effect');
  if (cue.kind !== 'narration') return cue.src?.split('/').at(-1) ?? 'Recording';
  const scene = clip.scenes.find((s) => s.id === cue.scene);
  const what = cue.generated ? 'AI voice' : 'Narration';
  return scene ? `${what} of ${scene.name}` : what;
}

/** What is said in a scene. */
export const saidIn = (clip: Clip, scene: string): string => clip.narration[scene] ?? '';

/** When something happens to an element, in seconds from the start of its scene. */
function momentOf(track: Track | undefined, event = 'landed'): number | null {
  const move = event === 'enter' || event === 'landed' ? track?.enter : track?.exit;
  if (!move) return null;
  return event === 'enter' || event === 'exit' ? move.at : move.at + move.dur;
}

export interface Place {
  /** Seconds from the start of the clip, where its own time counts from. */
  from: number;
  start: number;
  length: number;
}

/** Where a sound is in the clip. Nothing when its scene is left out, or it has nothing to go by. */
export function placeOf(cue: Cue, clip: Clip, mix: Mix): Place | null {
  let from = 0;
  if (cue.scene !== undefined) {
    const span = spans(clip.scenes).find((s) => s.scene.id === cue.scene);
    if (!span) return null;
    from = span.start;
    if (cue.element !== undefined) {
      const tracks = timelineOf(clip, cue.scene).tracks as Record<string, Track>;
      const moment = momentOf(tracks[cue.element], cue.event);
      if (moment === null) return null;
      from += moment;
    }
  }
  const start = ms(from + (cue.at ?? 0));
  const most = cue.seconds ?? Infinity;
  let length: number;
  if (cue.kind === 'music') length = Math.min(most, lengthOf(clip.scenes) - start);
  else if (cue.kind === 'effect') {
    const rings = mix.lengths[cue.id];
    // While it is dragged, the engine has not heard of its new length.
    length = STRETCHES.includes(cue.preset ?? '')
      ? (cue.seconds ?? rings ?? 1)
      : (rings ?? cue.seconds ?? 0.3);
  } else {
    const all = mix.recordings[cue.src ?? '']?.seconds;
    length = Math.min(most, Math.min(cue.out ?? all ?? 1, all ?? Infinity) - (cue.in ?? 0));
  }
  return { from: ms(from), start, length: Math.max(0, ms(length)) };
}

/** The scenes in which an AI voice is heard. The engine finds the same (`speech::voiced`). */
export function voicedIn(clip: Clip, mix: Mix): string[] {
  const said = clip.audio.filter((cue) => cue.generated && !cue.muted);
  const places = said.map((cue) => placeOf(cue, clip, mix)).filter((place) => place !== null);
  const playing = spans(clip.scenes);
  return clip.scenes
    .filter(({ id, seconds }) => {
      const span = playing.find(({ scene }) => scene.id === id);
      // A scene that is left out can still be looked at by itself.
      if (!span) return said.some((cue) => cue.scene === id);
      const [from, to] = [span.start + 0.05, span.start + seconds - 0.05];
      return places.some(({ start, length }) => start < to && start + length > from);
    })
    .map(({ id }) => id);
}

/** The fields of a sound that is moved to start at `to`. It goes with the scene that it is then in. */
export function movedTo(cue: Cue, place: Place, to: number, clip: Clip): Partial<Cue> {
  const start = Math.max(Math.min(0, place.start), to);
  const stay = { at: Math.max(EARLIEST, ms(start - place.from)) };
  if (cue.scene === undefined || cue.element !== undefined) return stay;
  const all = spans(clip.scenes);
  const home = all.find((s) => s.scene.id === cue.scene);
  // One that leads up to its scene, or runs on after it, still belongs to it.
  if (home && start < home.end && start + place.length >= home.start) return stay;
  const other = all.find((s) => start < s.end) ?? all.at(-1);
  return other ? { scene: other.scene.id, at: ms(start - other.start) } : stay;
}

/** Where a sound shows that has nothing to go by any more, so that it can be mended or deleted. */
export function standIn(cue: Cue, clip: Clip): Place | null {
  // One in a scene that is left out is silent on purpose, and comes back with the scene.
  if (clip.scenes.some((scene) => scene.id === cue.scene && scene.hidden)) return null;
  const from = spans(clip.scenes).find((span) => span.scene.id === cue.scene)?.start ?? 0;
  return { from, start: from, length: 0 };
}

/** Which ends of a sound can be dragged. */
export function endsOf(cue: Cue): { start: boolean; end: boolean } {
  if (cue.kind === 'effect') {
    const stretches = STRETCHES.includes(cue.preset ?? '');
    return { start: stretches, end: stretches };
  }
  return { start: cue.kind !== 'music', end: true };
}

const SHORTEST = 0.1;

/** The fields of a sound when one of its ends is dragged to `to`, in seconds of the clip. */
export function trimmed(
  cue: Cue,
  place: Place,
  side: 'start' | 'end',
  to: number,
  clip: Clip,
  mix: Mix,
): Partial<Cue> {
  const recorded = cue.kind !== 'music' && cue.kind !== 'effect';
  const from = cue.in ?? 0;
  if (side === 'start') {
    let by = Math.min(to - place.start, place.length - SHORTEST);
    // There is nothing before the beginning of a recording.
    if (recorded) by = Math.max(by, -from);
    by = Math.max(by, EARLIEST - (cue.at ?? 0));
    const at = ms((cue.at ?? 0) + by);
    if (!recorded) return { at, seconds: ms(place.length - by) };
    return {
      at,
      in: ms(from + by) || undefined,
      ...(cue.seconds === undefined ? {} : { seconds: ms(cue.seconds - by) }),
    };
  }
  const length = Math.max(SHORTEST, to - place.start);
  if (recorded) {
    const all = mix.recordings[cue.src ?? '']?.seconds ?? Infinity;
    const out = ms(from + length);
    const whole = out >= all - 0.001;
    // An AI voice always says how long it is, since the picture is labeled for just as long.
    if (whole && cue.generated) return { out: ms(all), seconds: undefined };
    return { out: whole ? undefined : out, seconds: undefined };
  }
  // Music that reaches the end stays with it when the clip gets longer.
  if (cue.kind === 'music' && place.start + length >= lengthOf(clip.scenes) - 0.001)
    return { seconds: undefined };
  return { seconds: ms(length) };
}

// Changes of the live clip. Each belongs to a transaction, which is one step of undo.

const write = (map: Y.Map<unknown>, key: string, value: unknown) => {
  const text = JSON.stringify(value);
  if (map.get(key) !== text) map.set(key, text);
};
const setOrder = (doc: Y.Doc, ids: string[]) => write(doc.getMap('clip'), 'audio', ids);

/** Put new sounds after the others. */
export function addCues(doc: Y.Doc, clip: Clip, cues: Cue[]) {
  const map = doc.getMap('audio');
  for (const cue of cues) write(map, cue.id, cue);
  const known = clip.audio.map((c) => c.id).filter((id) => map.has(id));
  setOrder(doc, [...new Set([...known, ...cues.map((c) => c.id)])]);
}

/** Change fields of a sound. Undefined takes a field away. */
export function setCue(doc: Y.Doc, id: string, fields: Partial<Cue>) {
  const map = doc.getMap('audio');
  const was = parse<Record<string, unknown> | null>(map.get(id), null);
  if (!was) return;
  const now: Record<string, unknown> = { ...was, ...fields };
  for (const [name, value] of Object.entries(now)) if (value === undefined) delete now[name];
  write(map, id, now);
}

export function removeCues(doc: Y.Doc, clip: Clip, ids: string[]) {
  if (!ids.length) return;
  const map = doc.getMap('audio');
  for (const id of ids) map.delete(id);
  setOrder(
    doc,
    clip.audio.map((c) => c.id).filter((id) => !ids.includes(id)),
  );
}

/** An id for a new sound, which none of `also` has either. */
export const freshCueId = (name: string, clip: Clip, also: Cue[] = []) =>
  freshId(name, (id) => [...clip.audio, ...also].some((cue) => cue.id === id));

/** The sounds of a scene go with it when it is deleted. */
export const removeCuesOf = (doc: Y.Doc, clip: Clip, scene: string) =>
  removeCues(
    doc,
    clip,
    clip.audio.filter((cue) => cue.scene === scene).map((cue) => cue.id),
  );

/** And a copy of it has them too. */
export function copyCuesOf(doc: Y.Doc, clip: Clip, scene: string, to: string) {
  const copies: Cue[] = [];
  for (const cue of clip.audio)
    if (cue.scene === scene)
      copies.push({ ...cue, id: freshCueId(cue.id.replace(/-\d+$/, ''), clip, copies), scene: to });
  if (copies.length) addCues(doc, clip, copies);
}
