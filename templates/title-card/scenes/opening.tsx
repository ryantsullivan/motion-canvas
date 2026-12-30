import { color, font } from '@kit';

/** The bands of water in front of the sun: how far below the horizon, and how thick. */
const WATER = [
  [0, 10],
  [44, 16],
  [96, 24],
  [158, 34],
  [232, 46],
];
const HORIZON = 700;

export default function Opening() {
  return (
    <g fontFamily={font.sans}>
      <rect width={1920} height={1080} fill={color.canvas} />
      <circle data-dc-id="sun" cx={1650} cy={600} r={400} fill={color.accent} />
      {WATER.map(([down, thick]) => (
        <rect
          key={down}
          data-dc-id="water"
          x={1200}
          y={HORIZON + down!}
          width={720}
          height={thick}
          fill={color.canvas}
        />
      ))}
      <text
        data-dc-id="title"
        x={160}
        y={470}
        fontSize={200}
        fontWeight={600}
        letterSpacing={-8}
        fill={color.text}
      >
        The autumn
      </text>
      <text
        data-dc-id="title-end"
        x={160}
        y={670}
        fontSize={200}
        fontWeight={600}
        letterSpacing={-8}
        fill={color.text}
      >
        sessions
      </text>
      <text data-dc-id="when" x={170} y={900} fontSize={44} fontWeight={500} fill={color.text}>
        14 to 28 October
      </text>
      <text data-dc-id="where" x={170} y={960} fontSize={44} fill={color.textMuted}>
        Fern Street Theatre
      </text>
    </g>
  );
}
