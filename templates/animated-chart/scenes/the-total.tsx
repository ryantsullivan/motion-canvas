import { CountUp } from '@chart';
import { color, font } from '@kit';

export default function TheTotal() {
  return (
    <g fontFamily={font.sans}>
      <rect width={1920} height={1080} fill={color.accent} />
      <CountUp
        data-dc-id="total"
        rows="this-year.csv"
        row="total"
        x={140}
        y={620}
        size={440}
        anchor="start"
        fill={color.accentText}
      />
      <text
        data-dc-id="words"
        x={160}
        y={790}
        fontSize={76}
        fontWeight={600}
        letterSpacing={-2}
        fill={color.accentText}
      >
        people have signed up since May
      </text>
      <text
        data-dc-id="name"
        x={160}
        y={950}
        fontSize={44}
        fontWeight={500}
        fill={color.accentText}
      >
        Tidewell Swimming Club
      </text>
    </g>
  );
}
