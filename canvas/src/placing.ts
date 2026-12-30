// Where things are on the frame, and what to write in a scene's code to have them somewhere else or in
// another size. The code keeps its own form: numbers that are written stay numbers, and what a drag
// cannot say in numbers gets a `transform`.
import type { Track } from './clip';
import type { Box, Drawn } from './protocol';
import { standing, swing } from './turning';
import { numberOf, plain } from './numbers';
import type { Edit, Element } from './studio';

export { numberOf };

export interface Point {
  x: number;
  y: number;
}
export interface Rect extends Point {
  width: number;
  height: number;
}

/** Where a drag has taken an element: `scale` first, then the move, both as the element around it counts. */
export interface Carry {
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
}

/** What to write for a move: into the code, or into the track when code works out where it is. */
export type Moved = { edits: Edit[] } | { track: Point };

/** The components that have a place and a size of their own, with the ones they have when it is not said. */
const AREAS: Record<string, Rect> = {
  Film: { x: 0, y: 0, width: 0, height: 0 },
  Diagram: { x: 160, y: 160, width: 1600, height: 760 },
  ...Object.fromEntries(
    ['BarChart', 'Waterfall', 'Donut', 'AreaChart', 'LineChart', 'DataTable'].map((name) => [
      name,
      { x: 160, y: 320, width: 1600, height: 640 },
    ]),
  ),
  ValueStrip: { x: 160, y: 410, width: 1600, height: 260 },
};
/** Where and how large a number that counts is when its code does not say. */
const COUNT = { x: 960, y: 600, size: 240 };
/** The charts, whose letters have a size too. */
const LETTERED: Record<string, { size: number }> = Object.fromEntries(
  Object.keys(AREAS).flatMap((name) =>
    name === 'Film' || name === 'Diagram' ? [] : [[name, { size: 36 }]],
  ),
);
const CORNERED = ['rect', 'image', 'foreignObject', 'svg', 'use'];

/** To the whole pixel, or finer inside something that is drawn in another scale. */
const rounded = (n: number, fine: boolean) =>
  (fine ? Math.round(n * 100) / 100 : Math.round(n)) + 0;
const isFine = ({ around: [a, b, c, d] }: Drawn) => a !== 1 || b !== 0 || c !== 0 || d !== 1;

/** A way on the frame as the element around it counts. */
export function inside({ around: [a, b, c, d] }: Pick<Drawn, 'around'>, { x, y }: Point): Point {
  const area = a * d - b * c;
  if (!area) return { x: 0, y: 0 };
  return { x: (d * x - c * y) / area, y: (a * y - b * x) / area };
}

const NUMBER = '[-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[-+]?\\d+)?';
const FRONT = new RegExp(
  `^\\s*(?:translate\\(\\s*(${NUMBER})(?:[\\s,]+(${NUMBER}))?\\s*\\))?\\s*(?:scale\\(\\s*(${NUMBER})(?:[\\s,]+(${NUMBER}))?\\s*\\))?\\s*`,
);

interface Placed extends Carry {
  /** What comes after it, such as a turn. */
  rest: string;
}

/** The move and the size at the front of a `transform`. Undefined when code works it out. */
export function placedBy(element: Element): Placed | undefined {
  const own = element.props.transform ? plain(element, 'transform') : '';
  if (typeof own !== 'string') return undefined;
  const found = FRONT.exec(own)!;
  const [x, y, scaleX, scaleY] = found.slice(1).map((n) => (n === undefined ? n : Number(n)));
  return {
    x: x ?? 0,
    y: y ?? 0,
    scaleX: scaleX ?? 1,
    scaleY: scaleY ?? scaleX ?? 1,
    rest: own.slice(found[0].length).trim(),
  };
}

function written({ x, y, scaleX, scaleY, rest }: Placed, fine: boolean): string | null {
  const [left, top] = [rounded(x, fine), rounded(y, fine)];
  const [across, down] = [scaleX, scaleY].map((n) => Math.round(n * 1000) / 1000);
  const parts = [
    left || top ? `translate(${left} ${top})` : '',
    across !== 1 || down !== 1 ? `scale(${across === down ? across : `${across} ${down}`})` : '',
    rest,
  ];
  return parts.filter(Boolean).join(' ') || null;
}

const isComponent = ({ name }: Element) => /^[A-Z]|\./.test(name);

