import { color, font } from '@kit';

export default function TheAsk() {
  return (
    <g fontFamily={font.sans}>
      <rect width={1920} height={1080} fill={color.accent} />
      <text
        data-dc-id="ask"
        x={160}
        y={500}
        fontSize={152}
        fontWeight={600}
        letterSpacing={-5}
        fill={color.accentText}
      >
        Book your next visit
      </text>
      <text
        data-dc-id="ask-end"
        x={160}
        y={670}
        fontSize={152}
        fontWeight={600}
        letterSpacing={-5}
        fill={color.accentText}
      >
        before you leave
      </text>
      <text
        data-dc-id="where"
        x={160}
        y={920}
        fontSize={44}
        fontWeight={500}
        fill={color.accentText}
      >
        At the desk, or at brightwater.example
      </text>
    </g>
  );
}
