// Bars, side by side, on top of each other or across, and the steps from one total to another.
import { clamp, useBuild, mix } from './build';
import {
  ink,
  inkOn,
  paint,
  quiet,
  rule,
  soft,
  useGrid,
  type ChartProps,
  type Grid,
  type Item,
} from './grid';
import { areaOf, barPath, Legend, legendHeight, Whole, Words, type Area } from './parts';
import { broken, columnOf, cut, r, rowsOf, ticks, widthOf, wordsIn } from './rows';
import { color } from '@kit';

export interface BarChartProps extends ChartProps {
  /** `up` for columns and `across` for bars from the left. By how long the names are when missing. */
  direction?: 'up' | 'across';
  /** Put the series on top of each other. */
  stacked?: boolean;
}

/** The space between two bars that would touch. */
const GAP = 4;

interface Mark {
  series: number;
  from: number;
  to: number;
  value: number;
}

const marksOf = (item: Item, stacked: boolean): Mark[] => {
  let [above, below] = [0, 0];
  return item.values.flatMap((value, series) => {
    if (!item.known[series]) return [];
    if (!stacked) return [{ series, from: 0, to: value, value }];
    const from = value < 0 ? below : above;
    if (value < 0) below += value;
    else above += value;
    return [{ series, from, to: from + value, value }];
  });
};

/** The total of a stack: over it, or under it when the total is below 0. */
const totalOf = (item: Item, marks: Mark[]) => {
  const ends = marks.map((mark) => mark.to);
  const to = mix(Math.max(0, ...ends), Math.min(0, ...ends), item.under);
  return { series: 0, value: marks.reduce((sum, mark) => sum + mark.value, 0), to };
};

/** Whether a number is written on the side of what is below 0, from 0 to 1. */
const underOf = (item: Item, mark: { to: number }, stacked: boolean) =>
  stacked ? item.under : Number(mark.to < 0);

/**
 * Where the bars of one row are beside each other, from the first one's start. The bar of a series that
 * a state lacks gets narrower with its number, so that none is ever over another.
 */
const beside = (grid: Grid, stacked: boolean, all: number) => {
  const room = stacked ? [1] : grid.room;
  const side = room.reduce((sum, part) => sum + part, 0);
  const thick = (all - GAP * (side - 1)) / side;
  const before = (n: number) => room.slice(0, n).reduce((sum, part) => sum + part, 0);
  return (series: number) =>
    stacked
      ? { from: 0, thick: all, there: 1 }
      : {
          from: before(series) * (thick + GAP),
          thick: thick * room[series]!,
          there: room[series]!,
        };
};

/** The least and the most that a chart of bars has to have room for. They always start at 0. */
const reach = (grid: Grid, stacked: boolean): [number, number] => {
  const ends = grid.all
    .flat()
    .flatMap((values) =>
      stacked
        ? [
            values.reduce((sum, v) => sum + Math.max(0, v), 0),
            values.reduce((sum, v) => sum + Math.min(0, v), 0),
          ]
        : values,
    );
  const [low, high] = [Math.min(0, ...ends), Math.max(0, ...ends)];
  return low === high ? [0, 1] : [low, high];
};

/** A bar for each row: `<BarChart data-dc-id="days" rows="days.csv" pick="October" />`. */
export function BarChart(props: BarChartProps) {
  const area = areaOf(props);
  const grid = useGrid(area.id, props);
  const names = grid.items.map((item) => item.name);
  const room = (area.width / grid.most) * 0.92;
  const fits = names.every((name) =>
    broken(name, room, area.size).every((line) => !line.endsWith('…')),
  );
  const across = props.direction ? props.direction === 'across' : !fits || grid.most > 12;
  const Bars = across ? Across : Up;
  return <Bars area={area} grid={grid} stacked={Boolean(props.stacked) && grid.room.length > 1} />;
}

interface BarsProps {
  area: Area;
  grid: Grid;
  stacked: boolean;
}

