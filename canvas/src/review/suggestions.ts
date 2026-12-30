// The changes that Claude suggests, as they are in the live clip, and what each would do in words.
import * as Y from 'yjs';
import { pieceAt, poseAt, valueAt, viewAt, type Camera, type Posed } from '@canvas/design/motion';
import { beginsOf, CUT, HOWS } from '../begins';
import { read, timelineOf, type Clip, type Track } from '../clip';
import { parse } from '../json';
import { ADDED, inSeconds } from '../timing';
import { cuesOf, languageName } from '../captions';
import { PART_BY_PART, PRESETS } from '../names';
import { cellsOf } from '../rows';
import { soundName } from '../sounds';
import { starts } from './threads';

/** One value of the live clip as it would be: its map, its key and its text, or null when it goes. */
export type Set = [map: string, key: string, text: string | null];

export interface Reworded {
  scene: string;
  element: string;
  from: string;
  to: string;
}

/** By scene, the ids that elements have with a suggestion, by those they have in the clip as it is. */
export type Renamed = Record<string, Record<string, string>>;

/** What the engine makes of a suggestion with the clip as it is now. */
export interface Worked {
  scenes: string[];
  /** Why it cannot be taken any more. */
  problem?: string;
  set?: Set[];
  words?: Reworded[];
  ids?: Renamed;
}

export interface Suggestion {
  id: string;
  /** Why, in a sentence. */
  reason: string;
  createdAt: string;
  /** The comment thread that it answers. */
  thread?: string;
  /** The maps of the live clip that it changes. */
  maps: string[];
  /** The scenes it changes, once that is known. */
  scenes: string[];
  problem?: string;
  words: Reworded[];
  ids: Renamed;
  /** The clip with it. Null until the engine has said, and when it cannot be taken. */
  after: Clip | null;
  /** The clip that `after` was made of. What the suggestion does is told against this one: the clip can be
   * further by the time the engine has worked it out again. */
  base: Clip | null;
}

/** The suggestions that wait, oldest first. `was` has what is already known of them. */
export function readSuggestions(doc: Y.Doc, was: Suggestion[]): Suggestion[] {
  const all = [...doc.getMap('suggestions')].flatMap(([id, text]): Suggestion[] => {
    const entry = parse<{
      reason?: string;
      createdAt?: string;
      thread?: string;
      changes?: { in: string }[];
    } | null>(text, null);
    if (!entry) return [];
    const { reason = '', createdAt = '', thread } = entry;
    const maps = [...new Set((entry.changes ?? []).map((change) => change.in))];
    const known = was.find((s) => s.id === id);
    const { scenes = [], words = [], ids = {}, after = null, base = null, problem } = known ?? {};
    return [{ id, reason, createdAt, thread, maps, scenes, words, ids, after, base, problem }];
  });
  return all.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || (a.id < b.id ? -1 : 1));
}

/** The clip with some of its values as they would be. The live one stays as it is. */
export function clipWith(doc: Y.Doc, set: Set[], live: Clip): Clip {
  const copy = new Y.Doc();
  Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
  copy.transact(() => {
    for (const [name, key, text] of set) {
      const map = copy.getMap(name);
      if (text === null) map.delete(key);
      else map.set(key, name === 'files' ? new Y.Text(text) : text);
    }
  });
  const clip = read(copy, live);
  copy.destroy();
  return clip;
}

export const tracksOf = (clip: Clip, scene: string) =>
  timelineOf(clip, scene).tracks as Record<string, Track>;

/** The id that an element has in the clip as it is, by the one it has with a suggestion. */
export const oldId = (ids: Record<string, string> = {}, id: string) =>
  Object.keys(ids).find((old) => ids[old] === id) ?? id;

/** The elements of a scene whose timing is not the same in both, by their ids in `live`. */
export function retimed(
  live: Clip,
  after: Clip,
  scene: string,
  ids: Record<string, string> = {},
): string[] {
  const [was, now] = [tracksOf(live, scene), tracksOf(after, scene)];
  if (was === now) return [];
  const olds = Object.keys(now).map((id) => oldId(ids, id));
  return [...new Set([...Object.keys(was), ...olds])].filter(
    (id) => JSON.stringify(was[id]) !== JSON.stringify(now[ids[id] ?? id]),
  );
}

/** How often a second the two are compared. */
const LOOKS = 30;
/** What is fainter than this can pass for something that is not there. */
const FAINT = 0.3;

