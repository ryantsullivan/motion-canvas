import { color, font } from '@kit';

const LEFT = [160, 710, 1260];
const WIDE = 500;

export default function HowItWorks() {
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
        Collect it when it suits you
      </text>
      <g data-dc-id="choose">
        <rect
          x={LEFT[0]}
          y={320}
          width={WIDE}
          height={460}
          rx={28}
          fill={color.surface}
          stroke={color.border}
          strokeWidth={3}
        />
        {[410, 512, 614].map((y, n) => (
          <g key={y}>
            <rect
              x={220}
              y={y}
              width={380}
              height={78}
              rx={14}
              fill={n === 1 ? color.accentSoft : color.surfaceSunken}
              stroke={n === 1 ? color.accent : 'none'}
              strokeWidth={5}
            />
            <circle
              cx={264}
              cy={y + 39}
              r={15}
              fill={n === 1 ? color.accent : color.borderStrong}
            />
            <rect
              x={302}
              y={y + 31}
              width={[210, 250, 170][n]}
              height={16}
              rx={8}
              fill={n === 1 ? color.accent : color.borderStrong}
            />
          </g>
        ))}
      </g>
      <text
        data-dc-id="choose-words"
        x={160}
        y={872}
        fontSize={48}
        fontWeight={600}
        fill={color.text}
      >
        1. Choose a locker
      </text>
      <g data-dc-id="code">
        <rect
          x={LEFT[1]}
          y={320}
          width={WIDE}
          height={460}
          rx={28}
          fill={color.surface}
          stroke={color.border}
          strokeWidth={3}
        />
      </g>
      {['4', '7', '1', '9'].map((digit, n) => (
        <g key={n} data-dc-id="digit">
          <rect
            x={758 + n * 104}
            y={480}
            width={92}
            height={136}
            rx={14}
            fill={color.surfaceSunken}
          />
          <text
            x={804 + n * 104}
            y={576}
            fontSize={80}
            fontWeight={600}
            fontFamily={font.mono}
            textAnchor="middle"
            fill={color.accent}
          >
            {digit}
          </text>
        </g>
      ))}
      <text
        data-dc-id="code-words"
        x={710}
        y={872}
        fontSize={48}
        fontWeight={600}
        fill={color.text}
      >
        2. Get a code
      </text>
      <g data-dc-id="collect">
        <rect
          x={LEFT[2]}
          y={320}
          width={WIDE}
          height={460}
          rx={28}
          fill={color.surface}
          stroke={color.border}
          strokeWidth={3}
        />
        <circle
          cx={1510}
          cy={550}
          r={132}
          fill="none"
          stroke={color.borderStrong}
          strokeWidth={8}
        />
        {[0, 90, 180, 270].map((turn) => (
          <line
            key={turn}
            x1={1510}
            y1={434}
            x2={1510}
            y2={450}
            stroke={color.borderStrong}
            strokeWidth={8}
            strokeLinecap="round"
            transform={`rotate(${turn} 1510 550)`}
          />
        ))}
      </g>
      <g data-dc-id="hand">
        {/* Drawn around its own middle, so it turns around the clock's. */}
        <circle cx={1510} cy={550} r={96} fill="none" />
        <line
          x1={1510}
          y1={550}
          x2={1510}
          y2={462}
          stroke={color.accent}
          strokeWidth={12}
          strokeLinecap="round"
        />
        <circle cx={1510} cy={550} r={13} fill={color.accent} />
      </g>
      <text
        data-dc-id="collect-words"
        x={1260}
        y={872}
        fontSize={48}
        fontWeight={600}
        fill={color.text}
      >
        3. Come day or night
      </text>
    </g>
  );
}
