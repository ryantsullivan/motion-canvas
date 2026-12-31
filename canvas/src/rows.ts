// The rows of a clip on the page: which scene reads which, and what the engine says of them. The engine
// reads the files, so a number is the same here as in the video.
import { ask, type Edit, type Element } from './studio';

export interface RowColumn {
  name: string;
  type: 'number' | 'text';
}

export interface RowsRead {
  /** The file, with the changes that were asked for. */
  text: string;
  columns: RowColumn[];
  /** Every cell as it is written. */
  cells: string[][];
  /** Where the rows were copied from. */
  source: { workbook: string; name: string; range: string; hash: string } | null;
  /** What the workbook has now, when that is not the same. */
  newer?: string;
  /** Why the workbook has them no longer. */
  lost?: string;
}

/**
 * The cells of what a spreadsheet, a web page or a file of rows puts on the clipboard. What comes from a
 * `table` has tabs between its cells, so that a comma there is part of a number.
 */
export function cellsOf(text: string, table = false): string[][] {
  const all = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  // A comma between quotes is part of a cell.
  const bare = all.replace(/(^|[,\t\n])"(?:[^"]|"")*"/g, '$1');
  const commas = bare.split('\n').map((line) => line.split(',').length);
  // A column of large numbers is one column, when a currency or decimals say that they are.
  const grouped =
    table ||
    all
      .split('\n')
      .every((line) =>
        /^(\p{Sc}\s?\d{1,3}(,\d{3})+(\.\d+)?|\d{1,3}(,\d{3})+\.\d+)$/u.test(line.trim()),
      );
  const even =
    !grouped && commas.length > 1 && commas[0]! > 1 && commas.every((n) => n === commas[0]);
  const by = all.includes('\t') ? '\t' : even ? ',' : '\n';
  const rows: string[][] = [['']];
  let quoted = false;
  for (let i = 0; i < all.length; i++) {
    const row = rows.at(-1)!;
    const c = all[i]!;
    if (quoted) {
      if (c !== '"') row[row.length - 1] += c;
      else if (all[i + 1] === '"') row[row.length - 1] += all[++i]!;
      else quoted = false;
    } else if (c === '"' && row.at(-1) === '') quoted = true;
    else if (c === '\n') rows.push(['']);
    else if (c === by) row.push('');
    else row[row.length - 1] += c;
  }
  return rows.map((row) => row.map((cell) => cell.trim()));
}

const numeric = (cell: string) => /^[^\p{L}]*\d[^\p{L}]*$/u.test(cell);
const quote = (cell: string) =>
  /[",\n]|^\s|\s$/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;

/**
 * The rows with cells pasted from one cell on, as a file. What comes with names for its columns takes the
 * place of everything when it is pasted into the first cell. `row` is null for the names of the columns.
 */
export function pasted(
  { columns, cells }: Pick<RowsRead, 'columns' | 'cells'>,
  row: number | null,
  column: number,
  given: string[][],
): string {
  const [head, ...rest] = given;
  const named =
    rest.length > 0 && !head!.some(numeric) && rest.some((cells) => cells.some(numeric));
  const file = (all: string[][]) => {
    const wide = Math.max(...all.map((line) => line.length));
    const lines = all.map((line) => Array.from({ length: wide }, (_, n) => quote(line[n] ?? '')));
    return `${lines.map((line) => line.join(',')).join('\n')}\n`;
  };
  if (named && column === 0 && !row) return file(given);
  const all = [columns.map(({ name }) => name), ...cells.map((line) => [...line])];
  given.forEach((line, r) => {
    const to = (all[(row === null ? 0 : row + 1) + r] ??= []);
    line.forEach((cell, c) => (to[column + c] = cell));
  });
  return file(all.map((line) => Array.from(line, (cell) => cell ?? '')));
}

export type RowChange =
  | { op: 'set'; row: number | null; column: number; text: string }
  | { op: 'addRow'; after: number | null }
  | { op: 'removeRow'; row: number };

/**
 * The same changes on rows that someone else has changed since: each goes to the row that has the name
 * of the one that was meant. Null when it cannot be told which row or column that is.
 */
export function onto(changes: RowChange[], was: RowsRead, now: RowsRead): RowChange[] | null {
  const name = (rows: RowsRead, row: number) => rows.cells[row]?.[0];
  const rowOf = (row: number): number | null => {
    const same = now.cells.length === was.cells.length;
    if (same && name(now, row) === name(was, row)) return row;
    const found = now.cells.flatMap((cells, n) => (cells[0] === name(was, row) ? [n] : []));
    // A name that several rows had does not say which one was meant.
    const only = was.cells.filter((cells) => cells[0] === name(was, row)).length === 1;
    if (found.length === 1) return only ? found[0]! : null;
    // It got another name, and the others are where they were.
    const others = was.cells.every((_, n) => n === row || name(now, n) === name(was, n));
    return same && others && found.length === 0 ? row : null;
  };
  const out: RowChange[] = [];
  for (const change of changes) {
    if (change.op === 'addRow') {
      const after = change.after === null ? null : rowOf(change.after);
      if (after === null && change.after !== null) return null;
      out.push({ op: 'addRow', after });
      continue;
    }
    const row = change.row === null ? null : rowOf(change.row);
    if (row === null && change.row !== null) return null;
    if (change.op === 'removeRow') out.push({ op: 'removeRow', row: row! });
    else {
      const column = now.columns.findIndex((c) => c.name === was.columns[change.column]?.name);
      if (column < 0) return null;
      out.push({ ...change, row, column });
    }
  }
  return out;
}

/** Something to look at before the clip is shown. */
export interface Finding {
  kind:
    | 'number'
    | 'chart'
    | 'rows'
    | 'template'
    | 'pace'
    | 'still'
    | 'slow'
    | 'words'
    | 'letters'
    | 'color'
    | 'clock'
    | 'scene'
    | 'problem';
  /** The number that no row has, as it is written. */
  number?: string;
  scene?: string;
  element?: string;
  at?: number;
  message: string;
}

export const readRows = (file: string, text: string, changes: RowChange[] = []) =>
  ask<RowsRead>('/api/motion/rows', { file, text, changes });
/** The kinds that are only known once the scenes are drawn. */
export const DRAWN = new Set<Finding['kind']>([
  'words',
  'letters',
  'color',
  'clock',
  'still',
  'slow',
  'scene',
]);

/** What needs a look. With `drawn`, also what only shows once the scenes are drawn, which can take a while. */
export const findings = (path: string, drawn = false) =>
  ask<Finding[]>(
    `/api/motion/findings?${new URLSearchParams({ path, ...(drawn && { drawn: 'true' }) }).toString()}`,
  );

/** What a scene's code is drawn with: the rows it names and the drawings it shares with other scenes. */
export const usedBy = (
  source: string,
  { rows, parts }: { rows: Record<string, string>; parts: Record<string, string> },
) => named(source, { ...rows, ...parts });

/** The files that a scene's code names, as `data` in `crates/motion-canvas/src/data.rs` does. */
export function named(source: string, rows: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(rows).filter(([path]) => {
      const shared = /^parts\/(.*)\.tsx$/.exec(path)?.[1];
      const name = shared ? `parts/${shared}` : path.slice(path.indexOf('/') + 1);
      return new RegExp(`["'\`/]${name.replace(/[.]/g, '\\.')}["'\`]`).test(source);
    }),
  );
}