/** How much of something that comes or goes part by part is there. */
function built({ enter, exit }: Track, time: number): number {
  const come = (at: number, dur: number) => Math.min(1, Math.max(0, (time - at) / (dur || 1)));
  const [there, gone] = [enter, exit].map((m) =>
    m?.preset === 'build' ? come(m.at, m.dur) : null,
  );
  return (there ?? 1) * (1 - (gone ?? 0));
}

/** How unlike an element looks at a moment with two timings, from 0 for the same to about 1. */
function unlike(was: Track, now: Track, time: number, height: number, copy: number): number {
  const films = [was, now].map(({ film }) => pieceAt(film, time));
  const [a, b] = [was, now].map((track) => poseAt(track, time, height, ADDED, copy)) as [
    Posed,
    Posed,
  ];
  const seen = ({ hidden, opacity, draw, scaleX, scaleY }: Posed, track: Track) =>
    hidden ? 0 : opacity * draw * built(track, time) * Math.min(1, Math.abs(scaleX * scaleY));
  const [least, most] = [seen(a, was), seen(b, now)].sort((x, y) => x - y) as [number, number];
  const own = Object.keys({ ...was, ...now }).filter((name) => name.startsWith('--'));
  const value = (track: Track, name: string) => {
    const keys = track[name as `--${string}`];
    return keys?.length ? valueAt(keys, time) : undefined;
  };
  // Part by part looks unlike any other way to come, also when as much of it is there.
  const parts = [was, now].map((track) => built(track, time));
  const other =
    (parts[0] !== parts[1] && Math.min(...parts) > 0) ||
    a.fill !== b.fill ||
    a.stroke !== b.stroke ||
    films[0]?.piece.src !== films[1]?.piece.src ||
    Math.abs((films[0]?.time ?? 0) - (films[1]?.time ?? 0)) > 0.01 ||
    own.some((name) => value(was, name) !== value(now, name));
  const moved =
    (Math.hypot(a.x - b.x, a.y - b.y) / height) * 10 +
    Math.abs(a.scaleX - b.scaleX) +
    Math.abs(a.scaleY - b.scaleY) +
    Math.abs(a.rotate - b.rotate) / 90 +
    Math.abs(a.blur - b.blur) / 20 +
    (other ? 0.5 : 0);
  const score = most - least + most * Math.min(1, moved);
  // Something that was always there and now arrives or leaves would seem to be taken away: a moment on
  // its way says more.
  const fresh = !was.enter !== !now.enter || !was.exit !== !now.exit;
  return fresh && least < FAINT ? score / 2 : score;
}

/** How unlike the scene looks from where the camera is. */
function apart(was: Camera | undefined, now: Camera | undefined, time: number, size: Clip): number {
  const [a, b] = [viewAt(was, time, size), viewAt(now, time, size)];
  const far = (Math.hypot(a.x - b.x, a.y - b.y) / size.height) * 4;
  return Math.min(1, far + Math.abs(a.zoom - b.zoom) + Math.abs(a.rotate - b.rotate) / 90);
}

/** Where a change of timing begins to be seen, and the moment at which before and after are least alike. */
export function showsAt({ base: live, after, ids }: Suggestion, scene: string) {
  // What changes the picture is seen at any time. A name that something got for its timing is no change.
  const plain = (code = '') => code.replace(/\s*\bdata-dc-id="[^"]*"/g, '');
  if (!live || !after || plain(live.code[scene]) !== plain(after.code[scene])) return null;
  const [was, now] = [tracksOf(live, scene), tracksOf(after, scene)];
  const pairs = retimed(live, after, scene, ids[scene]).map((id): [Track, Track] => [
    was[id] ?? {},
    now[ids[scene]?.[id] ?? id] ?? {},
  ]);
  const seconds = Math.min(
    ...[live, after].map(({ scenes }) => scenes.find(({ id }) => id === scene)?.seconds ?? 0),
  );
  const cameras = [live, after].map((clip) => timelineOf(clip, scene).camera);
  const moved = JSON.stringify(cameras[0]) !== JSON.stringify(cameras[1]);
  const stagger = (track: Track) => !!(track.enter?.stagger || track.exit?.stagger);
  let [from, at, best] = [-1, 0, 0];
  for (let frame = 0; frame < seconds * LOOKS; frame++) {
    const time = frame / LOOKS;
    let score = moved ? apart(cameras[0], cameras[1], time, live) : 0;
    for (const [a, b] of pairs)
      for (const copy of stagger(a) || stagger(b) ? [0, 1, 2] : [0])
        score += unlike(a, b, time, live.height, copy);
    if (score > 0.001 && from < 0) from = time;
    // Of moments that are as good, the first.
    if (score > best + 0.001) [best, at] = [score, time];
  }
  return from < 0 ? null : { from, at };
}

