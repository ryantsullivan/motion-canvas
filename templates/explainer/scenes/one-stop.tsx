import { color, font } from '@kit';

/** Thirty doors, in five streets of six. */
const DOORS = Array.from({ length: 30 }, (_, n) => {
  const street = Math.floor(n / 6);
  const along = street % 2 ? 5 - (n % 6) : n % 6;
  // A little off the grid, as houses are.
  return {
    x: 250 + along * 118 + ((n * 37) % 44) - 22,
    y: 390 + street * 88 + ((n * 23) % 30) - 15,
  };
});
const ROUTE = `M${DOORS.map(({ x, y }) => `${x} ${y}`).join(' L')}`;
const ACROSS = 830;
/** The doors that the locker and its route leave in sight on the second map. */
const AROUND = DOORS.filter(({ x, y }) =>
  x + ACROSS > 1500 || x + ACROSS < 1150 ? y < 700 : y < 480 || y > 790,
);

export default function OneStop() {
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
        The van stops once, not thirty times
      </text>
      <g data-dc-id="map">
        <rect
          x={160}
          y={310}
          width={770}
          height={520}
          rx={28}
          fill={color.surface}
          stroke={color.border}
          strokeWidth={3}
        />
      </g>
      <g data-dc-id="map-2">
        <rect
          x={990}
          y={310}
          width={770}
          height={520}
          rx={28}
          fill={color.surface}
          stroke={color.border}
          strokeWidth={3}
        />
        {AROUND.map(({ x, y }, n) => (
          <circle key={n} cx={x + ACROSS} cy={y} r={11} fill={color.surfaceActive} />
        ))}
      </g>
      <path
        data-dc-id="long-route"
        d={ROUTE}
        fill="none"
        stroke={color.borderStrong}
        strokeWidth={7}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {DOORS.map(({ x, y }, n) => (
        <circle key={n} data-dc-id="stop" cx={x} cy={y} r={13} fill={color.textMuted} />
      ))}
      <path
        data-dc-id="short-route"
        d="M990 742 C1130 742 1180 640 1375 570"
        fill="none"
        stroke={color.accent}
        strokeWidth={12}
        strokeLinecap="round"
      />
      <g data-dc-id="locker">
        <rect x={1330} y={504} width={132} height={132} rx={18} fill={color.accent} />
        {[0, 1, 2, 3].map((n) => (
          <rect
            key={n}
            x={1350 + (n % 2) * 49}
            y={524 + Math.floor(n / 2) * 49}
            width={43}
            height={43}
            rx={6}
            fill={color.accentText}
          />
        ))}
      </g>
      <text
        data-dc-id="long-words"
        x={160}
        y={920}
        fontSize={52}
        fontWeight={600}
        fill={color.textMuted}
      >
        To every door
      </text>
      <text
        data-dc-id="short-words"
        x={990}
        y={920}
        fontSize={52}
        fontWeight={600}
        fill={color.accent}
      >
        To one locker
      </text>
    </g>
  );
}
