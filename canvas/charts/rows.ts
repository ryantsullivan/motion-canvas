// Rows as charts read them, and how their numbers are written.
import { tables } from '@data';

export type Cell = number | string | boolean | null;
export type Row = Record<string, Cell>;

/** How the numbers of a column are written, as its file writes them. */
export interface Format {
  prefix?: string;
  suffix?: string;
  decimals?: number;
  /** What a value is multiplied by, for a share such as 0.25 that is written as 25%. */
  times?: number;
  /** A workbook writes it without anything between the thousands, such as an order number. */
  plain?: boolean;
}

export interface Column extends Format {
  name: string;
  type: 'number' | 'text';
}

/** The rows of a file, with what is known of its columns. */
export type Rows = readonly Row[] & {
  readonly columns?: readonly Column[];
  /** How single numbers are written, where a column mixes several ways. The same shape as the rows. */
  readonly formats?: readonly (Record<string, Format> | null)[];
};

/** Rows, or the name of the file in the clip's `data/` that has them. */
export type Source = string | Rows;

const list = (names: readonly string[]) => names.map((name) => `"${name}"`).join(', ') || 'none';

export function rowsOf(source: Source | undefined): Rows {
  if (typeof source !== 'string') {
    if (source) return source;
    throw new Error('A chart needs `rows`: the name of a file in the clip’s data folder.');
  }
  if (Object.hasOwn(tables, source)) return tables[source] as Rows;
  throw new Error(`There are no rows "${source}" in the clip’s data folder.`);
}

export function columnsOf(rows: Rows): readonly Column[] {
  if (rows.columns) return rows.columns;
  const names = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  return names.map((name) => ({
    name,
    type: rows.some((row) => typeof row[name] === 'number') ? 'number' : 'text',
  }));
}

/**
 * The column of that name, or the first of its type when none is named. `other` is the column that is
 * used already: rows whose names are numbers have a second column with the values.
 */
export function columnOf(
  rows: Rows,
  name: string | undefined,
  type: Column['type'],
  other?: string,
): Column {
  const columns = columnsOf(rows);
  const found =
    name === undefined
      ? (columns.find((column) => column.type === type && column.name !== other) ??
        columns.find((column) => column.name !== other) ??
        columns[0])
      : columns.find((column) => column.name === name);
  if (found) return found;
  const all = list(columns.map((column) => column.name));
  throw new Error(`The rows have no column "${name ?? ''}". They have ${all}.`);
}

export const numberIn = (row: Row | undefined, column: string): number | null => {
  const value = row?.[column];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
};

export const wordsIn = (row: Row, column: string): string => {
  const value = row[column];
  return value === null || value === undefined ? '' : String(value);
};

/**
 * The rows with their columns turned into rows: the first column gives the new names. A table with a
 * year in each column becomes one with a year in each row.
 */
export function turned(source: Source, as = 'name'): Rows {
  const rows = rowsOf(source);
  const [head, ...rest] = columnsOf(rows);
  if (!head) return rows;
  const names = rows.map((row) => wordsIn(row, head.name));
  const out: Row[] = rest.map((column) => ({
    [as]: column.name,
    ...Object.fromEntries(rows.map((row, i) => [names[i]!, row[column.name] ?? null])),
  }));
  const columns: Column[] = [
    { name: as, type: 'text' },
    ...rows.map((row, i): Column => {
      const numeric = rest.filter((column) => typeof row[column.name] === 'number');
      const formats = numeric.map((column) => rows.formats?.[i]?.[column.name] ?? column);
      const numbers = numeric.length > 0;
      // Enough decimals for all of them, or as many as they need when one does not say.
      const places = formats.map((format) => format.decimals);
      const decimals = places.every((n) => n !== undefined) ? Math.max(...places) : undefined;
      const own = numbers ? { ...formats[0], decimals } : {};
      return { ...own, name: names[i]!, type: numbers ? 'number' : 'text' };
    }),
  ];
  return Object.assign(out, { columns });
}

