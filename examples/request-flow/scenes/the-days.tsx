import { BarChart } from '@chart';
import { color, font } from '@kit';
import AccessCard from '../parts/access-card';

export default function TheDays() {
  return (
    <g fontFamily={font.sans}>
      <rect width={1920} height={1080} fill={color.canvas} />
      <text data-dc-id="title" x={160} y={190} fontSize={76} fontWeight={600} fill={color.text}>
        The approval takes 9 of 15 days
      </text>
      <g data-dc-id="card" transform="translate(1690 165)">
        <AccessCard />
      </g>
      <BarChart
        data-dc-id="days"
        rows="today.csv"
        states={[{ rows: 'today.csv' }, { rows: 'trial.csv' }]}
        pick="Approve"
      />
    </g>
  );
}
