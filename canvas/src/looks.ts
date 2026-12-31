// How things on the scene look: their colors, their letters and what is in front of what. Everything is
// written into the scene's code, colors of the kit by their name, so that they follow the theme.
import type { Swatch } from '@canvas/design';
import { Hold } from './arranging';
import type { Editor, State } from './editor';
import { isBackground, words } from './names';
import { holderOf, withKit } from './adding';
import { freshId, setTrack } from './clip';
import {
  fills,
  numberOf,
  placedBy,
  placeOf,
  sizedBy,
  whole,
  type Point,
  type Rect,
} from './placing';
import type { Drawn } from './protocol';
import { says } from './numbers';
import { steady, tilted } from './turning';
import { poseAt } from '@canvas/design/motion';
import { ADDED } from './timing';
import { widthOf } from './lines';
import type { Edit, Element, Kit } from './studio';

/** The kit's colors that are for the page around the clip, or for text on another color. */
const NOT_OFFERED =
  /Hover$|Active$|^(focus|claude|insert|delete|comment|highlight|selection|control|scrim|callout|syntax)|Raised$/;
/** The ones that people reach for first. */
const FIRST = ['accent', 'text', 'textMuted', 'surface', 'canvas', 'accentSoft'];
const NAMES: Record<string, string> = {
  accent: 'Accent',
  accentSoft: 'Soft accent',
  text: 'Text',
  textMuted: 'Muted text',
  textFaint: 'Faint text',
  textInverse: 'Text on dark',
  surface: 'Paper',
  canvas: 'Background',
  surfaceSunken: 'Sunken background',
};

const HUES: [upTo: number, name: string][] = [
  [15, 'Red'],
  [38, 'Orange'],
  [50, 'Gold'],
  [68, 'Yellow'],
  [155, 'Green'],
  [190, 'Teal'],
  [250, 'Blue'],
  [300, 'Purple'],
  [344, 'Pink'],
  [360, 'Red'],
];

/** What people call a color, such as "Teal" or "Pale red". */
export function hueOf(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as [
    number,
    number,
    number,
  ];
  const [high, low] = [Math.max(r, g, b), Math.min(r, g, b)];
  const [light, range] = [(high + low) / 2, high - low];
  if (range < 0.06) return light > 0.95 ? 'White' : light < 0.1 ? 'Black' : 'Gray';
  const turn =
    high === r ? ((g - b) / range + 6) % 6 : high === g ? (b - r) / range + 2 : (r - g) / range + 4;
  const name = HUES.find(([upTo]) => turn * 60 <= upTo)![1];
  if (light < 0.33 && (name === 'Orange' || name === 'Gold')) return 'Brown';
  if (light > 0.85) return `Pale ${name.toLowerCase()}`;
  return light < 0.2 ? `Dark ${name.toLowerCase()}` : name;
}

/** Colors that a kit names by what they are for, which says little on a scene. */
const BY_HUE = /^(danger|warning|success|chart\d)/;