const leaves = (track: Track | undefined) =>
  track?.exit ? track.exit.at + track.exit.dur : undefined;

const howOf = (preset: string) =>
  [PART_BY_PART, ...PRESETS].find(([value]) => value === preset)?.[1] ?? preset;

/** What the keyframes of these change, in words. */
const CHANGES = [
  ['moves differently', 'x', 'y'],
  ['changes size differently', 'scale', 'scaleX', 'scaleY'],
  ['turns differently', 'rotate'],
  ['fades differently', 'opacity'],
  ['is drawn differently', 'draw'],
  ['blurs differently', 'blur'],
  ['changes color differently', 'fill', 'stroke'],
  ['grows around another point', 'origin'],
  ['plays other parts of its video, or at another time or loudness', 'film'],
] as const;

/** What becomes of one element's timing. */
function timing(name: string, was: Track | undefined, now: Track | undefined): string {
  if (!now) return `${name} no longer moves`;
  if (!was) return `${name} now moves`;
  /** What it does, and how: `arrives`, `at 1 s instead of 2 s`. */
  const said: [verb: string, how: string][] = [];
  const say = (verb: string, before: number | undefined, after: number | undefined) => {
    if (before === after || after === undefined) return;
    const instead = before === undefined ? '' : ` instead of ${inSeconds(before)}`;
    said.push([verb, `at ${inSeconds(after)}${instead}`]);
  };
  say(now.enter ? 'arrives' : 'starts to move', starts(was), starts(now));
  say('is gone', leaves(was), leaves(now));
  for (const [way, verb, never] of [
    ['enter', 'arrives', 'no longer arrives'],
    ['exit', 'leaves', 'no longer leaves'],
  ] as const) {
    const [before, after] = [was[way], now[way]];
    if (before && !after) said.push([never, '']);
    if (!before || !after) continue;
    const [old, preset] = [before.preset ?? 'fade', after.preset ?? 'fade'];
    if (old !== preset) said.push([verb, `with “${howOf(preset)}” instead of “${howOf(old)}”`]);
    if (before.dur !== after.dur)
      said.push([verb, `in ${inSeconds(after.dur)} instead of ${inSeconds(before.dur)}`]);
  }
  const differs = (key: string) =>
    JSON.stringify(was[key as 'x']) !== JSON.stringify(now[key as 'x']);
  for (const [what, ...keys] of CHANGES) if (keys.some(differs)) said.push([what, '']);
  const own = Object.keys({ ...was, ...now }).filter((key) => key.startsWith('--'));
  if (own.some(differs)) said.push(['counts, or points something out, differently', '']);
  // A verb is said once for all that is new about it.
  const parts = said.map(([verb, how], i) =>
    said[i - 1]?.[0] === verb ? how : `${verb} ${how}`.trim(),
  );
  const last = parts.pop();
  if (last === undefined) return `${name} moves with another pace`;
  return `${name} ${parts.length ? `${parts.join(', ')} and ${last}` : last}`;
}

/** The words around those that are different, as many as say where they are. */
const AROUND = 6;

/** What is different between two texts, with a few of the words that they share before and after it. */
export function difference(from: string, to: string) {
  const [was, now] = [from, to].map((text) => text.split(/(?<=\s)/)) as [string[], string[]];
  const most = Math.min(was.length, now.length);
  let start = 0;
  while (start < most && was[start]!.trim() === now[start]!.trim()) start++;
  let end = 0;
  while (end < most - start && was.at(-1 - end)!.trim() === now.at(-1 - end)!.trim()) end++;
  const between = (words: string[]) =>
    words
      .slice(start, words.length - end)
      .join('')
      .trim();
  const [before, after] = [now.slice(0, start), now.slice(now.length - end)];
  return {
    before: `${start > AROUND ? '… ' : ''}${before.slice(-AROUND).join('').trim()}`,
    gone: between(was),
    come: between(now),
    after: `${after.slice(0, AROUND).join('').trim()}${end > AROUND ? ' …' : ''}`,
  };
}

/** How many other cells of a file are told. */
const CELLS = 8;

