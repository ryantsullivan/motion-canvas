// Numbers as words: one that counts up, a row of them, and a table.
import { font } from '@kit';
import { clamp, mix, useBuild, useStates } from './build';
import { accent, ink, rule, soft, usePick, type ChartProps } from './grid';
import { areaOf, Whole, Words } from './parts';
import {
  columnOf,
  columnsOf,
  cut,
  numberIn,
  r,
  rowsOf,
  widthOf,
  wordsIn,
  writer,
  type Column,
  type Format,
  type Row,
  type Rows,
  type Source,
} from './rows';

/** The row that a name or a place stands for. `last` is the last one, and `total` all together. */
function rowAt(rows: Rows, at: string | number, label?: string): { row: Row; n: number } {
  const names = columnOf(rows, label, 'text');
  const n =
    typeof at === 'number'
      ? at < 0
        ? rows.length + at
        : at
      : (() => {
          const found = rows.findIndex((row) => wordsIn(row, names.name) === at);
          return found < 0 && at === 'last' ? rows.length - 1 : found;
        })();
  const row = rows[n];
  if (!row) throw new Error(`The rows have no row "${at}".`);
  return { row, n };
}

/** How a number is written: as its own cell is, or else as its column is. */
const formatAt = (rows: Rows, n: number, column: Column) =>
  rows.formats?.[n]?.[column.name] ?? column;

function readOne(source: Source | undefined, at: string | number, value?: string, label?: string) {
  const rows = rowsOf(source);
  // The column with the names holds no value.
  // A row alone needs no name, and of several the names say which is which, as on a chart.
  const place = typeof at === 'number' || at === 'last' || at === 'total';
  const names =
    label ?? (!place || rows.length > 1 ? columnOf(rows, label, 'text').name : undefined);
  const column = columnOf(rows, value, 'number', names);
  if (at === 'total' && !rows.some((row) => Object.values(row).includes('total'))) {
    const all = rows.map((row) => numberIn(row, column.name) ?? 0);
    return { number: Number(all.reduce((a, b) => a + b, 0).toPrecision(12)), format: column };
  }
  const { row, n } = rowAt(rows, at, label);
  const number = numberIn(row, column.name);
  if (number === null) throw new Error(`"${column.name}" has no number in the row "${at}".`);
  return { number, format: formatAt(rows, n, column) };
}

interface One {
  rows?: Source;
  label?: string;
  value?: string;
  /** The row: its name, its place from 0, `last`, or `total` for all of them together. */
  row?: string | number;
}

export interface CountUpProps extends One {
  'data-dc-id'?: string;
  x?: number;
  y?: number;
  size?: number;
  anchor?: 'start' | 'middle' | 'end';
  fill?: string;
  weight?: number;
  /** What it counts from. */
  from?: number;
  states?: One[];
  short?: boolean;
  /** Words before and after the number. */
  before?: string;
  after?: string;
}

/** One number from the rows, counting up: `<CountUp data-dc-id="now" rows="days.csv" row="October" />`. */
export function CountUp(props: CountUpProps) {
  const id = props['data-dc-id'] ?? 'count';
  const { part } = useBuild(id);
  const states = props.states?.length ? props.states : [{}];
  const read = states.map((own) => {
    const one = {
      rows: props.rows,
      label: props.label,
      value: props.value,
      row: props.row,
      ...own,
    };
    return readOne(one.rows, one.row ?? 0, one.value, one.label);
  });
  const [from, to, far] = useStates(id, states.length);
  const grown = part(0);
  const now = mix(read[from]!.number, read[to]!.number, far);
  const start = props.from ?? 0;
  const write = writer(
    read[0]!.format,
    read.map((one) => one.number),
    props.short,
  );
  return (
    <text
      data-dc-id={id}
      x={props.x ?? 960}
      y={props.y ?? 600}
      fontFamily={font.sans}
      fontSize={props.size ?? 240}
      fontWeight={props.weight ?? 600}
      textAnchor={props.anchor ?? 'middle'}
      fill={props.fill ?? ink()}
      opacity={grown < 0.999 ? r(clamp(grown * 6)) : undefined}
    >
      {props.before ?? ''}
      {write(mix(start, now, grown))}
      {props.after ?? ''}
    </text>
  );
}

export interface ValueStripProps extends Omit<ChartProps, 'value'> {
  /** The columns to show, one number each, from one row. Without it, one number for each row. */
  value?: string | string[];
  /** The row that the columns are read from. The last one when missing. */
  row?: string | number;
}