/** The props that say where an element is, across and down. */
function places(element: Element, all: Element[]): [string[], string[]] | null {
  const { name } = element;
  // Something else of its own place goes with it only when all of it moves as one.
  if (element.props.transform) return null;
  if (name === 'text') {
    const parts = all.filter((e) => e.parent === element.id);
    const loose = element.lines && !element.level;
    return loose || parts.some((e) => e.props.x || e.props.y) ? null : [['x'], ['y']];
  }
  if (CORNERED.includes(name) || name in AREAS || name === 'CountUp') return [['x'], ['y']];
  if (isComponent(element) && element.props.x && element.props.y) return [['x'], ['y']];
  if (name === 'circle' || name === 'ellipse') return [['cx'], ['cy']];
  if (name === 'line')
    return [
      ['x1', 'x2'],
      ['y1', 'y2'],
    ];
  return null;
}

/** The further lines of a text go with it. */
const linesAt = ({ lines = [] }: Element, x: number | undefined): Edit[] =>
  x === undefined ? [] : lines.flatMap((id) => set(id, { x }));
const set = (id: string, values: Record<string, unknown>): Edit[] =>
  Object.entries(values).map(([name, value]) => ({ op: 'setProp', id, name, value }));

/** What puts the lines of a text at `x`. */
export const placeOf = (element: Element, x: number): Edit[] =>
  numberOf(element, 'x') === x ? [] : [...set(element.id, { x }), ...linesAt(element, x)];

/** What puts a text lower, and its lines with it. */
export const lowerBy = (element: Element, by: number): Edit[] =>
  Math.round(by) ? set(element.id, { y: (numberOf(element, 'y') ?? 0) + Math.round(by) }) : [];

/** What moves an element by `by`, in the pixels of the frame. */
export function moveBy(element: Element, all: Element[], drawn: Drawn, by: Point): Moved {
  const way = inside(drawn, by);
  const fine = isFine(drawn);
  // Plain HTML has no place that a number says.
  return (
    (drawn.box && shiftBy(element, all, way, fine)) || {
      track: { x: rounded(way.x, fine), y: rounded(way.y, fine) },
    }
  );
}

/** What moves an element by `way`, as the element around it counts, or null when its code cannot say so. */
export function shiftBy(
  element: Element,
  all: Element[],
  way: Point,
  fine: boolean,
): { edits: Edit[] } | null {
  const names = places(element, all);
  if (names) {
    const area = element.name === 'CountUp' ? COUNT : AREAS[element.name];
    const values: Record<string, number> = {};
    for (const [axis, some] of [
      ['x', names[0]],
      ['y', names[1]],
    ] as const)
      for (const name of some) {
        const now = numberOf(element, name, area?.[axis]);
        if (now === undefined) return throughTransform(element, way, fine);
        if (rounded(way[axis], fine)) values[name] = rounded(now + way[axis], fine);
      }
    return { edits: [...set(element.id, values), ...linesAt(element, values.x)] };
  }
  return throughTransform(element, way, fine);
}

/** A turn of a group around a point, for as long as it is there. */
export interface Turned {
  degrees: number;
  /** The point, as the parts of the group count. */
  pivot: Point;
}

/** What an element turns around, as the element around it counts, or null when its code cannot say so. */
export function pivotOf(
  element: Element,
  { turns }: Pick<Drawn, 'turns'>,
  [across, down]: readonly [number, number],
): Point | null {
  const own = placedBy(element);
  // Its turn goes inside its own `transform`, and would be another one in what is mirrored or squeezed.
  if (!turns || !own || own.rest || own.scaleX !== own.scaleY || own.scaleX <= 0) return null;
  return {
    x: own.x + own.scaleX * (turns.x + across * turns.width),
    y: own.y + own.scaleY * (turns.y + down * turns.height),
  };
}

/** How far a part of a group goes when the group turns and the part stays upright. */
function swung(part: Point, { degrees, pivot }: Turned): Point {
  const from = { x: part.x - pivot.x, y: part.y - pivot.y };
  const to = swing(from, degrees);
  return { x: to.x - from.x, y: to.y - from.y };
}

/**
 * What puts a part of a group where it is now, once the group is gone. Null when its code cannot say so. When
 * the group is turned the part gets that turn in its track, and `at` is what the part turns around.
 */