/** What is in the cells of a file that a suggestion changes, each by its row and its column. */
export function recounted(from: string, to: string): Written[] {
  const [was, now] = [cellsOf(from), cellsOf(to)];
  const names = (rows: string[][]) => rows.map((row) => row[0] ?? '');
  const alone = (all: string[]) => new Set(all).size === all.length;
  // Rows go by their names, unless two have the same one.
  const named = alone(names(was)) && alone(names(now));
  // The names of the columns are no row of their own.
  const old = (row: string[], n: number) =>
    named && n ? was.slice(1).find((r) => r[0] === row[0]) : was[n];
  const [had, head] = [was[0] ?? [], now[0] ?? []];
  const kept = alone(had) && alone(head) && head.some((name) => had.includes(name));
  /** Where a column was. One that has another name now, and is where it was, is the same one. */
  const cameFrom = (column: number) => {
    const at = kept ? had.indexOf(head[column] ?? '') : column;
    if (at >= 0) return at;
    return head.length === had.length && !head.includes(had[column] ?? '') ? column : -1;
  };
  const lost = had
    .map((_, n) => n)
    .filter((n) => !head.some((_, column) => cameFrom(column) === n));
  const cells = now.flatMap((row, n) => {
    const before = old(row, n);
    const name = row[0] || `Row ${n}`;
    if (!before) return [{ place: `New row, ${name}`, from: '', to: row.slice(1).join(', ') }];
    return row.map((to, column) => ({
      place: n ? `${name}, ${head[column] || `column ${column + 1}`}` : `Column ${column + 1}`,
      from: before[cameFrom(column)] ?? '',
      to,
    }));
  });
  const gone = was.filter((row, n) =>
    named && n ? !now.slice(1).some((other) => other[0] === row[0]) : n >= now.length,
  );
  const all = [
    ...cells,
    ...lost.map((n) => ({ place: 'Column taken out', from: had[n] ?? '', to: '' })),
    ...gone.map(([name = '', ...row]) => ({
      place: `Row taken out, ${name}`,
      from: row.join(', '),
      to: '',
    })),
  ].filter((cell) => cell.from !== cell.to);
  // The same rows can come one after the other in another way.
  if (!all.length) {
    const rows = (all: string[][]) => names(all.slice(1)).join(', ');
    return [
      { place: 'Rows in order', from: rows(was), to: rows(now) },
      { place: 'Columns in order', from: had.join(', '), to: head.join(', ') },
    ].filter((order) => order.from !== order.to);
  }
  const more = all.length - CELLS;
  return more > 1
    ? [...all.slice(0, CELLS), { place: `And ${more} more in this chart`, from: '', to: '' }]
    : all;
}

/** Text that a suggestion has in place of another, and where. */
export interface Written {
  place: string;
  from: string;
  to: string;
  /** The scene that it is of, and the view that has it. */
  scene?: string;
  view?: 'storyboard' | 'script';
}

/** The files of rows that are not the same with a suggestion. */
export const rowsOf = ({ after, base }: Pick<Suggestion, 'after' | 'base'>) =>
  after && base
    ? [...new Set([...Object.keys(base.rows), ...Object.keys(after.rows)])].filter(
        (path) => base.rows[path] !== after.rows[path],
      )
    : [];

/** Longer words than this can be cut on the frame. */
const LONG = 60;

/** Whether it can be too much to be read as a whole on the frame. */
export const isLong = ({ from, to }: Reworded) =>
  [from, to].some((text) => text.length > LONG || text.includes('\n'));

/** The captions of a scene in one language, as they are read. */
const captionsOf = (clip: Clip, language: string, scene: string) =>
  cuesOf(clip.captions[language] ?? [], scene)
    .map((cue) => cue.text)
    .join(' ');
const languagesOf = (...clips: Clip[]) =>
  new Set(clips.flatMap((clip) => Object.keys(clip.captions)));

/**
 * What a suggestion writes that no frame shows, or not all of it: in the storyboard, in the script, in
 * captions, in the numbers of a chart, and long words on a scene.
 */