/** The decimals that a number needs, at most `most`. */
export function decimalsOf(value: number, most = 2): number {
  for (let d = 0; d < most; d++) {
    const scaled = value * 10 ** d;
    if (Math.abs(Math.round(scaled) - scaled) < 1e-9 * Math.max(1, Math.abs(scaled))) return d;
  }
  return most;
}

const grouped = (value: number, decimals: number) => {
  // A half goes up, also where it is not exact: 0.95 is a little less in binary.
  const [whole = '0', part] = (value * (1 + 1e-12)).toFixed(decimals).split('.');
  const parts = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return part ? `${parts}.${part}` : parts;
};

const SHORT: [number, string][] = [
  [1e12, 'T'],
  [1e9, 'B'],
  [1e6, 'M'],
  [1e3, 'K'],
];

/**
 * How to write the numbers of one chart: all in the same way, so that one that counts up does not
 * change its form on the way.
 */
export function writer(
  format: Format,
  values: readonly number[],
  short?: boolean,
  /** Nothing between the thousands. */
  plain = false,
) {
  const times = format.times ?? 1;
  const all = values.map((value) => Math.abs(value * times));
  const most = Math.max(0, ...all);
  const [size, letter] = ((short ?? most >= 1e5) && SHORT.find(([size]) => most >= size)) || [
    1,
    '',
  ];
  // One below the unit, such as 0.95M, would lose too much with one decimal.
  const places = size === 1 || all.some((value) => value > 0 && value < size) ? 2 : 1;
  const needed = Math.max(0, ...all.map((value) => decimalsOf(value / size, places)));
  const decimals = size === 1 ? (format.decimals ?? needed) : needed;
  return (value: number): string => {
    const digits = grouped(Math.abs((value * times) / size), decimals);
    const body = plain ? digits.replaceAll(',', '') : digits;
    const minus = value < 0 && /[1-9]/.test(body) ? '−' : '';
    return `${minus}${format.prefix ?? ''}${body}${letter}${format.suffix ?? ''}`;
  };
}

/** About how wide a text is, in parts of its size. A scene cannot measure letters. */
export function widthOf(text: string, size: number, bold = false): number {
  let wide = 0;
  for (const c of text) {
    if ("iljtfrI.,:;'|!()[] ".includes(c)) wide += 0.31;
    else if ('mwMW%@—'.includes(c)) wide += 0.88;
    else if (/[A-Z&$€£]/.test(c)) wide += 0.68;
    else if (/[\d]/.test(c)) wide += 0.6;
    else if (c.codePointAt(0)! > 0x2e80) wide += 1;
    else wide += 0.56;
  }
  return wide * size * (bold ? 1.05 : 1);
}

/** Break words into lines of a width, at most `most` of them, the last cut short when it has to be. */
export function broken(text: string, width: number, size: number, most = 2): string[] {
  const lines: string[] = [];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const last = lines.at(-1);
    if (last !== undefined && widthOf(`${last} ${word}`, size) <= width)
      lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  const kept =
    lines.length > most ? [...lines.slice(0, most - 1), lines.slice(most - 1).join(' ')] : lines;
  return kept.map((line) => cut(line, width, size));
}

export function cut(text: string, width: number, size: number): string {
  if (widthOf(text, size) <= width) return text;
  const letters = [...text];
  while (letters.length > 1 && widthOf(`${letters.join('')}…`, size) > width) letters.pop();
  return `${letters.join('').trimEnd()}…`;
}

/** Round values for an axis, about `count` of them, that reach from `low` to `high` or past them. */
export function ticks(low: number, high: number, count: number): number[] {
  if (!(high > low)) high = low + 1;
  const rough = (high - low) / Math.max(1, count);
  const size = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((n) => n * size).find((step) => step >= rough * 0.999) ?? rough;
  const [from, to] = [Math.floor(low / step + 1e-9), Math.ceil(high / step - 1e-9)];
  return Array.from({ length: Math.min(50, to - from) + 1 }, (_, i) =>
    Number(((from + i) * step).toPrecision(12)),
  );
}

/** A length in the drawing, short enough to read and the same in every JavaScript engine. */
export const r = (n: number) => Math.round(n * 100) / 100 + 0;