export function freed(
  element: Element,
  all: Element[],
  group: Element,
  turned?: Turned,
  at?: Point | null,
): Edit[] | null {
  if (!group.props.transform && !turned) return [];
  const around = placedBy(group);
  if (!around || element.repeated || !element.direct) return null;
  const level = around.scaleX === around.scaleY && around.scaleX > 0;
  if (turned) {
    // A turn of what is squeezed or mirrored is not the same turn any more.
    if (!at || around.rest || !level) return null;
    const by = swung(at, turned);
    around.x += around.scaleX * by.x;
    around.y += around.scaleY * by.y;
  }
  if (!around.rest && around.scaleX === 1 && around.scaleY === 1)
    return shiftBy(element, all, around, true)?.edits ?? null;
  // Its letters cannot be stretched, and nothing of it mirrored.
  if (isComponent(element)) return level ? largerPart(element, around) : null;
  const own = placedBy(element);
  if (!own) return null;
  const transform = around.rest
    ? [written(around, true), written(own, true)].filter(Boolean).join(' ')
    : written(
        {
          x: around.x + around.scaleX * own.x,
          y: around.y + around.scaleY * own.y,
          scaleX: around.scaleX * own.scaleX,
          scaleY: around.scaleY * own.scaleY,
          rest: own.rest,
        },
        true,
      );
  return set(element.id, { transform });
}

/** A chart, a diagram, a video or a number that is as large as its group made it, letters included. */
function largerPart(element: Element, { x, y, scaleX: scale, rest }: Placed): Edit[] | null {
  const { id, name } = element;
  const area: Record<string, number> | undefined =
    name === 'CountUp' ? COUNT : AREAS[name] && { ...AREAS[name], ...LETTERED[name] };
  if (!area || rest || element.props.transform || element.spread) return null;
  const now = Object.keys(area).map((prop) => [prop, numberOf(element, prop, area[prop])] as const);
  if (now.some(([, value]) => value === undefined)) return null;
  const by: Record<string, (n: number) => number> = {
    x: (n) => x + n * scale,
    y: (n) => y + n * scale,
    width: (n) => n * scale,
    height: (n) => n * scale,
    size: (n) => n * scale,
  };
  return set(
    id,
    Object.fromEntries(now.map(([prop, value]) => [prop, rounded(by[prop]!(value!), true)])),
  );
}

/** The same way in another direction. Null when it goes across and down at times or paces of their own. */
function turnedWay({ x, y }: Pick<Track, 'x' | 'y'>, degrees: number) {
  const [across, down] = [x?.length ? x : null, y?.length ? y : null];
  const keys = across ?? down ?? [];
  const alike = (other: Track['x'] | null) =>
    !other ||
    (other.length === keys.length &&
      other.every(
        ([at, , pace], i) =>
          at === keys[i]![0] && JSON.stringify(pace) === JSON.stringify(keys[i]![2]),
      ));
  if (!alike(down)) return null;
  const to = keys.map((_, i) => swing({ x: across?.[i]![1] ?? 0, y: down?.[i]![1] ?? 0 }, degrees));
  const along = (axis: 'x' | 'y'): Track['x'] =>
    keys.map(([at, , ...pace], i) => [at, rounded(to[i]![axis], true), ...pace]);
  return { x: along('x'), y: along('y') };
}

/** How a part of a group moves once the group is gone. Null when it would go another way. */
export function freedTrack(
  track: Track | undefined,
  group: Element,
  degrees = 0,
): Track | undefined | null {
  const around = placedBy(group);
  const moves = track && (track.x || track.y);
  if (moves && (!around || around.rest)) return null;
  const by = (keys: Track['x'], scale: number): Track['x'] =>
    keys?.map(([at, value, ...pace]) => [at, rounded(value * scale, true), ...pace]);
  const [across, down] = moves ? [around!.scaleX, around!.scaleY] : [1, 1];
  if (!degrees && across === 1 && down === 1) return track;
  const way = { x: by(track?.x, across), y: by(track?.y, down) };
  const goes = moves && degrees ? turnedWay(way, degrees) : way;
  if (!goes) return null;
  return {
    ...track,
    ...(goes.x && { x: goes.x }),
    ...(goes.y && { y: goes.y }),
    ...(degrees && {
      rotate: (track?.rotate ?? [[0, 0]]).map(([at, value, ...pace]) => [
        at,
        rounded(value + degrees, true),
        ...pace,
      ]),
    }),
  };
}