export function rewritten({
  after,
  base,
  words = [],
}: Pick<Suggestion, 'after' | 'base'> & Partial<Pick<Suggestion, 'words'>>): Written[] {
  if (!after || !base) return [];
  const claim: Written = {
    place: 'What the clip says',
    from: base.claim,
    to: after.claim,
    view: 'storyboard',
  };
  const texts = words.filter(isLong).map(({ scene, from, to }): Written => {
    const name = after.scenes.find((s) => s.id === scene)?.name ?? 'the scene';
    return { place: `Words on ${name}`, from, to };
  });
  const numbers = rowsOf({ after, base }).flatMap((path) =>
    recounted(base.rows[path] ?? '', after.rows[path] ?? ''),
  );
  const cards = after.scenes.flatMap(({ id, name, words, picture }): Partial<Written>[] => {
    const was = base.scenes.find((s) => s.id === id);
    const said = (clip: Clip) => clip.narration[id] ?? '';
    // A new scene shows as a whole.
    if (!was) return [];
    return [
      ...[
        { place: `Card of ${name}`, from: was.words, to: words },
        { place: `Plan for the picture of ${name}`, from: was.picture, to: picture },
      ].map((one) => ({ ...one, scene: id, view: 'storyboard' as const })),
      ...[
        { place: `Script of ${name}`, from: said(base), to: said(after) },
        ...[...languagesOf(base, after)].map((language) => ({
          place: `Captions of ${name}, ${languageName(language)}`,
          from: captionsOf(base, language, id),
          to: captionsOf(after, language, id),
        })),
      ].map((one) => ({ ...one, scene: id, view: 'script' as const })),
    ];
  });
  return [
    ...texts,
    ...[claim, ...cards].flatMap(({ place = '', from = '', to = '', ...rest }) =>
      from === to ? [] : [{ place, from, to, ...rest }],
    ),
    ...numbers,
  ];
}

/** What a suggestion does besides changing words, a line for each thing. */
export function saysOf(
  { after, base, words, maps, ids }: Suggestion,
  nameOf: (scene: string, element: string) => string,
  /** Also that there are other words in the script or on a card. `rewritten` has the words themselves. */
  written = true,
  /** Also what moves otherwise or is drawn otherwise, which the picture shows. */
  drawn = true,
): string[] {
  if (!after || !base) return [];
  const live = base;
  const lines: string[] = [];
  const before = new Map(live.scenes.map((s) => [s.id, s]));
  for (const { id, name } of live.scenes)
    if (!after.scenes.some((s) => s.id === id)) lines.push(`The scene “${name}” is taken out`);
  for (const scene of after.scenes) {
    const was = before.get(scene.id);
    if (!was) {
      lines.push(`New scene, ${scene.name}, ${inSeconds(scene.seconds)}`);
      continue;
    }
    if (was.name !== scene.name) lines.push(`${was.name} is called ${scene.name}`);
    if (was.seconds !== scene.seconds)
      lines.push(
        `${scene.name} lasts ${inSeconds(scene.seconds)} instead of ${inSeconds(was.seconds)}`,
      );
    const [began, begins] = [beginsOf(was), beginsOf(scene)];
    if (JSON.stringify(began) !== JSON.stringify(begins)) {
      const how = HOWS.find(([id]) => id === begins?.with)?.[1] ?? CUT;
      const long = begins ? `, ${inSeconds(begins.seconds)}` : '';
      lines.push(`${scene.name} begins with another transition: ${how}${long}`);
    }
    if (!was.hidden !== !scene.hidden)
      lines.push(`${scene.name} is ${scene.hidden ? 'left out of' : 'put back in'} the clip`);
    if (written && was.words !== scene.words)
      lines.push(`${scene.name} has other words on its card`);
    if (written && (live.narration[scene.id] ?? '') !== (after.narration[scene.id] ?? ''))
      lines.push(`The script of ${scene.name} is different`);
    for (const language of languagesOf(live, after)) {
      const of = (clip: Clip) =>
        JSON.stringify((clip.captions[language] ?? []).filter((cue) => cue.scene === scene.id));
      if (of(live) === of(after)) continue;
      const [had, has] = [live, after].map((clip) => captionsOf(clip, language, scene.id));
      if (had === has)
        lines.push(`The captions of ${scene.name}, ${languageName(language)}, have other times`);
      else if (written) lines.push(`${scene.name} has other captions in ${languageName(language)}`);
    }
    if (written && was.picture !== scene.picture)
      lines.push(`${scene.name} has another plan for its picture`);
    if (!drawn) continue;
    if (live.code[scene.id] !== after.code[scene.id] && !words.some((w) => w.scene === scene.id))
      lines.push(
        redrawn(scene.name, live.code[scene.id] ?? '', after.code[scene.id] ?? '', (id) =>
          nameOf(scene.id, id),
        ),
      );
    const [now, then] = [tracksOf(after, scene.id), tracksOf(live, scene.id)];
    for (const id of retimed(live, after, scene.id, ids[scene.id]))
      lines.push(timing(nameOf(scene.id, id), then[id], now[ids[scene.id]?.[id] ?? id]));
  }
  const kept = (clip: Clip, other: Clip) =>
    clip.scenes.map((s) => s.id).filter((id) => other.scenes.some((s) => s.id === id));
  if (kept(live, after).join() !== kept(after, live).join())
    lines.push(`The scenes play in another order: ${after.scenes.map((s) => s.name).join(', ')}`);
  for (const path of new Set([...Object.keys(live.parts), ...Object.keys(after.parts)])) {
    const [had, has] = [live.parts[path], after.parts[path]];
    if (had === has) continue;
    const name = path.slice('parts/'.length, -'.tsx'.length);
    const what = had === undefined ? 'is new' : has === undefined ? 'is gone' : 'looks different';
    lines.push(`The drawing “${name}”, which scenes share, ${what}`);
  }
  if (live.title !== after.title) lines.push(`The clip is called ${after.title}`);
  if (written && live.claim !== after.claim) lines.push(`The clip says: ${after.claim}`);
  if (live.width !== after.width || live.height !== after.height)
    lines.push(`The frame is ${after.width} by ${after.height}`);
  if (live.kit !== after.kit) lines.push(`The clip has the look of ${after.kit}`);
  if (live.theme !== after.theme) lines.push(`The clip is ${after.theme} instead of ${live.theme}`);
  if (JSON.stringify(live.colors) !== JSON.stringify(after.colors))
    lines.push(
      Object.keys(after.colors).length
        ? 'The clip has other colors of its own'
        : 'The clip has no colors of its own any more',
    );
  if (maps.includes('audio')) lines.push(...sounding(live, after));
  if (written && rowsOf({ after, base }).length) lines.push('A chart has other numbers');
  if (
    drawn &&
    !lines.length &&
    !words.length &&
    (written || !rewritten({ after, base, words }).length)
  )
    lines.push('A small change that has no picture here');
  return lines;
}

