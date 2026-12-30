import { color } from '@kit';

/** The card that people wait for. It is drawn around its own middle, and `open` once it works. */
export default function AccessCard({ open = false }: { open?: boolean }) {
  return (
    <g>
      <rect
        x={-70}
        y={-45}
        width={140}
        height={90}
        rx={14}
        fill={open ? color.accent : color.surface}
        stroke={open ? color.accent : color.borderStrong}
        strokeWidth={5}
      />
      <circle cx={-32} cy={-6} r={16} fill={open ? color.accentText : color.borderStrong} />
      <rect
        x={0}
        y={-18}
        width={46}
        height={10}
        rx={5}
        fill={open ? color.accentText : color.borderStrong}
      />
      <rect
        x={0}
        y={6}
        width={30}
        height={10}
        rx={5}
        fill={open ? color.accentText : color.borderStrong}
      />
    </g>
  );
}
