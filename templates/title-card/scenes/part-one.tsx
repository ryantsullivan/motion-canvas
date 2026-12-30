import { color, font } from '@kit';

export default function PartOne() {
  return (
    <g fontFamily={font.sans}>
      <rect width={1920} height={1080} fill={color.canvas} />
      <text
        data-dc-id="number"
        x={130}
        y={880}
        fontSize={980}
        fontWeight={600}
        letterSpacing={-40}
        fill={color.accent}
      >
        1
      </text>
      <line
        data-dc-id="rule"
        x1={760}
        y1={450}
        x2={1760}
        y2={450}
        stroke={color.textMuted}
        strokeWidth={4}
      />
      <text data-dc-id="part" x={760} y={400} fontSize={44} fontWeight={500} fill={color.textMuted}>
        Part one
      </text>
      <text
        data-dc-id="name"
        x={760}
        y={600}
        fontSize={128}
        fontWeight={600}
        letterSpacing={-4}
        fill={color.text}
      >
        Small rooms,
      </text>
      <text
        data-dc-id="name-end"
        x={760}
        y={744}
        fontSize={128}
        fontWeight={600}
        letterSpacing={-4}
        fill={color.text}
      >
        loud ideas
      </text>
    </g>
  );
}
