import { color, font } from '@kit';
import { useValue } from '@motion';

const DAYS = Array.from({ length: 15 }, (_, day) => day);

function Count() {
  const days = useValue('number', '--days', 0);
  return <>{Math.round(days)}</>;
}

export default function TheWait() {
  return (
    <g fontFamily={font.sans}>
      <rect width={1920} height={1080} fill={color.canvas} />
      <text
        data-dc-id="number"
        x={150}
        y={520}
        fontSize={420}
        fontWeight={600}
        letterSpacing={-16}
        fill={color.accent}
      >
        <Count />
      </text>
      <text data-dc-id="unit" x={640} y={520} fontSize={120} fontWeight={600} fill={color.text}>
        days
      </text>
      <text data-dc-id="sentence" x={160} y={655} fontSize={56} fill={color.textMuted}>
        is how long a new starter waits for access.
      </text>
      {DAYS.map((day) => (
        <rect
          key={day}
          data-dc-id="day"
          x={160 + day * 108}
          y={745}
          width={88}
          height={88}
          rx={14}
          fill={color.accentSoft}
          stroke={color.accent}
          strokeWidth={3}
        />
      ))}
    </g>
  );
}
