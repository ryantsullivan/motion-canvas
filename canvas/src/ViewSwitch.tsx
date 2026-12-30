import { BarOwn, type Command } from '@canvas/design';

/** The ways to look at the clip, side by side. */
export function ViewSwitch({ views }: { views: Command[] }) {
  return (
    <div className="mc-views" role="group" aria-label="Ways to look at the clip">
      {views.map((view) => (
        <BarOwn key={view.id} command={view} />
      ))}
    </div>
  );
}
