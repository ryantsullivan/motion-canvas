// What the charts have in common on the frame.
import type { ReactNode } from 'react';
import { font } from '@kit';
import { r } from './rows';
import { ink, legendOf, soft, type ChartProps, type Grid } from './grid';

export interface Area {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  size: number;
}

/** Where a chart is. It fills the middle of a wide frame unless it says otherwise. */
export const areaOf = (props: ChartProps): Area => ({
  id: props['data-dc-id'] ?? 'chart',
  x: props.x ?? 160,
  y: props.y ?? 320,
  width: props.width ?? 1600,
  height: props.height ?? 640,
  size: props.size ?? 36,
});

export function Whole({ area, children }: { area: Area; children: ReactNode }) {
  return (
    <g data-dc-id={area.id} fontFamily={font.sans} fontSize={area.size}>
      {children}
    </g>
  );
}

export function Words(props: {
  x: number;
  y: number;
  children: ReactNode;
  size?: number;
  anchor?: 'start' | 'middle' | 'end';
  fill?: string;
  bold?: boolean;
  opacity?: number;
}) {
  const { x, y, children, size, anchor, fill = ink(), bold, opacity = 1 } = props;
  if (opacity <= 0) return null;
  return (
    <text
      x={r(x)}
      y={r(y)}
      fontSize={size}
      fontWeight={bold ? 600 : undefined}
      textAnchor={anchor}
      fill={fill}
      opacity={opacity < 1 ? r(opacity) : undefined}
    >
      {children}
    </text>
  );
}

/** How tall the names of the series are above a chart, with the room under them. */
export function legendHeight(grid: Grid, area: Area): number {
  return grid.named.reduce((all, { series, there }) => {
    if (series.length < 2) return all;
    const last = legendOf(series, area.width, area.size).at(-1)!;
    return all + (last.y + area.size * 2) * there;
  }, 0);
}

export function Legend({ grid, area, there }: { grid: Grid; area: Area; there: number }) {
  const { size } = area;
  return grid.named.map((naming, side) => {
    if (naming.series.length < 2 || there * naming.there <= 0) return null;
    return (
      <g key={side} opacity={r(there * naming.there)}>
        {legendOf(naming.series, area.width, size).map(({ name, n, x, y }) => (
          <g key={n}>
            <rect
              x={r(area.x + x)}
              y={r(area.y + y + size * 0.2)}
              width={r(size * 0.7)}
              height={r(size * 0.7)}
              rx={4}
              fill={grid.tint(n)}
            />
            <Words x={area.x + x + size * 1.1} y={area.y + y + size * 0.85} fill={soft()}>
              {name}
            </Words>
          </g>
        ))}
      </g>
    );
  });
}

/** A bar from where it stands to its end, rounded only at the end. `along` is from left to right. */
export function barPath(
  along: boolean,
  base: number,
  end: number,
  side: number,
  thick: number,
  round = 8,
): string {
  const long = Math.abs(end - base);
  const c = Math.min(round, thick / 2, long);
  const way = end >= base ? 1 : -1;
  const [b, e, k, s, t] = [base, end, end - way * c, side, side + thick].map(r) as [
    number,
    number,
    number,
    number,
    number,
  ];
  const [s2, t2] = [r(side + c), r(side + thick - c)];
  return along
    ? `M${b} ${s}H${k}Q${e} ${s} ${e} ${s2}V${t2}Q${e} ${t} ${k} ${t}H${b}Z`
    : `M${s} ${b}V${k}Q${s} ${e} ${s2} ${e}H${t2}Q${t} ${e} ${t} ${k}V${b}Z`;
}
