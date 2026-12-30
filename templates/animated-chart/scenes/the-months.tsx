import { BarChart } from '@chart';
import { color, font } from '@kit';

export default function TheMonths() {
  return (
    <g fontFamily={font.sans}>
      <rect width={1920} height={1080} fill={color.canvas} />
      <text
        data-dc-id="title"
        x={160}
        y={210}
        fontSize={96}
        fontWeight={600}
        letterSpacing={-3}
        fill={color.text}
      >
        Sign-ups doubled in September
      </text>
      <text data-dc-id="measure" x={160} y={284} fontSize={40} fill={color.textMuted}>
        New swimmers a month, when evening lessons began
      </text>
      <BarChart
        data-dc-id="sign-ups"
        rows="this-year.csv"
        pick="September"
        x={160}
        y={340}
        width={1600}
        height={620}
      />
    </g>
  );
}
