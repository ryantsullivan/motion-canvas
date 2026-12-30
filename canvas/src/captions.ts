// The captions of a clip, as `captions/<language>.json` has them. Their times count from the start of
// their scene. The engine writes the same text (`crates/clip-model/src/captions.rs`).
import { ms } from './json';

export interface Caption {
  scene: string;
  at: number;
  until: number;
  text: string;
  /** Claude wrote it, or a model heard it, and nobody has looked at it yet. */
  check?: boolean;
}

/** The shortest a caption can be made. */
export const BRIEFEST = 0.2;
/** How long a new one is, and the least room that it takes. */
const USUAL = 2;
const ROOM = 0.5;

export const captionsFile = (language: string) => `captions/${language}.json`;

export const languageOf = (file: string) =>
  /^captions\/([a-z]{2,3}(?:-[a-z\d]{1,8})*)\.json$/i.exec(file)?.[1];

/** The name of a language in English, such as "Portuguese (Brazil)". */
export function languageName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** The captions of a file, or null when it cannot be read. */
export function readCues(text: string): Caption[] | null {
  try {
    const { version, cues } = JSON.parse(text) as { version: unknown; cues: unknown };
    const good = (cue: unknown): cue is Caption => {
      const { scene, at, until, text } = (cue ?? {}) as Partial<Caption>;
      return (
        typeof scene === 'string' &&
        typeof at === 'number' &&
        typeof until === 'number' &&
        typeof text === 'string'
      );
    };
    return version === 1 && Array.isArray(cues) && cues.every(good) ? cues : null;
  } catch {
    return null;
  }
}

/** In the order they show. */
export function inOrder(cues: readonly Caption[], scenes: readonly { id: string }[]): Caption[] {
  const place = (cue: Caption) => {
    const at = scenes.findIndex(({ id }) => id === cue.scene);
    return at < 0 ? Infinity : at;
  };
  return [...cues].sort((a, b) => (place(a) === place(b) ? a.at - b.at : place(a) - place(b)));
}

/** The file with these captions, one on each line. */
export function writeCues(cues: readonly Caption[], scenes: readonly { id: string }[]): string {
  const lines = inOrder(cues, scenes).map(({ scene, at, until, text, check, ...rest }) =>
    JSON.stringify({
      scene,
      at: ms(at),
      until: ms(until),
      text,
      ...(check ? { check } : {}),
      ...rest,
    }),
  );
  const all = lines.length ? `[\n    ${lines.join(',\n    ')}\n  ]` : '[]';
  return `{\n  "version": 1,\n  "cues": ${all}\n}\n`;
}

/** The captions of one scene, in time order. */
export const cuesOf = (cues: readonly Caption[] | undefined, scene: string): Caption[] =>
  (cues ?? []).filter((cue) => cue.scene === scene).sort((a, b) => a.at - b.at);

/** Where a caption is among others that were read again, or -1 when it was changed or is gone. */
export const placeOf = (cues: readonly Caption[], cue: Caption) =>
  cues.findIndex(
    ({ scene, at, until, text }) =>
      scene === cue.scene && at === cue.at && until === cue.until && text === cue.text,
  );

/** The captions with one of them changed, if it is still there. */
export const swapped = (cues: readonly Caption[], was: Caption, now: Caption): Caption[] => {
  const at = placeOf(cues, was);
  return cues.map((cue, i) => (i === at ? now : cue));
};

/** From when to when a new one can be, at a time of a scene or in the next room there is. */
export function roomFor(
  cues: readonly Caption[],
  at: number,
  length: number,
  /** How long it lasts when there is room for that. */
  long = USUAL,
): [number, number] | null {
  let from = Math.max(0, at);
  for (const cue of cues) {
    if (cue.until <= from + 1e-6) continue;
    if (cue.at - from >= ROOM) return [ms(from), ms(Math.min(from + long, cue.at))];
    from = Math.max(from, cue.until);
  }
  if (length - from >= ROOM) return [ms(from), ms(Math.min(from + long, length))];
  return null;
}

/** The last room for a new one that there is in a scene, as late in it as it can be. */
export function lastRoom(cues: readonly Caption[], length: number): [number, number] | null {
  let from = 0;
  let last: [number, number] | null = null;
  for (const at of [...cues.map((cue) => cue.at), length]) {
    if (at - from >= ROOM) last = [ms(Math.max(from, at - USUAL)), ms(at)];
    // One can last longer than those after it.
    for (const cue of cues) if (cue.at <= at) from = Math.max(from, cue.until);
  }
  return last;
}

/**
 * A caption of a scene moved to other times. It keeps out of those beside it and in the scene. `cues` are
 * the scene's, in time order.
 */
export function retime(
  cues: readonly Caption[],
  index: number,
  part: 'whole' | 'start' | 'end',
  to: number,
  length: number,
): Caption {
  const cue = cues[index]!;
  const from = cues[index - 1]?.until ?? 0;
  const until = Math.max(cues[index + 1]?.at ?? length, cue.until);
  if (part === 'start')
    return { ...cue, at: ms(Math.max(Math.min(to, cue.until - BRIEFEST), Math.min(from, cue.at))) };
  if (part === 'end')
    return { ...cue, until: ms(Math.min(Math.max(to, cue.at + BRIEFEST), until)) };
  const long = cue.until - cue.at;
  const at = Math.max(Math.min(to, until - long), Math.min(from, cue.at));
  return { ...cue, at: ms(at), until: ms(at + long) };
}
