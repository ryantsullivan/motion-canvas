// From one recording to the narration of each scene: where the take is cut, and how long the scenes
// have to be for it. Pure functions of what was recorded.
import type { Clip } from './clip';
import { ms } from './json';
import { PEAKS, freshCueId, type Cue, type Recording } from './sounds';

/** When a scene began while the person spoke, in seconds of the recording. */
export interface Mark {
  scene: string;
  at: number;
}

export interface Take {
  src: string;
  recording: Recording;
  marks: Mark[];
  /**
   * Whether the clip played along, so that the words belong to the moment they were said at. Otherwise the
   * person went on to the next scene when they were ready, and each scene has its words from its start.
   */
  along: boolean;
}

/** How far a cut may move to fall between two words, in seconds. */
const REACH = 0.35;
/** What is kept of the quiet before the first word of a scene, and after the last. */
const BEFORE = 0.25;
const AFTER = 0.35;

/** How loud speech is at least in this recording. Under it is the room. */
function speech(peaks: number[]): number {
  const loud = [...peaks].sort((a, b) => a - b)[Math.floor(peaks.length * 0.95)] ?? 0;
  return Math.max(2, loud * 0.12);
}

/** The quietest moment near `at`, and of those as quiet the nearest. */
export function pauseNear(peaks: number[], at: number): number {
  const middle = Math.round(at * PEAKS);
  const reach = Math.round(REACH * PEAKS);
  let [best, least] = [middle, Infinity];
  for (let far = 0; far <= reach; far++)
    for (const n of far ? [middle - far, middle + far] : [middle]) {
      if (n < 1 || n >= peaks.length) continue;
      // A cut falls between two of them.
      const loud = Math.max(peaks[n - 1]!, peaks[n]!);
      if (loud < least) [best, least] = [n, loud];
    }
  return best === middle ? at : best / PEAKS;
}

/** The narration of each scene, and the length of each scene that is too short for it. */
export function cutTake(clip: Clip, { src, recording, marks, along }: Take) {
  const { peaks, seconds } = recording;
  const least = speech(peaks);
  const starts = marks.map(({ at }, i) => (i === 0 ? Math.max(0, at) : pauseNear(peaks, at)));
  const cues: Cue[] = [];
  const lengths: Record<string, number> = {};
  marks.forEach(({ scene, at }, i) => {
    const from = starts[i]!;
    const to = Math.min(seconds, starts[i + 1] ?? seconds);
    const part = peaks.slice(Math.round(from * PEAKS), Math.round(to * PEAKS));
    const first = part.findIndex((peak) => peak >= least);
    if (first < 0) return;
    const last = part.findLastIndex((peak) => peak >= least) + 1;
    const start = along ? from : Math.max(from, from + first / PEAKS - BEFORE);
    // What runs on into the next scene goes on without a gap there.
    const end = along && i < marks.length - 1 ? to : Math.min(to, from + last / PEAKS + AFTER);
    const later = along ? ms(start - at) : 0;
    const cue: Cue = {
      id: freshCueId(`voice-${scene}`, clip, cues),
      kind: 'narration',
      src,
      scene,
      ...(later ? { at: later } : {}),
      ...(start > 0 ? { in: ms(start) } : {}),
      ...(end < seconds - 0.001 ? { out: ms(end) } : {}),
    };
    cues.push(cue);
    const needed = later + end - start;
    const has = clip.scenes.find((s) => s.id === scene)?.seconds ?? 0;
    // While the clip played along, only the last scene can be too short.
    if (needed > has + 0.001 && (!along || i === marks.length - 1))
      lengths[scene] = Math.ceil(needed * 10 - 0.001) / 10;
  });
  return { cues, lengths };
}

/**
 * The narration that a new one of these scenes takes the place of. One that goes with the whole clip
 * stays until every scene that plays was read, though nothing may be said in some.
 */
export function replacedBy(clip: Clip, scenes: string[], read: string[]) {
  const whole = clip.scenes.every(({ id, hidden }) => hidden || read.includes(id));
  return clip.audio
    .filter(({ kind, scene }) => {
      if (kind !== 'narration') return false;
      return scene === undefined ? whole : scenes.includes(scene);
    })
    .map((cue) => cue.id);
}
