// The parts of a whole, in a ring.
import { clamp, mix, useBuild } from './build';
import { ink, paper, quiet, soft, useGrid, type ChartProps } from './grid';
import { areaOf, Whole, Words } from './parts';
import { cut, r, widthOf } from './rows';

export interface DonutProps extends Omit<ChartProps, 'value'> {
  value?: string;
  /** What is in the middle: `total` or `pick` for a number, or words. The pick when there is one. */
  middle?: string;
}

const MOST = 6;

/** `<Donut data-dc-id="share" rows="share.csv" pick="Mobile" />` */
export function Donut(props: DonutProps) {
  const area = areaOf(props);
  const grid = useGrid(area.id, props);
  const { part, ground } = useBuild(area.id);
  const { x, y, width, height, size } = area;
  const items = [...grid.items].sort((a, b) => a.place - b.place);
  if (items.some((item) => item.values[0]! < 0))
    throw new Error('A donut shows the parts of a whole, and one of them is less than 0.');
  if (grid.most > MOST)
    throw new Error(`A donut shows at most ${MOST} parts. A bar chart has room for more.`);
  const value = (n: number) => items[n]!.values[0]!;
  const total = items.reduce((all, _, n) => all + value(n), 0) || 1;
  const share = (n: number) => `${((value(n) / total) * 100).toFixed(0)}%`;
  const legend = Math.min(
    width * 0.6,
    Math.max(...items.map((i) => widthOf(i.name, size))) + size * 6,
  );
  const wide = Math.min(height, width - legend - size * 2);
  const beside = wide > size * 6;
  const round = (beside ? wide : Math.min(width, height)) / 2;
  const [cx, cy] = [beside ? x + round : x + width / 2, y + height / 2];
  const thick = round * 0.34;
  const lit = items.findIndex((item) => grid.picked(item.name));
  const says = props.middle ?? (lit >= 0 ? 'pick' : 'total');
  let turn = 0;
  const arcs = items.map((_, n) => {
    const from = turn;
    turn += value(n) / total;
    return { from, to: mix(from, turn, clamp(part(n))) };
  });
  // What the slices show so far.
  const sofar = items.reduce((all, _, n) => all + value(n) * clamp(part(n)), 0);
  const rows = Math.min(size * 1.9, height / grid.most);
  // One that leaves or comes in moves the others a step at a time.
  const count = items.reduce((all, item) => all + item.there, 0);
  const fill = (n: number) =>
    lit < 0 ? grid.tint(items[n]!.tint) : n === lit ? grid.accent : quiet();
  return (
    <Whole area={area}>
      {arcs.map(({ from, to }, n) => (
        <path
          key={items[n]!.id}
          d={ring(cx, cy, round, round - thick, from, to)}
          fill={fill(n)}
          stroke={paper()}
          strokeWidth={5}
          strokeLinejoin="round"
        />
      ))}
      {says === 'pick' && lit >= 0 ? (
        <Words
          x={cx}
          y={cy + round * 0.13}
          size={r(round * 0.38)}
          anchor="middle"
          bold
          opacity={clamp(part(lit))}
        >
          {share(lit)}
        </Words>
      ) : (
        <Words
          x={cx}
          y={cy + round * 0.1}
          size={r(
            Math.min(
              round * 0.3,
              (round * 1.1) / widthOf(says === 'total' ? grid.write(total) : says, 1, true),
            ),
          )}
          anchor="middle"
          bold
          opacity={ground}
        >
          {says === 'total' ? grid.write(sofar) : says}
        </Words>
      )}
      {beside &&
        items.map((item, n) => {
          const line = y + height / 2 + (item.place - (count - 1) / 2) * rows;
          const left = cx + round + size * 2;
          const strong = lit < 0 || n === lit;
          return (
            <g key={item.id} opacity={r(clamp(part(n)) * item.there)}>
              <rect
                x={r(left)}
                y={r(line - size * 0.4)}
                width={r(size * 0.8)}
                height={r(size * 0.8)}
                rx={5}
                fill={fill(n)}
              />
              <Words
                x={left + size * 3.6}
                y={line + size * 0.36}
                anchor="end"
                bold
                fill={strong ? ink() : soft()}
              >
                {share(n)}
              </Words>
              <Words x={left + size * 4.1} y={line + size * 0.36} fill={strong ? ink() : soft()}>
                {cut(item.name, x + width - left - size * 4.1, size)}
              </Words>
            </g>
          );
        })}
    </Whole>
  );
}

/** Part of a ring, clockwise from the top. `from` and `to` are parts of a full turn. */
function ring(cx: number, cy: number, out: number, inn: number, from: number, to: number): string {
  if (to - from < 1e-5) return '';
  const end = Math.min(to, from + 0.99999);
  const point = (radius: number, turn: number) => {
    const angle = (turn - 0.25) * Math.PI * 2;
    return `${r(cx + radius * Math.cos(angle))} ${r(cy + radius * Math.sin(angle))}`;
  };
  const large = end - from > 0.5 ? 1 : 0;
  return (
    `M${point(out, from)}A${r(out)} ${r(out)} 0 ${large} 1 ${point(out, end)}` +
    `L${point(inn, end)}A${r(inn)} ${r(inn)} 0 ${large} 0 ${point(inn, from)}Z`
  );
}
