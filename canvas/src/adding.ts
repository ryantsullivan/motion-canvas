// Putting new things into a scene: text, shapes and charts from the Insert menu, and what is pasted.
import type * as Y from 'yjs';
import {
  addRows,
  addScene,
  freshId,
  freshSceneId,
  setCaptions,
  setClip,
  setCode,
  setNarration,
  setTrack,
  type Clip,
  type Track,
} from './clip';
import type { Caption } from './captions';
import type { Box } from './protocol';
import type { Editor } from './editor';
import { LEADING, SOFT, wrapped } from './lines';
import { fills, touches } from './placing';
import starters from './starter-rows.json';
import type { Point, Rect } from './placing';
import { addCues, freshCueId, type Cue } from './sounds';
import type { Edit, Element } from './studio';

/** The one element that holds a scene, inside which new things go on top of all others. */
export function holderOf(elements: Element[]): { id: string; count: number } | null {
  // What a component of the scene's own draws is in no place of the scene's code.
  const [root, ...others] = elements.filter((e) => e.parent === undefined && !e.component);
  if (!root || others.length || !['g', 'svg'].includes(root.name)) return null;
  return { id: root.id, count: elements.filter((e) => e.parent === root.id && e.direct).length };
}

/** The code of a scene that has its background and these elements. */
export const plainScene = (
  { width, height }: Pick<Clip, 'width' | 'height'>,
  jsx: string[],
  imports: Edit[] = [],
) =>
  `import { color, font } from '@kit';
${written(imports)}
export default function Scene() {
  return (
    <g fontFamily={font.sans}>
      <rect width={${width}} height={${height}} fill={color.canvas} />
${jsx.map((one) => `      ${one}\n`).join('')}    </g>
  );
}
`;

/** Imports and what else goes above a scene, without what every scene begins with. */
function written(imports: Edit[]): string {
  const lines = imports.flatMap((one) => {
    if (one.op !== 'import') return [];
    const kits = one.from === '@kit' && ['color', 'font'].includes(one.name ?? '');
    if (kits && one.name === one.local) return [];
    const { from, name, local } = one;
    const what =
      name === undefined ? local : `{ ${name === local ? name : `${name} as ${local}`} }`;
    return [`import ${what} from '${from}';\n`];
  });
  const own = imports.flatMap((one) => (one.op === 'declare' ? [`\n${one.code}\n`] : []));
  return [...new Set(lines), ...own].join('');
}

export interface Added {
  /** What the code of the elements needs imported. */
  imports: Edit[];
  jsx: string[];
  /** The ids that are written in them. They are picked then, and one without gets the one it is given. */
  ids: (string | null)[];
  tracks?: Record<string, Track>;
  /** Files of rows that they draw. */
  rows?: Record<string, string>;
  /** Colors of its own that the clip gets with them. */
  colors?: Record<string, string>;
  /** Where they go. Left out, on top of everything. */
  inside?: { parent: string; index: number };
}

const addColors = (doc: Y.Doc, clip: Clip, colors: Record<string, string> = {}) => {
  if (Object.keys(colors).length) setClip(doc, { colors: { ...clip.colors, ...colors } });
};

