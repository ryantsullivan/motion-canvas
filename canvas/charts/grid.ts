// The numbers of a chart at this moment: every state it can show, on one set of names and series, and
// what is between two of them while it changes.
import { chart, color } from '@kit';
import { clamp, mix, useStates } from './build';
import {
  columnOf,
  numberIn,
  rowsOf,
  widthOf,
  wordsIn,
  writer,
  type Format,
  type Source,
} from './rows';
import { useValue } from '@motion';

/** What a chart reads. A state gives those that differ from the chart's own. */
export interface Reads {
  /** The file in the clip's `data/`, such as `days.csv`, or rows. */
  rows?: Source;
  /** The column with the names. The first one with words when missing. */
  label?: string;
  /** The column with the numbers, or several for several series. */
  value?: string | string[];
}

export interface ChartProps extends Reads {
  'data-dc-id'?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  /** The size of its words, in the pixels of the frame. */
  size?: number;
  /** The name, or the series, that the scene is about. */
  pick?: string | string[];
  /** What it changes between. `--state` on its track says which one shows, from 0. */
  states?: Reads[];
  /** The color of what it is about: of all its marks, of its first series, or of what is picked. */
  color?: string;
  /** Write numbers short, such as 1.2M. By itself from 100,000. */
  short?: boolean;
}

export interface Item {
  /** What tells it from every other one, also from one with the same name. */
  id: string;
  name: string;
  /** Which of the colors it has when each has its own: the same one in every state. */
  tint: number;
  /** Where it stands among the others, from 0. Between two places while it moves. */
  place: number;
  /** Whether it is there at all, from 0 to 1: a state can lack it. */
  there: number;
  /** A number for each series. */
  values: number[];
  /** The same, but a number that one of two states lacks is the other's, and does not come from 0. */
  held: number[];
  /** How far each has come in, from 0 to 1: a state can lack the row or the series. */
  grown: number[];
  /** Whether all of its numbers together are below 0, from 0 to 1 while that changes. */
  under: number;
  /** Whether the series has a number for it. */
  known: boolean[];
}

export interface Grid {
  items: Item[];
  series: string[];
  /** The names of the series to write at the ends of their lines. */
  said: string[];
  /** How much room each series takes, from 0 to 1: a state can lack the series. */
  room: number[];
  /** Whether there are several series, from 0 to 1 while it changes from one to more. */
  several: number;
  /** The series to name above the chart, and how much each naming is there: two while they change. */
  named: { series: string[]; there: number }[];
  /** The series of every state. */
  every: string[][];
  /** The names of every state, in the order of `all`. */
  names: string[][];
  /** The most items that a state has. */
  most: number;
  /** Every number of every state, which the scale has to have room for. A missing one is 0. */
  all: number[][][];
  /** The same with only the numbers that are there. */
  given: number[][][];
  format: Format;
  write: (value: number) => string;
  picked: (name: string) => boolean;
  /** Whether something is picked, so that the rest steps back. */
  picks: boolean;
  /** The color of one series, and of what is picked. */
  accent: string;
  /** The color of one of several. */
  tint: (n: number) => string;
}

interface State {
  names: string[];
  series: string[];
  values: Map<string, (number | null)[]>;
}

export const MAX_SERIES = 6;

function stateOf(reads: Reads) {
  const rows = rowsOf(reads.rows);
  const label = columnOf(rows, reads.label, 'text');
  const given = reads.value === undefined ? [undefined] : [reads.value].flat();
  const columns = given.map((name) => columnOf(rows, name, 'number', label.name));
  if (columns.length > MAX_SERIES)
    throw new Error(
      `A chart shows at most ${MAX_SERIES} series, and this one has ${columns.length}.`,
    );
  const state: State = { names: [], series: columns.map((c) => c.name), values: new Map() };
  for (const row of rows) {
    let name = wordsIn(row, label.name);
    // Two rows with one name are two bars.
    for (let n = 2; state.values.has(name); n++) name = `${wordsIn(row, label.name)}\u200b${n}`;
    state.names.push(name);
    state.values.set(
      name,
      columns.map((column) => numberIn(row, column.name)),
    );
  }
  return { state, format: columns[0]! };
}

const below = (values: (number | null)[] = []) =>
  Number(values.reduce<number>((sum, v) => sum + (v ?? 0), 0) < 0);

/** A name as it shows, without what tells it from another one like it. */
const shown = (name: string) => name.replace(/\u200b\d+$/, '');

/** A color for each name, so that no two that a state shows together have the same one. */
function tintsOf(states: State[]): Map<string, number> {
  const tints = new Map<string, number>();
  for (const name of states.flatMap((s) => s.names)) {
    if (tints.has(name)) continue;
    const beside = states.filter((s) => s.values.has(name)).flatMap((s) => s.names);
    const taken = new Set(beside.map((other) => tints.get(other)));
    let tint = 0;
    while (taken.has(tint)) tint++;
    tints.set(name, tint);
  }
  return tints;
}

/** What is picked now: `--pick` on the track moves it, and the prop says it otherwise. */
export function usePick(id: string, pick: string | string[] | undefined): string[] {
  const now = useValue(id, '--pick', '');
  return now ? [now] : [pick ?? []].flat();
}

