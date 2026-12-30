import { Waterfall } from '@chart';
import { color, font } from '@kit';

export default function TheReason() {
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
        The early boat brought most back
      </text>
      <text data-dc-id="measure" x={160} y={284} fontSize={40} fill={color.textMuted}>
        Passengers added since 2027, by boat
      </text>
      <Waterfall
        data-dc-id="growth"
        rows="growth.csv"
        pick="6:30 boat"
        x={160}
        y={350}
        width={1600}
        height={610}
      />
    </g>
  );
}