/** Put elements into a scene in one step, and pick them. False when the scene cannot take them. */
export async function addTo(editor: Editor, scene: string, what: Added): Promise<boolean> {
  editor.pause();
  await editor.nudges.rest();
  // It is shown once it is all there, or it would seem that nothing came.
  const lands = Math.max(
    0,
    // The parts of a group can come one by one.
    ...Object.values(what.tracks ?? {}).map(({ enter }) => (enter ? enter.at + enter.dur : 0)),
  );
  const showIt = () => editor.time < lands && editor.seek(lands);
  const write = (doc: Y.Doc) => {
    for (const [path, text] of Object.entries(what.rows ?? {})) addRows(doc, path, text);
    addColors(doc, editor.live, what.colors);
    for (const [id, track] of Object.entries(what.tracks ?? {})) setTrack(doc, scene, id, track);
  };
  const here = () => editor.getState().scene === scene;
  if (editor.live.code[scene] === undefined) {
    const source = plainScene(editor.live, what.jsx, what.imports);
    editor.change((doc) => {
      setCode(doc, scene, source);
      write(doc);
    });
    const ids = what.ids.filter((id) => id !== null);
    if (here()) {
      editor.pickMade(ids, { source });
      showIt();
    }
    return true;
  }
  await editor.caughtUp(scene);
  const holder = holderOf(editor.elementsOf(scene));
  const inside = what.inside ?? (holder && { parent: holder.id, index: holder.count });
  if (!inside) {
    editor.say('This scene has no place for something new. Ask the AI to put it in.');
    return false;
  }
  const inserts = what.jsx.map((jsx, i): Edit => ({
    op: 'insert',
    parent: inside.parent,
    index: inside.index + i,
    jsx,
  }));
  const edits = [...what.imports, ...inserts];
  const edited = await editor.edit(scene, edits, write);
  if (edited && here()) {
    const made = edited.created.slice(what.imports.length);
    editor.pickMade(
      what.ids.flatMap((id, i) => id ?? made[i] ?? []),
      edited,
    );
    showIt();
  }
  return edited !== null;
}

/** An id that nothing of the scene has. */
export function freshIn(editor: Editor, scene: string, name: string): string {
  const { clip } = editor.getState();
  const tracks = clip.timelines[scene]?.tracks ?? {};
  const source = clip.code[scene] ?? '';
  return freshId(name, (id) => id in tracks || source.includes(`"${id}"`));
}

/** The scene in sight, or a new one when there is none yet. */
function sceneFor(editor: Editor): string {
  const { scene } = editor.getState();
  editor.view('scenes');
  return scene ?? editor.addScene();
}

/** The kit's colors, by a name of their own where the scene uses `color` for something else. */
export function withKit(
  source: string | undefined,
  jsx: string,
): { imports: Edit[]; jsx: string[] } {
  const kit = /import\s*\{[^}]*\bcolor\b(?!\s+as\b)[^}]*\}\s*from\s*['"]@kit['"]/;
  const own = source === undefined || kit.test(source) || !/\bcolor\b/.test(source);
  const local = own ? 'color' : 'kitColor';
  return {
    imports: [{ op: 'import', from: '@kit', name: 'color', local }],
    jsx: [own ? jsx : jsx.replaceAll('={color.', `={${local}.`)],
  };
}

export const TEXTS = ['heading', 'text'] as const;
export const SHAPES = ['box', 'rounded', 'circle', 'triangle', 'line', 'arrow'] as const;
export type Thing = (typeof TEXTS)[number] | (typeof SHAPES)[number];

/** About how far down the captions begin, in each of their places. */
const LINES = { top: 0.05, middle: 0.44, bottom: 0.84 };

/** What is on the scene, what is there at another time, and where the captions are. */
function inTheWay(editor: Editor, scene: string): { others: Rect[]; later: Rect[]; said?: Rect } {
  const { boxes, clip } = editor.getState();
  if (boxes.scene !== scene) return { others: [], later: [] };
  // A group is as large as what is in it, and is not in the way itself.
  const elements = editor.elementsOf(scene);
  const counts = (box: Box) => !fills(box) && !elements.some(({ parent }) => parent === box.id);
  const speaks = Object.values(clip.captions).some((cues) => cues?.some((c) => c.scene === scene));
  const usual = { x: 0.1, y: LINES[clip.captionLook.place ?? 'bottom'], width: 0.8, height: 0.12 };
  return {
    others: boxes.boxes.filter(counts),
    later: (boxes.unseen ?? []).filter(counts),
    said: boxes.caption ?? (speaks ? usual : undefined),
  };
}

/** The least part of the height in which a chart can be read. */
const LOW = 0.24;

/**
 * From where to where a chart of this width goes: where it would be with nothing there, or else in the
 * largest room above or below what is.
 */