/** What becomes of the music, the effects and the voice. */
function sounding(was: Clip, now: Clip): string[] {
  const of = (clip: Clip, id: string) => clip.audio.find((cue) => cue.id === id);
  const lines = [
    ...now.audio
      .filter(({ id }) => !of(was, id))
      .map((cue) => `New in the sound: ${soundName(cue, now)}`),
    ...was.audio
      .filter(({ id }) => !of(now, id))
      .map((cue) => `Taken out of the sound: ${soundName(cue, was)}`),
    ...now.audio
      .filter((cue) => {
        const old = of(was, cue.id);
        return old && JSON.stringify(old) !== JSON.stringify(cue);
      })
      .map((cue) => `${soundName(cue, now)} sounds different`),
  ];
  return lines.length ? lines : ['The sound is different'];
}

/** The first scene that a suggestion takes out, which nothing on the frame shows any more. */
export const takenOut = ({ after, base }: Pick<Suggestion, 'after' | 'base'>) =>
  after && base?.scenes.find(({ id }) => !after.scenes.some((s) => s.id === id));

/** What of a scene's drawing is another, by the elements that have a name in its code. */
export function redrawn(
  scene: string,
  was: string,
  now: string,
  nameOf: (id: string) => string,
): string {
  const parts = (code: string) => {
    const [, ...all] = code.split(/data-dc-id=["']/);
    return new Map(
      all.map((part) => {
        const end = part.search(/["']/);
        // The tag that the next one begins with is not of this one.
        const own = part.slice(end + 1).replace(/<[\w.]+[^<>]*$/, '');
        return [part.slice(0, end), own.replace(/\s+/g, ' ').trim()];
      }),
    );
  };
  const [before, after] = [parts(was), parts(now)];
  const names = (ids: string[]) => {
    const said = ids.slice(0, 3).map(nameOf).join(', ');
    return ids.length > 3 ? `${said} and ${ids.length - 3} more` : said;
  };
  const made = [...after.keys()].filter((id) => !before.has(id));
  const gone = [...before.keys()].filter((id) => !after.has(id));
  const other = [...after].filter(([id, part]) => before.has(id) && before.get(id) !== part);
  const lines = [
    ...(made.length ? [`new: ${names(made)}`] : []),
    ...(gone.length ? [`gone: ${names(gone)}`] : []),
    ...(other.length ? [`changed: ${names(other.map(([id]) => id))}`] : []),
  ];
  return lines.length ? `${scene}, ${lines.join('; ')}` : `${scene} is drawn in another way`;
}
