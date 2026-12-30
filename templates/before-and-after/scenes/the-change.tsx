import { color, font } from '@kit';

/** The steps that go, where the scene before has them: across, down, and their words. */
const GONE = [
  [570, 340, 'Fill in', 'a form'],
  [980, 340, 'Wait', 'for the desk'],
  [1390, 340, 'Check', 'the diary'],
  [160, 640, 'Wait', 'for a call'],
  [980, 640, 'Wait', 'for a letter'],
] as const;

export default function TheChange() {
  return (
    <g fontFamily={font.sans}>
      <rect width={1920} height={1080} fill={color.canvas} />
      <text
        data-dc-id="title"
        x={160}
        y={230}
        fontSize={88}
        fontWeight={600}
        letterSpacing={-2}
        fill={color.text}
      >
        We kept the three that matter
      </text>
      {GONE.map(([x, y, what, more]) => (
        <g key={`${x} ${y}`} data-dc-id="gone">
          <rect
            x={x}
            y={y}
            width={370}
            height={220}
            rx={24}
            fill={what === 'Wait' ? color.surfaceActive : color.surface}
            stroke={color.borderStrong}
            strokeWidth={3}
          />
          <text x={x + 36} y={y + 104} fontSize={56} fontWeight={600} fill={color.text}>
            {what}
          </text>
          <text x={x + 36} y={y + 164} fontSize={40} fill={color.textMuted}>
            {more}
          </text>
        </g>
      ))}
      <path
        data-dc-id="line"
        d="M530 600 H775 M1145 600 H1390"
        fill="none"
        stroke={color.accent}
        strokeWidth={8}
      />
      <g data-dc-id="ask">
        <rect
          x={160}
          y={490}
          width={370}
          height={220}
          rx={24}
          fill={color.accentSoft}
          stroke={color.accent}
          strokeWidth={6}
        />
        <text x={196} y={594} fontSize={56} fontWeight={600} fill={color.text}>
          Ask
        </text>
        <text x={196} y={654} fontSize={40} fill={color.textMuted}>
          for a visit
        </text>
      </g>
      <g data-dc-id="pick">
        <rect
          x={775}
          y={490}
          width={370}
          height={220}
          rx={24}
          fill={color.accentSoft}
          stroke={color.accent}
          strokeWidth={6}
        />
        <text x={811} y={594} fontSize={56} fontWeight={600} fill={color.text}>
          Pick
        </text>
        <text x={811} y={654} fontSize={40} fill={color.textMuted}>
          a time
        </text>
      </g>
      <g data-dc-id="confirm">
        <rect
          x={1390}
          y={490}
          width={370}
          height={220}
          rx={24}
          fill={color.accentSoft}
          stroke={color.accent}
          strokeWidth={6}
        />
        <text x={1426} y={594} fontSize={56} fontWeight={600} fill={color.text}>
          Confirm
        </text>
        <text x={1426} y={654} fontSize={40} fill={color.textMuted}>
          the visit
        </text>
      </g>
    </g>
  );
}
