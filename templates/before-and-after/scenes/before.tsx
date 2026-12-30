import { color, font } from '@kit';

const STEPS = [
  ['Ask', 'for a visit'],
  ['Fill in', 'a form'],
  ['Wait', 'for the desk'],
  ['Check', 'the diary'],
  ['Wait', 'for a call'],
  ['Pick', 'a time'],
  ['Wait', 'for a letter'],
  ['Confirm', 'the visit'],
];
const left = (n: number) => 160 + (n % 4) * 410;
const top = (n: number) => (n < 4 ? 340 : 640);

export default function Before() {
  return (
    <g fontFamily={font.sans}>
      <rect width={1920} height={1080} fill={color.canvas} />
      <text
        data-dc-id="title"
        x={160}
        y={230}
        fontSize={88}
        fontWeight={600}
        letterSpacing={-2}
        fill={color.text}
      >
        Eight steps, three of them waiting
      </text>
      {STEPS.slice(1).map((_, n) => (
        <path
          key={n}
          data-dc-id="line"
          d={n === 3 ? 'M1575 560 V600 H345 V640' : `M${left(n) + 370} ${top(n) + 110} h40`}
          fill="none"
          stroke={color.borderStrong}
          strokeWidth={6}
          strokeLinejoin="round"
        />
      ))}
      {STEPS.map(([what, more], n) => (
        <g key={n} data-dc-id="card">
          <rect
            x={left(n)}
            y={top(n)}
            width={370}
            height={220}
            rx={24}
            fill={what === 'Wait' ? color.surfaceActive : color.surface}
            stroke={color.borderStrong}
            strokeWidth={3}
          />
          <text x={left(n) + 36} y={top(n) + 104} fontSize={56} fontWeight={600} fill={color.text}>
            {what}
          </text>
          <text x={left(n) + 36} y={top(n) + 164} fontSize={40} fill={color.textMuted}>
            {more}
          </text>
        </g>
      ))}
    </g>
  );
}
