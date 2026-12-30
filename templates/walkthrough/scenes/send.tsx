import { color, font } from '@kit';

const FIELDS = [
  { name: 'Where', value: 'Old Quay Station' },
  { name: 'When', value: '9 June' },
  { name: 'Amount', value: '49.00' },
];

export default function Send() {
  return (
    <g fontFamily={font.sans}>
      <rect data-fixed width={1920} height={1080} fill={color.canvas} />
      <g data-dc-id="window">
        <rect
          x={160}
          y={270}
          width={1600}
          height={900}
          rx={24}
          fill={color.surface}
          stroke={color.borderStrong}
          strokeWidth={3}
        />
        <path d="M160 294 a24 24 0 0 1 24 -24 H460 V1170 H160 Z" fill={color.surfaceSunken} />
        <text x={204} y={348} fontSize={36} fontWeight={600} fill={color.text}>
          Fernway
        </text>
        <text x={520} y={376} fontSize={52} fontWeight={600} fill={color.text}>
          New claim
        </text>
        {FIELDS.map(({ name, value }, n) => (
          <g key={name}>
            <line
              x1={520}
              y1={430 + n * 112}
              x2={1700}
              y2={430 + n * 112}
              stroke={color.border}
              strokeWidth={3}
            />
            <text x={520} y={500 + n * 112} fontSize={34} fill={color.textMuted}>
              {name}
            </text>
            <text
              x={1700}
              y={500 + n * 112}
              fontSize={42}
              fontWeight={600}
              textAnchor="end"
              fill={color.text}
            >
              {value}
            </text>
          </g>
        ))}
        <line x1={520} y1={766} x2={1700} y2={766} stroke={color.border} strokeWidth={3} />
      </g>
      <g data-dc-id="button">
        <rect x={1370} y={830} width={330} height={104} rx={20} fill={color.accent} />
        <text
          x={1535}
          y={896}
          fontSize={42}
          fontWeight={600}
          textAnchor="middle"
          fill={color.accentText}
        >
          Send
        </text>
      </g>
      <circle
        data-dc-id="press"
        cx={1580}
        cy={890}
        r={80}
        fill="none"
        stroke={color.accent}
        strokeWidth={8}
      />
      <path
        data-dc-id="pointer"
        d="M1580 884 v76 l20 -18 l14 32 l17 -7 l-14 -32 h27 z"
        fill={color.text}
        stroke={color.surface}
        strokeWidth={4}
        strokeLinejoin="round"
      />
      <g data-dc-id="sent">
        <rect x={520} y={830} width={1180} height={104} rx={20} fill={color.successSoft} />
        <circle cx={584} cy={882} r={28} fill={color.success} />
        <path
          d="M571 882 l10 11 l18 -21"
          fill="none"
          stroke={color.surface}
          strokeWidth={7}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <text x={636} y={896} fontSize={42} fontWeight={600} fill={color.success}>
          Sent to Priya for approval
        </text>
      </g>
      <g data-dc-id="step" data-fixed>
        <circle cx={196} cy={160} r={40} fill={color.accent} />
        <text
          x={196}
          y={176}
          fontSize={46}
          fontWeight={600}
          textAnchor="middle"
          fill={color.accentText}
        >
          3
        </text>
      </g>
      <text
        data-dc-id="words"
        data-fixed
        x={264}
        y={186}
        fontSize={76}
        fontWeight={600}
        letterSpacing={-2}
        fill={color.text}
      >
        Check it, and press Send
      </text>
    </g>
  );
}
