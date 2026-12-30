import { color, font } from '@kit';

export default function TheChange() {
  return (
    <g fontFamily={font.sans}>
      <rect width={1920} height={1080} fill={color.canvas} />
      <text data-dc-id="title" x={160} y={420} fontSize={120} fontWeight={600} fill={color.text}>
        Access in two days
      </text>
      <text data-dc-id="was" x={160} y={540} fontSize={56} fill={color.textMuted}>
        It used to take fifteen
      </text>
    </g>
  );
}
