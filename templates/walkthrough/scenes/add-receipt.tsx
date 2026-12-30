import { color, font } from '@kit';

const FIELDS = [
  { name: 'Where', value: 'Old Quay Station' },
  { name: 'When', value: '9 June' },
  { name: 'Amount', value: '49.00' },
];

export default function AddReceipt() {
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
        <rect
          x={520}
          y={430}
          width={480}
          height={540}
          rx={20}
          fill={color.surfaceSunken}
          stroke={color.controlBorder}
          strokeWidth={4}
          strokeDasharray="16 12"
        />
      </g>
      <text
        data-dc-id="hint"
        x={760}
        y={710}
        fontSize={34}
        textAnchor="middle"
        fill={color.textMuted}
      >
        Drop a photo here
      </text>
      {FIELDS.map(({ name }, n) => (
        <g key={name} data-dc-id="field">
          <text x={1070} y={464 + n * 184} fontSize={32} fill={color.textMuted}>
            {name}
          </text>
          <rect
            x={1070}
            y={486 + n * 184}
            width={630}
            height={96}
            rx={14}
            fill={color.surface}
            stroke={color.controlBorder}
            strokeWidth={3}
          />
        </g>
      ))}
      <g data-dc-id="receipt" fontFamily={font.mono}>
        <path
          d="M610 470 H910 V914 l-30 16 l-30 -16 l-30 16 l-30 -16 l-30 16 l-30 -16 l-30 16 l-30 -16 l-30 16 l-30 -16 Z"
          fill={color.surface}
          stroke={color.borderStrong}
          strokeWidth={3}
          strokeLinejoin="round"
        />
        <text x={760} y={540} fontSize={26} fontWeight={600} textAnchor="middle" fill={color.text}>
          Old Quay Station
        </text>
        {[600, 646, 692].map((y, n) => (
          <g key={y} fill={color.border}>
            <rect x={644} y={y} width={[130, 84, 108][n]} height={14} rx={7} />
            <rect x={820} y={y} width={56} height={14} rx={7} />
          </g>
        ))}
        <text x={644} y={820} fontSize={30} fontWeight={600} fill={color.text}>
          Total
        </text>
        <text x={876} y={820} fontSize={30} fontWeight={600} textAnchor="end" fill={color.text}>
          49.00
        </text>
      </g>
      <rect
        data-dc-id="reading"
        x={590}
        y={470}
        width={340}
        height={8}
        rx={4}
        fill={color.accent}
      />
      {FIELDS.map(({ name, value }, n) => (
        <g key={name} data-dc-id="value">
          <rect
            x={1070}
            y={486 + n * 184}
            width={630}
            height={96}
            rx={14}
            fill={color.accentSoft}
            stroke={color.accent}
            strokeWidth={5}
          />
          <text x={1102} y={548 + n * 184} fontSize={42} fontWeight={600} fill={color.text}>
            {value}
          </text>
        </g>
      ))}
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
          2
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
        Drop in a photo of the receipt
      </text>
    </g>
  );
}
