import { color, font } from '@kit';

const MENU = ['Claims', 'Trips', 'Cards', 'Team'];
const CLAIMS = [
  { what: 'Taxi to the airport', when: '3 June', amount: '42.00', state: 'Paid' },
  { what: 'Printer paper', when: '28 May', amount: '18.90', state: 'Paid' },
  { what: 'Lunch with a client', when: '21 May', amount: '64.20', state: 'Paid' },
  { what: 'Hotel, two nights', when: '14 May', amount: '236.00', state: 'Paid' },
];

export default function NewClaim() {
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
        {MENU.map((name, n) => (
          <g key={name}>
            {n === 0 && (
              <rect x={184} y={396} width={252} height={60} rx={12} fill={color.surfaceActive} />
            )}
            <text
              x={208}
              y={437 + n * 72}
              fontSize={32}
              fontWeight={n ? 400 : 600}
              fill={n ? color.textMuted : color.text}
            >
              {name}
            </text>
          </g>
        ))}
        <text x={520} y={376} fontSize={52} fontWeight={600} fill={color.text}>
          My claims
        </text>
      </g>
      {CLAIMS.map(({ what, when, amount, state }, n) => (
        <g key={what} data-dc-id="claim" fontSize={32}>
          <line
            x1={520}
            y1={450 + n * 116}
            x2={1700}
            y2={450 + n * 116}
            stroke={color.border}
            strokeWidth={3}
          />
          <text x={520} y={518 + n * 116} fontWeight={500} fill={color.text}>
            {what}
          </text>
          <text x={1060} y={518 + n * 116} fill={color.textMuted}>
            {when}
          </text>
          <text x={1440} y={518 + n * 116} textAnchor="end" fill={color.text}>
            {amount}
          </text>
          <text x={1700} y={518 + n * 116} textAnchor="end" fill={color.textMuted}>
            {state}
          </text>
        </g>
      ))}
      <g data-dc-id="button">
        <rect x={1450} y={322} width={250} height={80} rx={16} fill={color.accent} />
        <text
          x={1575}
          y={374}
          fontSize={34}
          fontWeight={600}
          textAnchor="middle"
          fill={color.accentText}
        >
          New claim
        </text>
      </g>
      <circle
        data-dc-id="press"
        cx={1600}
        cy={376}
        r={64}
        fill="none"
        stroke={color.accent}
        strokeWidth={8}
      />
      <path
        data-dc-id="pointer"
        d="M1600 372 v64 l17 -15 l12 27 l14 -6 l-12 -27 h23 z"
        fill={color.text}
        stroke={color.surface}
        strokeWidth={4}
        strokeLinejoin="round"
      />
      <rect data-fixed width={1920} height={240} fill={color.canvas} />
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
          1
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
        Press New claim
      </text>
    </g>
  );
}