function Up({ area, grid, stacked }: BarsProps) {
  const { size } = area;
  const { part, ground } = useBuild(area.id);
  const [low, high] = reach(grid, stacked);
  const now = stacked ? 1 : grid.room.reduce((sum, part) => sum + part, 0);
  const sizes = (wide: number, side: number) => {
    const band = wide / grid.most;
    const all = Math.min(band * 0.64, 260 * side);
    return { band, all, thick: (all - GAP * (side - 1)) / side };
  };
  // A number over every bar, smaller when that makes them fit, or else a scale beside the chart.
  const longest = Math.max(...grid.all.flat(2).map((v) => widthOf(grid.write(v), 1, true)));
  const lettersOf = (side: number) => {
    const several = Math.min(1, side - 1);
    const wanted = size * mix(1.2, 1, several);
    const spare = size * mix(0.6, -0.1, several);
    return Math.min(wanted, (sizes(area.width, side).thick + spare) / longest);
  };
  const letters = lettersOf(now);
  // For the most series of any state, since the scale would move the bars if it came halfway.
  const said = lettersOf(stacked ? 1 : grid.room.length) >= size * 0.62;
  const marks =
    said || stacked ? [] : ticks(low, high, 4).filter((tick) => tick <= high && tick >= low);
  const gutter = Math.max(
    0,
    ...marks.map((tick) => widthOf(grid.write(tick), size * 0.85) + size * 0.5),
  );
  const [x, width] = [area.x + gutter, area.width - gutter];
  const { band, all } = sizes(width, now);
  const bar = beside(grid, stacked, all);
  const lines = Math.max(...grid.items.map((i) => broken(i.name, band * 0.92, size).length), 1);
  const top = area.y + legendHeight(grid, area) + size * 1.6;
  const bottom = area.y + area.height - size * (0.5 + 1.2 * lines) - (low < 0 ? size * 1.5 : 0);
  const at = (value: number) => bottom - ((value - low) / (high - low)) * (bottom - top);
  const zero = at(0);
  return (
    <Whole area={area}>
      <Legend grid={grid} area={area} there={ground} />
      {marks.map((tick) => (
        <g key={tick} opacity={r(ground)}>
          <line
            x1={r(x)}
            x2={r(x + width)}
            y1={r(at(tick))}
            y2={r(at(tick))}
            stroke={rule()}
            strokeWidth={2}
          />
          <Words
            x={x - size * 0.4}
            y={at(tick) + size * 0.3}
            size={r(size * 0.85)}
            anchor="end"
            fill={soft()}
          >
            {grid.write(tick)}
          </Words>
        </g>
      ))}
      {grid.items.map((item) => {
        const grown = part(item.place);
        const there = clamp(grown) * item.there;
        const left = x + (item.place + 0.5) * band - all / 2;
        const marks = marksOf(item, stacked);
        const lit = !grid.picks || grid.picked(item.name);
        return (
          <g key={item.id}>
            {marks.map((mark) => {
              const { fill, opacity } = paint(grid, item.name, mark.series);
              const { from: aside, thick } = bar(mark.series);
              const s = left + aside;
              const [from, to] = [at(mark.from * grown), at(mark.to * grown)];
              const outer = !stacked || mark === marks.at(-1);
              const start = mark.from === 0 ? from : from - Math.sign(from - to) * GAP;
              const tall = Math.abs(to - from);
              const text = grid.write(mark.value * grown);
              if (tall < 0.5) return null;
              return (
                <g key={mark.series} opacity={opacity * item.there}>
                  <path d={barPath(false, start, to, s, thick, outer ? 8 : 0)} fill={fill} />
                  {stacked && tall > size * 1.5 && widthOf(text, size) < thick - size * 0.5 && (
                    <Words
                      x={s + thick / 2}
                      y={(start + to) / 2 + size * 0.36}
                      anchor="middle"
                      fill={inkOn(fill)}
                      opacity={grid.several}
                    >
                      {text}
                    </Words>
                  )}
                </g>
              );
            })}
            {(stacked ? [totalOf(item, marks)] : said ? marks : []).map((mark) => (
              <Words
                key={mark.series}
                x={left + bar(mark.series).from + bar(mark.series).thick / 2}
                y={
                  at(mark.to * grown) + mix(-size * 0.45, size * 1.25, underOf(item, mark, stacked))
                }
                size={r(stacked ? size * 1.2 : letters)}
                anchor="middle"
                bold
                fill={lit ? ink() : soft()}
                opacity={there * bar(mark.series).there}
              >
                {grid.write(mark.value * grown)}
              </Words>
            ))}
            {broken(item.name, band * 0.92, size).map((line, n) => (
              <Words
                key={n}
                x={left + all / 2}
                y={area.y + area.height - size * (0.3 + 1.2 * (lines - 1 - n))}
                anchor="middle"
                fill={grid.picks && lit ? ink() : soft()}
                bold={grid.picks && lit}
                opacity={there}
              >
                {line}
              </Words>
            ))}
          </g>
        );
      })}
      <line
        x1={r(x)}
        x2={r(x + width * ground)}
        y1={r(zero)}
        y2={r(zero)}
        stroke={color.borderStrong ?? rule()}
        strokeWidth={3}
      />
    </Whole>
  );
}

