import { LineChart } from '@chart';
import { color, font } from '@kit';

export default function TheTurn() {
  return (
    <g fontFamily={font.sans}>
      <rect width={1920} height={1080} fill={color.canvas} />
      <text
        data-dc-id="title"
        x={160}
        y={210}
        fontSize={88}
        fontWeight={600}
        letterSpacing={-2}
        fill={color.text}
      >
        After three years of decline, it turned
      </text>
      <text data-dc-id="measure" x={160} y={284} fontSize={40} fill={color.textMuted}>
        Passengers a year
      </text>
      <LineChart
        data-dc-id="passengers"
        rows="passengers.csv"
        pick="2027"
        x={160}
        y={350}
        width={1600}
        height={610}
      />
    </g>
  );
}
