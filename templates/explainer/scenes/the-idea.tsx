import { color, font } from '@kit';

const DOORS = Array.from({ length: 16 }, (_, n) => ({
  x: 1150 + (n % 4) * 150,
  y: 220 + Math.floor(n / 4) * 160,
}));
/** The door that the parcel goes behind. */
const OPEN = 5;
const { x: X, y: Y } = DOORS[OPEN]!;

export default function TheIdea() {
  return (
    <g fontFamily={font.sans}>
      <rect width={1920} height={1080} fill={color.canvas} />
      <text
        data-dc-id="question"
        x={160}
        y={480}
        fontSize={112}
        fontWeight={600}
        letterSpacing={-3}
        fill={color.text}
      >
        What if the
      </text>
      <text
        data-dc-id="question-2"
        x={160}
        y={606}
        fontSize={112}
        fontWeight={600}
        letterSpacing={-3}
        fill={color.text}
      >
        parcel waited
      </text>
      <text
        data-dc-id="question-3"
        x={160}
        y={732}
        fontSize={112}
        fontWeight={600}
        letterSpacing={-3}
        fill={color.accent}
      >
        for you?
      </text>
      <g data-dc-id="locker">
        <rect
          x={1120}
          y={190}
          width={650}
          height={690}
          rx={24}
          fill={color.surfaceActive}
          stroke={color.borderStrong}
          strokeWidth={4}
        />
        <rect x={1150} y={880} width={590} height={26} fill={color.borderStrong} />
        {DOORS.map(({ x, y }, n) => (
          <g key={n}>
            <rect
              x={x}
              y={y}
              width={140}
              height={150}
              rx={10}
              fill={n === OPEN ? color.borderStrong : color.surface}
            />
            {n !== OPEN && <circle cx={x + 118} cy={y + 75} r={7} fill={color.borderStrong} />}
          </g>
        ))}
      </g>
      <g data-dc-id="parcel">
        <rect x={X + 25} y={Y + 52} width={90} height={82} rx={8} fill={color.accent} />
        <path d={`M${X + 70} ${Y + 52} v32`} stroke={color.accentText} strokeWidth={11} />
      </g>
      <g data-dc-id="door">
        <rect
          x={X}
          y={Y}
          width={140}
          height={150}
          rx={10}
          fill={color.accentSoft}
          stroke={color.accent}
          strokeWidth={6}
        />
        <circle cx={X + 118} cy={Y + 75} r={9} fill={color.accent} />
      </g>
    </g>
  );
}