function Across({ area, grid, stacked }: BarsProps) {
  const { size } = area;
  const { part, ground } = useBuild(area.id);
  const top = area.y + legendHeight(grid, area);
  const band = (area.height - (top - area.y)) / grid.most;
  const most = area.width * 0.36;
  const wide = Math.min(most, Math.max(...grid.items.map((i) => widthOf(i.name, size, true))));
  const [low, high] = reach(grid, stacked);
  const said = Math.max(...grid.all.flat(2).map((v) => widthOf(grid.write(v), size, true))) + size;
  const left = area.x + wide + size * 0.7 + (low < 0 ? said : 0);
  const right = area.x + area.width - said;
  const at = (value: number) => left + ((value - low) / (high - low)) * (right - left);
  const side = stacked ? 1 : grid.room.reduce((sum, part) => sum + part, 0);
  const all = Math.min(band * 0.66, 110 * side);
  const bar = beside(grid, stacked, all);
  return (
    <Whole area={area}>
      <Legend grid={grid} area={area} there={ground} />
      {grid.items.map((item) => {
        const grown = part(item.place);
        const there = clamp(grown) * item.there;
        const middle = top + (item.place + 0.5) * band;
        const marks = marksOf(item, stacked);
        const lit = !grid.picks || grid.picked(item.name);
        const ended = (mark: Mark | ReturnType<typeof totalOf>) =>
          underOf(item, mark, stacked) === 1;
        const ends = stacked ? [totalOf(item, marks)] : marks;
        return (
          <g key={item.id}>
            <Words
              x={area.x + wide}
              y={middle + size * 0.36}
              anchor="end"
              fill={grid.picks && lit ? ink() : soft()}
              bold={grid.picks && lit}
              opacity={there}
            >
              {cut(item.name, wide * 1.02, size)}
            </Words>
            {marks.map((mark) => {
              const { fill, opacity } = paint(grid, item.name, mark.series);
              const { from: aside, thick } = bar(mark.series);
              const s = middle - all / 2 + aside;
              const [from, to] = [at(mark.from * grown), at(mark.to * grown)];
              const outer = !stacked || mark === marks.at(-1);
              const start = mark.from === 0 ? from : from + Math.sign(to - from) * GAP;
              const text = grid.write(mark.value * grown);
              if (Math.abs(to - from) < 0.5) return null;
              return (
                <g key={mark.series} opacity={opacity * item.there}>
                  <path d={barPath(true, start, to, s, thick, outer ? 8 : 0)} fill={fill} />
                  {stacked && Math.abs(to - from) > widthOf(text, size) + size && thick > size && (
                    <Words
                      x={(start + to) / 2}
                      y={middle + size * 0.36}
                      anchor="middle"
                      fill={inkOn(fill)}
                      opacity={grid.several}
                    >
                      {text}
                    </Words>
                  )}
                </g>
              );
            })}
            {(all - GAP * (side - 1)) / side >= size * 0.8 &&
              ends.map((mark) => (
                <Words
                  key={mark.series}
                  x={
                    at(mark.to * grown) +
                    mix(
                      size * 0.4,
                      -size * 0.4 -
                        (ended(mark) ? 0 : widthOf(grid.write(mark.value * grown), size, true)),
                      underOf(item, mark, stacked),
                    )
                  }
                  y={
                    middle -
                    all / 2 +
                    bar(mark.series).from +
                    bar(mark.series).thick / 2 +
                    size * 0.36
                  }
                  anchor={ended(mark) ? 'end' : 'start'}
                  bold
                  fill={lit ? ink() : soft()}
                  opacity={there * bar(mark.series).there}
                >
                  {grid.write(mark.value * grown)}
                </Words>
              ))}
          </g>
        );
      })}
      <line
        x1={r(at(0))}
        x2={r(at(0))}
        y1={r(top)}
        y2={r(mix(top, area.y + area.height, ground))}
        stroke={color.borderStrong ?? rule()}
        strokeWidth={3}
      />
    </Whole>
  );
}

