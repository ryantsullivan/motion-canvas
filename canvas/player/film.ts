// The clip in an exported page, and what a person can change in it. The engine writes the same shape in
// `crates/motion-canvas/src/web_page.rs`.
import type { Begins } from '../src/begins';
import type { Key, Move, Timeline, Track } from '@canvas/design/motion';
import { keysOf, properties } from '../src/clip';
import { ms } from '../src/json';
import { words } from '../src/names';
import type { Look } from '../src/protocol';

/** Words of a scene. In its code, `key` stands in their place. */
export interface Words {
  key: string;
  element: string;
  text: string;
}

/** What can be changed. */
export interface Editable {
  timeline: Timeline;
  /** Seconds. */
  length: number;
  words: Words[];
}

export interface FilmScene extends Editable {
  id: string;
  name: string;
  code: string;
  /** The pictures its code imports, as data addresses. */
  pictures: Record<string, string>;
  /** The code of its rows, by the name it imports them by. */
  modules: Record<string, string>;
  /** How it takes over from the one before it. */
  begins?: Begins;
  /** Only this part of it plays, in seconds. The whole of it when missing. */
  part?: [number, number];
  /** As it was exported, once something has changed. */
  first?: Editable;
}

/** What someone said about a moment of a scene. */
export interface Remark {
  id: string;
  scene: string;
  /** Seconds from the start of the scene. */
  at: number;
  /** Who said it, when they gave a name. */
  name: string;
  body: string;
  createdAt: string;
}

export interface Film {
  title: string;
  width: number;
  height: number;
  /** The frame it is shown in, when that has another shape. It fills it, or all of it shows. */
  frame?: { width: number; height: number; fill: boolean } | null;
  look: Look;
  scenes: FilmScene[];
  /** A data address. */
  sound: string | null;
  comments?: Remark[];
}

/**
 * The scene's code and its modules with its words in them. The compiler writes them inside quotes of one kind or
 * another. They are in a module where a label is drawn over the scene.
 */
export function codeOf({ code, modules, words }: Pick<FilmScene, 'code' | 'modules' | 'words'>) {
  const quoted = (text: string) => JSON.stringify(text).slice(1, -1).replace(/['`$]/g, '\\$&');
  const said = (code: string) =>
    words.reduce((out, { key, text }) => out.replace(key, () => quoted(text)), code);
  const own = Object.entries(modules).map(([name, code]) => [name, said(code)]);
  return { code: said(code), modules: Object.fromEntries(own) as Record<string, string> };
}

export const commentId = () =>
  [...crypto.getRandomValues(new Uint8Array(10))]
    .map((n) => n.toString(16).padStart(2, '0'))
    .join('');

export const partOf = ({ part, length }: FilmScene): [number, number] => part ?? [0, length];

export interface Playing {
  scene: FilmScene;
  /** Seconds from the start of the film. */
  start: number;
  end: number;
}

export function playingOf(film: Film): Playing[] {
  let at = 0;
  return film.scenes.map((scene) => {
    const [from, to] = partOf(scene);
    const start = at;
    at = ms(at + to - from);
    return { scene, start, end: at };
  });
}

export const isMove = (value: unknown): value is Move =>
  typeof value === 'object' && value !== null;

/** A number that a scene counts to. */
export interface Figure {
  element: string;
  property: string;
  value: number;
}

export function figuresOf(timeline: Timeline): Figure[] {
  return Object.entries(timeline.tracks ?? {}).flatMap(([element, track]) =>
    properties(track)
      .filter((property) => property.startsWith('--'))
      .flatMap((property) => {
        const value = keysOf(track, property).at(-1)?.[1];
        return typeof value === 'number' ? [{ element, property, value }] : [];
      }),
  );
}

const withTrack = (timeline: Timeline, element: string, change: (track: Track) => Track) => ({
  ...timeline,
  tracks: { ...timeline.tracks, [element]: change(timeline.tracks?.[element] ?? {}) },
});

/** Every keyframe that has the last value gets the new one, so a number that has landed stays. */
export function withFigure(
  timeline: Timeline,
  { element, property, value }: Figure,
  first: Timeline,
): Timeline {
  // As it was exported, since a number on its way can be the same as the last one after a change.
  const were = keysOf(first.tracks?.[element] ?? {}, property);
  const last = were.at(-1)?.[1];
  return withTrack(timeline, element, (track) => {
    const keys = keysOf(track, property);
    const set = ([at, was, ...ease]: Key, n: number): Key =>
      [at, were[n]?.[1] === last ? value : was, ...ease] as Key;
    return { ...track, [property]: keys.map(set) } as Track;
  });
}

export function withMove(
  timeline: Timeline,
  element: string,
  way: 'enter' | 'exit',
  at: number,
): Timeline {
  return withTrack(timeline, element, (track) => {
    const move = track[way];
    return isMove(move) ? { ...track, [way]: { ...move, at } } : track;
  });
}

/** The film with a scene changed. What it was at first stays with it. */
export function withScene(film: Film, id: string, change: Partial<Editable>): Film {
  const scenes = film.scenes.map((scene) => {
    if (scene.id !== id) return scene;
    const { timeline, length, words } = scene;
    const next = { ...scene, first: scene.first ?? { timeline, length, words }, ...change };
    return next;
  });
  return { ...film, scenes };
}

/** The film as it was exported. */
export const asExported = (film: Film): Film => ({
  ...film,
  scenes: film.scenes.map(({ first, ...scene }) => ({ ...scene, ...first })),
});

/** What is different from the film as it was exported, as sentences that Claude can work from. */
export function changesOf(film: Film): string[] {
  return film.scenes.flatMap(({ id, name, first, ...now }) => {
    if (!first) return [];
    const out: string[] = [];
    if (now.length !== first.length)
      out.push(`make it ${now.length} s long (it was ${first.length} s)`);
    now.words.forEach(({ text }, n) => {
      const was = first.words[n]?.text;
      if (was !== text) out.push(`change the words “${was}” to “${text}”`);
    });
    const before = figuresOf(first.timeline);
    figuresOf(now.timeline).forEach(({ element, property, value }, n) => {
      const was = before[n]?.value;
      if (was !== value)
        out.push(`change “${figureName({ element, property, value })}” from ${was} to ${value}`);
    });
    for (const [element, track] of Object.entries(now.timeline.tracks ?? {}))
      for (const [way, verb] of [
        ['enter', 'arrive'],
        ['exit', 'leave'],
      ] as const) {
        const [a, b] = [first.timeline.tracks?.[element]?.[way], track[way]];
        if (isMove(a) && isMove(b) && a.at !== b.at)
          out.push(`let “${words(element)}” ${verb} at ${b.at} s (it was ${a.at} s)`);
      }
    return out.map((change) => `In the scene “${name || words(id)}”, ${change}.`);
  });
}

/** What to call the property of a scene's own, such as `--days` of `number`. */
export const figureName = ({ element, property }: Figure) =>
  `${words(element)}, ${words(property).toLowerCase()}`;
