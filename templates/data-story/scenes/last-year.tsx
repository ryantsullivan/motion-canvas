import { CountUp } from '@chart';
import { color, font } from '@kit';

export default function LastYear() {
  return (
    <g fontFamily={font.sans}>
      <rect width={1920} height={1080} fill={color.canvas} />
      <CountUp
        data-dc-id="passengers"
        rows="passengers.csv"
        row="last"
        short={false}
        x={140}
        y={600}
        size={400}
        anchor="start"
        fill={color.accent}
      />
      <text
        data-dc-id="words"
        x={160}
        y={775}
        fontSize={84}
        fontWeight={600}
        letterSpacing={-2}
        fill={color.text}
      >
        people took the ferry last year
      </text>
      <path
        data-dc-id="wave"
        d="M0 930 q60 -40 120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0"
        fill="none"
        stroke={color.borderStrong}
        strokeWidth={8}
        strokeLinecap="round"
      />
    </g>
  );
}