function throughTransform(element: Element, way: Point, fine: boolean): { edits: Edit[] } | null {
  if (isComponent(element)) return null;
  const own = placedBy(element);
  if (!own) return null;
  const transform = written({ ...own, x: own.x + way.x, y: own.y + way.y }, fine);
  return { edits: set(element.id, { transform }) };
}

// Sizes

export const SIDES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;
export type Side = (typeof SIDES)[number];
export type End = 0 | 1;

/**
 * How an element can be made larger: freely, only as a whole, by the ends of a line, or not at all. Words
 * get larger by a corner, and room for more in a line by a side. A video or a picture gets larger by a
 * corner too, and is cropped by a side.
 */
export function sizedBy(
  element: Element | undefined,
  all: Element[],
  drawn: Drawn | undefined,
  /** Whether it is made larger by itself, and not with others as one. */
  alone = true,
): 'free' | 'whole' | 'words' | 'crop' | 'ends' | null {
  if (!element || !drawn?.box || element.repeated) return null;
  const has = (names: string[], otherwise?: Partial<Record<string, number>>) =>
    names.every((name) => numberOf(element, name, otherwise?.[name] ?? 0) !== undefined);
  // Not where it is mirrored, or leans over.
  const [a, b, c, d] = drawn.around;
  if (a * d - b * c <= 0) return null;
  if (Math.abs(a * c + b * d) > 0.01 * Math.hypot(a, b) * Math.hypot(c, d)) return null;
  if (alone && !isLevel(drawn) && !standing(drawn)) return null;
  const { name } = element;
  if (name === 'line' && !element.props.transform)
    return has(['x1', 'y1', 'x2', 'y2']) && drawn.ends ? 'ends' : null;
  if (!element.props.transform) {
    if (!hasSize(element)) return isComponent(element) ? null : wholly(element);
    if (name === 'rect' && has(['x', 'y', 'width', 'height'])) return 'free';
    if (name === 'ellipse' && has(['cx', 'cy', 'rx', 'ry'])) return 'free';
    if (name === 'circle' && has(['cx', 'cy', 'r'])) return 'whole';
    if ((name === 'image' || name === 'Film') && has(['x', 'y', 'width', 'height'])) return 'crop';
    const area = AREAS[name];
    if (area) return has(['x', 'y', 'width', 'height'], { ...area }) ? 'free' : null;
    if (name === 'text' && isPlainText(element, all)) return element.text ? 'words' : 'whole';
    if (name === 'CountUp') return has(['x', 'y', 'size'], COUNT) ? 'whole' : null;
  }
  return isComponent(element) ? null : wholly(element);
}

/** Whether its sides can be pulled while it is turned. What a chart draws can only be shown larger as a whole. */
export const stretches = ({ name }: Element) =>
  ['rect', 'ellipse', 'text', 'image', 'Film'].includes(name);

/** Whether a `transform` can make it larger as a whole. */
function wholly(element: Element): 'whole' | null {
  const own = placedBy(element);
  // One that is mirrored has no box to make larger.
  return own && !own.rest && own.scaleX > 0 && own.scaleY > 0 ? 'whole' : null;
}

const SIZES: Record<string, string[]> = {
  rect: ['width', 'height'],
  image: ['width', 'height'],
  Film: ['width', 'height'],
  ellipse: ['rx', 'ry'],
  circle: ['r'],
};
/** Whether its code says how large it is. A picture without a height has the one of its file. */
const hasSize = ({ name, props }: Element) => (SIZES[name] ?? []).every((size) => props[size]);

/** Text whose place and size are numbers of its own. */
const isPlainText = (element: Element, all: Element[]) =>
  (!element.lines || element.level) &&
  !all.some((e) => e.parent === element.id) &&
  element.props.fontSize !== undefined &&
  ['x', 'y', 'fontSize'].every((name) => numberOf(element, name) !== undefined);