export interface WaterfallProps extends ChartProps {
  /** The names of the rows whose number is a total and not a step. The first one when missing. */
  totals?: string[];
}

/** From one total to another, step by step. */
export function Waterfall(props: WaterfallProps) {
  const area = areaOf(props);
  const grid = useGrid(area.id, props);
  const { part, ground } = useBuild(area.id);
  const { x, y, width, height, size } = area;
  const rows = rowsOf(props.rows ?? props.states?.[0]?.rows);
  const label = columnOf(rows, props.label ?? props.states?.[0]?.label, 'text').name;
  const totals = props.totals ?? (rows[0] ? [wordsIn(rows[0], label)] : []);
  /** Where each step starts and ends. */
  const steps = (values: { name: string; value: number }[]) => {
    let sum = 0;
    return values.map(({ name, value }) => {
      const total = totals.includes(name);
      const from = total ? 0 : sum;
      sum = total ? value : sum + value;
      return { from, to: sum, total };
    });
  };
  const items = [...grid.items].sort((a, b) => a.place - b.place);
  const now = steps(items.map(({ name, values }) => ({ name, value: values[0]! })));
  // The scale has room for every state, so it does not move while the chart changes.
  const ends = grid.all.flatMap((values, state) =>
    steps(values.map((v, i) => ({ name: grid.names[state]![i]!, value: v[0]! }))).map((s) => s.to),
  );
  const [low, high] = [Math.min(0, ...ends), Math.max(1e-9, ...ends)];
  const band = width / grid.most;
  const lines = Math.max(...items.map((i) => broken(i.name, band * 0.94, size).length), 1);
  const [top, bottom] = [y + size * 1.7, y + height - size * (0.6 + 1.2 * lines)];
  const at = (value: number) => bottom - ((value - low) / (high - low)) * (bottom - top);
  const thick = Math.min(band * 0.7, 240);
  return (
    <Whole area={area}>
      <line
        x1={r(x)}
        x2={r(x + width * ground)}
        y1={r(at(0))}
        y2={r(at(0))}
        stroke={color.borderStrong ?? rule()}
        strokeWidth={3}
      />
      {items.map((item, i) => {
        const { from, to, total } = now[i]!;
        const grown = part(item.place);
        const there = clamp(grown);
        const left = x + (item.place + 0.5) * band - thick / 2;
        const end = mix(from, to, grown);
        const value = item.values[0]!;
        const up = end >= from;
        const lit = grid.picked(item.name);
        const fill =
          lit || (total && !grid.picks) ? grid.accent : total ? quiet() : grid.tint(up ? 2 : 1);
        const sign = !total && value > 0 ? '+' : '';
        return (
          <g key={item.id} opacity={item.there < 1 ? item.there : undefined}>
            {i > 0 && there > 0 && (
              <line
                x1={r(left - (band - thick))}
                x2={r(left)}
                y1={r(at(from === 0 && total ? now[i - 1]!.to : from))}
                y2={r(at(from === 0 && total ? now[i - 1]!.to : from))}
                stroke={soft()}
                strokeWidth={2}
                opacity={r(there)}
              />
            )}
            {Math.abs(at(end) - at(from)) >= 0.5 && (
              <path
                d={barPath(false, at(from), at(end), left, thick, 8)}
                fill={fill}
                opacity={grid.picks && !lit && !total ? 0.35 : undefined}
              />
            )}
            <Words
              x={left + thick / 2}
              y={Math.min(at(end), at(from)) - size * 0.45}
              size={r(size * 1.1)}
              anchor="middle"
              bold
              opacity={there}
            >
              {sign + grid.write(value * grown)}
            </Words>
            {broken(item.name, band * 0.94, size).map((line, n) => (
              <Words
                key={n}
                x={left + thick / 2}
                y={y + height - size * (0.3 + 1.2 * (lines - 1 - n))}
                anchor="middle"
                fill={total || lit ? ink() : soft()}
                opacity={there}
              >
                {line}
              </Words>
            ))}
          </g>
        );
      })}
    </Whole>
  );
}