/** What a color of the kit, or of the clip's own, is called on the page. */
export const nameOf = (key: string, color: string) =>
  NAMES[key] ?? (BY_HUE.test(key) && /^#[\da-f]{6}$/i.test(color) ? hueOf(color) : words(key));

/** Two colors with one name are told apart by a number. */
function apart(name: string, seen: Map<string, number>) {
  const times = (seen.get(name) ?? 0) + 1;
  seen.set(name, times);
  return times > 1 ? `${name} ${times}` : name;
}

/** The kit's colors to choose from. `value` is what the code calls each one. */
export function kitColors(kit: Kit | null): Swatch[] {
  if (!kit) return [];
  const all = Object.entries(kit.names.color).filter(([key]) => !NOT_OFFERED.test(key));
  const rank = (key: string) => (FIRST.includes(key) ? FIRST.indexOf(key) : FIRST.length);
  all.sort(([a], [b]) => rank(a) - rank(b));
  const charts = kit.names.chart.map((color, i): [string, string] => [`chart${i + 1}`, color]);
  const known = charts.filter(([key]) => kit.module.includes(`"${key}"`));
  const colors = [...all, ...known];
  const seen = new Map<string, number>();
  return colors.flatMap(([key, color], i) =>
    // One that has two names shows once.
    colors.findIndex(([, other]) => other === color) === i
      ? [{ value: `color.${key}`, name: apart(nameOf(key, color), seen), color }]
      : [],
  );
}

/** The swatch that a color in the code is, also when the kit has it by another name than the one on offer. */
export function swatchOf(
  own: Element['props'][string] | undefined,
  kit: Kit | null,
  otherwise: string,
) {
  const value = own ? ('value' in own ? String(own.value) : own.code) : otherwise;
  const options = kitColors(kit);
  if (!kit || options.some((option) => option.value === value)) return value;
  const color = value.startsWith('color.') ? kit.names.color[value.slice(6)] : value;
  return options.find((option) => option.color === color)?.value ?? color ?? value;
}

export const NONE: Swatch = { value: 'none', name: 'None' };

const TEXTS = ['text', 'tspan'];
const LINES = ['line', 'polyline'];
const SHAPES = ['rect', 'circle', 'ellipse', 'path', 'polygon'];

export type Kind = 'text' | 'line' | 'shape';
/** A shape that is only its outline, such as an arrow, is a line to a person. */
const unfilled = ({ name, props }: Element) =>
  name === 'path' &&
  'value' in (props.fill ?? {}) &&
  (props.fill as { value: unknown }).value === 'none';

export const kindOf = (element: Element | undefined): Kind | null =>
  !element
    ? null
    : TEXTS.includes(element.name)
      ? 'text'
      : LINES.includes(element.name) || unfilled(element)
        ? 'line'
        : SHAPES.includes(element.name)
          ? 'shape'
          : null;

/** Everything that is picked, when all of it is of one kind. */
export function lookedAt(
  editor: Editor,
  { elements }: State,
): { kind: Kind; all: Element[] } | null {
  const all = elements.map((id) => editor.elementOf(id));
  const kind = kindOf(all[0]);
  if (!kind || !all.every((element) => kindOf(element) === kind)) return null;
  return { kind, all: all as Element[] };
}

/** `rgb(36, 86, 199)` as `#2456c7`. */
export function hexOf(color: string): string {
  const parts = /^rgba?\(([^)]+)\)$/.exec(color)?.[1]?.split(/[\s,/]+/);
  if (!parts) return color;
  const [r, g, b, a] = parts.map(Number);
  if (a === 0) return 'none';
  return `#${[r, g, b]
    .map((n) =>
      Math.round(n ?? 0)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

/** A name that the code imports, such as `color.accent`, which can give way to another. */
const DOTTED = /^[\w$]+(\.[\w$]+)+$/;

/** Whether the scene's code works a prop out, so that it cannot be set from outside. */
export function workedOut({ props }: Element, name: string): boolean {
  const own = props[name];
  return own !== undefined && 'code' in own && !DOTTED.test(own.code);
}

/** The color that something has, as one of the swatches or by its hex value. */
export function colorOf(
  element: Element,
  drawn: Drawn | undefined,
  name: 'fill' | 'stroke',
  options: Swatch[],
): string | undefined {
  const own = element.props[name];
  if (own && 'code' in own && options.some(({ value }) => value === own.code)) return own.code;
  if (!drawn) return undefined;
  const color = hexOf(drawn[name]);
  if (color === 'none') return color;
  const same = options.find((o) => o.color?.toLowerCase() === color);
  // A plain value that happens to be one of the kit's looks the same as it.
  return same?.value ?? color;
}

/** What the edits need for `color.accent`, or null when the code has another `color` of its own. */
function named(source: string): Edit[] | null {
  const kit = /import\s*\{[^}]*\bcolor\b(?!\s+as\b)[^}]*\}\s*from\s*['"]@kit['"]/.test(source);
  if (!kit && /\bcolor\b/.test(source)) return null;
  return kit ? [] : [{ op: 'import', from: '@kit', name: 'color', local: 'color' }];
}

/** Color everything that is picked. `to` is a swatch's value, a hex value or `none`. */
export function paint(
  editor: Editor,
  name: 'fill' | 'stroke' | 'color',
  to: string,
  elements = editor.getState().elements,
  scene = editor.getState().scene,
) {
  const state = editor.getState();
  const { clip } = state;
  if (scene === null) return;
  const token = to.startsWith('color.');
  const imports = token ? named(clip.code[scene] ?? '') : [];
  const plain = token ? kitColors(state.kit).find(({ value }) => value === to)?.color : to;
  const edits = elements.flatMap((id): Edit[] => {
    const element = editor.elementOf(id, scene);
    const drawn = state.drawn.find((d) => d.id === id);
    const bare = name === 'stroke' && to !== 'none' && drawn && hexOf(drawn.stroke) === 'none';
    return [
      token && imports
        ? { op: 'setName', id, name, to }
        : { op: 'setProp', id, name, value: plain },
      // An outline of one pixel would hardly show.
      ...(bare && !element?.props.strokeWidth
        ? [{ op: 'setProp', id, name: 'strokeWidth', value: 6 } satisfies Edit]
        : []),
    ];
  });
  void editor.editPicked([...(imports ?? []), ...edits], { scene, elements });
}

/** Set a prop of everything that is picked. */
export const setLook = (editor: Editor, name: string, value: string | number | null) =>
  void editor.editPicked(
    editor.getState().elements.map((id): Edit => ({ op: 'setProp', id, name, value })),
  );

const PART: Record<string, number> = { start: 0, middle: 0.5, end: 1 };

/** Line up the lines of what is picked within the room that each text has, which stays where it is. */
export function alignWords(editor: Editor, to: string) {
  const { scene, elements, drawn } = editor.getState();
  if (scene === null) return;
  // While it plays, the preview does not say how things are drawn.
  editor.pause();
  // Each goes from what the one before it wrote.
  aligning = aligning.then(() => alignNow(editor, { scene, elements, drawn }, to)).catch(() => {});
}
let aligning = Promise.resolve();

/** Until something is so, or a second later. */
async function soon(so: () => boolean) {
  const until = performance.now() + 1000;
  while (!so() && performance.now() < until) await new Promise((done) => setTimeout(done, 20));
}

async function alignNow(
  editor: Editor,
  { scene, elements, drawn }: Pick<State, 'elements' | 'drawn'> & { scene: string },
  to: string,
) {
  await editor.nudges.rest();
  await editor.caughtUp(scene);
  // How large the letters are stays the same, also for someone who has gone on to something else.
  const drawnAs = (id: string) =>
    [...editor.getState().drawn, ...drawn].find((one) => one.id === id);
  await soon(
    () => elements.every(drawnAs) || editor.getState().elements.join() !== elements.join(),
  );
  const { clip, boxes } = editor.getState();
  const time = boxes.time ?? 0;
  let left = false;
  const edits = elements.flatMap((id): Edit[] => {
    const element = editor.elementOf(id, scene);
    if (!element) return [];
    const side: Edit = { op: 'setProp', id, name: 'textAnchor', value: to };
    const it = drawnAs(id);
    const [x, y] = [numberOf(element, 'x'), numberOf(element, 'y')];
    // Where its code works out its place, or that of a part, that is where its lines go from.
    const parts = editor.elementsOf(scene).filter(({ parent }) => parent === id);
    const loose = element.lines ? !element.level : parts.some(({ props }) => props.x || props.y);
    if (element.name !== 'text' || x === undefined || !says(element, 'x') || loose) return [side];
    // Without knowing how large it is, its lines would go somewhere else.
    if (!it) {
      left = true;
      return [];
    }
    if (!it.box) return [side];
    const further = PART[to]! - (PART[alignOf(element) ?? it.align] ?? 0);
    const letters = it.turns ?? it.box;
    const wide = widthOf(element) ?? letters.width;
    const track = editor.trackOf(id, scene);
    const { origin } = poseAt(track ?? {}, time, clip.height, ADDED);
    // In a room of its own the letters go to another side of it, and it turns around them.
    const goes = { ...letters, x: letters.x + further * (wide - letters.width) };
    const by = steady(track, origin, letters, goes);
    const low = Math.round(by.y);
    return [
      side,
      ...placeOf(element, Math.round(x + further * wide + by.x)),
      ...(low && y !== undefined && says(element, 'y')
        ? [{ op: 'setProp', id, name: 'y', value: y + low } as Edit]
        : []),
    ];
  });
  if (left) editor.say('Not all of it was lined up, because the scene was not ready. Try again.');
  if (!edits.length) return;
  await editor.editPicked(edits, { scene, elements });
  await soon(() =>
    elements.every((id) => {
      const element = editor.elementOf(id, scene);
      return !element || alignOf(element) === to;
    }),
  );
}

/** How its code lines up a text, when it says so. */
function alignOf({ props }: Element): string | undefined {
  const own = props.textAnchor;
  return own && 'value' in own ? String(own.value) : undefined;
}

/** How large the letters of a text are on the scene, where a `transform` can make them larger too. */
export const sizeOf = (element: Element | undefined, drawn: Drawn | undefined) =>
  drawn && Math.round(drawn.fontSize * ((element && placedBy(element)?.scaleY) || 1) * 100) / 100;

/** Give the letters of what is picked a size. Lines that have no more room are broken anew. */
export async function setSize(editor: Editor, size: number) {
  // Leaving the field for something else picks that before the size is written.
  const { scene, elements } = editor.getState();
  if (scene === null) return;
  await editor.nudges.rest();
  const edits = await Promise.all(
    elements.map(async (id): Promise<Edit[]> => {
      const element = editor.elementOf(id, scene);
      if (!element) return [];
      const own = size / (placedBy(element)?.scaleY || 1);
      const value = Math.round(own * 100) / 100;
      const lines = element.name === 'text' && element.text;
      return [
        { op: 'setProp', id, name: 'fontSize', value },
        ...(lines ? await editor.flowed(element, { size: value }) : []),
      ];
    }),
  );
  await editor.editPicked(edits.flat(), { scene, elements });
}

/** Where what is picked is, in the pixels of the clip. */
export function areaOf(editor: Editor, state: State): Rect | null {
  const { clip, boxes, elements, scene } = state;
  if (boxes.scene !== scene) return null;
  const box = whole(boxes.boxes.filter(({ id }) => elements.includes(id)));
  if (!box) return null;
  const [one, ...others] = elements;
  // Something that stands at an angle is as large as its own sides.
  const own = others.length ? null : tilted(state.drawn.find(({ id }) => id === one));
  return {
    x: box.x * clip.width,
    y: box.y * clip.height,
    width: own?.width ?? box.width * clip.width,
    height: own?.height ?? box.height * clip.height,
  };
}

/** Whether some of what is picked is still arriving or leaving, so that it is not where it is going to be. */
export function onItsWay(editor: Editor, { elements, boxes, playing }: State): boolean {
  const { time } = boxes;
  if (playing || time === undefined) return false;
  // Its boxes can still be those of the time before it came to rest.
  if (editor.resting && time === editor.time) return false;
  return elements.some((id) => {
    const { enter, exit } = editor.trackOf(id) ?? {};
    return (enter && enter.at + enter.dur > time + 0.001) || (exit && exit.at < time - 0.001);
  });
}

/** How what is picked can be made larger from the panel. */
export function sizing(editor: Editor, { elements, drawn, scene }: State) {
  if (!elements.length || scene === null) return null;
  const all = editor.elementsOf(scene);
  const ways = elements.map((id) =>
    sizedBy(
      editor.elementOf(id),
      all,
      drawn.find((d) => d.id === id),
      elements.length === 1,
    ),
  );
  // Several get larger as one.
  if (ways.length > 1) return ways.includes(null) ? null : 'whole';
  return ways[0] === 'ends' ? null : ways[0]!;
}

export type Line = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom' | 'across' | 'down';

/** Line up the things that are picked with each other, or put the same room between them. */
export async function lineUp(editor: Editor, to: Line) {
  await editor.nudges.rest();
  // Something that is still on its way is not where it is going to be.
  await editor.atRest();
  const hold = Hold.of(editor);
  if (!hold) return;
  const boxes = hold.boxes();
  const all = Object.entries(boxes);
  const around = whole(all.map(([, box]) => box));
  if (!around || all.length < 2) return;
  const by: Record<string, Point> = {};
  if (to === 'across' || to === 'down') {
    const [at, long] = to === 'across' ? (['x', 'width'] as const) : (['y', 'height'] as const);
    all.sort(([, a], [, b]) => a[at] - b[at]);
    const last = all.at(-1)![1];
    const taken = all.reduce((sum, [, box]) => sum + box[long], 0);
    const room = (last[at] + last[long] - all[0]![1][at] - taken) / (all.length - 1);
    let next = all[0]![1][at];
    for (const [id, box] of all) {
      by[id] = { x: 0, y: 0, [at]: Math.round(next - box[at]) };
      next += box[long] + room;
    }
  } else
    for (const [id, box] of all) {
      const x = { left: 0, center: 0.5, right: 1 }[to as string];
      const y = { top: 0, middle: 0.5, bottom: 1 }[to as string];
      by[id] = {
        x: x === undefined ? 0 : Math.round(around.x - box.x + (around.width - box.width) * x),
        y: y === undefined ? 0 : Math.round(around.y - box.y + (around.height - box.height) * y),
      };
    }
  hold.each(by);
  await hold.drop();
}

/** Put what is picked somewhere, or give it a size, by a number. */
export async function placeAt(editor: Editor, to: Partial<Rect>) {
  // Without a wait where there is none to do: leaving the field for something else picks that next.
  const { elements } = editor.getState();
  if (editor.nudges.underway) await editor.nudges.rest();
  // The number is for where it comes to, and the playhead goes there to show it.
  // While it plays, what is known is from before that.
  const now = editor.getState();
  const there = !(now.playing || onItsWay(editor, now)) || (await editor.atRest());
  if (editor.getState().elements.join() !== elements.join())
    return editor.say('That number was not taken, because something else was picked meanwhile.');
  const area = areaOf(editor, editor.getState());
  const hold = Hold.of(editor);
  if (!there || !area || !hold)
    return editor.say('That number was not taken, because the scene was not ready. Try again.');
  if (to.width !== undefined || to.height !== undefined) {
    const by = {
      x: (to.width ?? area.width) - area.width,
      y: (to.height ?? area.height) - area.height,
    };
    // A crop is not what a number asks for.
    const how = sizing(editor, editor.getState());
    const keep = how === 'crop';
    // What keeps its shape gets larger from its corner, so that the place in the fields stays as it is.
    if ((keep || how === 'whole') && area.width > 0 && area.height > 0) {
      const larger = to.width === undefined ? to.height! / area.height : to.width / area.width;
      const both = { x: (larger - 1) * area.width, y: (larger - 1) * area.height };
      hold.resize('se', both, 0, keep, 1, true);
    } else hold.resize(to.width === undefined ? 's' : 'e', by, 0, keep, 1, true);
  } else hold.move({ x: (to.x ?? area.x) - area.x, y: (to.y ?? area.y) - area.y }, 0);
  await hold.drop();
}

export const WAYS = ['front', 'forward', 'backward', 'back'] as const;
export type Way = (typeof WAYS)[number];

/** Where in the order something goes, or null when it is there already or stands in no order. */
export function orderTo(editor: Editor, state: State, way: Way): Edit | null {
  const { scene, elements, boxes } = state;
  const element = elements.length === 1 ? editor.elementOf(elements[0]!) : undefined;
  if (scene === null || !element?.direct || element.parent === undefined) return null;
  const all = editor
    .elementsOf(scene)
    .filter(({ parent, direct }) => parent === element.parent && direct);
  const at = all.findIndex(({ id }) => id === element.id);
  // What fills the frame at the very back is the background, and nothing should go behind that.
  const box = boxes.boxes.find(({ id }) => id === all[0]?.id);
  const first = at !== 0 && box && fills(box) ? 1 : 0;
  const to = { front: all.length - 1, forward: at + 1, backward: at - 1, back: first }[way];
  // What a loop or a condition draws after it lies over the last one too, and that goes on top of it.
  const later = editor.elementsOf(scene);
  const covered = later
    .slice(later.findIndex(({ id }) => id === all.at(-1)?.id) + 1)
    .some((e) => e.parent === element.parent && !e.direct);
  const up = way === 'front' || way === 'forward';
  if (up && covered && at === all.length - 1)
    return { op: 'move', id: element.id, parent: element.parent, index: at };
  if (to === at || to < first || to >= all.length) return null;
  return { op: 'move', id: element.id, parent: element.parent, index: to };
}

export function reorder(editor: Editor, way: Way) {
  const edit = orderTo(editor, editor.getState(), way);
  if (edit) void editor.editPicked([edit]);
}

/** The color of the background, as one of the swatches or as the code has it. */
export function backdropOf(back: Element, options: Swatch[], kit: Kit | null): string | undefined {
  const own = back.props.fill;
  // A name of the kit that is not offered, since another one is the same color.
  const name = own && 'code' in own ? /^color\.(\w+)$/.exec(own.code)?.[1] : undefined;
  const plain = own && 'value' in own ? String(own.value) : name && kit?.names.color[name];
  const same = options.find((o) => o.color?.toLowerCase() === plain?.toLowerCase());
  return colorOf(back, undefined, 'fill', options) ?? same?.value ?? plain;
}

/** Whether the scene has nothing of its own behind everything, as one that Claude drew around a video can. */
export function backless(editor: Editor, state: State): boolean {
  const { scene, boxes } = state;
  if (scene === null || backgroundOf(editor, state)) return false;
  const elements = editor.elementsOf(scene);
  const holder = holderOf(elements);
  const first = elements.find(({ parent }) => parent === holder?.id);
  if (!holder) return false;
  // In something that is moved or timed it would not be behind the whole frame all the time.
  const root = elements.find(({ id }) => id === holder.id);
  if (editor.trackOf(holder.id) || root?.props.transform) return false;
  if (!first) return true;
  // What covers the frame would hide it, but for a photo or a video, which has another shape or an end.
  const box = boxes.boxes.find(({ id }) => id === first.id);
  return ['image', 'Film'].includes(first.name) || !box || !fills(box);
}

/** The color that goes behind a scene while its code gets a place for it. */
const going = new Map<string, string>();

/** Give the scene another background, on the one that it has or on a new one, or take it away. */
export async function colorBehind(editor: Editor, to: string): Promise<boolean> {
  const state = editor.getState();
  const back = backgroundOf(editor, state);
  if (to === NONE.value) {
    const { scene } = state;
    const key = `${editor.path} ${scene}`;
    // One that is on its way goes as soon as it is there.
    if (going.has(key)) return !!going.set(key, to);
    return scene !== null && !!back && takeBehind(editor, scene, back.id);
  }
  // While a new one is on its way, the last color that is chosen goes on it.
  if (back && !going.has(`${editor.path} ${state.scene}`)) paint(editor, 'fill', to, [back.id]);
  else await putBehind(editor, to);
  return true;
}

const takeBehind = async (editor: Editor, scene: string, id: string) =>
  !!(await editor.edit(scene, [{ op: 'remove', id }], (doc) => setTrack(doc, scene, id, null)));

/** Put a color behind everything on the scene. Another one that is chosen meanwhile takes its place. */
async function putBehind(editor: Editor, to: string, scene = editor.getState().scene) {
  const { clip } = editor.getState();
  const holder = scene === null ? null : holderOf(editor.elementsOf(scene));
  if (scene === null || !holder) return;
  const key = `${editor.path} ${scene}`;
  const goes = going.has(key);
  going.set(key, to);
  if (goes) return;
  const taken = new Set(editor.elementsOf(scene).map(({ id }) => id));
  const id = freshId('background', (n) => taken.has(n));
  const fill = to.startsWith('color.') ? `{${to}}` : JSON.stringify(to);
  const jsx = `<rect data-dc-id="${id}" width={${clip.width}} height={${clip.height}} fill=${fill} />`;
  let again: string = NONE.value;
  const made = withKit(editor.live.code[scene], jsx);
  const edits = made.jsx.map((jsx): Edit => ({ op: 'insert', parent: holder.id, index: 0, jsx }));
  try {
    if (!(await editor.edit(scene, [...(to.startsWith('color.') ? made.imports : []), ...edits])))
      return;
    // The page reads it from the code a moment later.
    const until = performance.now() + 5000;
    while (!editor.elementOf(id, scene) && performance.now() < until)
      await new Promise((done) => setTimeout(done, 30));
    const last = going.get(key)!;
    // It is for this scene, also when another one is in sight by now.
    if (last === NONE.value) {
      await takeBehind(editor, scene, id);
      again = going.get(key)!;
    } else if (last !== to) paint(editor, 'fill', last, [id], scene);
  } finally {
    going.delete(key);
  }
  // A color that was chosen while the last one went.
  if (again !== NONE.value) await putBehind(editor, again, scene);
}

/** What fills the frame at the very back of the scene, when its color can be changed. */
export function backgroundOf(
  editor: Editor,
  { scene, clip }: Pick<State, 'scene' | 'clip'>,
): Element | undefined {
  if (scene === null) return undefined;
  // What a component of the scene draws is written before the scene, and is not behind it.
  const [first] = editor
    .elementsOf(scene)
    .filter(({ name, component }) => !component && name !== 'g' && name !== 'svg');
  return first && isBackground(first, clip) ? first : undefined;
}
