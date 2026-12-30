import { color, font } from '@kit';

export default function TheAsk() {
  return (
    <g fontFamily={font.sans}>
      <rect width={1920} height={1080} fill={color.canvas} />
      <text data-dc-id="ask" x={160} y={330} fontSize={112} fontWeight={600} fill={color.text}>
        Ask for access
      </text>
      <text data-dc-id="when" x={160} y={470} fontSize={112} fontWeight={600} fill={color.accent}>
        before the first day.
      </text>
      <line
        data-dc-id="line"
        x1={200}
        y1={760}
        x2={1720}
        y2={760}
        stroke={color.borderStrong}
        strokeWidth={8}
        strokeLinecap="round"
      />
      <text
        data-dc-id="day-one"
        x={200}
        y={860}
        fontSize={40}
        textAnchor="middle"
        fill={color.text}
      >
        Day 1
      </text>
      <text
        data-dc-id="day-fifteen"
        x={1720}
        y={860}
        fontSize={40}
        textAnchor="middle"
        fill={color.textMuted}
      >
        Day 15
      </text>
      <g data-dc-id="access">
        <circle cx={200} cy={760} r={44} fill={color.accent} />
        <path
          d="M180 760 l14 15 l27 -30"
          fill="none"
          stroke={color.accentText}
          strokeWidth={9}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
    </g>
  );
}