/** A few numbers beside each other, with what each one is under it. */
export function ValueStrip(props: ValueStripProps) {
  const area = areaOf({ height: 260, y: 410, ...props });
  const { part } = useBuild(area.id);
  const states = props.states?.length ? props.states : [{}];
  const [from, to, far] = useStates(area.id, states.length);
  const read = states.map((own) => {
    const {
      rows: source,
      label,
      value,
    } = { rows: props.rows, label: props.label, value: props.value, ...own };
    const rows = rowsOf(source);
    if (Array.isArray(value)) {
      const { row, n } = rowAt(rows, props.row ?? 'last', label);
      return value.map((name) => {
        const column = columnOf(rows, name, 'number');
        return { name, number: numberIn(row, column.name), format: formatAt(rows, n, column) };
      });
    }
    const names = columnOf(rows, label, 'text');
    const column = columnOf(rows, value, 'number', names.name);
    return rows.map((row, n) => ({
      name: wordsIn(row, names.name),
      number: numberIn(row, column.name),
      format: formatAt(rows, n, column),
    }));
  });
  const [a, b] = [read[from]!, read[to]!];
  const count = Math.max(...read.map((one) => one.length));
  const band = area.width / count;
  const picks = usePick(area.id, props.pick);
  const most = Math.max(0, ...read.flat().map((one) => Math.abs(one.number ?? 0)));
  // All of them short or none, since they are read side by side.
  const short = props.short ?? most >= 1e5;
  const said = Array.from({ length: count }, (_, n) => {
    const all = read.flatMap((one) => one[n]?.number ?? []);
    const write = writer((a[n] ?? b[n])?.format ?? {}, all, short);
    const longest = Math.max(0, ...all.map((v) => widthOf(write(v), 1, true)));
    return { write, longest };
  });
  // One size for every number, so that none looks more important for being short.
  const size = Math.min(
    area.height * 0.5,
    ...said.map((s) => (band * 0.84) / Math.max(1, s.longest)),
  );
  return (
    <Whole area={area}>
      {said.map(({ write }, n) => {
        const grown = part(n);
        const [was, will] = [a[n] ?? b[n], b[n] ?? a[n]];
        // A state can have fewer of them.
        const there = mix(Number(n < a.length), Number(n < b.length), far);
        if (!was || !will || grown <= 0 || there <= 0) return null;
        const left = area.x + n * band;
        const name = (far > 0.5 ? will : was).name;
        const number =
          was.number === null || will.number === null ? null : mix(was.number, will.number, far);
        return (
          <g key={n} opacity={r(clamp(grown * 3) * there)}>
            <line
              x1={r(left)}
              x2={r(left)}
              y1={r(area.y)}
              y2={r(area.y + area.height * clamp(grown))}
              stroke={picks.includes(name) ? (props.color ?? accent()) : rule()}
              strokeWidth={picks.includes(name) ? 6 : 3}
            />
            <Words
              x={left + band * 0.08}
              y={area.y + area.height * 0.52}
              size={r(size)}
              bold
              fill={picks.includes(name) ? (props.color ?? accent()) : ink()}
            >
              {number === null ? '–' : write(number * grown)}
            </Words>
            <Words
              x={left + band * 0.08}
              y={area.y + area.height * 0.52 + area.size * 1.6}
              fill={soft()}
            >
              {cut(name, band * 0.88, area.size)}
            </Words>
          </g>
        );
      })}
    </Whole>
  );
}

export interface DataTableProps extends Omit<ChartProps, 'value' | 'label'> {
  /** The columns to show, in their order. All of them when missing. */
  columns?: string[];
}

/** A number in a column of words is written as it is, such as a year, or as the workbook has that cell. */
function asWord(row: Row, column: string, number: number, own: Format | undefined, short: boolean) {
  const more = own && (own.prefix || own.suffix || own.times);
  if (!own || (!more && own.decimals === undefined)) return wordsIn(row, column);
  return writer(own, [number], short, own.plain && !more)(number);
}

