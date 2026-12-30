import { color, font } from '@kit';

/** The houses in the row, and the ones where nobody opens the door. */
const HOUSES = 10;
const EMPTY = [1, 5, 8];
const WIDE = 136;
const APART = 163;
const STREET = 850;

const house = (n: number) => 160 + n * APART;

export default function NobodyHome() {
  return (
    <g fontFamily={font.sans}>
      <rect width={1920} height={1080} fill={color.canvas} />
      <text
        data-dc-id="title"
        x={160}
        y={250}
        fontSize={104}
        fontWeight={600}
        letterSpacing={-3}
        fill={color.text}
      >
        Three in ten parcels come
      </text>
      <text
        data-dc-id="title-end"
        x={160}
        y={370}
        fontSize={104}
        fontWeight={600}
        letterSpacing={-3}
        fill={color.accent}
      >
        when nobody is home.
      </text>
      {Array.from({ length: HOUSES }, (_, n) => (
        <g key={n} data-dc-id="house">
          <path
            d={`M${house(n)} ${STREET - 170} l${WIDE / 2} -76 l${WIDE / 2} 76 v170 h${-WIDE} z`}
            fill={EMPTY.includes(n) ? color.surfaceActive : color.surface}
            stroke={color.borderStrong}
            strokeWidth={4}
            strokeLinejoin="round"
          />
          <rect
            x={house(n) + 24}
            y={STREET - 78}
            width={36}
            height={78}
            rx={4}
            fill={EMPTY.includes(n) ? color.borderStrong : color.warningSoft}
            stroke={color.borderStrong}
            strokeWidth={4}
          />
        </g>
      ))}
      <line
        data-dc-id="street"
        x1={120}
        y1={STREET}
        x2={1800}
        y2={STREET}
        stroke={color.textMuted}
        strokeWidth={5}
        strokeLinecap="round"
      />
      {EMPTY.map((n) => (
        <g key={n} data-dc-id="parcel">
          <rect
            x={house(n) + 66}
            y={STREET - 62}
            width={64}
            height={58}
            rx={6}
            fill={color.accent}
          />
          <path
            d={`M${house(n) + 98} ${STREET - 62} v22`}
            stroke={color.accentText}
            strokeWidth={8}
          />
        </g>
      ))}
      <text data-dc-id="source" x={160} y={940} fontSize={34} fill={color.textMuted}>
        Weekday deliveries by Marlow Parcel, last spring
      </text>
    </g>
  );
}
