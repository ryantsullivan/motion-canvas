import { color, font } from '@kit';

const MONTHS = [
  { month: 'January', days: 14 },
  { month: 'April', days: 16 },
  { month: 'July', days: 15 },
];
const BASE = 880;
const TALL = 30;

export default function ByMonth() {
  return (
    <g fontFamily={font.sans}>
      <rect width={1920} height={1080} fill={color.canvas} />
      <text data-dc-id="title" x={160} y={190} fontSize={76} fontWeight={600} fill={color.text}>
        It has not improved all year
      </text>
      <text data-dc-id="measure" x={160} y={260} fontSize={36} fill={color.textMuted}>
        Days until a new starter has access
      </text>
      <line
        data-dc-id="axis"
        x1={160}
        y1={BASE}
        x2={1760}
        y2={BASE}
        stroke={color.borderStrong}
        strokeWidth={4}
      />
      {MONTHS.map(({ month, days }, n) => (
        <g key={month}>
          <rect
            data-dc-id="bar"
            x={220 + n * 400}
            y={BASE - days * TALL}
            width={240}
            height={days * TALL}
            fill={color.accentSoft}
          />
          <text
            data-dc-id="days"
            x={340 + n * 400}
            y={BASE - days * TALL - 28}
            fontSize={52}
            fontWeight={600}
            textAnchor="middle"
            fill={color.textMuted}
          >
            {days}
          </text>
          <text x={340 + n * 400} y={950} fontSize={36} textAnchor="middle" fill={color.textMuted}>
            {month}
          </text>
        </g>
      ))}
      <rect data-dc-id="last-bar" x={1420} y={430} width={240} height={450} fill={color.accent} />
      <text
        data-dc-id="last-days"
        x={1540}
        y={402}
        fontSize={52}
        fontWeight={600}
        textAnchor="middle"
        fill={color.accent}
      >
        15
      </text>
      <text x={1540} y={950} fontSize={36} textAnchor="middle" fill={color.text}>
        October
      </text>
    </g>
  );
}