/** The diagrams that a scene's code names, each with what tells one file from another. */
export function drawingsIn(source: string, all: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(all).filter(([name]) => source.includes(name)));
}

/** The files that a chart reads, its states included. */
export function filesOf(element: Element | undefined): string[] {
  const value = (name: string) => {
    const prop = element?.props[name];
    return prop && 'value' in prop ? prop.value : undefined;
  };
  const states = value('states');
  const own = (Array.isArray(states) ? states : []).map((s) => (s as { rows?: unknown }).rows);
  const all = [value('rows'), ...own].filter((name) => typeof name === 'string');
  return [...new Set(all)];
}

/**
 * What keeps the charts of a scene on their columns once those of `file` have other names. One whose
 * column is gone reads the first that fits.
 */
export function columnEdits(
  elements: Element[],
  file: string,
  names: Map<string, string | null>,
): Edit[] {
  const now = (value: unknown): unknown => {
    if (Array.isArray(value)) {
      const kept = value.map(now).filter((one) => one !== null);
      return kept.length ? kept : null;
    }
    return typeof value === 'string' && names.has(value) ? names.get(value) : value;
  };
  return elements.filter(isChart).flatMap(({ id, props }) => {
    const plain = (name: string) => {
      const prop = props[name];
      return prop && 'value' in prop ? prop.value : undefined;
    };
    const about = plain('rows') === file ? ['label', 'value', 'pick'] : [];
    const edits = about.flatMap((name): Edit[] => {
      const value = plain(name);
      const next = now(value);
      return value === undefined || JSON.stringify(next) === JSON.stringify(value)
        ? []
        : [{ op: 'setProp', id, name, value: next }];
    });
    const states = plain('states');
    if (!Array.isArray(states)) return edits;
    const next = states.map((state: Record<string, unknown>) => {
      if ((state.rows ?? plain('rows')) !== file) return state;
      return Object.fromEntries(
        Object.entries(state).flatMap(([name, value]) => {
          const to = ['label', 'value', 'pick'].includes(name) ? now(value) : value;
          return to === null ? [] : [[name, to]];
        }),
      );
    });
    if (JSON.stringify(next) !== JSON.stringify(states))
      edits.push({ op: 'setProp', id, name: 'states', value: next });
    return edits;
  });
}

/** What each column that got another name is called now, or null when nothing new is in its place. */
export const renamed = (was: string[], now: string[]) =>
  new Map(
    was.flatMap((name, i) => {
      if (now.includes(name)) return [];
      const to = now[i];
      // A column that only moved there is not this one.
      return [[name, to === undefined || was.includes(to) ? null : to] as const];
    }),
  );

const CHARTS = /^(BarChart|LineChart|AreaChart|Waterfall|Donut|CountUp|DataTable|ValueStrip)$/;
export const isChart = (element: Element | undefined) => CHARTS.test(element?.name ?? '');
/** Whether it comes part by part, by the preset `build`. */
export const builds = (element: Element | undefined) =>
  isChart(element) || element?.name === 'Diagram';
