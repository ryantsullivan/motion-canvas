// Lines and areas over an axis, drawn from left to right.
import { clamp, mix, useBuild } from './build';
import { blend, ink, paper, quiet, rule, soft, useGrid, type ChartProps, type Grid } from './grid';
import { areaOf, Legend, legendHeight, Whole, Words } from './parts';
import { color } from '@kit';
import { cut, r, ticks, widthOf, writer } from './rows';

export interface LineChartProps extends ChartProps {
  /** Start the scale at 0. By itself when the numbers are not far from it. */
  zero?: boolean;
}

export interface AreaChartProps extends ChartProps {
  /** Put the series on top of each other. They are by themselves when there are several. */
  stacked?: boolean;
}

interface Point {
  x: number;
  y: number;
  /** Where the area under the line ends. */
  floor: number;
  value: number;
  id: string;
  name: string;
}

/** The points up to `end`, with the last one where the line is cut off. */
export function upTo(points: Point[], end: number): Point[] {
  const kept = points.filter((p) => p.x <= end + 1e-6);
  const next = points[kept.length];
  const last = kept.at(-1);
  if (!next || !last || end - last.x < 1e-6) return kept;
  const part = (end - last.x) / (next.x - last.x);
  return [
    ...kept,
    {
      ...last,
      x: end,
      y: mix(last.y, next.y, part),
      floor: mix(last.floor, next.floor, part),
      value: mix(last.value, next.value, part),
    },
  ];
}

const path = (points: Point[]) =>
  points.map((p, i) => `${i ? 'L' : 'M'}${r(p.x)} ${r(p.y)}`).join('');

/** Move labels apart so that none is on top of another, and keep them between two heights. */
export function apart(at: number[], room: number, top: number, bottom: number): number[] {
  const order = at.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y);
  order.forEach((label, n) => {
    if (n > 0) label.y = Math.max(label.y, order[n - 1]!.y + room);
  });
  let limit = bottom;
  for (const label of order.reverse()) {
    label.y = Math.max(top, Math.min(label.y, limit));
    limit = label.y - room;
  }
  const out = [...at];
  for (const { y, i } of order) out[i] = y;
  return out;
}

/** A line for each series: `<LineChart data-dc-id="visits" rows="visits.csv" value={['web', 'app']} />`. */
export const LineChart = (props: LineChartProps) => (
  // One that was another kind of chart can still say that its series are stacked.
  <Lines {...props} filled={false} stacked={false} />
);

/** Like a line chart, with what is under the lines filled. */
export const AreaChart = ({ stacked = true, ...props }: AreaChartProps) => (
  <Lines {...props} filled stacked={stacked} zero />
);

