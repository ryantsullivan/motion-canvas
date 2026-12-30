import { color, font } from '@kit';

const WATER = [
  [0, 10],
  [44, 16],
  [96, 24],
  [158, 34],
  [232, 46],
];
const HORIZON = 700;

export default function Closing() {
  return (
    <g fontFamily={font.sans}>
      <rect width={1920} height={1080} fill={color.canvas} />
      <circle data-dc-id="sun" cx={960} cy={860} r={370} fill={color.accent} />
      {WATER.map(([down, thick]) => (
        <rect
          key={down}
          x={500}
          y={HORIZON + down!}
          width={920}
          height={thick}
          fill={color.canvas}
        />
      ))}
      <text
        data-dc-id="goodbye"
        x={960}
        y={330}
        fontSize={148}
        fontWeight={600}
        letterSpacing={-5}
        textAnchor="middle"
        fill={color.text}
      >
        See you in October
      </text>
      <text
        data-dc-id="address"
        x={960}
        y={430}
        fontSize={44}
        textAnchor="middle"
        fill={color.textMuted}
      >
        fernstreet.example
      </text>
    </g>
  );
}