export function bandFor(
  taken: Rect[],
  width: number,
  usual: { y: number; height: number },
): { y: number; height: number } {
  const [GAP, EDGE] = [0.04, 0.06];
  const across = { x: (1 - width) / 2, width };
  const over = taken.filter((box) => touches(box, { ...across, y: 0, height: 1 }));
  if (!over.some((box) => touches(box, { ...across, ...usual }))) return usual;
  let [from, best] = [EDGE, { y: 0, height: 0 }];
  for (const box of [...over, { y: 1 - EDGE + GAP, height: 0 }].sort((a, b) => a.y - b.y)) {
    const height = box.y - GAP - from;
    if (height > best.height) best = { y: from, height };
    from = Math.max(from, box.y + box.height + GAP);
  }
  if (best.height < LOW) return usual;
  const height = Math.min(best.height, usual.height);
  return { y: best.y, height };
}

/** How far from the middle a new thing goes, so that it does not land on what is there. */
function clear(
  editor: Editor,
  scene: string,
  size: { width: number; height: number },
  /** Whether it may go to the side where nothing is free above or below. */
  aside = false,
): Point {
  const { boxes, clip } = editor.getState();
  if (boxes.scene !== scene) return { x: 0, y: 0 };
  const [width, height] = [size.width / clip.width, size.height / clip.height];
  const { others, later, said } = inTheWay(editor, scene);
  const free = (others: Rect[]) => (by: Point) => {
    const at = { x: 0.5 + by.x - width / 2, y: 0.5 + by.y - height / 2, width, height };
    const within = at.x >= 0.03 && at.x + width <= 0.97 && at.y >= 0.03 && at.y + height <= 0.97;
    return (within || !(by.x || by.y)) && !others.some((other) => touches(other, at));
  };
  // Below first, as one goes on writing.
  const places = [0, 0.12, 0.2, 0.28, 0.36, 0.4, -0.12, -0.2, -0.28, -0.36, -0.4];
  const [down, beside] = [[0], aside ? [0.15, 0.25, 0.33, -0.15, -0.25, -0.33] : []].map((all) =>
    all.flatMap((x) => places.map((y) => ({ x, y }))),
  );
  const nothing = free([...others, ...later, ...(said ? [said] : [])]);
  const by = down!.find(nothing) ?? beside!.find(nothing) ?? down!.find(free(others));
  return { x: Math.round((by?.x ?? 0) * clip.width), y: Math.round((by?.y ?? 0) * clip.height) };
}

const asCode = (words: string) => words.replace(/[{}<>&]/g, (c) => `&#${c.charCodeAt(0)};`);

/** The code of a new thing, in the middle of the frame. */
export function codeOf(
  thing: Thing,
  id: string,
  { width, height }: Pick<Clip, 'width' | 'height'>,
  words = '',
  /** How far from the middle. */
  by: Point = { x: 0, y: 0 },
) {
  const size = Math.min(width, height) / 1080;
  const n = (by: number) => Math.round(by * size);
  const [x, y] = [Math.round(width / 2) + by.x, Math.round(height / 2) + by.y];
  const at = `data-dc-id="${id}"`;
  /** Where the letters stand, for their middle to be at `y`. */
  const base = (letters: number) => y + n(letters * 0.35);
  switch (thing) {
    case 'heading':
      return `<text ${at} x={${x}} y={${base(96)}} fontSize={${n(96)}} fontWeight={600} textAnchor="middle" fill={color.text}>Heading</text>`;
    case 'text':
      return `<text ${at} x={${x}} y={${base(44)}} fontSize={${n(44)}} textAnchor="middle" fill={color.text}>${asCode(words || 'Text')}</text>`;
    case 'box':
    case 'rounded':
      return `<rect ${at} x={${x - n(240)}} y={${y - n(150)}} width={${n(480)}} height={${n(300)}}${thing === 'rounded' ? ` rx={${n(36)}}` : ''} fill={color.accent} />`;
    case 'circle':
      return `<ellipse ${at} cx={${x}} cy={${y}} rx={${n(160)}} ry={${n(160)}} fill={color.accent} />`;
    case 'triangle':
      return `<polygon ${at} points="${x},${y - n(160)} ${x + n(185)},${y + n(160)} ${x - n(185)},${y + n(160)}" fill={color.accent} />`;
    case 'line':
      return `<line ${at} x1={${x - n(260)}} y1={${y}} x2={${x + n(260)}} y2={${y}} stroke={color.text} strokeWidth={${n(8)}} strokeLinecap="round" />`;
    case 'arrow':
      return `<path ${at} d="M ${x - n(260)} ${y} H ${x + n(260)} M ${x + n(200)} ${y - n(60)} L ${x + n(260)} ${y} L ${x + n(200)} ${y + n(60)}" fill="none" stroke={color.text} strokeWidth={${n(8)}} strokeLinecap="round" strokeLinejoin="round" />`;
  }
}