/** Where a box is once a side of it is pulled by `by`. It keeps its shape when `whole`. */
export function pulled(box: Rect, side: Side, by: Point, whole: boolean, least = 8): Rect {
  const across = side.includes('e') ? 1 : side.includes('w') ? -1 : 0;
  const down = side.includes('s') ? 1 : side.includes('n') ? -1 : 0;
  let width = Math.max(least, box.width + across * by.x);
  let height = Math.max(least, box.height + down * by.y);
  if (whole && box.width > 0 && box.height > 0) {
    const larger =
      across && down
        ? Math.max(width / box.width, height / box.height)
        : across
          ? width / box.width
          : height / box.height;
    [width, height] = [box.width * larger, box.height * larger];
  }
  return {
    x: across < 0 ? box.x + box.width - width : across ? box.x : box.x + (box.width - width) / 2,
    y: down < 0 ? box.y + box.height - height : down ? box.y : box.y + (box.height - height) / 2,
    width: across || whole ? width : box.width,
    height: down || whole ? height : box.height,
  };
}

/** Whether the sides of what is around it are those of the frame, in the same order. */
export const isLevel = ({ around: [a, b, c, d] }: Pick<Drawn, 'around'>) =>
  Math.abs(b) < 0.002 && Math.abs(c) < 0.002 && a > 0 && d > 0;

/** The box of an element as the element around it counts, or null when it is turned. */
export function boxAround(element: Element, drawn: Drawn): Rect | null {
  const own = placedBy(element);
  if (!drawn.box || !own || own.rest) return null;
  const { x, y, width, height } = drawn.box;
  return {
    x: own.x + own.scaleX * x,
    y: own.y + own.scaleY * y,
    width: own.scaleX * width,
    height: own.scaleY * height,
  };
}

/** How something gets from one box to another. */
export function between(from: Rect, to: Rect): Carry {
  const scaleX = from.width ? to.width / from.width : 1;
  const scaleY = from.height ? to.height / from.height : 1;
  return { scaleX, scaleY, x: to.x - from.x * scaleX, y: to.y - from.y * scaleY };
}

/** What gives an element the size that a drag showed. */
export function resizeBy(element: Element, all: Element[], drawn: Drawn, by: Carry): Edit[] {
  const fine = isFine(drawn);
  const { id, name } = element;
  const round = (n: number) => rounded(n, fine);
  const along = (n: number) => round(by.x + n * by.scaleX);
  const down = (n: number) => round(by.y + n * by.scaleY);
  const at = (prop: string, otherwise?: number) => numberOf(element, prop, otherwise) ?? 0;
  if (!element.props.transform && hasSize(element)) {
    const area = AREAS[name];
    if (area || name === 'rect' || name === 'image')
      return set(id, {
        x: along(at('x', area?.x)),
        y: down(at('y', area?.y)),
        width: round(at('width', area?.width) * by.scaleX),
        height: round(at('height', area?.height) * by.scaleY),
      });
    if (name === 'ellipse')
      return set(id, {
        cx: along(at('cx')),
        cy: down(at('cy')),
        rx: round(at('rx') * by.scaleX),
        ry: round(at('ry') * by.scaleY),
      });
    if (name === 'circle')
      return set(id, { cx: along(at('cx')), cy: down(at('cy')), r: round(at('r') * by.scaleX) });
    if (name === 'CountUp')
      return set(id, {
        x: along(at('x', COUNT.x)),
        y: down(at('y', COUNT.y)),
        size: Math.max(1, round(at('size', COUNT.size) * by.scaleY)),
      });
    if (name === 'text' && isPlainText(element, all)) {
      const spacing = numberOf(element, 'letterSpacing');
      const wrap = numberOf(element, 'data-wrap');
      const x = along(at('x'));
      return [
        ...set(id, {
          x,
          y: down(at('y')),
          fontSize: Math.max(1, round(at('fontSize') * by.scaleY)),
          ...(spacing && { letterSpacing: Math.round(spacing * by.scaleY * 10) / 10 }),
          ...(wrap && { 'data-wrap': round(wrap * by.scaleX) }),
        }),
        ...linesAt(element, x),
      ];
    }
  }
  if (name === 'line' && !element.props.transform)
    return set(id, {
      x1: along(at('x1')),
      y1: down(at('y1')),
      x2: along(at('x2')),
      y2: down(at('y2')),
    });
  const own = placedBy(element);
  if (!own || isComponent(element)) return [];
  const scaleX = own.scaleX * by.scaleX;
  const scaleY = own.scaleY * by.scaleY;
  const x = by.x + own.x * by.scaleX;
  const y = by.y + own.y * by.scaleY;
  return set(id, { transform: written({ ...own, x, y, scaleX, scaleY }, true) });
}

