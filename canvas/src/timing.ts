// When things are: the scenes along the clip, and the moves along a scene. The engine works frames out
// in the same way (`crates/clip-model/src/timing.rs`).
import { valueAt, type Key, type Move, type Track } from '@canvas/design/motion';
import { keysOf, properties, type Scene } from './clip';
import { lengthOfPiece, piecesOf } from './films';
import { ms } from './json';

/** Charts and diagrams come part by part and do that themselves. `added` in `timeline.rs` is the same. */
export const ADDED = { presets: { build: { enter: {}, exit: {} } } };

const millis = (seconds: number) => Math.round(seconds * 1000);

export interface Span {
  scene: Scene;
  /** Seconds from the start of the clip. */
  start: number;
  end: number;
}

/** Where each scene that plays is. A hidden one takes no time. */
export function spans(scenes: Scene[]): Span[] {
  let at = 0;
  return scenes
    .filter((scene) => !scene.hidden)
    .map((scene) => {
      const start = at / 1000;
      at += millis(scene.seconds);
      return { scene, start, end: at / 1000 };
    });
}

export const lengthOf = (scenes: Scene[]) => spans(scenes).at(-1)?.end ?? 0;

/** The scene that plays at a time. At the very end, the last one. */
export function spanAt(all: Span[], time: number): Span | undefined {
  return all.find((span) => time < span.end - 0.0005) ?? all.at(-1);
}

/** The time of the frame nearest to `time`. */
export const onFrame = (time: number, fps: number) => ms(Math.round(time * fps) / fps);

/** "0:04.2", or "1:02:03.4" for the very long. */
export function clock(seconds: number, digits = 1): string {
  const unit = 10 ** digits;
  const all = Math.floor(Math.max(0, seconds) * unit + 0.001) / unit;
  const minutes = Math.floor(all / 60);
  const rest = (all - minutes * 60).toFixed(digits).padStart(digits ? digits + 3 : 2, '0');
  return minutes < 60
    ? `${minutes}:${rest}`
    : `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}:${rest}`;
}

/** "4 s", "2.5 s", and "5:00" from a minute on. */
export const inSeconds = (seconds: number) => {
  const short = Math.round(seconds * 100) / 100;
  return short < 60 ? `${short} s` : clock(short, Number.isInteger(short) ? 0 : 1);
};

/** A stretch of time, to a tenth of a second. */
export const stretchInSeconds = ([from, to]: readonly [number, number]) =>
  [...new Set([from, to].map((at) => `${Math.round(at * 10) / 10}\u00a0s`))].join(' to ');

const isMove = (value: unknown): value is Move => typeof value === 'object' && value !== null;

/** From when to when an element is on the frame. */
export function presence(track: Track | undefined, length: number) {
  const enter = isMove(track?.enter) ? track.enter : undefined;
  const exit = isMove(track?.exit) ? track.exit : undefined;
  return {
    from: Math.max(0, enter?.at ?? 0),
    to: Math.min(length, exit ? exit.at + exit.dur : length),
    enter,
    exit,
  };
}

/** From when to when something of a track moves, or nothing when nothing does. */
export function moving(track: Track | undefined): [number, number] | null {
  const times: number[] = [];
  for (const move of [track?.enter, track?.exit])
    if (isMove(move)) times.push(move.at, move.at + move.dur);
  for (const name of properties(track)) for (const [at] of keysOf(track, name)) times.push(at);
  return times.length ? [Math.min(...times), Math.max(...times)] : null;
}

/**
 * When everything of a scene has arrived and nothing has left, as well as can be: the moment that shows
 * it best. The pictures of the scenes are of the same one (`landed` in `film.rs`).
 */
export function landed(tracks: Record<string, Track>, length: number): number {
  const all = Object.values(tracks);
  if (!all.length) return length / 2;
  let [last, room, leaves] = [0, 0, length];
  for (const track of all) {
    // How many copies there are is in the code, so this leaves room for a long row of them.
    const { enter, exit } = track;
    if (isMove(enter)) {
      last = Math.max(last, enter.at + enter.dur);
      room = Math.max(room, enter.at + enter.dur + (enter.stagger ?? 0) * 20);
    }
    // A video shows most a moment after it has begun.
    const [film] = piecesOf(track);
    if (film) last = Math.max(last, film.at + Math.min(1, lengthOfPiece(film) / 2));
    if (isMove(exit)) leaves = Math.min(leaves, exit.at);
    for (const name of properties(track))
      last = Math.max(last, keysOf(track, name).at(-1)?.[0] ?? 0);
  }
  // That room does not go on to the end of the scene.
  return Math.max(0, Math.min(Math.max(last, Math.min(room, length * 0.8)) + 0.1, leaves, length));
}