/** About how large each is, of the shorter side of the frame. */
const EXTENTS: Record<Thing, [width: number, height: number]> = {
  heading: [0.6, 0.12],
  text: [0.3, 0.06],
  box: [0.45, 0.28],
  rounded: [0.45, 0.28],
  circle: [0.3, 0.3],
  triangle: [0.35, 0.3],
  line: [0.5, 0.02],
  arrow: [0.5, 0.12],
};

/** New things come in softly at the start, as most things do. */
const ARRIVES: Track = { enter: { at: 0, dur: 0.5, preset: 'fade' } };

/** Whether the person types over it as soon as it is there. */
export const isText = (thing: Thing) => thing === 'heading' || thing === 'text';

export async function insert(editor: Editor, thing: Thing) {
  const scene = sceneFor(editor);
  const id = freshIn(editor, scene, thing);
  const least = Math.min(editor.live.width, editor.live.height);
  const [wide, high] = EXTENTS[thing];
  const by = clear(editor, scene, { width: wide * least, height: high * least }, true);
  const text = isText(thing);
  const stop = text ? editor.expectWords() : undefined;
  let added = false;
  try {
    added = await addTo(editor, scene, {
      ...withKit(editor.live.code[scene], codeOf(thing, id, editor.live, undefined, by)),
      ids: [id],
      tracks: { [id]: ARRIVES },
    });
  } finally {
    if (!added) stop?.();
  }
  if (added && text) await editor.typeOnceThere(id);
}

/** The rows that a new chart comes with. The engine knows them too, since they are made up. */
export const CHARTS: [name: string, title: string, rows: string][] = [
  ['BarChart', 'Bars', starters.months],
  ['LineChart', 'Lines', starters.months],
  ['AreaChart', 'Area', starters.months],
  ['Donut', 'Ring', starters.parts],
  ['Waterfall', 'Steps', starters.steps],
  ['DataTable', 'Table', starters.months],
  ['CountUp', 'Number', starters.number],
];

/** The kinds that show the same rows, one of which can become another. */
export const KINDS_OF_CHART = CHARTS.slice(0, 5).map(([name, title]): [string, string] => [
  name,
  title,
]);
/** Draw the rows of a chart as another kind, in its place, with its timing. */
export async function drawnAs(editor: Editor, element: Element, name: string) {
  const { scene } = editor.getState();
  if (scene === null || element.parent === undefined || name === element.name) return;
  const beside = editor.elementsOf(scene).filter((e) => e.parent === element.parent && e.direct);
  // Also what only the old kind takes, so that it is there when the person comes back to it.
  const props = Object.entries(element.props)
    .filter(([prop]) => prop !== 'data-dc-id')
    .map(([prop, own]) => `${prop}={${'code' in own ? own.code : JSON.stringify(own.value)}}`);
  await editor.editPicked([
    { op: 'import', from: '@chart', name, local: name },
    { op: 'remove', id: element.id },
    {
      op: 'insert',
      parent: element.parent,
      index: beside.findIndex(({ id }) => id === element.id),
      jsx: `<${name} data-dc-id="${element.id}" ${props.join(' ')} />`,
    },
  ]);
  editor.select([element.id]);
}

