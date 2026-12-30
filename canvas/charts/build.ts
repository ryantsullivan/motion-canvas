// How far a chart has come at this moment. Its track on the timeline says when: `build`, an entrance or
// an exit part by part, and `--state`, which of its states it shows.
import { useContext } from 'react';
import { MomentContext, at, useValue } from '@motion';
import type { Ease } from '@canvas/design/motion';

/** The entrance and exit of things that arrive part by part. */
export const BUILD = 'build';

export interface Built {
  /** How much of part `n` is there, from 0 to 1, or a little past it with an ease that overshoots. */
  part: (n: number) => number;
  /** The same for what the parts stand on, such as an axis. */
  ground: number;
}

export function useBuild(id: string): Built {
  const moment = useContext(MomentContext);
  if (!moment) throw new Error('A chart only works in a scene that is playing.');
  moment.onRead();
  const { time } = moment;
  const { enter, exit } = moment.timeline.tracks?.[id] ?? {};
  const far = (from: number, dur: number, ease: Ease) =>
    dur < 0.0005
      ? Number(time > from - 0.0005)
      : at(
          [
            [0, 0],
            [1, 1, ease],
          ],
          Math.min(1, Math.max(0, (time - from) / dur)),
        );
  const left = exit?.preset === BUILD ? 1 - far(exit.at, exit.dur, exit.ease ?? 'in') : 1;
  const part = (n: number) =>
    enter?.preset === BUILD
      ? far(enter.at + n * (enter.stagger ?? 0), enter.dur, enter.ease ?? 'out') * left
      : left;
  return { part, ground: Math.min(1, part(0)) };
}

/** Which two states to draw between, and how far it is from the first to the second. */
export function useStates(id: string, count: number): [from: number, to: number, far: number] {
  const now = useValue(id, '--state', 0);
  const held = Math.min(Math.max(0, now), count - 1);
  const from = Math.min(Math.floor(held), Math.max(0, count - 2));
  return [from, Math.min(from + 1, count - 1), held - from];
}

export const mix = (a: number, b: number, part: number) => a + (b - a) * part;
export const clamp = (n: number) => Math.min(1, Math.max(0, n));
