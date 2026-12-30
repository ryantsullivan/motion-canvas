import { BarChart } from '@chart';
import { color, font } from '@kit';

export default function LastYear() {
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
        Last year they barely moved
      </text>
      <text data-dc-id="this-year" x={160} y={284} fontSize={40} fill={color.textMuted}>
        This year
      </text>
      <text data-dc-id="last-year" x={160} y={284} fontSize={40} fontWeight={600} fill={color.text}>
        Last year
      </text>
      <BarChart
        data-dc-id="sign-ups"
        rows="this-year.csv"
        states={[{ rows: 'this-year.csv' }, { rows: 'last-year.csv' }]}
        pick="September"
        x={160}
        y={340}
        width={1600}
        height={620}
      />
    </g>
  );
}
