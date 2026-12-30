import { BarChart } from '@chart';
import { color, font } from '@kit';

export default function TheLimit() {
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
        Now it is full three days in five
      </text>
      <text data-dc-id="measure" x={160} y={284} fontSize={40} fill={color.textMuted}>
        Days on which a boat was full, last year
      </text>
      <BarChart
        data-dc-id="full"
        rows="full.csv"
        pick="6:30"
        direction="across"
        x={160}
        y={350}
        width={1600}
        height={610}
        size={48}
      />
    </g>
  );
}
