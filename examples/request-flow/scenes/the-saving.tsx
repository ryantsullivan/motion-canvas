import { CountUp } from '@chart';
import { color, font } from '@kit';
import AccessCard from '../parts/access-card';

export default function TheSaving() {
  return (
    <g fontFamily={font.sans}>
      <rect width={1920} height={1080} fill={color.canvas} />
      <text data-dc-id="title" x={160} y={190} fontSize={76} fontWeight={600} fill={color.text}>
        The trial gave people access sooner
      </text>
      <g data-dc-id="card" transform="translate(1690 165)">
        <AccessCard open />
      </g>
      <CountUp data-dc-id="saved" rows="saving.csv" after=" days" />
    </g>
  );
}