/** A chart with rows of its own, which are made up until the person types theirs. */
export async function insertChart(editor: Editor, name: string) {
  const [, title, rows] = CHARTS.find(([chart]) => chart === name)!;
  const scene = sceneFor(editor);
  const { width, height } = editor.live;
  const id = freshIn(
    editor,
    scene,
    title === 'Number' ? 'number' : `${title.replace(/s$/, '')} chart`,
  );
  const file = freshId(id, (n) => editor.live.rows[`data/${n}.csv`] !== undefined);
  const number = Math.round(Math.min(width, height) / 4.5);
  const under = clear(editor, scene, { width: number * 2, height: number }).y;
  // Beside other things it is smaller, so that it does not cover them all.
  const alone = editor.elementsOf(scene).filter((e) => e.pinned).length < 2;
  const part = alone ? 5 / 6 : 0.5;
  const { others, later, said } = inTheWay(editor, scene);
  const at = bandFor(
    [...others, ...later, ...(said ? [said] : [])],
    part,
    alone ? { y: 0.28, height: 0.6 } : { y: 0.35, height: 0.4 },
  );
  const wide = width * part;
  const letters = at.height > 0.45 ? 36 : 26;
  const place =
    name === 'CountUp'
      ? `x={${Math.round(width / 2)}} y={${Math.round(height * 0.55) + under}} size={${number}}`
      : `x={${Math.round((width - wide) / 2)}} y={${Math.round(height * at.y)}} width={${Math.round(wide)}} height={${Math.round(height * at.height)}} size={${letters}}`;
  const added = await addTo(editor, scene, {
    imports: [{ op: 'import', from: '@chart', name, local: name }],
    jsx: [`<${name} data-dc-id="${id}" rows="${file}.csv" ${place} />`],
    ids: [id],
    tracks: { [id]: { enter: { at: 0, dur: 1, preset: 'build' } } },
    rows: { [`data/${file}.csv`]: rows },
  });
  if (added) editor.say('These numbers are made up. Choose Edit numbers to type yours.');
}

/** More than this does not fit on a frame that people can read. */
const MOST = 1200;
let pen: CanvasRenderingContext2D | null = null;

/** Words that were pasted, as lines that fit the frame: as large as other text where there is room. */
export function pastedText(
  id: string,
  text: string,
  { width, height }: Pick<Clip, 'width' | 'height'>,
  /** How far under the middle there is room for this much, in pixels. */
  clear: (needs: { width: number; height: number }) => number = () => 0,
  wide = (words: string, size: number) => {
    // The kit's own letters are only in the preview. These are about as wide.
    pen ??= document.createElement('canvas').getContext('2d')!;
    pen.font = `${size}px ${getComputedStyle(document.body).fontFamily}`;
    return pen.measureText(words).width;
  },
) {
  const unit = Math.min(width, height) / 1080;
  const room = Math.round(width * 0.8);
  let size = 0;
  let lines: string[] = [];
  let soft: boolean[] = [];
  for (const of of [44, 38, 32, 28]) {
    size = Math.round(of * unit);
    const all = wrapped(text, room, (words) => wide(words, size));
    lines = all.split(/[\n\v]/);
    soft = [...all].filter((c) => c === '\n' || c === SOFT).map((c) => c === SOFT);
    const fits = lines.every((line) => wide(line, size) <= room * 1.1);
    if (fits && lines.length * LEADING * size <= height * 0.8) break;
  }
  // A word that is still wider than the frame, such as an address, gets smaller letters.
  const over = Math.max(...lines.map((line) => wide(line, size))) / (room * 1.1);
  if (over > 1) size = Math.max(12, Math.floor(size / over));
  const most = Math.floor((height * 0.9) / (LEADING * size));
  const cut = lines.length > most;
  lines = lines.slice(0, most);
  soft = soft.slice(0, most - 1);
  const long = soft.includes(true);
  // A paragraph is read from its left side. A few short lines stand in the middle.
  const left = lines.length > 3;
  const widest = Math.max(...lines.map((line) => wide(line, size)));
  const x = Math.round(left ? (width - (long ? room : widest)) / 2 : width / 2);
  const by = clear({ width: long ? room : widest, height: lines.length * LEADING * size });
  const y = Math.round(height / 2 + by - ((lines.length - 1) * LEADING * size) / 2);
  const [first, ...others] = lines.map((line) => asCode(line.trim()) || '\u00a0');
  const code = [
    `<text data-dc-id="${id}" x={${x}} y={${y}} fontSize={${size}}`,
    left ? '' : ' textAnchor="middle"',
    ' fill={color.text}',
    long ? ` data-wrap={${room}}` : '',
    `>${first}`,
    ...others.map(
      (line, i) =>
        `<tspan x={${x}} dy="${LEADING}em"${soft[i] ? ' data-soft="true"' : ''}>${line}</tspan>`,
    ),
    '</text>',
  ].join('');
  return { code, cut };
}

