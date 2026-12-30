import { color, font } from '@kit';

const STEPS = ['Press New claim', 'Drop in the receipt', 'Send it'];

export default function Recap() {
  return (
    <g fontFamily={font.sans}>
      <rect width={1920} height={1080} fill={color.accent} />
      {STEPS.map((step, n) => (
        <g key={step} data-dc-id="step">
          <circle
            cx={216}
            cy={330 + n * 190}
            r={56}
            fill="none"
            stroke={color.accentText}
            strokeWidth={6}
          />
          <text
            x={324}
            y={366 + n * 190}
            fontSize={112}
            fontWeight={600}
            letterSpacing={-3}
            fill={color.accentText}
          >
            {step}
          </text>
        </g>
      ))}
      {STEPS.map((step, n) => (
        <path
          key={step}
          data-dc-id="tick"
          d={`M190 ${332 + n * 190} l20 22 l36 -44`}
          fill="none"
          stroke={color.accentText}
          strokeWidth={12}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
      <text
        data-dc-id="where"
        x={160}
        y={940}
        fontSize={44}
        fontWeight={500}
        fill={color.accentText}
      >
        Fernway, under Claims
      </text>
    </g>
  );
}
