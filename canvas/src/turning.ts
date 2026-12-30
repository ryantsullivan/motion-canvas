// Things that stand at an angle: how far they are turned on the frame, and what a turn does to a point.
import type { Key, Track } from '@canvas/design/motion';
import type { Rect } from './placing';
import type { Drawn } from './protocol';

interface Point {
  x: number;
  y: number;
}

/** A point once it is turned around the corner that everything counts from. */
export function swing({ x, y }: Point, degrees: number): Point {
  const [cos, sin] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
  return { x: cos * x - sin * y, y: sin * x + cos * y };
}

/** A box that can stand at an angle on the frame. */
export interface Tilted {
  /** Its middle. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** In degrees, as the clock goes. */
  angle: number;
}

/** How something stands on the frame. Null when it is mirrored or leans over, or does not show. */
export function standing(drawn: Pick<Drawn, 'stands'> | undefined): Tilted | null {
  const [a, b, c, d] = drawn?.stands ?? [];
  if (!a || !b || !c || !d) return null;
  let [along, down] = [
    { x: b[0] - a[0], y: b[1] - a[1] },
    { x: d[0] - a[0], y: d[1] - a[1] },
  ];
  const [width, height] = [Math.hypot(along.x, along.y), Math.hypot(down.x, down.y)];
  if (!width && !height) return null;
  // A line has one side only, which says how it stands.
  if (!width) along = { x: down.y, y: -down.x };
  if (!height) down = { x: -along.y, y: along.x };
  const angle = (Math.atan2(along.y, along.x) * 180) / Math.PI;
  // Mirrored, or with sides that are not square to each other.
  const lean =
    (along.x * down.x + along.y * down.y) /
    (Math.hypot(along.x, along.y) * Math.hypot(down.x, down.y));
  if (Math.abs(lean) > 0.01 || along.x * down.y - along.y * down.x < 0) return null;
  return { x: (a[0] + c[0]) / 2, y: (a[1] + c[1]) / 2, width, height, angle };
}

/** The same when that is not straight, and null when it is. */
export function tilted(drawn: Pick<Drawn, 'stands'> | undefined): Tilted | null {
  const stands = standing(drawn);
  return stands && Math.abs(stands.angle) >= 0.05 ? stands : null;
}

/**
 * The point of the frame that something turns around, wherever its timeline has it: the `origin` of its pose
 * says which one of its box that is. Null where a turn is not the one that a person sees, as in what is mirrored or squeezed.
 */
export function turnsAround(
  drawn: Pick<Drawn, 'stands' | 'box' | 'turns'>,
  {
    origin: [across, low],
    scaleX = 1,
    scaleY = 1,
  }: { origin: readonly [number, number]; scaleX?: number; scaleY?: number },
): Point | null {
  const { box, turns, stands } = drawn;
  const it = standing(drawn);
  if (!it || !stands || !turns || !box) return null;
  // The timeline stretches it inside of its turn, so that is no matter.
  const [wide, high] = [it.width / box.width / scaleX, it.height / box.height / scaleY];
  if (box.width && box.height && Math.abs(wide - high) > 0.01 * wide) return null;
  const right = box.width && (turns.x + across * turns.width - box.x) / box.width;
  const down = box.height && (turns.y + low * turns.height - box.y) / box.height;
  const [[x, y], along, , below] = stands;
  return {
    x: x + right * (along[0] - x) + down * (below[0] - x),
    y: y + right * (along[1] - y) + down * (below[1] - y),
  };
}

/** What a track has all the time, or `rest` when it changes. */
const constant = (keys: readonly Key<number>[] | undefined, rest: number) =>
  keys?.length && keys.every((key) => key[1] === keys[0]![1]) ? keys[0]![1] : rest;

/**
 * What keeps something where it is when its box goes from one to another, as the letters of a text do. It
 * turns around a point of its box, and with that one everything in it would move.
 */
export function steady(track: Track | undefined, origin: readonly number[], from: Rect, to: Rect) {
  const middle = ({ x, y, width, height }: Rect) => ({
    x: x + origin[0]! * width,
    y: y + origin[1]! * height,
  });
  const [was, now] = [middle(from), middle(to)];
  const by = { x: now.x - was.x, y: now.y - was.y };
  const size = constant(track?.scale, 1);
  const turned = swing(
    { x: size * constant(track?.scaleX, 1) * by.x, y: size * constant(track?.scaleY, 1) * by.y },
    constant(track?.rotate, 0),
  );
  return { x: turned.x - by.x, y: turned.y - by.y };
}

/** A number of degrees as a person would write it: from -179 to 180, and to a hundredth. */
export const plainTurn = (degrees: number): number => {
  const once = ((degrees % 360) + 360) % 360;
  return Math.round((once > 180 ? once - 360 : once) * 100) / 100;
};