/** Words that were copied somewhere else, as a text in the middle of the scene, with their lines. */
export async function insertWords(editor: Editor, words: string) {
  const whole = words
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const start = whole.slice(0, MOST);
  // Not in the middle of a word, where the text has spaces.
  const space = whole.length > MOST ? start.search(/\s\S*$/) : -1;
  const text = (space > MOST / 2 ? start.slice(0, space) : start).trim();
  if (!text) return;
  const scene = sceneFor(editor);
  const id = freshIn(editor, scene, 'text');
  const room = (needs: { width: number; height: number }) => clear(editor, scene, needs).y;
  const { code, cut } = pastedText(id, text, editor.live, room);
  const added = await addTo(editor, scene, {
    ...withKit(editor.live.code[scene], code),
    ids: [id],
    tracks: { [id]: ARRIVES },
  });
  if (added && (cut || whole.length > MOST))
    editor.say('That is more than a frame can hold, so this is only the beginning of it.');
}

/** Put a whole scene after the one in sight. */
export function addWhole(
  editor: Editor,
  what: {
    name: string;
    seconds: number;
    fields: object;
    code?: string;
    tracks: Record<string, Track>;
    rows: Record<string, string>;
    /** Colors of its own that the clip gets with it. */
    colors?: Record<string, string>;
    /** What is said, shown and heard in it. */
    said?: string;
    captions: Record<string, Caption[]>;
    audio: Cue[];
  },
) {
  const { scenes } = editor.live;
  const taken = new Set(scenes.map((s) => s.name));
  let { name } = what;
  for (let n = 1; taken.has(name); n++) name = `${what.name} copy${n > 1 ? ` ${n}` : ''}`;
  const id = freshSceneId(name, scenes);
  const here = scenes.findIndex((s) => s.id === editor.getState().scene);
  editor.change((doc, clip) => {
    addScene(doc, clip, here < 0 ? scenes.length : here + 1, {
      ...what.fields,
      id,
      name,
      seconds: what.seconds,
    });
    if (what.code !== undefined) setCode(doc, id, what.code);
    for (const [path, text] of Object.entries(what.rows)) addRows(doc, path, text);
    addColors(doc, clip, what.colors);
    for (const [element, track] of Object.entries(what.tracks)) setTrack(doc, id, element, track);
    for (const [language, cues] of Object.entries(what.captions)) {
      const mine = cues.map((cue) => ({ ...cue, scene: id }));
      if (mine.length) setCaptions(doc, language, [...(clip.captions[language] ?? []), ...mine]);
    }
    const order = [...scenes.slice(0, here + 1), { id }, ...scenes.slice(here + 1)];
    if (what.said)
      setNarration(
        doc,
        id,
        what.said,
        order.map((s) => s.id),
      );
    const cues: Cue[] = [];
    for (const cue of what.audio)
      cues.push({ ...cue, id: freshCueId(cue.id.replace(/-\d+$/, ''), clip, cues), scene: id });
    if (cues.length) addCues(doc, clip, cues);
  });
  editor.goToScene(id);
}