function Lines({
  filled,
  stacked = false,
  zero,
  ...props
}: LineChartProps & { filled: boolean; stacked?: boolean }) {
  const area = areaOf(props);
  const grid = useGrid(area.id, props);
  const { part, ground } = useBuild(area.id);
  const { x, y, width, height, size } = area;
  // The same in every state, so that nothing moves over when one has a single series.
  const count = grid.room.length;
  const piled = stacked && count > 1;
  const items = [...grid.items].sort((a, b) => a.place - b.place);
  const ends = grid.given.flat().flatMap((v) => (piled && v.length ? [sum(v)] : v));
  const [least, greatest] = ends.length ? [Math.min(...ends), Math.max(...ends)] : [0, 1];
  const from0 = zero ?? (least >= 0 && least < greatest * 0.6);
  const marks = ticks(
    from0 ? Math.min(0, least) : least,
    from0 ? Math.max(0, greatest) : greatest,
    Math.max(2, Math.min(5, Math.floor(height / (size * 3)))),
  );
  const [low, high] = [marks[0]!, marks.at(-1)!];
  const format = scaleWriter(props, grid, marks);
  const gutter = Math.max(...marks.map((tick) => widthOf(format(tick), size * 0.85))) + size * 0.6;
  // The names of lines are at their ends, where the eye is when they are drawn.
  const named = !piled && count > 1 && count <= 4;
  const says = grid.room.map((_, n) => {
    const longest = Math.max(
      ...grid.all.map((s) => widthOf(grid.write(s.at(-1)?.[n] ?? 0), size, true)),
    );
    const name = Math.max(...grid.every.map((series) => widthOf(series[n] ?? '', size)));
    return named ? Math.max(longest, Math.min(name, width * 0.22)) : longest;
  });
  const beside = piled ? size : Math.max(...says) + size * 0.8;
  const top = y + (named ? size * 0.4 : legendHeight(grid, area) + size * 0.6);
  const bottom = y + height - size * 1.8;
  const [left, right] = [x + gutter, x + width - beside];
  const up = (value: number) => bottom - ((value - low) / (high - low)) * (bottom - top);
  const step = grid.most > 1 ? (right - left) / (grid.most - 1) : 0;
  const lines = grid.series.map((_, n) =>
    items.flatMap((item): Point[] => {
      if (!item.known[n]) return [];
      const base = piled ? sum(item.values.slice(0, n)) : Math.max(low, Math.min(0, high));
      // One that comes in rises from the bottom, which need not be 0, and its number with it.
      const value = piled ? item.values[n]! : mix(base, item.held[n]!, item.grown[n]!);
      const top = piled ? base + value : value;
      return [
        {
          x: grid.most > 1 ? left + item.place * step : (left + right) / 2,
          y: up(top),
          floor: up(base),
          value,
          id: item.id,
          name: item.name,
        },
      ];
    }),
  );
  const drawn = lines.map((points, n) => {
    // Areas on top of each other come as one, so that none hangs in the air.
    const far = clamp(part(piled ? 0 : n));
    const end = points[0] ? mix(points[0].x, points.at(-1)!.x, far) : 0;
    return { points: far > 0 ? upTo(points, end) : [], far };
  });
  const room = named ? size * 2.5 : size * 1.4;
  const last = lines.map((points) => points.at(-1)?.y ?? bottom);
  const free = apart(last, room, top + size * 0.5, bottom - (named ? size : 0));
  // They move apart only as they come beside each other, at the end.
  const labels = drawn.map(
    ({ points, far }, n) =>
      (points.at(-1)?.y ?? bottom) + (free[n]! - last[n]!) * clamp(far * 4 - 3),
  );
  const every = nameEvery(items, step, size);
  const litSeries = grid.series.some((name) => grid.picked(name));
  return (
    <Whole area={area}>
      {!named && <Legend grid={grid} area={area} there={ground} />}
      {marks.map((tick) => (
        <g key={tick} opacity={r(ground)}>
          <line
            x1={r(left)}
            x2={r(right)}
            y1={r(up(tick))}
            y2={r(up(tick))}
            stroke={tick === 0 ? (color.borderStrong ?? rule()) : rule()}
            strokeWidth={2}
          />
          <Words
            x={left - size * 0.5}
            y={up(tick) + size * 0.3}
            size={r(size * 0.85)}
            anchor="end"
            fill={soft()}
          >
            {format(tick)}
          </Words>
        </g>
      ))}
      {items.map((item, i) => {
        const lit = grid.picked(item.name);
        const near = items.some(
          (o, k) => grid.picked(o.name) && k !== i && Math.abs(k - i) < every,
        );
        if (!lit && (i % every !== 0 || near)) return null;
        const at = grid.most > 1 ? left + item.place * step : (left + right) / 2;
        const edge = grid.most > 1 && at - widthOf(item.name, size) / 2 < x;
        return (
          <Words
            key={item.id}
            x={edge ? x : at}
            y={y + height - size * 0.3}
            anchor={edge ? 'start' : 'middle'}
            fill={lit ? ink() : soft()}
            bold={lit}
            opacity={ground * item.there}
          >
            {item.name}
          </Words>
        );
      })}
      {drawn.map(({ points, far }, n) => {
        const last = points.at(-1);
        if (!last || far <= 0) return null;
        const back = litSeries && !grid.picked(grid.series[n]!);
        const tint = blend(grid.accent, grid.tint(n), grid.several);
        const floor = [...points].reverse().map((p) => `L${r(p.x)} ${r(p.floor)}`);
        return (
          <g key={n} opacity={grid.room[n]! < 1 ? r(grid.room[n]!) : undefined}>
            <g opacity={back ? 0.35 : 1}>
              {filled && (
                <path
                  d={`${path(points)}${floor.join('')}Z`}
                  fill={tint}
                  opacity={piled ? 0.85 : 0.18}
                />
              )}
              <path
                d={path(points)}
                fill="none"
                stroke={piled ? paper() : back ? quiet() : tint}
                strokeWidth={piled ? 3 : back ? 4 : 6}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </g>
            {!piled && (
              <>
                {last.x < right - 1 && far >= 1 ? null : (
                  <circle
                    cx={r(last.x)}
                    cy={r(last.y)}
                    r={10}
                    fill={tint}
                    stroke={paper()}
                    strokeWidth={4}
                  />
                )}
                <Words
                  x={last.x + size * 0.6}
                  y={labels[n]! + size * (named ? 0 : 0.36)}
                  bold
                  opacity={back ? 0.6 : 1}
                >
                  {grid.write(last.value)}
                </Words>
                {named && (
                  <Words
                    x={last.x + size * 0.6}
                    y={labels[n]! + size * 1.15}
                    fill={soft()}
                    opacity={clamp(far * 4 - 3)}
                  >
                    {cut(grid.said[n]!, Math.max(...says) + 1, size)}
                  </Words>
                )}
              </>
            )}
            {!piled &&
              lines[n]!.map((p, i, all) => ({ ...p, under: isLow(all, i, bottom - size * 1.8) }))
                .filter((p) => grid.picked(p.name) && p.x <= last.x + 0.5)
                .map((p) => (
                  <g key={p.id}>
                    <circle
                      cx={r(p.x)}
                      cy={r(p.y)}
                      r={14}
                      fill={tint}
                      stroke={paper()}
                      strokeWidth={5}
                    />
                    {p.x < right - widthOf(grid.write(p.value), size) && (
                      <Words
                        x={p.x}
                        y={p.under ? p.y + size * 1.6 : p.y - size * 0.8}
                        size={r(size * 1.2)}
                        anchor="middle"
                        bold
                      >
                        {grid.write(p.value)}
                      </Words>
                    )}
                  </g>
                ))}
          </g>
        );
      })}
    </Whole>
  );
}

/** Whether the line comes down to a point and goes up from it, so that only what is under it is free. */
const isLow = (points: Point[], i: number, lowest: number) => {
  const beside = [points[i - 1], points[i + 1]].flatMap((p) => (p ? [p.y] : []));
  const y = points[i]!.y;
  return beside.length > 0 && beside.every((other) => other < y) && y <= lowest;
};

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

/** The axis is written like the values, with only the decimals that its own numbers need. */
function scaleWriter(props: ChartProps, grid: Grid, marks: number[]) {
  const { decimals: _, ...format } = grid.format;
  const most = Math.max(0, ...grid.all.flat(2).map(Math.abs)) * (format.times ?? 1);
  const write = writer(format, marks, props.short ?? most >= 1e5);
  const zero = writer(format, [0]);
  return (tick: number) => (tick === 0 ? zero(0) : write(tick));
}

/** Which names have room: every one, every second one, and so on. */
function nameEvery(items: Grid['items'], step: number, size: number): number {
  const widest = Math.max(0, ...items.map((item) => widthOf(item.name, size)));
  return step > 0 ? Math.max(1, Math.ceil((widest + size * 0.8) / step)) : 1;
}