/** What has a video or a picture fill another box, so that what is outside it is cut off. */
export function cropTo(element: Element, drawn: Drawn, box: Rect): Edit[] {
  const fine = isFine(drawn);
  const [x, y, width, height] = [box.x, box.y, box.width, box.height].map((n) => rounded(n, fine));
  const own = plain(element, 'preserveAspectRatio');
  const side = /^x\w+/.exec(typeof own === 'string' ? own : '')?.[0] ?? 'xMidYMid';
  return set(element.id, {
    x,
    y,
    width,
    height,
    ...(element.name === 'image'
      ? { preserveAspectRatio: `${side} slice` }
      : element.props.fit
        ? { fit: null }
        : {}),
  });
}

/** What puts one end of a line somewhere else. */
export function endAt(element: Element, drawn: Drawn, end: End, by: Point): Edit[] {
  const way = inside(drawn, by);
  const fine = isFine(drawn);
  const [x, y] = end ? ['x2', 'y2'] : ['x1', 'y1'];
  return set(element.id, {
    [x!]: rounded((numberOf(element, x!) ?? 0) + way.x, fine),
    [y!]: rounded((numberOf(element, y!) ?? 0) + way.y, fine),
  });
}

// Lining up

export interface Guide {
  /** A line across the frame, or one down it. */
  way: 'across' | 'down';
  /** Where it is, and from where to where it goes. */
  at: number;
  from: number;
  to: number;
}

const edges = (start: number, size: number) => [start, start + size / 2, start + size];

function snapAxis(mine: number[], others: Rect[], axis: 'x' | 'y', near: number) {
  const size = axis === 'x' ? 'width' : 'height';
  let best: { by: number; at: number } | null = null;
  for (const other of others)
    for (const at of edges(other[axis], other[size]))
      for (const m of mine) {
        const by = at - m;
        if (Math.abs(by) <= near && (!best || Math.abs(by) < Math.abs(best.by) - 0.01))
          best = { by, at };
      }
  return best;
}

/**
 * How much further `box` goes to line up with `others`, whose edges and middles count, and the lines that
 * show it. `pull` are the sides that a drag holds, when it is not all of the box.
 */
export function snap(
  box: Rect,
  others: Rect[],
  near: number,
  pull?: Side,
): { by: Point; guides: Guide[] } {
  const all = { x: edges(box.x, box.width), y: edges(box.y, box.height) };
  if (pull) {
    all.x = pull.includes('w') ? [box.x] : pull.includes('e') ? [box.x + box.width] : [];
    all.y = pull.includes('n') ? [box.y] : pull.includes('s') ? [box.y + box.height] : [];
  }
  const x = snapAxis(all.x, others, 'x', near);
  const y = snapAxis(all.y, others, 'y', near);
  const by = { x: x?.by ?? 0, y: y?.by ?? 0 };
  const now = { ...box, x: box.x + by.x, y: box.y + by.y };
  const guides: Guide[] = [];
  const line = (way: Guide['way'], at: number) => {
    const [axis, size, along, length] =
      way === 'down'
        ? (['x', 'width', 'y', 'height'] as const)
        : (['y', 'height', 'x', 'width'] as const);
    const on = others.filter((o) => edges(o[axis], o[size]).some((e) => Math.abs(e - at) < 0.5));
    const ends = [now, ...on].flatMap((r) => [r[along], r[along] + r[length]]);
    guides.push({ way, at, from: Math.min(...ends), to: Math.max(...ends) });
  };
  if (x) line('down', x.at);
  if (y) line('across', y.at);
  return { by, guides };
}

/** The box around all boxes, or null when there is none. */
export function whole(boxes: Rect[]): Rect | null {
  if (!boxes.length) return null;
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  const right = Math.max(...boxes.map((b) => b.x + b.width));
  const bottom = Math.max(...boxes.map((b) => b.y + b.height));
  return { x, y, width: right - x, height: bottom - y };
}

/** Whether a box fills the frame, as what is behind everything does. Boxes are in parts of the frame. */
export const fills = ({ x, y, width, height }: Box) =>
  x <= 0.01 && y <= 0.01 && x + width >= 0.99 && y + height >= 0.99;

export const touches = (a: Rect, b: Rect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
