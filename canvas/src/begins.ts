// How a scene takes over from the one before it, which stands still at its last frame meanwhile. The engine
// draws the same into a video (`crates/motion-canvas/src/begins.rs`).

export type How = 'fade' | 'slide' | 'wipe' | 'circle';
export interface Begins {
  with: How;
  /** How long it takes, from the start of the scene. */
  seconds: number;
  /** Where a circle opens, in the pixels of the clip. Its middle when missing. */
  x?: number;
  y?: number;
}
/** How far a scene is with taking over. */
export interface Taking {
  how: How;
  part: number;
  /** Where a circle opens and how far it goes, as CSS has them. */
  circle?: { x: number; y: number; reach: number };
}

export const HOWS: [How, string][] = [
  ['fade', 'Crossfade'],
  ['slide', 'Slide in'],
  ['wipe', 'Wipe'],
  ['circle', 'Circle'],
];
export const CUT = 'Cut';

/** What a scene says, or null for a cut and for what this version does not know. */
export function beginsOf(scene: { begins?: unknown }): Begins | null {
  const own = scene.begins as Partial<Begins> | null | undefined;
  if (!own || !HOWS.some(([how]) => how === own.with)) return null;
  const { seconds, x, y } = own;
  if (typeof seconds !== 'number' || !(seconds > 0)) return null;
  const place = { ...(typeof x === 'number' && { x }), ...(typeof y === 'number' && { y }) };
  return { with: own.with!, seconds: Math.min(3, seconds), ...place };
}

/** How far it has come at a time of the scene, from 0 to 1. */
export function partAt({ seconds }: Begins, length: number, time: number): number {
  const far = Math.min(1, Math.max(0, time / Math.min(seconds, length)));
  return far * far * (3 - 2 * far);
}

/** What shows of it there, in a clip of this size. */
export function takingOf(
  begins: Begins,
  part: number,
  { width, height }: { width: number; height: number },
): Taking {
  if (begins.with !== 'circle') return { how: begins.with, part };
  const within = (at: number | undefined, side: number) =>
    Math.min(side, Math.max(0, at ?? side / 2));
  const [x, y] = [within(begins.x, width), within(begins.y, height)];
  const far = Math.hypot(Math.max(x, width - x), Math.max(y, height - y));
  // CSS takes the percentage of a radius from the diagonal, by the square root of two.
  const whole = Math.hypot(width, height) / Math.SQRT2;
  const circle = { x: (x / width) * 100, y: (y / height) * 100, reach: (far / whole) * 100 };
  return { how: 'circle', part, circle };
}

type Styled = Pick<HTMLElement, 'style'>;

/** Show one scene over the other, `part` of the way. */
export function takeOver(
  { how, part, circle }: Taking,
  now: Styled,
  before: Styled,
  paper: string,
) {
  stand(now);
  stand(before);
  now.style.background = before.style.background = paper;
  before.style.zIndex = '-1';
  if (how === 'fade') now.style.opacity = String(part);
  else if (how === 'wipe') now.style.clipPath = `inset(0 ${(1 - part) * 100}% 0 0)`;
  else if (how === 'circle')
    now.style.clipPath = `circle(${part * (circle?.reach ?? 100)}% at ${circle?.x ?? 50}% ${circle?.y ?? 50}%)`;
  else {
    now.style.transform = `translateX(${(1 - part) * 100}%)`;
    before.style.transform = `translateX(${-part * 100}%)`;
  }
}
/** A scene by itself again. */
export function stand({ style }: Styled) {
  style.background = style.zIndex = style.opacity = style.clipPath = style.transform = '';
}
