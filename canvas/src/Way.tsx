// The way that something goes on the scene, with a point at each of its keyframes that can be dragged.
import { Tooltip } from '@canvas/design';
import { drag } from './dragging';
import { useEditor } from './hooks';
import type { Point } from './placing';
import type { Drawn } from './protocol';
import { awayAt, inSeconds, movedAt, pointsOf } from './timing';

const STEPS = 48;

export function Way({
  id,
  drawn,
  box,
  scale,
}: {
  id: string;
  drawn: Drawn;
  /** Where it is now, on the frame. */
  box: { x: number; y: number; width: number; height: number };
  scale: number;
}) {
  const [editor, state] = useEditor();
  const { clip, scene, boxes } = state;
  const track = editor.trackOf(id);
  const points = pointsOf(track);
  const [first, last] = [points[0], points.at(-1)];
  if (!track || scene === null || first === undefined || last === undefined || first === last)
    return null;
  const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const [a, b, c, d] = drawn.around;
  const now = awayAt(track, boxes.time ?? editor.time);
  const there = (time: number): Point => {
    const { x, y } = awayAt(track, time);
    const [dx, dy] = [x - now.x, y - now.y];
    return { x: middle.x + a * dx + c * dy, y: middle.y + b * dx + d * dy };
  };
  const area = a * d - b * c || 1;
  const line = Array.from({ length: STEPS + 1 }, (_, i) =>
    there(first + ((last - first) * i) / STEPS),
  );
  return (
    <div className="mc-way" aria-hidden="true">
      <svg viewBox={`0 0 ${clip.width} ${clip.height}`}>
        <polyline points={line.map(({ x, y }) => `${x},${y}`).join(' ')} />
      </svg>
      {points.map((time, i) => {
        const at = there(time);
        // A point under it is moved by dragging the thing itself, once it is there.
        const under =
          Math.abs(at.x - middle.x) < box.width / 2 && Math.abs(at.y - middle.y) < box.height / 2;
        if (under) return null;
        return (
          // Its place in the row stays while it is dragged.
          <Tooltip key={i} content={`Here at ${inSeconds(time)}`}>
            <span
              className="mc-point"
              style={{
                left: `${(at.x / clip.width) * 100}%`,
                top: `${(at.y / clip.height) * 100}%`,
              }}
              onPointerDown={(e) => {
                if (e.button !== 0 || !editor.editable) return;
                e.stopPropagation();
                drag(e, {
                  move: (dx, dy) => {
                    const [x, y] = [dx / scale, dy / scale];
                    const by = { x: (d * x - c * y) / area, y: (a * y - b * x) / area };
                    editor.drag({ tracks: { [scene]: { [id]: movedAt(track, time, by) } } });
                  },
                  drop: () => editor.release(),
                  cancel: () => editor.cancelDrag(),
                  press: () => editor.seek(time),
                });
              }}
            />
          </Tooltip>
        );
      })}
    </div>
  );
}
