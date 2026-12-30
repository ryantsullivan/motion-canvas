import { color, font } from '@kit';

export default function TheAsk() {
  return (
    <g fontFamily={font.sans}>
      <rect width={1920} height={1080} fill={color.accent} />
      <text
        data-dc-id="ask"
        x={160}
        y={470}
        fontSize={124}
        fontWeight={600}
        letterSpacing={-4}
        fill={color.accentText}
      >
        Choose a locker
      </text>
      <text
        data-dc-id="ask-end"
        x={160}
        y={610}
        fontSize={124}
        fontWeight={600}
        letterSpacing={-4}
        fill={color.accentText}
      >
        at checkout.
      </text>
      <text
        data-dc-id="name"
        x={160}
        y={920}
        fontSize={44}
        fontWeight={500}
        fill={color.accentText}
      >
        Marlow Parcel
      </text>
      <g data-dc-id="checkout">
        <rect x={1180} y={320} width={580} height={420} rx={32} fill={color.surface} />
        <text x={1236} y={410} fontSize={40} fontWeight={600} fill={color.text}>
          Deliver to
        </text>
        <rect x={1236} y={450} width={468} height={104} rx={18} fill={color.surfaceSunken} />
        <rect x={1236} y={578} width={468} height={104} rx={18} fill={color.surfaceSunken} />
      </g>
      <rect
        data-dc-id="choice"
        x={1236}
        y={578}
        width={468}
        height={104}
        rx={18}
        fill={color.accentSoft}
        stroke={color.accent}
        strokeWidth={6}
      />
      <g data-dc-id="options">
        <circle
          cx={1288}
          cy={502}
          r={18}
          fill={color.surface}
          stroke={color.controlBorder}
          strokeWidth={5}
        />
        <circle
          cx={1288}
          cy={630}
          r={18}
          fill={color.surface}
          stroke={color.controlBorder}
          strokeWidth={5}
        />
        <text x={1332} y={516} fontSize={40} fill={color.text}>
          My door
        </text>
        <text x={1332} y={644} fontSize={40} fill={color.text}>
          A locker nearby
        </text>
      </g>
      <circle data-dc-id="dot" cx={1288} cy={630} r={11} fill={color.accent} />
    </g>
  );
}