/** The rows as a table that builds up line by line. `pick` marks lines by their first word. */
export function DataTable(props: DataTableProps) {
  const area = areaOf(props);
  const { part, ground } = useBuild(area.id);
  const states = props.states?.length ? props.states : [{}];
  const [from, to, far] = useStates(area.id, states.length);
  const read = states.map((own) => rowsOf(own.rows ?? props.rows));
  const [a, b] = [read[from]!, read[to]!];
  const columns = (props.columns ?? columnsOf(read[0]!).map((c) => c.name)).map((name) =>
    columnOf(read[0]!, name, 'text'),
  );
  const lines = Math.max(...read.map((rows) => rows.length));
  const tall = Math.min(area.height / (lines + 1), area.size * 2.4);
  const size = Math.min(area.size, tall * 0.56);
  const picks = usePick(area.id, props.pick);
  const first = columns[0]?.name ?? '';
  /** The row that a line shows now. A state can have fewer of them. */
  const shown = (n: number) => {
    const of = (far > 0.5 && b[n]) || !a[n] ? b : a;
    return of[n] && { of, row: of[n] };
  };
  const cells = columns.map((column) => {
    const all = read.flatMap((rows) => rows.flatMap((row) => numberIn(row, column.name) ?? []));
    const write = writer(column, all, props.short ?? false);
    // A number changes to the other state's step by step, and words halfway.
    const words = Array.from({ length: lines }, (_, n) => {
      const now = shown(n);
      if (!now) return '';
      const number = numberIn(now.row, column.name);
      const own = now.of.formats?.[n]?.[column.name];
      if (number === null) return wordsIn(now.row, column.name);
      if (column.type === 'text')
        return asWord(now.row, column.name, number, own, props.short ?? false);
      const [was, will] = [numberIn(a[n], column.name), numberIn(b[n], column.name)];
      return (own ? writer(own, [was ?? number, will ?? number], props.short ?? false) : write)(
        mix(was ?? number, will ?? number, far),
      );
    });
    // Room for what every state writes, so that no column moves while one changes to another.
    const every = read.flatMap((rows) =>
      rows.map((row, n) => {
        const number = numberIn(row, column.name);
        const own = rows.formats?.[n]?.[column.name];
        if (number === null) return wordsIn(row, column.name);
        if (column.type === 'text')
          return asWord(row, column.name, number, own, props.short ?? false);
        return (own ? writer(own, [number], props.short ?? false) : write)(number);
      }),
    );
    const need = Math.max(
      widthOf(column.name, size * 0.9),
      ...every.map((word) => widthOf(word, size, true)),
    );
    return { column, words, need: need + size * 1.4 };
  });
  const whole = cells.reduce((all, cell) => all + cell.need, 0);
  const stretch = area.width / whole;
  let left = area.x;
  const placed = cells.map((cell) => {
    const wide = cell.need * stretch;
    const at = { ...cell, left, wide };
    left += wide;
    return at;
  });
  const right = (type: Column['type']) => type === 'number';
  return (
    <Whole area={area}>
      {placed.map(({ column, left, wide }) => (
        <Words
          key={column.name}
          x={right(column.type) ? left + wide - size * 0.5 : left + size * 0.5}
          y={area.y + tall * 0.62}
          size={r(size * 0.9)}
          anchor={right(column.type) ? 'end' : 'start'}
          fill={soft()}
          opacity={ground}
        >
          {cut(column.name, wide - size, size * 0.9)}
        </Words>
      ))}
      <line
        x1={r(area.x)}
        x2={r(area.x + area.width * ground)}
        y1={r(area.y + tall)}
        y2={r(area.y + tall)}
        stroke={soft()}
        strokeWidth={3}
      />
      {Array.from({ length: lines }, (_, n) => {
        const there = clamp(part(n)) * mix(Number(n < a.length), Number(n < b.length), far);
        if (there <= 0) return null;
        const top = area.y + tall * (n + 1);
        const row = shown(n)?.row;
        const lit = Boolean(
          row && [wordsIn(row, first), placed[0]?.words[n] ?? ''].some((w) => picks.includes(w)),
        );
        return (
          <g key={n} opacity={r(there)}>
            {lit && (
              <rect
                x={r(area.x)}
                y={r(top + 2)}
                width={r(area.width)}
                height={r(tall - 4)}
                fill={props.color ?? accent()}
                opacity={0.12}
              />
            )}
            {placed.map(({ column, words, left, wide }) => (
              <Words
                key={column.name}
                x={right(column.type) ? left + wide - size * 0.5 : left + size * 0.5}
                y={top + tall / 2 + size * 0.36 + (1 - there) * tall * 0.3}
                size={r(size)}
                anchor={right(column.type) ? 'end' : 'start'}
                bold={lit}
              >
                {cut(words[n]!, wide - size * 0.6, size)}
              </Words>
            ))}
            <line
              x1={r(area.x)}
              x2={r(area.x + area.width)}
              y1={r(top + tall)}
              y2={r(top + tall)}
              stroke={rule()}
              strokeWidth={2}
            />
          </g>
        );
      })}
    </Whole>
  );
}