/** Everything of a track later by `by` seconds, or as much of that as the scene has room for. */
export function shifted(track: Track, by: number, length: number): Track {
  const range = moving(track);
  if (!range) return track;
  const room = Math.max(0, length - range[1]);
  const d = ms(Math.min(Math.max(by, -range[0]), room));
  const out: Record<string, unknown> = { ...track };
  for (const name of ['enter', 'exit'] as const) {
    const move = track[name];
    if (isMove(move)) out[name] = { ...move, at: ms(move.at + d) };
  }
  for (const name of properties(track))
    out[name] = keysOf(track, name).map(([at, ...rest]) => [ms(at + d), ...rest] as Key);
  return out as Track;
}

/** Several tracks later by `by` seconds, which stay as they are among themselves. */
export function shiftedAll(
  ids: string[],
  track: (id: string) => Track | undefined,
  by: number,
  length: number,
): Record<string, Track> {
  const ranges = ids.flatMap((id) => moving(track(id)) ?? []);
  if (!ranges.length) return {};
  const room = Math.max(0, length - Math.max(...ranges));
  const d = Math.min(Math.max(by, -Math.min(...ranges)), room);
  return Object.fromEntries(ids.map((id) => [id, shifted(track(id) ?? {}, d, Infinity)]));
}

/** The time nearest to `time` of those within `reach`, or `time`. */
export function snap(time: number, to: Iterable<number>, reach: number): [number, boolean] {
  let best: number | null = null;
  for (const at of to)
    if (
      Math.abs(at - time) <= reach &&
      (best === null || Math.abs(at - time) < Math.abs(best - time))
    )
      best = at;
  return best === null ? [time, false] : [best, true];
}

type Shift = { x: number; y: number };
const AXES = ['x', 'y'] as const;
const plain = (track: Track | undefined, axis: 'x' | 'y') => keysOf(track, axis) as Key<number>[];

/** When something is at each point of the way that its track gives it, or nothing when it stays in place. */
export function pointsOf(track: Track | undefined): number[] {
  const all = AXES.map((axis) => plain(track, axis));
  // One that is only somewhere else all the time has a single keyframe at the start.
  const moves = all.some(
    (keys) => keys.length > 1 || (keys.length === 1 && !(keys[0]![0] === 0 && keys[0]![1])),
  );
  if (!moves) return [];
  return [...new Set(all.flat().map(([at]) => at))].sort((a, b) => a - b);
}

/** How far from its place something is at a time. */
export const awayAt = (track: Track | undefined, time: number): Shift => {
  const [x, y] = AXES.map((axis) => {
    const keys = plain(track, axis);
    return keys.length ? valueAt(keys, time) : 0;
  });
  return { x: x!, y: y! };
};

/** The track with which something is `by` further at a time, and at its other points where it was. */
export function movedAt(track: Track, time: number, by: Shift): Track {
  const points = pointsOf(track);
  const near = (at: number) => Math.abs(at - time) < 0.0005;
  const now = awayAt(track, time);
  const out: Record<string, unknown> = { ...track };
  for (const axis of AXES) {
    const had = plain(track, axis);
    if (!had.length && !by[axis]) continue;
    const keys = had.length
      ? had
      : points.filter((at) => !near(at)).map((at): Key<number> => [at, 0]);
    const here = keys.find(([at]) => near(at));
    const value = Math.round((now[axis] + by[axis]) * 100) / 100;
    const key: Key<number> = !here
      ? [time, value]
      : here[2]
        ? [here[0], value, here[2]]
        : [here[0], value];
    out[axis] = [...keys.filter((one) => one !== here), key].sort((a, b) => a[0] - b[0]);
  }
  return out as Track;
}
