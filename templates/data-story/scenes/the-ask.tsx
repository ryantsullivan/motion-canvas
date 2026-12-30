import { color, font } from '@kit';

/** A boat on the water line, with its bow to the right. */
function Boat() {
  return (
    <>
      <path d="M0 0 H400 L350 96 H46 Z" fill={color.accent} />
      <rect x={60} y={-84} width={220} height={84} rx={10} fill={color.accent} />
      {[88, 152, 216].map((x) => (
        <rect key={x} x={x} y={-58} width={40} height={32} rx={5} fill={color.canvas} />
      ))}
    </>
  );
}

export default function TheAsk() {
  return (
    <g fontFamily={font.sans}>
      <rect width={1920} height={1080} fill={color.canvas} />
      <text
        data-dc-id="ask"
        x={160}
        y={330}
        fontSize={148}
        fontWeight={600}
        letterSpacing={-5}
        fill={color.text}
      >
        Add a second
      </text>
      <text
        data-dc-id="ask-end"
        x={160}
        y={490}
        fontSize={148}
        fontWeight={600}
        letterSpacing={-5}
        fill={color.accent}
      >
        early boat in spring
      </text>
      <g data-dc-id="first-boat">
        <g transform="translate(1240 800)">
          <Boat />
        </g>
      </g>
      <g data-dc-id="second-boat">
        <g transform="translate(700 800)">
          <Boat />
        </g>
      </g>
      <path
        data-dc-id="wave"
        d="M-120 890 q60 -40 120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 V1100 H-120 Z"
        fill={color.surface}
        stroke={color.borderStrong}
        strokeWidth={8}
      />
      <text data-dc-id="name" x={160} y={1000} fontSize={40} fill={color.textMuted}>
        Harrow Bay Ferries
      </text>
    </g>
  );
}