export function useGrid(id: string, props: ChartProps): Grid {
  const { rows, label, value } = props;
  const reads = props.states?.length ? props.states : [{}];
  const read = reads.map((own) => stateOf({ rows, label, value, ...own }));
  const states = read.map(({ state }) => state);
  const [from, to, far] = useStates(id, states.length);
  const [a, b] = [states[from]!, states[to]!];
  const count = Math.max(...states.map((s) => s.series.length));
  const tints = tintsOf(states);
  // With more names than colors, those of one state still differ, though a name can change its own.
  const enough = Math.max(0, ...tints.values()) < chart.length;
  const items = [...new Set([...a.names, ...b.names])].map((name): Item => {
    const [i, j] = [a.names.indexOf(name), b.names.indexOf(name)];
    const [was, will] = [a.values.get(name), b.values.get(name)];
    const series = Array.from({ length: count }, (_, k) => k);
    const had = (k: number) => Number(i >= 0 && k < a.series.length);
    const has = (k: number) => Number(j >= 0 && k < b.series.length);
    return {
      id: name,
      name: shown(name),
      tint: enough ? tints.get(name)! : i >= 0 && far < 1 ? i : j,
      place: mix(i < 0 ? j : i, j < 0 ? i : j, far),
      there: mix(Number(i >= 0), Number(j >= 0), far),
      values: series.map((k) => mix(was?.[k] ?? 0, will?.[k] ?? 0, far)),
      held: series.map((k) => mix(was?.[k] ?? will?.[k] ?? 0, will?.[k] ?? was?.[k] ?? 0, far)),
      grown: series.map((k) => mix(had(k), has(k), far)),
      under: mix(below(was ?? will), below(will ?? was), far),
      known: series.map((k) => (far < 1 && was?.[k] != null) || (far > 0 && will?.[k] != null)),
    };
  });
  const all = states.map((s) => s.names.map((name) => s.values.get(name)!.map((v) => v ?? 0)));
  const given = states.map((s) =>
    s.names.map((name) => s.values.get(name)!.filter((v) => v !== null)),
  );
  const pick = usePick(id, props.pick);
  const room = Array.from({ length: count }, (_, k) =>
    mix(Number(k < a.series.length), Number(k < b.series.length), far),
  );
  // Those that are on their way out are still drawn.
  const [near, other] = far > 0.5 ? [b, a] : [a, b];
  const leaving = far > 0 && far < 1 ? other.series.slice(near.series.length) : [];
  const same = a.series.join('\n') === b.series.join('\n');
  return {
    items: items.filter((item) => item.there > 0),
    series: [...near.series, ...leaving],
    // A name that has moved is only said once.
    said: [...near.series, ...leaving.map((name) => (near.series.includes(name) ? '' : name))],
    room,
    several: clamp(room.reduce((sum, part) => sum + part, 0) - 1),
    named: same
      ? [{ series: a.series, there: 1 }]
      : [
          { series: a.series, there: 1 - far },
          { series: b.series, there: far },
        ],
    every: states.map((s) => s.series),
    names: states.map((s) => s.names.map(shown)),
    most: Math.max(1, ...states.map((s) => s.names.length)),
    all,
    given,
    format: read[0]!.format,
    write: writer(read[0]!.format, all.flat(2), props.short),
    picked: (name) => pick.includes(name),
    picks: pick.length > 0,
    accent: props.color ?? accent(),
    tint: (n) => (n === 0 && props.color) || seriesColor(n),
  };
}

/** What steps back when something else is picked. */
export const quiet = () => color.chartSeq2 ?? color.borderStrong ?? '#b0b8c2';
export const ink = () => color.text ?? '#15191e';
export const soft = () => color.textMuted ?? '#4d5762';
export const rule = () => color.border ?? '#e0e4e9';
export const paper = () => color.canvas ?? '#ffffff';
export const accent = () => color.accent ?? '#2456c7';
export const seriesColor = (n: number) => chart[n % chart.length] ?? accent();

/** The color of one mark: by series when there are several, or else by whether it is picked. */
export function paint(grid: Grid, item: string, series: number): { fill: string; opacity: number } {
  const lit = grid.picked(item) || grid.picked(grid.series[series] ?? '');
  const back = grid.picks && !lit;
  return {
    fill: blend(back ? quiet() : grid.accent, grid.tint(series), grid.several),
    opacity: mix(1, back ? 0.35 : 1, grid.several),
  };
}

/** A color on its way to another one. */
export function blend(from: string, to: string, far: number): string {
  if (far <= 0 || far >= 1 || from === to) return far >= 1 ? to : from;
  const read = (hex: string) => [1, 3, 5].map((n) => parseInt(hex.slice(n, n + 2), 16));
  const [a, b] = [read(from), read(to)];
  const mixed = a.map((v, n) => Math.round(mix(v, b[n]!, far)));
  if (mixed.some(Number.isNaN)) return far > 0.5 ? to : from;
  return `#${mixed.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

const light = (hex: string): number => {
  const parts = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})/i.exec(hex)?.slice(1) ?? ['0', '0', '0'];
  const [r, g, b] = parts.map((part) => {
    const c = parseInt(part, 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
/** White or near black, whichever is easier to read on a color. */
export const inkOn = (fill: string) => (light(fill) > 0.18 ? '#101418' : '#ffffff');

/** The names of the series in a row, as far as there is room, with a mark in the color of each. */
export function legendOf(series: string[], width: number, size: number) {
  let [x, line] = [0, 0];
  return series.map((name, n) => {
    const wide = size * 1.1 + widthOf(name, size);
    if (x > 0 && x + wide > width) [x, line] = [0, line + 1];
    const at = { name, n, x, y: line * size * 1.5 };
    x += wide + size * 1.2;
    return at;
  });
}
