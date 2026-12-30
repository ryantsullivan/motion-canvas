import { color, font } from '@kit';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export default function TheWait() {
  return (
    <g fontFamily={font.sans}>
      <rect width={1920} height={1080} fill={color.canvas} />
      <text
        data-dc-id="title"
        x={160}
        y={290}
        fontSize={124}
        fontWeight={600}
        letterSpacing={-4}
        fill={color.text}
      >
        Booking a follow-up
      </text>
      <text
        data-dc-id="title-end"
        x={160}
        y={430}
        fontSize={124}
        fontWeight={600}
        letterSpacing={-4}
        fill={color.accent}
      >
        took six days
      </text>
      {DAYS.map((day, n) => (
        <g key={day} data-dc-id="day">
          <rect
            x={160 + n * 272}
            y={600}
            width={240}
            height={280}
            rx={24}
            fill={color.surface}
            stroke={color.border}
            strokeWidth={3}
          />
          <path
            d={`M${160 + n * 272} 624 a24 24 0 0 1 24 -24 h192 a24 24 0 0 1 24 24 v52 h-240 z`}
            fill={color.surfaceActive}
          />
          <text
            x={280 + n * 272}
            y={652}
            fontSize={36}
            fontWeight={600}
            textAnchor="middle"
            fill={color.textMuted}
          >
            {day}
          </text>
        </g>
      ))}
      {DAYS.map((day, n) => (
        <path
          key={day}
          data-dc-id="cross"
          d={`M${232 + n * 272} 730 l96 96 m0 -96 l-96 96`}
          fill="none"
          stroke={color.accent}
          strokeWidth={14}
          strokeLinecap="round"
        />
      ))}
    </g>
  );
}
