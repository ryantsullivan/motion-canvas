import { color, font } from '@kit';

const LINES = [
  ['Train, return', '38.00'],
  ['Coffee', '4.50'],
  ['Sandwich', '6.50'],
];
/** The torn edge at the bottom of the receipt. */
const TORN = Array.from({ length: 11 }, (_, n) => `L${1680 - n * 46} ${n % 2 ? 796 : 770}`).join(
  ' ',
);

export default function Opening() {
  return (
    <g fontFamily={font.sans}>
      <rect width={1920} height={1080} fill={color.canvas} />
      <text
        data-dc-id="title"
        x={160}
        y={510}
        fontSize={116}
        fontWeight={600}
        letterSpacing={-3}
        fill={color.text}
      >
        Claim an expense
      </text>
      <text
        data-dc-id="title-end"
        x={160}
        y={660}
        fontSize={116}
        fontWeight={600}
        letterSpacing={-3}
        fill={color.accent}
      >
        in three steps
      </text>
      <g data-dc-id="receipt" fontFamily={font.mono}>
        <path
          d={`M1220 220 H1680 V770 ${TORN} Z`}
          fill={color.surface}
          stroke={color.border}
          strokeWidth={3}
          strokeLinejoin="round"
        />
        <text x={1450} y={320} fontSize={40} fontWeight={600} textAnchor="middle" fill={color.text}>
          Old Quay Station
        </text>
        <line
          x1={1270}
          y1={370}
          x2={1630}
          y2={370}
          stroke={color.borderStrong}
          strokeWidth={3}
          strokeDasharray="10 8"
        />
      </g>
      {LINES.map(([what, price], n) => (
        <g key={what} data-dc-id="line" fontFamily={font.mono} fontSize={28} fill={color.textMuted}>
          <text x={1270} y={450 + n * 70}>
            {what}
          </text>
          <text x={1630} y={450 + n * 70} textAnchor="end">
            {price}
          </text>
        </g>
      ))}
      <g data-dc-id="total" fontFamily={font.mono} fontWeight={600} fill={color.text}>
        <line
          x1={1270}
          y1={640}
          x2={1630}
          y2={640}
          stroke={color.borderStrong}
          strokeWidth={3}
          strokeDasharray="10 8"
        />
        <text x={1270} y={712} fontSize={40}>
          Total
        </text>
        <text x={1630} y={712} fontSize={52} textAnchor="end">
          49.00
        </text>
      </g>
    </g>
  );
}
