import { color, font } from '@kit';

const DAYS = { before: 6, after: 1 };
/** Pixels for a day. */
const LONG = 1600 / DAYS.before;

export default function After() {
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
        Six days became one
      </text>
      <text data-dc-id="before-words" x={160} y={400} fontSize={44} fill={color.textMuted}>
        Before
      </text>
      <rect
        data-dc-id="before"
        x={160}
        y={430}
        width={DAYS.before * LONG}
        height={150}
        rx={16}
        fill={color.borderStrong}
      />
      <text
        data-dc-id="before-days"
        x={200}
        y={528}
        fontSize={68}
        fontWeight={600}
        fill={color.text}
      >
        6 days
      </text>
      <text data-dc-id="after-words" x={160} y={720} fontSize={44} fill={color.textMuted}>
        Now
      </text>
      <rect
        data-dc-id="after"
        x={160}
        y={750}
        width={DAYS.after * LONG}
        height={150}
        rx={16}
        fill={color.accent}
      />
      <text
        data-dc-id="after-days"
        x={200}
        y={848}
        fontSize={68}
        fontWeight={600}
        fill={color.accentText}
      >
        1 day
      </text>
    </g>
  );
}
