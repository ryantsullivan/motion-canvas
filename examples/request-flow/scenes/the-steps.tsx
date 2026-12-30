import { Diagram } from '@chart';
import { color, font } from '@kit';

export default function TheSteps() {
  return (
    <g fontFamily={font.sans}>
      <rect width={1920} height={1080} fill={color.canvas} />
      <text data-dc-id="title" x={160} y={190} fontSize={76} fontWeight={600} fill={color.text}>
        Every request goes through three steps
      </text>
      <Diagram data-dc-id="steps" of="steps.svg" x={160} y={300} width={1600} height={640} />
    </g>
  );
}
